import type { Locator } from "@playwright/test";

/**
 * What each element draws: its text without the `sr-only` words said in
 * its place. Playwright's `toHaveText` and `getByText` read both halves of
 * a drawn/said pair (`Spoken`, `Dot`), so "Strava › Settings" drawn and
 * "Strava, then Settings" said reads as "Strava › , then Settings" there
 * (#1639 A10, A20). The test-side twin of `drawnText` in
 * test/modules/spoken-text.ts.
 *
 * Read in the browser, so it is one function with nothing hoisted out of
 * it: Playwright serialises it.
 */
export async function drawnTextsOf(locator: Locator): Promise<string[]> {
  return locator.evaluateAll((elements) =>
    elements.map((element) => {
      const copy = element.cloneNode(true);
      if (!(copy instanceof Element)) return "";
      for (const said of copy.querySelectorAll(".sr-only")) said.remove();
      return copy.textContent;
    }),
  );
}
