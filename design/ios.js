/**
 * dialed.run — iOS contract: the values the iPhone app needs that the shared
 * contracts (tokens.js, motion.js, icons.js, Theme.dc.html T1) do not carry.
 * Drawn on `iOS Contract.dc.html`. Only ruled values live here; a value still
 * open stays in the app's provisional list until its ruling lands.
 */

/**
 * BOLD_TEXT — round 72, iOS-1 item 1. The weight each family's weight becomes
 * when Bold Text is on in iOS Settings. With it off, WEIGHT in tokens.js
 * applies unchanged. Archivo 800 exists for this map only: never type it as a
 * resting weight. Archivo Black has one cut and does not move.
 */
export const BOLD_TEXT = {
  display: { 400: 400 },
  text: { 400: 600, 600: 700, 700: 800 },
  mono: { 400: 500 },
};
