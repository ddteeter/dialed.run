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

/**
 * DYNAMIC_TYPE — round 72, iOS-1 item 3. The Apple text style each step scales
 * with, and the largest text size it follows. Reading text grows to AX5.
 * Display, title and MONO.lg stop at AX2, so a long word still fits a line and
 * a title still reads as the title. Tracking is em, so it scales with the size.
 */
export const DYNAMIC_TYPE = {
  display: { relativeTo: 'largeTitle', largest: 'accessibility2' },
  title: { relativeTo: 'title2', largest: 'accessibility2' },
  heading: { relativeTo: 'title3', largest: 'accessibility5' },
  lead: { relativeTo: 'body', largest: 'accessibility5' },
  body: { relativeTo: 'subheadline', largest: 'accessibility5' },
  small: { relativeTo: 'footnote', largest: 'accessibility5' },
  micro: { relativeTo: 'caption', largest: 'accessibility5' },
  field: { relativeTo: 'callout', largest: 'accessibility5' },
  'mono-xs': { relativeTo: 'caption2', largest: 'accessibility5' },
  'mono-sm': { relativeTo: 'caption2', largest: 'accessibility5' },
  'mono-md': { relativeTo: 'footnote', largest: 'accessibility5' },
  'mono-lg': { relativeTo: 'title2', largest: 'accessibility2' },
};

/** An icon that carries meaning grows with the text step beside it, to that step's own limit (round 72, iOS-1 item 10l). System chrome keeps its own sizes. */
export const ICON_SCALING = 'with-adjacent-text';

/** What the layout does from AX1 up (round 72, iOS-1 item 3). Text wraps; it is never truncated to fit. */
export const ACCESSIBILITY_LAYOUT = [
  'The verdict scale is five full-width rows, coldest first.',
  'The closet grid is one column.',
  'A row stacks: the name above its values.',
  'Chips wrap onto more lines.',
  'Buttons are full width and stacked.',
];

/**
 * MONO_FLOOR — round 72, iOS-1 item 4. The smallest mono size at the default
 * text size, in points: Apple's minimum. MONO.xs is drawn at this on iOS and
 * keeps its own tracking; the web keeps 10.
 */
export const MONO_FLOOR = 11;

// Round 72, iOS-1 item 5: TYPE.field stays 16 on iOS, read from tokens.js.

/**
 * NAVIGATION — round 72, iOS-1 item 6. What each phone-column type in
 * motion.js NAV becomes. iOS draws every transition. Steps inside a full-screen
 * flow are pushes, and the flow closes only by Cancel or by finishing.
 */
export const NAVIGATION = {
  push: 'push',
  rise: 'fullScreenCover',
  panel: 'sheet',
  cut: 'cut',
};

/** Edges whose behaviour the type alone does not say (round 72, iOS-1 item 6). */
export const NAVIGATION_NOTES = [
  { edge: 'Signed out ↔ signed in', type: 'cut', note: 'The whole root swaps, with no animation.' },
  { edge: 'Deep link / notification tap → any', type: 'cut', note: "The screen's tab root sits behind it, so Back works. Leaving a form with typed input asks first (item 7i)." },
];

/**
 * HAPTICS — round 72, iOS-1 item 7d. Each event's system feedback. They follow
 * the iOS setting; the app has no switch. One action gives one tap: when the
 * verdict locks and the run is logged in the same step, it is felt once.
 */
export const HAPTICS = {
  verdictChoice: 'selection',
  verdictLock: 'success',
  runLogged: 'success',
  navigation: 'none',
};

/**
 * FEED_STALE_MINUTES — round 72, iOS-1 item 7i. Returning to the app or the
 * Feed tab reloads a feed older than this, keeping the runner's place.
 */
export const FEED_STALE_MINUTES = 5;
