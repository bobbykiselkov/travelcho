/**
 * The Routescape icon set: 24px grid, 1.75px stroke, round caps and joins, drawn in currentColor.
 * Kept as plain data so React (`components/routescape/Icon`) and DOM markers (`iconMarkup`) share it.
 */

type Shape =
  | ['path', { d: string }]
  | ['circle', { cx: number; cy: number; r: number; fill?: string; stroke?: string }]
  | ['rect', { x: number; y: number; width: number; height: number; rx: number }];

const P = (d: string): Shape => ['path', { d }];
const Ci = (cx: number, cy: number, r: number): Shape => ['circle', { cx, cy, r }];
const Dot = (cx: number, cy: number, r: number): Shape => ['circle', { cx, cy, r, fill: 'currentColor', stroke: 'none' }];

export const ICONS = {
  car: [P('M5 17v-5.4l1.7-4.2A2 2 0 0 1 8.6 6h6.8a2 2 0 0 1 1.9 1.4L19 11.6V17'), P('M3.5 17h17'), P('M5 11.5h14'), P('M6.5 17v2.2M17.5 17v2.2'), Dot(8.3, 14.3, 0.9), Dot(15.7, 14.3, 0.9)],
  train: [['rect', { x: 5, y: 3.5, width: 14, height: 13, rx: 3.5 }], P('M5 10.5h14'), Dot(9, 13.5, 0.9), Dot(15, 13.5, 0.9), P('M8.5 20.5l2-4M15.5 20.5l-2-4')],
  bus: [['rect', { x: 4, y: 4, width: 16, height: 13.5, rx: 3 }], P('M4 11h16'), P('M7 17.5V20M17 17.5V20'), Dot(8, 14.3, 0.9), Dot(16, 14.3, 0.9)],
  boat: [P('M3.5 15.5l1.6 3.2a1.5 1.5 0 0 0 1.3.8h11.2a1.5 1.5 0 0 0 1.3-.8l1.6-3.2z'), P('M7 15.5V11h10v4.5'), P('M12 11V5.5h3')],
  walk: [Ci(13.5, 4.6, 1.9), P('M13 8.6l-2.4 5 3.2 2.4.9 4.8'), P('M10.6 13.6L8.6 20.4'), P('M8.2 11.4l3.6-2 3.6 2.6')],
  bike: [Ci(6, 16, 3.5), Ci(18, 16, 3.5), P('M6 16l3.2-6.6h5.6L18 16'), P('M9.2 9.4L12.4 16H6'), P('M8 7.4h2.6'), P('M14.8 9.4l-.9-2.4h2.2')],
  plane: [P('M12 2.8c1 0 1.7.8 1.7 1.8v5.1l7.3 4.4v1.8l-7.3-2.2v4.4l2 1.5v1.6L12 19.5l-3.7 1.1V19l2-1.5v-4.4L3 15.3v-1.8l7.3-4.4V4.6c0-1 .7-1.8 1.7-1.8z')],
  search: [Ci(11, 11, 6.5), P('M16 16l4 4')],
  plus: [P('M12 5v14M5 12h14')],
  x: [P('M6 6l12 12M18 6L6 18')],
  pin: [P('M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z'), Ci(12, 10, 2.3)],
  route: [Ci(6, 18, 2.2), Ci(18, 6, 2.2), P('M8.2 18H14a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5.8')],
  swap: [P('M7 4v14M7 18l-3-3M7 18l3-3M17 20V6M17 6l-3 3M17 6l3 3')],
  grip: [Dot(9, 6, 1.2), Dot(15, 6, 1.2), Dot(9, 12, 1.2), Dot(15, 12, 1.2), Dot(9, 18, 1.2), Dot(15, 18, 1.2)],
  clock: [Ci(12, 12, 8.5), P('M12 7.5V12l3 2')],
  distance: [P('M4 12h16M4 12l3-3M4 12l3 3M20 12l-3-3M20 12l-3 3')],
  check: [P('M5 12.5l4.5 4.5L19 7.5')],
  chevron: [P('M6.5 9.5l5.5 5.5 5.5-5.5')],
  layers: [P('M12 4l8.5 4.5L12 13 3.5 8.5z'), P('M3.5 12.5L12 17l8.5-4.5')],
  locate: [Ci(12, 12, 6), Dot(12, 12, 1.8), P('M12 3v3M12 18v3M3 12h3M18 12h3')],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof ICONS;

const attrName = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const cache = new Map<string, string>();

/** SVG markup for an icon, for map markers built as DOM elements. Colour follows CSS `color`. */
export function iconMarkup(name: IconName, size = 20, strokeWidth = 1.75): string {
  const key = `${name}:${size}:${strokeWidth}`;
  let svg = cache.get(key);
  if (!svg) {
    const body = ICONS[name]
      .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${attrName(k)}="${v}"`).join(' ')}/>`)
      .join('');
    svg = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    cache.set(key, svg);
  }
  return svg;
}
