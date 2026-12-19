import { z } from "zod";
import { describe, expect, it } from "vitest";

import { newUlid } from "../../src/lib/ids";
import {
  garmentMatchActionInput,
  removalDecisionInput,
} from "../../src/modules/safety";
import {
  blockRequesterInput,
  denyDomainPress,
  unblockRequesterInput,
  unblockRunnerInput,
} from "../../src/modules/safety/inputs";
import {
  banUserInput,
  blockRunnerInput,
  denyDomainInput,
  fileReportInput,
  takedownRequestInput,
  undenyDomainInput,
} from "../../src/modules/safety/inputs";
import {
  counterNoticeInput,
  counterNoticeInputFor,
  deletionLinkInput,
  ncmecReportInput,
  keepAccountInput,
  runRemovalsInput,
  releaseHoldsInput,
  reportersInput,
  shownRowSchema,
  takedownConfirmInput,
  unbanUserInput,
} from "../../src/modules/safety/inputs";
import { LAST_SECOND } from "../../src/lib/sized";
import { isoDayOf } from "../../src/lib/contracts/age";
import { HOLD_STATES } from "../../src/lib/contracts/hold-states";
import { PRODUCT_LINK_TOO_LONG } from "../../src/lib/contracts/common";
import { nowSeconds } from "../../src/lib/now";
import { declineReasonField } from "../../src/modules/safety/rules/contracts";
import { BLOCKED_REASON } from "../../src/lib/contracts/takedown";

/**
Not reported yet, as Review shows it: the column's null.
*/
const NOT_YET = z.null().parse(JSON.parse("null"));

/**
 * The trust boundary, and the place this app's error copy lives.
 *
 * Both sides run these schemas (`ui/use-form-submit`'s "one schema, run
 * twice"), so a message here is the sentence a runner reads — which makes
 * the messages worth asserting, not just the accept/reject.
 */

describe("filing a report", () => {
  it("accepts a minimal report", () => {
    const parsed = fileReportInput().parse({
      subjectType: "entry",
      subjectId: "e-1",
      reason: "spam",
    });
    expect(parsed).toMatchObject({ subjectType: "entry", reason: "spam" });
  });

  it("refuses a reason that is not one of the artboard's", () => {
    const result = fileReportInput().safeParse({
      subjectType: "entry",
      subjectId: "e-1",
      reason: "sexual_content",
    });
    expect(result.success).toBe(false);
  });

  it("takes a profile's own reasons for a profile, and W1's for anything else (R55·214)", () => {
    expect(
      fileReportInput().parse({
        subjectType: "profile",
        subjectId: "u-1",
        reason: "impersonation",
        alsoBlock: true,
      }),
    ).toMatchObject({
      subjectType: "profile",
      reason: "impersonation",
      alsoBlock: true,
    });
    // Shared values go either way.
    expect(
      fileReportInput().safeParse({
        subjectType: "profile",
        subjectId: "u-1",
        reason: "spam",
      }).success,
    ).toBe(true);
    // Never across: the Desk would read a sentence nobody was offered.
    for (const [subjectType, reason] of [
      ["profile", "explicit"],
      ["profile", "not_theirs"],
      ["entry", "offensive"],
      ["photo", "impersonation"],
      ["product", "offensive"],
    ]) {
      expect(
        fileReportInput().safeParse({ subjectType, subjectId: "x-1", reason })
          .success,
      ).toBe(false);
    }
    for (const subjectType of ["entry", "photo", "product"]) {
      expect(
        fileReportInput().safeParse({
          subjectType,
          subjectId: "x-1",
          reason: "explicit",
        }).success,
      ).toBe(true);
    }
  });

  it("refuses an empty subject id", () => {
    // An empty id would match no row and quietly file a report about
    // nothing.
    const result = fileReportInput().safeParse({
      subjectType: "entry",
      subjectId: "",
      reason: "spam",
    });
    expect(result.success).toBe(false);
  });

  it("bounds the subject id, since it is not always a ULID", () => {
    // Profile ids come from Better Auth rather than newUlid, so this is a
    // length bound rather than a format — but unbounded would let a
    // report carry a megabyte of text as its subject.
    const result = fileReportInput().safeParse({
      subjectType: "profile",
      subjectId: "x".repeat(65),
      reason: "spam",
    });
    expect(result.success).toBe(false);
  });

  it("makes the note optional, because W1 says a line or two is plenty", () => {
    const parsed = fileReportInput().parse({
      subjectType: "entry",
      subjectId: "e-1",
      reason: "other",
    });
    expect(parsed.note).toBeUndefined();
  });

  it("trims the note", () => {
    const parsed = fileReportInput().parse({
      subjectType: "entry",
      subjectId: "e-1",
      reason: "other",
      note: "  spacing  ",
    });
    expect(parsed.note).toBe("spacing");
  });

  it("caps the note in the runner's own words", () => {
    const result = fileReportInput().safeParse({
      subjectType: "entry",
      subjectId: "e-1",
      reason: "other",
      note: "x".repeat(501),
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "Keep it under 500 characters — a line or two is plenty.",
    );
  });

  it("carries the block choice when it is made", () => {
    const parsed = fileReportInput().parse({
      subjectType: "profile",
      subjectId: "u-1",
      reason: "harassment",
      alsoBlock: true,
    });
    expect(parsed.alsoBlock).toBe(true);
  });
});

describe("blocking", () => {
  // A fixed, well-formed id, so no production call runs while the file is
  // collected (#1844).
  const idempotencyKey = "01JB0CKKEY00000000000000AA";

  it("takes a user id and the press's key", () => {
    expect(blockRunnerInput().parse({ userId: "u-1", idempotencyKey })).toEqual(
      {
        userId: "u-1",
        idempotencyKey,
      },
    );
  });

  it("refuses an empty id, and a press with no key or one that is not a ULID (#1405)", () => {
    for (const press of [
      { userId: "", idempotencyKey },
      { userId: "u-1" },
      { userId: "u-1", idempotencyKey: "not-a-key" },
    ]) {
      expect(blockRunnerInput().safeParse(press).success).toBe(false);
    }
  });

  it("takes an Unblock with the block's time as listed, and refuses one without it", () => {
    expect(
      unblockRunnerInput().parse({ userId: "u-1", blockedAt: 1_800_000_000 }),
    ).toStrictEqual({ userId: "u-1", blockedAt: 1_800_000_000 });
    for (const blockedAt of [undefined, -1, 1.5]) {
      expect(
        unblockRunnerInput().safeParse({ userId: "u-1", blockedAt }).success,
      ).toBe(false);
    }
  });
});

describe("Review's takedown Unblock (#1405)", () => {
  it("takes the key and when its block was made, and refuses it without the time", () => {
    expect(
      unblockRequesterInput().parse({ key: "a@example.com", createdAt: 7 }),
    ).toStrictEqual({ key: "a@example.com", createdAt: 7 });
    expect(
      unblockRequesterInput().safeParse({ key: "a@example.com" }).success,
    ).toBe(false);
  });
});

/**
Whether Block and decline all's press takes a requester's set of `count`.
*/
function isCountTaken(count: number): boolean {
  return blockRequesterInput().safeParse({
    requestId: newUlid(),
    shown: { isConfirmed: false, count, newestAt: 1, readAt: 2 },
  }).success;
}

describe("Block and decline all's press", () => {
  const requestId = "01JB0CKREQ0000000000000000";
  const shown = {
    isConfirmed: true,
    count: 3,
    newestAt: 1_800_000_000,
    readAt: 1_800_000_060,
  };

  it("takes the request and what the page showed of its requester's requests", () => {
    expect(blockRequesterInput().parse({ requestId, shown })).toStrictEqual({
      requestId,
      shown,
    });
    expect(blockRequesterInput().safeParse({ requestId }).success).toBe(false);
    expect(
      blockRequesterInput().safeParse({
        requestId,
        shown: { count: 3, newestAt: 1, readAt: 2 },
      }).success,
    ).toBe(false);
    expect(
      blockRequesterInput().safeParse({
        requestId,
        shown: { isConfirmed: true, count: 3, newestAt: 1 },
      }).success,
    ).toBe(false);
  });

  it("takes a set of one up to a million, and refuses none, a part, or more", () => {
    expect(isCountTaken(1)).toBe(true);
    expect(isCountTaken(1_000_000)).toBe(true);
    expect(isCountTaken(1_000_001)).toBe(false);
    expect(isCountTaken(0)).toBe(false);
    expect(isCountTaken(1.5)).toBe(false);
  });
});

describe("Deny domain's press (#1405)", () => {
  it("takes the form's fields and its key, and refuses it without one", () => {
    const idempotencyKey = newUlid();
    expect(
      denyDomainPress().parse({
        domain: "spam.example",
        reason: "fraud",
        idempotencyKey,
      }),
    ).toStrictEqual({
      domain: "spam.example",
      reason: "fraud",
      idempotencyKey,
    });
    expect(
      denyDomainPress().safeParse({ domain: "spam.example", reason: "fraud" })
        .success,
    ).toBe(false);
  });
});

describe("banning", () => {
  it("requires a reason, unlike a report's note", () => {
    const result = banUserInput().safeParse({ userId: "u-1", reason: "" });
    expect(result.success).toBe(false);
    // A ban is the heaviest thing this app does to a person and the
    // notice quotes this back to them, so "no reason given" is not an
    // acceptable state for it to be in.
    expect(result.error?.issues[0]?.message).toBe(
      "Say why — the ban notice quotes this back to them.",
    );
  });

  it("accepts one, with the rule it breaks and when the page was loaded", () => {
    expect(
      banUserInput().parse({
        userId: "u-1",
        reason: "harassment",
        rule: "harassment",
        seenAt: 1000,
      }),
    ).toStrictEqual({
      userId: "u-1",
      reason: "harassment",
      rule: "harassment",
      seenAt: 1000,
    });
  });

  it.each([undefined, -1, 1.5])(
    "requires a whole, non-negative seenAt, which the close is held to (#1286): %s",
    (seenAt) => {
      expect(
        banUserInput().safeParse({
          userId: "u-1",
          reason: "harassment",
          rule: "harassment",
          seenAt,
        }).success,
      ).toBe(false);
    },
  );

  it("requires the rule, or suspected CSAM (C8, D-145)", () => {
    const result = banUserInput().safeParse({ userId: "u-1", reason: "x" });
    expect(result.error?.issues[0]?.message).toBe("Pick the rule it breaks.");
    expect(
      banUserInput().parse({
        userId: "u-1",
        reason: "x",
        rule: "suspected_csam",
        seenAt: 0,
      }).rule,
    ).toBe("suspected_csam");
  });

  it("caps it, in the reviewer's own words", () => {
    const result = banUserInput().safeParse({
      userId: "u-1",
      reason: "x".repeat(501),
      rule: "spam",
    });
    expect(result.success).toBe(false);
    // Error copy lives in the schema, so the sentence is part of the
    // contract rather than an implementation detail.
    expect(result.error?.issues[0]?.message).toBe(
      "Keep it under 500 characters.",
    );
  });

  it("trims it, so whitespace is not a reason", () => {
    expect(
      banUserInput().safeParse({
        userId: "u-1",
        reason: " ".repeat(3),
        rule: "spam",
      }).success,
    ).toBe(false);
    expect(
      banUserInput().parse({
        userId: "u-1",
        reason: " Spam ",
        rule: "spam",
        seenAt: 0,
      }).reason,
    ).toBe("Spam");
  });
});

/**
A spam.example link exactly this long.
*/
function linkOfLength(length: number): string {
  return `https://spam.example/${"x".repeat(length - 21)}`;
}

describe("denying a domain", () => {
  const why = "counterfeit shop";

  it("accepts a bare host, as typed: denyDomain takes its site once", () => {
    expect(
      denyDomainInput().parse({ domain: " WWW.Spam.Example ", reason: why }),
    ).toStrictEqual({ domain: "WWW.Spam.Example", reason: why });
  });

  it("accepts a whole https link, because that is what a reviewer has pasted", () => {
    const link = "https://www.shop.spam.example/page?x=1";
    expect(denyDomainInput().parse({ domain: link, reason: why }).domain).toBe(
      link,
    );
  });

  it("parses its own output to the same value, as client and server both parse", () => {
    // Were the site taken here, `www.www.example.com` would lose one
    // `www.` on the client and another on the server.
    const once = denyDomainInput().parse({
      domain: "https://www.www.example.com/item",
      reason: why,
    });
    expect(denyDomainInput().parse(once)).toStrictEqual(once);
  });

  it("accepts a link longer than any domain, whose site is short", () => {
    const link = `https://spam.example/${"x".repeat(300)}`;
    expect(
      denyDomainInput().safeParse({ domain: link, reason: why }).success,
    ).toBe(true);
  });

  it("refuses an empty domain, in the reviewer's words", () => {
    const result = denyDomainInput().safeParse({ domain: "  ", reason: why });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Enter a domain.");
  });

  it.each([
    ["two words", "a space"],
    ["spam.example/page", "a path"],
    ["example", "a lone TLD"],
    [["http", "://spam.example/page"].join(""), "an http link"],
  ])("refuses %s (%s), which would be stored as typed", (domain) => {
    const result = denyDomainInput().safeParse({ domain, reason: why });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "That isn't a domain or an https link.",
    );
  });

  it("refuses a site longer than any real domain, and says so", () => {
    const site = `${"x".repeat(250)}.example`;
    const result = denyDomainInput().safeParse({ domain: site, reason: why });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0]?.message).toBe(
      "That is longer than any real domain.",
    );
    expect(
      denyDomainInput().safeParse({
        domain: `${"x".repeat(245)}.example`,
        reason: why,
      }).success,
    ).toBe(true);
  });

  it("holds a pasted link to the product link's cap", () => {
    expect(linkOfLength(2048)).toHaveLength(2048);
    expect(
      denyDomainInput().safeParse({ domain: linkOfLength(2048), reason: why })
        .success,
    ).toBe(true);
    const long = denyDomainInput().safeParse({
      domain: linkOfLength(2049),
      reason: why,
    });
    expect(long.error?.issues[0]?.message).toBe(PRODUCT_LINK_TOO_LONG);
  });

  it("trims what was pasted, because a clipboard carries whitespace", () => {
    // Untrimmed, the stored domain would be " spam.example" and would
    // never match the host of a link anyone actually saved.
    expect(
      denyDomainInput().parse({ domain: "  spam.example  ", reason: why })
        .domain,
    ).toBe("spam.example");
  });

  it("requires a reason (owner, 2026-11-29): the row is the only record of why", () => {
    for (const reason of [undefined, "", " ".repeat(3)]) {
      const result = denyDomainInput().safeParse({
        domain: "spam.example",
        reason,
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toStrictEqual(["reason"]);
    }
    expect(
      denyDomainInput().safeParse({ domain: "spam.example", reason: "  " })
        .error?.issues[0]?.message,
    ).toBe("Say why.");
  });

  it("trims the reason and caps it", () => {
    // Without the cap a reviewer can paste a page into a column the Desk
    // renders inline; without the trim, "   " is a reason.
    expect(
      denyDomainInput().parse({ domain: "spam.example", reason: "  spam  " })
        .reason,
    ).toBe("spam");
    expect(
      denyDomainInput().safeParse({
        domain: "spam.example",
        reason: "x".repeat(500),
      }).success,
    ).toBe(true);
    const long = denyDomainInput().safeParse({
      domain: "spam.example",
      reason: "x".repeat(501),
    });
    expect(long.error?.issues[0]?.message).toBe(
      "Keep it under 500 characters.",
    );
  });
});

describe("undenying a domain", () => {
  it("takes the row as listed: its domain, trimmed, and when it was added", () => {
    expect(
      undenyDomainInput().parse({ domain: " spam.example ", createdAt: 100 }),
    ).toStrictEqual({ domain: "spam.example", createdAt: 100 });
  });

  it("refuses an empty domain, or a row with no time", () => {
    expect(
      undenyDomainInput().safeParse({ domain: " ", createdAt: 100 }).success,
    ).toBe(false);
    expect(
      undenyDomainInput().safeParse({ domain: "spam.example" }).success,
    ).toBe(false);
    expect(
      undenyDomainInput().safeParse({ domain: "spam.example", createdAt: 1.5 })
        .success,
    ).toBe(false);
    expect(
      undenyDomainInput().safeParse({ domain: "spam.example", createdAt: -1 })
        .success,
    ).toBe(false);
    expect(
      undenyDomainInput().safeParse({ domain: "spam.example", createdAt: 0 })
        .success,
    ).toBe(true);
  });
});

describe("a /takedown request on the wire (design 136)", () => {
  const request = {
    email: "sam@example.com",
    signature: "Sam Runner",
    location: "https://dialed.run/feed/entry/x",
    description: "",
    isAttested: true,
    idempotencyKey: "01JTAKEDWNKEY0000000000000",
  };

  it("carries the form and Turnstile's answer, up to its length", () => {
    expect(
      takedownRequestInput().parse({ ...request, turnstileToken: "t" }),
    ).toStrictEqual({ ...request, turnstileToken: "t" });
    expect(takedownRequestInput().parse(request)).toStrictEqual(request);
    expect(
      takedownRequestInput().safeParse({
        ...request,
        turnstileToken: "t".repeat(2048),
      }).success,
    ).toBe(true);
    expect(
      takedownRequestInput().safeParse({
        ...request,
        turnstileToken: "t".repeat(2049),
      }).success,
    ).toBe(false);
  });

  it("refuses what the form would", () => {
    expect(
      takedownRequestInput().safeParse({ ...request, isAttested: false })
        .success,
    ).toBe(false);
  });
});

describe("an operator's decision on a request (design 136)", () => {
  const requestId = "01JREQVEST0000000000000000";
  const shown = { holdState: "held", isConfirmed: false } as const;
  const idempotencyKey = "01JDEC1S1ENKEY000000000000";

  it("takes a removal with no reason, and keeps none it is sent", () => {
    expect(
      removalDecisionInput().parse({
        requestId,
        outcome: "removed",
        shown,
        idempotencyKey,
      }),
    ).toStrictEqual({ requestId, outcome: "removed", shown, idempotencyKey });
    expect(
      removalDecisionInput().parse({
        requestId,
        outcome: "removed",
        reason: "ignored",
        shown,
        idempotencyKey,
      }),
    ).toStrictEqual({ requestId, outcome: "removed", shown, idempotencyKey });
  });

  it("takes a decline only with a reason, trimmed", () => {
    expect(
      removalDecisionInput().parse({
        requestId,
        outcome: "declined",
        reason: "  shoes ",
        shown,
      }),
    ).toStrictEqual({ requestId, outcome: "declined", reason: "shoes", shown });
    expect(
      removalDecisionInput().safeParse({
        requestId,
        outcome: "declined",
        shown,
      }).success,
    ).toBe(false);
  });

  it("refuses Block's own reason as a decline's, padded or not", () => {
    for (const reason of [BLOCKED_REASON, ` ${BLOCKED_REASON} `]) {
      const parsed = removalDecisionInput().safeParse({
        requestId,
        outcome: "declined",
        reason,
        shown,
      });

      expect(parsed.error?.issues[0]?.message).toBe(
        "That is Block's reason. Say why in other words.",
      );
    }
  });

  it("refuses an outcome it does not know, or no request", () => {
    expect(
      removalDecisionInput().safeParse({ requestId, outcome: "maybe", shown })
        .success,
    ).toBe(false);
    expect(
      removalDecisionInput().safeParse({ outcome: "removed", shown }).success,
    ).toBe(false);
    expect(
      removalDecisionInput().safeParse({
        requestId: "x",
        outcome: "removed",
        shown,
      }).success,
    ).toBe(false);
  });

  it("takes what the page showed of the request, none for a link not ours, and refuses a decision without it", () => {
    expect(
      removalDecisionInput().parse({
        requestId,
        outcome: "declined",
        reason: "shoes",
        shown: { isConfirmed: true },
      }),
    ).toStrictEqual({
      requestId,
      outcome: "declined",
      reason: "shoes",
      shown: { isConfirmed: true },
    });
    for (const holdState of HOLD_STATES) {
      expect(
        removalDecisionInput().parse({
          requestId,
          outcome: "removed",
          shown: { holdState, isConfirmed: false },
          idempotencyKey,
        }).shown,
      ).toStrictEqual({ holdState, isConfirmed: false });
    }
    expect(
      removalDecisionInput().safeParse({
        requestId,
        outcome: "removed",
        idempotencyKey,
      }).success,
    ).toBe(false);
    expect(
      removalDecisionInput().safeParse({
        requestId,
        outcome: "declined",
        reason: "shoes",
      }).success,
    ).toBe(false);
    expect(
      removalDecisionInput().safeParse({
        requestId,
        outcome: "removed",
        shown: { holdState: "hidden", isConfirmed: false },
        idempotencyKey,
      }).success,
    ).toBe(false);
    expect(
      removalDecisionInput().safeParse({
        requestId,
        outcome: "removed",
        shown: { holdState: "held" },
        idempotencyKey,
      }).success,
    ).toBe(false);
  });

  it("takes a removal only with its key, and a decline without one", () => {
    expect(
      removalDecisionInput().safeParse({ requestId, outcome: "removed", shown })
        .success,
    ).toBe(false);
    expect(
      removalDecisionInput().safeParse({
        requestId,
        outcome: "removed",
        shown,
        idempotencyKey: "not-a-key",
      }).success,
    ).toBe(false);
    expect(
      removalDecisionInput().parse({
        requestId,
        outcome: "declined",
        reason: "shoes",
        shown,
        idempotencyKey,
      }),
    ).toStrictEqual({ requestId, outcome: "declined", reason: "shoes", shown });
  });
});

function reasonMessages(reason: string): string[] | undefined {
  return declineReasonField()
    .safeParse(reason)
    .error?.issues.map((issue) => issue.message);
}

describe("a decline's reason", () => {
  const messages = reasonMessages;

  it("asks for one, a blank one included", () => {
    expect(messages("")).toStrictEqual(["Say why, for the person who asked."]);
    expect(messages(" ".repeat(3))).toStrictEqual([
      "Say why, for the person who asked.",
    ]);
  });

  it("takes 500 characters and refuses 501", () => {
    expect(messages("a".repeat(500))).toBeUndefined();
    expect(messages("a".repeat(501))).toStrictEqual([
      "Keep it under 500 characters.",
    ]);
  });
});

describe("the run a page asks the removals of (R-140)", () => {
  it("takes the id of a run that does not exist, so the page can say so", () => {
    // `/runs/abc` is malformed and must reach `runOrNotFound`, not die here
    // in the loader's Promise.all beside it.
    expect(runRemovalsInput().parse({ runId: "abc" })).toStrictEqual({
      runId: "abc",
    });
  });

  it("refuses no id, and a `since` that is no time", () => {
    expect(runRemovalsInput().safeParse({ runId: "" }).success).toBe(false);
    expect(
      runRemovalsInput().safeParse({ runId: "abc", since: -1 }).success,
    ).toBe(false);
    expect(
      runRemovalsInput().safeParse({ runId: "abc", since: 1.5 }).success,
    ).toBe(false);
    expect(runRemovalsInput().parse({ runId: "abc", since: 7 }).since).toBe(7);
  });
});

describe("Keep account (D-161 1)", () => {
  it("names the account and the time of the flag the page showed", () => {
    expect(
      keepAccountInput().parse({ userId: "u-ada", flaggedAt: 0 }),
    ).toStrictEqual({ userId: "u-ada", flaggedAt: 0 });
  });

  it("refuses no time, and a time that is no time", () => {
    for (const flaggedAt of [undefined, -1, 1.5, "500"]) {
      expect(
        keepAccountInput().safeParse({ userId: "u-ada", flaggedAt }).success,
      ).toBe(false);
    }
  });
});

describe("the NCMEC report a quarantine records (C12)", () => {
  const recordId = "01JRECRD000000000000000000";
  // Not yet reported, as Review showed it.
  const shown = { recordId, seenReportedAt: NOT_YET, seenReportId: NOT_YET };

  it("takes no report number as none, and an empty one the same", () => {
    expect(ncmecReportInput().parse(shown)).toStrictEqual(shown);
    expect(
      ncmecReportInput().parse({ ...shown, reportId: "  " }),
    ).toStrictEqual({
      ...shown,
      reportId: undefined,
    });
  });

  it("keeps a number as NCMEC gave it, trimmed, up to 40 characters", () => {
    expect(
      ncmecReportInput().parse({ ...shown, reportId: " 123-abc_9 " }),
    ).toStrictEqual({ ...shown, reportId: "123-abc_9" });
    const longest = "9".repeat(40);
    expect(
      ncmecReportInput().parse({ ...shown, reportId: longest }).reportId,
    ).toBe(longest);
  });

  it("takes a pasted number with the spaces around it, up to 200 characters", () => {
    expect(
      ncmecReportInput().parse({
        ...shown,
        reportId: "123-abc_9".padEnd(200, " "),
      }).reportId,
    ).toBe("123-abc_9");
  });

  it("refuses anything else, in words the operator reads", () => {
    for (const reportId of [
      "9".repeat(41),
      "12 34",
      "<b>",
      "123-abc_9".padEnd(201, " "),
    ]) {
      const result = ncmecReportInput().safeParse({ ...shown, reportId });
      expect(result.error?.issues.map((issue) => issue.message)).toStrictEqual([
        "Paste the report number as NCMEC gave it: letters, digits and dashes, 40 at most.",
      ]);
    }
  });

  it("refuses a record id that is not one", () => {
    expect(
      ncmecReportInput().safeParse({ ...shown, recordId: "not-a-ulid" })
        .success,
    ).toBe(false);
  });

  it("takes when Review showed it reported, and refuses a press that says nothing of it (#1406)", () => {
    const reported = {
      recordId,
      seenReportedAt: 1_800_000_000,
      seenReportId: "123-abc",
    };
    expect(ncmecReportInput().parse(reported)).toStrictEqual(reported);
    for (const seenReportedAt of [undefined, -1, 1.5]) {
      expect(
        ncmecReportInput().safeParse({ ...reported, seenReportedAt }).success,
      ).toBe(false);
    }
  });

  it("refuses a press that says nothing of the number shown, or one too long to be one (#1406)", () => {
    for (const seenReportId of [undefined, "9".repeat(41)]) {
      expect(
        ncmecReportInput().safeParse({ ...shown, seenReportId }).success,
      ).toBe(false);
    }
    expect(
      ncmecReportInput().safeParse({ ...shown, seenReportId: "9".repeat(40) })
        .success,
    ).toBe(true);
  });
});

// Read when a test runs, not while the file is collected (#1844).
function today(): string {
  return isoDayOf(nowSeconds());
}

function tomorrow(): string {
  return isoDayOf(nowSeconds() + 24 * 60 * 60);
}

describe("RECEIVED ON (round 39 #73)", () => {
  const holdId = "01JH0D00000000000000000000";

  it("takes today, and refuses a later day or none, asking for a day", () => {
    const receivedToday = today();
    expect(
      counterNoticeInput().parse({ holdId, receivedOn: receivedToday }),
    ).toStrictEqual({ holdId, receivedOn: receivedToday });
    for (const receivedOn of [tomorrow(), "", "2026-13-40"]) {
      expect(
        counterNoticeInput().safeParse({ holdId, receivedOn }).error?.issues[0]
          ?.message,
      ).toBe("Pick today or an earlier day.");
    }
  });

  it("refuses a day before the hide, and takes the hide's own day", () => {
    const hiddenAt = Date.UTC(2026, 9, 21, 18) / 1000;
    const form = counterNoticeInputFor(hiddenAt);
    expect(form.safeParse({ holdId, receivedOn: "2026-10-21" }).success).toBe(
      true,
    );
    const refused = form.safeParse({ holdId, receivedOn: "2026-10-20" });
    expect(refused.error?.issues).toMatchObject([
      {
        path: ["receivedOn"],
        message: "Pick a date on or after it was hidden.",
      },
    ]);
  });
});

describe("garmentMatchActionInput (design 159)", () => {
  const itemId = "01JGARMENT0000000000000000";

  const photoKey = `items/u/${itemId}/01JPH0T0000000000000000000`;

  it("takes a garment's Remove or quarantine with its reason and the photo it was made on", () => {
    for (const action of ["remove", "quarantine"] as const) {
      expect(
        garmentMatchActionInput().parse({
          itemId,
          action,
          reason: "spam",
          photoKey,
        }),
      ).toStrictEqual({ itemId, action, reason: "spam", photoKey });
    }
  });

  it("refuses a decision that names no photo, an empty one or one too long to be a key (#1406)", () => {
    for (const named of [{}, { photoKey: "" }, { photoKey: "k".repeat(257) }]) {
      expect(
        garmentMatchActionInput().safeParse({
          itemId,
          action: "remove",
          reason: "spam",
          ...named,
        }).success,
      ).toBe(false);
    }
    expect(
      garmentMatchActionInput().safeParse({
        itemId,
        action: "remove",
        reason: "spam",
        photoKey: "k".repeat(256),
      }).success,
    ).toBe(true);
  });

  it("refuses an Approve, a missing reason and an id that is not a garment's", () => {
    expect(
      garmentMatchActionInput().safeParse({
        itemId,
        action: "approve",
        photoKey,
      }).success,
    ).toBe(false);
    expect(
      garmentMatchActionInput().safeParse({
        itemId,
        action: "remove",
        photoKey,
      }).error?.issues,
    ).toMatchObject([
      { path: ["reason"], message: "Pick why it's coming down." },
    ]);
    expect(
      garmentMatchActionInput().safeParse({
        itemId: "not-an-id",
        action: "remove",
        reason: "spam",
        photoKey,
      }).success,
    ).toBe(false);
  });
});

describe("releaseHoldsInput (design 164)", () => {
  it("takes a cause and a time in whole seconds from the epoch on", () => {
    expect(
      releaseHoldsInput().parse({ cause: "fingerprint", since: 0 }),
    ).toStrictEqual({ cause: "fingerprint", since: 0 });
  });

  it("refuses a cause that is not one, and a time that is not whole or is negative", () => {
    for (const bad of [
      { cause: "manual", since: 1 },
      { cause: "reports", since: 1.5 },
      { cause: "reports", since: -1 },
    ]) {
      expect(releaseHoldsInput().safeParse(bad).success).toBe(false);
    }
  });
});

describe("opening WHO REPORTED", () => {
  it("takes the row's queue ULID, and nothing else", () => {
    const queueId = newUlid();
    expect(reportersInput().parse({ queueId })).toStrictEqual({ queueId });
  });

  it("refuses no row, or one that is not a ULID", () => {
    // The fold's opening is recorded against this row (D-164): with no
    // row there is nothing to record it against.
    expect(reportersInput().safeParse({}).success).toBe(false);
    expect(reportersInput().safeParse({ queueId: "nope" }).success).toBe(false);
  });
});

describe("a time a page showed, or asks from", () => {
  const userId = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

  it.each([
    [
      "a burst's start",
      (since: number) =>
        releaseHoldsInput().safeParse({ cause: "fingerprint", since }).success,
    ],
    [
      "a run's removals since",
      (since: number) =>
        runRemovalsInput().safeParse({ runId: "abc", since }).success,
    ],
    [
      "a denial's time",
      (createdAt: number) =>
        undenyDomainInput().safeParse({ domain: "spam.example", createdAt })
          .success,
    ],
    [
      "a Reopen's closure",
      (bannedAt: number) =>
        unbanUserInput().safeParse({ userId, bannedAt }).success,
    ],
    [
      "a deletion link's closure",
      (bannedAt: number) =>
        deletionLinkInput().safeParse({ userId, bannedAt }).success,
    ],
    [
      "when a Review row was opened",
      (openedAt: number) =>
        shownRowSchema().safeParse({ openedAt, source: "reports", readAt: 1 })
          .success,
    ],
    [
      "when a Review page was read",
      (readAt: number) =>
        shownRowSchema().safeParse({
          openedAt: NOT_YET,
          source: "reports",
          readAt,
        }).success,
    ],
  ])("%s is no later than the last second a date holds", (_what, takes) => {
    expect(takes(LAST_SECOND)).toBe(true);
    expect(takes(LAST_SECOND + 1)).toBe(false);
  });
});

describe("a confirm link's token on the wire (design 137)", () => {
  it("is 64 hex characters, and nothing longer or shorter", () => {
    const token = "0123456789abcdef".repeat(4);
    expect(takedownConfirmInput().parse({ token })).toStrictEqual({ token });
    for (const bad of [token.slice(1), `${token}0`, token.toUpperCase()]) {
      expect(takedownConfirmInput().safeParse({ token: bad }).success).toBe(
        false,
      );
    }
  });
});
