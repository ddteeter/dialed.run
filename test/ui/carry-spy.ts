import { onTestFinished, vi } from "vitest";

import * as formSubmit from "../../src/ui/use-form-submit";

/**
 * Which noun each form hands `useFormSubmit` as its Au7 carry (D-155):
 * every distinct one the forms rendered since the last call, and forget
 * them. A form that renders twice carries once.
 *
 * What the carry *does* — a lapsed save goes to log-in under that noun —
 * is `test/ui/session-lapse.dom.test.tsx`'s. A form's own test only needs
 * to see which noun the form chose, and the real hook still runs, so
 * nothing else about the form changes.
 *
 * A test calls it once before it renders, which starts the watch, and
 * again to read. It watches the loaded module rather than replacing it
 * with `vi.mock`: a mock only reaches a module nothing has loaded yet, so
 * those tests passed only while each file had a module graph of its own
 * (#1891).
 */
export function carriedSince(): unknown[] {
  const watch = vi.spyOn(formSubmit, "useFormSubmit");
  onTestFinished(() => {
    watch.mockRestore();
  });
  const seen = new Set(watch.mock.calls.map(([options]) => options.carry));
  watch.mockClear();
  return [...seen];
}
