import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { CallTabView } from "../../../src/modules/call/screen";
import { CallConditions } from "../../../src/modules/call/screen/components/CallConditions";
import {
  CallHeader,
  type CallHeaderProps,
} from "../../../src/modules/call/screen/components/CallHeader";
import { CallTab } from "../../../src/modules/call/screen/components/CallTab";
import { CoverageRungs } from "../../../src/modules/call/screen/components/CoverageRungs";
import { drawnText, saidText } from "../../modules/spoken-text";
import { violations } from "../../ui/axe";
import { belowThresholdCall, drawnFrom, probableCall } from "./fixtures";

/**
 * The Call tab (design 361; Round 69): its plain title over either
 * state, C0's header and its hour sheet, B2's runners block and YOUR
 * COVERAGE.
 */

const RUNGS = [
  { bandFloorC: -5, label: "23–32°", said: "23 to 32 degrees", verdicts: 0 },
  { bandFloorC: 0, label: "32–41°", said: "32 to 41 degrees", verdicts: 1 },
  { bandFloorC: 5, label: "41–50°", said: "41 to 50 degrees", verdicts: 6 },
];

const RUNNERS = { runners: 7, dialed: 4, windowDays: 3 } as const;

/**
C0b with `counted` verdicts counted, none by default, for a runner who has
or has not given a verdict.
*/
function countTab(hasVerdicts = true, counted = 0): CallTabView {
  return {
    state: "count",
    ...drawnFrom(belowThresholdCall(counted)),
    coverage: RUNGS,
    hasVerdicts,
  };
}

function callTabView(
  overrides: Partial<Extract<CallTabView, { state: "call" }>> = {},
): CallTabView {
  const { view, facts } = drawnFrom(probableCall());
  return {
    state: "call",
    view,
    facts,
    coverage: RUNGS,
    day: "tomorrow",
    at: "06:15",
    usual: "06:15",
    isUtc: false,
    effort: "steady",
    unit: "f",
    reading: undefined,
    runners: RUNNERS,
    ...overrides,
  };
}

async function renderInRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/call"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

function part(name: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    `[data-part="${CSS.escape(name)}"]`,
  );
  if (found === null) throw new Error(`no ${name}`);
  return found;
}

/**
Whether `earlier` comes before `later` in the document.
*/
function isBefore(earlier: Element, later: Element): boolean {
  return Boolean(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

function header(overrides: Partial<CallHeaderProps> = {}) {
  const onAsk = vi.fn<CallHeaderProps["onAsk"]>();
  render(
    <CallHeader
      day="tomorrow"
      at="06:15"
      usual="06:15"
      isUtc={false}
      effort="easy"
      unit="f"
      onAsk={onAsk}
      {...overrides}
    />,
  );
  return onAsk;
}

function openSheet(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: /^Tomorrow|^Today/ }));
  return screen.getByRole("dialog", { name: "When" });
}

/**
Each radio in a group by its label's drawn text, and whether it is checked.
*/
function choices(group: HTMLElement): [string, boolean][] {
  return within(group)
    .getAllByRole("radio")
    .map((radio) => {
      if (!(radio instanceof HTMLInputElement)) {
        throw new TypeError("a radio is not an input");
      }
      return [drawnText(radio.labels?.[0]), radio.checked];
    });
}

/**
The sheet's "Other time" list, narrowed to a select by a real check.
*/
function otherTime(sheet: HTMLElement): HTMLSelectElement {
  const other = within(sheet).getByRole("combobox", { name: "Other time" });
  if (!(other instanceof HTMLSelectElement)) {
    throw new TypeError("Other time is not a select");
  }
  return other;
}

describe("the tab's title", () => {
  it("is plain text over the count, and the count is the one h1", async () => {
    const { container } = await renderInRouter(
      <CallTab tab={countTab()} onAsk={vi.fn()} />,
    );

    expect(part("title").tagName).toBe("P");
    expect(part("title")).toHaveTextContent("The Call");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(await violations(container)).toStrictEqual([]);
  });

  it("is plain text over the Call, and the verb is the one h1", async () => {
    const { container } = await renderInRouter(
      <CallTab tab={callTabView()} onAsk={vi.fn()} />,
    );

    expect(screen.queryByRole("heading", { name: "The Call" })).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(await violations(container)).toStrictEqual([]);
  });
});

describe("below the threshold", () => {
  it("is C0b's card, then YOUR COVERAGE, then Log a run", async () => {
    await renderInRouter(<CallTab tab={countTab()} onAsk={vi.fn()} />);

    const coverage = part("coverage");
    const logRun = screen.getByRole("link", { name: "Log a run" });

    expect(logRun).toHaveAttribute("href", "/runs/new");
    // A 44 target, the primary action, with no underline as a link.
    expect(logRun).toHaveClass("target", "cursor-pointer", "no-underline");
    expect(
      coverage.compareDocumentPosition(logRun) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      part("count").compareDocumentPosition(coverage) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText(/next release/i)).toBeNull();
    expect(document.querySelector('[data-part="call-header"]')).toBeNull();
  });

  it("says why none counts to a runner with verdicts, and not to one without", async () => {
    const { unmount } = await renderInRouter(
      <CallTab tab={countTab(true)} onAsk={vi.fn()} />,
    );
    expect(
      screen.getByText(
        "Verdicts count on runs with conditions. Yours so far have none.",
      ),
    ).toBeInTheDocument();
    unmount();

    await renderInRouter(<CallTab tab={countTab(false)} onAsk={vi.fn()} />);
    expect(screen.queryByText(/Yours so far have none/)).toBeNull();
  });

  it("ends on the count once any verdict counts (Design 427)", async () => {
    await renderInRouter(<CallTab tab={countTab(true, 8)} onAsk={vi.fn()} />);

    expect(part("count")).toHaveTextContent(/8 of 15 verdicts counted/iu);
    expect(screen.queryByText(/Yours so far have none/)).toBeNull();
    expect(screen.queryByText(/don't count/iu)).toBeNull();
  });

  it("credits the weather at TYPE.small directly under the last rung, before Log a run (Design 429)", async () => {
    await renderInRouter(<CallTab tab={countTab()} onAsk={vi.fn()} />);
    const credit = within(part("coverage")).getByRole("link", {
      name: "Weather data provided by Visual Crossing",
    });
    const rungs = within(part("coverage")).getAllByRole("listitem");

    expect(credit).toHaveClass("text-small", "text-muted");
    expect(credit).not.toHaveClass("font-mono");
    expect(isBefore(rungs.at(-1) ?? credit, credit)).toBe(true);
    expect(
      isBefore(credit, screen.getByRole("link", { name: "Log a run" })),
    ).toBe(true);
  });
});

describe("over the threshold", () => {
  it("is C0's header, the Call for its hour with the runners, then YOUR COVERAGE", async () => {
    await renderInRouter(<CallTab tab={callTabView()} onAsk={vi.fn()} />);

    const header = part("call-header");
    const heading = part("heading");
    const runners = part("call-conditions");
    const coverage = part("coverage");

    expect(isBefore(header, heading)).toBe(true);
    expect(isBefore(heading, runners)).toBe(true);
    expect(isBefore(runners, coverage)).toBe(true);
    expect(drawnText(part("heading"))).toContain("Tomorrow · 6:15 AM · Steady");
    expect(saidText(part("heading"))).toContain("Tomorrow, 6:15 AM, steady");
    expect(screen.queryByRole("link", { name: "Log a run" })).toBeNull();
  });

  it("draws no runners block under five runners", async () => {
    await renderInRouter(
      <CallTab tab={callTabView({ runners: undefined })} onAsk={vi.fn()} />,
    );

    expect(document.querySelector('[data-part="call-conditions"]')).toBeNull();
  });

  it("draws the effort the loader answers with, over a pick still waiting", () => {
    const asked = callTabView({ effort: "steady" });
    const { rerender } = render(<CallTab tab={asked} onAsk={vi.fn()} />);

    fireEvent.click(screen.getByRole("radio", { name: "Race" }));
    rerender(
      <CallTab tab={callTabView({ effort: "workout" })} onAsk={vi.fn()} />,
    );

    expect(screen.getByRole("radio", { name: "Workout" })).toBeChecked();
  });

  it("keeps the focus on the effort pressed when its answer lands (#2283)", () => {
    const { rerender } = render(
      <CallTab tab={callTabView({ effort: "steady" })} onAsk={vi.fn()} />,
    );
    const race = screen.getByRole("radio", { name: "Race" });
    race.focus();
    fireEvent.click(race);

    rerender(<CallTab tab={callTabView({ effort: "race" })} onAsk={vi.fn()} />);

    expect(screen.getByRole("radio", { name: "Race" })).toBe(race);
    expect(race).toHaveFocus();
    expect(race).toBeChecked();
  });

  it("keeps a pick the loader has not answered through another render", () => {
    const asked = callTabView({ effort: "steady" });
    const { rerender } = render(<CallTab tab={asked} onAsk={vi.fn()} />);

    fireEvent.click(screen.getByRole("radio", { name: "Race" }));
    rerender(<CallTab tab={{ ...asked }} onAsk={vi.fn()} />);

    expect(screen.getByRole("radio", { name: "Race" })).toBeChecked();
  });

  it("keeps a sheet opened before an answer lands open when it does", () => {
    const { rerender } = render(
      <CallTab tab={callTabView({ at: "06:15" })} onAsk={vi.fn()} />,
    );
    openSheet();

    rerender(<CallTab tab={callTabView({ at: "20:45" })} onAsk={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "When" })).toBeVisible();
  });

  it("hands a pick on the header to the route", async () => {
    const onAsk = vi.fn();
    await renderInRouter(<CallTab tab={callTabView()} onAsk={onAsk} />);

    fireEvent.click(screen.getByRole("radio", { name: "Race" }));

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({ effort: "race" });
  });
});

describe("C0's header", () => {
  it("draws the day pill, and says it with a comma", () => {
    header({ day: "today", at: "18:30", isUtc: true });

    const pill = screen.getByRole("button", { name: "Today, 6:30 PM UTC" });

    expect(pill).toHaveAttribute("aria-haspopup", "dialog");
    expect(drawnText(pill)).toBe("Today · 6:30 PM UTC▾");
  });

  it("checks the effort asked, in a radio group named Effort", () => {
    header({ effort: "workout" });

    expect(
      choices(screen.getByRole("group", { name: "Effort" })),
    ).toStrictEqual([
      ["Easy", false],
      ["Steady", false],
      ["Workout", true],
      ["Race", false],
    ]);
    // One group, by one name, and nothing read-only: a pick asks at once.
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("name", "call-effort");
      expect(radio).not.toHaveAttribute("readonly");
    }
  });

  it("asks for an effort when one is picked, and shows the pick at once", () => {
    const onAsk = header();

    fireEvent.click(screen.getByRole("radio", { name: "Steady" }));

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({ effort: "steady" });
    expect(screen.getByRole("radio", { name: "Steady" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Easy" })).not.toBeChecked();
  });

  it("says how much lighter a workout dresses, in the runner's unit", () => {
    header({ unit: "c" });

    const line = part("call-header").querySelector("p");

    expect(drawnText(line)).toBe(
      "Dress lighter for harder runs: a workout feels about 5° warmer.",
    );
    expect(saidText(line)).toBe(
      "Dress lighter for harder runs: a workout feels about 5 degrees warmer.",
    );
  });

  it("opens no sheet until the pill is pressed", () => {
    header();

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

function showHour(sheet: HTMLElement): void {
  fireEvent.click(
    within(sheet).getByRole("button", { name: "Show this hour" }),
  );
}

function times(sheet: HTMLElement): [string, boolean][] {
  return choices(within(sheet).getByRole("group", { name: "Time" }));
}

describe("the hour sheet", () => {
  it("is titled When, its days a segment with the one showing checked", () => {
    header({ day: "tomorrow" });
    const sheet = openSheet();
    const days = within(sheet).getByRole("group", { name: "Day" });

    expect(choices(days)).toStrictEqual([
      ["Today", false],
      ["Tomorrow", true],
    ]);
    // One joined track, not chips (Design 428).
    expect(days.querySelector(".rounded-pill.bg-tint")).not.toBeNull();
  });

  it("draws USUAL with its time, NOW, then OTHER TIME, in that order", () => {
    header({ day: "today", at: "06:15", usual: "06:15" });
    const sheet = openSheet();

    expect(times(sheet)).toStrictEqual([
      ["Usual6:15 AM", true],
      ["Now", false],
      ["Other time", false],
    ]);
    expect(
      within(sheet).getByRole("radio", { name: "Now" }),
    ).not.toHaveAttribute("aria-disabled");
  });

  it("keeps NOW on TOMORROW, unavailable and saying Today only, and takes no pick on it", () => {
    header({ day: "tomorrow", at: "06:15", usual: "06:15" });
    const sheet = openSheet();
    const now = within(sheet).getByRole("radio", { name: "Now Today only" });

    expect(now).toHaveAttribute("aria-disabled", "true");
    expect(now).not.toBeDisabled();
    fireEvent.click(now);
    expect(now).not.toBeChecked();
    expect(times(sheet)).toStrictEqual([
      ["Usual6:15 AM", true],
      ["NowToday only", false],
      ["Other time", false],
    ]);
  });

  it("offers no usual start to a runner without one", () => {
    header({ day: "today", at: "09:00", usual: undefined });
    const sheet = openSheet();

    expect(times(sheet)).toStrictEqual([
      ["Now", false],
      ["Other time", true],
    ]);
  });

  it("asks for nothing until Show this hour, then asks for the picks and closes", () => {
    const onAsk = header({ day: "tomorrow", at: "06:15", usual: "06:15" });
    const sheet = openSheet();

    fireEvent.click(within(sheet).getByRole("radio", { name: "Today" }));
    fireEvent.click(within(sheet).getByRole("radio", { name: "Now" }));
    expect(onAsk).not.toHaveBeenCalled();
    expect(within(sheet).getByRole("radio", { name: "Now" })).toBeChecked();

    const show = within(sheet).getByRole("button", { name: "Show this hour" });
    // A 44 target across the sheet.
    expect(show).toHaveClass("target", "w-full", "cursor-pointer");
    fireEvent.click(show);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({ day: "today", at: "now" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for the usual start when USUAL is checked", () => {
    const onAsk = header({ day: "tomorrow", at: "07:30", usual: "06:15" });
    const sheet = openSheet();

    fireEvent.click(within(sheet).getByRole("radio", { name: /^Usual/ }));
    showHour(sheet);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "06:15",
    });
  });

  it("takes the usual start back from now when the day moves to tomorrow", () => {
    const onAsk = header({ day: "today", at: "09:00", usual: "06:15" });
    const sheet = openSheet();

    fireEvent.click(within(sheet).getByRole("radio", { name: "Now" }));
    fireEvent.click(within(sheet).getByRole("radio", { name: "Tomorrow" }));
    expect(within(sheet).getByRole("radio", { name: /^Usual/ })).toBeChecked();
    showHour(sheet);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "06:15",
    });
  });

  it("takes the hour shown back from now on tomorrow for a runner with no usual start", () => {
    const onAsk = header({ day: "today", at: "09:00", usual: undefined });
    const sheet = openSheet();

    fireEvent.click(within(sheet).getByRole("radio", { name: "Now" }));
    fireEvent.click(within(sheet).getByRole("radio", { name: "Tomorrow" }));
    expect(
      within(sheet).getByRole("radio", { name: "Other time" }),
    ).toBeChecked();
    expect(otherTime(sheet).value).toBe("09:00");
    showHour(sheet);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "09:00",
    });
  });

  it("keeps the time when the day moves and the time is not now", () => {
    const onAsk = header({ day: "today", at: "09:00", usual: "06:15" });
    const sheet = openSheet();

    fireEvent.click(within(sheet).getByRole("radio", { name: "Tomorrow" }));
    expect(
      within(sheet).getByRole("radio", { name: "Other time" }),
    ).toBeChecked();
    showHour(sheet);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "09:00",
    });
  });

  it("lists the quarter hours from 4:00 AM to 10:00 PM on the runner's clock, and Pick", () => {
    header({ day: "tomorrow", at: "06:15", usual: "06:15", isUtc: true });
    const sheet = openSheet();
    const other = otherTime(sheet);

    expect(other.options).toHaveLength(74);
    expect(
      [...other.options]
        .slice(0, 3)
        .map((option) => [option.value, option.textContent]),
    ).toStrictEqual([
      ["", "Pick"],
      ["04:00", "4:00 AM UTC"],
      ["04:15", "4:15 AM UTC"],
    ]);
    expect(other.options[73]?.value).toBe("22:00");
    // Beside OTHER TIME's words, not inside them.
    const label = within(sheet)
      .getByRole("radio", { name: "Other time" })
      .closest("label");
    expect(label?.contains(other)).toBe(false);
  });

  it("checks OTHER TIME when a time is chosen, and asks for it", () => {
    const onAsk = header({ day: "tomorrow", at: "06:15", usual: "06:15" });
    const sheet = openSheet();
    const other = otherTime(sheet);

    expect(other.value).toBe("");
    fireEvent.change(other, { target: { value: "17:45" } });

    expect(other.value).toBe("17:45");
    expect(
      within(sheet).getByRole("radio", { name: "Other time" }),
    ).toBeChecked();
    showHour(sheet);
    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "17:45",
    });
  });

  it("shows Pick while another row is checked, and the time again when OTHER TIME is", () => {
    header({ day: "tomorrow", at: "07:30", usual: "06:15" });
    const sheet = openSheet();
    const other = otherTime(sheet);

    expect(other.value).toBe("07:30");
    fireEvent.click(within(sheet).getByRole("radio", { name: /^Usual/ }));
    expect(other.value).toBe("");

    fireEvent.click(within(sheet).getByRole("radio", { name: "Other time" }));
    expect(other.value).toBe("07:30");
  });

  it("keeps a time chosen while another row is checked, and asks for it again", () => {
    const onAsk = header({ day: "tomorrow", at: "06:15", usual: "06:15" });
    const sheet = openSheet();
    const other = otherTime(sheet);

    fireEvent.change(other, { target: { value: "17:45" } });
    fireEvent.click(within(sheet).getByRole("radio", { name: /^Usual/ }));
    expect(other.value).toBe("");
    fireEvent.click(within(sheet).getByRole("radio", { name: "Other time" }));

    expect(other.value).toBe("17:45");
    showHour(sheet);
    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "17:45",
    });
  });

  it("sets the hour shown when OTHER TIME is checked with no time, held to the list", () => {
    for (const [at, expected] of [
      ["06:15", "06:15"],
      ["03:45", "04:00"],
      ["04:00", "04:00"],
      ["22:00", "22:00"],
      ["23:00", "22:00"],
    ] as const) {
      const onAsk = header({ day: "tomorrow", at, usual: at });
      const sheet = openSheet();

      fireEvent.click(within(sheet).getByRole("radio", { name: "Other time" }));
      expect(otherTime(sheet).value).toBe(expected);
      showHour(sheet);
      expect(onAsk).toHaveBeenCalledExactlyOnceWith({
        day: "tomorrow",
        at: expected,
      });
      cleanup();
    }
  });

  it("asks for the hour shown when it is off the list and no other is chosen", () => {
    const onAsk = header({ day: "tomorrow", at: "02:30", usual: "06:15" });
    const sheet = openSheet();

    expect(
      within(sheet).getByRole("radio", { name: "Other time" }),
    ).toBeChecked();
    expect(otherTime(sheet).value).toBe("");
    showHour(sheet);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "02:30",
    });
  });

  it("ignores a value off the list", () => {
    const onAsk = header({ day: "tomorrow", at: "07:30", usual: "06:15" });
    const sheet = openSheet();
    const other = otherTime(sheet);

    fireEvent.change(other, { target: { value: "" } });
    showHour(sheet);

    expect(onAsk).toHaveBeenCalledExactlyOnceWith({
      day: "tomorrow",
      at: "07:30",
    });
  });

  it("closes without asking", () => {
    const onAsk = header();
    const sheet = openSheet();

    fireEvent.click(within(sheet).getByRole("button", { name: /close/i }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onAsk).not.toHaveBeenCalled();
  });
});

describe("YOUR COVERAGE", () => {
  it("is a captioned list of every band, its verdicts bracketed or none yet, with the credit", () => {
    const { container } = render(<CoverageRungs rungs={RUNGS} />);

    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Your verdicts by temperature",
      }),
    ).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("listitem")
        .map((rung) => [drawnText(rung), saidText(rung)]),
    ).toStrictEqual([
      ["23–32°None yet", "23 to 32 degreesNone yet"],
      ["32–41°[1 verdict]", "32 to 41 degrees1 verdict"],
      ["41–50°[6 verdicts]", "41 to 50 degrees6 verdicts"],
    ]);
    expect(container.querySelector("a[href*='visualcrossing']")).not.toBeNull();
  });

  it("is nothing with no band", () => {
    const { container } = render(<CoverageRungs rungs={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("RUNNERS IN THESE CONDITIONS", () => {
  it("is the teal band with its title, its line and the credit under it", async () => {
    const { container } = render(<CallConditions runners={RUNNERS} />);

    const band = screen.getByRole("region", {
      name: "Runners in these conditions",
    });

    expect(band).toHaveClass("bg-teal", "text-accent-ink");
    expect(drawnText(band)).toContain("4 of 7 dialed · Last 3 days");
    expect(saidText(band)).toContain("4 of 7 dialed, last 3 days");
    expect(
      band.compareDocumentPosition(
        container.querySelector("a[href*='visualcrossing']") ?? band,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(await violations(container)).toStrictEqual([]);
  });

  it("is nothing under five runners", () => {
    const { container } = render(<CallConditions runners={undefined} />);

    expect(container).toBeEmptyDOMElement();
  });
});
