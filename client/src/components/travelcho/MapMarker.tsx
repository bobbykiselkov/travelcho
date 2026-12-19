import { cn } from '@/lib/utils';

export type MarkerKind = 'start' | 'stop' | 'end';

const BODY: Record<MarkerKind, string> = {
  start: 'fill-foreground',
  stop: 'fill-card',
  end: 'fill-brand',
};
const LABEL: Record<MarkerKind, string> = {
  start: 'fill-background',
  stop: 'fill-foreground',
  end: 'fill-brand-foreground',
};

/**
 * Teardrop pin, as on the map: start in ink, stops white and numbered, destination in brand.
 * The map draws the same shape as DOM markup (see MapView).
 */
export function MapMarker({ kind, label, size = 28, className }: { kind: MarkerKind; label?: string; size?: number; className?: string }) {
  return (
    <svg width={size * 0.8} height={size} viewBox="0 0 32 40" aria-hidden className={cn('block flex-none overflow-visible drop-shadow-[0_2px_3px_#0000003d]', className)}>
      <path
        className={cn('stroke-foreground', BODY[kind])}
        d="M16 38.5S3 26.5 3 16a13 13 0 0 1 26 0c0 10.5-13 22.5-13 22.5z"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {label && (
        <text className={cn('font-heading', LABEL[kind])} x={16} y={20.5} textAnchor="middle" fontSize={14} fontWeight={700}>
          {label}
        </text>
      )}
    </svg>
  );
}
