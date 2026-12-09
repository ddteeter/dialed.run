import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { QuarantineRecords } from "../../src/modules/safety/takedowns/components/QuarantineRecords";
import type { QuarantineSummary } from "../../src/modules/safety/takedowns/quarantine";
import { drawnText, saidText } from "../modules/spoken-text";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

/**
 * C12: Review's quarantine, and recording a record's NCMEC report, which
 * sets the year it is kept from the report.
 */

const AUG_29_2026 = Date.UTC(2026, 7, 29) / 1000;
const SEP_10_2026 = Date.UTC(2026, 8, 10) / 1000;
const YEAR = 365 * 24 * 60 * 60;
/**
A column D1 left empty, as drizzle reads it back.
*/
const NOT_SET = z.null().parse(JSON.parse("null"));

function held(overrides: Partial<QuarantineSummary> = {}): QuarantineSummary {
  return {
    id: "01JABCDEFGHJKMNPQRSTVWXYZ0",
    subjectType: "photo",
    subjectId: "p1",
    uploaderId: "uploader-1",
    entryId: "e1",
    quarantinedAt: AUG_29_2026,
    retainUntil: AUG_29_2026 + YEAR,
    ncmecReportedAt: NOT_SET,
    ncmecReportId: NOT_SET,
    ...overrides,
  };
}

/**
A call still out: the promise it returns never settles.
*/
function neverSettles(): void {
  // Nothing resolves it.
}

const part = (name: string) =>
  document.querySelector<HTMLElement>(`[data-part='${CSS.escape(name)}']`);

describe("QuarantineRecords", () => {
  type RecordFn = Parameters<typeof QuarantineRecords>[0]["recordReport"];

  it("lists what is held, with its clock, and that it is not yet reported", () => {
    render(
      <QuarantineRecords records={[held()]} total={1} recordReport={vi.fn()} />,
    );

    // #1126: drawn with its dot, said without it.
    const heading = screen.getByRole("heading", { name: "Quarantine, 1" });
    expect(heading).toBeVisible();
    expect(within(heading).getByText("Quarantine · 1")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(part("quarantined-at")?.textContent).toBe("Held Aug 29 2026");
    expect(part("retain-until")?.textContent).toBe("Kept until Aug 29 2027");
    expect(part("ncmec")?.textContent).toBe("[not reported to NCMEC]");
    expect(screen.getByText("Uploader uploader-1")).toBeVisible();
    // The Form Contract's order is a column: the field, the §4a band
    // directly above the action, then the action.
    expect(
      screen
        .getByRole("button", { name: "Record the NCMEC report" })
        .closest("form"),
    ).toHaveClass("flex", "flex-col", "gap-4");
    // Not reported yet: the form's own status region is the only one.
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("says when a record was reported, and its number", () => {
    render(
      <QuarantineRecords
        records={[held({ ncmecReportedAt: SEP_10_2026, ncmecReportId: "42" })]}
        total={1}
        recordReport={vi.fn()}
      />,
    );

    // Round 71 #419: the number is named, drawn after a dot and heard
    // without one.
    expect(drawnText(part("ncmec"))).toBe(
      "[reported to NCMEC Sep 10 2026] · report 42",
    );
    expect(saidText(part("ncmec"))).toBe(
      "reported to NCMEC Sep 10 2026 report number 42",
    );
    // Round 68: a reported record ends at its status line; the form has
    // left the row (P3-03).
    expect(
      screen.queryByRole("textbox", { name: /CyberTipline report number/u }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Record the NCMEC report" }),
    ).toBeNull();
    // Reported before the page loaded: focus stays where the page put it.
    expect(part("ncmec")).not.toHaveFocus();
  });

  it("heads a record as a queue card heads its row (R55·199, R2-DESK-08)", () => {
    render(
      <QuarantineRecords records={[held()]} total={1} recordReport={vi.fn()} />,
    );

    const record = part("quarantine-record");
    expect(record).toHaveClass(
      "rounded-card",
      "border",
      "border-hairline",
      "bg-panel",
      "p-4",
    );
    // Cards 12 apart, as the queue's.
    expect(record?.parentElement).toHaveClass("gap-3");
    const name = part("record-head")?.firstElementChild;
    expect(part("record-name-drawn")?.parentElement).toBe(name);
    expect(part("record-name-drawn")?.textContent).toBe(
      "photo · p1 [Quarantine]",
    );
    expect(name?.lastElementChild).toHaveClass("sr-only");
    expect(name?.lastElementChild?.textContent).toBe("photo · p1 Quarantine");
    expect(name).toHaveClass("font-mono", "text-mono-sm", "text-ink");
    expect(name).not.toHaveClass("text-hiviz-text");
    // A hairline above its form, as above a queue card's bar, edge to
    // edge on a wrapper, since the form keeps to the column (#1137).
    const form = record?.querySelector("form");
    expect(form?.parentElement).toHaveAttribute("data-part", "record-bar");
    expect(form?.parentElement).toHaveClass(
      "-mx-4",
      "border-t",
      "px-4",
      "pt-3",
    );
    expect(form).not.toHaveClass("border-t");
  });

  it("records the report and shows the year it now runs to", async () => {
    const recordReport = vi.fn<RecordFn>().mockResolvedValue({
      outcome: "recorded",
      ncmecReportedAt: SEP_10_2026,
      ncmecReportId: "123456",
      retainUntil: SEP_10_2026 + YEAR,
    });
    render(
      <QuarantineRecords
        records={[held()]}
        total={1}
        recordReport={recordReport}
      />,
    );
    const user = userEvent.setup();

    await user.type(
      screen.getByRole("textbox", { name: /CyberTipline report number/u }),
      " 123456 ",
    );
    await user.click(
      screen.getByRole("button", { name: "Record the NCMEC report" }),
    );

    expect(await screen.findByText("Report recorded.")).toBeInTheDocument();
    expect(recordReport).toHaveBeenCalledWith({
      data: {
        recordId: "01JABCDEFGHJKMNPQRSTVWXYZ0",
        reportId: "123456",
        seenReportedAt: NOT_SET,
        seenReportId: NOT_SET,
      },
    });
    await waitFor(() => {
      expect(drawnText(part("ncmec"))).toBe(
        "[reported to NCMEC Sep 10 2026] · report 123456",
      );
    });
    expect(part("retain-until")?.textContent).toBe("Kept until Sep 10 2027");
    expect(part("quarantined-at")?.textContent).toBe("Held Aug 29 2026");
    // Recorded, the form leaves the row and the status stays.
    expect(
      screen.queryByRole("button", { name: "Record the NCMEC report" }),
    ).toBeNull();
    expect(screen.getByText("Report recorded.")).toBeInTheDocument();
    // The button that had focus has gone, so focus goes to the line that
    // says it was reported, out of the tab order (#1636 A41).
    expect(part("ncmec")).toHaveFocus();
    expect(part("ncmec")).toHaveAttribute("tabindex", "-1");
  });

  it("says it is recording while the call is out", async () => {
    const recordReport = vi
      .fn<RecordFn>()
      .mockReturnValue(new Promise(neverSettles));
    render(
      <QuarantineRecords
        records={[held()]}
        total={1}
        recordReport={recordReport}
      />,
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record the NCMEC report" }));

    expect(
      await screen.findByRole("button", { name: "Recording" }),
    ).toHaveAttribute("aria-busy", "true");
  });

  it("sends no number when none is given", async () => {
    const recordReport = vi.fn<RecordFn>().mockResolvedValue({
      outcome: "recorded",
      ncmecReportedAt: SEP_10_2026,
      ncmecReportId: NOT_SET,
      retainUntil: SEP_10_2026 + YEAR,
    });
    render(
      <QuarantineRecords
        records={[held()]}
        total={1}
        recordReport={recordReport}
      />,
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record the NCMEC report" }));

    await waitFor(() => {
      expect(part("ncmec")?.textContent).toBe(
        "[reported to NCMEC Sep 10 2026]",
      );
    });
    expect(recordReport).toHaveBeenCalledWith({
      data: {
        recordId: "01JABCDEFGHJKMNPQRSTVWXYZ0",
        reportId: undefined,
        seenReportedAt: NOT_SET,
        seenReportId: NOT_SET,
      },
    });
  });

  it("says the record changed since the page loaded when another recording got there first (#1406)", async () => {
    const recordReport = vi
      .fn<RecordFn>()
      .mockRejectedValue(changedSinceLoaded());
    render(
      <QuarantineRecords
        records={[held()]}
        total={1}
        recordReport={recordReport}
      />,
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record the NCMEC report" }));

    expect(
      await screen.findAllByText("This changed since the page loaded."),
    ).not.toHaveLength(0);
    expect(part("ncmec")?.textContent).toBe("[not reported to NCMEC]");
  });

  it("refuses a number that is not one, before the round trip", async () => {
    const recordReport = vi.fn<RecordFn>();
    render(
      <QuarantineRecords
        records={[held()]}
        total={1}
        recordReport={recordReport}
      />,
    );
    const user = userEvent.setup();

    await user.type(
      screen.getByRole("textbox", { name: /CyberTipline report number/u }),
      "12 34",
    );
    await user.click(
      screen.getByRole("button", { name: "Record the NCMEC report" }),
    );

    expect(
      await screen.findAllByText(
        "Paste the report number as NCMEC gave it: letters, digits and dashes, 40 at most.",
      ),
    ).not.toHaveLength(0);
    expect(recordReport).not.toHaveBeenCalled();
    expect(part("ncmec")?.textContent).toBe("[not reported to NCMEC]");
  });

  it("says a purged record is gone, and drops its form", async () => {
    const recordReport = vi
      .fn<RecordFn>()
      .mockResolvedValue({ outcome: "gone" });
    render(
      <QuarantineRecords
        records={[held()]}
        total={1}
        recordReport={recordReport}
      />,
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record the NCMEC report" }));

    expect(
      await screen.findByText("This record is gone: its year was up."),
    ).toBeVisible();
    const row = part("quarantine-record");
    expect(row).not.toBeNull();
    expect(
      within(row ?? document.body).queryByRole("button", {
        name: "Record the NCMEC report",
      }),
    ).toBeNull();
    expect(screen.queryByText("Report recorded.")).toBeNull();
    expect(part("ncmec")?.textContent).toBe("[not reported to NCMEC]");
    // Gone: the record says so in place, with no status region left.
    expect(screen.queryAllByRole("status")).toHaveLength(0);
  });

  it("heads a page that holds only some of the records with how many there are", () => {
    const shown = [held(), held({ id: "01JABCDEFGHJKMNPQRSTVWXYZ1" })];

    render(
      <QuarantineRecords records={shown} total={140} recordReport={vi.fn()} />,
    );

    expect(
      screen.getByRole("heading", { name: "Quarantine, 2 of 140" }),
    ).toBeVisible();
  });

  it("says nothing is held under QUARANTINE · 0, rather than going (round 39 #68)", () => {
    render(<QuarantineRecords records={[]} total={0} recordReport={vi.fn()} />);
    expect(part("quarantine-record")).toBeNull();
    const heading = screen.getByRole("heading", { name: "Quarantine, 0" });
    const empty = screen.getByText("Nothing is in quarantine.");
    expect(empty.tagName).toBe("P");
    expect(empty).toHaveClass("m-0", "text-small", "text-quiet");
    // Under the heading, in reading order.
    expect(
      heading.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("QuarantineRecords: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", () => {
    carriedSince();
    render(
      <QuarantineRecords records={[held()]} total={1} recordReport={vi.fn()} />,
    );

    expect(carriedSince()).toEqual(["page"]);
  });
});
