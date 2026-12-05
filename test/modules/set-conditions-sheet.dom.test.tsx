import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SetConditionsSheet } from "../../src/modules/runs/components/SetConditionsSheet";
import type { ConditionsActions } from "../../src/modules/runs/components/SetConditionsSheet";
import { INK_PILL, MONO_CLASS, SECONDARY_PILL } from "../../src/ui";
import { carriedSince } from "../ui/carry-spy";
import { drawnText } from "./spoken-text";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * R2b's two picks (round 26, item 2), on the sheet itself — the parts the
 * run screens do not reach: the button naming only a whole pick, the
 * summary when both are missing, and the sentence a save leaves.
 */
function sheet(
  actions: Partial<ConditionsActions> = {},
  onDone: () => Promise<void> = () => Promise.resolve(),
) {
  return (
    <SetConditionsSheet
      runId="01RUN"
      hasPlace
      units={{ temp: "f", distance: "mi" }}
      open
      onClose={vi.fn()}
      onDone={onDone}
      actions={{
        setConditions: actions.setConditions ?? (() => Promise.resolve(true)),
        retryWeather: actions.retryWeather ?? (() => Promise.resolve(true)),
      }}
    />
  );
}

async function openPicks(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole("dialog", {
    name: "No weather saved",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Set conditions" }),
  );
  return screen.getByRole("dialog", { name: "Set conditions" });
}

describe("SetConditionsSheet: the first step's pair (R54·167.1)", () => {
  it("draws the ink pill over the hairline pill, stacked at the sheet's width", async () => {
    render(sheet());
    const dialog = await screen.findByRole("dialog", {
      name: "No weather saved",
    });

    const set = within(dialog).getByRole("button", { name: "Set conditions" });
    const again = within(dialog).getByRole("button", { name: "Try again" });
    // A sheet's act and its secondary (D-186), where both were
    // field-radius rectangles (#621, D1-16).
    expect(set).toHaveClass("target", ...INK_PILL.split(" "));
    expect(again).toHaveClass("target", ...SECONDARY_PILL.split(" "));
    expect(set).not.toHaveClass("rounded-field");
    expect(again).not.toHaveClass("rounded-field", "border-ink");
    // 167.2: in a sheet each is the sheet's width, stacked.
    expect(set.parentElement).toHaveClass("flex", "w-full", "flex-col");
    expect(set.nextElementSibling).toBe(again);
  });
});

describe("SetConditionsSheet: the picks", () => {
  it("draws each band in mono, its minus a U+2212 (Round 26 R2b; #1135 RUNS-04)", async () => {
    const user = userEvent.setup();
    render(sheet());
    const picks = await openPicks(user);

    const coldest = within(picks).getByRole("radio", {
      name: "minus 4 to 5 degrees",
    });
    const words = coldest.closest("label")?.querySelector("[aria-hidden]");
    expect(words).toHaveTextContent("\u{2212}4–5°");
    // The measured value in Plex Mono at the mixed-case step, as every
    // other band on the app is drawn; the sky's words stay the sans.
    expect(words?.parentElement).toHaveClass(...MONO_CLASS.md.split(" "));
    const dry = within(picks).getByRole("radio", { name: "Dry" });
    expect(dry.closest("label")?.querySelector(".font-mono")).toBeNull();
  });

  it("names the pick on the button only once both halves are picked", async () => {
    const user = userEvent.setup();
    render(sheet());
    const dialog = await openPicks(user);

    await user.click(within(dialog).getByRole("radio", { name: "Rain" }));

    expect(
      within(dialog).getByRole("button", { name: "Set conditions" }),
    ).toBeVisible();
    await user.click(
      within(dialog).getByRole("radio", { name: "41 to 50 degrees" }),
    );
    const submit = within(dialog).getByRole("button", {
      name: "Set 41 to 50 degrees and rain",
    });
    expect(submit).toBeVisible();
    // Drawn as round 26 drew it; only the name is in words.
    expect(drawnText(submit)).toMatch(/^Set 41–50° and rain/u);
  });

  it("lists both missing picks, by name, when neither was made", async () => {
    const user = userEvent.setup();
    render(sheet());
    const dialog = await openPicks(user);

    await user.click(
      within(dialog).getByRole("button", { name: "Set conditions" }),
    );

    expect(
      await within(dialog).findByText("2 fields need a fix."),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: /How warm/u }),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: /^Sky/u })).toBeVisible();
  });

  it("says the conditions were set, and keeps the page where it is", async () => {
    const user = userEvent.setup();
    const submitted: SubmitEvent[] = [];
    const onSubmit = (event: SubmitEvent) => {
      submitted.push(event);
    };
    document.addEventListener("submit", onSubmit);
    // The caller's reload never finishes, so the sheet stays to be read.
    const onDone = vi.fn(async (): Promise<void> => {
      await Promise.withResolvers<undefined>().promise;
    });
    try {
      render(sheet({}, onDone));
      const dialog = await openPicks(user);
      await user.click(
        within(dialog).getByRole("radio", { name: "59 to 68 degrees" }),
      );
      await user.click(within(dialog).getByRole("radio", { name: "Dry" }));

      await user.click(
        within(dialog).getByRole("button", {
          name: "Set 59 to 68 degrees and dry",
        }),
      );

      await waitFor(() => {
        expect(onDone).toHaveBeenCalledTimes(1);
      });
      expect(within(dialog).getByRole("status")).toHaveTextContent(
        "Conditions set.",
      );
      expect(submitted.map((event) => event.defaultPrevented)).toEqual([true]);
    } finally {
      document.removeEventListener("submit", onSubmit);
    }
  });
});

describe("SetConditionsSheet: a lapsed session (Au7, D-155)", () => {
  it("carries run to log-in", async () => {
    carriedSince();
    render(sheet());
    await openPicks(userEvent.setup());

    expect(carriedSince()).toEqual(["run"]);
  });
});
