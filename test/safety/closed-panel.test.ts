import { describe, expect, it } from "vitest";

import {
  DELETION_LINK_TTL_S,
  LINK_SEND_WINDOW_S,
} from "../../src/lib/contracts/garments";
import {
  closedLineOf,
  closedPanelOf,
  closedStatusOf,
  hasClosedActs,
} from "../../src/modules/safety/runners/components/closed-panel";

/**
 * Where a closed account's deletion stands on D8 (round 64 #372–373),
 * read from the row: a deletion first, then the link, at the page's time.
 */

const NOW = Date.UTC(2026, 10, 27, 12) / 1000;
const DAY = 24 * 60 * 60;

describe("closedPanelOf", () => {
  it("offers a link while none was sent, or the one sent was used", () => {
    expect(
      closedPanelOf({ deletion: undefined, deletionLink: undefined }, NOW),
    ).toStrictEqual({ kind: "offer" });
    expect(
      closedPanelOf(
        {
          deletion: undefined,
          deletionLink: { expiresAt: NOW + DAY, isUsed: true, readAt: NOW },
        },
        NOW,
      ),
    ).toStrictEqual({ kind: "offer" });
  });

  it("is sent while more than the send window is left, and expired from the second it runs out", () => {
    const expiresAt = NOW + DAY;
    // Loaded at `at`, the link read in the same second.
    const panelAt = (at: number) =>
      closedPanelOf(
        {
          deletion: undefined,
          deletionLink: { expiresAt, isUsed: false, readAt: at },
        },
        at,
      );
    expect(panelAt(expiresAt - LINK_SEND_WINDOW_S - 1)).toStrictEqual({
      kind: "sent",
      sentAt: expiresAt - DELETION_LINK_TTL_S,
      until: expiresAt,
    });
    expect(panelAt(expiresAt)).toStrictEqual({
      kind: "expired",
      expiredAt: expiresAt,
    });
  });

  it("reads the send window from when the link was read, not the page's earlier time (#1469)", () => {
    // The page's time is taken before its reads; another operator claimed
    // a link 5 seconds into the load, before the link was read.
    const expiresAt = NOW + 5 + LINK_SEND_WINDOW_S;
    expect(
      closedPanelOf(
        {
          deletion: undefined,
          deletionLink: { expiresAt, isUsed: false, readAt: NOW + 6 },
        },
        NOW,
      ),
    ).toStrictEqual({ kind: "live", until: expiresAt });
  });

  it("reads a link that runs out within the send window as live, not as sent a week early (#1469)", () => {
    const panelAt = (expiresAt: number) =>
      closedPanelOf(
        {
          deletion: undefined,
          deletionLink: { expiresAt, isUsed: false, readAt: NOW },
        },
        NOW,
      );
    // Just claimed, or a sent link in its last minutes: either way live.
    expect(panelAt(NOW + LINK_SEND_WINDOW_S)).toStrictEqual({
      kind: "live",
      until: NOW + LINK_SEND_WINDOW_S,
    });
    expect(panelAt(NOW + 1)).toStrictEqual({ kind: "live", until: NOW + 1 });
    // A second past the window: a link that was sent.
    expect(panelAt(NOW + LINK_SEND_WINDOW_S + 1)).toStrictEqual({
      kind: "sent",
      sentAt: NOW + LINK_SEND_WINDOW_S + 1 - DELETION_LINK_TTL_S,
      until: NOW + LINK_SEND_WINDOW_S + 1,
    });
    expect(panelAt(NOW)).toStrictEqual({ kind: "expired", expiredAt: NOW });
  });

  it("reads a deletion over any link: the runner's, or the Desk's for age", () => {
    const deletionLink = { expiresAt: NOW + DAY, isUsed: false, readAt: NOW };
    expect(
      closedPanelOf(
        {
          deletion: {
            requestedAt: NOW,
            purgeAfter: NOW + 7,
            cause: "asked",
            purgeStartedAt: undefined,
          },
          deletionLink,
        },
        NOW,
      ),
    ).toStrictEqual({
      kind: "deleting",
      confirmedAt: NOW,
      purgeAfter: NOW + 7,
    });
    expect(
      closedPanelOf(
        {
          deletion: {
            requestedAt: NOW,
            purgeAfter: NOW + 7,
            cause: "under_18",
            purgeStartedAt: undefined,
          },
          deletionLink,
        },
        NOW,
      ),
    ).toStrictEqual({ kind: "age", closedAt: NOW, purgeAfter: NOW + 7 });
  });

  it("reads a started purge over its cause, and keeps an age closure's day (#1285)", () => {
    const started = {
      requestedAt: NOW,
      purgeAfter: NOW + 7,
      purgeStartedAt: NOW + 8,
    };
    expect(
      closedPanelOf(
        {
          deletion: { ...started, cause: "asked" },
          deletionLink: undefined,
        },
        NOW,
      ),
    ).toStrictEqual({
      kind: "purging",
      closedForAgeAt: undefined,
    });
    expect(
      closedPanelOf(
        {
          deletion: { ...started, cause: "under_18" },
          deletionLink: undefined,
        },
        NOW,
      ),
    ).toStrictEqual({
      kind: "purging",
      closedForAgeAt: NOW,
    });
  });
});

describe("hasClosedActs", () => {
  it("leaves acts while Reopen can still work, and none once it can't", () => {
    expect(hasClosedActs({ kind: "offer" })).toBe(true);
    expect(hasClosedActs({ kind: "sent", sentAt: NOW, until: NOW })).toBe(true);
    expect(hasClosedActs({ kind: "expired", expiredAt: NOW })).toBe(true);
    expect(hasClosedActs({ kind: "live", until: NOW })).toBe(true);
    expect(hasClosedActs({ kind: "age", closedAt: NOW, purgeAfter: NOW })).toBe(
      true,
    );
    expect(
      hasClosedActs({ kind: "deleting", confirmedAt: NOW, purgeAfter: NOW }),
    ).toBe(false);
    expect(
      hasClosedActs({
        kind: "purging",
        closedForAgeAt: undefined,
      }),
    ).toBe(false);
  });
});

describe("closedStatusOf (round 64's words, Desk days in UTC)", () => {
  it("says nothing while nothing is sent", () => {
    expect(closedStatusOf({ kind: "offer" })).toBeUndefined();
  });

  it("says each state's bracket and line", () => {
    expect(
      closedStatusOf({ kind: "sent", sentAt: NOW, until: NOW + 7 * DAY }),
    ).toStrictEqual({
      tag: "Sent Nov 27",
      line: "The link works until Dec 4. Reopening cancels it.",
    });
    // Owner, 2026-12-03 (#1469): a time, in UTC as every Desk time.
    expect(
      closedStatusOf({ kind: "live", until: NOW + LINK_SEND_WINDOW_S }),
    ).toStrictEqual({
      tag: "Live until 12:10",
      line: "Send again after it runs out.",
    });
    expect(
      closedStatusOf({ kind: "expired", expiredAt: NOW + 7 * DAY }),
    ).toStrictEqual({ tag: "Link expired Dec 4", line: undefined });
    expect(
      closedStatusOf({
        kind: "deleting",
        confirmedAt: NOW + DAY,
        purgeAfter: NOW + 8 * DAY,
      }),
    ).toStrictEqual({
      tag: "Deletes Dec 5",
      line: "The runner confirmed on Nov 28.",
    });
    expect(
      closedStatusOf({ kind: "age", closedAt: NOW, purgeAfter: NOW + 7 * DAY }),
    ).toStrictEqual({
      tag: "Deletes Dec 4",
      line: "Reopening before then also cancels the deletion.",
    });
    // Owner, 2026-12-02 (#1285).
    expect(
      closedStatusOf({
        kind: "purging",
        closedForAgeAt: NOW,
      }),
    ).toStrictEqual({
      tag: "Deletion started",
      line: "It can't be stopped or reopened now.",
    });
  });
});

describe("closedLineOf", () => {
  it("says the operator's reason, or that none was recorded, or Under 18 for age", () => {
    expect(closedLineOf({ kind: "offer" }, "Spam")).toBe("Spam");
    expect(closedLineOf({ kind: "offer" })).toBe("No reason recorded.");
    expect(
      closedLineOf({ kind: "age", closedAt: NOW, purgeAfter: NOW }, "Says 15"),
    ).toBe("Under 18 · closed Nov 27");
    // A started purge keeps the age closure's line, and any other's reason.
    expect(
      closedLineOf({ kind: "purging", closedForAgeAt: NOW - DAY }, "Says 15"),
    ).toBe("Under 18 · closed Nov 26");
    expect(
      closedLineOf({ kind: "purging", closedForAgeAt: undefined }, "Spam"),
    ).toBe("Spam");
  });
});
