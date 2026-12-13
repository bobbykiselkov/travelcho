import { createElement } from 'react';
import { ICONS, type IconName } from '@/lib/icons';
import { cn } from '@/lib/utils';

interface Props {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  /** Accessible name. Without one the icon is decorative and hidden from assistive tech. */
  title?: string;
  className?: string;
  style?: React.CSSProperties;
}

/** A Routescape icon in currentColor. For anything the set lacks, use lucide at stroke 1.75. */
export function Icon({ name, size = 20, strokeWidth = 1.75, title, className, style }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn('block flex-none', className)}
      style={style}
    >
      {ICONS[name].map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}
