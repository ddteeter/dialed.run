import { useEffect, useState } from "react";

import { wasHydrated } from "./use-hydrated";

/**
 * Whether this render is the browser's, after hydration: `false` on the
 * server and in the hydration render, so the two agree, and `true` from
 * the effect on. Closet C draws its script-only controls (WORKS AT's bar,
 * the phone's one-open chip row) behind it, and the controls that work
 * without script until then (round 46 #109h).
 *
 * **Seeded from `wasHydrated`** (#1350): a screen reached by a client
 * navigation mounts long after the root stamped itself, so its first
 * render is already the browser's and draws the scripted controls, rather
 * than drawing the no-script ones for a frame and swapping them in an
 * effect later. `use-saved-page.ts` reads the stamp the same way (#837).
 *
 * No dependency array, as `ui/use-hydrated.ts` explains: setting the same
 * `true` again is free, and there is then no array for a mutant to swap.
 */
export function useIsHydrated(): boolean {
  const [isHydrated, setHydrated] = useState(wasHydrated);
  useEffect(() => {
    setHydrated(true);
  });
  return isHydrated;
}
