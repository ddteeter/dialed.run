/**
 * The product's words, as the DSL may say them. The DSL imports nothing
 * from `src/` (#1039 `dsl-knows-no-surface`), so each is restated here
 * and pinned to its source by `test/acceptance/vocabulary.test.ts`, which
 * tsc checks: a change on either side fails the type check.
 */

/**
A verdict on a run, −2 (way cold) to +2 (way warm); 0 is dialed.
*/
export type Verdict = -2 | -1 | 0 | 1 | 2;

/**
The closet's categories.
*/
export type PieceCategory =
  | "top"
  | "bottom"
  | "headwear"
  | "neckwear"
  | "gloves"
  | "socks"
  | "shoes"
  | "accessory";

/**
Who sees a kit, in the words the runner picks it by: PRIVATE, SHARED or PUBLIC (D-109, D-151).
*/
export type Audience = "private" | "shared" | "public";

/**
A runner's mark on one piece of a judged kit (A3b): it was too much, or not enough.
*/
export type ItemFlag = "too_much" | "not_enough";

/**
The hour's condition class.
*/
export type Precip = "dry" | "damp" | "wet";

/**
 * How much the Call knows for an hour (design 194): too few verdicts for
 * any Call, none of the runner's own, none in this band, then probable
 * and confident. Not pinned yet: its source, `call/contract`'s
 * `Confidence`, reaches main with Epic 200's engine (#1102), and the pin
 * comes with the wiring PR that binds the Call.
 */
export type Confidence =
  "below-threshold" | "best-guess" | "borrowed" | "probable" | "confident";

/**
Counted verdicts a runner gives before the Call answers them.
*/
export const CALL_THRESHOLD = 15;
