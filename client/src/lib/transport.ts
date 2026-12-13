import type { TransportMode } from './types';

export interface TransportInfo {
  label: string;
  /** The mode's colour as a CSS value (`var(--mode-…)`), for styles. Use `modeColor` where a literal is needed. */
  color: string;
  /** Side-view icons face right; mirrored on the map when heading west. */
  facesRight: boolean;
  /** How the route is shaped, shown in the picker. */
  hint: string;
}

/**
 * Each mode owns one colour token, always paired with its icon (`Icon name={mode}`),
 * its label and its own line style (see mapLayers.ts), never told apart by hue alone.
 */
export const TRANSPORT: Record<TransportMode, TransportInfo> = {
  walk: { label: 'Walk', color: 'var(--mode-walk)', facesRight: true, hint: 'Follows footpaths' },
  bike: { label: 'Bike', color: 'var(--mode-bike)', facesRight: true, hint: 'Follows cycle routes' },
  car: { label: 'Car', color: 'var(--mode-car)', facesRight: true, hint: 'Follows roads' },
  bus: { label: 'Bus', color: 'var(--mode-bus)', facesRight: true, hint: 'Follows roads' },
  train: { label: 'Train', color: 'var(--mode-train)', facesRight: true, hint: 'Follows rail lines' },
  boat: { label: 'Boat', color: 'var(--mode-boat)', facesRight: true, hint: 'Follows ferry and shipping lanes' },
  plane: { label: 'Plane', color: 'var(--mode-plane)', facesRight: false, hint: 'Flies a great-circle arc' },
};

/** A design token's current value (for MapLibre, which can't read CSS variables). */
export function token(name: string, fallback = '#000000'): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return v || fallback;
}

/** The mode's colour as a literal in the current theme. */
export const modeColor = (mode: TransportMode): string => token(`mode-${mode}`);
