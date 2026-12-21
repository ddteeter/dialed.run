import { describe, expect, it } from "vitest";
import { z } from "zod";

import { RECIPIENT_ID_MAX } from "../../src/lib/contracts/email";
import { ROW_ID_MAX } from "../../src/lib/ids";
import { LAST_SECOND } from "../../src/lib/sized";
import {
  DEDUPE_KEY_MAX,
  dedupeKeyFor,
  outboxKinds,
  readOutboxRow,
  scheduledOutboxKinds,
  SUMMARY_NAMES_AT_MOST,
} from "../../src/lib/sql/outbox";
import { operatorEmailMessage } from "../../src/modules/ops/outbox/email-message";
import { written } from "../written-message";
import { Uncounted } from "../../src/modules/ops/limits";
import { countedFor } from "../email-receipts";

describe("outboxKinds", () => {
  it("is read from the union, so a new kind is drained without a second list", () => {
    expect(outboxKinds).toStrictEqual([
      "photo_delete",
      "entry_media_delete",
      "import_file_delete",
      "import_file_expire",
      "operator_email",
      "email",
      "product_link",
      "manual_conditions_delete",
    ]);
  });
});

describe("scheduledOutboxKinds", () => {
  it("is the failed import's file, the product link and the operators' mail: every other kind is a fast path's debt", () => {
    // The link a confirmation owes (D-113 Q1) has no fast path at all, and
    // nor has an operator's email (design 232).
    expect(scheduledOutboxKinds).toStrictEqual([
      "import_file_expire",
      "product_link",
      "operator_email",
    ]);
  });
});

/**
A cron's receipt, built on each use (design 283: never at module scope).
*/
function cron(): Uncounted<"cron"> {
  return new Uncounted("cron");
}

describe("operatorEmailMessage (design 232)", () => {
  it("owes an operator's email as its own kind, keyed by its writer", async () => {
    const message = operatorEmailMessage(
      await countedFor("takedown-valve"),
      {
        to: { userId: "op-one" },
        template: { kind: "takedown_valve", perHour: 10 },
      },
      "takedown_valve:1:op-one",
    );

    expect(written(message)).toStrictEqual({
      kind: "operator_email",
      payload: {
        dedupeKey: "takedown_valve:1:op-one",
        email: {
          to: { userId: "op-one" },
          template: { kind: "takedown_valve", perHour: 10 },
        },
      },
    });
    expect(dedupeKeyFor(message)).toBe("takedown_valve:1:op-one");
    expect(
      readOutboxRow("operator_email", JSON.stringify(message.payload)),
    ).toMatchObject({ ok: true });
  });

  it("carries the subject a removal alert is about, and refuses a malformed one (#1836)", () => {
    const email = {
      to: { userId: "op-one" },
      template: { kind: "removal_due", subject: "photo", dueAt: 100 },
    } as const;
    const reported = { subjectType: "photo", subjectId: "p1" } as const;
    const message = operatorEmailMessage(cron(), email, "removal_due:k", {
      reported,
    });
    expect(message.payload).toStrictEqual({
      dedupeKey: "removal_due:k",
      email,
      reported,
    });
    expect(
      readOutboxRow("operator_email", JSON.stringify(message.payload)),
    ).toStrictEqual({ ok: true, message: written(message) });
    for (const bad of [
      { subjectType: "comment", subjectId: "p1" },
      { subjectType: "photo", subjectId: "" },
      { subjectType: "photo" },
    ]) {
      expect(
        readOutboxRow(
          "operator_email",
          JSON.stringify({ ...message.payload, reported: bad }),
        ).ok,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("carries a reminder's removal, which reads back whole, and refuses a malformed one (#1419, law 9)", () => {
    const email = {
      to: { userId: "op-one" },
      template: { kind: "removal_reminder", dueAt: 100 },
    } as const;
    const removal = { kind: "report", id: "q1" } as const;
    const message = operatorEmailMessage(cron(), email, "removal_reminder:k", {
      removal,
    });
    expect(message.payload).toStrictEqual({
      dedupeKey: "removal_reminder:k",
      email,
      removal,
    });
    expect(
      readOutboxRow("operator_email", JSON.stringify(message.payload)),
    ).toStrictEqual({ ok: true, message: written(message) });
    // The opening it was owed for (#1466): an Approve's time, or null.
    // Parsed rather than written: `unicorn/no-null` forbids the literal.
    const never = z.null().parse(JSON.parse("null"));
    for (const approvedAt of [never, 1_800_000_000]) {
      const opened = operatorEmailMessage(cron(), email, "removal_reminder:k", {
        removal: { ...removal, approvedAt },
      });
      expect(
        readOutboxRow("operator_email", JSON.stringify(opened.payload)),
      ).toStrictEqual({ ok: true, message: written(opened) });
    }
    for (const bad of [
      { kind: "photo", id: "q1" },
      { kind: "report", id: "" },
      { kind: "report" },
      { kind: "report", id: "q1", approvedAt: "1800000000" },
      { kind: "report", id: "q1", approvedAt: 1.5 },
    ]) {
      expect(
        readOutboxRow(
          "operator_email",
          JSON.stringify({ ...message.payload, removal: bad }),
        ).ok,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe("a removal reminder summary's requests (#1467, law 9)", () => {
  const summary = {
    to: { userId: "op-one" },
    template: { kind: "removal_reminder_summary", count: 2 },
  } as const;

  it("carries them, which read back whole", () => {
    const message = operatorEmailMessage(
      cron(),
      summary,
      "removal_reminder_summary:k",
      {
        requests: ["r1", "r2"],
      },
    );
    expect(message.payload).toStrictEqual({
      dedupeKey: "removal_reminder_summary:k",
      email: summary,
      requests: ["r1", "r2"],
    });
    expect(
      readOutboxRow("operator_email", JSON.stringify(message.payload)),
    ).toStrictEqual({ ok: true, message: written(message) });
  });

  it("reads a summary without them, as an earlier deploy owed it, and refuses a malformed list", () => {
    const message = operatorEmailMessage(
      cron(),
      summary,
      "removal_reminder_summary:k",
    );
    expect(message.payload).toStrictEqual({
      dedupeKey: "removal_reminder_summary:k",
      email: summary,
    });
    expect(
      readOutboxRow("operator_email", JSON.stringify(message.payload)),
    ).toStrictEqual({ ok: true, message: written(message) });
    for (const bad of [[""], "r1", [1]]) {
      expect(
        readOutboxRow(
          "operator_email",
          JSON.stringify({ ...message.payload, requests: bad }),
        ).ok,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe("dedupeKeyFor", () => {
  it("makes one product link per runner, since one run links them all", () => {
    expect(
      dedupeKeyFor({ kind: "product_link", payload: { userId: "u1" } }),
    ).toBe("u1");
  });

  it("makes one photo debt per runner and garment", () => {
    expect(
      dedupeKeyFor({
        kind: "photo_delete",
        payload: { userId: "u1", itemId: "i1" },
      }),
    ).toBe("u1:i1");
  });

  it("makes one photo debt for all of a runner's garments", () => {
    expect(
      dedupeKeyFor({ kind: "photo_delete", payload: { userId: "u1" } }),
    ).toBe("u1:*");
  });

  it("makes one entry debt per entry, and one for all of a runner's", () => {
    expect(
      dedupeKeyFor({
        kind: "entry_media_delete",
        payload: { userId: "u1", entryId: "e1" },
      }),
    ).toBe("u1:e1");
    expect(
      dedupeKeyFor({ kind: "entry_media_delete", payload: { userId: "u1" } }),
    ).toBe("u1:*");
  });

  it("makes one import debt per object", () => {
    expect(
      dedupeKeyFor({
        kind: "import_file_delete",
        payload: { userId: "u1", key: "imports/u1/i1.gpx" },
      }),
    ).toBe("u1:imports/u1/i1.gpx");
    expect(
      dedupeKeyFor({
        kind: "import_file_expire",
        payload: { userId: "u1", key: "imports/u1/i1.gpx" },
      }),
    ).toBe("u1:imports/u1/i1.gpx");
  });

  it("makes one band debt per runner and run (C1)", () => {
    expect(
      dedupeKeyFor({
        kind: "manual_conditions_delete",
        payload: { userId: "u1", runId: "r1" },
      }),
    ).toBe("u1:r1");
  });
});

const UNKNOWN = {
  ok: false,
  problem: "not a kind and payload this build knows",
};

describe("readOutboxRow", () => {
  it("reads a row this build wrote", () => {
    expect(
      readOutboxRow(
        "photo_delete",
        JSON.stringify({ userId: "u1", itemId: "i1" }),
      ),
    ).toStrictEqual({
      ok: true,
      message: {
        kind: "photo_delete",
        payload: { userId: "u1", itemId: "i1" },
      },
    });
  });

  it("reads a photo debt with and without its garment", () => {
    expect(
      readOutboxRow("photo_delete", JSON.stringify({ userId: "u1" })),
    ).toStrictEqual({
      ok: true,
      message: { kind: "photo_delete", payload: { userId: "u1" } },
    });
    expect(
      readOutboxRow(
        "photo_delete",
        JSON.stringify({ userId: "u1", itemId: "" }),
      ),
    ).toStrictEqual(UNKNOWN);
  });

  it("names a payload that is not JSON, without throwing", () => {
    expect(readOutboxRow("photo_delete", "{not json")).toStrictEqual({
      ok: false,
      problem: "payload is not JSON",
    });
  });

  it("refuses a kind this build does not know", () => {
    expect(
      readOutboxRow(
        "strava_revoke",
        JSON.stringify({ userId: "u1", itemId: "i1" }),
      ),
    ).toStrictEqual(UNKNOWN);
  });

  it("reads an entry debt with and without its entry", () => {
    expect(
      readOutboxRow("entry_media_delete", JSON.stringify({ userId: "u1" })),
    ).toStrictEqual({
      ok: true,
      message: { kind: "entry_media_delete", payload: { userId: "u1" } },
    });
    expect(
      readOutboxRow(
        "entry_media_delete",
        JSON.stringify({ userId: "u1", entryId: "" }),
      ),
    ).toStrictEqual(UNKNOWN);
  });

  it("reads an import debt only under the runner's own prefix", () => {
    expect(
      readOutboxRow(
        "import_file_delete",
        JSON.stringify({ userId: "u1", key: "imports/u1/a.gpx" }),
      ),
    ).toStrictEqual({
      ok: true,
      message: {
        kind: "import_file_delete",
        payload: { userId: "u1", key: "imports/u1/a.gpx" },
      },
    });
    // Another runner's object, or one outside the imports prefix, is a
    // payload this build refuses to act on.
    for (const key of ["imports/u2/a.gpx", "entries/u1/a", "imports/u1"]) {
      expect(
        readOutboxRow(
          "import_file_delete",
          JSON.stringify({ userId: "u1", key }),
        ),
      ).toStrictEqual(UNKNOWN);
    }
    expect(
      readOutboxRow(
        "import_file_delete",
        JSON.stringify({ userId: "", key: "imports//a" }),
      ),
    ).toStrictEqual(UNKNOWN);
  });

  it("reads a failed import's expiry under the same prefix rule", () => {
    expect(
      readOutboxRow(
        "import_file_expire",
        JSON.stringify({ userId: "u1", key: "imports/u1/a.fit" }),
      ),
    ).toStrictEqual({
      ok: true,
      message: {
        kind: "import_file_expire",
        payload: { userId: "u1", key: "imports/u1/a.fit" },
      },
    });
    expect(
      readOutboxRow(
        "import_file_expire",
        JSON.stringify({ userId: "u1", key: "imports/u2/a.fit" }),
      ),
    ).toStrictEqual(UNKNOWN);
  });

  it("reads a band debt only with both its ids (C1)", () => {
    expect(
      readOutboxRow(
        "manual_conditions_delete",
        JSON.stringify({ userId: "u1", runId: "r1" }),
      ),
    ).toStrictEqual({
      ok: true,
      message: {
        kind: "manual_conditions_delete",
        payload: { userId: "u1", runId: "r1" },
      },
    });
    // The run id is the whole of what it deletes, so an empty one is
    // refused rather than handed to a delete.
    for (const payload of [
      { userId: "u1", runId: "" },
      { userId: "", runId: "r1" },
      { userId: "u1" },
    ]) {
      expect(
        readOutboxRow("manual_conditions_delete", JSON.stringify(payload)),
      ).toStrictEqual(UNKNOWN);
    }
  });

  it("reads an email row through the email schema, stripping what it does not name (design 283)", () => {
    const email = {
      to: { userId: "u1" },
      template: { kind: "invite", code: "RUN-1" },
    };
    expect(
      readOutboxRow(
        "email",
        JSON.stringify({
          dedupeKey: "k1",
          email: {
            ...email,
            extra: true,
            template: { ...email.template, extra: 1 },
          },
        }),
      ),
    ).toStrictEqual({
      ok: true,
      message: { kind: "email", payload: { dedupeKey: "k1", email } },
    });
    for (const bad of [
      undefined,
      { ...email, template: { kind: "invite", code: "" } },
      { ...email, to: { address: "not an address" } },
      { to: email.to, template: { kind: "no_such_kind" } },
    ]) {
      expect(
        readOutboxRow("email", JSON.stringify({ dedupeKey: "k1", email: bad })),
      ).toStrictEqual(UNKNOWN);
    }
  });

  it("refuses a payload of the wrong shape, including empty ids", () => {
    expect(
      readOutboxRow("photo_delete", JSON.stringify({ itemId: "i1" })),
    ).toStrictEqual(UNKNOWN);
    expect(
      readOutboxRow(
        "photo_delete",
        JSON.stringify({ userId: "", itemId: "i1" }),
      ),
    ).toStrictEqual(UNKNOWN);
    expect(
      readOutboxRow(
        "photo_delete",
        JSON.stringify({ userId: "u1", itemId: "" }),
      ),
    ).toStrictEqual(UNKNOWN);
  });
});

/**
 * Every field's size (law 9): a row owed by an earlier deploy still
 * reads, so each bound is at or past the most a writer has made.
 */
describe("a row's sizes", () => {
  const id = "u".repeat(ROW_ID_MAX);
  const longId = `${id}u`;
  const key = `imports/${id}/`.padEnd(1024, "a");
  const dedupeKey = "k".repeat(DEDUPE_KEY_MAX);
  const email = {
    to: { userId: id },
    template: {
      kind: "removal_reminder_summary",
      count: SUMMARY_NAMES_AT_MOST,
    },
  };
  const removal = { kind: "request", id, approvedAt: LAST_SECOND };
  const reminder = { userId: id, landedAt: LAST_SECOND, day: "d".repeat(32) };
  const requests = Array.from({ length: SUMMARY_NAMES_AT_MOST }, () => id);

  it.each([
    ["photo_delete", { userId: id, itemId: id }],
    ["entry_media_delete", { userId: id, entryId: id }],
    ["import_file_delete", { userId: id, key }],
    ["import_file_expire", { userId: id, key }],
    ["operator_email", { dedupeKey, removal, requests, email }],
    ["email", { dedupeKey, email, reminder, generation: LAST_SECOND }],
    ["product_link", { userId: id }],
    ["manual_conditions_delete", { userId: id, runId: id }],
  ])(
    "reads the largest %s a writer could have owed, whole",
    (kind, payload) => {
      expect(readOutboxRow(kind, JSON.stringify(payload))).toStrictEqual({
        ok: true,
        message: { kind, payload },
      });
    },
  );

  it("reads an operator's mail owed to the longest id a deploy could have named", () => {
    const userId = "o".repeat(RECIPIENT_ID_MAX);
    const payload = {
      // As a removal's alert names it: the request, then the operator.
      dedupeKey: `removal_requested:${"r".repeat(26)}:${userId}`,
      email: { ...email, to: { userId } },
    };
    expect(
      readOutboxRow("operator_email", JSON.stringify(payload)),
    ).toStrictEqual({ ok: true, message: { kind: "operator_email", payload } });
  });

  it.each([
    ["a runner's id", "photo_delete", { userId: longId }],
    ["a garment's id", "photo_delete", { userId: id, itemId: longId }],
    ["an entry's id", "entry_media_delete", { userId: id, entryId: longId }],
    ["an object's key", "import_file_delete", { userId: id, key: `${key}a` }],
    ["an object's key", "import_file_expire", { userId: id, key: `${key}a` }],
    ["its name", "email", { dedupeKey: `${dedupeKey}k`, email }],
    [
      "its requests",
      "email",
      { dedupeKey, email, requests: [...requests, id] },
    ],
    ["a request's id", "email", { dedupeKey, email, requests: [longId] }],
    [
      "a removal's id",
      "operator_email",
      { dedupeKey, email, removal: { ...removal, id: longId } },
    ],
    [
      "a removal's opening",
      "operator_email",
      {
        dedupeKey,
        email,
        removal: { ...removal, approvedAt: LAST_SECOND + 1 },
      },
    ],
    [
      "a reminder's runner",
      "email",
      { dedupeKey, email, reminder: { ...reminder, userId: longId } },
    ],
    [
      "a reminder's landing",
      "email",
      {
        dedupeKey,
        email,
        reminder: { ...reminder, landedAt: LAST_SECOND + 1 },
      },
    ],
    [
      "a reminder's day",
      "email",
      { dedupeKey, email, reminder: { ...reminder, day: "d".repeat(33) } },
    ],
    [
      "its generation",
      "email",
      { dedupeKey, email, generation: LAST_SECOND + 1 },
    ],
    ["a runner's id", "product_link", { userId: longId }],
    ["a run's id", "manual_conditions_delete", { userId: id, runId: longId }],
  ])("refuses %s one past its size, on a %s", (_what, kind, payload) => {
    expect(readOutboxRow(kind, JSON.stringify(payload)).ok).toBe(false);
  });
});
