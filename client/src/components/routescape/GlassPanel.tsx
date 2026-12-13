import { cn } from '@/lib/utils';

type Props<T extends React.ElementType> = {
  as?: T;
  /** `strong` for sheets and dialogs: denser fill and a heavier blur. */
  strength?: 'regular' | 'strong';
  /** sm = space-3, md = space-5 (panels), lg = space-6. */
  padding?: 'none' | 'sm' | 'md' | 'lg';
} & Omit<React.ComponentProps<T>, 'as'>;

const PAD = { none: '', sm: 'p-3', md: 'p-5', lg: 'p-6' } as const;

/**
 * The liquid-glass container for anything that floats above the map. Sits directly on the
 * map; inside it use `glass-row` fields and rows, never another GlassPanel.
 */
export function GlassPanel<T extends React.ElementType = 'div'>({ as, strength = 'regular', padding = 'md', className, ...props }: Props<T>) {
  const Comp: React.ElementType = as ?? 'div';
  return <Comp className={cn('glass', strength === 'strong' && 'glass-heavy', PAD[padding], className)} {...props} />;
}
