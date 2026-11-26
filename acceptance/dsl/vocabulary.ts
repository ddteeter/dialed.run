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
