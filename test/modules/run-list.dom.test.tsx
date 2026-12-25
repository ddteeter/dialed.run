import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RunList } from "../../src/modules/runs/components/RunList";
import type { ConditionsActions } from "../../src/modules/runs/components/SetConditionsSheet";
import type { RunListPage, RunSummary } from "../../src/modules/runs/service";
import {
  RUN_ID,
  SET_BY_YOU,
  SAT_MORNING,
  renderWithRouter,
  runSummary,
} from "./run-fixtures";
import { RUNS_LISTED } from "../../src/modules/runs/run-months";
import { queryWeatherCredit, WEATHER_CREDIT } from "../ui/weather-credit";
import { drawnText, saidText } from "./spoken-text";

/**
 * The runs list (round 22, "R Runs list"): four badges and one breath, a
 * row that opens wherever its run is waiting, and the empty state E1's
 * frame draws.
 */

function list(
  runs: readonly RunSummary[],
  {
    actions = {},
    page = {},
  }: {
    actions?: Partial<ConditionsActions>;
    page?: Partial<Omit<RunListPage, "runs">> & { show?: number };
  } = {},
) {
  return (
    <RunList
      page={{
        runs: [...runs],
        total: page.total ?? runs.length,
        cutMonth: page.cutMonth,
      }}
      show={page.show ?? RUNS_LISTED}
      units={{ temp: "f", distance: "mi" }}
      actions={{
        setConditions: actions.setConditions ?? (() => Promise.resolve(true)),
        retryWeather: actions.retryWeather ?? (() => Promise.resolve(true)),
      }}
    />
  );
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-slot='run-row']")];
}

function rowAt(index: number): HTMLElement {
  const row = rows()[index];
  if (row === undefined) throw new Error(`no row ${String(index)}`);
  return row;
}

function onlyRow(): HTMLElement {
  expect(rows()).toHaveLength(1);
  return rowAt(0);
}

describe("R: the empty list", () => {
  it("says there are none yet, in brackets, and how to log one", async () => {
    await renderWithRouter(list([]));

    const empty = document.querySelector("[data-slot='run-list']");
    expect(empty).toHaveAttribute("data-state", "empty");
    expect(empty).toHaveTextContent("[No runs yet]");
    expect(
      screen.getByText(
        "Upload a file from your watch or running app, or enter a run by hand.",
      ),
    ).toBeVisible();
    const log = screen.getByRole("link", { name: "Log a run" });
    expect(log).toHaveAttribute("href", "/runs/new");
    expect(log).toHaveClass("target", "rounded-pill", "bg-ink", "no-underline");
    expect(rows()).toHaveLength(0);
  });
});

describe("R: a row (Round 55 · 235)", () => {
  it("leads with the day, in the run's own zone, as its underlined way in", async () => {
    // 01:30 UTC on the 30th is still the 29th in Chicago.
    const lateSaturday = Math.floor(Date.UTC(2026, 7, 30, 1, 30) / 1000);
    await renderWithRouter(list([runSummary({ startedAt: lateSaturday })]));

    // Shown as the day; said with its distance, so two runs on one day
    // are two links a screen reader can tell apart.
    const link = within(onlyRow()).getByRole("link", {
      name: "Sat Aug 29, 6.2 miles",
    });
    expect(within(link).getByText("Sat Aug 29")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // The line's own height, its 44 hit area proud of it (a11y.css 03).
    expect(link).toHaveClass(
      "target-line",
      "inline-block",
      "self-start",
      "text-body",
      "font-semibold",
      "text-ink",
      "underline",
      "underline-offset-4",
    );
  });

  it("is one 64 row: words on the left, marks on the right", async () => {
    await renderWithRouter(list([runSummary()]));

    const row = onlyRow();
    expect(row).toHaveClass("grid", "min-h-16", "items-center", "border-b");
    expect(row).not.toHaveClass("py-3", "items-start");
    expect(row).not.toHaveAttribute("data-badged");
    expect(row.querySelector("[data-part='run-badge']")).toBeNull();
    expect(row.lastElementChild).toHaveAttribute("data-part", "run-marks");
  });

  it.each([
    [
      "a band the runner set",
      runSummary({ weatherStatus: "manual", conditions: SET_BY_YOU }),
    ],
    [
      "the control",
      runSummary({
        weatherStatus: "failed",
        conditions: undefined,
        canSetConditions: true,
      }),
    ],
  ])(
    "gives %s's badge a line of its own, in a row that breathes (R60·326, R61·336)",
    async (_, run) => {
      await renderWithRouter(list([run]));

      const row = onlyRow();
      // 12 above and below, the marks at the top right (R61·336's 102 is
      // on the board's line boxes; the spaces are what is pinned here).
      expect(row).toHaveAttribute("data-badged", "true");
      expect(row).toHaveClass(
        "grid",
        "min-h-16",
        "items-start",
        "border-b",
        "py-3",
      );
      expect(row).not.toHaveClass("pb-4");
      expect(row).not.toHaveClass("items-center");
      expect(row.lastElementChild).toHaveAttribute("data-part", "run-marks");
      // Under the mono line, at the row's start, with nothing beside it:
      // the column's 4 and the line's 12 make the ruled 16, on the 4 step.
      const line = row.querySelector("[data-part='run-badge']");
      expect(line).toHaveClass("mt-3", "flex");
      expect(line?.parentElement).toHaveClass("flex-col", "gap-1");
      expect(line?.previousElementSibling).toHaveTextContent("6.2 mi");
      expect(line?.children).toHaveLength(1);
      expect(line?.parentElement?.lastElementChild).toBe(line);
    },
  );

  it("credits Garmin once on each Garmin row, in sans beside the line, and on no other (G1)", async () => {
    await renderWithRouter(
      list([
        runSummary({ id: "g", deviceName: "Garmin" }),
        runSummary({ id: "f", startedAt: SAT_MORNING - 60 }),
      ]),
    );

    expect(
      rows().map(
        (row) =>
          row.querySelectorAll("[data-part='garmin-attribution']").length,
      ),
    ).toEqual([1, 0]);
    const credit = rowAt(0).querySelector("[data-part='garmin-attribution']");
    expect(credit).toHaveTextContent("Garmin");
    expect(credit?.parentElement?.previousElementSibling).toHaveTextContent(
      "41°F damp",
    );
  });

  it("wraps the Garmin credit whole onto its own line rather than cutting anything (R2-RUNS-02)", async () => {
    await renderWithRouter(
      list([
        runSummary({
          id: "g",
          deviceName: "Forerunner 265",
          conditions: SET_BY_YOU,
        }),
      ]),
    );

    const credit = onlyRow().querySelector("[data-part='garmin-attribution']");
    const watch = credit?.parentElement;
    expect(watch).toHaveAttribute("data-part", "watch");
    expect(watch).toHaveClass("whitespace-nowrap");
    expect(watch).not.toHaveClass("truncate");
    expect(watch?.parentElement).toHaveClass("flex-wrap", "gap-x-2", "gap-y-1");
  });

  it("draws no watch wrapper on a run that isn't Garmin's", async () => {
    await renderWithRouter(list([runSummary({ conditions: SET_BY_YOU })]));

    expect(onlyRow().querySelector("[data-part='watch']")).toBeNull();
  });

  it("opens run detail for a run with no entry", async () => {
    await renderWithRouter(list([runSummary()]));

    expect(within(onlyRow()).getByRole("link")).toHaveAttribute(
      "href",
      `/runs/${RUN_ID}`,
    );
  });

  it("opens the verdict for a run with a kit and no verdict yet", async () => {
    await renderWithRouter(list([runSummary({ entryId: "01ENTRY" })]));

    expect(within(onlyRow()).getByRole("link")).toHaveAttribute(
      "href",
      "/feed/verdict/01ENTRY",
    );
  });

  it("opens the post for a run with a verdict", async () => {
    await renderWithRouter(
      list([runSummary({ entryId: "01ENTRY", hasVerdict: true, verdict: 0 })]),
    );

    expect(within(onlyRow()).getByRole("link")).toHaveAttribute(
      "href",
      "/feed/entry/01ENTRY",
    );
  });

  it("keeps the rows in the order they came, one per run", async () => {
    await renderWithRouter(
      list([
        runSummary({ id: "01A", distanceM: 1609.34 }),
        runSummary({ id: "01B", distanceM: 3218.68 }),
      ]),
    );

    expect(
      rows().map((row) => row.querySelector("a")?.getAttribute("href")),
    ).toEqual(["/runs/01A", "/runs/01B"]);
  });
});

describe("R: the month breaks and the end (Round 55 · 235)", () => {
  const NOV_12 = Math.floor(Date.UTC(2026, 10, 12, 12) / 1000);
  const NOV_10 = Math.floor(Date.UTC(2026, 10, 10, 12) / 1000);
  const OCT_30 = Math.floor(Date.UTC(2026, 9, 30, 12) / 1000);

  it("heads each month in MONO.xs with its count, and ends on the oldest month", async () => {
    await renderWithRouter(
      list([
        runSummary({ id: "01A", startedAt: NOV_12 }),
        runSummary({ id: "01B", startedAt: NOV_10 }),
        runSummary({ id: "01C", startedAt: OCT_30 }),
      ]),
    );

    expect(headings()).toEqual([
      "November 2026 · 2 runs",
      "October 2026 · 1 run",
    ]);
    const heading = screen.getByRole("heading", {
      name: "November 2026, 2 runs",
    });
    expect(saidText(heading)).toBe("November 2026, 2 runs");
    expect(heading).toHaveClass("border-b", "border-hairline");
    expect(heading.firstElementChild).toHaveClass(
      "text-mono-xs",
      "uppercase",
      "text-label",
    );
    // Each month holds its own rows.
    const november = screen.getByRole("region", { name: "November 2026" });
    expect(
      within(november)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/runs/01A", "/runs/01B"]);
    const end = screen.getByText(/^That’s every run/u);
    expect(end).toHaveClass("text-mono-xs", "text-label", "text-center");
    // The dot is drawn, a comma said (#1639).
    expect(drawnText(end)).toBe("That’s every run · since Oct 2026");
    expect(saidText(end)).toBe("That’s every run, since Oct 2026");
  });

  it("dates a month on the run's own clock", async () => {
    // 03:00 UTC on Nov 1 is still October in Chicago.
    const halloweenNight = Math.floor(Date.UTC(2026, 10, 1, 3) / 1000);
    await renderWithRouter(list([runSummary({ startedAt: halloweenNight })]));

    expect(headings()).toEqual(["October 2026 · 1 run"]);
  });

  it("never says every run while there are more, and offers the next fifty where it stops (R58·299)", async () => {
    const many = Array.from({ length: RUNS_LISTED }, (_, index) =>
      runSummary({ id: `01R${String(index)}`, startedAt: NOV_12 - index }),
    );
    await renderWithRouter(list(many, { actions: {}, page: { total: 130 } }));

    expect(rows()).toHaveLength(RUNS_LISTED);
    expect(screen.queryByText(/every run/u)).toBeNull();
    const more = screen.getByRole("link", { name: "Show 50 more" });
    expect(more).toHaveAttribute("href", "/runs?show=100");
    expect(more).toHaveAttribute("data-part", "show-more");
    expect(more).toHaveClass("target", "text-small", "underline");
    // Where the list stops: after the last month.
    expect(
      document.querySelector("[data-slot='run-list']")?.lastElementChild,
    ).toBe(more);
  });

  it("offers what is left when fewer than fifty are, and asks for fifty more than it showed", async () => {
    const many = Array.from({ length: 100 }, (_, index) =>
      runSummary({ id: `01R${String(index)}`, startedAt: NOV_12 - index }),
    );
    await renderWithRouter(
      list(many, { actions: {}, page: { total: 103, show: 100 } }),
    );

    expect(screen.getByRole("link", { name: "Show 3 more" })).toHaveAttribute(
      "href",
      "/runs?show=150",
    );
  });

  it("keeps the page where it is when Show asks for more", async () => {
    // The app's router scrolls to the top after a navigation unless the
    // link says not to; fifty more belong under the row that asked.
    const many = Array.from({ length: RUNS_LISTED }, (_, index) =>
      runSummary({ id: `01R${String(index)}`, startedAt: NOV_12 - index }),
    );
    const { router } = await renderWithRouter(
      list(many, { actions: {}, page: { total: 53, show: RUNS_LISTED } }),
      { scrollRestoration: true },
    );
    const scrollTo = vi.spyOn(globalThis, "scrollTo").mockImplementation(() => {
      // happy-dom has no layout to scroll; the call is what is read.
    });

    await userEvent.click(screen.getByRole("link", { name: "Show 3 more" }));

    await waitFor(() => {
      expect(router.state.location.search).toEqual({ show: 100 });
    });
    await screen.findByText("at /runs");
    expect(scrollTo).not.toHaveBeenCalled();
    scrollTo.mockRestore();
  });

  it("says every run once everything is listed, even at fifty", async () => {
    const many = Array.from({ length: RUNS_LISTED }, (_, index) =>
      runSummary({ id: `01R${String(index)}`, startedAt: NOV_12 - index }),
    );
    await renderWithRouter(list(many));

    expect(screen.queryByRole("link", { name: /^Show \d+ more$/u })).toBeNull();
    expect(drawnText(screen.getByText(/^That’s every run/u))).toBe(
      "That’s every run · since Nov 2026",
    );
  });

  it("counts the month the list stops in whole, and the others by their runs (R58·299)", async () => {
    await renderWithRouter(
      list(
        [
          runSummary({ id: "01A", startedAt: NOV_12 }),
          runSummary({ id: "01B", startedAt: OCT_30 }),
        ],
        {
          actions: {},
          page: { total: 40, cutMonth: { month: "October 2026", count: 38 } },
        },
      ),
    );

    expect(headings()).toEqual([
      "November 2026 · 1 run",
      "October 2026 · 38 runs",
    ]);
  });
});

describe("R: the marks", () => {
  it.each([
    [-2, "Way cold", "text-cold-text"],
    [-1, "A bit cold", "text-cold-text"],
    [0, "Dialed", "text-dialed-text"],
    [1, "A bit warm", "text-quiet"],
    [2, "Way warm", "text-quiet"],
  ])(
    "marks verdict %i as %s in its T2 text hue, with its kit",
    async (verdict, label, hue) => {
      await renderWithRouter(
        list([runSummary({ entryId: "01ENTRY", hasVerdict: true, verdict })]),
      );

      const marks = marksOf(onlyRow());
      expect(within(marks).getByText(label)).toHaveClass(
        "text-mono-xs",
        "font-semibold",
        hue,
      );
      // Drawn KIT, said "Kit logged" (#1128, the owner's words,
      // 2026-12-03): the bare word meant little heard alone.
      const kit = within(marks).getByText("Kit");
      expect(kit).toHaveAttribute("aria-hidden", "true");
      expect(kit.parentElement).toHaveClass("text-mono-xs", "text-label");
      expect(within(marks).getByText("Kit logged")).toHaveClass("sr-only");
    },
  );

  it("marks a run with no kit and no verdict as needing both", async () => {
    await renderWithRouter(list([runSummary()]));

    const marks = marksOf(onlyRow());
    expect(marks).toHaveClass("flex", "flex-col", "items-end");
    expect([...marks.children].map((mark) => mark.textContent)).toEqual([
      "No verdict",
      "No kit",
    ]);
    expect(within(marks).getByText("No verdict")).toHaveClass(
      "font-semibold",
      "text-muted",
    );
  });
});

/**
The month breaks as drawn: the dot is drawn, a comma said (#1639).
*/
function headings(): string[] {
  return screen
    .getAllByRole("heading", { level: 2 })
    .map((heading) => drawnText(heading));
}

function marksOf(row: HTMLElement): HTMLElement {
  const marks = row.querySelector<HTMLElement>("[data-part='run-marks']");
  if (marks === null) throw new Error("no marks");
  return marks;
}

describe("R: the one line, and badges only for exceptions", () => {
  it("reads conditions · distance in the dialed text colour, with no badge", async () => {
    await renderWithRouter(list([runSummary()]));

    const row = onlyRow();
    const reading = within(row).getByText("41°F damp · 6.2 mi");
    const line = reading.parentElement;
    expect(line).toHaveClass("text-mono-sm", "truncate", "text-dialed-text");
    // Round 52 #158: drawn for the eye, said in words. The distance is
    // drawn and not said (#1128): the row's link name already says it.
    expect(reading).toHaveAttribute("aria-hidden", "true");
    expect(reading.nextElementSibling).toHaveTextContent(
      /^41 degrees Fahrenheit, damp$/u,
    );
    expect(within(row).getByRole("link")).toHaveAccessibleName(
      "Sat Aug 29, 6.2 miles",
    );
    expect(row.querySelectorAll(".rounded-pill")).toHaveLength(0);
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("says indoor in the line, with no badge", async () => {
    await renderWithRouter(
      list([
        runSummary({
          indoor: true,
          weatherStatus: "none",
          conditions: undefined,
        }),
      ]),
    );

    const row = onlyRow();
    expect(within(row).getByText("Indoor · 6.2 mi").parentElement).toHaveClass(
      "text-label",
    );
    expect(row.querySelectorAll(".rounded-pill")).toHaveLength(0);
  });

  it("badges a band the runner chose, and leaves the line its distance", async () => {
    await renderWithRouter(
      list([
        runSummary({
          weatherStatus: "manual",
          conditions: SET_BY_YOU,
        }),
      ]),
    );

    const row = onlyRow();
    const distance = within(row).getByText("6.2 mi");
    expect(distance.parentElement).toHaveClass("text-label");
    // The line is the distance alone, which the link already says, so
    // nothing of it is heard (#1128).
    expect(distance).toHaveAttribute("aria-hidden", "true");
    expect(distance.parentElement?.querySelector(".sr-only")).toBeNull();
    // Round 26, item 2: the range and the sky, never the stored middle.
    const badge = within(row).getByText("Set · 50–59° · Rain");
    expect(badge).toHaveAttribute("aria-hidden", "true");
    expectBadge(badge.parentElement, "border-hairline", "text-label");
    // Round 53 · 162.3: the band is said as a range.
    expect(within(row).getByText("Set, 50 to 59 degrees, rain")).toHaveClass(
      "sr-only",
    );
    expect(row).not.toHaveTextContent("55°");
  });

  it("badges a band set before the sheet asked for a sky with the range alone", async () => {
    await renderWithRouter(
      list([
        runSummary({
          weatherStatus: "manual",
          conditions: { ...SET_BY_YOU, sky: undefined },
        }),
      ]),
    );

    expect(within(onlyRow()).getByText("Set · 50–59°")).toBeVisible();
    expect(within(onlyRow()).getByText("Set, 50 to 59 degrees")).toHaveClass(
      "sr-only",
    );
  });

  it("reads the conditions it has, not a wait, whatever the status says", async () => {
    // Conditions that have arrived are the line, even if the run's status
    // has not caught up with them yet.
    await renderWithRouter(list([runSummary({ weatherStatus: "pending" })]));
    expect(within(onlyRow()).queryByText("Fetching weather")).toBeNull();
    expect(onlyRow()).toHaveTextContent("41°F damp");
  });

  it("offers no SET CONDITIONS for a run that has its conditions", async () => {
    await renderWithRouter(list([runSummary({ canSetConditions: true })]));
    expect(
      within(onlyRow()).queryByRole("button", { name: /set conditions/iu }),
    ).toBeNull();
  });

  it("breathes, flush left, instead of badging while the weather is asked for (N1-14)", async () => {
    await renderWithRouter(
      list([runSummary({ weatherStatus: "pending", conditions: undefined })]),
    );

    const row = onlyRow();
    const words = within(row).getByText("Fetching weather");
    // The pending label's own start alignment, not the centred default.
    expect(words.closest(".grid")).toHaveClass("justify-items-start");
    expect(words.closest(".grid")).not.toHaveClass("place-items-center");
    const line = words.closest(".font-mono");
    expect(line).toHaveClass("flex", "items-center", "text-label");
    expect(line).toHaveTextContent("[Fetching weather]·6.2 mi");
    // Drawn only: the link says the distance (#1128).
    expect(within(row).getByText("6.2 mi")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(row).queryByText("6.2 miles")).toBeNull();
    expect(row.querySelectorAll(".rounded-pill")).toHaveLength(0);
  });

  it("makes the one badge that is a control: SET CONDITIONS › into R2b, as tall as the others", async () => {
    await renderWithRouter(
      list([
        runSummary({
          weatherStatus: "failed",
          conditions: undefined,
          canSetConditions: true,
        }),
      ]),
    );

    const row = onlyRow();
    expect(within(row).getByText("6.2 mi").parentElement).toHaveClass(
      "text-label",
    );
    expect(row).not.toHaveTextContent("No weather for this time");
    const control = within(row).getByRole("button", {
      name: "Set conditions",
    });
    // The pill is the badges' 22, and its 44 hit area sits eleven proud
    // above and below it, inside the row (R60·326): never a hang past it.
    expect(control).toHaveClass("target-line", "bg-transparent", "p-0");
    expect(control).not.toHaveClass("target", "-my-3");
    expect(control).toHaveAttribute("aria-haspopup", "dialog");
    expectBadge(control.firstElementChild, "border-ink", "text-ink");
    // The › is drawn and not said.
    expect(control).toHaveTextContent("Set conditions ›");
    expect(within(control).getByText("›")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // A sibling of the row's link, never inside it.
    expect(control.closest("a")).toBeNull();
  });

  it("says which run each SET CONDITIONS sets, by its row's link (#1634 A38)", async () => {
    const missing = {
      weatherStatus: "failed" as const,
      conditions: undefined,
      canSetConditions: true,
    };
    const day = 24 * 60 * 60;
    const { startedAt } = runSummary();
    await renderWithRouter(
      list([
        runSummary({ ...missing, id: "01A" }),
        runSummary({
          ...missing,
          id: "01B",
          startedAt: startedAt - day,
          distanceM: 5000,
          entryId: "01ENTRY",
        }),
        runSummary({
          ...missing,
          id: "01C",
          startedAt: startedAt - 2 * day,
          entryId: "01DONE",
          hasVerdict: true,
          verdict: 0,
        }),
      ]),
    );

    const described = rows().map((row) => {
      const control = within(row).getByRole("button", {
        name: "Set conditions",
      });
      const link = within(row).getByRole("link");
      expect(control).toHaveAttribute("aria-describedby", link.id);
      return control;
    });
    expect(described[0]).toHaveAccessibleDescription("Sat Aug 29, 6.2 miles");
    expect(described[1]).toHaveAccessibleDescription("Fri Aug 28, 3.1 miles");
    expect(described[2]).toHaveAccessibleDescription("Thu Aug 27, 6.2 miles");
    // Each row's own id, so no two rows point at one link.
    expect(
      new Set(
        described.map((control) => control.getAttribute("aria-describedby")),
      ).size,
    ).toBe(3);
  });

  it("says what is missing, with no control, for a run that cannot take a band", async () => {
    await renderWithRouter(
      list([runSummary({ weatherStatus: "failed", conditions: undefined })]),
    );

    expect(
      within(onlyRow()).getByText("No weather for this time · 6.2 mi"),
    ).toBeVisible();
    expect(within(onlyRow()).queryByRole("button")).toBeNull();
  });
});

/**
Every badge is one pill, 22 tall (Round 55 · 235b).
*/
function expectBadge(badge: Element | null, ...tone: readonly string[]): void {
  expect(badge).toHaveClass(
    "inline-flex",
    "shrink-0",
    "items-center",
    "rounded-pill",
    "border",
    "px-2",
    "py-1",
    "text-mono-xs",
    ...tone,
  );
}

describe("R: R2b from the list", () => {
  it("opens for the row it was asked from, and reloads the list when it lands", async () => {
    const user = userEvent.setup();
    const didSetConditions = vi.fn<ConditionsActions["setConditions"]>(() =>
      Promise.resolve(true),
    );
    const { router } = await renderWithRouter(
      list(
        [
          runSummary({
            id: "01A",
            weatherStatus: "failed",
            conditions: undefined,
            canSetConditions: true,
          }),
          runSummary({
            id: "01B",
            startedAt: SAT_MORNING - 86_400,
            weatherStatus: "failed",
            conditions: undefined,
            canSetConditions: true,
          }),
        ],
        { actions: { setConditions: didSetConditions } },
      ),
    );
    const invalidate = vi.spyOn(router, "invalidate");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(
      within(rowAt(1)).getByRole("button", {
        name: "Set conditions",
      }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "No weather saved",
    });
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );
    await user.click(
      within(sheet).getByRole("radio", { name: "50 to 59 degrees" }),
    );
    await user.click(within(sheet).getByRole("radio", { name: "Rain" }));
    await user.click(
      within(sheet).getByRole("button", {
        name: "Set 50 to 59 degrees and rain",
      }),
    );

    await waitFor(() => {
      expect(didSetConditions).toHaveBeenCalledWith({
        data: { runId: "01B", bandFloorC: 10, sky: "rain" },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(invalidate).toHaveBeenCalled();
  });

  it("opens R2b at its picks for a run with no place (Round 62 · 354)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      list([
        runSummary({
          weatherStatus: "failed",
          conditions: undefined,
          canSetConditions: true,
          hasPlace: false,
        }),
      ]),
    );

    await user.click(
      within(onlyRow()).getByRole("button", { name: "Set conditions" }),
    );

    const sheet = await screen.findByRole("dialog", { name: "Set conditions" });
    expect(within(sheet).getByRole("radio", { name: "Rain" })).toBeVisible();
    expect(
      within(sheet).queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  });

  it("opens again for the same row after the platform closed it", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      list([
        runSummary({
          weatherStatus: "failed",
          conditions: undefined,
          canSetConditions: true,
        }),
      ]),
    );
    const control = within(onlyRow()).getByRole("button", {
      name: "Set conditions",
    });

    await user.click(control);
    const sheet = await screen.findByRole("dialog");
    sheet.closest("dialog")?.close();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    await user.click(control);
    expect(
      await screen.findByRole("dialog", { name: "No weather saved" }),
    ).toBeVisible();
  });

  it("starts a second run's sheet at its first step", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      list([
        runSummary({
          id: "01A",
          weatherStatus: "failed",
          conditions: undefined,
          canSetConditions: true,
        }),
        runSummary({
          id: "01B",
          weatherStatus: "failed",
          conditions: undefined,
          canSetConditions: true,
        }),
      ]),
    );

    await user.click(
      within(rowAt(0)).getByRole("button", {
        name: "Set conditions",
      }),
    );
    let sheet = await screen.findByRole("dialog");
    await user.click(
      within(sheet).getByRole("button", { name: "Set conditions" }),
    );
    (sheet as HTMLDialogElement).close();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    await user.click(
      within(rowAt(1)).getByRole("button", {
        name: "Set conditions",
      }),
    );
    sheet = await screen.findByRole("dialog");
    // The first step, not the last run's picks.
    expect(sheet).toHaveAccessibleName("No weather saved");
    expect(within(sheet).queryByRole("radio")).toBeNull();
  });
});

describe("R: Visual Crossing's credit (D-144)", () => {
  it("credits the provider once, under the list, when any row shows its reading", async () => {
    await renderWithRouter(
      list([
        runSummary({
          id: "01A",
          weatherStatus: "manual",
          conditions: SET_BY_YOU,
        }),
        runSummary({
          id: "01B",
          weatherStatus: "pending",
          conditions: undefined,
        }),
        runSummary({ id: "01C" }),
      ]),
    );

    expect(screen.getAllByRole("link", { name: WEATHER_CREDIT })).toHaveLength(
      1,
    );
    for (const row of rows()) expect(queryWeatherCredit(row)).toBeNull();
  });

  it("credits nobody when no row shows the provider's reading", async () => {
    await renderWithRouter(
      list([
        runSummary({
          id: "01A",
          weatherStatus: "manual",
          conditions: SET_BY_YOU,
        }),
        runSummary({
          id: "01B",
          weatherStatus: "pending",
          conditions: undefined,
        }),
      ]),
    );

    expect(queryWeatherCredit(document.body)).toBeNull();
  });
});
