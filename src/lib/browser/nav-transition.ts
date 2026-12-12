import { viewTransitionTypesFor } from "../nav-types";
import type { NavChange } from "../nav-types";
import { WIDE_MEDIA_QUERY } from "./vitals";

/**
 * Whether the window is in NAV's wide columns right now: `BREAKPOINT.wide`,
 * the same query the layout's own `wide:` variant answers.
 *
 * Asked at each navigation rather than once, because a window that has
 * been resized since the last one is in the column it is in now.
 */
function isWideNow(): boolean {
  return matchMedia(WIDE_MEDIA_QUERY).matches;
}

/**
 * The router's `types`: the navigation's view-transition types, in the
 * window's column (#1739).
 *
 * Client-only, and that is where the router asks it: TanStack resolves
 * `types` inside `startViewTransition`, which never runs on the server.
 * The decision itself is `lib/nav-types`, which reads no window and so is
 * tested on its own; this adds only the window.
 */
export function navTransitionTypes(change: NavChange): string[] | false {
  return viewTransitionTypesFor(change, isWideNow());
}
