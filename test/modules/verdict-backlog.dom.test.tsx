import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { defaultUnits } from "../../src/lib/contracts";
import type { BacklogRow, Conditions } from "../../src/lib/contracts";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { VerdictBacklog } from "../../src/modules/runs/components/VerdictBacklog";
import type { VerdictBacklogProps } from "../../src/modules/runs/components/VerdictBacklog";
import { bracketed } from "../ui/bracketed";
import { drawnText, saidText } from "./spoken-text";

/**
 * Any law 8b key (design 321). `expect.any` is typed `any`; `unknown`
 * keeps it out of no-unsafe-assignment.
 */
const A_KEY: unknown = expect.any(String);

/**
 * DS2's table, driven the way a runner drives it — on the keyboard.
 *
 * *"↑/↓ moves rows, 1–5 sets the verdict, Enter saves, Tab into the outfit
 * cell opens A2 in a panel."* Playwright walks the journey; what is here
 * is the state space, which is what the surface is made of: a row with a
 * suggestion and one without, a save that works and one that fails, and
 * the two ways Enter can be pressed too early.
 */
const conditions: Conditions = {
  tempC: 5,
  feelsLikeC: 3,
  precipMm: 0,
  condition: "Clear",
  windKph: 9,
  source: "visualcrossing",
  span: { minTempC: 4, maxTempC: 6, minFeelsLikeC: 2, maxFeelsLikeC: 4 },
};

/**
 * 2026-09-02 and 2026-09-04, as epoch seconds — a Wednesday and a Friday,
 * so the two rows never label themselves the same.
 */
const MONDAY = Math.floor(Date.UTC(2026, 8, 2, 12) / 1000);
const WEDNESDAY = Math.floor(Date.UTC(2026, 8, 4, 12) / 1000);

function row(overrides: Partial<BacklogRow> = {}): BacklogRow {
  return {
    runId: "01RUN1",
    startedAt: MONDAY,
    durationS: 2400,
    distanceM: 8000,
    conditions,
    kit: undefined,
    suggestion: {
      entryId: "01ENT1",
      itemIds: ["01ITEM1", "01ITEM2"],
      itemNames: ["Janji half-zip", "Bandit split"],
      wornAt: MONDAY - 86_400 * 7,
    },
    ...overrides,
  };
}

const bare = row({
  runId: "01RUN2",
  startedAt: WEDNESDAY,
  suggestion: undefined,
});

async function renderTable(
  rows: readonly BacklogRow[],
  saveRow = vi.fn().mockResolvedValue({ entryId: "01NEW", revision: 0 }),
  judgeKit = vi.fn().mockResolvedValue({ entryId: "01JUDGED", revision: 1 }),
  runnerZone?: string,
) {
  const element: ReactElement = (
    <VerdictBacklog
      rows={rows}
      runnerZone={runnerZone}
      units={defaultUnits}
      saveRow={saveRow}
      judgeKit={judgeKit}
    />
  );
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/runs/backlog"] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return saveRow;
}

/**
 * `renderTable`, with the router's `invalidate` watched — the one thing
 * the table asks of the router, when the last row clears.
 */
async function renderTableWatching(
  rows: readonly BacklogRow[],
  saveRow: VerdictBacklogProps["saveRow"],
) {
  const element: ReactElement = (
    <VerdictBacklog
      rows={rows}
      runnerZone={undefined}
      units={defaultUnits}
      saveRow={saveRow}
      judgeKit={vi.fn()}
    />
  );
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/runs/backlog"] }),
  });
  await router.load();
  const invalidate = vi.spyOn(router, "invalidate");
  render(<RouterProvider router={router} />);
  return invalidate;
}

const rowsOf = () => screen.getAllByRole("row").slice(1);
const first = () => rowsOf()[0] ?? document.body;
const refusal = () => document.querySelector("[data-part='row-refusal']");

/**
A ULID, as `newUlid` mints one.
*/
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/u;

/**
The Use button in one row.
*/
const useIn = (index: number): HTMLElement =>
  within(rowsOf()[index] ?? document.body).getByRole("button", {
    name: "Use",
  });

/**
 * The law 8b key each `saveRow` call sent, in order (design 321).
 */
function keysSent(saveRow: ReturnType<typeof vi.fn>): unknown[] {
  return saveRow.mock.calls.map(
    (call: unknown[]) =>
      (call[0] as { data: { idempotencyKey: unknown } }).data.idempotencyKey,
  );
}
/**
 * The first row's conditions as the desk's column draws them. A card draws
 * the same component inside the run's line instead (R59·320), so a query
 * for the words alone finds both copies.
 */
function deskConditionsCell(): HTMLElement {
  const cell = rowsOf()[0]?.querySelectorAll("td")[2];
  if (cell === undefined) throw new Error("no conditions cell");
  return cell;
}
/**
 * The selected row, where a key comes from: it is the one in the tab
 * order, and its key handler answers (plan 161 step 7 moved the handler
 * off the body).
 */
const here = (): HTMLElement => {
  const selected = rowsOf().find(
    (element) => element.getAttribute("aria-current") === "true",
  );
  if (selected === undefined) throw new Error("no row is selected");
  return selected;
};
const slot = (name: RegExp) => screen.getByRole("button", { name });

/**
 * The word a segment draws: its first span's, without the unseen widest
 * word every desk segment holds for its width.
 */
const drawnWord = (button: HTMLElement): string | null | undefined =>
  button.querySelector(":scope > span > span:not([aria-hidden])")?.textContent;

/**
 * A promise this test resolves when it chooses, so the in-flight state is
 * reachable at all — a pending state visible only for a tick is one a test
 * races. `Promise.withResolvers` is the platform's own spelling and the
 * one eslint insists on.
 */
function deferred(): {
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
} {
  return Promise.withResolvers<unknown>();
}

describe("VerdictBacklog: a row refused for want of a kit", () => {
  it("draws its sentence under an id of its own run, so two rows never share one", async () => {
    await renderTable([row({ suggestion: undefined }), bare]);

    // Enter on the second row, which has no kit and no suggestion.
    fireEvent.keyDown(rowsOf()[0] ?? document.body, { key: "ArrowDown" });
    fireEvent.keyDown(here(), { key: "Enter" });

    const sentence = await screen.findAllByText(
      "Pick a kit for this run first.",
    );
    expect(sentence.length).toBeGreaterThan(0);
    const message = document.querySelector("#backlog-01RUN2-message");
    expect(message).toHaveTextContent("Pick a kit for this run first.");
    expect(message?.closest("[data-part='row-refusal']")).toBe(refusal());
  });
});

describe("VerdictBacklog: what a row offers", () => {
  it("lays A3's three inputs flat, and is a real table while it does it", async () => {
    await renderTable([row()]);

    // A table, so a reader gets row and column semantics for free — which
    // is most of what makes a backlog readable at all.
    expect(
      screen.getAllByRole("columnheader").map((cell) => cell.textContent),
      // Round 16: the header asks A3's question. It used to read
      // "Verdict · 1–5", and a reviewer could not tell what the digits were.
      // Round 55 · 236: the date has a column of its own.
    ).toStrictEqual(["Date", "Run", "Conditions", "Kit", "Did it work?"]);
    expect(rowsOf()).toHaveLength(1);
    // One line per cell at the desk: dates and numbers never break.
    const cells = within(rowsOf()[0] ?? document.body).getAllByRole("cell");
    expect(cells).toHaveLength(5);
    // The conditions' own column is the desk's; a card draws them in the
    // run's line (R59·320).
    expect(cells[2]).toHaveClass("hidden");
    for (const cell of cells) {
      expect(cell).toHaveClass(
        "desk:table-cell",
        "desk:px-2",
        "desk:py-1",
        "desk:align-middle",
      );
    }
    const [day, run, conditions, outfit, verdict] = cells;
    for (const cell of [day, run, outfit, verdict]) {
      expect(cell).toHaveClass("block");
    }
    // Dates and numbers hold one line; the outfit and the verdict words
    // wrap, as 236a draws them (#1135 RUNS-01).
    for (const cell of [day, run, conditions]) {
      expect(cell).toHaveClass("desk:whitespace-nowrap");
    }
    for (const cell of [outfit, verdict]) {
      expect(cell).not.toHaveClass("desk:whitespace-nowrap");
    }
    // The outfit takes what is left, and wraps in it rather than cutting
    // the suggestion before its date; the date itself never breaks.
    expect(outfit).toHaveClass("desk:w-full", "desk:max-w-0");
    const offer = screen.getByText(/^Same as$/u);
    expect(offer).not.toHaveClass("truncate");
    expect(offer).toHaveClass("text-small", "text-quiet");
    expect(offer.lastElementChild).toHaveClass("whitespace-nowrap");
    expect(offer.lastElementChild?.textContent).toMatch(
      /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\?$/u,
    );
  });

  it("offers the kit the runner wore in the nearest conditions", async () => {
    await renderTable([row()]);

    // "Same as Monday? Use · Pick" — the suggestion names the day it came
    // from rather than saying "a previous run".
    expect(screen.getByText(/^Same as$/u).textContent).toMatch(
      /^Same as [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\?$/u,
    );
    expect(screen.getByRole("button", { name: "Use" })).toBeInTheDocument();
    // Both are described by the row's visible day cell, as its verdict
    // buttons are (D-187): a list of fifty "Use"s says nothing about which
    // run each is for, and the name stays the visible word.
    const day = screen.getByRole("cell", {
      name: /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2}$/u,
    }).firstElementChild;
    expect(day?.id).not.toBe("");
    const use = screen.getByRole("button", { name: "Use" });
    expect(use).toHaveTextContent(/^Use$/u);
    // Round 71 · 417: Use is described by the run's day, then its "Same as
    // …?" line, the kit it takes, with no new words. Day first: after the
    // question, a bare day read as a second date with nothing between.
    const same = screen.getByText(/^Same as$/u);
    expect(use).toHaveAttribute(
      "aria-describedby",
      `${String(day?.id)} ${same.id}`,
    );
    expect(use).toHaveAccessibleDescription(
      `${String(day?.textContent)} ${same.textContent}`,
    );
    // …and Pick is heard "Pick a kit", still drawn "Pick".
    const pick = screen.getByRole("link", { name: "Pick a kit" });
    expect(drawnText(pick)).toBe("Pick");
    expect(pick).toHaveAttribute("aria-describedby", day?.id);
    expect(slot(/^Way cold$/u)).toHaveAttribute("aria-describedby", day?.id);
    // Pick is A2 at its own route, which at width is the centred panel.
    // No picker is rebuilt here, which is the whole of "not a new form".
    expect(screen.getByRole("link", { name: "Pick a kit" })).toHaveAttribute(
      "href",
      "/feed/attach/01RUN1",
    );
  });

  it("offers only Pick when there is nothing near enough to suggest", async () => {
    await renderTable([bare]);

    expect(screen.queryByRole("button", { name: "Use" })).toBeNull();
    expect(screen.queryByText(/^Same as/)).toBeNull();
    // Round 20: "No usual kit here · Pick" — the cell names the gap.
    const gap = screen.getByText("No usual kit here");
    expect(gap).toBeVisible();
    expect(drawnText(gap)).toBe("No usual kit here ·");
    // The dot is drawn, not said: Pick is its own stop (#1639 A10).
    expect(saidText(gap)).toBe("No usual kit here ");
    expect(gap.querySelector("[aria-hidden='true']")).toHaveTextContent("·");
    expect(screen.getByRole("link", { name: "Pick a kit" })).toHaveAttribute(
      "href",
      "/feed/attach/01RUN2",
    );
  });

  it("says so rather than blanking the cell when conditions never resolved", async () => {
    // An indoor run, or one the hourly cron has not caught up with. The
    // row is still judgeable — it just has nothing to be near.
    await renderTable([row({ conditions: undefined, suggestion: undefined })]);

    expect(
      within(deskConditionsCell()).getByText("No conditions"),
    ).toBeInTheDocument();
  });

  it("shows the kit once it is taken, in place of the offer", async () => {
    await renderTable([row()]);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));

    // Round 55 · 236: one line of names, truncated at the desk.
    const kit = screen.getByText("Janji half-zip, Bandit split");
    expect(kit).toHaveClass(
      "block",
      "text-small",
      "text-quiet",
      "desk:truncate",
    );
    expect(screen.queryByRole("button", { name: "Use" })).toBeNull();
  });
});

describe("VerdictBacklog: a run that already has a kit", () => {
  const kitted = row({
    runId: "01RUN3",
    kit: {
      entryId: "01ENT3",
      itemIds: ["01ITEM9"],
      itemNames: ["Houdini"],
      revision: 4,
    },
    suggestion: undefined,
  });

  it("shows the kit it has, and offers no other", async () => {
    // A kit with no verdict is in the backlog, and `attachKit` never
    // replaces a kit — so a Use or a Pick here would choose a kit that is
    // then silently dropped.
    await renderTable([kitted]);

    expect(screen.getByText("Houdini")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Use" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Pick a kit" })).toBeNull();
    expect(screen.queryByText("No usual kit here")).toBeNull();
  });

  it("judges the kit it showed, held to the revision the table loaded", async () => {
    // Design 321 (#1404): a row over a kit is judgeKit's, never a second
    // create, so a late duplicate of it cannot revert a verdict changed
    // since.
    const judgeKit = vi
      .fn()
      .mockResolvedValue({ entryId: "01ENT3", revision: 5 });
    const saveRow = vi.fn();
    await renderTable([kitted], saveRow, judgeKit);

    fireEvent.keyDown(here(), { key: "4" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(judgeKit).toHaveBeenCalledExactlyOnceWith({
        data: { entryId: "01ENT3", verdict: 1, seenRevision: 4 },
      });
    });
    expect(saveRow).not.toHaveBeenCalled();
  });

  it("says an entry saved with nothing on it has no kit, and still saves", async () => {
    const judgeKit = vi
      .fn()
      .mockResolvedValue({ entryId: "01ENT4", revision: 1 });
    const saveRow = vi.fn();
    await renderTable(
      [
        row({
          runId: "01RUN4",
          kit: { entryId: "01ENT4", itemIds: [], itemNames: [], revision: 0 },
          suggestion: undefined,
        }),
      ],
      saveRow,
      judgeKit,
    );

    expect(screen.getByText("No kit on this run")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Pick a kit" })).toBeNull();
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(judgeKit).toHaveBeenCalledWith({
        data: { entryId: "01ENT4", verdict: 0, seenRevision: 0 },
      });
    });
    expect(saveRow).not.toHaveBeenCalled();
  });
});

/**
 * Presses a verdict's `key` and Enter on the first row, from wherever the
 * selection is: a saved row moves it on, so the next press goes back.
 */
async function pressFirst(key: string): Promise<void> {
  fireEvent.focus(rowsOf()[0] ?? document.body);
  await waitFor(() => {
    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");
  });
  fireEvent.keyDown(here(), { key });
  fireEvent.keyDown(here(), { key: "Enter" });
}

describe("VerdictBacklog: a row pressed again (design 321)", () => {
  const kitted = row({
    runId: "01RUN3",
    kit: {
      entryId: "01ENT3",
      itemIds: ["01ITEM9"],
      itemNames: ["Houdini"],
      revision: 4,
    },
    suggestion: undefined,
  });

  it("judges the kit a row's create made, at the revision it answered, and never creates again", async () => {
    const saveRow = vi
      .fn()
      .mockResolvedValue({ entryId: "01MADE", revision: 3 });
    const judgeKit = vi
      .fn()
      .mockResolvedValue({ entryId: "01MADE", revision: 4 });
    await renderTable([row(), bare], saveRow, judgeKit);

    fireEvent.click(useIn(0));
    await pressFirst("3");
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    await pressFirst("5");

    await waitFor(() => {
      expect(judgeKit).toHaveBeenCalledExactlyOnceWith({
        data: { entryId: "01MADE", verdict: 2, seenRevision: 3 },
      });
    });
    expect(saveRow).toHaveBeenCalledTimes(1);
  });

  it("sends the revision judgeKit answered with a judged row's next press", async () => {
    const judgeKit = vi
      .fn()
      .mockResolvedValueOnce({ entryId: "01ENT3", revision: 5 })
      .mockResolvedValueOnce({ entryId: "01ENT3", revision: 6 });
    await renderTable([kitted, bare], vi.fn(), judgeKit);

    await pressFirst("4");
    await waitFor(() => {
      expect(judgeKit).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    await pressFirst("2");

    await waitFor(() => {
      expect(judgeKit).toHaveBeenCalledTimes(2);
    });
    expect(judgeKit.mock.calls.map((call: unknown[]) => call[0])).toStrictEqual(
      [
        { data: { entryId: "01ENT3", verdict: 1, seenRevision: 4 } },
        { data: { entryId: "01ENT3", verdict: -1, seenRevision: 5 } },
      ],
    );
  });

  it("forgets what a refused press held, so the next holds the row's own kit", async () => {
    const judgeKit = vi
      .fn()
      .mockResolvedValueOnce({ entryId: "01ENT3", revision: 5 })
      .mockRejectedValueOnce(changedSinceLoaded())
      .mockResolvedValueOnce({ entryId: "01ENT3", revision: 5 });
    await renderTable([kitted, bare], vi.fn(), judgeKit);

    await pressFirst("4");
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    await pressFirst("2");
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
    });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(judgeKit).toHaveBeenCalledTimes(3);
    });
    expect(judgeKit.mock.calls.map((call: unknown[]) => call[0])).toStrictEqual(
      [
        { data: { entryId: "01ENT3", verdict: 1, seenRevision: 4 } },
        { data: { entryId: "01ENT3", verdict: -1, seenRevision: 5 } },
        { data: { entryId: "01ENT3", verdict: -1, seenRevision: 4 } },
      ],
    );
  });

  it("creates again with the row's key, not a judgement, after a created row's next press is refused", async () => {
    const saveRow = vi
      .fn()
      .mockResolvedValue({ entryId: "01MADE", revision: 0 });
    const judgeKit = vi.fn().mockRejectedValue(changedSinceLoaded());
    await renderTable([row(), bare], saveRow, judgeKit);

    fireEvent.click(useIn(0));
    await pressFirst("3");
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    await pressFirst("5");
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
    });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(saveRow).toHaveBeenCalledTimes(2);
    });
    expect(judgeKit).toHaveBeenCalledTimes(1);
    const [first, again] = keysSent(saveRow);
    expect(again).toBe(first);
  });
});

/**
 * The table, with a button that reads it again as the rows given: as the
 * route does after a refused row.
 */
function ReadAgain({
  first,
  reread,
  saveRow = vi.fn(),
}: Readonly<{
  first: readonly BacklogRow[];
  reread: readonly BacklogRow[];
  saveRow?: VerdictBacklogProps["saveRow"];
}>): ReactElement {
  const [rows, setRows] = useState(first);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRows(reread);
        }}
      >
        Read again
      </button>
      <VerdictBacklog
        rows={rows}
        units={defaultUnits}
        runnerZone={undefined}
        saveRow={saveRow}
        judgeKit={vi.fn()}
      />
    </>
  );
}

async function renderReadAgain(element: ReactElement): Promise<void> {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/runs/backlog"] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
}

describe("VerdictBacklog: a table read again shorter (design 321)", () => {
  const third = row({
    runId: "01RUN6",
    startedAt: WEDNESDAY + 86_400,
    suggestion: undefined,
  });

  it("keeps the selection on the last row there is, and moves on from there", async () => {
    await renderReadAgain(
      <ReadAgain first={[row(), bare, third]} reread={[row(), bare]} />,
    );
    fireEvent.keyDown(here(), { key: "ArrowDown" });
    fireEvent.keyDown(here(), { key: "ArrowDown" });
    expect(rowsOf()[2]).toHaveAttribute("aria-current", "true");

    fireEvent.click(screen.getByRole("button", { name: "Read again" }));

    // Not All logged: a row is still waiting, and it is on the last.
    expect(screen.queryByText(bracketed("All logged"))).toBeNull();
    expect(rowsOf()).toHaveLength(2);
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(here(), { key: "ArrowUp" });
    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");
  });

  it("stays on the runner's own row when the rows above it leave", async () => {
    await renderReadAgain(
      <ReadAgain first={[row(), bare, third]} reread={[bare, third]} />,
    );
    fireEvent.keyDown(here(), { key: "ArrowDown" });

    fireEvent.click(screen.getByRole("button", { name: "Read again" }));

    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");
  });

  it("goes back to the first row to do when the saved row it is on leaves", async () => {
    await renderReadAgain(
      <ReadAgain
        first={[row(), row({ runId: "01RUN5" }), third]}
        reread={[row(), third]}
        saveRow={vi.fn().mockResolvedValue({ entryId: "01NEW", revision: 0 })}
      />,
    );
    fireEvent.click(useIn(1));
    here().focus();
    const user = userEvent.setup();
    await user.keyboard("{ArrowDown}3{Enter}");
    await waitFor(() => {
      expect(rowsOf()[2]).toHaveFocus();
    });
    await user.keyboard("{ArrowUp}");
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");

    fireEvent.click(screen.getByRole("button", { name: "Read again" }));

    // Not the row now where it was: that would skip the first one to do.
    expect(rowsOf()).toHaveLength(2);
    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");
  });

  it("counts only the rows it lists, and starts at the first to do once the saved ones leave", async () => {
    const saveRow = vi
      .fn()
      .mockResolvedValue({ entryId: "01NEW", revision: 0 });
    const more = ["01MORE1", "01MORE2", "01MORE3"].map((runId) =>
      row({ runId, suggestion: undefined }),
    );
    await renderReadAgain(
      <ReadAgain
        first={[row(), row({ runId: "01RUN5" })]}
        reread={[row(), ...more]}
        saveRow={saveRow}
      />,
    );
    fireEvent.click(useIn(0));
    fireEvent.click(useIn(1));
    here().focus();
    const user = userEvent.setup();
    await user.keyboard("3{Enter}");
    await waitFor(() => {
      expect(rowsOf()[1]).toHaveFocus();
    });
    await user.keyboard("3{Enter}");
    expect(await screen.findByText(bracketed("All logged"))).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Read again" }));

    expect(screen.getByText("1 of 4 saved")).toBeInTheDocument();
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
  });
});

/**
Two rows with kits, each saved by the keys before either has answered.
*/
async function twoInFlight() {
  const answers = [deferred(), deferred()];
  const saveRow = vi.fn();
  for (const answer of answers) saveRow.mockReturnValueOnce(answer.promise);
  const invalidate = await renderTableWatching(
    [row(), row({ runId: "01RUN5", startedAt: WEDNESDAY })],
    saveRow,
  );
  fireEvent.click(useIn(0));
  fireEvent.click(useIn(1));
  here().focus();
  const user = userEvent.setup();
  await user.keyboard("3{Enter}{ArrowDown}4{Enter}");
  expect(saveRow).toHaveBeenCalledTimes(2);
  return { answers, invalidate };
}

describe("VerdictBacklog: a second run worked before the first has saved", () => {
  it("keeps the failure of each", async () => {
    const { answers } = await twoInFlight();

    for (const answer of answers) answer.reject(new Error("offline"));

    await waitFor(() => {
      expect(
        document.querySelectorAll("[data-slot='row-failure']"),
      ).toHaveLength(2);
    });
  });

  it("keeps the saved mark of each, and is All logged once both are", async () => {
    const { answers, invalidate } = await twoInFlight();
    const [first, second] = answers;

    second?.resolve({ entryId: "01NEW2", revision: 0 });
    await waitFor(() => {
      expect(screen.getByText("1 of 2 saved")).toBeInTheDocument();
    });
    // The first is still on its way.
    expect(screen.getByText("Saving")).toBeVisible();
    expect(invalidate).not.toHaveBeenCalled();
    first?.resolve({ entryId: "01NEW1", revision: 0 });

    expect(await screen.findByText(bracketed("All logged"))).toBeVisible();
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("does not call a row saved while it shows a verdict that was not sent", async () => {
    const answer = deferred();
    const saveRow = vi.fn().mockReturnValue(answer.promise);
    const judgeKit = vi
      .fn()
      .mockResolvedValue({ entryId: "01NEW", revision: 1 });
    await renderTable([row(), bare], saveRow, judgeKit);
    fireEvent.click(useIn(0));
    here().focus();
    const user = userEvent.setup();
    await user.keyboard("3{Enter}4");

    answer.resolve({ entryId: "01NEW", revision: 0 });
    await waitFor(() => {
      expect(screen.getByText("Saving")).not.toBeVisible();
    });

    expect(rowsOf()[0]).not.toHaveAttribute("data-saved");
    expect(rowsOf()[0]).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("A bit warm");
    expect(screen.getByText("0 of 2 saved")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    expect(judgeKit).toHaveBeenCalledWith({
      data: { entryId: "01NEW", verdict: 1, seenRevision: 0 },
    });
    expect(rowsOf()[1]).toHaveFocus();
  });
});

describe("VerdictBacklog: the keyboard", () => {
  it("shows the verdict's word and no digit anywhere", async () => {
    // Round 16, and the reason it exists: "the row shows A3's five words,
    // never the digits — digits are keyboard shortcuts, not labels (Flow
    // Map: 'no numeric scores in the UI')". A reviewer watching the demo
    // could not tell what `1`–`5` were, and asked whether they were
    // per-item.
    await renderTable([row()]);

    // The five are the row's pressable buttons; Use and Pick name the row
    // too, but press nothing.
    const slots = screen.getAllByRole("button", { pressed: false });
    expect(slots.map((slot) => drawnWord(slot))).toStrictEqual([
      "Way cold",
      "A bit cold",
      "Dialed",
      "A bit warm",
      "Way warm",
    ]);
    // The name is the word and the row is the description; the key is in
    // neither, as it is a shortcut, and reading "key 3" to somebody who
    // cannot see the legend is noise.
    const dialed = screen.getByRole("button", { name: "Dialed" });
    expect(dialed).not.toHaveAttribute("aria-label");
    expect(dialed).toHaveAccessibleDescription(
      /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2}$/u,
    );
    expect(dialed).toHaveAttribute("aria-pressed", "false");

    // And no digit is drawn in the verdict cell. Scoped to the slots
    // rather than the whole table, because the row is full of legitimate
    // digits — the date, the distance, the wind. What round 16 forbids is
    // a digit standing in for a verdict.
    for (const slot of slots) {
      expect(slot.textContent).not.toMatch(/\d/);
    }
  });

  it("sets the verdict on the selected row and says which", async () => {
    await renderTable([row(), bare]);

    fireEvent.keyDown(here(), { key: "2" });

    // Scoped to the selected row: both rows carry the same five slots, and
    // what this case is about is that only the selected one moved.
    const [first, second] = rowsOf();
    expect(
      within(first ?? document.body).getByRole("button", {
        name: "A bit cold",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(second ?? document.body).getByRole("button", {
        name: "A bit cold",
      }),
    ).toHaveAttribute("aria-pressed", "false");
    // Rule 07's live region: a table driven by keys with nothing
    // announcing them is a table only a sighted runner can clear.
    expect(screen.getByRole("status").textContent).toContain("A bit cold");
  });

  it("moves the selection with the arrows, and clamps at the ends", async () => {
    await renderTable([row(), bare]);

    const [first, second] = rowsOf();
    expect(first).toHaveAttribute("aria-current", "true");

    fireEvent.keyDown(here(), { key: "ArrowDown" });
    expect(second).toHaveAttribute("aria-current", "true");
    expect(first).not.toHaveAttribute("aria-current");

    // Off the end: the selection stays put rather than wrapping to the top.
    fireEvent.keyDown(here(), { key: "ArrowDown" });
    expect(second).toHaveAttribute("aria-current", "true");
  });

  it("puts one row in the tab order, not fifty", async () => {
    await renderTable([row(), bare]);

    const [first, second] = rowsOf();
    expect(first).toHaveAttribute("tabindex", "0");
    expect(second).toHaveAttribute("tabindex", "-1");
  });

  it("follows focus, so clicking a row and typing agree about which it is", async () => {
    await renderTable([row(), bare]);

    fireEvent.focus(rowsOf()[1] ?? document.body);
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
  });
});

describe("VerdictBacklog: Enter on a control inside the row (#2241)", () => {
  it.each([
    ["Use", () => useIn(0)],
    ["Pick", () => screen.getByRole("link", { name: /^Pick/u })],
    ["a verdict", () => slot(/^Way warm$/u)],
  ])("is left to %s, and saves nothing", async (_name, control) => {
    const saveRow = await renderTable([row()]);
    fireEvent.keyDown(here(), { key: "3" });

    // `fireEvent` answers false when the event was prevented: the browser
    // then never presses the control.
    expect(fireEvent.keyDown(control(), { key: "Enter" })).toBe(true);

    expect(saveRow).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).not.toHaveTextContent("Pick a kit");
  });

  it("still saves nothing when the row has all it needs", async () => {
    const saveRow = await renderTable([row()]);
    fireEvent.click(useIn(0));
    fireEvent.keyDown(here(), { key: "3" });

    fireEvent.keyDown(slot(/^Way warm$/u), { key: "Enter" });
    expect(saveRow).not.toHaveBeenCalled();
  });

  it("leaves the arrows and the digits to the row wherever focus is in it", async () => {
    await renderTable([row(), bare]);
    fireEvent.keyDown(useIn(0), { key: "ArrowDown" });
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
  });
});

describe("VerdictBacklog: focus goes where the keys go (#2242)", () => {
  it("takes no focus as it loads, before a key has moved it", async () => {
    await renderTable([row(), bare]);
    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");
    expect(document.body).toHaveFocus();
  });

  it("moves focus with the arrows, so Tab goes into the row they reached", async () => {
    await renderTable([bare, row({ runId: "01RUN3", suggestion: undefined })]);
    const user = userEvent.setup();
    here().focus();

    await user.keyboard("{ArrowDown}");
    expect(rowsOf()[1]).toHaveFocus();

    await user.tab();
    expect(
      within(rowsOf()[1] ?? document.body).getByRole("link", {
        name: /^Pick/u,
      }),
    ).toHaveFocus();
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
  });

  it("reaches a row the table had not shown yet", async () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      row({ runId: `01LONG${String(index)}`, suggestion: undefined }),
    );
    await renderTable(rows);
    const user = userEvent.setup();
    here().focus();
    await user.keyboard("{ArrowDown}".repeat(rows.length));
    expect(rowsOf()[11]).toHaveFocus();
  });

  it("leaves focus on a control when there is no further row", async () => {
    await renderTable([row()]);
    useIn(0).focus();
    fireEvent.keyDown(useIn(0), { key: "ArrowDown" });
    expect(useIn(0)).toHaveFocus();
  });

  it("moves focus on once Enter has saved the row", async () => {
    await renderTable([row(), bare]);
    fireEvent.click(useIn(0));
    here().focus();
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });
    await waitFor(() => {
      expect(rowsOf()[1]).toHaveFocus();
    });
  });

  it("does not pull focus back from where the runner went during the save", async () => {
    const answer = deferred();
    await renderTable([row(), bare], vi.fn().mockReturnValue(answer.promise));
    fireEvent.click(useIn(0));
    here().focus();
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });
    const left = within(rowsOf()[0] ?? document.body).getByRole("button", {
      name: "Dialed",
    });
    left.focus();
    answer.resolve({ entryId: "01NEW", revision: 0 });
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    expect(left).toHaveFocus();
    // The keys still answer for the row focus is in.
    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");
  });

  it("leaves the selection on the row the runner moved to during the save, so its keys judge that run", async () => {
    const answer = deferred();
    await renderTable(
      [row(), bare, row({ runId: "01RUN3", suggestion: undefined })],
      vi.fn().mockReturnValue(answer.promise),
    );
    fireEvent.click(useIn(0));
    here().focus();
    const user = userEvent.setup();
    await user.keyboard("3{Enter}{ArrowDown}{ArrowDown}");
    expect(rowsOf()[2]).toHaveFocus();

    answer.resolve({ entryId: "01NEW", revision: 0 });
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });

    expect(rowsOf()[2]).toHaveFocus();
    expect(rowsOf()[2]).toHaveAttribute("aria-current", "true");
    await user.keyboard("3");
    const dialedIn = (index: number) =>
      within(rowsOf()[index] ?? document.body).getByRole("button", {
        name: "Dialed",
      });
    expect(dialedIn(2)).toHaveAttribute("aria-pressed", "true");
    expect(dialedIn(1)).toHaveAttribute("aria-pressed", "false");
  });
});

describe("VerdictBacklog: saving", () => {
  it("sends the kit and the verdict, then moves on", async () => {
    const saveRow = await renderTable([row(), bare]);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    // The keys reach the row that has focus, as in a browser.
    here().focus();
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(saveRow).toHaveBeenCalledWith({
        data: {
          runId: "01RUN1",
          itemIds: ["01ITEM1", "01ITEM2"],
          verdict: 0,
          idempotencyKey: A_KEY,
        },
      });
    });
    // "Save & next" — the point of the surface is getting to the end.
    await waitFor(() => {
      expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
    });
  });

  it("keeps a saved row where it is, and counts it", async () => {
    // "It leaves the list on the next visit, not on save — motion has no
    // 'row flies away'."
    await renderTable([row(), bare]);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    // The keys reach the row that has focus, as in a browser.
    here().focus();
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByText(/1 of 2 saved/)).toBeInTheDocument();
    });
    expect(rowsOf()).toHaveLength(2);
    expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    // The tint is the picked row's (Round 55 · 236), which has moved on.
    expect(rowsOf()[0]).toHaveClass("desk:bg-transparent");
    expect(rowsOf()[1]).toHaveClass("desk:bg-tint");
  });

  it("asks for the outfit first, because A3 does too", async () => {
    const saveRow = await renderTable([row()]);

    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Pick a kit");
    });
    expect(saveRow).not.toHaveBeenCalled();
  });

  it("asks for the verdict when only the outfit is there", async () => {
    const saveRow = await renderTable([row()]);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("1 to 5");
    });
    expect(saveRow).not.toHaveBeenCalled();
  });

  it("leaves the row exactly as it was when the save fails", async () => {
    // Law 5 and the Form Contract: the control that did the thing says
    // what happened, in its own place. Nothing is lost, so Enter retries.
    const saveRow = vi.fn().mockRejectedValue(new Error("offline"));
    await renderTable([row()], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "4" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain(
        "We couldn't save",
      );
    });
    expect(rowsOf()[0]).not.toHaveAttribute("data-saved");
    expect(screen.getByText(/0 of 1 saved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A bit warm" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Round 4's §AF: the control that did the thing says what happened
    // **in its own place**. A line at the foot of a fifty-row table does
    // not say which row. Marked by border weight, never by hue — "pink is
    // action, never failure".
    expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
    // A card's whole edge below the desk; the bottom rule at it.
    expect(rowsOf()[0]).toHaveClass(
      "border-2",
      "border-ink",
      "desk:border-x-0",
      "desk:border-t-0",
    );
  });

  it("clears the failure mark when the row is tried again", async () => {
    // Leaving the mark on a row that is being saved again would say "this
    // failed" about something still in flight.
    const saveRow = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ entryId: "01NEW", revision: 0 });
    await renderTable([row(), bare], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
    });
    // Round 22, item 18: the band spans the row, directly under it, with
    // Try again inside — a control's band (round 23, item 9), whose kicker
    // names what is still true: the run is not logged.
    const band = document.querySelector("[data-slot='row-failure']");
    expect(band?.previousElementSibling).toBe(rowsOf()[0]);
    expect(band?.querySelector("td")).toHaveAttribute("colspan", "5");
    expect(band).toHaveTextContent("Not logged");
    expect(band).not.toHaveTextContent("Nothing saved");
    expect(band).toHaveTextContent(
      "We had a problem on our end. Nothing changed.",
    );
    expect(band?.querySelector("[data-part='failure-band']")).not.toBeNull();
    // Under its card below the desk, under its row from it up.
    expect(band).toHaveClass("block", "desk:table-row");
    expect(band?.querySelector("td")).toHaveClass(
      "block",
      "desk:table-cell",
      "desk:px-2",
      "desk:pb-3",
    );

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    expect(rowsOf()[0]).not.toHaveAttribute("data-failed");
    expect(document.querySelector("[data-slot='row-failure']")).toBeNull();
    expect(saveRow).toHaveBeenCalledTimes(2);
    // Law 8b (design 321): the retry is the same press, so it resends the
    // row's key rather than minting another.
    const [first, again] = keysSent(saveRow);
    expect(first).toMatch(ULID);
    expect(again).toBe(first);
  });

  it("moves the selection on from a row Try again saved, and leaves it on any other", async () => {
    for (const isElsewhere of [false, true]) {
      const saveRow = vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ entryId: "01NEW", revision: 0 });
      const third = row({ runId: "01RUN6", suggestion: undefined });
      await renderTable([row(), bare, third], saveRow);
      fireEvent.click(useIn(0));
      fireEvent.keyDown(here(), { key: "3" });
      fireEvent.keyDown(here(), { key: "Enter" });
      const again = await screen.findByRole("button", { name: "Try again" });
      if (isElsewhere) {
        fireEvent.keyDown(here(), { key: "ArrowDown" });
        fireEvent.keyDown(here(), { key: "ArrowDown" });
      }

      fireEvent.click(again);

      await waitFor(() => {
        expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
      });
      expect(rowsOf()[isElsewhere ? 2 : 1]).toHaveAttribute(
        "aria-current",
        "true",
      );
      cleanup();
    }
  });

  it("gives each row a key of its own", async () => {
    const saveRow = await renderTable([
      row(),
      row({ runId: "01RUN5", startedAt: WEDNESDAY }),
    ]);

    fireEvent.click(useIn(0));
    // The keys reach the row that has focus, as in a browser.
    here().focus();
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });
    await waitFor(() => {
      expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
    });
    fireEvent.click(useIn(1));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(saveRow).toHaveBeenCalledTimes(2);
    });
    const [first, second] = keysSent(saveRow);
    expect(first).toMatch(ULID);
    expect(second).toMatch(ULID);
    expect(second).not.toBe(first);
  });

  it("keeps the band on its own row while another row is being worked", async () => {
    // "The row keeps its place and choice": moving on does not clear it,
    // and the band belongs to the row that failed, not the selection.
    const saveRow = vi.fn().mockRejectedValue(new Error("offline"));
    await renderTable([row(), bare], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });
    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
    });
    fireEvent.keyDown(here(), { key: "ArrowDown" });

    const band = document.querySelector("[data-slot='row-failure']");
    expect(band?.previousElementSibling).toBe(rowsOf()[0]);
    expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
  });

  it("clicks the slot as well as typing it", async () => {
    // The keyboard is the reason the surface exists, and the mouse still
    // has to work — DS5's "hover-only anything" in its other direction.
    const saveRow = await renderTable([row()]);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.click(screen.getByRole("button", { name: "Way warm" }));
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(saveRow).toHaveBeenCalledWith({
        data: {
          runId: "01RUN1",
          itemIds: ["01ITEM1", "01ITEM2"],
          verdict: 2,
          idempotencyKey: A_KEY,
        },
      });
    });
  });
});

describe("VerdictBacklog: what each state is drawn as", () => {
  it("gives the three hues the meanings T2 gives them, by sign not by key", async () => {
    // "Same hue meanings as T2" — pink cold, teal dialed, grey warm. Read
    // from the *value*, so the hue stays tied to the meaning and not to
    // how many keys the table happens to offer.
    await renderTable([row()]);

    for (const name of [/^Way cold/, /^A bit cold/]) {
      // `--quiet`, which is the board's own off state — not `--muted`.
      expect(slot(name)).toHaveClass("border-hairline-2", "text-quiet");
      // The slot is square, mono and padded, in every state — "square is
      // the tell for a statement rather than a control", and mono is the
      // tell that the digit is a measured thing. `target` is rule 03 and
      // lives at the site rather than in the treatment.
      expect(slot(name)).toHaveClass(
        "target",
        "rounded-none",
        "font-mono",
        // MONO.xs is the floor everywhere (`tokens.js`), which is what the
        // board's own 9px would have broken — and in capitals, as the
        // step is everywhere else (D1-11).
        "text-mono-xs",
        "uppercase",
        // Narrow on a card, so "Dialed" clears its borders at 390.
        "px-0.5",
        "desk:px-2",
      );
      // The capitals are CSS: the name a reader hears stays in words.
      expect(drawnWord(slot(name))).toMatch(/^[A-Z][a-z ]+$/u);
    }

    fireEvent.click(slot(/^Way cold/));
    expect(slot(/^Way cold/)).toHaveClass(
      "border-action",
      "bg-action",
      "text-accent-ink",
    );

    fireEvent.click(slot(/^Dialed/));
    expect(slot(/^Dialed/)).toHaveClass("border-teal", "bg-teal");
    // …and the one just deselected goes back to resting, so the hue is
    // not merely added.
    expect(slot(/^Way cold/)).toHaveClass("border-hairline-2");

    fireEvent.click(slot(/^Way warm/));
    expect(slot(/^Way warm/)).toHaveClass(
      "border-quiet",
      "bg-quiet",
      "text-ground",
    );
  });

  it("dates a row where its run happened, not where UTC had reached", async () => {
    // R-96. 03:30 UTC on Thursday 3 September is still Wednesday evening
    // in Chicago. The row, the rail and the table cell all say Wednesday,
    // because the run's own observation names its zone, which wins over
    // the runner's saved one (already Thursday in Tokyo).
    const lateEvening = Math.floor(Date.UTC(2026, 8, 3, 3, 30) / 1000);
    await renderTable(
      [
        row({
          startedAt: lateEvening,
          conditions: { ...conditions, timeZone: "America/Chicago" },
        }),
      ],
      undefined,
      undefined,
      "Asia/Tokyo",
    );

    expect(screen.getByRole("cell", { name: "Wed Sep 2" })).toBeVisible();
    expect(screen.queryByText("Thu Sep 3")).toBeNull();
    expect(slot(/^Dialed/)).toHaveAccessibleName("Dialed");
    expect(slot(/^Dialed/)).toHaveAccessibleDescription("Wed Sep 2");
  });

  it("dates a row with no zone of its own in its runner's saved zone (#1578)", async () => {
    // The same late evening, on a run with no observed zone (indoor, a
    // typed temperature): the runner lives in Chicago, so it is Wednesday,
    // as the runs list and the run's own page date it.
    const lateEvening = Math.floor(Date.UTC(2026, 8, 3, 3, 30) / 1000);
    await renderTable(
      [row({ startedAt: lateEvening })],
      undefined,
      undefined,
      "America/Chicago",
    );

    expect(screen.getByText("Wed Sep 2")).toBeVisible();
    expect(screen.queryByText("Thu Sep 3")).toBeNull();
    expect(slot(/^Dialed/)).toHaveAccessibleDescription("Wed Sep 2");
  });

  it("dates a row with no known zone in UTC", async () => {
    const lateEvening = Math.floor(Date.UTC(2026, 8, 3, 3, 30) / 1000);
    await renderTable([row({ startedAt: lateEvening })]);

    const date = screen.getByText("Thu Sep 3");
    // A body line on a card; the mono date column at the desk, at 600 on
    // the picked row (Round 62 · 353.1), which a lone row is.
    expect(date).toHaveClass(
      "text-body",
      "font-semibold",
      "desk:font-mono",
      "desk:text-mono-sm",
      "desk:font-semibold",
      "desk:uppercase",
    );
    expect(date).not.toHaveClass("desk:font-normal");
  });

  it("writes the conditions as one measured line", async () => {
    // The actual temperature, the condition, the wind in the viewer's own
    // units — mono, with the brand's separator, in the dialed text colour
    // (Round 55 · 236).
    //
    // This asserted "37° · Clear · WIND 9": feels-like where DS2 draws the
    // actual temperature, and the fixture's 9 kph printed as 9 to a viewer
    // who counts miles. It pinned task 115's misreading of the board
    // rather than the board, and the 2026-09-22 reconciliation sweep is
    // what caught it. 5°C is 41°F; 9 km/h is 6 mph.
    await renderTable([row()]);

    const line = within(deskConditionsCell()).getByText("41° · Clear · 6mph");
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line.parentElement).toHaveClass("text-mono-sm", "text-dialed-text");
  });

  it("reads a band the runner set as the list does, never its stored middle (R2-RUNS-04)", async () => {
    // The stored row the weather module writes for a band: its middle,
    // the storage word and a wind of zero nobody measured.
    await renderTable([
      row({
        conditions: {
          ...conditions,
          tempC: 11,
          feelsLikeC: 11,
          condition: "manual",
          windKph: 0,
          source: "manual",
          sky: "dry",
        },
      }),
    ]);

    const line = within(deskConditionsCell()).getByText("Set · 47–56° · Dry");
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(line.parentElement).toHaveClass("text-mono-sm", "text-label");
    expect(line.parentElement).not.toHaveClass("text-dialed-text");
    expect(
      within(deskConditionsCell()).getByText("Set, 47 to 56 degrees, dry"),
    ).toHaveClass("sr-only");
    expect(screen.queryByText(/manual|0mph|52°/i)).toBeNull();
  });

  it("reads a band set before the sheet asked for a sky as its range alone", async () => {
    await renderTable([
      row({
        conditions: { ...conditions, tempC: 11, source: "manual" },
      }),
    ]);

    expect(
      within(deskConditionsCell()).getByText("Set · 47–56°"),
    ).toHaveAttribute("aria-hidden", "true");
  });

  it("says how long and how far, in the viewer's own units", async () => {
    await renderTable([row()]);

    // The time is drawn as a clock and said in words: "40:00" reads as a
    // time of day. The distance with it is said in full (round 52 #158).
    const line = screen.getByText("40:00 · 5.0 mi");
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("40 minutes, 5.0 miles")).toHaveClass("sr-only");
  });

  it("draws a run as a card below the desk and a row on a hairline at it, the picked one tinted", async () => {
    await renderTable([row(), bare]);

    const [picked, resting] = rowsOf();
    const shape = [
      "row-press",
      "flex",
      "flex-wrap",
      "gap-2",
      "rounded-card",
      "border",
      "bg-panel",
      "p-4",
      "desk:table-row",
      "desk:rounded-none",
      "desk:border-x-0",
      "desk:border-t-0",
      "desk:p-0",
    ];
    expect(resting).toHaveClass(
      ...shape,
      "border-hairline",
      "desk:bg-transparent",
    );
    expect(resting).not.toHaveClass("desk:bg-tint");
    // Round 55 · 236: the picked row is marked in the table, so no rail.
    expect(picked).toHaveAttribute("aria-current", "true");
    expect(picked).toHaveClass(...shape, "border-hairline", "desk:bg-tint");
    // Round 62 · 353.1: the tint alone could barely be seen in dark, so
    // the picked row also takes the focus ring's 2px in the text colour,
    // inset, over the tint, and its date is set at 600.
    const ring = [
      "desk:outline-2",
      "desk:-outline-offset-2",
      "desk:outline-ink",
    ];
    expect(picked).toHaveClass(...ring);
    expect(resting).not.toHaveClass(...ring);
    const dates = [picked, resting].map((each) =>
      each?.querySelector(":scope > td:first-child > span"),
    );
    expect(dates[0]).toHaveClass("desk:font-semibold");
    expect(dates[1]).toHaveClass("desk:font-normal");
    expect(dates[1]).not.toHaveClass("desk:font-semibold");
    expect(screen.getByRole("table").querySelector("tbody")).toHaveClass(
      "flex",
      "flex-col",
      "gap-3",
      "desk:table-row-group",
    );
  });

  it("joins the run and its conditions in one teal line on a card, the dot dropping where the conditions wrap (R58·301, R59·320)", async () => {
    await renderTable([row()]);

    const [card] = rowsOf();
    if (card === undefined) throw new Error("no card");
    const [dayCell, runCell, conditionsCell, ...rest] = [
      ...card.querySelectorAll("td"),
    ];
    // A wrapping row: every cell a line of its own. The run's holds the
    // run and its conditions; the conditions' own cell is the desk's.
    for (const cell of [dayCell, runCell, ...rest]) {
      expect(cell).toHaveClass("basis-full");
    }
    expect(conditionsCell).toHaveClass("hidden", "desk:table-cell");
    const line = runCell?.firstElementChild;
    expect(line).toHaveAttribute("data-part", "run-line");
    // A line that wraps whole and clips what falls outside it, and only
    // the run from the desk up.
    expect(line).toHaveClass(
      "flex",
      "flex-wrap",
      "gap-y-2",
      "overflow-hidden",
      "desk:block",
      "desk:overflow-visible",
    );
    const [run, conditions] = [...(line?.children ?? [])];
    expect(run).toHaveClass(
      "text-mono-sm",
      "text-dialed-text",
      "desk:text-quiet",
    );
    // The run ends in an unseen, unheard " · " that holds the dot's room.
    const spacer = run?.lastElementChild;
    expect(spacer?.textContent).toBe(" · ");
    expect(spacer).toHaveAttribute("aria-hidden", "true");
    expect(spacer).toHaveClass("invisible", "whitespace-pre", "desk:hidden");
    // The conditions carry the seen dot just left of themselves, so a
    // wrap puts it outside the line, where the line clips it.
    // A flex box, so the mono line sets its height: an inline box took
    // the body's taller line and sat the conditions low.
    expect(conditions).toHaveClass(
      "relative",
      "flex",
      "min-w-0",
      "desk:hidden",
    );
    const dot = conditions?.firstElementChild;
    expect(dot).toHaveClass(
      "text-mono-sm",
      "absolute",
      "right-full",
      "whitespace-pre",
      "text-dialed-text",
    );
    expect(dot?.textContent).toBe(" · ");
    expect(dot?.firstElementChild).toHaveAttribute("aria-hidden", "true");
    // The same conditions as the desk's column.
    expect(conditions?.lastElementChild).toHaveClass("text-dialed-text");
    expect(conditions?.lastElementChild?.textContent).toBe(
      conditionsCell?.textContent,
    );
    expect(conditionsCell?.textContent).toContain("41°");
  });

  it("spells out every key it claims, beside what it does", async () => {
    // The legend is the surface's instruction manual: a table driven by
    // keys that does not say which keys is a table nobody can drive.
    await renderTable([row()]);

    const legend = screen.getByText("Keys").parentElement;
    expect(legend?.textContent).toContain("↑↓row");
    // The legend is the only place a digit appears, and it maps the keys
    // to the words rather than asserting they are "the verdict".
    expect(legend?.textContent).toContain("1–5way cold → way warm");
    expect(legend?.textContent).toContain("↵save & next");
    // Skip is a key, not a slot — there is no sixth button offering to do
    // nothing.
    expect(legend?.textContent).toContain("↓skip");
    expect(legend?.textContent).toContain("Tabkit");
  });

  it("says each key as a sentence, and hides the glyphs it draws", async () => {
    // "↑↓" is read as "up arrow down arrow" or not at all, and "→" in
    // "way cold → way warm" as "right arrow".
    await renderTable([row()]);

    for (const glyph of ["↑↓", "1–5", "↵", "↓", "Tab"]) {
      expect(screen.getByText(glyph)).toHaveAttribute("aria-hidden", "true");
    }
    for (const does of [
      "row",
      "way cold → way warm",
      "save & next",
      "skip",
      "kit",
    ]) {
      expect(screen.getByText(does)).toHaveAttribute("aria-hidden", "true");
    }
    // The owner's words (#1128, 2026-12-03): the arrows said once, with
    // what moving past a run means, so "↓ skip" is drawn only; Tab says
    // where it goes.
    const said = [
      "Up and down arrows: move between rows. A run you move past waits for later.",
      "1 to 5: way cold to way warm.",
      "Enter: save and go to the next.",
      "Tab: to the row's kit, Use and Pick.",
    ];
    const legend = screen.getByText("Keys").parentElement;
    expect(
      [...(legend?.querySelectorAll(".sr-only") ?? [])].map(
        (sentence) => sentence.textContent,
      ),
    ).toStrictEqual(said);
  });

  it("says nothing before anything has happened, and is not waiting", async () => {
    await renderTable([row()]);

    // The live region exists from first paint — a region that appears
    // with its first message is a region a reader never hears. It starts
    // empty rather than with a placeholder sentence, and it is not in its
    // waiting state.
    const status = screen.getByRole("status");
    expect(status).toBeInTheDocument();
    // R58·300: heard, not drawn.
    expect(status).toHaveClass("sr-only");
    expect(status).not.toHaveClass("text-small");
    expect(screen.getByText("Saving")).not.toBeVisible();
    // Empty, not merely "not one of the messages": a region seeded with a
    // sentence announces it to a reader the moment the screen mounts.
    // The resting half is `PendingLabel`'s first span.
    expect(status.firstElementChild?.firstElementChild).toHaveTextContent("");
  });

  it("breathes while a row is in flight, and names the row it saved", async () => {
    // The pending half of `PendingLabel`, which nothing reached: the
    // announcement is the receipt, and "Saved" with no day in it is a
    // receipt for whichever row you like.
    const pending = deferred();
    const saveRow = vi.fn().mockReturnValue(pending.promise);
    await renderTable([row(), bare], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    // **`toBeVisible`, not `textContent`.** `PendingLabel` stacks both
    // halves in one grid cell and swaps them by `visibility`, so the
    // region's text contains "Saving" whatever `pending` is — an
    // assertion on the text passes against a component that never
    // switches. Visibility is the mechanism, so visibility is what is
    // asked.
    await waitFor(() => {
      expect(screen.getByText("Saving")).toBeVisible();
    });
    // The breathing bracket is the app's one waiting device, and it is
    // `aria-hidden` — the word beside it is what a reader hears.
    expect(screen.getByRole("status").querySelector(".breathe")).not.toBeNull();

    pending.resolve({ entryId: "01NEW" });
    await waitFor(() => {
      expect(screen.getByText("Saving")).not.toBeVisible();
    });
    // The day is in the receipt: "Saved" with no day in it is a receipt
    // for whichever row you like.
    expect(screen.getByText(/^Saved /)).toBeVisible();
    expect(screen.getByRole("status").textContent).toContain("Sep 2");
  });
});

describe("VerdictBacklog: no rail (Round 55 · 236)", () => {
  it("credits the weather once, under the table, and carries none of design's notes", async () => {
    await renderTable([row(), bare]);

    expect(document.querySelector("[data-slot='backlog-rail']")).toBeNull();
    expect(screen.queryByText(/^Selected/u)).toBeNull();
    // Visual Crossing's free tier requires attribution wherever conditions
    // are shown.
    const credits = screen.getAllByText(/Weather data provided by/u);
    expect(credits).toHaveLength(1);
    const table = screen.getByRole("table");
    expect(
      table.compareDocumentPosition(credits[0] as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // "Verdicts saved here count exactly like verdicts from the phone" is
    // a `data-annotation` on the Desktop Contract, never copy.
    expect(document.body.textContent).not.toContain(
      "count exactly like verdicts",
    );
  });

  it("still takes a verdict on a run with no weather", async () => {
    await renderTable([row({ conditions: undefined, suggestion: undefined })]);

    expect(within(deskConditionsCell()).getByText("No conditions")).toHaveClass(
      "text-quiet",
    );
    expect(screen.getByRole("button", { name: "Dialed" })).not.toHaveAttribute(
      "aria-disabled",
    );
  });
});

describe("VerdictBacklog: the head", () => {
  it("is VERDICTS at the runs pages' display step, with the count oldest first", async () => {
    await renderTable([row(), bare]);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Verdicts$/u,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass(
      "font-display",
      "text-display",
      "uppercase",
    );
    // The dot is drawn, the comma said (#1639 A10).
    const count = screen.getByText(/^2 need one · oldest first$/u);
    expect(count).toHaveAttribute("aria-hidden", "true");
    expect(count.parentElement).toHaveClass("text-muted");
    expect(saidText(count.parentElement)).toBe("2 need one, oldest first");
  });

  it("says the status flush left, not centred", async () => {
    await renderTable([row()]);

    expect(screen.getByRole("status").firstElementChild).toHaveClass(
      "justify-items-start",
    );
  });
});

describe("VerdictBacklog: all logged (Round 55 · 237)", () => {
  it("says [ALL LOGGED] in the dialed text colour, what comes next, and the way to runs", async () => {
    // Reachable by typing the URL with an empty queue.
    await renderTable([]);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^Verdicts$/u,
    );
    const empty = document.querySelector("[data-slot='all-logged']");
    expect(
      [...(empty?.children ?? [])].map((line) => line.textContent),
    ).toEqual([
      "[All logged]",
      "Every run has a verdict. Your next one shows up here once it’s logged.",
      "Go to your runs",
    ]);
    expect(screen.getByText(bracketed("All logged"))).toHaveClass(
      "text-dialed-text",
    );
    expect(screen.getByText(/^Every run has a verdict\./u)).toHaveClass(
      "text-lead",
    );
    const link = screen.getByRole("link", { name: "Go to your runs" });
    expect(link).toHaveAttribute("href", "/runs");
    expect(link).toHaveClass(
      "target",
      "inline-flex",
      "items-center",
      "self-start",
      "font-bold",
      "text-cold-text",
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/need one/u)).toBeNull();
    expect(screen.queryByText(/Weather data provided by/u)).toBeNull();
  });

  it("clears to [ALL LOGGED] when the last row lands, and asks for the bar's count again", async () => {
    const saveRow = vi
      .fn()
      .mockResolvedValue({ entryId: "01NEW", revision: 0 });
    const invalidate = await renderTableWatching([row()], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    expect(await screen.findByText(bracketed("All logged"))).toBeVisible();
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("does not ask again while rows are still waiting", async () => {
    const saveRow = vi
      .fn()
      .mockResolvedValue({ entryId: "01NEW", revision: 0 });
    const invalidate = await renderTableWatching([row(), bare], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-saved", "true");
    });
    expect(invalidate).not.toHaveBeenCalled();
    expect(screen.queryByText(bracketed("All logged"))).toBeNull();
  });
  it("reads the table again when a row is refused as stale, and its band says why", async () => {
    // Design 321: a row pressed on an old revision is refused, and the
    // table is read again so its next press holds the one there now.
    const saveRow = vi.fn().mockRejectedValue(changedSinceLoaded());
    const invalidate = await renderTableWatching([row()], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    const band = await waitFor(() => {
      const found = document.querySelector("[data-slot='row-failure']");
      expect(found).not.toBeNull();
      return found;
    });
    expect(band).toHaveTextContent("This changed since the page loaded.");
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(rowsOf()[0]).not.toHaveAttribute("data-saved");
  });

  it("does not read the table again for a failure that is not a refusal", async () => {
    const saveRow = vi.fn().mockRejectedValue(new Error("offline"));
    const invalidate = await renderTableWatching([row()], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.keyDown(here(), { key: "3" });
    fireEvent.keyDown(here(), { key: "Enter" });

    await waitFor(() => {
      expect(rowsOf()[0]).toHaveAttribute("data-failed", "true");
    });
    expect(
      document.querySelector("[data-slot='row-failure']"),
    ).toHaveTextContent("We had a problem on our end. Nothing changed.");
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("VerdictBacklog: below the desk, one card per run (Round 55 · 236)", () => {
  it("draws every run as a card, and a table from the desk up", async () => {
    await renderTable([row(), bare]);

    for (const each of rowsOf()) {
      expect(each).toHaveClass("flex", "rounded-card", "desk:table-row");
      expect(each).not.toHaveClass("hidden");
    }
    expect(screen.getByRole("table")).toHaveClass("block", "desk:table");
    // The five segments sit in a row of five on a card, inline at the desk.
    const segments = within(rowsOf()[0] ?? document.body).getByRole("button", {
      name: /^Way cold/,
    }).parentElement;
    // Equal columns at the desk too, as 236a draws them (R2-RUNS-05).
    expect(segments).toHaveAttribute("data-part", "verdict-segments");
    expect(segments).toHaveClass(
      "grid",
      "grid-cols-5",
      "gap-1",
      "desk:grid-cols-[repeat(5,1fr)]",
    );
    expect(segments).not.toHaveClass("desk:flex");
    // The longest single word, held unseen in each desk segment so the
    // five are one width, and heard by nobody (it is aria-hidden, so the
    // name is the drawn word alone). A word, not a label: the labels wrap
    // ("A BIT / COLD"), as 236a draws them, so the column narrows and the
    // outfit cell keeps its date (#1135 RUNS-01).
    const ghost = segments?.querySelector("[aria-hidden='true']");
    expect(ghost).toHaveTextContent(/^Dialed$/u);
    expect(ghost).toHaveClass("invisible", "hidden", "desk:block");
    // Each button's floor is its longest word at the desk, so 1fr tracks
    // come out equal and as narrow as the words allow. `min-w-min`, since
    // `target`'s 44px min-width replaces the grid's own min-content floor:
    // without it the five came out 44 and DIALED ran into its edges.
    const buttons = [...(segments?.children ?? [])];
    expect(buttons).toHaveLength(5);
    for (const each of buttons) {
      expect(each).toHaveClass("target", "text-center", "desk:min-w-min");
      expect(each).not.toHaveClass("desk:min-w-max");
    }
    // Nothing to skip to: every run is on the page.
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  });

  it("draws why Log it did nothing on the card with no outfit, until one is taken (#2293)", async () => {
    const saveRow = await renderTable([row(), bare]);

    fireEvent.click(within(first()).getByRole("button", { name: "Dialed" }));
    expect(refusal()).toBeNull();
    fireEvent.click(within(first()).getByRole("button", { name: "Log it" }));

    expect(saveRow).not.toHaveBeenCalled();
    expect(refusal()).toHaveTextContent(/^Pick a kit for this run first\.$/u);
    expect(refusal()).toHaveClass("desk:hidden");
    // On the card it was pressed on, and no other.
    expect(first().contains(refusal())).toBe(true);
    expect(document.querySelectorAll("[data-part='row-refusal']")).toHaveLength(
      1,
    );
    // Heard once: the status region is saying it.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Pick a kit for this run first.",
    );
    expect(refusal()?.firstElementChild).toHaveAttribute("aria-hidden", "true");

    // The region moves on: the drawn copy is a reader's again.
    fireEvent.keyDown(first(), { key: "4" });
    expect(refusal()?.firstElementChild).not.toHaveAttribute("aria-hidden");

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    expect(refusal()).toBeNull();
  });

  it("shows LOG IT on a card only once a verdict is picked", async () => {
    await renderTable([row(), bare]);

    expect(screen.queryByRole("button", { name: "Log it" })).toBeNull();
    fireEvent.click(
      within(rowsOf()[1] ?? document.body).getByRole("button", {
        name: "Dialed",
      }),
    );

    const logIt = within(rowsOf()[1] ?? document.body).getByRole("button", {
      name: "Log it",
    });
    expect(screen.getAllByRole("button", { name: "Log it" })).toHaveLength(1);
    expect(logIt).toHaveClass(
      "target",
      "w-full",
      "rounded-card",
      "bg-action",
      "font-display",
      "uppercase",
      "desk:hidden",
      "not-aria-disabled:hover:bg-action-hover",
      "not-aria-disabled:active:bg-action-hover",
    );
  });

  it("logs the card with A3's own verb where there is no Enter to press", async () => {
    const saveRow = vi
      .fn()
      .mockResolvedValue({ entryId: "01NEW", revision: 0 });
    await renderTable([row(), bare], saveRow);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    fireEvent.click(
      within(rowsOf()[0] ?? document.body).getByRole("button", {
        name: "A bit warm",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Log it" }));

    await waitFor(() => {
      expect(saveRow).toHaveBeenCalledWith({
        data: {
          runId: "01RUN1",
          itemIds: ["01ITEM1", "01ITEM2"],
          verdict: 1,
          idempotencyKey: A_KEY,
        },
      });
    });
  });
});

describe("VerdictBacklog: the desk's one card (Round 55 · 236a, R2-RUNS-05)", () => {
  const many = Array.from({ length: 11 }, (_unused, index) =>
    row({
      runId: `01RUN${String(index).padStart(2, "0")}`,
      startedAt: MONDAY + index * 86_400,
      suggestion: undefined,
    }),
  );

  it("sits the table on one --panel card with a hairline edge at the desk", async () => {
    await renderTable([row()]);

    const card = screen.getByRole("table").parentElement;
    expect(card).toHaveAttribute("data-part", "backlog-card");
    expect(card).toHaveClass(
      "desk:overflow-hidden",
      "desk:rounded-card",
      "desk:border",
      "desk:border-hairline",
      "desk:bg-panel",
    );
    // The card's edge closes the table: its last row draws no rule.
    expect(rowsOf()[0]).toHaveClass("desk:last:border-b-0");
  });

  it("lists the first eight runs, then Show N more, which lists the rest", async () => {
    await renderTable(many);

    expect(rowsOf()).toHaveLength(8);
    const more = screen.getByRole("button", { name: "Show 3 more" });
    expect(more).toHaveClass("target", "text-small", "underline");
    // The count beneath still counts every run that needs one.
    expect(screen.getByText(/0 of 11 saved/i)).toBeInTheDocument();

    fireEvent.click(more);

    expect(rowsOf()).toHaveLength(11);
    expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
  });

  it("draws the rest once the arrows move past the eighth row", async () => {
    await renderTable(many);

    for (let step = 0; step < 7; step += 1) {
      fireEvent.keyDown(here(), { key: "ArrowDown" });
    }
    expect(rowsOf()).toHaveLength(8);
    expect(rowsOf()[7]).toHaveAttribute("aria-current", "true");

    fireEvent.keyDown(here(), { key: "ArrowDown" });

    expect(rowsOf()).toHaveLength(11);
    expect(rowsOf()[8]).toHaveAttribute("aria-current", "true");
  });

  it("offers no Show more for eight runs or fewer", async () => {
    await renderTable(many.slice(0, 8));

    expect(rowsOf()).toHaveLength(8);
    expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
  });
});

describe("VerdictBacklog: keys it does not claim", () => {
  it("leaves a key it does not claim to the browser", async () => {
    // Both halves matter and neither is visible. `actionForKey` answering
    // `undefined` has to *return* — falling through would read `.kind` off
    // nothing and throw — and the table must not `preventDefault` a key it
    // is not handling, or Tab stops reaching the outfit cell, which is the
    // one navigation the contract names by key.
    await renderTable([row(), bare]);
    // React reports what a handler throws here, not to the test.
    const thrown = vi.fn();
    globalThis.addEventListener("error", thrown);
    onTestFinished(() => {
      globalThis.removeEventListener("error", thrown);
    });

    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    fireEvent(here(), tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(thrown).not.toHaveBeenCalled();
    // …and nothing moved.
    expect(rowsOf()[0]).toHaveAttribute("aria-current", "true");

    // A key it does claim is taken: `↓` must not also scroll the page.
    const down = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    });
    fireEvent(here(), down);
    expect(down.defaultPrevented).toBe(true);
    expect(rowsOf()[1]).toHaveAttribute("aria-current", "true");
  });
});
