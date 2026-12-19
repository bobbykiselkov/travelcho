import { LngLat, type Map as MlMap } from 'maplibre-gl';
import type { VehicleSnapshot } from './animator';
import { ICONS, type IconName } from './icons';
import type { Theme } from './theme';
import { token } from './transport';

/**
 * In-browser video export. While recording, the map renders in a fixed-size frame at the
 * video's resolution; every frame it draws is copied onto an output canvas, the DOM-only
 * parts (stop pins, the vehicle, the stop cards, the attribution) are drawn over it, and
 * MediaRecorder encodes the canvas. No audio, no server.
 */

export type VideoFormat = 'portrait' | 'landscape' | 'square';

export interface VideoFormatInfo {
  label: string;
  ratio: string;
  use: string;
  /** Size of the map frame in CSS pixels. Fixed, so the video looks the same on any screen. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel: width × scale is the video's width. */
  scale: number;
}

export const VIDEO_FORMATS: Record<VideoFormat, VideoFormatInfo> = {
  portrait: { label: 'Portrait', ratio: '9:16', use: 'Stories, Reels, TikTok', width: 432, height: 768, scale: 2.5 },
  landscape: { label: 'Landscape', ratio: '16:9', use: 'YouTube, slides', width: 960, height: 540, scale: 2 },
  square: { label: 'Square', ratio: '1:1', use: 'Feed posts', width: 600, height: 600, scale: 1.8 },
};

export const videoSize = (f: VideoFormatInfo) => ({ width: Math.round(f.width * f.scale), height: Math.round(f.height * f.scale) });

/** Space kept round framed routes, and clear of the attribution and logo along the bottom. */
export const VIDEO_PADDING = { top: 32, right: 32, bottom: 64, left: 32 };

/** A stop card's width in landscape (on the right); in the other shapes it spans the frame, 16px in from each side. */
const STOP_CARD_W = 340;
/** Space kept clear of the stop card's foot: the attribution and the logo. */
const STOP_CARD_BOTTOM = 48;

/**
 * Space kept clear of a stop card when zooming in on its place: the card's width on the right in
 * landscape, else its height along the foot (as tall as it gets: a photo and four lines of note).
 */
export function videoStopPadding(format: VideoFormat) {
  const { width: W, height: H } = VIDEO_FORMATS[format];
  if (W > H) return { ...VIDEO_PADDING, right: 16 + STOP_CARD_W + 24 };
  const photoH = Math.round((W - 32) * 0.5);
  return { ...VIDEO_PADDING, bottom: STOP_CARD_BOTTOM + photoH + 16 + 24 + 8 + 4 * 20 + 16 + 24 };
}

/** How far the map surface seen at a place's screen point may be from the place before it counts as hidden. */
const COVERED_TOLERANCE_M = 20_000;

const FPS = 60;
const BITS_PER_SECOND = 20_000_000;

/** MP4 where the browser can (Chrome, Edge, Safari), WebM otherwise (Firefox). */
const TYPES: [mime: string, ext: string][] = [
  // High profile, level 4.2: 1080p at 60 fps (level 4.0 stops at 30).
  ['video/mp4;codecs=avc1.64002a', 'mp4'],
  ['video/mp4;codecs=avc1.640028', 'mp4'],
  ['video/mp4;codecs=avc1', 'mp4'],
  ['video/mp4', 'mp4'],
  ['video/webm;codecs=vp9', 'webm'],
  ['video/webm;codecs=vp8', 'webm'],
  ['video/webm', 'webm'],
];

export function pickVideoType(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return null;
  const hit = TYPES.find(([mime]) => MediaRecorder.isTypeSupported(mime));
  return hit ? { mime: hit[0], ext: hit[1] } : null;
}

export type PinKind = 'start' | 'stop' | 'end';
export type PinState = 'idle' | 'reached' | 'next' | 'dim';

export interface SceneStop {
  lng: number;
  lat: number;
  name: string;
  number: number;
  kind: PinKind;
  state: PinState;
}

/** A stop's card (see components/StoryCards): its photo, number, name, day and note. */
export interface SceneCard {
  key: string;
  number: number;
  name: string;
  day: string;
  note: string;
  /** The photo on show, decoded ahead of the recording. */
  photo: ImageBitmap | null;
  /** How far through the pause (0–1), for the bar along the card's foot. */
  progress: number;
}

export interface Scene {
  stops: SceneStop[];
  vehicle: VehicleSnapshot | null;
  card: SceneCard | null;
}

export interface RecorderOptions {
  format: VideoFormat;
  theme: Theme;
  /** Read once per output frame. */
  scene: () => Scene;
  /** The Travelcho lockup, drawn small in the bottom-left corner. */
  logo?: HTMLImageElement | null;
}

export interface Recording {
  blob: Blob;
  ext: string;
  durationMs: number;
}

/** Colours and fonts from the design tokens, read once when recording starts. */
function readTokens() {
  const t = (name: string, fallback: string) => token(name, fallback);
  return {
    background: t('background', '#edf1f0'),
    foreground: t('foreground', '#0e1b2b'),
    card: t('card', '#ffffff'),
    muted: t('muted-foreground', '#3f4f5f'),
    brand: t('brand', '#c6f25b'),
    brandFg: t('brand-foreground', '#0e1b2b'),
    glass: t('glass-strong', '#ffffffe0'),
    glassBorder: t('glass-border', '#ffffffcc'),
    modeFg: t('mode-foreground', '#ffffff'),
    sans: t('font-sans', 'system-ui, sans-serif'),
    display: t('font-display', 'system-ui, sans-serif'),
    mono: t('font-mono', 'ui-monospace, monospace'),
  };
}
type Tokens = ReturnType<typeof readTokens>;

/**
 * Records the map plus the overlays as a video. Call `start()` once the map shows the first
 * frame, then `stop()` for the file, or `cancel()` to throw it away.
 */
export class TripRecorder {
  private readonly map: MlMap;
  private readonly opts: RecorderOptions;
  private readonly format: VideoFormatInfo;
  private readonly out: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  /** The last frame the map rendered. WebGL clears its buffer after each frame, so it is copied right away. */
  private readonly mapFrame: HTMLCanvasElement;
  private readonly mapCtx: CanvasRenderingContext2D;
  private readonly tk: Tokens;
  private readonly type: { mime: string; ext: string };
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private raf = 0;
  private startedAt = 0;
  private pausedFor = 0;
  private pausedAt = 0;
  private card: { key: string; since: number; photo: ImageBitmap | null; photoSince: number; lastPhoto: ImageBitmap | null } | null = null;

  constructor(map: MlMap, opts: RecorderOptions) {
    const type = pickVideoType();
    if (!type) throw new Error("This browser can't record video.");
    this.type = type;
    this.map = map;
    this.opts = opts;
    this.format = VIDEO_FORMATS[opts.format];
    const { width, height } = videoSize(this.format);
    this.out = Object.assign(document.createElement('canvas'), { width, height });
    this.mapFrame = Object.assign(document.createElement('canvas'), { width, height });
    this.ctx = this.out.getContext('2d')!;
    this.mapCtx = this.mapFrame.getContext('2d')!;
    this.tk = readTokens();
  }

  start(): void {
    this.map.on('render', this.copyMap);
    this.map.triggerRepaint();
    const stream = this.out.captureStream(FPS);
    this.recorder = new MediaRecorder(stream, { mimeType: this.type.mime, videoBitsPerSecond: BITS_PER_SECOND });
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.compose();
    this.recorder.start(1000);
    this.startedAt = performance.now();
  }

  /** Hold recording while the tab is hidden: the browser stops drawing frames then. */
  pause(): void {
    if (this.recorder?.state !== 'recording') return;
    this.recorder.pause();
    this.pausedAt = performance.now();
  }

  resume(): void {
    if (this.recorder?.state !== 'paused') return;
    this.pausedFor += performance.now() - this.pausedAt;
    this.recorder.resume();
  }

  /** Recorded time so far, in ms. */
  elapsed(): number {
    if (!this.startedAt) return 0;
    const now = this.recorder?.state === 'paused' ? this.pausedAt : performance.now();
    return now - this.startedAt - this.pausedFor;
  }

  stop(): Promise<Recording> {
    const recorder = this.recorder;
    const durationMs = this.elapsed();
    if (!recorder || recorder.state === 'inactive') return Promise.reject(new Error('Not recording.'));
    return new Promise((resolve, reject) => {
      recorder.onstop = () => {
        this.teardown();
        const blob = new Blob(this.chunks, { type: this.type.mime.split(';')[0] });
        if (blob.size === 0) reject(new Error('The recording came out empty.'));
        else resolve({ blob, ext: this.type.ext, durationMs });
      };
      recorder.onerror = () => {
        this.teardown();
        reject(new Error('The browser stopped the recording.'));
      };
      recorder.stop();
    });
  }

  cancel(): void {
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.onstop = null;
      this.recorder.stop();
    }
    this.teardown();
    this.chunks = [];
  }

  private teardown(): void {
    cancelAnimationFrame(this.raf);
    this.map.off('render', this.copyMap);
    this.recorder?.stream.getTracks().forEach((track) => track.stop());
  }

  private copyMap = () => {
    const src = this.map.getCanvas();
    this.mapCtx.clearRect(0, 0, this.mapFrame.width, this.mapFrame.height);
    this.mapCtx.drawImage(src, 0, 0, this.mapFrame.width, this.mapFrame.height);
  };

  private compose = () => {
    const { ctx, format } = this;
    const { width: W, height: H } = format;
    const now = performance.now();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowColor = 'transparent';
    this.drawSky();
    ctx.drawImage(this.mapFrame, 0, 0);
    // From here on, draw in the map's CSS pixels.
    ctx.setTransform(format.scale, 0, 0, format.scale, 0, 0);

    const scene = this.opts.scene();
    const zoomedOut = this.map.getZoom() < 4.5;
    for (const stop of scene.stops) {
      const p = this.map.project([stop.lng, stop.lat]);
      if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) continue;
      if (this.covered(stop.lng, stop.lat, p)) continue;
      this.drawPin(p.x, p.y, stop, now, zoomedOut);
    }
    if (scene.vehicle) {
      const v = scene.vehicle;
      const p = this.map.project([v.lng, v.lat]);
      if (!this.covered(v.lng, v.lat, p)) this.drawVehicle(p.x, p.y, v, now);
    }
    this.drawFooter();
    this.drawCard(scene.card, now);
    this.raf = requestAnimationFrame(this.compose);
  };

  /**
   * Whether a place is hidden behind the globe (or terrain), as the map's own markers are then
   * (opacityWhenCovered: 0). MapLibre keeps its occlusion test internal, so: the map surface seen at
   * the place's screen point should be the place itself; behind the globe it is somewhere else
   * on the near side, or off the globe.
   */
  private covered(lng: number, lat: number, p: { x: number; y: number }): boolean {
    const seen = this.map.unproject([p.x, p.y]);
    return !Number.isFinite(seen.lat) || seen.distanceTo(new LngLat(lng, lat)) > COVERED_TOLERANCE_M;
  }

  /** The space around the globe, as in `.map-sky` (map.css). */
  private drawSky(): void {
    const { ctx, out } = this;
    if (this.opts.theme === 'dark') {
      ctx.fillStyle = this.tk.background;
      ctx.fillRect(0, 0, out.width, out.height);
      return;
    }
    // radial-gradient(ellipse 70% 80% at 62% 50%, …): a unit circle stretched into the ellipse.
    const [cx, cy, rx, ry] = [out.width * 0.62, out.height * 0.5, out.width * 0.7, out.height * 0.8];
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, '#e6f7ff');
    g.addColorStop(0.55, '#b9e6ff');
    g.addColorStop(1, '#8fd3fb');
    ctx.fillStyle = g;
    ctx.fillRect(-cx / rx, -cy / ry, out.width / rx, out.height / ry);
    ctx.restore();
  }

  /** Soft drop shadows; canvas shadows ignore the transform, so they are scaled by hand. */
  private shadow(blur: number, y: number, color: string): void {
    const s = this.format.scale;
    this.ctx.shadowColor = color;
    this.ctx.shadowBlur = blur * s;
    this.ctx.shadowOffsetX = 0;
    this.ctx.shadowOffsetY = y * s;
  }

  private noShadow(): void {
    this.ctx.shadowColor = 'transparent';
  }

  /** A stop: the MapMarker pin (see `.stop-marker` in map.css), anchored at its tip, with the name above. */
  private drawPin(x: number, y: number, stop: SceneStop, now: number, zoomedOut: boolean): void {
    const { ctx, tk } = this;
    ctx.save();
    ctx.translate(x, y);
    if (stop.state === 'dim') {
      ctx.globalAlpha = 0.55;
      ctx.scale(0.86, 0.86);
    }
    // 28 × 35 pin, tip at the origin.
    ctx.translate(-14, -35);

    if (stop.state === 'next') {
      // The pulsing brand halo behind the pin's head.
      const k = (1 - Math.cos((2 * Math.PI * (now % 1600)) / 1600)) / 2;
      ctx.save();
      ctx.globalAlpha *= 0.45 * (1 - k);
      ctx.fillStyle = tk.brand;
      ctx.beginPath();
      ctx.arc(14, 14, 14 + 6 + 6 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const [fill, ink] =
      stop.kind === 'start' ? [tk.foreground, tk.background] : stop.kind === 'end' ? [tk.brand, tk.brandFg] : [tk.card, tk.foreground];
    ctx.save();
    ctx.scale(28 / 32, 35 / 40);
    this.shadow(5, 4, '#00000047');
    ctx.fillStyle = fill;
    ctx.fill(PIN_PATH);
    this.noShadow();
    ctx.strokeStyle = tk.foreground;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke(PIN_PATH);
    ctx.fillStyle = ink;
    ctx.font = `700 14px ${tk.display}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(stop.number), 16, 20.5);
    ctx.restore();

    const labelShown = stop.state !== 'dim' && (!zoomedOut || stop.state === 'next');
    if (labelShown) {
      const next = stop.state === 'next';
      this.pill(14, -6, stop.name, {
        font: `700 13px ${tk.sans}`,
        fill: next ? tk.brand : tk.glass,
        border: next ? tk.brand : tk.glassBorder,
        color: next ? tk.brandFg : tk.foreground,
        maxWidth: 220,
        anchor: 'bottom',
      });
    }
    ctx.restore();
  }

  /** A text chip centred on x, with its bottom (or top) edge at y. */
  private pill(
    x: number,
    y: number,
    text: string,
    o: { font: string; fill: string; border: string; color: string; maxWidth: number; anchor: 'top' | 'bottom' },
  ): void {
    const { ctx } = this;
    ctx.font = o.font;
    const label = fit(ctx, text, o.maxWidth - 20);
    const w = ctx.measureText(label).width + 20 + 2;
    const h = 26;
    const top = o.anchor === 'bottom' ? y - h : y;
    ctx.save();
    this.shadow(16, 6, '#0e1b2b2e');
    ctx.fillStyle = o.fill;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, top, w, h, h / 2);
    ctx.fill();
    this.noShadow();
    ctx.strokeStyle = o.border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = o.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, top + h / 2 + 0.5);
    ctx.restore();
  }

  /** The traveller: a bubble in the mode colour with the mode icon, bouncing as in map.css. */
  private drawVehicle(x: number, y: number, v: VehicleSnapshot, now: number): void {
    const { ctx, tk } = this;
    const m = motionAt(v, now);
    const color = token(`mode-${v.mode}`, '#475569');

    // Ground shadow, centred under the 64 × 48 box (see `.vehicle-shadow`).
    ctx.save();
    ctx.translate(x + 3, y + 19);
    const shadowAlt = 1 - 0.35 * v.altitude;
    ctx.scale(m.shadowScale * shadowAlt, m.shadowScale * shadowAlt);
    ctx.globalAlpha = m.shadowOpacity * (1 - 0.5 * v.altitude);
    ctx.scale(26, 5);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, withAlpha(tk.foreground, 0.4));
    g.addColorStop(1, withAlpha(tk.foreground, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // The disc bounces about the bottom centre of its box; a plane about its centre, on the route.
    const pivot = v.mode === 'plane' ? 0 : 24;
    ctx.save();
    ctx.translate(x, y + pivot);
    // The plane's altitude scale (`scale` on .vehicle), about the same origin.
    const alt = 1 + 0.6 * v.altitude;
    ctx.scale(alt, alt);
    ctx.translate(0, m.y);
    ctx.rotate((m.rotate * Math.PI) / 180);
    ctx.scale(m.sx, m.sy);
    ctx.translate(0, -pivot);
    this.shadow(24, 8, '#0e1b2b40');
    ctx.fillStyle = tk.modeFg;
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();
    this.noShadow();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.fill();

    if (v.mode === 'plane') ctx.rotate(((v.angle + 90) * Math.PI) / 180);
    else if (v.flip) ctx.scale(-1, 1);
    drawIcon(ctx, v.mode, 22, 1.75, tk.modeFg);
    ctx.restore();
  }

  /** The glass card surface, with the shadow and border the DOM's GlassPanel has. */
  private glassCard(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx, tk } = this;
    this.shadow(32, 12, '#0e1b2b3d');
    ctx.fillStyle = tk.glass;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    this.noShadow();
    ctx.strokeStyle = tk.glassBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /** A stop's card: fades and slides in when it changes; its photos crossfade. */
  private drawCard(card: SceneCard | null, now: number): void {
    if (!card) {
      this.card = null;
      return;
    }
    if (this.card?.key !== card.key) this.card = { key: card.key, since: now, photo: null, photoSince: now, lastPhoto: null };
    const k = Math.min(1, (now - this.card.since) / 300);
    const ease = 1 - (1 - k) ** 3;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = ease;
    this.drawStopCard(card, 1 - ease, now);
    ctx.restore();
  }

  /**
   * A stop's card along the foot of the frame (in landscape, on the right): photo, number, name,
   * day and note, and the pause's progress along the bottom edge.
   */
  private drawStopCard(card: SceneCard, away: number, now: number): void {
    const { ctx, tk } = this;
    const { width: W, height: H } = this.format;
    const landscape = W > H;
    const w = landscape ? STOP_CARD_W : W - 32;
    const left = landscape ? W - 16 - w : 16;
    const pad = 16;
    const textW = w - pad * 2;

    // The note, wrapped, at most a few lines.
    const noteFont = `400 14px ${tk.sans}`;
    ctx.font = noteFont;
    const lines = card.note ? wrap(ctx, card.note, textW, landscape ? 7 : 4) : [];
    const lineH = 20;
    const photoH = card.photo ? Math.round(w * (landscape ? 0.62 : 0.5)) : 0;
    const h = photoH + pad + 24 + (lines.length ? 8 + lines.length * lineH : 0) + pad;
    const bottomGap = STOP_CARD_BOTTOM;
    const top = (landscape ? Math.max(16, H - bottomGap - h) : H - bottomGap - h) + 12 * away;
    const r = 16;

    this.glassCard(left, top, w, h, r);

    // Photo, cropped to cover, clipped to the card's top corners; a new one fades over the last.
    if (card.photo && this.card) {
      if (this.card.photo !== card.photo) {
        this.card.lastPhoto = this.card.photo;
        this.card.photo = card.photo;
        this.card.photoSince = now;
      }
      const fade = Math.min(1, (now - this.card.photoSince) / 500);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(left, top, w, photoH, [r, r, 0, 0]);
      ctx.clip();
      if (this.card.lastPhoto && fade < 1) drawCover(ctx, this.card.lastPhoto, left, top, w, photoH);
      ctx.globalAlpha *= this.card.lastPhoto ? fade : 1;
      drawCover(ctx, card.photo, left, top, w, photoH);
      ctx.restore();
    }

    // Number, name and day.
    const rowY = top + photoH + pad + 12;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = tk.foreground;
    ctx.beginPath();
    ctx.arc(left + pad + 12, rowY, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = tk.background;
    ctx.font = `500 12px ${tk.mono}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(card.number), left + pad + 12, rowY + 0.5);
    ctx.textAlign = 'left';
    let dayW = 0;
    if (card.day) {
      ctx.font = `500 12px ${tk.mono}`;
      dayW = ctx.measureText(card.day).width;
      ctx.fillStyle = tk.muted;
      ctx.textAlign = 'right';
      ctx.fillText(card.day, left + w - pad, rowY + 0.5);
      ctx.textAlign = 'left';
    }
    ctx.font = `700 16px ${tk.sans}`;
    ctx.fillStyle = tk.foreground;
    ctx.fillText(fit(ctx, card.name, textW - 32 - (dayW ? dayW + 12 : 0)), left + pad + 32, rowY + 0.5);

    // Note.
    ctx.font = noteFont;
    ctx.textBaseline = 'alphabetic';
    lines.forEach((line, i) => ctx.fillText(line, left + pad, rowY + 12 + 8 + 15 + i * lineH));

    // Progress along the foot.
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, top, w, h, r);
    ctx.clip();
    // Ink, not lime: it has to read against the glass with the map showing through.
    ctx.fillStyle = withAlpha(tk.foreground, 0.15);
    ctx.fillRect(left, top + h - 2, w, 2);
    ctx.fillStyle = tk.foreground;
    ctx.fillRect(left, top + h - 2, w * card.progress, 2);
    ctx.restore();
  }

  /** Attribution (required by the OpenStreetMap licence) and the Travelcho lockup. */
  private drawFooter(): void {
    const { ctx, tk } = this;
    const { width: W, height: H } = this.format;
    const attribution = mapAttribution(this.map);
    if (attribution) {
      ctx.save();
      ctx.font = `400 10px ${tk.sans}`;
      const text = fit(ctx, attribution, W - 16 - 140);
      const w = ctx.measureText(text).width + 12;
      ctx.fillStyle = tk.glass;
      ctx.beginPath();
      ctx.roundRect(W - 8 - w, H - 8 - 18, w, 18, 9);
      ctx.fill();
      ctx.fillStyle = tk.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, W - 8 - 6, H - 8 - 9 + 0.5);
      ctx.restore();
    }
    const logo = this.opts.logo;
    if (logo?.complete && logo.naturalWidth > 0) {
      const h = 24;
      const w = (h * logo.naturalWidth) / logo.naturalHeight;
      ctx.save();
      this.shadow(12, 2, '#0e1b2b33');
      ctx.drawImage(logo, 14, H - 14 - h, w, h);
      ctx.restore();
    }
  }
}

/** Where the bounce is now: the keyframes of `vehicle-*` in map.css, as numbers. */
function motionAt(v: VehicleSnapshot, now: number) {
  const t = now - v.motionSince;
  const wave = (period: number) => (1 - Math.cos((2 * Math.PI * (t % period)) / period)) / 2;
  const base = { y: 0, rotate: 0, sx: 1, sy: 1, shadowScale: 1, shadowOpacity: 1 };
  switch (v.motion) {
    case 'drive': {
      const s = wave(v.mode === 'walk' ? 300 : 500);
      return { ...base, y: -2.5 * s, rotate: -1.2 + 2.4 * s };
    }
    case 'float': {
      const s = wave(1600);
      return { ...base, y: 1.5 - 3 * s, rotate: -3 + 6 * s, shadowScale: 0.65 - 0.15 * s, shadowOpacity: 0.5 - 0.15 * s };
    }
    case 'rock': {
      const s = wave(1300);
      return { ...base, y: -4 * s, rotate: -7 + 14 * s };
    }
    case 'land': {
      const f = keyframes(LAND, Math.min(1, t / 600));
      return { ...base, y: f[0], sx: f[1], sy: f[2], shadowScale: f[3], shadowOpacity: f[4] };
    }
    default:
      return base;
  }
}

/** `vehicle-land` and `vehicle-land-shadow`: [offset, translateY, scaleX, scaleY, shadow scale, shadow opacity]. */
const LAND: number[][] = [
  [0, -10, 0.94, 1.08, 0.75, 0.6],
  [0.25, 0, 1.25, 0.75, 1.2, 1],
  [0.5, -5, 0.95, 1.06, 0.9, 1],
  [0.72, 0, 1.07, 0.94, 0.95, 1],
  [1, 0, 1, 1, 1, 1],
];

function keyframes(frames: number[][], t: number): number[] {
  const i = Math.max(0, frames.findIndex((_, j) => j + 1 < frames.length && t <= frames[j + 1][0]));
  const [a, b] = [frames[i], frames[Math.min(i + 1, frames.length - 1)]];
  const k = b[0] === a[0] ? 1 : (t - a[0]) / (b[0] - a[0]);
  const e = k * k * (3 - 2 * k);
  return a.slice(1).map((v, j) => v + (b[j + 1] - v) * e);
}

/** The MapMarker teardrop on its 32 × 40 grid (MapView's pinSvg). */
const PIN_PATH = new Path2D('M16 38.5S3 26.5 3 16a13 13 0 0 1 26 0c0 10.5-13 22.5-13 22.5z');

const iconPaths = new Map<string, Path2D>();

/** A Travelcho icon (lib/icons.ts) centred on the origin, in `color`. */
function drawIcon(ctx: CanvasRenderingContext2D, name: IconName, size: number, strokeWidth: number, color: string): void {
  ctx.save();
  const s = size / 24;
  ctx.scale(s, s);
  ctx.translate(-12, -12);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ICONS[name].forEach((shape, i) => {
    const key = `${name}:${i}`;
    let path = iconPaths.get(key);
    if (!path) {
      path = new Path2D();
      const [tag, a] = shape as [string, Record<string, number | string>];
      if (tag === 'path') path.addPath(new Path2D(a.d as string));
      else if (tag === 'circle') path.arc(a.cx as number, a.cy as number, a.r as number, 0, Math.PI * 2);
      else path.roundRect(a.x as number, a.y as number, a.width as number, a.height as number, a.rx as number);
      iconPaths.set(key, path);
    }
    const attrs = shape[1] as { fill?: string; stroke?: string };
    if (attrs.fill === 'currentColor') ctx.fill(path);
    if (attrs.stroke !== 'none') ctx.stroke(path);
  });
  ctx.restore();
}

/** Draw `img` over the box, scaled to cover it and centred (CSS `object-fit: cover`). */
function drawCover(ctx: CanvasRenderingContext2D, img: ImageBitmap, x: number, y: number, w: number, h: number): void {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** Break `text` into lines that fit `max` pixels in the current font, keeping its line breaks; at most `maxLines`, the last with an ellipsis if text is left over. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, maxLines: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n+/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > max) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  if (lines.length <= maxLines) return lines.map((l) => fit(ctx, l, max));
  const kept = lines.slice(0, maxLines).map((l) => fit(ctx, l, max));
  kept[maxLines - 1] = fit(ctx, `${kept[maxLines - 1]}…`, max);
  return kept;
}

/** Shorten `text` with an ellipsis to fit `max` pixels in the current font. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid).trimEnd()}…`).width <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo).trimEnd()}…` : '';
}

/** #rrggbb with an alpha. */
function withAlpha(hex: string, alpha: number): string {
  const h = hex.slice(0, 7);
  return /^#[0-9a-f]{6}$/i.test(h) ? `${h}${Math.round(alpha * 255).toString(16).padStart(2, '0')}` : hex;
}

/** The map's own attribution line (tiles, OpenStreetMap, terrain), as the attribution control shows it. */
function mapAttribution(map: MlMap): string {
  const text = map.getContainer().querySelector('.maplibregl-ctrl-attrib-inner')?.textContent ?? '';
  return text.replace(/\s+/g, ' ').trim();
}

/** The Travelcho lockup from the page, as an image with the theme's colours filled in. */
export function logoImage(): Promise<HTMLImageElement | null> {
  const svg = document.querySelector<SVGSVGElement>('svg[aria-label="Travelcho"]');
  if (!svg) return Promise.resolve(null);
  // Serialize a large copy: the image is rasterized at its own size.
  const big = svg.cloneNode(true) as SVGSVGElement;
  const ratio = Number(svg.getAttribute('width')) / Number(svg.getAttribute('height')) || 275 / 64;
  big.setAttribute('height', '192');
  big.setAttribute('width', String(Math.round(192 * ratio)));
  const markup = new XMLSerializer()
    .serializeToString(big)
    .replaceAll('var(--foreground)', token('foreground', '#0e1b2b'))
    .replaceAll('var(--brand-ink)', token('brand-ink', token('foreground', '#0e1b2b')));
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

/** A file name from the trip's ends, e.g. `travelcho-lisbon-to-porto.mp4`. */
export function videoFileName(from: string, to: string, ext: string): string {
  const slug = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
  const parts = [slug(from), slug(to)].filter(Boolean);
  return `travelcho${parts.length ? `-${parts.join('-to-')}` : ''}.${ext}`;
}
