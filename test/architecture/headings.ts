/**
 * What the two h1 checks share: `one-h1-per-route.test.ts` (each screen
 * has exactly one heading) and `one-h1-per-component.node.test.ts` (no
 * component's tree has two).
 *
 * A pushed page's heading stands in for its screen's (Round 54 · 164.3):
 * the screen stays mounted under the page, `hidden`, so its own h1 is not
 * exposed while the page's is. Both scans read source, not what is
 * exposed, so they are told: the push frame's file is not followed. What
 * is exposed is counted where it can be, in the dom tests of the screens
 * that push: test/modules/attach-kit.dom.test.tsx ("draws the pushed page
 * in A2's place…") and test/modules/verdict-form.dom.test.tsx (the
 * specifics page's test) each assert exactly one exposed level-1 heading
 * while pushed.
 */
export const STANDS_IN_FOR_THE_SCREEN: ReadonlySet<string> = new Set([
  "src/modules/feed/attach/components/PushPage.tsx",
]);

/**
 * F laid in a sheet (#1106): the sheet's title is its heading, and F draws
 * no h1 there, so A2, which opens it over an empty closet, keeps its one.
 * Not followed for the same reason as a pushed page; what is exposed is
 * counted in test/closet/add-piece.dom.test.tsx ("draws no heading, back
 * link or bell at the paste…") and test/modules/attach-kit.dom.test.tsx
 * (the empty closet's sheet).
 */
export const HEADED_BY_ITS_SHEET: ReadonlySet<string> = new Set([
  "src/modules/closet/components/AddPieceSheet.tsx",
]);

/**
 * A screen drawn instead of another, never beside it: H's "This runner
 * isn't here." is the page's h1 when no runner is shown, and the profile's
 * own h1 when one is (#1633 A33). The scans read source, so they would
 * count both alternatives. What is exposed is counted in
 * test/modules/handle.dom.test.tsx (`expectOneH1`).
 */
const AN_ALTERNATIVE_SCREEN: ReadonlySet<string> = new Set([
  "src/modules/feed/following/components/NoRunnerHere.tsx",
]);
/**
 * Whether neither scan follows into `path`.
 */
export function isNotFollowed(path: string): boolean {
  return (
    STANDS_IN_FOR_THE_SCREEN.has(path) ||
    HEADED_BY_ITS_SHEET.has(path) ||
    AN_ALTERNATIVE_SCREEN.has(path)
  );
}
