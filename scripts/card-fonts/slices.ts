/**
 * How `scripts/card-fonts.ts` cuts a face into slices (#966, design 343): what a test can hold of it, apart from the
 * downloads and the tools.
 */

/**
 * The most characters one slice holds: about 250 kB of a CJK face, a
 * fraction of a smaller script's whole face.
 */
export const SLICE_CODEPOINTS = 1000;

/**
 * The widest run of codepoints a face lacks that a slice spans. Wider,
 * and the slice ends, so a slice's span covers little its face does not
 * hold, and a character outside every face finds no slice to read.
 */
export const SLICE_GAP = 64;

/**
 * A face's codepoints cut into slices, each the span from its first
 * codepoint to its last: at most `SLICE_CODEPOINTS` of the face's
 * characters, ended early at a gap wider than `SLICE_GAP`.
 */
export function sliceCodepoints(
  codepoints: readonly number[],
): [number, number][] {
  const sorted = [...new Set(codepoints)].toSorted((a, b) => a - b);
  const spans: [number, number][] = [];
  let first: number | undefined;
  let last = 0;
  let held = 0;
  for (const codepoint of sorted) {
    if (
      first !== undefined &&
      (held === SLICE_CODEPOINTS || codepoint - last > SLICE_GAP)
    ) {
      spans.push([first, last]);
      first = undefined;
    }
    if (first === undefined) {
      first = codepoint;
      held = 0;
    }
    last = codepoint;
    held += 1;
  }
  if (first !== undefined) spans.push([first, last]);
  return spans;
}

/**
One face's row of the table: its name, its language if it has one, and its slices.
*/
export interface FaceRow {
  name: string;
  locale?: string;
  slices: [number, number][];
}
