import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect } from "vitest";

/**
 * Hears what a file's screens say in their status regions, and keeps it.
 *
 * A form says its message, waits 90 ms and then calls `onSuccess`
 * (`ui/use-form-submit.ts`), which often takes the form off the page. A
 * test that looks for the message on the page has those 90 ms to look, and
 * a busy machine misses them (#2318). What was said stays said, so ask
 * that instead:
 *
 * ```ts
 * const heard = hearStatus();
 * await heard("Removed.");
 * ```
 *
 * Called once, at the top of a file: it listens afresh in each test.
 */
export function hearStatus() {
  const said: { region: Element; text: string }[] = [];
  const watch = new MutationObserver((changes) => {
    for (const { target, addedNodes } of changes) {
      for (const node of [target, ...addedNodes]) {
        for (const region of regionsAt(node)) {
          said.push({ region, text: region.textContent });
        }
      }
    }
  });
  beforeEach(() => {
    said.length = 0;
    watch.observe(document.body, {
      characterData: true,
      childList: true,
      subtree: true,
    });
  });
  afterEach(() => {
    watch.disconnect();
  });
  /**
   * Waits until a status region has said exactly `text`, on the page still
   * or not. Given `inside`, only one of its own regions counts: a row that
   * has left the list still holds the region it spoke through.
   */
  return async function heard(text: string, inside?: Element): Promise<void> {
    await waitFor(() => {
      const sentences = said
        .filter(({ region }) => inside?.contains(region) ?? true)
        .map((each) => each.text);
      expect(sentences).toContain(text);
    });
  };
}

/**
The status regions a change touched: the one it is in, and any it holds.
*/
function regionsAt(node: Node): Element[] {
  const element = node instanceof Element ? node : node.parentElement;
  if (element === null) return [];
  const around = element.closest("[role='status']");
  return [
    ...(around === null ? [] : [around]),
    ...element.querySelectorAll("[role='status']"),
  ];
}
