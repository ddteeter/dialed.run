import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  CopyrightHolds,
  holdState,
} from "../../src/modules/safety/takedowns/components/CopyrightHolds";
import type { CopyrightHoldSummary } from "../../src/modules/safety/takedowns/copyright-holds";
import { isoDayOf } from "../../src/lib/contracts/age";
import { nowSeconds } from "../../src/lib/now";
import { drawnText } from "../modules/spoken-text";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * D-130: Review's copyright holds, and the Desk actions on one —
 * "Counter-notice received", then "Court action filed", then, once the
 * case is over (D-146), "Case over: delete" or "Case over: restore".
 */
type Props = Parameters<typeof CopyrightHolds>[0];
type CounterFn = Props["counterNotice"];
type CourtFn = Props["courtAction"];
type CaseOverFn = Props["caseOverDelete"];

const OCT_23 = Date.UTC(2026, 9, 23) / 1000;
const NOV_10 = Date.UTC(2026, 10, 10) / 1000;
const NOV_22 = Date.UTC(2026, 10, 22) / 1000;
const HOLD_ID = "01JABCDEFGHJKMNPQRSTVWXYZ0";
/**
A column D1 left empty, as drizzle reads it back.
*/
const NOT_SET = z.null().parse(JSON.parse("null"));

function held(
  overrides: Partial<CopyrightHoldSummary> = {},
): CopyrightHoldSummary {
  return {
    id: HOLD_ID,
    subjectType: "photo",
    subjectId: "01M7DVQKMC6T1D7YG821DFJY46",
    ownerId: "runner-1",
    ownerHandle: "owner_7734",
    strikes: 2,
    notice: "it uses someone else's work — Acme, ref 7",
    hiddenAt: OCT_23,
    purgeAt: NOV_22,
    counterNoticeAt: NOT_SET,
    restoreAt: NOT_SET,
    courtActionAt: NOT_SET,
    ...overrides,
  };
}

const part = (name: string) =>
  document.querySelector<HTMLElement>(`[data-part='${CSS.escape(name)}']`);

function renderHolds(
  hold: CopyrightHoldSummary,
  {
    counterNotice = vi.fn<CounterFn>(),
    courtAction = vi.fn<CourtFn>(),
    caseOver = {},
  }: {
    counterNotice?: CounterFn;
    courtAction?: CourtFn;
    caseOver?: Readonly<{ remove?: CaseOverFn; restore?: CaseOverFn }>;
  } = {},
) {
  render(
    <CopyrightHolds
      holds={[hold]}
      counterNotice={counterNotice}
      courtAction={courtAction}
      caseOverDelete={caseOver.remove ?? vi.fn<CaseOverFn>()}
      caseOverRestore={caseOver.restore ?? vi.fn<CaseOverFn>()}
    />,
  );
}

/**
A hold under a litigation hold: counter-notice, then court action.
*/
const inCourt = () =>
  held({ counterNoticeAt: OCT_23, restoreAt: NOV_10, courtActionAt: NOV_10 });

describe("holdState", () => {
  it("says what the sweep will do, and when", () => {
    expect(holdState(held())).toBe("no counter-notice: deleted Nov 22");
    expect(
      holdState(held({ counterNoticeAt: OCT_23, restoreAt: NOV_10 })),
    ).toBe("counter-notice received: back Nov 10");
    expect(
      holdState(
        held({
          counterNoticeAt: OCT_23,
          restoreAt: NOV_10,
          courtActionAt: NOV_10,
        }),
      ),
    ).toBe("court action Nov 10: held until the case is over");
  });
});

describe("CopyrightHolds", () => {
  it("lists a hold with whose it is, their strikes, the notice and its clock", () => {
    renderHolds(held());

    expect(
      screen.getByRole("heading", { name: "Copyright holds, 1" }),
    ).toBeVisible();
    // Drawn with its dot, said with a comma (#1639 A9).
    expect(drawnText(screen.getByRole("heading"))).toContain(
      "Copyright holds · 1",
    );
    // R55·199: the queue's card, round, cards 12 apart (R2-DESK-08).
    expect(part("copyright-hold")).toHaveClass(
      "rounded-card",
      "border",
      "border-hairline",
      "bg-panel",
      "p-4",
    );
    expect(part("copyright-hold")?.parentElement).toHaveClass("gap-3");
    // Its head as a queue row's: kind, short id, @owner and its tag, in
    // ink; the date muted; a hairline under.
    const head = part("record-head");
    expect(head).toHaveClass("border-b", "border-hairline", "pb-3");
    const name = head?.firstElementChild;
    // Drawn with the kind and tag in capitals, and unheard: spans split
    // what a screen reader hears.
    const drawn = part("record-name-drawn");
    expect(drawn?.parentElement).toBe(name);
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn?.textContent).toBe(
      "photo · 01M7…JY46 · @owner_7734 [Copyright hold]",
    );
    expect(drawn?.firstElementChild).toHaveTextContent(/^photo$/u);
    expect(drawn?.firstElementChild).toHaveClass("uppercase");
    expect(drawn?.lastElementChild).toHaveTextContent(/^\[Copyright hold\]$/u);
    expect(drawn?.lastElementChild).toHaveClass("uppercase");
    // Heard as one line, in the words' own case.
    expect(drawn?.nextElementSibling).toHaveClass("sr-only");
    expect(drawn?.nextElementSibling?.childNodes).toHaveLength(1);
    // Its brackets are drawn, not said (D-150), and its dots are said
    // as commas (#1639's glyph check).
    expect(drawn?.nextElementSibling?.textContent).toBe(
      "photo, 01M7…JY46, @owner_7734 Copyright hold",
    );
    expect(name).toHaveClass(
      "min-w-0",
      "truncate",
      "font-mono",
      "text-mono-sm",
      "text-ink",
    );
    expect(name).not.toHaveClass("text-hiviz-text");
    expect(part("hidden-at")?.textContent).toBe("Hidden Oct 23");
    expect(part("hidden-at")).toHaveClass(
      "shrink-0",
      "text-muted",
      "uppercase",
    );
    // The owner is named in the head, so the line says their strikes.
    expect(part("owner")?.textContent).toBe("Strikes 2");
    // A hairline above the bar.
    // A hairline above the bar, edge to edge across the card (#1137).
    expect(part("hold-bar")).toHaveClass(
      "-mx-4",
      "border-t",
      "border-hairline",
      "px-4",
      "pt-3",
    );
    expect(part("notice")?.textContent).toBe(
      "it uses someone else's work — Acme, ref 7",
    );
    expect(part("hold-state")?.textContent).toBe(
      "[no counter-notice: deleted Nov 22]",
    );
    expect(
      screen.getByRole("button", { name: "Counter-notice received" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Court action filed" }),
    ).toBeNull();
    expect(part("hold-said")).toBeNull();
  });

  it("names an owner with no handle by account id, under a head with no @", () => {
    renderHolds(held({ ownerHandle: undefined, subjectId: "p1" }));
    expect(part("record-name-drawn")?.textContent).toBe(
      "photo · p1 [Copyright hold]",
    );
    expect(part("record-name-drawn")?.nextElementSibling?.textContent).toBe(
      "photo, p1 Copyright hold",
    );
    expect(part("owner")?.textContent).toBe("Owner runner-1 · strikes 2");
  });

  it("renders nothing when nothing is held", () => {
    render(
      <CopyrightHolds
        holds={[]}
        counterNotice={vi.fn()}
        courtAction={vi.fn()}
        caseOverDelete={vi.fn()}
        caseOverRestore={vi.fn()}
      />,
    );

    expect(screen.queryByRole("heading")).toBeNull();
    expect(part("copyright-holds")).toBeNull();
  });

  it("records a counter-notice, then offers the court action", async () => {
    const counterNotice = vi.fn<CounterFn>().mockResolvedValue({
      outcome: "recorded",
      counterNoticeAt: OCT_23,
      restoreAt: NOV_10,
    });
    renderHolds(held(), { counterNotice });

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Counter-notice received" }));

    expect(
      await screen.findByText("Counter-notice recorded."),
    ).toBeInTheDocument();
    // RECEIVED ON defaults to today, by the Desk's UTC clock (round 39 #73).
    expect(counterNotice).toHaveBeenCalledWith({
      data: { holdId: HOLD_ID, receivedOn: isoDayOf(nowSeconds()) },
    });
    await waitFor(() => {
      expect(part("hold-state")?.textContent).toBe(
        "[counter-notice received: back Nov 10]",
      );
    });
    expect(
      screen.getByRole("button", { name: "Court action filed" }),
    ).toBeVisible();
    expect(part("hold-said")?.textContent).toBe("Counter-notice recorded.");
    // The answer sits above the next question, not under its buttons (G-22).
    expect(
      part("hold-said")?.compareDocumentPosition(
        screen.getByRole("button", { name: "Court action filed" }),
      ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(part("hold-said")?.previousElementSibling).toBe(
      part("hold-said")?.parentElement?.querySelector(
        "[data-part='hold-state']",
      )?.parentElement,
    );
  });

  it("records a court action, and then offers only the case's end", async () => {
    const courtAction = vi.fn<CourtFn>().mockResolvedValue({
      outcome: "recorded",
      courtActionAt: NOV_10,
    });
    renderHolds(held({ counterNoticeAt: OCT_23, restoreAt: NOV_10 }), {
      counterNotice: vi.fn<CounterFn>(),
      courtAction,
    });

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Court action filed" }));

    expect(
      await screen.findByText(
        "Court action recorded. It stays hidden until the case is over.",
      ),
    ).toBeInTheDocument();
    expect(courtAction).toHaveBeenCalledWith({ data: { holdId: HOLD_ID } });
    await waitFor(() => {
      expect(part("hold-state")?.textContent).toBe(
        "[court action Nov 10: held until the case is over]",
      );
    });
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Case over: delete" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Case over: restore" }),
    ).toBeVisible();
    // The court action's form is gone; the row keeps what it answered.
    expect(part("hold-said")?.textContent).toBe(
      "Court action recorded. It stays hidden until the case is over.",
    );
  });

  it("says why a counter-notice did not land, and changes nothing", async () => {
    const counterNotice = vi
      .fn<CounterFn>()
      .mockResolvedValueOnce({ outcome: "already" })
      .mockResolvedValueOnce({ outcome: "gone" });
    renderHolds(held(), { counterNotice });
    const user = userEvent.setup();
    const button = screen.getByRole("button", {
      name: "Counter-notice received",
    });

    await user.click(button);
    expect(
      await screen.findByText("A counter-notice is already recorded."),
    ).toBeVisible();
    await user.click(button);
    expect(
      await screen.findByText("This hold is settled: put back or deleted."),
    ).toBeVisible();
    expect(screen.queryByText("Counter-notice recorded.")).toBeNull();
    expect(part("hold-state")?.textContent).toBe(
      "[no counter-notice: deleted Nov 22]",
    );
  });

  it("says why a court action did not land", async () => {
    const courtAction = vi
      .fn<CourtFn>()
      .mockResolvedValueOnce({ outcome: "already" })
      .mockResolvedValueOnce({ outcome: "no_counter_notice" })
      .mockResolvedValueOnce({ outcome: "gone" });
    renderHolds(held({ counterNoticeAt: OCT_23, restoreAt: NOV_10 }), {
      counterNotice: vi.fn<CounterFn>(),
      courtAction,
    });
    const user = userEvent.setup();
    const button = screen.getByRole("button", { name: "Court action filed" });

    await user.click(button);
    expect(
      await screen.findByText("A court action is already recorded."),
    ).toBeVisible();
    await user.click(button);
    expect(
      await screen.findByText("Record the counter-notice first."),
    ).toBeVisible();
    await user.click(button);
    expect(
      await screen.findByText("This hold is settled: put back or deleted."),
    ).toBeVisible();
  });

  // The close names the held subject, as the row head does: "It" names
  // nothing once the row has gone (Design 413; owner, 2026-12-09).
  it.each([
    [
      "delete",
      "photo",
      "Case over: delete",
      "Delete it for good? It can't be put back.",
      "Delete it",
      "Case over. The photo is deleted.",
    ],
    [
      "restore",
      "photo",
      "Case over: restore",
      "Put it back where it was?",
      "Put it back",
      "Case over. The photo is back.",
    ],
    [
      "delete",
      "entry",
      "Case over: delete",
      "Delete it for good? It can't be put back.",
      "Delete it",
      "Case over. The entry is deleted.",
    ],
    [
      "restore",
      "entry",
      "Case over: restore",
      "Put it back where it was?",
      "Put it back",
      "Case over. The entry is back.",
    ],
  ] as const)(
    "confirms %s of a held %s in place, then the row leaves the list (round 39 #73)",
    async (which, subject, label, question, yes, sentence) => {
      const act = vi
        .fn<CaseOverFn>()
        .mockResolvedValue({ outcome: "recorded", isWaiting: false });
      renderHolds(
        { ...inCourt(), subjectType: subject },
        {
          counterNotice: vi.fn<CounterFn>(),
          courtAction: vi.fn<CourtFn>(),
          caseOver: {
            [which === "delete" ? "remove" : "restore"]: act,
          },
        },
      );
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: label }));
      // The confirm replaces the pair; nothing is sent until it is answered.
      const confirm = screen.getByRole("alertdialog", { name: question });
      expect(confirm).toHaveTextContent(question);
      // Inside the hold's ruled bar, so no second rule of its own (#1137).
      expect(
        confirm.parentElement?.closest("[data-part='hold-bar']"),
      ).not.toBeNull();
      expect(confirm).not.toHaveClass("border-t");
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      expect(act).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: yes }));

      expect(act).toHaveBeenCalledWith({ data: { holdId: HOLD_ID } });
      await waitFor(() => {
        expect(part("copyright-hold")).toBeNull();
      });
      expect(part("holds-said")?.textContent).toBe(sentence);
      expect(screen.getByRole("status")).toHaveTextContent(sentence);
      // #1123: said by the region, so the drawn line is not said again,
      // and no empty paragraph is left to read.
      expect(part("holds-said")).toHaveAttribute("aria-hidden", "true");
      // The last hold settled: the list goes, and its answer stays under
      // the section's kicker, not loose on the page (G-22).
      const heading = screen.getByRole("heading", {
        name: "Copyright holds, 0",
      });
      expect(heading.nextElementSibling).toBe(part("holds-said"));
      // Heard where it is drawn: the region follows the section, after the
      // kicker and the line it says, not above the heading (#1639 A11).
      expect(
        heading.compareDocumentPosition(screen.getByRole("status")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(part("copyright-holds")?.lastElementChild).toBe(
        screen.getByRole("status"),
      );
      // Drawn once, besides the region.
      expect(
        screen.getAllByText(sentence, { ignore: "[role='status']" }),
      ).toHaveLength(1);
    },
  );

  it("says what a settled row did above the holds still left", async () => {
    const act = vi
      .fn<CaseOverFn>()
      .mockResolvedValue({ outcome: "recorded", isWaiting: false });
    render(
      <CopyrightHolds
        holds={[inCourt(), held({ id: "01JABCDEFGHJKMNPQRSTVWXYZ1" })]}
        counterNotice={vi.fn<CounterFn>()}
        courtAction={vi.fn<CourtFn>()}
        caseOverDelete={act}
        caseOverRestore={vi.fn<CaseOverFn>()}
      />,
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Case over: delete" }));
    await user.click(screen.getByRole("button", { name: "Delete it" }));

    const heading = await screen.findByRole("heading", {
      name: "Copyright holds, 1",
    });
    const said = part("holds-said");
    expect(said?.textContent).toBe("Case over. The photo is deleted.");
    // One hold is left, so the answer sits above the list's kicker.
    expect(
      said === null
        ? 0
        : said.compareDocumentPosition(heading) &
            Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      document.querySelectorAll("[data-part='copyright-hold']"),
    ).toHaveLength(1);
  });

  it.each([
    ["entry", "Case over. The entry is deleted once its photo's hold ends."],
    ["photo", "Case over. The photo is deleted once its entry's hold ends."],
  ] as const)(
    "says a %s's delete waits on the other hold on its kit (#1604)",
    async (subjectType, waiting) => {
      renderHolds(held({ ...inCourt(), subjectType }), {
        counterNotice: vi.fn<CounterFn>(),
        courtAction: vi.fn<CourtFn>(),
        caseOver: {
          remove: vi
            .fn<CaseOverFn>()
            .mockResolvedValue({ outcome: "recorded", isWaiting: true }),
        },
      });
      const user = userEvent.setup();

      await user.click(
        screen.getByRole("button", { name: "Case over: delete" }),
      );
      await user.click(screen.getByRole("button", { name: "Delete it" }));

      await waitFor(() => {
        expect(part("copyright-hold")).toBeNull();
      });
      expect(part("holds-said")?.textContent).toBe(waiting);
      expect(screen.getByRole("status")).toHaveTextContent(waiting);
    },
  );

  it.each([
    ["Case over: delete", "Delete it for good? It can't be put back."],
    ["Case over: restore", "Put it back where it was?"],
  ])(
    "puts the pair back on Not yet, with focus on %s",
    async (label, question) => {
      const act = vi.fn<CaseOverFn>();
      renderHolds(inCourt(), {
        counterNotice: vi.fn<CounterFn>(),
        courtAction: vi.fn<CourtFn>(),
        caseOver: {
          remove: act,
          restore: act,
        },
      });
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: label }));
      expect(screen.getByRole("alertdialog", { name: question })).toBeVisible();
      // The answer, then Not yet, side by side in one bar (round 44).
      const [answer, notYet, ...more] = within(
        screen.getByRole("alertdialog", { name: question }),
      ).getAllByRole("button");
      expect(more).toHaveLength(0);
      expect(notYet).toHaveAccessibleName("Not yet");
      expect(answer?.parentElement).toBe(notYet?.parentElement);
      expect(answer?.parentElement).toHaveClass("flex", "flex-wrap");
      await user.click(screen.getByRole("button", { name: "Not yet" }));

      expect(screen.queryByRole("alertdialog")).toBeNull();
      await waitFor(() => {
        expect(screen.getByRole("button", { name: label })).toHaveFocus();
      });
      expect(screen.getAllByRole("button")).toHaveLength(2);
      expect(act).not.toHaveBeenCalled();
      // Asked again, it confirms again: the pair is the same press.
      await user.click(screen.getByRole("button", { name: label }));
      expect(screen.getByRole("alertdialog", { name: question })).toBeVisible();
      // The way out is the hairline pill beside the chalk one (round 44
      // #105, R59·317).
      expect(screen.getByRole("button", { name: "Not yet" })).toHaveClass(
        "target",
        "rounded-pill",
        "border-hairline",
        "dark:border-hairline-2",
        "bg-transparent",
      );
    },
  );

  it("draws Restore as the bar's one chalk pill and Delete as the outline pill, Restore first, focusing neither (R55·199)", () => {
    renderHolds(inCourt());
    const presses = within(
      document.querySelector<HTMLElement>("[data-part='case-over']") ??
        document.body,
    ).getAllByRole("button");
    expect(presses.map((press) => press.textContent)).toStrictEqual([
      "Case over: restore",
      "Case over: delete",
    ]);
    const [restore, remove] = presses;
    // The Desk has no pink button: its main press is a chalk pill in the
    // ground's ink (round 44 #104), and a bar has one (round 44 #105).
    expect(restore).toHaveClass(
      "target",
      "rounded-pill",
      "bg-ink",
      "text-ground",
    );
    expect(remove).toHaveClass(
      "target",
      "rounded-pill",
      "border-hairline",
      "dark:border-hairline-2",
      "bg-transparent",
    );
    expect(remove).not.toHaveClass("bg-ink");
    for (const press of presses) {
      expect(press).not.toHaveClass("bg-action");
      expect(press).toHaveAttribute("type", "button");
      expect(press).not.toHaveFocus();
    }
  });

  it.each([
    ["Case over: delete", "Delete it"],
    ["Case over: restore", "Put it back"],
  ])("says why %s did not land, and keeps the row", async (label, yes) => {
    const act = vi
      .fn<CaseOverFn>()
      .mockResolvedValueOnce({ outcome: "not_held" })
      .mockResolvedValueOnce({ outcome: "gone" });
    renderHolds(inCourt(), {
      counterNotice: vi.fn<CounterFn>(),
      courtAction: vi.fn<CourtFn>(),
      caseOver: {
        remove: act,
        restore: act,
      },
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: label }));
    const button = screen.getByRole("button", { name: yes });

    await user.click(button);
    expect(
      await screen.findByText("Record the court action first."),
    ).toBeVisible();
    await user.click(button);
    expect(
      await screen.findByText("This hold is settled: put back or deleted."),
    ).toBeVisible();
    expect(part("copyright-hold")).not.toBeNull();
    expect(part("holds-said")).toBeNull();
  });

  it("takes RECEIVED ON, today by default, and sends the day picked", async () => {
    const counterNotice = vi
      .fn<CounterFn>()
      .mockResolvedValue({ outcome: "before_hidden" });
    renderHolds(held(), { counterNotice });
    const field = screen.getByLabelText<HTMLInputElement>("Received on");
    expect(field).toHaveAttribute("type", "date");
    expect(field.value).toBe(isoDayOf(nowSeconds()));
    // A short field, as wide as its date, not the column (P3-02; #759).
    expect(field.closest("[data-part='received-on']")).toHaveClass("w-fit");

    fireEvent.change(field, { target: { value: "2026-10-24" } });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Counter-notice received" }));

    expect(counterNotice).toHaveBeenCalledWith({
      data: { holdId: HOLD_ID, receivedOn: "2026-10-24" },
    });
    // The server holds the hide's line too, and says so in the same words.
    expect(
      await screen.findByText("Pick a date on or after it was hidden."),
    ).toBeVisible();
  });

  // "tomorrow" is read when the test runs, not while the file is collected
  // (#1844).
  it.each([
    ["2026-10-22", "Pick a date on or after it was hidden."],
    ["tomorrow", "Pick today or an earlier day."],
  ])("refuses RECEIVED ON %s, sending nothing", async (day, sentence) => {
    const counterNotice = vi.fn<CounterFn>();
    renderHolds(held(), { counterNotice });

    fireEvent.change(screen.getByLabelText("Received on"), {
      target: {
        value: day === "tomorrow" ? isoDayOf(nowSeconds() + 24 * 60 * 60) : day,
      },
    });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Counter-notice received" }));

    const said = await screen.findAllByText(sentence);
    expect(said.length).toBeGreaterThan(0);
    expect(counterNotice).not.toHaveBeenCalled();
  });

  it("says it is recording while the call is out", async () => {
    const counterNotice = vi.fn<CounterFn>().mockReturnValue(
      new Promise(() => {
        // Never settles.
      }),
    );
    renderHolds(held(), { counterNotice });

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Counter-notice received" }));

    expect(
      await screen.findByRole("button", { name: "Recording" }),
    ).toHaveAttribute("aria-busy", "true");
  });
});

describe("CopyrightHolds: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", () => {
    carriedSince();
    renderHolds(held());

    expect(carriedSince()).toEqual(["page"]);
  });
});
