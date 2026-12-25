/**
 * The `/v1` operations no acceptance spec asks over HTTP, each with why
 * (design 395, API-06b). `acceptance/hosts/coverage/operations.host.ts`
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
  kitPhoto: {
    waits: "a kit with a photo, which /v1 cannot upload yet",
    issue: 2146,
  },
  feedPlace: {
    waits: "the feed's conditions, which are read at this place",
    issue: 2183,
  },
  feedConditions: {
    waits: "the weather now at a place, and enough judged runners in it",
    issue: 2183,
  },
  savedConditions: {
    waits: "the weather now at a place, and enough judged runners in it",
    issue: 2183,
  },
  runRemovals: {
    waits: "an operator who takes a kit or a photo off a run",
    issue: 2183,
  },
  accountTotals: {
    waits: "the switch turned off, which /v1 cannot do yet",
    issue: 2183,
  },
};
