import { render, screen, waitFor, within } from "@testing-library/react";
import { drawnText, saidText } from "./spoken-text";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ConditionsRow } from "../../src/modules/runs/components/ConditionsBlock";
import {
  RunDetail,
  RunTitle,
} from "../../src/modules/runs/components/RunDetail";
import type { ConditionsActions } from "../../src/modules/runs/components/SetConditionsSheet";
import type { Units } from "../../src/lib/contracts";
import type { RunSummary } from "../../src/modules/runs/service";
import { ACTION_PRIMARY } from "../../src/ui";
import { expectBusy } from "../ui/unavailable";
import {
  RUN_ID,
  SET_BY_YOU,
  renderWithRouter,
  runConditions,
  runSummary,
} from "./run-fixtures";

/**
 * A run before its kit (round 22, "R Run before kit"), and R2b: no inputs
 * on the screen, the conditions read-only where the weather came, and
 * "Set ›" into a band where it did not.
 */

const MILES: Units = { temp: "f", distance: "mi" };

// The fixture's run is Sat Aug 29, 2026.
const IN_2026 = Date.UTC(2026, 11, 31) / 1000;
const IN_2027 = Date.UTC(2027, 0, 2) / 1000;

async function openSheet(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Set conditions" }));
  return screen.findByRole("dialog", { name: "No weather saved" });
}

function detail(
  run: RunSummary,
  {
    actions = {},
    units = MILES,
    now = IN_2026,
  }: {
    actions?: Partial<ConditionsActions>;
    units?: Units;
    now?: number;
  } = {},
) {
  return (
    <RunDetail
      run={run}
      units={units}
      now={now}
      actions={{
        setConditions: actions.setConditions ?? (() => Promise.resolve(true)),
        retryWeather: actions.retryWeather ?? (() => Promise.resolve(true)),
      }}
    />
  );
}

const UNAVAILABLE = {
  weatherStatus: "failed" as const,
  conditions: undefined,
  canSetConditions: true,
};

/**
 * The row's kicker is its heading: level 2, under the screen's h1, drawn
 * as the label it was (#1634 A21).
 */
function expectKicker(row: HTMLElement, name: string, tone: string): void {
  const headings = within(row).getAllByRole("heading");
  expect(headings).toHaveLength(1);
  const [heading] = headings;
  expect(heading).toHaveAccessibleName(name);
  expect(heading?.tagName).toBe("H2");
  expect(heading).toHaveClass("m-0", "flex");
  expect(heading?.firstElementChild).toHaveClass("text-mono-xs", tone);
}

function region(slot: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    `[data-slot='${CSS.escape(slot)}']`,
  );
  if (found === null) throw new Error(`no ${slot}`);
  return found;
}

describe("R: a run before its kit", () => {
  it("strips the run: when, where from, how far, how fast", async () => {
    await renderWithRouter(detail(runSummary()));

    const strip = region("run-strip");
    const when = within(strip).getByText("Sat Aug 29 · 6:04 AM · File");
    // Each dot is drawn, a comma said (#1639 A10).
    expect(when).toHaveAttribute("aria-hidden", "true");
    // And where it came from in words: a bare "File" does not say the run
    // came from one (#1634 A56).
    expect(saidText(when.parentElement)).toBe(
      "Sat Aug 29, 6:04 AM, from a file",
    );
    expect(within(strip).getByText("6.2 mi")).toBeVisible();
    expect(within(strip).getByText("8:20 /mi")).toBeVisible();
    // Said in words: "8:20 /mi" is read as "slash m i".
    expect(within(strip).getByText("8:20 /mi")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(
      within(strip).getByText("8 minutes 20 seconds per mile"),
    ).toHaveClass("sr-only");
    // And the distance: "6.2 mi" is read "6.2 m i" (#1581).
    expect(within(strip).getByText("6.2 mi")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(strip).getByText("6.2 miles")).toHaveClass("sr-only");
  });

  it("says a runner's kilometres in words", async () => {
    await renderWithRouter(
      detail(runSummary(), { units: { temp: "c", distance: "km" } }),
    );

    const headline = within(region("run-strip")).getByText("10.0 km");
    expect(headline).toHaveAttribute("aria-hidden", "true");
    expect(headline.parentElement).toHaveTextContent("10.0 km10.0 kilometres");
  });

  it("draws no pace, shown or said, for a run with no distance", async () => {
    await renderWithRouter(detail(runSummary({ distanceM: 0 })));

    const strip = region("run-strip");
    expect(within(strip).queryByText(/\/mi/u)).toBeNull();
    expect(within(strip).queryByText(/per mile/u)).toBeNull();
    // Not even an empty said half for a reader to land on: the said
    // halves are the when line's and the distance's.
    expect(
      [...strip.querySelectorAll(".sr-only")].map((said) => said.textContent),
    ).toStrictEqual(["Sat Aug 29, 6:04 AM, from a file", "0.0 miles"]);
  });

  it("names a run entered by hand as the board does, and marks UTC when there is no zone", async () => {
    await renderWithRouter(
      detail(runSummary({ source: "manual", conditions: undefined })),
    );

    // Never an unmarked UTC time (P2a-02).
    expect(drawnText(region("run-strip"))).toContain(
      "Sat Aug 29 · 11:04 AM UTC · By hand",
    );
    expect(saidText(region("run-strip"))).toContain(
      "Sat Aug 29, 11:04 AM UTC, entered by hand",
    );
  });

  it("reads a run with no zone of its own on its runner's home clock (P2a-02)", async () => {
    await renderWithRouter(
      detail(
        runSummary({
          conditions: undefined,
          clockZone: "America/Los_Angeles",
        }),
      ),
    );

    expect(region("run-strip")).toHaveTextContent(/^Sat Aug 29 · 4:04 AM · /u);
  });

  it("credits Garmin on a run that came through Garmin's API (G1)", async () => {
    await renderWithRouter(detail(runSummary({ source: "garmin" })));

    expect(drawnText(region("run-strip"))).toContain(
      "Sat Aug 29 · 6:04 AM · Garmin",
    );
    expect(saidText(region("run-strip"))).toContain(
      "Sat Aug 29, 6:04 AM, from Garmin",
    );
  });

  it("names Apple Health on a run that came from it (design 379)", async () => {
    await renderWithRouter(detail(runSummary({ source: "health" })));

    expect(drawnText(region("run-strip"))).toContain(
      "Sat Aug 29 · 6:04 AM · Apple Health",
    );
    expect(saidText(region("run-strip"))).toContain(
      "Sat Aug 29, 6:04 AM, from Apple Health",
    );
  });

  it("is headed Run, and heard with its day, so a run is told from another by heading (#1634 A21)", () => {
    render(
      <h1 className="uppercase">
        <RunTitle
          run={runSummary({ conditions: undefined, clockZone: undefined })}
          now={IN_2026}
        />
      </h1>,
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveAccessibleName("Run, Sat Aug 29");
    expect(drawnText(heading)).toBe("Run");
    // Said in its own case under the heading's capitals.
    expect(within(heading).getByText("Run, Sat Aug 29")).toHaveClass(
      "sr-only",
      "normal-case",
    );
  });

  it("dates its heading on the run's own clock", () => {
    render(
      <h1>
        <RunTitle
          run={runSummary({
            // 03:00 UTC on Aug 30 is still Aug 29 in Los Angeles.
            startedAt: Math.floor(Date.UTC(2026, 7, 30, 3) / 1000),
            clockZone: "America/Los_Angeles",
          })}
          now={IN_2026}
        />
      </h1>,
    );

    expect(screen.getByRole("heading")).toHaveAccessibleName("Run, Sat Aug 29");
  });

  it("has its year in the strip and the heading once it is another year's (Round 74 #442)", async () => {
    const run = runSummary();
    await renderWithRouter(
      <>
        <h1>
          <RunTitle run={run} now={IN_2027} />
        </h1>
        {detail(run, { now: IN_2027 })}
      </>,
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName(
      "Run, Sat Aug 29, 2026",
    );
    const when = region("run-strip").querySelector("span");
    expect(drawnText(when)).toBe("Sat Aug 29, 2026 · 6:04 AM · File");
    expect(saidText(when)).toBe("Sat Aug 29, 2026, 6:04 AM, from a file");
  });

  it("says the kit is what it is waiting for, and asks for it in the log verb", async () => {
    await renderWithRouter(detail(runSummary()));

    const kit = region("kit");
    expect(kit).toHaveAttribute("data-state", "empty");
    // A heading, drawn as the label it was (#1634 A21, as D's, #1127).
    const heading = within(kit).getByRole("heading", { level: 2, name: "Kit" });
    expect(heading).toHaveClass("m-0", "flex");
    expect(within(heading).getByText("Kit")).toHaveClass(
      "text-mono-xs",
      "text-muted",
    );
    expect(kit).toHaveTextContent(
      "No kit yet. Without one, the Call can’t use this run.",
    );
    const primary = screen.getByRole("link", { name: "What did you wear?" });
    expect(primary).toHaveAttribute("href", `/feed/attach/${RUN_ID}`);
    // The shared pink caps, so it hugs its label from 720 (R54·167.2,
    // #621) where the hand-written one spanned the column.
    expect(primary).toHaveClass(
      "target",
      "no-underline",
      ...ACTION_PRIMARY.split(" "),
    );
  });

  it("has no input on it at all", async () => {
    await renderWithRouter(detail(runSummary(UNAVAILABLE)));

    expect(document.querySelector("input")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });
});

describe("R: the conditions row", () => {
  it("is A1's ink block, read-only, when the weather arrived", async () => {
    await renderWithRouter(detail(runSummary()));

    const block = region("conditions");
    expect(block).toHaveAttribute("data-state", "attached");
    expect(block).toHaveAttribute("data-ground", "ink");
    expect(drawnText(block)).toContain("Conditions · auto-attached");
    expectKicker(block, "Conditions, auto-attached", "text-muted");
    expect(block).toHaveTextContent("41°F");
    expect(block).toHaveTextContent("damp");
    // D1-03: the text role, which resolves per ground, not the surface teal.
    const sky = within(block).getByText("damp");
    expect(sky.closest(".text-dialed-text")).not.toBeNull();
    expect(sky.closest(".text-teal")).toBeNull();
    expect(block).toHaveTextContent(
      "Feels 36° · 88% humidity · 9mph · Light rain",
    );
    // Round 52 #158: each line of measures is drawn for the eye and said
    // in words, once.
    const feels = within(block).getByText(
      "Feels 36° · 88% humidity · 9mph · Light rain",
    );
    expect(feels).toHaveAttribute("aria-hidden", "true");
    expect(feels.nextElementSibling).toHaveClass("sr-only");
    expect(feels.nextElementSibling).toHaveTextContent(
      "Feels like 36 degrees, 88 percent humidity, wind 9 miles per hour, Light rain",
    );
    expect(within(block).getByText("41°F")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(block).getByText("damp")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(block).getByText("41 degrees Fahrenheit, damp")).toHaveClass(
      "sr-only",
    );
    expect(
      within(block).getByRole("link", {
        name: "Weather data provided by Visual Crossing",
      }),
    ).toBeVisible();
    // No correction note here: only A1's card can move the time.
    expect(block).not.toHaveTextContent("Never typed by hand");
  });

  it("names a wet reading rain, in the app's one set of sky words", async () => {
    const wet = runSummary({ conditions: runConditions({ precipMm: 6 }) });
    await renderWithRouter(detail(wet));

    const block = region("conditions");
    expect(within(block).getByText("rain")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(block).getByText("41 degrees Fahrenheit, rain")).toHaveClass(
      "sr-only",
    );
    expect(block).not.toHaveTextContent("wet");
  });

  it("says set by you, and nothing it does not know, for a band chosen in R2b", async () => {
    await renderWithRouter(
      detail(
        runSummary({
          weatherStatus: "manual",
          conditions: SET_BY_YOU,
        }),
      ),
    );

    const block = region("conditions");
    expect(block).toHaveAttribute("data-state", "set");
    expect(drawnText(block)).toContain("Conditions · set by you");
    expectKicker(block, "Conditions, set by you", "text-muted");
    // The range and the sky that were picked, never the stored middle
    // (round 26, item 2).
    expect(drawnText(block)).toContain("50–59°Rain");
    expect(block).not.toHaveTextContent("55°");
    // Round 53 · 162.3: a band is said as a range, then the sky picked.
    expect(saidText(block)).toBe(
      "Conditions, set by you50 to 59 degrees, rain",
    );
    expect(block).not.toHaveTextContent("Feels");
    expect(within(block).queryByRole("link")).toBeNull();
  });

  it("says a band set before the sheet asked for a sky as the range alone", async () => {
    await renderWithRouter(
      detail(
        runSummary({
          weatherStatus: "manual",
          conditions: { ...SET_BY_YOU, sky: undefined },
        }),
      ),
    );

    expect(saidText(region("conditions"))).toBe(
      "Conditions, set by you50 to 59 degrees",
    );
  });

  it("keeps the block's place while the weather is still being asked for (233)", async () => {
    await renderWithRouter(
      detail(runSummary({ weatherStatus: "pending", conditions: undefined })),
    );

    const slot = region("conditions");
    expect(slot).toHaveAttribute("data-state", "fetching");
    expect(slot).toHaveClass(
      "border",
      "border-hairline-2",
      "rounded-card",
      "p-4",
    );
    // The block's resting height, inside the padding (34 less 2 × 4).
    expect(slot.firstElementChild).toHaveClass("min-h-26");
    // Run detail passes no note, so the slot holds no room for one.
    expect(slot.querySelector("[data-part='note-room']")).toBeNull();
    expect(within(slot).getByText("Fetching weather")).toHaveClass(
      "text-mono-xs",
    );
    expectKicker(slot, "Fetching weather", "text-ink");
    expect(slot).toHaveTextContent(
      "Fetching weatherIt can take a couple of hours after a run ends. You can go on without it.",
    );
  });

  it("holds the room of the note the block will carry, unseen, so nothing under it moves (R2-RUNS-08)", () => {
    render(
      <ConditionsRow
        run={runSummary({ weatherStatus: "pending", conditions: undefined })}
        units={MILES}
        note={<p>Never typed by hand.</p>}
      />,
    );

    const slot = region("conditions");
    expect(slot).toHaveClass("flex", "flex-col", "gap-2");
    const room = slot.querySelector("[data-part='note-room']");
    expect(room).toBe(slot.lastElementChild);
    expect(room).toHaveAttribute("aria-hidden", "true");
    expect(room).toHaveClass("invisible");
    expect(room).toHaveTextContent("Never typed by hand.");
  });

  it("calls an indoor run a treadmill, with nothing to set", async () => {
    await renderWithRouter(
      detail(
        runSummary({
          indoor: true,
          weatherStatus: "none",
          conditions: undefined,
        }),
      ),
    );

    const slot = region("conditions");
    expect(slot).toHaveAttribute("data-state", "indoor");
    // Round 55 · 233: the ink block, in the same place and size.
    expect(slot).toHaveAttribute("data-ground", "ink");
    expect(slot).toHaveClass("bg-ground", "rounded-card", "min-h-34", "p-4");
    expect(drawnText(slot)).toBe(
      "Conditions · indoorTreadmillNo weather for an indoor run",
    );
    expectKicker(slot, "Conditions, indoor", "text-muted");
    expect(screen.getByText("Treadmill")).toHaveClass("text-mono-lg");
    expect(screen.queryByRole("button", { name: "Set conditions" })).toBeNull();
  });

  it("says no conditions, and offers Set › into R2b, when the weather never came", async () => {
    await renderWithRouter(detail(runSummary(UNAVAILABLE)));

    const row = region("conditions");
    expect(row).toHaveAttribute("data-state", "unavailable");
    expect(row).toHaveTextContent("No conditions");
    expectKicker(row, "No conditions", "text-muted");
    expect(row).toHaveTextContent(
      "No weather came back for this time and place.",
    );
    // "Set ›" on screen; the chevron is decoration, so the name says what
    // it sets instead, the visible word first.
    const set = within(row).getByRole("button", { name: "Set conditions" });
    expect(set).toHaveAttribute("aria-haspopup", "dialog");
    expect(set).toHaveTextContent(/^Set ›$/u);
    expect(within(set).getByText("›")).toHaveAttribute("aria-hidden", "true");
    // R2b waits to be asked for: nothing is laid over the run on arrival.
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers nothing to set for a run R2b is not offered for", async () => {
    await renderWithRouter(
      detail(runSummary({ ...UNAVAILABLE, canSetConditions: false })),
    );

    expect(screen.getByText("No conditions")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Set conditions" })).toBeNull();
  });
});

describe("R: the weather can't be read (#1582)", () => {
  it.each([true, false])(
    "says so, never that there is none, with nothing to set (a place: %s)",
    async (hasPlace) => {
      await renderWithRouter(
        detail(
          runSummary({
            conditions: undefined,
            isWeatherUnread: true,
            hasPlace,
          }),
        ),
      );

      const row = region("conditions");
      expect(row).toHaveAttribute("data-state", "unread");
      expectKicker(row, "Conditions didn’t load", "text-muted");
      expect(row).toHaveTextContent(/Reload the page to try again\.$/u);
      expect(within(row).queryByRole("button")).toBeNull();
      expect(within(row).queryByRole("link")).toBeNull();
    },
  );
});

describe("R: a run with no place (Round 62 · 354)", () => {
  const NO_PLACE = { ...UNAVAILABLE, hasPlace: false };

  it("says no place, not no weather, with its two ways out", async () => {
    const { router } = await renderWithRouter(detail(runSummary(NO_PLACE)));

    const row = region("conditions");
    expect(row).toHaveAttribute("data-state", "no-place");
    expect(row).not.toHaveClass("border");
    expect(within(row).getByText("Conditions")).toHaveClass("text-muted");
    expectKicker(row, "Conditions", "text-muted");
    expect(row).toHaveTextContent(
      "This run has no location, so we couldn’t get its weather.",
    );
    expect(row).not.toHaveTextContent("No weather came back");

    const set = within(row).getByRole("button", { name: "Set conditions" });
    expect(set).toHaveAttribute("aria-haspopup", "dialog");
    expect(set).toHaveTextContent(/^Set conditions ›$/u);
    expect(within(set).getByText(/›/u)).toHaveAttribute("aria-hidden", "true");
    const add = within(row).getByRole("link", { name: "Add where you run" });
    for (const way of [set, add]) {
      expect(way).toHaveClass(
        "target",
        "text-small",
        "font-semibold",
        "text-ink",
        "underline",
      );
    }
    expect(set.parentElement).toHaveClass("flex", "flex-wrap", "gap-x-5");

    await userEvent.setup().click(add);
    expect(router.state.location.pathname).toBe(
      "/onboarding/settings/calibration",
    );
  });

  it("opens R2b at its picks, with no Try again: there is nothing to ask", async () => {
    const user = userEvent.setup();
    await renderWithRouter(detail(runSummary(NO_PLACE)));

    await user.click(screen.getByRole("button", { name: "Set conditions" }));

    const sheet = await screen.findByRole("dialog", { name: "Set conditions" });
    expect(within(sheet).getByRole("radio", { name: "Dry" })).toBeVisible();
    expect(
      within(sheet).queryByRole("button", { name: "Try again" }),
    ).toBeNull();
    expect(sheet).not.toHaveTextContent(
      "We couldn't get the weather for that hour",
    );
  });

  it("offers only Add where you run when R2b is not offered", async () => {
    await renderWithRouter(
      detail(runSummary({ ...NO_PLACE, canSetConditions: false })),
    );

    const row = region("conditions");
    expect(row).toHaveAttribute("data-state", "no-place");
    expect(within(row).queryByRole("button")).toBeNull();
    expect(
      within(row).getByRole("link", { name: "Add where you run" }),
    ).toBeVisible();
  });
});

describe("R2b: no weather saved", () => {
  type SetConditions = ConditionsActions["setConditions"];
  type RetryWeather = ConditionsActions["retryWeather"];

  it("says what happened, outlined, with the two ways on", async () => {
    const user = userEvent.setup();
    await renderWithRouter(detail(runSummary(UNAVAILABLE)));

    const sheet = await openSheet(user);

    // P2a-04: not the board frame's caption; R58·298: and no kicker of
    // the box's own, since the sheet's title says it.
    expect(within(sheet).queryByText("No history for that time")).toBeNull();
    const box = sheet.querySelector("[data-slot='weather-unavailable']");
    expect(box).toHaveClass("border-ink");
    expect(box).not.toHaveTextContent("No weather saved");
    expect(box).toHaveTextContent(
      "We couldn't get the weather for that hour. Set the conditions yourself, or try again.",
    );
    expect(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    ).toBeVisible();
    expect(
      within(sheet).getByRole("button", { name: "Try again" }),
    ).toBeVisible();
  });

  it("offers two picks — never a number to type — in the runner's unit, nothing preselected", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: {},
        units: { temp: "c", distance: "km" },
      }),
    );
    const sheet = await openSheet(user);

    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );

    expect(sheet).toHaveAccessibleName("Set conditions");
    expect(
      within(sheet).getByText(
        "Roughly is fine. This stays on your run and never counts toward anyone else’s.",
      ),
    ).toBeVisible();
    // Drawn "How warm · °C", said with a comma and the unit's word
    // (#1639's glyph check).
    const warm = within(sheet).getByRole("group", {
      name: "How warm, Celsius",
    });
    expect(drawnText(warm.querySelector("legend"))).toBe("How warm · °C");
    const bands = within(warm).getAllByRole("radio");
    expect(bands).toHaveLength(12);
    // Drawn "−20–−15°", said as a range (round 53 · 162.3).
    expect(bands[0]).toHaveAccessibleName("minus 20 to minus 15 degrees");
    expect(within(warm).getByText("−20–−15°")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // Three to a row, coldest top-left.
    expect(bands[0]?.closest("label")?.parentElement).toHaveClass(
      "grid-cols-3",
    );
    expect(bands.at(-1)).toHaveAccessibleName("35 to 40 degrees");
    const sky = within(sheet).getByRole("group", { name: "Sky" });
    const skies = within(sky).getAllByRole("radio");
    expect(skies).toHaveLength(4);
    for (const [index, word] of ["Dry", "Damp", "Rain", "Snow"].entries()) {
      expect(skies[index]).toHaveAccessibleName(word);
    }
    // "A guess we make would look like a reading we took."
    expect(within(sheet).queryByRole("radio", { checked: true })).toBeNull();
    expect(sheet.querySelector("input:not([type='radio'])")).toBeNull();
    expect(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    ).toBeVisible();
    expect(
      within(sheet).queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  });

  it("labels the bands in whole Fahrenheit for a Fahrenheit runner", async () => {
    const user = userEvent.setup();
    await renderWithRouter(detail(runSummary(UNAVAILABLE)));
    const sheet = await openSheet(user);
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );

    const warm = within(sheet).getByRole("group", {
      name: "How warm, Fahrenheit",
    });
    expect(drawnText(warm.querySelector("legend"))).toBe("How warm · °F");
    expect(saidText(warm.querySelector("legend"))).toBe("How warm, Fahrenheit");
    const bands = within(warm).getAllByRole("radio");
    expect(bands[0]).toHaveAccessibleName("minus 4 to 5 degrees");
    expect(bands.at(-1)).toHaveAccessibleName("95 to 104 degrees");
    expect(within(warm).getByText("95–104°")).toBeVisible();
  });

  it("refuses a missing pick with the board's words, on the group it is missing from", async () => {
    const user = userEvent.setup();
    const didSetConditions = vi.fn<SetConditions>(() => Promise.resolve(true));
    await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: { setConditions: didSetConditions },
      }),
    );
    const sheet = await openSheet(user);
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );

    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );

    expect(
      await within(sheet).findByText("Pick how warm it was."),
    ).toBeVisible();
    expect(within(sheet).getByText("Pick the sky.")).toBeVisible();
    expect(didSetConditions).not.toHaveBeenCalled();

    await user.click(
      within(sheet).getByRole("radio", { name: "50 to 59 degrees" }),
    );
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );

    await waitFor(() => {
      expect(within(sheet).queryByText("Pick how warm it was.")).toBeNull();
    });
    expect(within(sheet).getByText("Pick the sky.")).toBeVisible();
    expect(didSetConditions).not.toHaveBeenCalled();
  });

  it("says the pick on the button, sets both, then reloads the run and closes", async () => {
    const user = userEvent.setup();
    const didSetConditions = vi.fn<SetConditions>(() => Promise.resolve(true));
    const { router } = await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: { setConditions: didSetConditions },
      }),
    );
    const invalidate = vi.spyOn(router, "invalidate");
    const sheet = await openSheet(user);
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );

    await user.click(
      within(sheet).getByRole("radio", { name: "50 to 59 degrees" }),
    );
    // One pick is not yet a pick to name.
    expect(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    ).toBeVisible();
    await user.click(within(sheet).getByRole("radio", { name: "Rain" }));
    await user.click(
      within(sheet).getByRole("button", {
        name: "Set 50 to 59 degrees and rain",
      }),
    );

    await waitFor(() => {
      expect(didSetConditions).toHaveBeenCalledWith({
        data: { runId: RUN_ID, bandFloorC: 10, sky: "rain" },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it("waits while it sets, and says nothing was saved if it fails", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<boolean>();
    const didSetConditions = vi
      .fn<SetConditions>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(true);
    await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: { setConditions: didSetConditions },
      }),
    );
    const sheet = await openSheet(user);
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );
    await user.click(
      within(sheet).getByRole("radio", { name: "32 to 41 degrees" }),
    );
    await user.click(within(sheet).getByRole("radio", { name: "Snow" }));

    const submit = within(sheet).getByRole("button", {
      name: "Set 32 to 41 degrees and snow",
    });
    await user.click(submit);
    await waitFor(() => {
      expectBusy(submit);
    });
    expect(submit).toHaveAccessibleName("Setting");
    // A second press mid-flight is not a second write.
    await user.click(submit);
    expect(didSetConditions).toHaveBeenCalledTimes(1);

    pending.reject(new Error("D1 unavailable"));
    expect(await within(sheet).findByText("Nothing saved")).toBeVisible();

    // Try again resubmits exactly the picks that failed.
    await user.click(within(sheet).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(didSetConditions).toHaveBeenCalledTimes(2);
    });
    expect(didSetConditions).toHaveBeenLastCalledWith({
      data: { runId: RUN_ID, bandFloorC: 0, sky: "snow" },
    });
  });

  it("asks the weather again on Try again, then reloads and closes", async () => {
    const user = userEvent.setup();
    const didRetryWeather = vi.fn<RetryWeather>(() => Promise.resolve(true));
    const { router } = await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: { retryWeather: didRetryWeather },
      }),
    );
    const invalidate = vi.spyOn(router, "invalidate");
    const sheet = await openSheet(user);

    await user.click(within(sheet).getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(didRetryWeather).toHaveBeenCalledWith({ data: { runId: RUN_ID } });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it("says it is trying, and still no conditions when the retry fails", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<boolean>();
    const didRetryWeather = vi
      .fn<RetryWeather>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(true);
    await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: { retryWeather: didRetryWeather },
      }),
    );
    const sheet = await openSheet(user);

    const retry = within(sheet).getByRole("button", { name: "Try again" });
    await user.click(retry);
    await waitFor(() => {
      expectBusy(retry);
    });
    expect(retry).toHaveAccessibleName("Trying");

    pending.reject(new Error("D1 unavailable"));
    expect(await within(sheet).findByText("No conditions")).toBeVisible();
    expect(within(sheet).getByRole("status")).toHaveTextContent(
      "No conditions. We had a problem on our end.",
    );

    // The band's own Try again repeats the retry.
    const band = sheet.querySelector<HTMLElement>("[data-part='failure-band']");
    if (band === null) throw new Error("no failure band");
    await user.click(within(band).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(didRetryWeather).toHaveBeenCalledTimes(2);
    });
  });

  it("closes the way the platform closes it, and changes nothing", async () => {
    // Escape and swipe-down are the dialog's own close; both arrive at
    // the same callback.
    const user = userEvent.setup();
    const didSetConditions = vi.fn<SetConditions>();
    await renderWithRouter(
      detail(runSummary(UNAVAILABLE), {
        actions: { setConditions: didSetConditions },
      }),
    );
    const sheet = await openSheet(user);

    (sheet as HTMLDialogElement).close();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(didSetConditions).not.toHaveBeenCalled();
    // And it opens again from the row.
    expect(await openSheet(user)).toBeVisible();
  });
});
