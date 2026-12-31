/**
 * @file utils/photoSize.js
 * @description Smaller copies of private photos that a screen may ask for with `?size=`.
 */

/** Longest width in pixels of each copy. */
export const PHOTO_WIDTHS = Object.freeze({ thumb: 480, view: 1280 });

/**
 * Any other value gets the original photo, so older screens keep working.
 * @param {{ size?: unknown }} [query]
 * @returns {'thumb'|'view'|undefined}
 */
export const photoSizeOf = ({ size } = {}) => (
  typeof size === 'string' && Object.hasOwn(PHOTO_WIDTHS, size) ? size : undefined
);
