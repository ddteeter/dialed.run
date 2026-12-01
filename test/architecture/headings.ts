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
