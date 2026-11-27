import { describe, expect, it } from "vitest";

import { codeOnly } from "../../architecture/source-text";

/**
 * `test/architecture/one-h1-per-route.test.ts` counts every `<h1>` written
 * in the files a route renders, following each component it uses. The
 * screen draws the verb's `h1` or the count's, never both, but a scan of
 * source would read two states that each wrote one as two headings. So
 * the screen writes its `h1` in one file, and every state renders it.
 */
const sources: Record<string, string> = import.meta.glob(
  "../../../src/modules/call/screen/**/*.tsx",
  { query: "?raw", import: "default", eager: true },
);

const OWN_H1 = /<h1[\s>]/u;

describe("screen B2's h1", () => {
  it("is written in ScreenHeadline alone", () => {
    const writers = Object.entries(sources)
      .filter(([, source]) => OWN_H1.test(codeOnly(source)))
      .map(([path]) => path.replace("../../../", ""));

    expect(Object.keys(sources).length).toBeGreaterThan(1);
    expect(writers).toStrictEqual([
      "src/modules/call/screen/components/ScreenHeadline.tsx",
    ]);
  });

  it("is rendered by the Call's heading and by the count", () => {
    for (const file of ["CallScreen.tsx", "CallCount.tsx"]) {
      const source = codeOnly(
        sources[`../../../src/modules/call/screen/components/${file}`] ?? "",
      );
      expect(source).toMatch(/<ScreenHeadline[\s>]/u);
    }
  });
});
