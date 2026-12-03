import type { JSX, ReactNode } from "react";

import { Mono } from "./Mono";

/**
 * Hi-viz words on paper (Design 395.3): hi-viz cannot be text on a light
 * page, so the words sit on an ink chip, an ink block
 * (`data-ground="ink"`) as A1's conditions block is, where
 * `--hiviz-text` is hi-viz. On a dark page they are hi-viz on the page
 * already, so there the chip draws no fill and takes no room, and dark
 * stays as built. MONO.xs: F's [READING] and its band's kicker, and a
 * draft's [READING] and NO READS LEFT.
 */
const HIVIZ_CHIP_CLASS =
  "bg-ground px-2 py-1 text-hiviz-text dark:bg-transparent dark:p-0";

export function HiVizChip({
  children,
}: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <span data-part="hiviz-chip" data-ground="ink" className={HIVIZ_CHIP_CLASS}>
      <Mono step="xs">{children}</Mono>
    </span>
  );
}
