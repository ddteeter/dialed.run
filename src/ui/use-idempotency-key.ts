import { useCallback, useRef, useState } from "react";

import { newUlid } from "../lib/ids";

/**
 * One key per composed submission (CLAUDE.md law 8b).
 *
 * Minted when the form mounts, carried by every retry of *that* submission,
 * and rotated after a success so a genuine second save on the same mount
 * gets its own. Without it the server cannot tell a double-click, a browser
 * replaying a POST, and a retry over a flaky connection from someone
 * deliberately adding two of the same thing — and the cost of guessing
 * wrong is a duplicate the user has to notice and delete.
 *
 * Here rather than in a lane because four forms need it and each writing
 * its own `useState(() => newUlid())` is how the same three-line rule ends
 * up with four subtly different lifetimes. `rotate()` after the await that
 * succeeded, never in a `finally` — a failed submit has to keep its key or
 * the retry is a new request.
 *
 * The Forms & failure contract (`product.md`) will fold this into
 * `useFormSubmit`; until then it stands alone so the key is not optional
 * while the primitive is being built.
 */
export function useIdempotencyKey(): {
  idempotencyKey: string;
  rotate: () => void;
} {
  const [idempotencyKey, setKey] = useState(() => newUlid());
  // Equivalent: stryker's replacement for an empty dependency array is a
  // constant array, which is exactly as stable as `[]`, so `rotate` keeps
  // its identity either way and no caller can tell.
  // Stryker disable ArrayDeclaration
  const rotate = useCallback(() => {
    setKey(newUlid());
  }, []);
  // Stryker restore ArrayDeclaration
  return { idempotencyKey, rotate };
}

/**
 * One key a file picked (law 8b; #1407, design 325): the same file sends
 * the same key, so Try again resends it, and a file picked after it sends
 * its own. Kept per file rather than rotated, since a pick after a refusal
 * uploads at once, before a rotated key would render.
 */
export function useKeyPerFile(): (file: File) => string {
  const keys = useRef(new WeakMap<File, string>());
  return (file) => {
    const known = keys.current.get(file);
    if (known !== undefined) return known;
    const minted = newUlid();
    keys.current.set(file, minted);
    return minted;
  };
}
