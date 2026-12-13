/**
 * Feature switches. Turning one off hides it from the UI; its code stays in place.
 */

/**
 * The 3D view (tilted map, terrain, 3D buildings, slower chase camera). Off for now: the
 * View 2D / 3D choice is hidden and playback always runs in 2D, whatever was saved before.
 * The 3D code in lib/animator.ts and lib/mapStyle.ts is kept; set this to true to bring it back.
 */
export const ENABLE_3D = false;
