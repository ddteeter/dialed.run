import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import type { DraftRow } from "../../src/modules/closet/drafts/service";
import {
  addEveryFilled,
  addFilledLabel,
  assertDrafted,
  countLine,
  DRAFTS_POLL_MS,
  draftLink,
  draftOf,
  draftOrBack,
  draftsHeading,
  draftsPollMs,
  readLinksLabel,
  rowName,
  severalParts,
  STATE_TAGS,
  subLine,
  tagOf,
  waitingDrafts,
} from "../../src/modules/closet/drafts/view";

function row(
  state: DraftRow["state"],
  values: DraftRow["values"] = {},
): DraftRow {
  return { id: "d1", url: "https://shop.example/p/1", state, values };
}

/**
A draft out of reads, its reads back at `until`.
*/
function waiting(until: number): DraftRow {
  return { ...row("needs-you"), readsBackAt: until };
}

describe("the drafts list's words", () => {
  it("heads the list with its count", () => {
    expect(draftsHeading(1)).toBe("1 draft");
    expect(draftsHeading(5)).toBe("5 drafts");
    expect(draftsHeading(0)).toBe("0 drafts");
  });

  it("names the drafts waiting after the add's way in, and none when there are none", () => {
    expect(severalParts(0)).toStrictEqual(["Paste several links"]);
    expect(severalParts(1)).toStrictEqual(["Paste several links", "1 draft"]);
    expect(severalParts(3)).toStrictEqual(["Paste several links", "3 drafts"]);
  });

  it("counts each state the list holds, in order, and leaves out the rest", () => {
    expect(
      countLine([
        row("needs-you"),
        row("filled"),
        row("reading"),
        row("filled"),
        row("reading"),
      ]),
    ).toStrictEqual(["2 filled", "2 reading", "1 needs you"]);
    expect(countLine([row("reading"), row("needs-you")])).toStrictEqual([
      "1 reading",
      "1 needs you",
    ]);
    expect(countLine([row("filled")])).toStrictEqual(["1 filled"]);
    expect(countLine([])).toStrictEqual([]);
  });

  it("names a row by its read, or its link until then", () => {
    expect(rowName(row("filled", { name: "Merino half-zip" }))).toBe(
      "Merino half-zip",
    );
    expect(rowName(row("reading"))).toBe("https://shop.example/p/1");
  });

  it("says a row's page is being read while it is", () => {
    expect(subLine(row("reading", { brand: "Harrier" }))).toBe(
      "Reading the page",
    );
  });

  it("gives a read row its brand and type, or its category without one", () => {
    expect(
      subLine(
        row("filled", {
          brand: "Harrier",
          category: "top",
          type: "longSleeve",
        }),
      ),
    ).toBe("Harrier · L/S crew");
    expect(
      subLine(row("needs-you", { brand: "Bandit", category: "bottom" })),
    ).toBe("Bandit · Bottom");
    expect(subLine(row("needs-you", { category: "top", type: "tee" }))).toBe(
      "Tee",
    );
    expect(subLine(row("needs-you", { brand: "Bandit" }))).toBe("Bandit");
  });

  it("says a row with nothing read could not be read", () => {
    expect(subLine(row("needs-you"))).toBe("Couldn't read the page");
    expect(subLine(row("needs-you", { name: "Only a name" }))).toBe(
      "Couldn't read the page",
    );
  });

  it("tags each state in 390.4's words, and a draft out of reads in 395.7's", () => {
    expect(STATE_TAGS).toStrictEqual({
      filled: "Filled",
      reading: "[Reading]",
      "needs-you": "Needs you",
      "no-reads": "Link limit reached",
    });
    expect(tagOf(row("filled"))).toBe("filled");
    expect(tagOf(row("reading"))).toBe("reading");
    expect(tagOf(row("needs-you"))).toBe("needs-you");
    expect(tagOf(waiting(1))).toBe("no-reads");
  });

  it("gives a draft out of reads no sub-line: its tag says why", () => {
    expect(subLine(waiting(1))).toBeUndefined();
  });

  it("counts a draft out of reads as needing the runner", () => {
    expect(countLine([waiting(1), row("filled")])).toStrictEqual([
      "1 filled",
      "1 needs you",
    ]);
  });

  it("counts the links a read button will read", () => {
    expect(readLinksLabel(0)).toBe("Read links");
    expect(readLinksLabel(1)).toBe("Read 1 link");
    expect(readLinksLabel(3)).toBe("Read 3 links");
  });

  it("counts the filled pieces on the add-all button", () => {
    expect(addFilledLabel(1)).toBe("Add 1 filled piece");
    expect(addFilledLabel(2)).toBe("Add 2 filled pieces");
  });
});

describe("waitingDrafts", () => {
  it("counts the drafts out of reads, and gives the latest time they come back", () => {
    expect(
      waitingDrafts([waiting(90), row("filled"), waiting(120), waiting(60)]),
    ).toStrictEqual({ count: 3, until: 120 });
  });

  it("gives nothing when no draft waits on its reads", () => {
    expect(waitingDrafts([row("needs-you"), row("reading")])).toBeUndefined();
    expect(waitingDrafts([])).toBeUndefined();
  });
});

describe("draftsPollMs", () => {
  it("asks again every few seconds while a draft is reading, and not otherwise", () => {
    expect(DRAFTS_POLL_MS).toBe(3000);
    const listOf = (drafts: readonly DraftRow[]) => ({
      drafts,
      viewer: { homeZone: undefined },
    });
    const reading = listOf([row("filled"), row("reading")]);
    const done = listOf([row("filled"), row("needs-you")]);
    expect(draftsPollMs(reading)).toBe(3000);
    expect(draftsPollMs(done)).toBe(false);
    expect(draftsPollMs(listOf([]))).toBe(false);
    expect(draftsPollMs(undefined)).toBe(false);
  });
});

describe("addEveryFilled", () => {
  it("asks until none is left, and totals what it added", async () => {
    const runs = [
      { added: 10, remaining: 12 },
      { added: 10, remaining: 2 },
      { added: 2, remaining: 0 },
    ];
    let calls = 0;
    const total = await addEveryFilled(() => {
      const run = runs[calls] ?? { added: 0, remaining: 0 };
      calls += 1;
      return Promise.resolve(run);
    });
    expect(total).toBe(22);
    expect(calls).toBe(3);
  });

  it("stops at a run that added nothing, whatever it says is left", async () => {
    let calls = 0;
    const total = await addEveryFilled(() => {
      calls += 1;
      return Promise.resolve({ added: calls === 1 ? 3 : 0, remaining: 4 });
    });
    expect(total).toBe(3);
    expect(calls).toBe(2);
  });
});

describe("draftOf and assertDrafted", () => {
  it("finds the draft by its id, and nothing for another", () => {
    const one = row("filled");
    const two = { ...row("reading"), id: "d2" };
    expect(draftOf([one, two], "d2")).toBe(two);
    expect(draftOf([one, two], "d9")).toBeUndefined();
  });

  it("lets a draft through, and sends a missing one back to the list", () => {
    expect(() => {
      assertDrafted(row("filled"));
    }).not.toThrow();
    let thrown: unknown;
    try {
      assertDrafted(undefined);
    } catch (error: unknown) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({ options: { to: "/closet/drafts" } });
  });
});

const poll = () => Promise.resolve({ state: "filled" as const, values: {} });

const CHICAGO = { homeZone: "America/Chicago" };

describe("draftLink", () => {
  it("opens a draft with no read as a link that will not be read", () => {
    expect(draftLink(row("needs-you"), poll, CHICAGO)).toStrictEqual({
      state: "unread",
      values: {},
    });
  });

  it("says so when a draft's link is not allowed, read or not (#2292)", () => {
    expect(
      draftLink({ ...row("needs-you"), isLinkDenied: true }, poll, CHICAGO),
    ).toStrictEqual({ state: "unread", values: {}, isDenied: true });
    const read = {
      ...row("needs-you", { name: "Half" }),
      read: { id: "r1", state: "filled" as const },
    };
    expect(
      draftLink({ ...read, isLinkDenied: true }, poll, CHICAGO),
    ).toStrictEqual({
      readId: "r1",
      state: "filled",
      values: { name: "Half" },
      isDenied: true,
    });
    expect(draftLink(read, poll, CHICAGO)).toStrictEqual({
      readId: "r1",
      state: "filled",
      values: { name: "Half" },
    });
  });

  it("opens a NO READS LEFT draft under F's band, with when the reads come back on the runner's clock", () => {
    // 2026-12-02 14:00 UTC is 8:00 AM in Chicago; the reads come back at
    // 8:00 PM there, the same day.
    const now = Date.UTC(2026, 11, 2, 14) / 1000;
    const waiting = { ...row("needs-you"), readsBackAt: now + 12 * 3600 };
    expect(draftLink(waiting, poll, CHICAGO, now)).toStrictEqual({
      state: "unread",
      values: {},
      readsBackAt: "8:00 PM",
    });
    expect(
      draftLink(
        { ...waiting, readsBackAt: now + 22 * 3600 },
        poll,
        CHICAGO,
        now,
      ),
    ).toStrictEqual({
      state: "unread",
      values: {},
      readsBackAt: "6:00 AM tomorrow",
    });
  });

  it("opens a reading draft with its read, its fill and the poll", () => {
    const reading = {
      ...row("reading", { name: "Half" }),
      read: { id: "r1", state: "pending" as const },
    };
    expect(draftLink(reading, poll, CHICAGO)).toStrictEqual({
      readId: "r1",
      state: "pending",
      values: { name: "Half" },
      poll,
    });
  });

  it("opens a read that ended with what it found, and no poll", () => {
    for (const state of ["filled", "missed"] as const) {
      const done = {
        ...row("needs-you", { brand: "Bandit" }),
        read: { id: "r2", state },
      };
      expect(draftLink(done, poll, CHICAGO)).toStrictEqual({
        readId: "r2",
        state,
        values: { brand: "Bandit" },
      });
    }
  });
});

describe("draftOrBack", () => {
  it("gives the draft, or sends a missing one back to the list", () => {
    const one = row("filled");
    expect(draftOrBack([one], one.id)).toBe(one);
    let thrown: unknown;
    try {
      draftOrBack([one], "d9");
    } catch (error: unknown) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);
  });
});
