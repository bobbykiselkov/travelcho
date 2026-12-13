import { useId } from 'react';

/** Wordmark letters: stroked outlines on a 50-unit-high grid, each translated into place. */
const WM: { x: number; d?: string; c?: [number, number, number][]; dot?: [number, number, number] }[] = [
  { x: -2, d: 'M2 10 V30 M2 19 C2 13 6 10 12 10' },
  { x: 17.5, c: [[11, 20, 9]], dot: [11, 20, 3.4] },
  { x: 45.0, d: 'M2 10 V21 C2 27 6 30 11 30 C16 30 20 27 20 21 M20 10 V30' },
  { x: 71.5, d: 'M9 1 V24 C9 28 11 30 15 30 H17 M3 10 H16' },
  { x: 96.0, d: 'M2 20 H20 C20 13 16 10 11 10 C6 10 2 14 2 20 C2 26 6 30 11 30 C14.5 30 17.5 28.5 19.5 25.5' },
  { x: 122.5, d: 'M18 12.5 C16 10.8 13.6 10 11 10 C7 10 4 11.6 4 14.6 C4 17.6 7 18.6 11 19.6 C15 20.6 18 21.6 18 25.2 C18 28.4 15 30 11 30 C8 30 5 29.4 3 27.4' },
  { x: 148.0, d: 'M19.5 14.5 C17.5 11.5 14.5 10 11 10 C6 10 2 14 2 20 C2 26 6 30 11 30 C14.5 30 17.5 28.5 19.5 25.5' },
  { x: 176.0, d: 'M19 10 V30', c: [[10, 20, 9]] },
  { x: 200.5, d: 'M4 10 V40', c: [[13, 20, 9]] },
  { x: 230.0, d: 'M2 20 H20 C20 13 16 10 11 10 C6 10 2 14 2 20 C2 26 6 30 11 30 C14.5 30 17.5 28.5 19.5 25.5' },
];

/** The Routescape lockup: the glass tile with the lime R-shaped route, then the wordmark. Follows the theme. */
export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  const id = useId().replace(/[^A-Za-z0-9]/g, '');
  const u = (s: string) => `url(#${id}${s})`;
  return (
    <svg role="img" aria-label="Routescape" height={size} width={size * (317 / 64)} viewBox="0 0 317 64" className={className}>
      <g transform="scale(.5)">
        <defs>
          <linearGradient id={`${id}t`} x1={20} y1={4} x2={108} y2={126} gradientUnits="userSpaceOnUse">
            <stop stopColor="#1D5472" />
            <stop offset={1} stopColor="#071520" />
          </linearGradient>
          <linearGradient id={`${id}s`} x1={0} y1={0} x2={0} y2={1}>
            <stop stopColor="#FFFFFF" stopOpacity={0.34} />
            <stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
          </linearGradient>
          <linearGradient id={`${id}e`} x1={12} y1={6} x2={116} y2={122} gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" stopOpacity={0.75} />
            <stop offset={0.5} stopColor="#FFFFFF" stopOpacity={0.08} />
            <stop offset={1} stopColor="#C6F25B" stopOpacity={0.5} />
          </linearGradient>
          <linearGradient id={`${id}l`} x1={32} y1={34} x2={90} y2={90} gradientUnits="userSpaceOnUse">
            <stop stopColor="#EAFFAE" />
            <stop offset={1} stopColor="#C6F25B" />
          </linearGradient>
          <clipPath id={`${id}c`}>
            <rect width={128} height={128} rx={36} />
          </clipPath>
        </defs>
        <rect width={128} height={128} rx={36} fill={u('t')} />
        <g clipPath={u('c')}>
          <ellipse cx={40} cy={6} rx={78} ry={42} fill={u('s')} />
        </g>
        <rect x={1} y={1} width={126} height={126} rx={35} fill="none" stroke={u('e')} strokeWidth={2} />
        <path d="M32 75.5 V34 H58 C75 34 84 42 84 51 C84 60 75 68 58 68 H32" fill="none" stroke={u('l')} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M54 68 L90 90" fill="none" stroke={u('l')} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={32} cy={88} r={12.5} fill="none" stroke="#F4F8FA" strokeWidth={4.5} />
        <circle cx={90} cy={90} r={18} fill="#C6F25B" fillOpacity={0.24} />
        <circle cx={90} cy={90} r={10.5} fill="#C6F25B" />
      </g>
      <g transform="translate(82 14) scale(.9)">
        <g fill="none" stroke="var(--foreground)" strokeWidth={4.4} strokeLinecap="round" strokeLinejoin="round">
          {WM.map((g, i) => (
            <g key={i} transform={`translate(${g.x} 0)`}>
              {g.d && <path d={g.d} />}
              {g.c?.map(([cx, cy, r], j) => <circle key={j} cx={cx} cy={cy} r={r} />)}
              {g.dot && <circle cx={g.dot[0]} cy={g.dot[1]} r={g.dot[2]} fill="var(--brand-ink)" stroke="none" />}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}
