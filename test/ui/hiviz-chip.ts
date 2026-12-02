import { expect } from "vitest";

/**
 * On paper hi-viz cannot be text, so hi-viz words sit on an ink block's
 * ground, as A1's conditions block does, and on a dark page the chip
 * draws nothing (Design 395.3). happy-dom applies no stylesheet, so the
 * contract is the ground and the classes.
 */
export function expectChip(chip: Element | null | undefined, words: string) {
  expect(chip).toHaveAttribute("data-part", "hiviz-chip");
  expect(chip).toHaveAttribute("data-ground", "ink");
  expect(chip).toHaveClass(
    "bg-ground",
    "px-2",
    "py-1",
    "text-hiviz-text",
    "dark:bg-transparent",
    "dark:p-0",
  );
  expect(chip).toHaveTextContent(words);
}
