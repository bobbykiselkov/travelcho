import { indicatorStyle, useIndicator } from '@/lib/motion';
import { TRANSPORT } from '@/lib/transport';
import { TRANSPORT_MODES, type TransportMode } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Icon } from './Icon';

/** A pill filled with the mode colour: icon and label (or `children`) in `mode-foreground`. */
export function ModeChip({ mode, children, className }: { mode: TransportMode; children?: React.ReactNode; className?: string }) {
  return (
    <span
      style={{ backgroundColor: TRANSPORT[mode].color }}
      className={cn('inline-flex h-8 flex-none items-center gap-1.5 rounded-full pr-3 pl-2.5 text-[13px] leading-4 font-bold text-mode-foreground', className)}
    >
      <Icon name={mode} size={16} />
      {children ?? TRANSPORT[mode].label}
    </span>
  );
}

/**
 * Segmented control for choosing how to travel (a radio group). The selected option fills
 * with its mode colour and shows its label; the others show their icon, with the label kept
 * for screen readers. Arrow keys move the selection. The fill is one highlight that slides (and
 * recolours) to the newly chosen mode.
 */
export function ModeSelector({ value, onChange, className, 'aria-label': ariaLabel = 'Travel mode' }: {
  value: TransportMode;
  onChange: (mode: TransportMode) => void;
  className?: string;
  'aria-label'?: string;
}) {
  const { ref: group, box, ready } = useIndicator<HTMLDivElement>('[aria-checked="true"]', value);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = TRANSPORT_MODES.indexOf(value);
    const next = TRANSPORT_MODES[(i + step + TRANSPORT_MODES.length) % TRANSPORT_MODES.length];
    onChange(next);
    requestAnimationFrame(() => group.current?.querySelector<HTMLElement>(`[data-mode="${next}"]`)?.focus());
  };

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn('group/modes glass-row relative flex w-full gap-0.5 rounded-full p-1', className)}
    >
      <span
        aria-hidden
        data-ready={ready || undefined}
        // The chosen mode's hover shows on the highlight that paints it.
        className="slide-indicator group-has-[[aria-checked=true]:hover]/modes:opacity-85"
        style={{ ...indicatorStyle(box), backgroundColor: TRANSPORT[value].color }}
      />
      {TRANSPORT_MODES.map((m) => {
        const on = m === value;
        const { label } = TRANSPORT[m];
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            data-mode={m}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(m)}
            className={cn(
              // The layout settles at once; the highlight does the moving, so it can measure where to go.
              'pressable relative inline-flex h-9 min-w-9 cursor-pointer items-center justify-center gap-2 rounded-full text-[13px] leading-4 font-bold',
              // A pill: optical padding, the icon centred on the rounded end (index.css `optical-pad`).
              on ? 'optical-pad grow px-(--pad-x) text-mode-foreground [--icon:18px] [--pad-edge:3.86px] [--pad-y:10px]' : 'flex-1 text-muted-foreground hover:bg-glass-tint hover:text-foreground',
            )}
          >
            <Icon name={m} size={18} />
            <span className={on ? undefined : 'sr-only'}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
