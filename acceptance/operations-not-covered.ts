/**
 * The `/v1` operations no acceptance spec asks over HTTP, each with why
 * (design 395, API-06b). `test/acceptance/operation-coverage.test.ts`
 * fails an operation that is neither asked nor here, and a row here that
 * a spec now asks or that names no operation.
 *
 * - `fixed`: for good. The answer is the same words for every caller, so
 *   no spec could fail on it; the reason names the test that reads it.
 * - `waits`: a spec is owed. `issue` is the open issue that brings it, and
 *   the row leaves with that spec.
 */
export type NotCovered =
  | { readonly fixed: string }
  | { readonly waits: string; readonly issue: number };

export const operationsNotCovered: Readonly<Record<string, NotCovered>> = {
  meta: {
    fixed:
      "the API's own version, the same for every caller: test/api/account.test.ts reads it",
  },
  bands: {
    fixed:
      "the table of bands, the same for every caller: test/api/bands.test.ts reads it",
  },
  closetPhoto: {
    waits: "a piece with a photo, which /v1 cannot upload yet",
    issue: 2146,
  },
};
