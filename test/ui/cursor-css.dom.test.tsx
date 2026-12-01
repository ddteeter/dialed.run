import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * `src/styles.css`'s base cursor rule (#1349): every button that works
 * shows the pointer, one rule for the whole app rather than a
 * `cursor-pointer` each button has to remember.
 *
 * Read off disk and named `.dom.` for the reason `a11y-css.dom.test.tsx`
 * gives: Vite's CSS plugin claims a `.css` file before `?raw` is honoured.
 * happy-dom applies no stylesheet, so a component test can only say which
 * class an element carries; what the rule means lives here, and the e2e
 * Tab walk's `button-cursor` finding checks it in a real browser.
 */
const read = (path: string): string =>
  // Through a parameter: Vite rewrites a literal `new URL("…",
  // import.meta.url)` into an asset URL, which `readFileSync` refuses.
  readFileSync(new URL(path, import.meta.url), "utf8");

const css = read("../../src/styles.css");

/**
 * Rules only: the prose above the rule quotes `cursor-default` and
 * `aria-disabled`, and a marker found in a comment reads the wrong block.
 */
const rules = css.replaceAll(/\/\*[\s\S]*?\*\//gu, "");

/**
 * The `@layer base` block that sets the pointer, selectors and body.
 */
const base = /@layer base \{(?<selectors>[^{]+)\{(?<body>[^}]*)\}/u.exec(
  rules,
)?.groups;

describe("#1349 · a button that works shows the pointer", () => {
  it("sets the pointer in one base rule", () => {
    expect(base?.body?.trim()).toBe("cursor: pointer;");
  });

  it("covers native buttons and role=button, and not one at rest", () => {
    const selectors = (base?.selectors ?? "")
      .split(",")
      .map((selector) => selector.trim());
    // A button at rest is `aria-disabled`, never `disabled` (ui.md), so
    // that is the one state that keeps the arrow.
    expect(selectors).toStrictEqual([
      'button:not([aria-disabled="true"])',
      '[role="button"]:not([aria-disabled="true"])',
    ]);
  });

  it("sits in `base`, so a utility on the button still wins", () => {
    // Unlayered, this would outrank every utility: a pending
    // SubmitButton's `cursor-default` would lose to it.
    expect(rules).not.toMatch(/^button[^{]*\{[^}]*cursor/mu);
    expect(rules.match(/cursor:/gu)).toHaveLength(1);
  });
});
