import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  ACTION_HOVER_CLASS,
  ACTION_PILL,
  ACTION_PRIMARY,
  BAND_PILL,
  CHALK_PILL,
  CHIP,
  ChoiceList,
  INK_HOVER_CLASS,
  INK_PILL,
  INK_PILL_INLINE,
  LIST_PILL,
  PRESSED_INK_HOVER_CLASS,
  QUIET_PILL,
  SECONDARY_PILL,
  SECONDARY_PILL_INLINE,
  SubmitButton,
} from "../../src/ui/form";

/**
 * Round 19's state tints (T1, R-99, #450): `--action-hover` on a pink fill
 * and `--ink-hover` on an ink fill, while hovered and while pressed, never
 * at rest and never on a button that is off.
 */
const ACTION_TINT = [
  "not-aria-disabled:hover:bg-action-hover",
  "not-aria-disabled:active:bg-action-hover",
];
const INK_TINT = [
  "not-aria-disabled:hover:bg-ink-hover",
  "not-aria-disabled:active:bg-ink-hover",
];

function classesOf(look: string): string[] {
  return look.split(" ");
}

describe("the tint on each filled look", () => {
  it.each([
    ["ACTION_PILL", ACTION_PILL],
    ["ACTION_PRIMARY", ACTION_PRIMARY],
  ])("%s rests on --action and takes --action-hover", (_name, look) => {
    expect(classesOf(look)).toContain("bg-action");
    expect(classesOf(look)).toStrictEqual(expect.arrayContaining(ACTION_TINT));
    expect(look).not.toMatch(/ink-hover/u);
  });

  it.each([
    ["INK_PILL", INK_PILL],
    ["INK_PILL_INLINE", INK_PILL_INLINE],
    ["CHALK_PILL", CHALK_PILL],
    ["BAND_PILL", BAND_PILL],
  ])("%s rests on ink and takes --ink-hover", (_name, look) => {
    expect(classesOf(look)).toContain("bg-ink");
    expect(classesOf(look)).toStrictEqual(expect.arrayContaining(INK_TINT));
    expect(look).not.toMatch(/action-hover/u);
  });

  it("exports each tint as its two classes, for a fill drawn by hand", () => {
    expect(classesOf(ACTION_HOVER_CLASS)).toStrictEqual(ACTION_TINT);
    expect(classesOf(INK_HOVER_CLASS)).toStrictEqual(INK_TINT);
    expect(classesOf(PRESSED_INK_HOVER_CLASS)).toStrictEqual([
      "aria-pressed:hover:bg-ink-hover",
      "aria-pressed:active:bg-ink-hover",
    ]);
  });

  it.each([
    ["SECONDARY_PILL", SECONDARY_PILL],
    ["SECONDARY_PILL_INLINE", SECONDARY_PILL_INLINE],
    ["LIST_PILL", LIST_PILL],
    ["QUIET_PILL", QUIET_PILL],
  ])("%s has no fill, so no tint", (_name, look) => {
    expect(look).not.toMatch(/-hover/u);
  });

  it("tints a chosen chip with --ink-hover, and an unchosen one not at all", () => {
    // "Chosen = ink fill, ink-hover on press" (round 20, A3 rule 1). An
    // unchosen chip has no fill for a tint to step from.
    expect(classesOf(CHIP)).toStrictEqual(
      expect.arrayContaining([
        "aria-pressed:bg-ink",
        "aria-pressed:hover:bg-ink-hover",
        "aria-pressed:active:bg-ink-hover",
      ]),
    );
    expect(CHIP).not.toMatch(/(?<!aria-pressed:)(hover|active):/u);
  });
});

describe("a submit's tint", () => {
  it.each([
    ["action", ACTION_TINT],
    ["ink", INK_TINT],
    ["chalk", INK_TINT],
  ] as const)("the %s tone carries its fill's tint", (tone, tint) => {
    render(
      <SubmitButton label="Save" pendingLabel="Saving" pending tone={tone} />,
    );
    const button = screen.getByRole("button", { name: "Saving" });

    expect(button).toHaveClass(...tint);
    // Pending is `aria-disabled`, which is what holds the tint off.
    expect(button).toHaveAttribute("aria-disabled", "true");
  });

  it.each(["secondary", "hugging"] as const)(
    "the %s tone carries none",
    (tone) => {
      render(
        <SubmitButton
          label="Save"
          pendingLabel="Saving"
          pending={false}
          tone={tone}
        />,
      );

      expect(
        screen.getByRole("button", { name: "Save" }).className,
      ).not.toMatch(/-hover/u);
    },
  );
});

describe("a chosen option's tint", () => {
  it.each(["chips", "segmented"] as const)(
    "the %s layout tints the checked option with --ink-hover",
    (layout) => {
      render(
        <ChoiceList
          name="units"
          legend="Units"
          options={["metric", "imperial"]}
          optionLabels={{ metric: "Metric", imperial: "Imperial" }}
          value="metric"
          layout={layout}
          field={(name) => ({
            name,
            readOnly: false,
            "aria-invalid": undefined,
            "aria-describedby": undefined,
            onInput: () => {
              // The layout is under test, not the submit.
            },
          })}
          onChange={() => {
            // The choice is fixed above.
          }}
        />,
      );
      const option = screen
        .getByRole("radio", { name: "Metric" })
        .closest("label");

      expect(option).toHaveClass(
        "has-[:checked]:bg-ink",
        "has-[:checked]:hover:bg-ink-hover",
        "has-[:checked]:active:bg-ink-hover",
      );
    },
  );
});
