import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { TapListSelection } from "../../src/lib/contracts";
import { ulidSchema } from "../../src/lib/ids";
import type { TapListEntry } from "../../src/modules/closet";
import { TapListForm } from "../../src/modules/onboarding/components/TapListForm";
import { carriedSince } from "../ui/carry-spy";
import { drawnText } from "../modules/spoken-text";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * Screen O3, against design round 6 §AA's six rules.
 *
 * The fixture is synthetic rather than the real `tapList()`, and on purpose
 * twice over. The table is 18 rows today and 24 when R-49 closes, so a
 * test built on it would have to be rewritten to add a garment; and the
 * screen's whole contract is that it works *at any list length* — the fold
 * is a prop, the remainder is counted, and nothing is hardcoded. A fixture
 * of five rows folded at three proves that in a way the real table's own
 * numbers never could.
 *
 * `TapListEntry` arrives as a type import, so nothing here drags
 * `modules/closet`'s barrel — and therefore `db/schema` — into the DOM
 * project. That is the same constraint the component itself is built
 * around.
 */
function entry(key: string, name: string): TapListEntry {
  return {
    key,
    garment: { category: "top", name, layer: "base", weight: "light" },
    // Rank is what ordered the list before it got here; this screen never
    // reads it, which is itself the point of rule 2.
    rank: { cold: 1, mild: 1, hot: 1 },
  };
}

const ENTRIES: readonly TapListEntry[] = [
  entry("tights", "Running tights"),
  entry("beanie", "Beanie"),
  entry("gloves", "Running gloves"),
  entry("singlet", "Singlet"),
  entry("cap", "Running cap"),
];

function renderForm(
  overrides: {
    entries?: readonly TapListEntry[];
    fold?: number;
    saveTapList?: (input: { data: TapListSelection }) => Promise<unknown>;
  } = {},
) {
  const save =
    overrides.saveTapList ??
    vi.fn((input: { data: TapListSelection }) => Promise.resolve(input));
  const onSaved = vi.fn();
  const onSkip = vi.fn();
  render(
    <TapListForm
      entries={overrides.entries ?? ENTRIES}
      fold={overrides.fold ?? 3}
      saveTapList={save}
      onSaved={onSaved}
      onSkip={onSkip}
    />,
  );
  return { save, onSaved, onSkip };
}

// A matcher is `any`; typed `unknown` it assigns without widening anything.
const someKey: unknown = expect.any(String);
const counter = () => screen.getByText(/^Closet:/);
const next = () => screen.getByRole("button", { name: "Next" });
const disclosure = () =>
  screen.getByRole("button", { name: /Everything else/ });

describe("TapListForm", () => {
  it("opens at zero, with nothing ticked", () => {
    // Rule 4. With O2 cut there is no photo pass to seed from, and a
    // screen that arrived pre-ticked would be claiming a runner owns
    // something they never said they owned.
    renderForm();

    for (const box of screen.getAllByRole("checkbox")) {
      expect(box).not.toBeChecked();
    }
    expect(counter()).toHaveTextContent("Closet: 0 pieces");
    expect(screen.getByText("Tap what you own")).toBeVisible();
  });

  it("names each row by the garment, not by its mark", async () => {
    // The `+` and `✓` the artboard draws are decoration. If they reached
    // the accessible name, a runner on a screen reader would hear "plus
    // Running tights" and, after tapping, a different control name for the
    // same row.
    renderForm();

    expect(
      screen.getByRole("checkbox", { name: "Running tights" }),
    ).toBeVisible();

    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox", { name: "Running tights" }));

    expect(
      screen.getByRole("checkbox", { name: "Running tights" }),
    ).toBeChecked();
  });

  it("folds where it is told and states the real remainder", () => {
    // Rule 3. Five rows folded at three leaves two — the disclosure counts
    // rather than repeating design's "10 more", which was true of a
    // 24-row table and of nothing else.
    renderForm();

    expect(
      screen.getByRole("checkbox", { name: "Running gloves" }),
    ).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Singlet" })).toBeNull();
    // The dot is drawn, the comma said (#1639 A9).
    expect(drawnText(disclosure())).toBe("Everything else · 2 more");
    expect(disclosure()).toHaveAccessibleName("Everything else, 2 more");
    expect(disclosure()).toHaveAttribute("aria-expanded", "false");
    // R61·334.2: not a pill. An underlined text button, the pack's
    // forward glyph after its words, pointing on while the fold is shut.
    expect(disclosure()).toHaveClass(
      "target",
      "inline-flex",
      "items-center",
      "gap-1",
      "self-start",
      "text-small",
      "underline",
      "underline-offset-4",
    );
    expect(disclosure()).not.toHaveClass("rounded-pill", "border-dashed");
    const glyph = disclosure().lastElementChild;
    expect(glyph?.tagName.toLowerCase()).toBe("svg");
    expect(glyph).toHaveAttribute("width", "16");
    expect(glyph).toHaveClass("rotate-0");
    expect(glyph).not.toHaveClass("rotate-90");
  });

  it("reveals the rest as the same rows continued, ending in Fewer", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(disclosure());

    expect(screen.getByRole("checkbox", { name: "Singlet" })).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Running cap" })).toBeVisible();
    // Round 22, item 25: "the same rows, continued, with 'Fewer' at the
    // end" — the control after the last row, still carrying the state.
    const fewer = screen.getByRole("button", { name: "Fewer" });
    expect(fewer).toHaveAttribute("aria-expanded", "true");
    expect(fewer).toHaveTextContent(/^Fewer$/u);
    // Open, the glyph points down.
    expect(fewer.lastElementChild).toHaveClass("rotate-90");
    expect(fewer.lastElementChild).not.toHaveClass("rotate-0");
    const chips = screen.getAllByRole("checkbox");
    expect(chips.at(-1)?.compareDocumentPosition(fewer)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    // And closes again from there.
    await user.click(fewer);
    expect(drawnText(disclosure())).toBe("Everything else · 2 more");
    expect(disclosure()).toHaveAttribute("aria-expanded", "false");
  });

  it("shows no disclosure when nothing is hidden", () => {
    renderForm({ fold: ENTRIES.length });

    expect(
      screen.queryByRole("button", { name: /Everything else/ }),
    ).toBeNull();
    expect(screen.getAllByRole("checkbox")).toHaveLength(ENTRIES.length);
  });

  it("keeps every row on offer — the list is never filtered", async () => {
    // Rule 1, stated as the thing that would break it: a screen that
    // dropped rows it thought the band did not need would lose the
    // Minneapolis runner their singlet.
    const user = userEvent.setup();
    renderForm();

    await user.click(disclosure());

    expect(
      screen.getAllByRole("checkbox").map((box) => box.getAttribute("name")),
    ).toEqual(ENTRIES.map(() => "keys"));
    for (const row of ENTRIES) {
      expect(
        screen.getByRole("checkbox", { name: row.garment.name }),
      ).toBeVisible();
    }
  });

  it("says an inch mark as a word, and draws it as it is (#1124)", () => {
    renderForm({ entries: [entry("shorts-5", '5" shorts')] });
    // Heard "5-inch shorts", not "5 quote shorts" (owner, 2026-12-03).
    const shorts = screen.getByRole("checkbox", { name: "5-inch shorts" });
    expect(shorts.closest("label")).toHaveTextContent('5" shorts');
  });

  it("toggles, both ways, and counts taps", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));
    expect(counter()).toHaveTextContent(/^Closet: 1 piece$/u);

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));
    expect(screen.getByRole("checkbox", { name: "Beanie" })).not.toBeChecked();
    expect(counter()).toHaveTextContent("Closet: 0 pieces");
  });

  it("counts a tapped row that the fold has since hidden", async () => {
    // Collapsing the disclosure hides the row, not the tap. A count that
    // fell when the list closed would tell a runner they had lost
    // something they still own, and the payload would disagree with it.
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.click(disclosure());
    await user.click(screen.getByRole("checkbox", { name: "Singlet" }));
    await user.click(screen.getByRole("button", { name: "Fewer" }));

    expect(screen.queryByRole("checkbox", { name: "Singlet" })).toBeNull();
    expect(counter()).toHaveTextContent(/^Closet: 1 piece$/u);

    await user.click(next());
    expect(save).toHaveBeenCalledWith({
      data: { keys: ["singlet"], idempotencyKey: someKey },
    });
  });

  it("says 'enough to start' at six and not at five", async () => {
    // Advice, not a gate — so the assertion is about the words appearing,
    // and the next test is about Next working long before them.
    const user = userEvent.setup();
    const six = [...ENTRIES, entry("buff", "Buff")];
    renderForm({ entries: six, fold: six.length });

    for (const row of six.slice(0, 5)) {
      await user.click(
        screen.getByRole("checkbox", { name: row.garment.name }),
      );
    }
    expect(screen.getByText("Tap what you own")).toBeVisible();
    expect(screen.queryByText("Enough to start")).toBeNull();

    await user.click(screen.getByRole("checkbox", { name: "Buff" }));
    expect(screen.getByText("Enough to start")).toBeVisible();
    expect(screen.queryByText("Tap what you own")).toBeNull();
  });

  it("says Enough to start once, at the tap that reaches six, and takes it back under six (#1638 A60)", async () => {
    const user = userEvent.setup();
    const seven = [...ENTRIES, entry("buff", "Buff"), entry("visor", "Visor")];
    renderForm({ entries: seven, fold: seven.length });
    const status = screen.getByRole("status");
    const tap = (name: string) =>
      user.click(screen.getByRole("checkbox", { name }));

    for (const row of seven.slice(0, 5)) await tap(row.garment.name);
    expect(status.textContent).toBe("");

    await tap("Buff");
    expect(status).toHaveTextContent(/^Enough to start\.$/u);
    // The seventh crosses nothing.
    await tap("Visor");
    expect(status).toHaveTextContent(/^Enough to start\.$/u);
    // Back to six: still enough, still said.
    await tap("Visor");
    expect(status).toHaveTextContent(/^Enough to start\.$/u);
    // Under six, the region stops saying it.
    await tap("Buff");
    expect(status.textContent).toBe("");
  });

  it("says Enough to start only at the crossing, not on a later tap after a failed save (#1638 A60)", async () => {
    const user = userEvent.setup();
    const seven = [...ENTRIES, entry("buff", "Buff"), entry("visor", "Visor")];
    renderForm({
      entries: seven,
      fold: seven.length,
      saveTapList: vi.fn(() => Promise.reject(new Error("D1 is down"))),
    });
    const status = screen.getByRole("status");
    const tap = (name: string) =>
      user.click(screen.getByRole("checkbox", { name }));
    for (const name of ["Running tights", "Beanie", "Running gloves"]) {
      await tap(name);
    }
    for (const name of ["Singlet", "Running cap", "Buff"]) {
      await tap(name);
    }
    expect(status).toHaveTextContent(/^Enough to start\.$/u);
    // A failed save takes the region, and the next tap clears it.
    await user.click(next());
    expect(status).toHaveTextContent(/^Nothing saved\./u);
    // From six to seven crosses nothing, so it is not said again.
    await tap("Visor");
    expect(status.textContent).toBe("");
  });

  it("submits from the first tap", async () => {
    // "Next is live from the first tap." One tap is a complete answer.
    const user = userEvent.setup();
    const { save, onSaved } = renderForm();

    await user.click(screen.getByRole("checkbox", { name: "Running tights" }));
    await user.click(next());

    expect(save).toHaveBeenCalledWith({
      data: { keys: ["tights"], idempotencyKey: someKey },
    });
    // After the announce, never before it — `onSaved` navigates, and
    // navigation unmounts the live region the success sentence went into.
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });

  it("sends the taps in the order they were made", async () => {
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.click(screen.getByRole("checkbox", { name: "Running gloves" }));
    await user.click(screen.getByRole("checkbox", { name: "Running tights" }));
    await user.click(next());

    expect(save).toHaveBeenCalledWith({
      data: { keys: ["gloves", "tights"], idempotencyKey: someKey },
    });
  });

  it("answers a zero-tap Next with the schema's own sentence", async () => {
    // The artboard draws Next inert until something is ticked. A disabled
    // submit is forbidden by the forms contract, so the sentence does that
    // job — and it names the way out, which a grey button never could.
    const user = userEvent.setup();
    const { save } = renderForm();

    await user.click(next());

    expect(save).not.toHaveBeenCalled();
    expect(
      screen.getByText("Tap what you own, or skip for now."),
    ).toBeVisible();
    // Heard on every row it is about, not only seen under them.
    for (const row of screen.getAllByRole("checkbox")) {
      expect(row).toHaveAccessibleDescription(
        "Tap what you own, or skip for now.",
      );
    }
  });

  it("clears that sentence on the tap it asked for", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(next());
    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));

    expect(screen.queryByText("Tap what you own, or skip for now.")).toBeNull();
  });

  it("skips without writing anything", async () => {
    // Packet requirement 4: every step past O1 is skippable, and a runner
    // who bails still has a working app. Skip is not a submit with an
    // empty payload — it creates nothing at all.
    const user = userEvent.setup();
    const { save, onSkip, onSaved } = renderForm();

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));
    await user.click(screen.getByRole("button", { name: "Skip for now" }));

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    // R58·293: left under its primary at every width, 600, underlined.
    expect(screen.getByRole("button", { name: "Skip for now" })).toHaveClass(
      "self-start",
      "font-semibold",
      "underline",
    );
  });

  it("draws the artboard's mark, and keeps it out of the name", async () => {
    // `+` before a tap, `✓` after — AA1 and AA2. It is decoration, so it
    // lives in the text and not in the accessible name, which the
    // `getByRole` queries throughout this file already depend on.
    const user = userEvent.setup();
    renderForm();

    const chip = () =>
      screen.getByRole("checkbox", { name: "Beanie" }).parentElement;

    expect(chip()?.textContent).toBe("+Beanie");

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));

    expect(chip()?.textContent).toBe("✓Beanie");
  });

  it("never lets the browser submit the form itself", async () => {
    // `noValidate` plus `preventDefault`: without the second the page
    // navigates away mid-submit and the handler's result is lost.
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));

    let prevented: boolean | undefined;
    const watch = (event: Event) => {
      prevented = event.defaultPrevented;
    };
    document.addEventListener("submit", watch);
    try {
      await user.click(next());
    } finally {
      document.removeEventListener("submit", watch);
    }

    expect(prevented).toBe(true);
  });

  it("marks a tapped row in ink, never in hue", async () => {
    // Design round 6 §AB: pink, teal and grey mean cold, dialed and warm
    // everywhere and permanently. A ticked chip that borrowed one of them
    // would be saying "dialed" on a screen with no verdicts in it.
    const user = userEvent.setup();
    renderForm();

    const chip = () =>
      screen.getByRole("checkbox", { name: "Beanie" }).parentElement;

    expect(chip()).toHaveClass("border");
    expect(chip()).not.toHaveClass("bg-ink");
    expect(chip()).not.toHaveClass("not-aria-disabled:hover:bg-ink-hover");

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));

    expect(chip()).toHaveClass("bg-ink");
    expect(chip()).toHaveClass("text-ground");
    expect(chip()).toHaveClass(
      "not-aria-disabled:hover:bg-ink-hover",
      "not-aria-disabled:active:bg-ink-hover",
    );
    // The same 1px edge either way, so a tap does not change its width
    // (#630 P1-07).
    expect(chip()).toHaveClass("border", "border-ink");
    expect(chip()).not.toHaveClass("border-hairline");
    expect(chip()?.className).not.toMatch(/pink|teal|hi-viz/);
  });

  it("announces the save, and does not move before it has", async () => {
    const user = userEvent.setup();
    const { onSaved } = renderForm();

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));
    await user.click(next());

    // One live region, one sentence, and `onSaved` — which navigates — runs
    // after it (R-44).
    const status = screen.getByRole("status");
    expect(within(status).getByText("Closet started.")).toBeInTheDocument();
    // The sentence is in the region *before* the move happens: it is set
    // synchronously with the success, and `onSaved` waits a macrotask.
    expect(onSaved).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
  });

  it("offers a retry when the save fails, and keeps the taps", async () => {
    const user = userEvent.setup();
    const save = vi.fn(() => Promise.reject(new Error("D1 is down")));
    const { onSaved } = renderForm({ saveTapList: save });

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));
    await user.click(next());

    expect(screen.getByText("Our end failed. Nothing changed.")).toBeVisible();
    expect(onSaved).not.toHaveBeenCalled();
    // The taps survive the failure: nothing is cleared, so `Try again`
    // resubmits exactly what was tapped.
    expect(screen.getByRole("checkbox", { name: "Beanie" })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("sends one key a mount, and resends it on a retry (#1407)", async () => {
    const user = userEvent.setup();
    const save = vi.fn<(input: { data: TapListSelection }) => Promise<never>>(
      () => Promise.reject(new Error("D1 is down")),
    );
    renderForm({ saveTapList: save });

    await user.click(screen.getByRole("checkbox", { name: "Beanie" }));
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "Try again" }));

    const keys = save.mock.calls.map(([input]) => input.data.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(ulidSchema.safeParse(keys[0]).success).toBe(true);
    expect(keys[1]).toBe(keys[0]);
  });
});

describe("TapListForm: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", () => {
    carriedSince();
    renderForm();

    expect(carriedSince()).toEqual(["page"]);
  });
});

describe("TapListForm: the legend", () => {
  it("draws its dot and says a comma (#1639 A9)", () => {
    renderForm();

    const group = screen.getByRole("group", {
      name: "Common in your climate, tap to add",
    });
    const legend = group.querySelector("legend");
    expect(drawnText(legend)).toBe("Common in your climate · tap to add");
    expect(legend?.querySelector("[aria-hidden='true']")).toHaveTextContent(
      "Common in your climate · tap to add",
    );
  });
});
