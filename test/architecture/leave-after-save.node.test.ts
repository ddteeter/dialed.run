import ts from "typescript";
import { describe, expect, it } from "vitest";

import { pickNodes } from "../../scripts/diagrams/syntax";
import { membersReadAt, SourceTree, treeOf } from "./source-tree";

/**
 * A page left after a save is left with `useLeaveChanged` (#2566). The
 * router keeps the pages a runner has seen and draws the kept copy first, so
 * a plain `useNavigate` after a save shows the next page as it was before
 * it: a closet without the piece just added.
 *
 * What a page does before it leaves can't be read from its syntax: two of
 * the five faults behind this handed the navigation on by name. So every
 * file that navigates by hand is listed, with why the kept copy is right
 * there. A new page that saves and leaves takes `useLeaveChanged`, and one
 * that doesn't save says so here.
 *
 * It cannot see a save added later to a file on the list, or a page that
 * saves and stays, then is left by an ordinary link.
 */
const PLAIN: Readonly<Record<string, string>> = {
  "src/lib/browser/use-leave-changed.ts": "it is `useLeaveChanged`",
  "src/modules/account/use-go-home.ts":
    "the page it goes to shows nothing the terms answer or a kept account changed",
  "src/modules/auth/components/SystemState.tsx":
    "to log in, when a page couldn't be read because the session had lapsed",
  "src/modules/notifications/components/NotificationList.tsx":
    "Mark all read stays on the same page",
  "src/modules/runs/imports/components/ParsedCard.tsx":
    "the kit page of a run just uploaded, which has no kept copy",
  "src/modules/safety/runners/components/DeskRunners.tsx":
    "a search, which saves nothing",
  "src/routes/account/$section.tsx":
    "stays on the same page, and takes a used link out of its address",
  "src/routes/auth/signup.tsx":
    "Check your email shows only the address, which goes with it",
  "src/routes/call/index.tsx": "a change to the ask, which saves nothing",
  "src/routes/closet/index.tsx": "a filter, which saves nothing",
  "src/routes/feed/attach.$runId.tsx": "opens and shuts the kit picker",
  "src/routes/feed/entry.$entryId.tsx":
    "stays on the same page, and says in its address what was saved",
  "src/routes/feed/pieces.$entryId.tsx":
    "opens and shuts the kit picker; its save leaves with `useLeaveChanged`",
  "src/routes/feed/verdict.$entryId.tsx":
    "opens and shuts Anything specific?; its save leaves with `useLeaveChanged`",
  "src/routes/onboarding/calibrate.tsx":
    "only the order of the tap list follows the city",
  "src/routes/onboarding/handle.tsx":
    "the city step shows no handle, and home waits for a fresh read",
  "src/routes/onboarding/name.tsx":
    "the last step shows nothing that was saved",
  "src/ui/TabBar.tsx": "a tab, which saves nothing",
  "src/ui/TopBar.tsx": "a link in the bar, which saves nothing",
  "src/ui/session-lapse.tsx": "to log in, after a save that was refused",
  "src/ui/terms-refusal.tsx": "to the terms, after a save that was refused",
};

/**
 * Whether a node is a way to navigate by hand: `useNavigate`, a route's own
 * or the package's, under whatever name; the `Navigate` element; or
 * `navigate` read off the router.
 */
function isPlainNavigation(node: ts.Node): boolean {
  return (
    (ts.isIdentifier(node) &&
      (node.text === "useNavigate" || node.text === "Navigate")) ||
    membersReadAt(node).some(({ name }) => name === "navigate")
  );
}

function navigatingIn(tree: SourceTree): Set<string> {
  return new Set(
    tree
      .naming("avigate")
      .filter(
        (file) =>
          pickNodes(file, (node) => isPlainNavigation(node) || undefined)
            .length > 0,
      )
      .map(({ fileName }) => fileName),
  );
}

function doesNavigate(source: string): boolean {
  return navigatingIn(new SourceTree({ "src/a.tsx": source })).size > 0;
}

describe("a page left after a save leaves with useLeaveChanged", () => {
  it("lists every file that navigates by hand, and no other", () => {
    // Stryker's rewrite keeps every name, so its files are read too.
    const tree = treeOf("src/**/*.{ts,tsx}", () => true);
    expect(
      navigatingIn(tree),
      "leave a page after a save with useLeaveChanged; a file that navigates and saves nothing goes in PLAIN, with why",
    ).toEqual(new Set(Object.keys(PLAIN)));
  });

  it.each([
    [
      "the hook",
      'import { useNavigate } from "@tanstack/react-router"; const go = useNavigate();',
    ],
    [
      "the hook under another name",
      'import { useNavigate as useGo } from "@tanstack/react-router"; const go = useGo();',
    ],
    ["a route's own hook", "const go = Route.useNavigate();"],
    ["the router's navigate", 'void router.navigate({ to: "/closet" });'],
    [
      "navigate taken off the router",
      "const { navigate: go } = useRouter(); void go({});",
    ],
    ["the element", 'const page = <Navigate to="/closet" />;'],
  ])("sees %s", (_name, source) => {
    expect(doesNavigate(source)).toBe(true);
  });

  it.each([
    [
      "useLeaveChanged",
      'const navigate = useLeaveChanged(); void navigate({ to: "/closet" });',
    ],
    ["a link", 'const link = <Link to="/closet">Closet</Link>;'],
    ["a comment", "// useNavigate would show the old copy\nconst a = 1;"],
    ["a word in a text", 'const kind = "navigate";'],
  ])("passes %s", (_name, source) => {
    expect(doesNavigate(source)).toBe(false);
  });
});
