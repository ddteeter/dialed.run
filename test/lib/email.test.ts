import { describe, expect, it } from "vitest";

import {
  emailPayloadSchema,
  emailRecipientSchema,
  emailTemplateSchema,
  notificationSettingsSchema,
  preferenceFor,
} from "../../src/lib/contracts/email";
import {
  API_TOKEN_NAME_MAX,
  API_TOKENS_HELD_MAX,
} from "../../src/lib/contracts/api-tokens";
import { EMAIL_MAX_LENGTH } from "../../src/lib/contracts/garments";
import { newUlid, ROW_ID_MAX } from "../../src/lib/ids";
import { COUNT_MAX, LAST_SECOND } from "../../src/lib/sized";

/**
 * The email wire format (task 126, ACC-2): every kind's literal discriminant,
 * the protocol regex a link's URL is checked against, and the one place
 * `preferenceFor` reads which switch governs a kind.
 */

describe("emailTemplateSchema", () => {
  it("parses one minimal, valid payload of every kind", () => {
    const link = "https://dialed.run/account/verify?token=t";
    const payloads = [
      { kind: "verify_email", url: link },
      { kind: "existing_account" },
      { kind: "reset_password", url: link },
      { kind: "email_change", url: link, newEmail: "new@example.com" },
      { kind: "access_confirm", url: link },
      { kind: "email_changed", newEmail: "new@example.com" },
      { kind: "run_reminder", landedAt: "6:58 AM", runs: 3 },
      { kind: "content_removed", subject: "photo", reason: "it's spam" },
      { kind: "content_removed", subject: "entry", reason: "it's spam" },
      { kind: "content_removed", subject: "garment", reason: "it's spam" },
      { kind: "account_closed", reason: "spam" },
      { kind: "account_closed", reason: "csam", namesNoReason: true },
      {
        kind: "content_removed",
        subject: "photo",
        reason: "it's spam",
        runDay: "Sat, Aug 29",
      },
      { kind: "account_reopened" },
      { kind: "account_reopened", handle: "maya_runs" },
      { kind: "account_reopened", hasUsername: false },
      { kind: "invite", code: "DIAL-7K2Q-M9XP" },
      { kind: "strava_disconnected" },
      { kind: "deletion_scheduled", day: "Sat, Oct 4" },
      { kind: "deletion_scheduled", day: "Sat, Oct 4", closed: true },
      { kind: "deletion_scheduled", day: "Sat, Oct 4", hasPassword: false },
      { kind: "deletion_link", url: link, until: "Fri, Dec 4" },
      { kind: "deletion_link", url: link, until: "Fri, Dec 4", handle: "ada" },
      { kind: "account_closed_age", day: "Fri, Dec 4" },
      { kind: "account_closed_age", day: "Fri, Dec 4", handle: "ada" },
      { kind: "export_ready", token: "0123456789abcdef0123456789abcdef" },
      {
        kind: "digest",
        day: "Tue Sep 16",
        waiting: 4,
        oldestHours: 3,
        screenerUnfinished: 1,
        bansThisWeek: 2,
      },
      {
        kind: "digest",
        day: "Wed Oct 7",
        waiting: 0,
        screenerUnfinished: 0,
        bansThisWeek: 0,
        gaveUp: 3,
        outboxBehind: 12,
      },
    ];
    for (const payload of payloads) {
      // Parsed back to exactly itself: every field the kind carries is a
      // field its variant declares, so nothing is stripped on the way.
      expect(
        emailTemplateSchema().safeParse(payload),
        JSON.stringify(payload),
      ).toStrictEqual({ success: true, data: payload });
    }
  });

  it("refuses a ban notice with no reason", () => {
    expect(
      emailTemplateSchema().safeParse({ kind: "account_closed", reason: "" })
        .success,
    ).toBe(false);
  });

  it("refuses a deletion link or an age closure with an empty day or handle", () => {
    const link = "https://dialed.run/account/deletion?token=t";
    for (const payload of [
      { kind: "deletion_link", url: link, until: "" },
      { kind: "deletion_link", url: link, until: "Fri, Dec 4", handle: "" },
      {
        kind: "deletion_link",
        url: "javascript:alert(1)",
        until: "Fri, Dec 4",
      },
      { kind: "account_closed_age", day: "" },
      { kind: "account_closed_age", day: "Fri, Dec 4", handle: "" },
      { kind: "account_reopened", hasUsername: true },
      { kind: "deletion_scheduled", day: "Fri, Dec 4", closed: false },
      { kind: "deletion_scheduled", day: "Fri, Dec 4", hasPassword: true },
    ]) {
      expect(
        emailTemplateSchema().safeParse(payload).success,
        JSON.stringify(payload),
      ).toBe(false);
    }
  });

  it("refuses a reopen notice naming an empty handle", () => {
    expect(
      emailTemplateSchema().safeParse({ kind: "account_reopened", handle: "" })
        .success,
    ).toBe(false);
  });

  it("refuses a removal notice with no reason, or about anything but an entry or a photo", () => {
    expect(
      emailTemplateSchema().safeParse({
        kind: "content_removed",
        subject: "photo",
        reason: "",
      }).success,
    ).toBe(false);
    expect(
      emailTemplateSchema().safeParse({
        kind: "content_removed",
        subject: "run",
        reason: "it's spam",
      }).success,
    ).toBe(false);
  });

  it("reads a copyright notice as a removal's cause, and an old row without one (law 9)", () => {
    const removal = { kind: "content_removed", subject: "photo", reason: "x" };
    expect(
      emailTemplateSchema().parse({ ...removal, cause: "copyright_notice" }),
    ).toStrictEqual({ ...removal, cause: "copyright_notice" });
    expect(emailTemplateSchema().parse(removal)).toStrictEqual(removal);
    expect(
      emailTemplateSchema().safeParse({ ...removal, cause: "intimate" })
        .success,
    ).toBe(false);
  });

  it("accepts both http and https, never a look-alike scheme", () => {
    const isOk = isLinkAccepted;
    expect(isOk("https://dialed.run/account/verify")).toBe(true);
    // Not "https only": plain "http" must still be accepted.
    expect(isOk(`${PLAIN_HTTP}://dialed.run/account/verify`)).toBe(true);
    // Not anchored at the start: a scheme that merely *ends* in "http(s)".
    expect(isOk("shttp://dialed.run/account/verify")).toBe(false);
    // Not anchored at the end: a scheme that merely *starts* with "https".
    expect(isOk("httpsx://dialed.run/account/verify")).toBe(false);
    expect(isOk("javascript:alert(1)")).toBe(false);
  });

  it("holds a run_reminder's landedAt and runs to their floors, not a ceiling of one", () => {
    const isOk = isReminderAccepted;

    expect(isOk("6:58 AM", 3)).toBe(true);
    expect(isOk("", 1)).toBe(false);
    expect(isOk("6:58 AM", 0)).toBe(false);
  });
});

describe("emailRecipientSchema", () => {
  it("accepts a bare address, not only a userId", () => {
    expect(
      emailRecipientSchema().safeParse({ address: "a@example.com" }).success,
    ).toBe(true);
    expect(emailRecipientSchema().safeParse({ userId: "u1" }).success).toBe(
      true,
    );
  });

  it("holds an address to the longest one a mail path carries", () => {
    const domain = "@example.com";
    const ofLength = (length: number) => ({
      address: `${"a".repeat(length - domain.length)}${domain}`,
    });
    expect(
      emailRecipientSchema().safeParse(ofLength(EMAIL_MAX_LENGTH)).success,
    ).toBe(true);
    expect(
      emailRecipientSchema().safeParse(ofLength(EMAIL_MAX_LENGTH + 1)).success,
    ).toBe(false);
  });
});

describe("emailPayloadSchema", () => {
  it("round-trips a full payload", () => {
    const payload = {
      to: { address: "a@example.com" },
      template: { kind: "existing_account" as const },
    };
    expect(emailPayloadSchema().parse(payload)).toStrictEqual(payload);
  });
});

describe("preferenceFor", () => {
  it("names run_reminder's switch, and nothing for the rest", () => {
    expect(preferenceFor("run_reminder")).toBe("run_reminder");
    expect(preferenceFor("verify_email")).toBeUndefined();
    expect(preferenceFor("existing_account")).toBeUndefined();
    expect(preferenceFor("reset_password")).toBeUndefined();
    expect(preferenceFor("email_change")).toBeUndefined();
    expect(preferenceFor("email_changed")).toBeUndefined();
    expect(preferenceFor("content_removed")).toBeUndefined();
    expect(preferenceFor("account_closed")).toBeUndefined();
    expect(preferenceFor("export_ready")).toBeUndefined();
  });
});

function isExportTokenAccepted(token: string): boolean {
  return emailTemplateSchema().safeParse({ kind: "export_ready", token })
    .success;
}

describe("export_ready", () => {
  it("carries only a link token: 32 lower-case hex digits", () => {
    expect(isExportTokenAccepted("0123456789abcdef0123456789abcdef")).toBe(
      true,
    );
    expect(isExportTokenAccepted("0123456789ABCDEF0123456789ABCDEF")).toBe(
      false,
    );
    expect(isExportTokenAccepted("0123456789abcdef0123456789abcde")).toBe(
      false,
    );
    expect(isExportTokenAccepted("0123456789abcdef0123456789abcdef0")).toBe(
      false,
    );
  });
});

describe("api_token_created (design 346)", () => {
  const forever = {
    kind: "api_token_created",
    tokenId: "01JTOKEN0000000000000000000",
    name: "Build script",
    scope: "shared_and_public",
    createdAt: "Fri Jan 15, 08:00 UTC",
  };
  const made = { ...forever, expiresOn: "Mon, Mar 1" };

  it("parses back to exactly itself, with or without an expiry", () => {
    expect(emailTemplateSchema().safeParse(made)).toStrictEqual({
      success: true,
      data: made,
    });
    expect(emailTemplateSchema().safeParse(forever)).toStrictEqual({
      success: true,
      data: forever,
    });
  });

  it("takes a name of one to forty characters, as Create does", () => {
    for (const name of ["n", "n".repeat(API_TOKEN_NAME_MAX)]) {
      expect(
        emailTemplateSchema().safeParse({ ...made, name }).success,
        name,
      ).toBe(true);
    }
    expect(
      emailTemplateSchema().safeParse({
        ...made,
        name: "n".repeat(API_TOKEN_NAME_MAX + 1),
      }).success,
    ).toBe(false);
  });

  it("refuses an empty id, name, made time or expiry, and a scope it does not know", () => {
    for (const payload of [
      { ...made, tokenId: "" },
      { ...made, name: "" },
      { ...made, createdAt: "" },
      { ...made, expiresOn: "" },
      { ...made, scope: "public" },
    ]) {
      expect(
        emailTemplateSchema().safeParse(payload).success,
        JSON.stringify(payload),
      ).toBe(false);
    }
  });
});

describe("api_token_link and api_token_created's hasPassword (owner, 2026-12-13)", () => {
  const link = {
    kind: "api_token_link",
    url: "https://dialed.test/account/tokens?link=t",
  };

  it("parses a link back to exactly itself, and refuses one with no web address", () => {
    expect(emailTemplateSchema().safeParse(link)).toStrictEqual({
      success: true,
      data: link,
    });
    for (const url of ["", "javascript:alert(1)", "token.u.s"]) {
      expect(
        emailTemplateSchema().safeParse({ ...link, url }).success,
        url,
      ).toBe(false);
    }
  });

  it("takes hasPassword false alone: an email owed before it was carried says the password's", () => {
    const made = {
      kind: "api_token_created",
      tokenId: "01JTOKEN0000000000000000000",
      name: "Blog",
      scope: "everything",
      createdAt: "Fri Jan 15, 08:00 UTC",
    };
    expect(
      emailTemplateSchema().safeParse({ ...made, hasPassword: false }).success,
    ).toBe(true);
    expect(
      emailTemplateSchema().safeParse({ ...made, hasPassword: true }).success,
    ).toBe(false);
  });

  it("has no switch: a runner who asked for a link gets it", () => {
    expect(preferenceFor("api_token_link")).toBeUndefined();
  });
});

/**
A reset email naming `tokens` as still working.
*/
function reset(tokens: unknown) {
  return {
    kind: "reset_password",
    url: "https://dialed.test/account/reset?token=t",
    tokens,
  };
}

describe("reset_password's tokens (design 346)", () => {
  const working = {
    tokenId: "01J0ABCDEFGHJKMNPQRSTVWXYZ",
    name: "Build script",
    scope: "everything",
    usedOn: "Oct 2",
  };

  it("parses back to exactly itself, a token with or without a last use", () => {
    const unused = {
      tokenId: working.tokenId,
      name: working.name,
      scope: working.scope,
    };
    const sent = reset([working, unused]);
    expect(emailTemplateSchema().safeParse(sent)).toStrictEqual({
      success: true,
      data: sent,
    });
  });

  it("holds the list to the tokens one runner may hold, and each field to its bounds", () => {
    const most = Array.from({ length: API_TOKENS_HELD_MAX }, () => working);
    expect(emailTemplateSchema().safeParse(reset(most)).success).toBe(true);
    expect(
      emailTemplateSchema().safeParse(reset([...most, working])).success,
    ).toBe(false);
    for (const token of [
      { ...working, tokenId: "" },
      { ...working, tokenId: "x".repeat(27) },
      { ...working, name: "" },
      { ...working, name: "n".repeat(API_TOKEN_NAME_MAX + 1) },
      { ...working, scope: "public" },
      { ...working, usedOn: "" },
      { ...working, usedOn: "u".repeat(21) },
      { ...working, value: "drn_x" },
    ]) {
      expect(
        emailTemplateSchema().safeParse(reset([token])).success,
        JSON.stringify(token),
      ).toBe(false);
    }
    for (const token of [
      { ...working, tokenId: "x".repeat(26) },
      { ...working, usedOn: "u".repeat(20) },
    ]) {
      expect(
        emailTemplateSchema().safeParse(reset([token])).success,
        JSON.stringify(token),
      ).toBe(true);
    }
  });
});

/**
Local dev's scheme, which the link schema must accept: `http://localhost`.
*/
const PLAIN_HTTP = ["ht", "tp"].join("");

function isLinkAccepted(url: string): boolean {
  return emailTemplateSchema().safeParse({ kind: "verify_email", url }).success;
}

function isReminderAccepted(landedAt: string, runs: number): boolean {
  return emailTemplateSchema().safeParse({
    kind: "run_reminder",
    landedAt,
    runs,
  }).success;
}

describe("notificationSettingsSchema", () => {
  it("keeps Run reminders · Email's switch, the one field the save carries", () => {
    expect(notificationSettingsSchema.parse({ runReminder: false })).toEqual({
      runReminder: false,
    });
  });

  it("refuses a save without the switch, or with something that isn't on or off", () => {
    expect(notificationSettingsSchema.safeParse({}).success).toBe(false);
    expect(
      notificationSettingsSchema.safeParse({ runReminder: "on" }).success,
    ).toBe(false);
  });
});

/**
 * Every field's size (law 9): an email owed by an earlier deploy still
 * parses, so each bound is at or past the most a writer has made.
 */
describe("an email's sizes", () => {
  const words = "w".repeat(64);
  const reason = "r".repeat(2000);
  const id = "i".repeat(ROW_ID_MAX);
  const link = "https://dialed.run/".padEnd(4096, "a");
  const most = COUNT_MAX;
  const largest: Readonly<Record<string, Record<string, unknown>>> = {
    verify_email: { url: link },
    run_reminder: { landedAt: words, runs: most },
    content_removed: { subject: "entry", reason, runDay: words },
    account_closed: { reason },
    account_reopened: { handle: words },
    invite: { code: words },
    api_token_created: {
      tokenId: id,
      name: "n".repeat(API_TOKEN_NAME_MAX),
      scope: "shared_and_public",
      createdAt: words,
      expiresOn: words,
    },
    deletion_scheduled: { day: words },
    deletion_link: { url: link, until: words, handle: words },
    account_closed_age: { day: words, handle: words },
    removal_due: { subject: "entry", dueAt: LAST_SECOND },
    removal_requested: { dueAt: LAST_SECOND, isOurs: true },
    removal_reminder: { dueAt: LAST_SECOND },
    removal_reminder_summary: { count: most },
    removal_request_received: {
      dueAt: LAST_SECOND,
      isHidden: true,
      confirmRequestId: id,
      confirmToken: "t".repeat(128),
      about: { kind: "kit", entryId: "01J0ABCDEFGHJKMNPQRSTVWXYZ" },
    },
    takedown_valve: {
      perHour: most,
      count: most,
      hideLimit: most,
      emailLimit: most,
    },
    removal_request_decided: { outcome: "declined", reason },
    digest: {
      day: words,
      waiting: most,
      oldestHours: most,
      screenerUnfinished: most,
      bansThisWeek: most,
      gaveUp: most,
      outboxBehind: most,
    },
  };

  function largestOf(kind: string): Record<string, unknown> {
    return { kind, ...largest[kind] };
  }

  it.each(Object.keys(largest))(
    "parses the largest %s a writer could have owed, to exactly itself",
    (kind) => {
      const payload = largestOf(kind);
      expect(emailTemplateSchema().safeParse(payload)).toStrictEqual({
        success: true,
        data: payload,
      });
    },
  );

  it.each([
    ["verify_email", "url"],
    ["run_reminder", "landedAt"],
    ["run_reminder", "runs"],
    ["content_removed", "reason"],
    ["content_removed", "runDay"],
    ["account_closed", "reason"],
    ["account_reopened", "handle"],
    ["invite", "code"],
    ["api_token_created", "tokenId"],
    ["api_token_created", "createdAt"],
    ["api_token_created", "expiresOn"],
    ["deletion_scheduled", "day"],
    ["deletion_link", "url"],
    ["deletion_link", "until"],
    ["deletion_link", "handle"],
    ["account_closed_age", "day"],
    ["account_closed_age", "handle"],
    ["removal_due", "dueAt"],
    ["removal_requested", "dueAt"],
    ["removal_reminder", "dueAt"],
    ["removal_reminder_summary", "count"],
    ["removal_request_received", "dueAt"],
    ["removal_request_received", "confirmRequestId"],
    ["removal_request_received", "confirmToken"],
    ["takedown_valve", "perHour"],
    ["takedown_valve", "count"],
    ["takedown_valve", "hideLimit"],
    ["takedown_valve", "emailLimit"],
    ["removal_request_decided", "reason"],
    ["digest", "day"],
    ["digest", "waiting"],
    ["digest", "oldestHours"],
    ["digest", "screenerUnfinished"],
    ["digest", "bansThisWeek"],
    ["digest", "gaveUp"],
    ["digest", "outboxBehind"],
  ])("refuses a %s whose %s is one past its size", (kind, field) => {
    const payload = largestOf(kind);
    const held = payload[field];
    const past = typeof held === "string" ? `${held}a` : Number(held) + 1;
    expect(
      emailTemplateSchema().safeParse({ ...payload, [field]: past }).success,
    ).toBe(false);
  });

  it("refuses a receipt about a kit whose id is longer than an id", () => {
    const payload = largestOf("removal_request_received");
    const about = { kind: "kit", entryId: `${newUlid()}0` };
    expect(emailTemplateSchema().safeParse({ ...payload, about }).success).toBe(
      false,
    );
  });
});
