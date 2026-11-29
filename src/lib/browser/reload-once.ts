/**
 * Reload the page to recover from a script that failed to load, at most
 * once a minute (#1251).
 *
 * A reload fetches the document again, and the document names the current
 * deploy's chunks. That is the whole recovery for a tab left open across a
 * deploy. If the reload's own page fails the same way, the second call lands
 * inside the window and refuses, so the screen says so instead of reloading
 * forever. The window, rather than a flag that never clears (TanStack's
 * guard in `lazyRouteComponent`), lets a later deploy in the same tab
 * recover too.
 *
 * Kept in `sessionStorage`, which survives a reload and is per tab. Where
 * it is missing or refused, nothing can remember the reload, so nothing
 * reloads: a refused guard would be a loop.
 */

/**
The key in `sessionStorage`. Changing it costs one extra reload, once.
*/
const RELOADED_AT_KEY = "dialed.run:reloaded-at";

/**
The shortest time between two recovery reloads, in seconds.
*/
export const RELOAD_WINDOW_SECONDS = 60;

export function didReloadOnce({
  storage,
  now,
  reload,
}: Readonly<{
  /**
  `() => sessionStorage`, read inside the guard: reading it can throw.
  */
  storage: () => Pick<Storage, "getItem" | "setItem">;
  /**
  `nowSeconds()`.
  */
  now: number;
  reload: () => void;
}>): boolean {
  try {
    const store = storage();
    const last = Number(store.getItem(RELOADED_AT_KEY));
    if (now - last < RELOAD_WINDOW_SECONDS) return false;
    store.setItem(RELOADED_AT_KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}
