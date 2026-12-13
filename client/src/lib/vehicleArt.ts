import { iconMarkup } from './icons';
import type { TransportMode } from './types';

/**
 * Markup for the travelling vehicle: the mode's Routescape icon, which map.css sets in a
 * bubble in the mode colour. Side-view icons face right, matching `facesRight` in transport.ts.
 */
export function vehicleSvg(mode: TransportMode): string {
  const svg = iconMarkup(mode, 22, 1.75);
  // The plane icon points up (north); the animator expects top-down plane art pointing right (east).
  return mode === 'plane' ? `<span class="vehicle-icon" style="transform: rotate(90deg)">${svg}</span>` : `<span class="vehicle-icon">${svg}</span>`;
}
