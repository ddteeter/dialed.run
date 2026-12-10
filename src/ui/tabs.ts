import { useRouterState, type LinkProps } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { isLogFlowPath, isRoutePath } from "../lib/nav-types";

/**
 * The bar's destinations, and which seat is lit.
 *
 * **One table, two bars.** Below `BREAKPOINT.wide` the five entries are
 * the phone's tab bar; from 720 up the four tabs are text links in
 * `TopBar` and the launcher is the pink pill beside them (Desktop
 * Contract DS1: *"the four tabs become four text links in the bar, same
 * order"*). Same order is the load-bearing half — a second array would
 * satisfy it on the day it was written and nothing would hold it there,
 * which is exactly the "rival truth" CLAUDE.md's §Derive, don't mirror
 * describes.
 *
 * It lives in its own file rather than in `TabBar.tsx` so the wide bar can
 * import the table without importing the phone bar's markup.
 */

/**
 * The five bar entries, in order. The indicator's position is this array's
 * index, so the order here is load-bearing twice over.
 *
 * **`+ Log` is a launcher, not a tab** (design round 12, `NAV`'s
 * `+ Add (bar launcher) -> Log a run` row, drawn `+ Log` since Round 71): logging a run is a task laid
 * on top of wherever you were, not a place in the bar you travel to. So
 * the indicator never travels to it.
 */
export const TABS = [
  { to: "/feed", label: "Feed" },
  { to: "/closet", label: "Closet" },
  // One name at every width, "Log a run"; the phone's glyph-sized seat
  // draws "+ Log" and the top bar "+ Log a run" (Round 71 · 414, amending
  // round 15).
  { to: "/runs/new", label: "+ Log", name: "Log a run", launcher: true },
  { to: "/call", label: "Call" },
  // Points at lane 104's own profile route until a `you/` lane exists.
  //
  // Settings and the blocked list are under You (round 22, item 20: "Index
  // keeps the tab bar (it's under You); sub-pages keep it too"), but their
  // routes live in other directories — so the tab names them, rather than
  // the bar lighting nothing on a screen it is supposed to hold. The
  // account pages are Settings sub-pages too, reached from the same index
  // (#632 B-04), and round 22's R list and run detail boards light YOU
  // (#632 D1-19). `/runs` owning `/runs/new` changes nothing there: the log
  // flow lights the tab the runner came from (`tabToLight`), never by path.
  {
    to: "/feed/me",
    label: "You",
    also: [
      "/onboarding/settings",
      "/safety/blocked",
      "/account/$section",
      "/account/username",
      "/runs",
    ],
  },
] as const satisfies readonly {
  to: NonNullable<LinkProps["to"]>;
  label: string;
  /**
  The launcher's name, the same in both bars, where its label is not.
  */
  name?: string;
  launcher?: boolean;
  also?: readonly NonNullable<LinkProps["to"]>[];
}[];

/**
 * The launcher's seat, so the wide bar can render the pill without typing
 * `/runs/new` a second time.
 *
 * A tuple index rather than a `.find()`, because a search returns
 * `| undefined` and the fallback arm would be a branch no input can take —
 * an unkillable mutant in place of a fact the type already knows. `TABS`
 * is `as const`, so this is the launcher's own literal type and
 * `test/ui/tabs.test.ts` pins that the seat this names really is the one
 * with the flag.
 */
export const LAUNCHER = TABS[2];

/**
 * When the router may call a bar link the current *page*: on its own path
 * and nowhere beneath it, whatever the query says.
 *
 * TanStack's `Link` sets `aria-current="page"` on a prefix match by
 * default, so on `/feed/attach/…` and `/feed/entry/…` the Feed tab and the
 * wordmark both said "current page" while the runner was somewhere else.
 * A lit tab beneath its own page is the current item in the set, which is
 * `"true"` and is the bar's to say, not the router's. `includeSearch` is
 * off because `/feed?view=following` is still the Feed page.
 */
export const PAGE_ONLY = { exact: true, includeSearch: false } as const;

/**
 * Whether `route` owns `pathname` — it is the path, or an ancestor of it.
 *
 * A route and not a prefix: `/feed` must not claim `/feedback`, were one
 * ever to exist. Compared segment by segment, as many as the route has, so
 * a param such as `/account/$section` owns `/account/email` the way the
 * router's own pattern does.
 */
function isOwnerOf(route: string, pathname: string): boolean {
  const depth = route.split("/").length;
  return isRoutePath(route, pathname.split("/").slice(0, depth).join("/"));
}

/**
 * A tab's own path, then anything else it holds.
 *
 * A branch rather than `tab.also ?? []`: the fallback array was a literal
 * no path could tell from any other — `/…` never begins with whatever a
 * mutant puts in it — while each arm here is a different, observable set.
 */
function ownedRoutes(tab: {
  to: string;
  also?: readonly string[];
}): readonly string[] {
  return tab.also === undefined ? [tab.to] : [tab.to, ...tab.also];
}

/**
 * Which tab owns a path, or `undefined` when none does.
 *
 * **The deepest owner wins, and that is the whole reason this is a
 * function.** `/feed/me` is a descendant of `/feed`, so a first-match-wins
 * scan lights the Feed tab while the runner is looking at their own
 * profile.
 *
 * A path no tab owns — `/runs/manual`, `/onboarding/name` — returns
 * `undefined` and the indicator is not rendered at all. A tab bar that
 * kept pointing at wherever you were last is a tab bar that lies.
 */
export function activeTabIndex(
  pathname: string,
  tabs: readonly {
    to: string;
    launcher?: boolean;
    also?: readonly string[];
  }[] = TABS,
): number | undefined {
  let found: number | undefined;
  // `""` owns every path — "/feed".startsWith("/") — so the first tab that
  // matches always wins the seat, and after that a tab only takes it from
  // the incumbent by being *inside* it.
  //
  // Depth rather than string length, which is what this compared first.
  // The two agree on every input, because two distinct routes of equal
  // length cannot both own one pathname — one would have to be a prefix
  // of the other. That made `<` and `<=` indistinguishable: an equivalent
  // mutant with no test that could ever exist. Asking the question the
  // predicate already answers leaves nothing to suppress.
  let deepest = "";
  for (const { index, route } of seatRoutes(tabs)) {
    if (!isOwnerOf(route, pathname) || !isOwnerOf(deepest, route)) continue;
    found = index;
    deepest = route;
  }
  return found;
}

/**
 * Every route a seat owns, tagged with the seat.
 *
 * A launcher owns none: standing on `/runs/new` is being inside a flow,
 * not being on a tab, so nothing in the bar claims the seat. A tab owns
 * its own path and whatever it names in `also`, each a candidate on the
 * same terms — the deepest owner wins, whichever tab it belongs to.
 */
function seatRoutes(
  tabs: readonly { to: string; launcher?: boolean; also?: readonly string[] }[],
): { index: number; route: string }[] {
  // No accumulator: a starting array is a literal nothing can tell from any
  // other, since a stray entry owns no path and simply never matches.
  return tabs
    .map((tab, index) => ({ tab, index }))
    .filter(({ tab }) => tab.launcher !== true)
    .flatMap(({ tab, index }) =>
      ownedRoutes(tab).map((route) => ({ index, route })),
    );
}

/**
 * Which seat is lit: the tab that owns this path, or — inside the log flow
 * — the tab the runner was last actually on.
 *
 * **Inside the flow, path ownership is the wrong question.** Two of the
 * four steps live under `/feed` (`/feed/attach/…`, `/feed/verdict/…`), so
 * `activeTabIndex` lights Feed for them, which is Feed claiming a screen
 * the runner reached from Closet. The launcher row says the tab *beneath*
 * stays selected, and beneath means where they were.
 *
 * A pure function taking the memory as an argument rather than reading it,
 * so the case that matters most is reachable from a test: `undefined` is a
 * cold load straight into `/runs/new`, where the bar genuinely does not
 * know which tab the runner came from and says so by lighting none.
 */
export function tabToLight(
  pathname: string,
  lastOnTab: number | undefined,
): number | undefined {
  return isLogFlowPath(pathname) ? lastOnTab : activeTabIndex(pathname);
}

/**
 * The last tab the runner was actually standing on (R-80).
 *
 * Module scope and a one-field object, for the reasons `ui/FlowStep`'s
 * `flow.lastStep` gives and this shares: the bar is remounted by every
 * route, so component state cannot outlive a navigation, and assigning to
 * a bare module variable from inside a function is a lint error.
 *
 * **Written only from an effect**, which is what makes it safe on a server
 * that shares module scope between requests: effects do not run there, so
 * SSR always renders "no tab lit" and one runner's bar can never be
 * another's. The client's first render agrees, because a fresh document
 * starts with nothing here — a cold load of `/runs/new` genuinely does not
 * know which tab you came from, and says so by lighting none.
 *
 * **One memory, not one per bar.** Both bars are mounted at once and only
 * one is displayed, so a `bar` per component would leave the hidden one
 * remembering a different tab than the visible one — and which of the two
 * is which changes when the window is resized, with no remount to reset
 * it.
 */
export const bar: { lastOnTab?: number | undefined } = {};

/**
 * How long a route change may take before the bar says it is waiting.
 *
 * Round 22, X3: *"the destination's tab goes lit at once and gains
 * breathing brackets after 300ms. Under 300ms nothing shows."* A threshold
 * rather than a motion duration — nothing moves at it — which is why it
 * sits beside the table and not in `DURATION`.
 */
export const SLOW_ROUTE_MS = 300;

/**
 * Whether the router has been loading the next screen for longer than
 * `SLOW_ROUTE_MS`.
 *
 * The old screen stays up the whole time — there is no pending component
 * anywhere, which is X3's *"No skeleton, no top bar, no dimming"*. This
 * only says when the lit label starts breathing, and it resets the moment
 * the load settles, so a quick navigation shows nothing at all.
 */
export function useSlowRoute(): { isSlow: boolean } {
  const isLoading = useRouterState({ select: (state) => state.isLoading });
  const [hasWaited, setHasWaited] = useState(false);

  useEffect(() => {
    if (!isLoading) return;
    const timer = globalThis.setTimeout(() => {
      setHasWaited(true);
    }, SLOW_ROUTE_MS);
    return () => {
      // Settled: forget the wait, and never let a timer from this load
      // fire into the next one.
      globalThis.clearTimeout(timer);
      setHasWaited(false);
    };
  }, [isLoading]);

  return { isSlow: hasWaited };
}
