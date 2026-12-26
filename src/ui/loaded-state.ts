import { useState } from "react";

/**
 * A form's state that starts at what the page loaded and starts again
 * when the page loads something else (#2285). The router shows a page it
 * kept from an earlier visit while it reads again, so a form that only
 * read its first value kept showing what was saved before the last save.
 *
 * Followed by what was loaded, not by which object it came in: a page
 * read again with the same values leaves what the runner has typed since.
 * For a control whose saves carry a revision, `useFollowedState` follows
 * that instead (design 321).
 */
export function useLoadedState<T>(loaded: T): [T, (value: T) => void] {
  const [value, setValue] = useState(loaded);
  const [seen, setSeen] = useState(loaded);
  if (JSON.stringify(loaded) !== JSON.stringify(seen)) {
    setSeen(loaded);
    setValue(loaded);
  }
  return [value, setValue];
}
