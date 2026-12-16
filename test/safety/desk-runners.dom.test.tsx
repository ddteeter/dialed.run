import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  DeskRunners,
  keptSaid,
  metaLine,
  renameMessage,
} from "../../src/modules/safety/runners/components/DeskRunners";
import {
  Takedown,
  takedownMessage,
} from "../../src/modules/safety/takedowns/components/Takedown";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import type { DeskRunner } from "../../src/modules/safety/runners/runners";
import { bracketed } from "../ui/bracketed";
import { carriedSince } from "../ui/carry-spy";
import { atWidth } from "../ui/desk-width";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * D8 (round 27 #22), its Rename (#16) and Close account (D3), and SAF-6's
 * takedown form — what an operator can do, and what they are told.
 */

type Props = Parameters<typeof DeskRunners>[0];

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return router;
}

const ada: DeskRunner = {
  userId: "u-ada",
  username: "ada",
  email: "ada@example.com",
  joinedAt: 1_757_000_000,
  runs: 12,
  reports: 2,
  state: "ACTIVE",
  deletion: undefined,
  banReason: undefined,
  bannedAt: undefined,
  maskedEmail: "ad•••@example.com",
  deletionLink: undefined,
  flaggedAt: undefined,
};

/**
When bo's account was closed, which Reopen sends back (#1346).
*/
const BO_CLOSED_AT = 1_763_000_000;

const bo: DeskRunner = {
  userId: "u-bo",
  username: undefined,
  email: "bo@example.com",
  joinedAt: 1_700_000_000,
  runs: 0,
  reports: 0,
  state: "CLOSED",
  deletion: undefined,
  banReason: "Spam accounts",
  bannedAt: BO_CLOSED_AT,
  maskedEmail: "bo•••@example.com",
  deletionLink: undefined,
  flaggedAt: undefined,
};

/**
 * The page's load time (Fri Nov 27 2026, 12:00 UTC), and a day: the
 * board's example dates (round 64).
 */
const NOW_S = Date.UTC(2026, 10, 27, 12) / 1000;
const DAY_S = 24 * 60 * 60;
const LEAVING = {
  requestedAt: NOW_S - DAY_S,
  purgeAfter: NOW_S + 6 * DAY_S,
  cause: "asked",
  purgeStartedAt: undefined,
} as const;

const COUNTS = { all: 412, reported: 9, closed: 6, flagged: 0 } as const;

async function renderDesk(overrides: Partial<Props> = {}) {
  const rename = vi
    .fn<Props["rename"]>()
    .mockResolvedValue({ kind: "renamed", username: "runner_4821" });
  const ban = vi.fn<Props["ban"]>().mockResolvedValue({ banned: true });
  const unban = vi.fn<Props["unban"]>().mockResolvedValue({ banned: false });
  const keep = vi.fn<Props["keep"]>().mockResolvedValue({ kept: true });
  const sendLink = vi
    .fn<Props["sendLink"]>()
    .mockResolvedValue({ status: "sent" });
  const router = await renderWithRouter(
    <DeskRunners
      runners={[ada, bo]}
      counts={COUNTS}
      filter={{ filter: "all" }}
      now={NOW_S}
      rename={rename}
      ban={ban}
      unban={unban}
      keep={keep}
      sendLink={sendLink}
      {...overrides}
    />,
  );
  return { rename, ban, unban, keep, sendLink, router };
}

// At desk unless a case says otherwise: the pane beside the table.
beforeEach(() => {
  atWidth(true);
});

describe("D8's table", () => {
  it("counts every account and draws one row per runner", async () => {
    await renderDesk();

    expect(
      screen.getByText(bracketed("412 accounts · newest first")),
    ).toBeInTheDocument();
    const [header, first, second] = screen.getAllByRole("row");
    expect(header).toHaveTextContent("HandleEmailJoinedRunsReportsState");
    // Below `wide` the email also sits under the handle (a guess, 168.3).
    expect(first).toHaveTextContent(
      "@adaada@example.comada@example.com2025-09-04122[ACTIVE]",
    );
    expect(second).toHaveTextContent(
      "—bo@example.combo@example.com2023-11-1400[CLOSED]",
    );
  });

  it("heads each column as its cells are set: padded, numbers right, the pane's columns hidden below wide", async () => {
    await renderDesk();

    const heads = screen.getAllByRole("columnheader");
    expect(heads.map((head) => head.textContent)).toEqual([
      "Handle",
      "Email",
      "Joined",
      "Runs",
      "Reports",
      "State",
    ]);
    for (const head of heads) {
      expect(head).toHaveClass("px-3", "py-3", "align-baseline");
    }
    const [handle, email, joined, runs, reports, state] = heads;
    expect(email).toHaveClass("max-wide:hidden");
    expect(joined).toHaveClass("max-wide:hidden");
    expect(runs).toHaveClass("text-right", "max-wide:hidden");
    expect(reports).toHaveClass("text-right");
    for (const shown of [handle, reports, state]) {
      expect(shown).not.toHaveClass("max-wide:hidden");
    }
    expect(handle).not.toHaveClass("text-right");
  });

  it("keeps every cell to one line, full values in titles (168.3)", async () => {
    await renderDesk();

    const [, first] = screen.getAllByRole("row");
    const cells = within(first ?? document.body).getAllByRole("cell");
    const [handle, email, joined, runs, reports, state] = cells;
    expect(within(handle ?? document.body).getByRole("button")).toHaveAttribute(
      "title",
      "@ada",
    );
    expect(within(handle ?? document.body).getByRole("button")).toHaveClass(
      "truncate",
    );
    expect(email).toHaveAttribute("title", "ada@example.com");
    expect(email).toHaveClass("max-wide:hidden");
    // The heads set fixed tracks, so no filter moves a column (#1137).
    expect(email?.closest("table")).toHaveClass("table-fixed");
    expect(
      screen.getAllByRole("columnheader").map((head) =>
        head.className
          .split(" ")
          .filter((name) => /^(?:wide:)?w-/u.test(name))
          .join(" "),
      ),
    ).toEqual([
      "w-1/2 wide:w-1/5",
      "w-1/6",
      "w-1/6",
      "w-1/12",
      "w-1/6 wide:w-1/8",
      "",
    ]);
    // The handle's 44 sits inside the cell's padding (#1137, as Codes).
    expect(within(handle ?? document.body).getByRole("button")).toHaveClass(
      "-my-3",
      "py-3",
    );
    // Truncated inside a one-track grid, so the column never widens to the
    // text, and no width is pinned (DS4).
    const cut = email?.firstElementChild;
    expect(cut).toHaveClass("grid", "grid-cols-[minmax(0,1fr)]");
    expect(cut?.firstElementChild).toHaveClass("truncate");
    expect(
      within(handle ?? document.body).getByRole("button").parentElement,
    ).toHaveClass("grid", "grid-cols-[minmax(0,1fr)]");
    expect(joined).toHaveClass("whitespace-nowrap", "max-wide:hidden");
    expect(runs).toHaveClass("text-right", "max-wide:hidden");
    expect(reports).toHaveClass("text-right");
    expect(reports).not.toHaveClass("max-wide:hidden");
    // R60·327: 8 apart, the second wrapping under the first when the
    // track cannot hold both, never leaving the table (#1137).
    expect(state?.firstElementChild).toHaveClass("flex-wrap", "gap-x-2");
    expect(state?.firstElementChild?.className).not.toMatch(/nowrap/u);
    // R58·276: on a phone a long tag wraps inside its cell, so it does not
    // set the column's width; from `wide` it is whole.
    const tag = state?.firstElementChild?.firstElementChild;
    expect(tag).toHaveClass("wide:whitespace-nowrap");
    expect(tag).not.toHaveClass("whitespace-nowrap");
    expect(
      within(handle ?? document.body).getByTitle("ada@example.com"),
    ).toHaveClass("wide:hidden");
  });

  it("marks the current filter, counts each, and links the others", async () => {
    await renderDesk({ filter: { filter: "reported", query: "ad" } });

    const filters = screen.getByRole("navigation", { name: "Filter runners" });
    const reported = within(filters).getByRole("link", { name: /^Reported/u });
    expect(reported).toHaveAttribute("aria-current", "page");
    expect(reported).toHaveClass("font-semibold", "text-ink", "underline");
    const all = within(filters).getByRole("link", { name: /^All/u });
    expect(all).toHaveAttribute("href", "/desk/runners?query=ad&filter=all");
    expect(all).not.toHaveAttribute("aria-current");
    expect(all).toHaveClass("text-quiet");
    expect(all).not.toHaveClass("underline");
    expect(
      within(filters).getByRole("link", { name: /^Closed/u }),
    ).toHaveAttribute("href", "/desk/runners?query=ad&filter=closed");
    expect(
      within(filters)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toStrictEqual(["All [412]", "Reported [9]", "Closed [6]", "Flagged [0]"]);
  });

  it("says how many match, and where (round 28 #8)", () => {
    const counts = { all: 412, reported: 9, closed: 6, flagged: 2 };
    expect(metaLine({ filter: "all" }, 100, counts)).toBe(
      "412 accounts · newest first",
    );
    // One account is one (#1348).
    expect(metaLine({ filter: "all" }, 1, { ...counts, all: 1 })).toBe(
      "1 account · newest first",
    );
    expect(metaLine({ filter: "all", query: "" }, 100, counts)).toBe(
      "412 accounts · newest first",
    );
    expect(metaLine({ filter: "all", query: "qz" }, 2, counts)).toBe("2 match");
    expect(metaLine({ filter: "reported", query: "qz" }, 2, counts)).toBe(
      "2 match in Reported",
    );
    expect(metaLine({ filter: "closed" }, 100, counts)).toBe(
      "6 match in Closed",
    );
    expect(metaLine({ filter: "flagged", query: "" }, 100, counts)).toBe(
      "2 match in Flagged",
    );
  });

  it("says no runner matches a search where the first row would be", async () => {
    await renderDesk({ runners: [], filter: { filter: "all", query: "qz9" } });

    const [, empty] = screen.getAllByRole("row");
    expect(empty).toHaveTextContent(
      'No runner matches "qz9".Search by handle without the @, or by the whole email.',
    );
    expect(within(empty ?? document.body).getByRole("cell")).toHaveAttribute(
      "colspan",
      "6",
    );
  });

  it("names the filter a search found nobody in, and offers every runner (round 71 #412)", async () => {
    const user = userEvent.setup();
    const { router } = await renderDesk({
      runners: [],
      filter: { filter: "flagged", query: "qz9" },
    });

    const [, empty] = screen.getAllByRole("row");
    // The handle/email hint is All's only; the link takes its place.
    expect(empty).toHaveTextContent(
      /^No runner in Flagged matches "qz9"\.Search all runners$/u,
    );
    const all = within(empty ?? document.body).getByRole("link", {
      name: "Search all runners",
    });
    expect(all).toHaveAttribute("href", "/desk/runners?query=qz9&filter=all");
    expect(all).toHaveClass(
      "target",
      "self-start",
      "text-small",
      "text-ink",
      "underline",
      "underline-offset-4",
    );

    // The same search, over everyone.
    await user.click(all);
    await waitFor(() => {
      expect(router.state.location.search).toEqual({
        query: "qz9",
        filter: "all",
      });
    });
  });

  it("says nobody is in a filter with no search (owner, 2026-11-12)", async () => {
    await renderDesk({ runners: [], filter: { filter: "flagged" } });

    const [, empty] = screen.getAllByRole("row");
    expect(empty).toHaveTextContent(/^Nobody in Flagged\.$/u);
    // The rows' left edge, so the collapsed border takes the same half of
    // the table and an emptied list moves no column (#1137 DESK-01).
    expect(within(empty ?? document.body).getByRole("cell")).toHaveClass(
      "border-l-3",
      "border-transparent",
    );
  });

  it("draws no empty row when there are runners", async () => {
    await renderDesk({ filter: { filter: "all", query: "a" } });
    expect(screen.queryByText(/No runner matches/u)).toBeNull();
    expect(screen.queryByText(/Nobody in/u)).toBeNull();
  });

  it("searches by navigating, keeping the filter", async () => {
    const user = userEvent.setup();
    const { router } = await renderDesk({ filter: { filter: "closed" } });

    await user.type(screen.getByRole("searchbox"), "bo");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/desk/runners");
    });
    await waitFor(() => {
      expect(router.state.location.search).toEqual({
        query: "bo",
        filter: "closed",
      });
    });
  });

  it("starts the search box on what was searched", async () => {
    await renderDesk({ filter: { filter: "all", query: "ad" } });
    expect(screen.getByRole("searchbox")).toHaveValue("ad");
  });

  it("follows the URL's query when Back lands on another search (#1351)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(<NextQuery queries={["ad", "bo"]} />);
    const field = screen.getByRole("searchbox");
    await user.clear(field);
    await user.type(field, "typed");

    // A render with the same query keeps what is being typed.
    await user.click(screen.getByRole("button", { name: "Same query" }));
    expect(field).toHaveValue("typed");

    await user.click(screen.getByRole("button", { name: "Next query" }));
    expect(screen.getByRole("searchbox")).toHaveValue("bo");
  });

  it("sets what the operator types in TYPE.field, at RADIUS.field", async () => {
    // tokens.js names the Desk search in both jobs (round 28 #1).
    await renderDesk({ filter: { filter: "all", query: "" } });
    expect(screen.getByRole("searchbox")).toHaveClass(
      "text-field",
      "rounded-field",
      "min-h-field",
      // Every other Desk field's fill and edge, not the ground's (G-10).
      "bg-panel",
      "border-hairline",
      "dark:border-hairline-2",
    );
    expect(screen.getByRole("searchbox")).not.toHaveClass("bg-ground");
    // R58·277: the field holds to the 620 column, the filters do not.
    expect(screen.getByRole("searchbox").closest("label")).toHaveClass(
      "max-w-column",
    );
    expect(
      screen.getByRole("navigation", { name: "Filter runners" }),
    ).not.toHaveClass("max-w-column");
  });
});

describe("selecting a runner", () => {
  it("asks for a pick first, then shows Rename above Close account", async () => {
    const user = userEvent.setup();
    await renderDesk();

    expect(
      screen.getByText("Pick a runner to rename or close."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    const column = screen.getByRole("complementary", { name: "@ada" });
    const headings = within(column).getAllByRole("heading");
    expect(headings.map((h) => h.textContent)).toStrictEqual([
      "Rename",
      "Close account",
    ]);
    expect(screen.getByRole("row", { selected: true })).toHaveTextContent(
      "@ada",
    );
  });

  it("marks the picked row and heads the pane with whose it is (N3-02)", async () => {
    const user = userEvent.setup();
    await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    const row = screen.getByRole("row", { selected: true });
    expect(row).toHaveClass("group", "aria-selected:bg-panel");
    expect(row.firstElementChild).toHaveClass(
      "border-l-3",
      "border-transparent",
      "group-aria-selected:border-hi-viz",
    );
    const pane = screen.getByRole("complementary", { name: "@ada" });
    expect(pane).toHaveClass("bg-panel", "desk:sticky");
    expect(pane.firstElementChild).toHaveTextContent(
      "@adaada@example.com[ACTIVE]12 runs · 2 reports on name · joined 2025-09-04",
    );
    expect(
      screen.queryByText("Pick a runner to rename or close."),
    ).not.toBeInTheDocument();
  });

  it("opens the picked runner as the drawer below desk, the row still marked (R55·202)", async () => {
    atWidth(false);
    const user = userEvent.setup();
    await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    expect(screen.getByRole("row", { selected: true })).toHaveTextContent(
      /^@ada/u,
    );
    const drawer = screen.getByRole("dialog", { name: "@ada" });
    expect(drawer).toHaveTextContent("Close account");
    // The handle once, as the Sheet's title (#663): the pane's own handle
    // line stays out of the drawer, and the rest of its head stays in.
    expect(within(drawer).getAllByText("@ada")).toHaveLength(1);
    expect(
      within(drawer).getByRole("heading", { level: 2, name: "@ada" }),
    ).toBeVisible();
    expect(within(drawer).getByText("ada@example.com")).toBeVisible();
    expect(screen.queryByRole("complementary")).toBeNull();
    // Its ✕ unpicks: the row is no longer marked, and the drawer is gone.
    await user.click(within(drawer).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("row", { selected: true })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("counts one run and one report in the singular", async () => {
    const user = userEvent.setup();
    await renderDesk({ runners: [{ ...ada, runs: 1, reports: 1 }] });
    await user.click(screen.getByRole("button", { name: "@ada" }));

    const line = screen.getByText(/^joined 2025-09-04$/u);
    // The date never breaks from its word (168.3).
    expect(line).toHaveClass("whitespace-nowrap");
    expect(line.parentElement).toHaveTextContent(
      /^1 run · 1 report on name · joined 2025-09-04$/u,
    );
  });

  it("names a runner with no handle by their email", async () => {
    const user = userEvent.setup();
    await renderDesk();
    const bosRow = screen.getAllByRole("row")[2];
    await user.click(bosRow ?? document.body);
    expect(
      screen.getByRole("complementary", { name: "@bo@example.com" }),
    ).toBeInTheDocument();
  });
});

/**
6 November 2025, 12:00 UTC: when ada's flag opened.
*/
const FLAGGED_AT = Date.UTC(2025, 10, 6, 12) / 1000;

/**
A row's reports cell: the one before its state.
*/
function reportsOf(row: HTMLElement | undefined) {
  return [...(row?.querySelectorAll("td") ?? [])].at(-2)?.firstElementChild;
}

/**
 * D8 over a list the test swaps, as a reload or another filter would:
 * "Next list" draws the next one.
 */
function NextList({
  lists,
  sendLink = vi.fn<Props["sendLink"]>(),
}: Readonly<{
  lists: readonly (readonly DeskRunner[])[];
  sendLink?: Props["sendLink"];
}>) {
  const [at, setAt] = useState(0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setAt(at + 1);
        }}
      >
        Next list
      </button>
      <DeskRunners
        runners={lists[at] ?? []}
        counts={{ ...COUNTS, flagged: 1 }}
        filter={{ filter: "all" }}
        rename={vi.fn<Props["rename"]>()}
        ban={vi.fn<Props["ban"]>()}
        unban={vi.fn<Props["unban"]>()}
        keep={vi.fn<Props["keep"]>().mockResolvedValue({ kept: true })}
        now={NOW_S}
        sendLink={sendLink}
      />
    </>
  );
}

/**
 * The page's status region, outside the pane: what it says outlives the
 * pane (#1636 A5).
 */
function pageStatus(): HTMLElement {
  const pane = screen.queryByRole("complementary");
  const [region, ...others] = screen
    .getAllByRole("status")
    .filter((status) => pane?.contains(status) !== true);
  if (region === undefined || others.length > 0) {
    throw new Error("not one region outside the pane");
  }
  return region;
}

/**
The page's h1.
*/
function runnersHeading(): HTMLElement {
  return screen.getByRole("heading", { level: 1, name: "Runners" });
}

/**
 * D8 under a URL whose query the test swaps, as Back between two searches
 * does: "Next query" draws the next one, "Same query" draws this one again.
 */
function NextQuery({ queries }: Readonly<{ queries: readonly string[] }>) {
  const [at, setAt] = useState(0);
  const [, setDraws] = useState(0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setAt(at + 1);
        }}
      >
        Next query
      </button>
      <button
        type="button"
        onClick={() => {
          setDraws((draws) => draws + 1);
        }}
      >
        Same query
      </button>
      <DeskRunners
        runners={[ada, bo]}
        counts={COUNTS}
        filter={{ filter: "all", query: queries[at] }}
        rename={vi.fn<Props["rename"]>()}
        ban={vi.fn<Props["ban"]>()}
        unban={vi.fn<Props["unban"]>()}
        keep={vi.fn<Props["keep"]>()}
        now={NOW_S}
        sendLink={vi.fn<Props["sendLink"]>()}
      />
    </>
  );
}

describe("a flagged account (D-161 1, R47·124) and PENDING DELETE (PR#126-1)", () => {
  it("offers Flagged last among the filters, with its count, even at 0", async () => {
    await renderDesk({
      filter: { filter: "flagged" },
      counts: { ...COUNTS, flagged: 0 },
    });

    const filters = screen.getByRole("navigation", { name: "Filter runners" });
    expect(
      within(filters)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toStrictEqual(["All [412]", "Reported [9]", "Closed [6]", "Flagged [0]"]);
    const chip = within(filters).getByRole("link", { name: /^Flagged/u });
    expect(chip).toHaveAttribute("aria-current", "page");
    expect(chip).toHaveAttribute("href", "/desk/runners?filter=flagged");
    expect(within(chip).getByText(bracketed("0"))).toBeInTheDocument();
  });

  it("counts the flagged accounts on the chip", async () => {
    await renderDesk({ counts: { ...COUNTS, flagged: 3 } });

    const filters = screen.getByRole("navigation", { name: "Filter runners" });
    expect(
      within(filters).getByRole("link", { name: /^Flagged/u }),
    ).toHaveTextContent("Flagged [3]");
  });

  it("marks a flagged row beside its state, in hi-viz, and no other row", async () => {
    await renderDesk({ runners: [{ ...ada, flaggedAt: FLAGGED_AT }, bo] });

    const [, first, second] = screen.getAllByRole("row");
    const mark = within(first ?? document.body).getByText(bracketed("Flagged"));
    expect(mark).toHaveClass("text-hiviz-text");
    expect(first).toHaveTextContent("[ACTIVE][Flagged]");
    expect(
      within(second ?? document.body).queryByText(bracketed("Flagged")),
    ).toBeNull();
  });

  it("tones each state and the reports count so the ones that need a look stand out (R55·201)", async () => {
    await renderDesk({
      runners: [
        ada,
        bo,
        { ...ada, userId: "u-cy", username: "cy", state: "PENDING DELETE" },
      ],
    });

    expect(screen.getByText(bracketed("ACTIVE"))).toHaveClass("text-muted");
    expect(screen.getByText(bracketed("CLOSED"))).toHaveClass("text-ink");
    expect(screen.getByText(bracketed("PENDING DELETE"))).toHaveClass(
      "text-ink",
    );
    // The reports cell is the one before the state: ada has 2, bo none.
    const [, adaRow, boRow] = screen.getAllByRole("row");
    expect(reportsOf(adaRow)).toHaveTextContent("2");
    expect(reportsOf(adaRow)).toHaveClass("text-hiviz-text");
    expect(reportsOf(boRow)).toHaveTextContent("0");
    expect(reportsOf(boRow)).toHaveClass("text-muted");
  });

  it("draws PENDING DELETE as a state, once", async () => {
    await renderDesk({
      runners: [{ ...ada, state: "PENDING DELETE", deletion: LEAVING }],
    });

    expect(screen.getByText(bracketed("PENDING DELETE"))).toBeInTheDocument();
  });

  it("draws PENDING DELETE after CLOSED for a closed account that is leaving (SA-L09)", async () => {
    await renderDesk({ runners: [{ ...bo, deletion: LEAVING }] });

    const closed = screen.getByText(bracketed("CLOSED"));
    const leaving = screen.getByText(bracketed("PENDING DELETE"));
    expect(leaving).toHaveClass("text-ink", "wide:whitespace-nowrap");
    expect(closed.nextElementSibling).toBe(leaving);
  });

  it("draws no PENDING DELETE for a closed account that is not leaving", async () => {
    await renderDesk({ runners: [bo] });

    expect(screen.getByText(bracketed("CLOSED"))).toBeInTheDocument();
    expect(screen.queryByText(bracketed("PENDING DELETE"))).toBeNull();
  });

  it("draws no second tag for an active account marked leaving", async () => {
    await renderDesk({ runners: [{ ...ada, deletion: LEAVING }] });

    expect(screen.queryByText(bracketed("PENDING DELETE"))).toBeNull();
  });

  it("puts the flag at the top of the column, dated, never saying intimate", async () => {
    const user = userEvent.setup();
    await renderDesk({ runners: [{ ...ada, flaggedAt: FLAGGED_AT }] });
    await user.click(screen.getByRole("button", { name: "@ada" }));

    const column = screen.getByRole("complementary", { name: "@ada" });
    expect(
      within(column)
        .getAllByRole("heading")
        .map((h) => h.textContent),
    ).toStrictEqual(["Flagged", "Rename", "Close account"]);
    const flagHeading = within(column).getByRole("heading", {
      name: "Flagged",
    });
    expect(flagHeading.firstElementChild).toHaveClass("text-hiviz-text");
    expect(flagHeading.closest("section")).toHaveClass("border-hiviz-text");
    expect(
      within(column).getByText(
        "A takedown of an image they posted was upheld on Nov 6. Nothing has happened to the account. Keep it, or ban it below.",
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/intimate/iu);
    expect(
      within(column).getByRole("button", { name: "Keep account" }),
    ).toHaveClass(
      "rounded-pill",
      "border-hairline",
      "dark:border-hairline-2",
      "bg-transparent",
    );
  });

  it("keeps on Keep account, reloads, and hands focus to the runner's name", async () => {
    const user = userEvent.setup();
    const { keep, router } = await renderDesk({
      runners: [{ ...ada, flaggedAt: FLAGGED_AT }],
    });
    const invalidate = vi.spyOn(router, "invalidate");
    // The page's region says nothing until something happens (rule 08).
    expect(pageStatus().textContent).toBe("");
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.click(screen.getByRole("button", { name: "Keep account" }));

    expect(keep).toHaveBeenCalledWith({
      data: { userId: "u-ada", flaggedAt: FLAGGED_AT },
    });
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "@ada" })).toHaveFocus();
    });
    // Said by the page's region, since nothing drawn says it (#1636 A5).
    expect(pageStatus()).toHaveTextContent(
      "Kept @ada's account. The flag is cleared.",
    );
  });

  it("says Keep by the runner's handle, or their email with none (#1636 A5)", () => {
    expect(keptSaid(ada)).toBe("Kept @ada's account. The flag is cleared.");
    expect(keptSaid(bo)).toBe(
      "Kept bo@example.com's account. The flag is cleared.",
    );
  });

  it("still says Keep, and puts focus on the h1, once the reload has taken the runner off the list (#1636 A5)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <NextList lists={[[{ ...ada, flaggedAt: FLAGGED_AT }, bo], [bo]]} />,
    );
    expect(runnersHeading()).toHaveAttribute("tabindex", "-1");
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.click(screen.getByRole("button", { name: "Keep account" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "@ada" })).toHaveFocus();
    });
    expect(runnersHeading()).not.toHaveFocus();

    // The reload, as Flagged draws it: the runner, and their pane, gone.
    await user.click(screen.getByRole("button", { name: "Next list" }));

    expect(screen.queryByRole("complementary")).toBeNull();
    expect(runnersHeading()).toHaveFocus();
    expect(pageStatus()).toHaveTextContent(
      "Kept @ada's account. The flag is cleared.",
    );
  });

  it("leaves focus off the h1 when the reload still draws the runner", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <NextList
        lists={[
          [{ ...ada, flaggedAt: FLAGGED_AT }, bo],
          [ada, bo],
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.click(screen.getByRole("button", { name: "Keep account" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "@ada" })).toHaveFocus();
    });

    await user.click(screen.getByRole("button", { name: "Next list" }));

    expect(runnersHeading()).not.toHaveFocus();
  });

  it("leaves focus off the h1 for a later list that leaves the runner out", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <NextList
        lists={[[{ ...ada, flaggedAt: FLAGGED_AT }, bo], [ada, bo], [bo]]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.click(screen.getByRole("button", { name: "Keep account" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "@ada" })).toHaveFocus();
    });

    await user.click(screen.getByRole("button", { name: "Next list" }));
    await user.click(screen.getByRole("button", { name: "Next list" }));

    expect(runnersHeading()).not.toHaveFocus();
  });

  it("hands focus to the name after a ban of a flagged runner too", async () => {
    const user = userEvent.setup();
    await renderDesk({ runners: [{ ...ada, flaggedAt: FLAGGED_AT }, bo] });
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Serious");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule/ }),
      "Post sexual or explicit content",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "@ada" })).toHaveFocus();
    });
  });

  it("leaves focus alone after a ban of an unflagged runner", async () => {
    const user = userEvent.setup();
    const { ban, router } = await renderDesk();
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Serious");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule/ }),
      "Post sexual or explicit content",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(await screen.findByText("Account closed.")).toBeInTheDocument();
    expect(ban).toHaveBeenCalled();
    // The reload is the decision's last step: focus would have moved by then.
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
    expect(screen.getByRole("button", { name: "@ada" })).not.toHaveFocus();
  });

  it("says it is still flagged when Keep account fails", async () => {
    const user = userEvent.setup();
    const keep = vi
      .fn<Props["keep"]>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await renderDesk({ keep, runners: [{ ...ada, flaggedAt: FLAGGED_AT }] });
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.click(screen.getByRole("button", { name: "Keep account" }));

    expect(await screen.findByText("Still flagged")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "@ada" })).not.toHaveFocus();
    expect(pageStatus()).toHaveTextContent(/^Still flagged\. /u);
  });

  it("starts each flagged runner's flag afresh", async () => {
    const user = userEvent.setup();
    const keep = vi
      .fn<Props["keep"]>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await renderDesk({
      keep,
      runners: [
        { ...ada, flaggedAt: FLAGGED_AT },
        { ...ada, userId: "u-di", username: "di", flaggedAt: FLAGGED_AT },
      ],
    });
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.click(screen.getByRole("button", { name: "Keep account" }));
    expect(await screen.findByText("Still flagged")).toBeInTheDocument();

    expect(pageStatus()).toHaveTextContent(/^Still flagged\. /u);
    await user.click(screen.getByRole("button", { name: "@di" }));

    expect(screen.queryByText("Still flagged")).not.toBeInTheDocument();
    expect(pageStatus()).toBeEmptyDOMElement();
  });

  it("hands focus to the name once, not to a later list that draws the row again", async () => {
    const user = userEvent.setup();
    const flaggedAda = { ...ada, flaggedAt: FLAGGED_AT };
    await renderWithRouter(
      <NextList lists={[[flaggedAda, bo], [bo], [ada, bo]]} />,
    );
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.click(screen.getByRole("button", { name: "Keep account" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "@ada" })).toHaveFocus();
    });

    await user.click(screen.getByRole("button", { name: "Next list" }));
    await user.click(screen.getByRole("button", { name: "Next list" }));

    expect(screen.getByRole("button", { name: "@ada" })).not.toHaveFocus();
  });

  it("shows no flag on a closed account, which Reopen answers", async () => {
    const user = userEvent.setup();
    await renderDesk({ runners: [{ ...bo, flaggedAt: FLAGGED_AT }] });
    await user.click(screen.getByRole("button", { name: "—" }));

    expect(
      screen.queryByRole("button", { name: "Keep account" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reopen account" }),
    ).toBeInTheDocument();
  });
});

describe("Rename (round 27 #16)", () => {
  it("renames with a reason from the fixed list, and says to what", async () => {
    const user = userEvent.setup();
    const { rename } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.selectOptions(
      screen.getByRole("combobox", { name: /Why the name has to go/ }),
      "Pretends to be someone else",
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(rename).toHaveBeenCalledWith({
      data: {
        userId: "u-ada",
        shown: "ada",
        nameReason: "Pretends to be someone else",
      },
    });
    expect(
      await screen.findByText("Renamed to @runner_4821."),
    ).toBeInTheDocument();
  });

  it("refuses a rename with no reason", async () => {
    const user = userEvent.setup();
    const { rename } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(rename).not.toHaveBeenCalled();
    const said = await screen.findAllByText("Pick why the name has to go.");
    expect(said.length).toBeGreaterThan(0);
  });

  it("tells the operator each outcome", () => {
    expect(renameMessage({ kind: "renamed", username: "runner_0042" })).toBe(
      "Renamed to @runner_0042.",
    );
    expect(renameMessage({ kind: "taken" })).toBe(
      "That placeholder is taken. Press Rename again.",
    );
    expect(renameMessage({ kind: "moved", username: "dunk_runs" })).toBe(
      "The handle changed to @dunk_runs before the rename landed. Nothing was renamed. Look at it, then press Rename again if it still has to go.",
    );
    expect(renameMessage({ kind: "not_found" })).toBe(
      "This runner has no handle to take away.",
    );
  });
});

describe("Close account (D3)", () => {
  it("closes with the reason their notice quotes, and the rule it names", async () => {
    const user = userEvent.setup();
    const { ban } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Spam");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule it breaks/ }),
      "Post spam, advertising or promotion we have not allowed",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(ban).toHaveBeenCalledWith({
      data: {
        userId: "u-ada",
        reason: "Spam",
        rule: "spam",
        seenAt: NOW_S,
      },
    });
  });

  it("rules Under 18 off on each side, then the CSAM option, last (round 39 #76, round 64 #373)", async () => {
    const user = userEvent.setup();
    await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    const select = screen.getByRole("combobox", {
      name: /Which rule it breaks/,
    });
    const [first, second] = select.querySelectorAll("hr");
    expect(select.querySelectorAll("hr")).toHaveLength(2);
    expect(first?.nextElementSibling).toHaveTextContent("Under 18");
    expect(first?.nextElementSibling?.nextElementSibling).toBe(second);
    expect(second?.nextElementSibling).toHaveTextContent(
      "Suspected CSAM (the notice names no rule)",
    );
    expect(second?.nextElementSibling?.nextElementSibling).toBeNull();
  });

  it("says an age closure also deletes, only while Under 18 is picked, and still after a failed submit (round 64 #373)", async () => {
    const user = userEvent.setup();
    const ban = vi
      .fn<Props["ban"]>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await renderDesk({ ban });
    await user.click(screen.getByRole("button", { name: "@ada" }));
    const line =
      "Closing for age also deletes the account on Fri, Dec 4. No link is sent.";
    expect(screen.queryByText(line)).toBeNull();

    const rule = screen.getByRole("combobox", { name: /Which rule it breaks/ });
    await user.selectOptions(rule, "Under 18");
    expect(screen.getByText(line)).toBeInTheDocument();
    // Above the submit.
    expect(
      screen
        .getByText(line)
        .compareDocumentPosition(
          screen.getByRole("button", { name: "Close account" }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.selectOptions(rule, "Suspected CSAM (the notice names no rule)");
    expect(screen.queryByText(line)).toBeNull();
    await user.selectOptions(rule, "Under 18");

    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Says 15");
    await user.click(screen.getByRole("button", { name: "Close account" }));
    expect(ban).toHaveBeenCalledWith({
      data: {
        userId: "u-ada",
        reason: "Says 15",
        rule: "under_18",
        seenAt: NOW_S,
      },
    });
    expect(await screen.findByText("Nothing saved")).toBeInTheDocument();
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("says the account changed when the close wrote nothing, and offers Try again (#1377)", async () => {
    const user = userEvent.setup();
    // As it comes across the wire: a plain object with the code.
    const ban = vi.fn<Props["ban"]>().mockRejectedValue({
      code: "CONTROL_REFUSAL",
      message: "This account changed since the page loaded.",
    });
    await renderDesk({ ban });
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Says 15");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule it breaks/ }),
      "Under 18",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    const cause = await screen.findByText(
      "This account changed since the page loaded.",
    );
    const band = cause.closest("[data-part='failure-band']");
    expect(band).toContainElement(
      screen.getByRole("button", { name: "Try again" }),
    );
    expect(screen.queryByText("Account closed.")).toBeNull();
  });

  it("closes over suspected CSAM naming no rule (C8)", async () => {
    const user = userEvent.setup();
    const { ban } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Closed");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule it breaks/ }),
      "Suspected CSAM (the notice names no rule)",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(ban).toHaveBeenCalledWith({
      data: {
        userId: "u-ada",
        reason: "Closed",
        rule: "suspected_csam",
        seenAt: NOW_S,
      },
    });
  });

  it("refuses to close without a rule, in the schema's words", async () => {
    const user = userEvent.setup();
    const { ban } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Spam");
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(ban).not.toHaveBeenCalled();
    const said = await screen.findAllByText("Pick the rule it breaks.");
    expect(said.length).toBeGreaterThan(0);
  });

  it("treats a rule taken back as nothing chosen", async () => {
    const user = userEvent.setup();
    const { ban } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));
    const rule = screen.getByRole("combobox", { name: /Which rule it breaks/ });

    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Spam");
    await user.selectOptions(rule, "Harass anyone");
    await user.selectOptions(rule, "Not set");
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(ban).not.toHaveBeenCalled();
  });

  it("refuses to close without a reason", async () => {
    const user = userEvent.setup();
    const { ban } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(ban).not.toHaveBeenCalled();
  });

  it("names both empty fields in the summary by their labels (P3-07)", async () => {
    const user = userEvent.setup();
    await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(await screen.findByText("2 fields need a fix.")).toBeInTheDocument();
    expect(screen.getByText(/^Why — /u)).toBeInTheDocument();
    expect(screen.getByText(/^Which rule it breaks — /u)).toBeInTheDocument();
  });

  it("offers a closed account its reason and Reopen instead", async () => {
    const user = userEvent.setup();
    const { unban } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "—" }));

    expect(screen.getByText("Spam accounts")).toBeInTheDocument();
    const closedHeading = screen.getByRole("heading", {
      name: "Account closed",
    });
    expect(closedHeading.firstElementChild).not.toHaveClass("text-hiviz-text");
    expect(closedHeading.closest("section")).toHaveClass("border-hairline");
    expect(
      screen.queryByRole("button", { name: "Close account" }),
    ).not.toBeInTheDocument();
    const reopen = screen.getByRole("button", { name: "Reopen account" });
    // Round 64 #372: beside Send deletion link, the same kind, and neither
    // is the panel's primary.
    expect(reopen).toHaveClass("target", "rounded-pill", "border-hairline");
    expect(reopen).not.toHaveClass("bg-ink");
    await user.click(reopen);

    expect(unban).toHaveBeenCalledWith({
      data: { userId: "u-bo", bannedAt: BO_CLOSED_AT },
    });
  });

  it("says a closed account is still closed when Reopen fails", async () => {
    const user = userEvent.setup();
    const unban = vi
      .fn<Props["unban"]>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await renderDesk({
      unban,
      runners: [{ ...bo, banReason: undefined }],
    });
    await user.click(screen.getByRole("button", { name: "—" }));
    expect(screen.getByText("No reason recorded.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reopen account" }));

    expect(await screen.findByText("Still closed")).toBeInTheDocument();
  });
});

/**
Bo, closed, with the deletion state a case gives, and their panels open.
*/
async function openClosed(overrides: Partial<DeskRunner> = {}) {
  const user = userEvent.setup();
  const props = await renderDesk({ runners: [{ ...bo, ...overrides }] });
  await user.click(screen.getByRole("button", { name: "—" }));
  return { user, ...props };
}

describe("a closed account's deletion (round 64 #372–373)", () => {
  it("offers Send deletion link beside Reopen, the same kind, with nothing sent", async () => {
    await openClosed();
    const send = screen.getByRole("button", { name: "Send deletion link" });
    expect(send).toHaveClass("target", "rounded-pill", "border-hairline");
    expect(send).not.toHaveClass("bg-ink");
    expect(
      screen.getByRole("button", { name: "Reopen account" }),
    ).toBeInTheDocument();
    expect(document.querySelector('[data-part="deletion-status"]')).toBeNull();
  });

  it("asks in place, masked, until a week on, and sends on Send link", async () => {
    const { user, sendLink, router } = await openClosed();
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );

    expect(
      screen.getByText(
        "Send a deletion link to bo•••@example.com? It works once, until Fri, Dec 4. Nothing is deleted unless they use it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen account" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Send deletion link" }),
    ).toBeNull();
    const sendIt = screen.getByRole("button", { name: "Send link" });
    expect(sendIt).toHaveClass("target", "rounded-pill", "bg-ink");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass(
      "target",
      "underline",
    );

    await user.click(sendIt);
    // Held to the closure the page showed (#1406).
    expect(sendLink).toHaveBeenCalledWith({
      data: { userId: "u-bo", bannedAt: BO_CLOSED_AT },
    });
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
  });

  it("hands focus back to the pill on Cancel, and sends nothing", async () => {
    const { user, sendLink } = await openClosed();
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(/^Send a deletion link to/u)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Send deletion link" }),
    ).toHaveFocus();
    expect(sendLink).not.toHaveBeenCalled();
  });

  it("does not take focus to the pill before a Cancel", async () => {
    await openClosed();
    expect(
      screen.getByRole("button", { name: "Send deletion link" }),
    ).not.toHaveFocus();
  });

  it("says NOT SENT on the row when the send fails, still asking", async () => {
    const sendLink = vi
      .fn<Props["sendLink"]>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    await renderDesk({ runners: [bo], sendLink });
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));

    expect(await screen.findByText("Not sent")).toBeInTheDocument();
    expect(screen.getByText(/^Send a deletion link to/u)).toBeInTheDocument();
  });

  it("says NOT SENT and why when the page is behind, and reads it again (#1406)", async () => {
    const sendLink = vi
      .fn<Props["sendLink"]>()
      .mockRejectedValue(changedSinceLoaded());
    const user = userEvent.setup();
    const { router } = await renderDesk({ runners: [bo], sendLink });
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));

    expect(await screen.findByText("Not sent")).toBeInTheDocument();
    expect(
      screen.getByText("This changed since the page loaded."),
    ).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalled();
  });

  it("closes the ask once the page read again shows a link sent, and still says why", async () => {
    const user = userEvent.setup();
    const sendLink = vi
      .fn<Props["sendLink"]>()
      .mockRejectedValue(changedSinceLoaded());
    await renderWithRouter(
      <NextList
        lists={[
          [bo],
          [
            {
              ...bo,
              deletionLink: {
                expiresAt: NOW_S + DAY_S,
                isUsed: false,
                readAt: NOW_S,
              },
            },
          ],
        ]}
        sendLink={sendLink}
      />,
    );
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));
    expect(
      await screen.findByText("This changed since the page loaded."),
    ).toBeInTheDocument();
    // Still offered: the ask stays, for a press that holds the page's read.
    expect(
      screen.getByRole("button", { name: "Send link" }),
    ).toBeInTheDocument();

    // Another operator sent one: the page read again shows it.
    await user.click(screen.getByRole("button", { name: "Next list" }));

    expect(screen.queryByRole("button", { name: "Send link" })).toBeNull();
    expect(screen.queryByText(/^Send a deletion link to/u)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reopen account" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Not sent", { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText("This changed since the page loaded."),
    ).toBeInTheDocument();
  });

  it("puts the send's band away with the ask on Cancel", async () => {
    const user = userEvent.setup();
    const sendLink = vi
      .fn<Props["sendLink"]>()
      .mockRejectedValue(changedSinceLoaded());
    await renderWithRouter(<NextList lists={[[bo]]} sendLink={sendLink} />);
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));
    expect(
      await screen.findByText("This changed since the page loaded."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.getByRole("button", { name: "Send deletion link" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not sent", { exact: true })).toBeNull();
    expect(
      screen.queryByText("This changed since the page loaded."),
    ).toBeNull();
  });

  it("does not read the page again for a send that failed on the way", async () => {
    const sendLink = vi
      .fn<Props["sendLink"]>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    const { router } = await renderDesk({ runners: [bo], sendLink });
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    await user.click(screen.getByRole("button", { name: "Send link" }));

    expect(await screen.findByText("Not sent")).toBeInTheDocument();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("says when a live link went and until when, and offers only Reopen", async () => {
    await openClosed({
      deletionLink: {
        expiresAt: NOW_S + 7 * DAY_S,
        isUsed: false,
        readAt: NOW_S,
      },
    });
    expect(screen.getByText(bracketed("Sent Nov 27"))).toBeInTheDocument();
    expect(
      screen.getByText("The link works until Dec 4. Reopening cancels it."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reopen account" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Send deletion link|Send again/u }),
    ).toBeNull();
  });

  it("says a link in its send window is live until when, and offers only Reopen (#1469)", async () => {
    // Claimed and not yet marked sent: it runs out in 10 minutes, not a
    // week, so it was not sent a week ago.
    await openClosed({
      deletionLink: {
        expiresAt: NOW_S + 10 * 60,
        isUsed: false,
        readAt: NOW_S,
      },
    });
    expect(screen.getByText(bracketed("Live until 12:10"))).toBeInTheDocument();
    expect(
      screen.getByText("Send again after it runs out."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reopen account" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Send deletion link|Send again/u }),
    ).toBeNull();
  });

  it("says a link ran out, and offers Send again, whose ask has a new date", async () => {
    const { user } = await openClosed({
      deletionLink: {
        expiresAt: NOW_S - 2 * DAY_S,
        isUsed: false,
        readAt: NOW_S,
      },
    });
    expect(
      screen.getByText(bracketed("Link expired Nov 25")),
    ).toBeInTheDocument();
    // A bracket and no line under it.
    expect(
      document.querySelector('[data-part="deletion-status"] p'),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Send again" }));
    expect(
      screen.getByText(/It works once, until Fri, Dec 4\./u),
    ).toBeInTheDocument();
  });

  it("starts each closed runner's panel afresh, the ask closed", async () => {
    const dee: DeskRunner = { ...bo, userId: "u-dee", username: "dee" };
    const user = userEvent.setup();
    await renderDesk({ runners: [bo, dee] });
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(
      screen.getByRole("button", { name: "Send deletion link" }),
    );
    expect(screen.getByText(/^Send a deletion link to/u)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "@dee" }));

    expect(screen.queryByText(/^Send a deletion link to/u)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Send deletion link" }),
    ).toBeInTheDocument();
  });

  it("offers no pills once the runner chose deletion, and tags the row", async () => {
    await openClosed({
      deletion: LEAVING,
      deletionLink: {
        expiresAt: NOW_S + 6 * DAY_S,
        isUsed: true,
        readAt: NOW_S,
      },
    });
    expect(screen.getByText(bracketed("Deletes Dec 3"))).toBeInTheDocument();
    expect(
      screen.getByText("The runner confirmed on Nov 26."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen account" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Send deletion link|Send again/u }),
    ).toBeNull();
    expect(screen.getAllByText(bracketed("PENDING DELETE"))).not.toHaveLength(
      0,
    );
  });

  it("offers no pills once the purge started, and says so (#1285)", async () => {
    await openClosed({
      banReason: "Says 15",
      deletion: { ...LEAVING, cause: "under_18", purgeStartedAt: NOW_S },
    });
    expect(screen.getByText("Under 18 · closed Nov 26")).toBeInTheDocument();
    expect(screen.getByText(bracketed("Deletion started"))).toBeInTheDocument();
    expect(
      screen.getByText("It can't be stopped or reopened now."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reopen account" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Send deletion link|Send again/u }),
    ).toBeNull();
  });

  it("says STILL CLOSED and why when Reopen is refused, and reads the page again (#1285)", async () => {
    const unban = vi
      .fn<Props["unban"]>()
      .mockRejectedValue(changedSinceLoaded());
    const user = userEvent.setup();
    const { router } = await renderDesk({
      unban,
      runners: [{ ...bo, deletion: { ...LEAVING, cause: "under_18" } }],
    });
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(screen.getByRole("button", { name: "—" }));
    await user.click(screen.getByRole("button", { name: "Reopen account" }));

    expect(await screen.findByText("Still closed")).toBeInTheDocument();
    expect(
      screen.getByText("This changed since the page loaded."),
    ).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalled();
  });

  it("shows an age closure as Under 18, its deletion, and Reopen only", async () => {
    const { user, unban } = await openClosed({
      banReason: "Says 15",
      deletion: { ...LEAVING, cause: "under_18" },
    });
    expect(screen.getByText("Under 18 · closed Nov 26")).toBeInTheDocument();
    expect(screen.queryByText("Says 15")).toBeNull();
    expect(screen.getByText(bracketed("Deletes Dec 3"))).toBeInTheDocument();
    expect(
      screen.getByText("Reopening before then also cancels the deletion."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Send deletion link|Send again/u }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reopen account" }));
    expect(unban).toHaveBeenCalledWith({
      data: { userId: "u-bo", bannedAt: BO_CLOSED_AT },
    });
  });
});

describe("after an action", () => {
  const cy: DeskRunner = {
    ...ada,
    userId: "u-cy",
    username: "cy",
    email: "cy@example.com",
  };

  it.each([
    [{ kind: "moved", username: "dunk_runs" }, /changed to @dunk_runs/u],
    [{ kind: "taken" }, /That placeholder is taken/u],
  ] as const)(
    "says a rename that did not happen in the control band, under NOT RENAMED (round 38 #60)",
    async (outcome, sentence) => {
      const user = userEvent.setup();
      await renderDesk({
        rename: vi.fn<Props["rename"]>().mockResolvedValue(outcome),
      });
      await user.click(screen.getByRole("button", { name: "@ada" }));

      await user.selectOptions(
        screen.getByRole("combobox", { name: /Why the name has to go/ }),
        "Advertising",
      );
      await user.click(screen.getByRole("button", { name: "Rename" }));

      const band = await waitFor(() => {
        const found = document.querySelector("[data-part='control-failure']");
        expect(found).not.toBeNull();
        return found;
      });
      expect(band).toHaveTextContent(/^Not renamed/u);
      expect(band).toHaveTextContent(sentence);
      // No Try again: the sentence says to press Rename.
      expect(band?.querySelector("button")).toBeNull();
    },
  );

  it("says a runner with no handle as a line, not a band", async () => {
    const user = userEvent.setup();
    await renderDesk({
      rename: vi.fn<Props["rename"]>().mockResolvedValue({ kind: "not_found" }),
    });
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.selectOptions(
      screen.getByRole("combobox", { name: /Why the name has to go/ }),
      "Advertising",
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(
      await screen.findByText("This runner has no handle to take away."),
    ).toBeInTheDocument();
    expect(document.querySelector("[data-part='control-failure']")).toBeNull();
  });

  it("keeps the search in the page rather than submitting the form", async () => {
    await renderDesk();
    const search = screen.getByRole("search");
    expect(fireEvent.submit(search)).toBe(false);
  });

  it("renames, says so, and reloads the page's data", async () => {
    const user = userEvent.setup();
    const { router } = await renderDesk();
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.selectOptions(
      screen.getByRole("combobox", { name: /Why the name has to go/ }),
      "Advertising",
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(await screen.findByText("Rename sent.")).toBeInTheDocument();
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
  });

  it("treats a rename reason taken back as nothing chosen", async () => {
    const user = userEvent.setup();
    const { rename } = await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));
    const picker = screen.getByRole("combobox", {
      name: /Why the name has to go/,
    });

    await user.selectOptions(picker, "Advertising");
    expect(picker).toHaveDisplayValue("Advertising");
    await user.selectOptions(picker, "Not set");
    await user.click(screen.getByRole("button", { name: "Rename" }));

    expect(rename).not.toHaveBeenCalled();
    expect(picker).toHaveDisplayValue("Not set");
  });

  it("says nothing in Rename before it is pressed", async () => {
    const user = userEvent.setup();
    await renderDesk();
    await user.click(screen.getByRole("button", { name: "@ada" }));
    const rename = screen.getByRole("form", { name: "Rename" });
    expect(rename.querySelectorAll("p")).toHaveLength(1);
  });

  it("closes, says so, and reloads the page's data", async () => {
    const user = userEvent.setup();
    const { router } = await renderDesk();
    const invalidate = vi.spyOn(router, "invalidate");
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Spam");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule it breaks/ }),
      "Harass anyone",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(await screen.findByText("Account closed.")).toBeInTheDocument();
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalled();
    });
  });

  it("starts each runner's panels afresh", async () => {
    const user = userEvent.setup();
    await renderDesk({ runners: [ada, cy] });
    await user.click(screen.getByRole("button", { name: "@ada" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Why the name has to go/ }),
      "Advertising",
    );
    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Spam");

    await user.click(screen.getByRole("button", { name: "@cy" }));

    expect(
      screen.getByRole("combobox", { name: /Why the name has to go/ }),
    ).toHaveDisplayValue("Not set");
    expect(screen.getByRole("textbox", { name: /Why/ })).toHaveValue("");
  });
});

/**
An action that never answers, so its pending state stays on screen.
*/
function never(): Promise<never> {
  return new Promise<never>(() => {
    // Never settles.
  });
}

describe("while an action is in flight", () => {
  it("names each pending action", async () => {
    const user = userEvent.setup();
    await renderDesk({ rename: vi.fn(never), ban: vi.fn(never) });
    await user.click(screen.getByRole("button", { name: "@ada" }));

    await user.selectOptions(
      screen.getByRole("combobox", { name: /Why the name has to go/ }),
      "Advertising",
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.type(screen.getByRole("textbox", { name: /Why/ }), "Spam");
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Which rule it breaks/ }),
      "Harass anyone",
    );
    await user.click(screen.getByRole("button", { name: "Close account" }));

    expect(await screen.findByText("Renaming")).toBeInTheDocument();
    expect(await screen.findByText("Closing")).toBeInTheDocument();
  });

  it("names a pending takedown", async () => {
    const user = userEvent.setup();
    render(<Takedown takeDown={vi.fn(never)} />);
    await user.selectOptions(
      screen.getByRole("combobox", { name: /What it is/ }),
      "A photo",
    );
    await user.type(
      screen.getByRole("textbox", { name: /Its id/ }),
      "01HZZZZZZZZZZZZZZZZZZZZZZZ",
    );
    await user.type(screen.getByRole("textbox", { name: /The notice/ }), "x");
    await user.click(screen.getByRole("button", { name: "Take it down" }));
    expect(await screen.findByText("Taking it down")).toBeInTheDocument();
  });

  it("keeps a Desk form in the page, and names only a titled one", () => {
    render(<Takedown takeDown={vi.fn(never)} />);
    const form = document.querySelector("form");
    if (form === null) throw new Error("no form");
    expect(form).not.toHaveAttribute("aria-labelledby");
    expect(fireEvent.submit(form)).toBe(false);
    // Its own layout, held to the column on a wide Desk page (168.3).
    expect(form).toHaveClass("flex", "flex-col", "gap-4", "max-w-column");
  });
});

type TakeDown = Parameters<typeof Takedown>[0]["takeDown"];

const ULID = /^[\dA-HJKMNP-TV-Z]{26}$/u;

/**
Fills the form in for a photo, and presses Take it down.
*/
async function pressTakedown(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(
    screen.getByRole("combobox", { name: /What it is/ }),
    "A photo",
  );
  await user.type(
    screen.getByRole("textbox", { name: /Its id/ }),
    "01HZZZZZZZZZZZZZZZZZZZZZZZ",
  );
  await user.type(
    screen.getByRole("textbox", { name: /The notice/ }),
    "Acme, ref 114",
  );
  await user.click(screen.getByRole("button", { name: "Take it down" }));
}

/**
The key each press sent.
*/
function keysSentBy(takeDown: Mock<TakeDown>): string[] {
  return takeDown.mock.calls.map(([{ data }]) => data.idempotencyKey);
}

/**
What each press sent, apart from the form's key.
*/
function sentBy(takeDown: Mock<TakeDown>) {
  return takeDown.mock.calls.map(([{ data }]) => ({
    subjectType: data.subjectType,
    subjectId: data.subjectId,
    notice: data.notice,
  }));
}

describe("Takedown (SAF-6)", () => {
  it("heads its section with a kicker, like its siblings on Review (G-15)", () => {
    render(<Takedown takeDown={vi.fn()} />);
    const heading = screen.getByRole("heading", { level: 2, name: "Takedown" });
    expect(heading).not.toHaveClass("font-display");
    expect(heading.firstElementChild).toHaveClass("font-mono", "text-mono-xs");
    // Muted, as every section kicker on Review is (R2-DESK-12c).
    expect(heading.firstElementChild).toHaveClass("text-muted");
  });

  it("opens with nothing chosen", () => {
    render(<Takedown takeDown={vi.fn()} />);
    const picker = screen.getByRole("combobox", {
      name: /What it is/,
    });
    expect(picker).toHaveDisplayValue("Not set");
    // The empty option is chosen, not merely shown: a value no option
    // holds leaves nothing selected.
    if (!(picker instanceof HTMLSelectElement))
      throw new TypeError("no select");
    expect(picker.selectedIndex).toBe(0);
    expect(picker.value).toBe("");
  });

  it("takes a named photo down against its notice, and says so", async () => {
    const user = userEvent.setup();
    const takeDown = vi
      .fn<TakeDown>()
      .mockResolvedValue({ outcome: "removed" });
    render(<Takedown takeDown={takeDown} />);

    await user.selectOptions(
      screen.getByRole("combobox", { name: /What it is/ }),
      "A photo",
    );
    await user.type(
      screen.getByRole("textbox", { name: /Its id/ }),
      "01HZZZZZZZZZZZZZZZZZZZZZZZ",
    );
    await user.type(
      screen.getByRole("textbox", { name: /The notice/ }),
      "Acme, ref 114",
    );
    await user.click(screen.getByRole("button", { name: "Take it down" }));

    expect(sentBy(takeDown)).toStrictEqual([
      {
        subjectType: "photo",
        subjectId: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
        notice: "Acme, ref 114",
      },
    ]);
    expect(
      await screen.findByText(takedownMessage("removed")),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Takedown sent.");
    });
  });

  it("says nothing before anything has been submitted", () => {
    const { container } = render(<Takedown takeDown={vi.fn<TakeDown>()} />);

    // Any non-empty initial value for `said` would render this paragraph
    // immediately, which would read as a confirmation nobody asked for.
    expect(container.querySelector("p")).toBeNull();
  });

  it("offers exactly the two subjects, by the words a reviewer reads", () => {
    render(<Takedown takeDown={vi.fn<TakeDown>()} />);

    const select = screen.getByRole("combobox", { name: /What it is/ });
    const options = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toStrictEqual(["Not set", "A photo", "A whole entry"]);
  });

  it("takes a whole entry down too", async () => {
    const user = userEvent.setup();
    const takeDown = vi
      .fn<TakeDown>()
      .mockResolvedValue({ outcome: "removed" });
    render(<Takedown takeDown={takeDown} />);

    await user.selectOptions(
      screen.getByRole("combobox", { name: /What it is/ }),
      "A whole entry",
    );
    await user.type(
      screen.getByRole("textbox", { name: /Its id/ }),
      "01HZZZZZZZZZZZZZZZZZZZZZZZ",
    );
    await user.type(
      screen.getByRole("textbox", { name: /The notice/ }),
      "Acme, ref 114",
    );
    await user.click(screen.getByRole("button", { name: "Take it down" }));

    expect(sentBy(takeDown)).toStrictEqual([
      {
        subjectType: "entry",
        subjectId: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
        notice: "Acme, ref 114",
      },
    ]);
  });

  it("resends a takedown under the key it was first sent with (law 8b)", async () => {
    const user = userEvent.setup();
    const takeDown = vi
      .fn<TakeDown>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ outcome: "already_removed" });
    render(<Takedown takeDown={takeDown} />);
    await pressTakedown(user);

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(
      await screen.findByText(takedownMessage("already_removed")),
    ).toBeInTheDocument();
    // A retry is the same press: the first may have landed with its
    // answer lost, and its key is how the Desk knows.
    const [first, again] = keysSentBy(takeDown);
    expect(first).toMatch(ULID);
    expect(again).toBe(first);
  });

  it("resends the press it saved, key and all, when Try again follows an edit", async () => {
    const user = userEvent.setup();
    const takeDown = vi
      .fn<TakeDown>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ outcome: "already_removed" });
    render(<Takedown takeDown={takeDown} />);
    await pressTakedown(user);
    const again = await screen.findByRole("button", { name: "Try again" });
    await waitFor(() => {
      expect(again).toHaveFocus();
    });
    const id = screen.getByRole("textbox", { name: /Its id/ });
    await user.clear(id);
    await user.type(id, "01HYYYYYYYYYYYYYYYYYYYYYYY");

    await user.click(again);

    await screen.findByText(takedownMessage("already_removed"));
    // The first press may have landed with its answer lost: its copy goes
    // under its own key, never as a fresh press of what it named.
    const [first, retried] = takeDown.mock.calls.map(([{ data }]) => data);
    expect(retried).toStrictEqual(first);
    await user.click(screen.getByRole("button", { name: "Take it down" }));
    await waitFor(() => {
      expect(takeDown).toHaveBeenCalledTimes(3);
    });
    const edited = takeDown.mock.calls.at(2)?.[0].data;
    expect(edited?.subjectId).toBe("01HYYYYYYYYYYYYYYYYYYYYYYY");
    expect(edited?.idempotencyKey).toMatch(ULID);
    expect(edited?.idempotencyKey).not.toBe(first?.idempotencyKey);
  });

  it.each([
    [
      "what it is",
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.selectOptions(
          screen.getByRole("combobox", { name: /What it is/ }),
          "A whole entry",
        );
      },
    ],
    [
      "its id",
      async (user: ReturnType<typeof userEvent.setup>) => {
        const id = screen.getByRole("textbox", { name: /Its id/ });
        await user.clear(id);
        await user.type(id, "01HYYYYYYYYYYYYYYYYYYYYYYY");
      },
    ],
    [
      "the notice",
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.type(
          screen.getByRole("textbox", { name: /The notice/ }),
          ", second copy",
        );
      },
    ],
  ])(
    "sends a fresh key once %s is edited after a failure, so the edit is its own press",
    async (_field, edit) => {
      const user = userEvent.setup();
      const takeDown = vi
        .fn<TakeDown>()
        .mockRejectedValueOnce(new Error("down"))
        .mockResolvedValueOnce({ outcome: "removed" });
      render(<Takedown takeDown={takeDown} />);
      await pressTakedown(user);
      // The failure moves focus to Try again; an edit begun before it has
      // would be typed there.
      const again = await screen.findByRole("button", { name: "Try again" });
      await waitFor(() => {
        expect(again).toHaveFocus();
      });

      await edit(user);
      await user.click(screen.getByRole("button", { name: "Take it down" }));

      await waitFor(() => {
        expect(takeDown).toHaveBeenCalledTimes(2);
      });
      const [first, second] = keysSentBy(takeDown);
      expect(second).toMatch(ULID);
      expect(second).not.toBe(first);
    },
  );

  it("sends a fresh key once the Desk has answered, so the next takedown is its own", async () => {
    const user = userEvent.setup();
    const takeDown = vi
      .fn<TakeDown>()
      .mockResolvedValue({ outcome: "removed" });
    render(<Takedown takeDown={takeDown} />);
    await pressTakedown(user);
    await screen.findByText(takedownMessage("removed"));

    await user.click(screen.getByRole("button", { name: "Take it down" }));

    await waitFor(() => {
      expect(takeDown).toHaveBeenCalledTimes(2);
    });
    const [first, second] = keysSentBy(takeDown);
    expect(second).toMatch(ULID);
    expect(second).not.toBe(first);
  });

  it("refuses an empty form with the schema's sentences, labelled by field", async () => {
    const user = userEvent.setup();
    const takeDown = vi.fn<TakeDown>();
    render(<Takedown takeDown={takeDown} />);

    await user.click(screen.getByRole("button", { name: "Take it down" }));

    expect(takeDown).not.toHaveBeenCalled();
    const said = await screen.findAllByText("Pick a photo or an entry.");
    expect(said.length).toBeGreaterThan(0);
    // Three empty fields fail together, which is exactly when the summary
    // renders and its rows' labels — otherwise unobservable — are shown.
    expect(screen.getByText("3 fields need a fix.")).toBeInTheDocument();
    expect(
      screen.getByText("What it is — Pick a photo or an entry."),
    ).toBeInTheDocument();
    expect(screen.getByText("Its id — not a ULID")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The notice — Say who sent the notice and its reference.",
      ),
    ).toBeInTheDocument();
  });

  it("treats a kind picked and then taken back as nothing chosen", async () => {
    const user = userEvent.setup();
    const takeDown = vi.fn<TakeDown>();
    render(<Takedown takeDown={takeDown} />);
    const picker = screen.getByRole("combobox", { name: /What it is/ });

    await user.selectOptions(picker, "A photo");
    expect(picker).toHaveDisplayValue("A photo");
    await user.selectOptions(picker, "Not set");
    await user.click(screen.getByRole("button", { name: "Take it down" }));

    expect(takeDown).not.toHaveBeenCalled();
    const said = await screen.findAllByText("Pick a photo or an entry.");
    expect(said.length).toBeGreaterThan(0);
    expect(picker).toHaveDisplayValue("Not set");
  });

  it("tells the operator each outcome", () => {
    expect(takedownMessage("removed")).toBe(
      "Taken down. The runner has been told, and the notice is on record.",
    );
    expect(takedownMessage("already_removed")).toBe(
      "Already taken down. Nothing more was sent or recorded.",
    );
    expect(takedownMessage("not_found")).toBe(
      "Nothing has that id. Check it against the notice.",
    );
  });
});

describe("D8 and Takedown: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", async () => {
    carriedSince();
    await renderDesk();
    await userEvent.setup().click(screen.getByRole("button", { name: "@ada" }));
    render(<Takedown takeDown={vi.fn()} />);

    expect(carriedSince()).toEqual(["page"]);
  });
});
