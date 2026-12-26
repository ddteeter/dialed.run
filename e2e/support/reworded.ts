import type { Signature } from "./conformance";

/**
A sentence as a board draws it, and as the owner has since worded it.
*/
export type Rewording = readonly [drawn: string, accepted: string];

/**
 * Capitals and straight quotes, as `signatureOf` and `cellsOf` read a
 * region and as `folded` compares one.
 */
function plain(text: string): string {
  return text.replaceAll("’", "'").toUpperCase();
}

/**
 * A board's rows with the owner's wording in place of the sentences it
 * changed (docs/design-deltas/464-accepted-wording.md), so a spec still
 * compares every other word with the board.
 *
 * Throws when the board does not draw one of the old sentences: a board
 * Design has redrawn is then noticed, and its row taken out of the spec.
 */
export function rewordedRows(
  rows: Signature,
  changes: readonly Rewording[],
): string[][] {
  let words = rows.map((row) => [...row]);
  for (const [drawn, accepted] of changes) {
    const old = plain(drawn);
    if (words.flat().every((cell) => !plain(cell).includes(old))) {
      throw new Error(`the board no longer says "${drawn}"`);
    }
    words = words.map((row) =>
      row.map((cell) =>
        plain(cell).includes(old)
          ? plain(cell).split(old).join(plain(accepted))
          : cell,
      ),
    );
  }
  return words;
}

/**
`rewordedRows`, for a region read as one list of cells.
*/
export function reworded(
  cells: readonly string[],
  changes: readonly Rewording[],
): string[] {
  return rewordedRows([cells], changes).flat();
}
