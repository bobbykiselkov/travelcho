import { useId } from 'react';

/** Wordmark letters: stroked outlines on a 50-unit-high grid, each translated into place. */
const WM: { x: number; d?: string; c?: [number, number, number][]; dot?: [number, number, number] }[] = [
  { x: -3, d: 'M9 1 V24 C9 28 11 30 15 30 H17 M3 10 H16' },
  { x: 21.5, d: 'M2 10 V30 M2 19 C2 13 6 10 12 10' },
  { x: 42, d: 'M19 10 V30', c: [[10, 20, 9]] },
  { x: 66.5, d: 'M2 10 L11 30 L20 10' },
  { x: 91.5, d: 'M2 20 H20 C20 13 16 10 11 10 C6 10 2 14 2 20 C2 26 6 30 11 30 C14.5 30 17.5 28.5 19.5 25.5' },
  { x: 119, d: 'M2 1 V30' },
  { x: 128.5, d: 'M19.5 14.5 C17.5 11.5 14.5 10 11 10 C6 10 2 14 2 20 C2 26 6 30 11 30 C14.5 30 17.5 28.5 19.5 25.5' },
  { x: 155.5, d: 'M2 1 V30 M2 19 C2 13 6 10 11 10 C16 10 20 13 20 19 V30' },
  { x: 183, c: [[11, 20, 9]], dot: [11, 20, 3.4] },
];

/** The Travelcho lockup: the glass tile with the lime T-shaped route, then the wordmark. Follows the theme. */
export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  const id = useId().replace(/[^A-Za-z0-9]/g, '');
  const u = (s: string) => `url(#${id}${s})`;
  return (
    <svg role="img" aria-label="Travelcho" height={size} width={size * (275 / 64)} viewBox="0 0 275 64" className={className}>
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
        <path d="M45 40 H98" fill="none" stroke={u('l')} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M66 40 V90" fill="none" stroke={u('l')} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={30} cy={40} r={12.5} fill="none" stroke="#F4F8FA" strokeWidth={4.5} />
        <circle cx={66} cy={90} r={18} fill="#C6F25B" fillOpacity={0.24} />
        <circle cx={66} cy={90} r={10.5} fill="#C6F25B" />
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
