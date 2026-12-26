import { and, eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { account } from "../../src/db/schema-auth";
import {
  apiTokens,
  emailVerifications,
  rateLimits,
} from "../../src/db/schema-core";
import {
  API_TOKENS_HELD_MAX,
  API_TOKENS_MADE_PER_DAY,
  TOKEN_LINK_TTL_S,
} from "../../src/lib/contracts/api-tokens";
import { EMAIL_SENDS_PER_HOUR } from "../../src/lib/contracts/email";
import { LINK_SEND_WINDOW_S } from "../../src/lib/contracts/garments";
import { newUlid } from "../../src/lib/ids";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { guarded, runGuarded } from "../../src/lib/sql/batch-guard";
import { provedPress } from "../../src/modules/account/data";
import {
  claimFreshEmailLink,
  emailLinkSpend,
  readEmailLink,
} from "../../src/modules/account/verification";
import type { PasswordCheck } from "../../src/modules/account/verification";
import {
  createApiToken,
  sendTokenLink,
  tokenLinkState,
} from "../../src/modules/auth/api-tokens";
import type { ApiTokenEffects } from "../../src/modules/auth/api-tokens/create";
import { tokenLinkUrl } from "../../src/modules/auth/api-tokens/link";
import { beforeNextWriteBatch } from "../before-write-batch";
import { core, fakeMail, ORIGIN, owedTo, seedUser } from "../email/helpers";
import { keyRowsOf } from "../feed/helpers";

/**
 * The emailed link that lets an account with no password make one read
 * token (owner, 2026-12-11 and 2026-12-13), on real D1: the send, the
 * landing's read, and Create proved by it, the spend in the mint's batch.
 */

const db = core();
const NOW = 1_800_000_000;
const SECRET = "a-test-secret-for-read-tokens";

afterEach(() => {
  vi.restoreAllMocks();
});

async function withPassword(userId: string): Promise<void> {
  const now = new Date();
  await db.insert(account).values({
    id: newUlid(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: "hash",
    createdAt: now,
    updatedAt: now,
  });
}

/**
The token in a sent link email's button.
*/
function linkIn(mail: ReturnType<typeof fakeMail>, at = 0): string {
  const href = /href="([^"]+)"/u.exec(mail.sent[at]?.html ?? "")?.[1] ?? "";
  return new URL(href.replaceAll("&amp;", "&")).searchParams.get("link") ?? "";
}

async function linkRowsOf(userId: string) {
  const rows = await db
    .select({
      purpose: emailVerifications.purpose,
      email: emailVerifications.email,
      expiresAt: emailVerifications.expiresAt,
      usedAt: emailVerifications.usedAt,
    })
    .from(emailVerifications)
    .where(eq(emailVerifications.userId, userId));
  return rows.map((row) => ({ ...row, usedAt: row.usedAt ?? undefined }));
}

async function tokensOf(userId: string) {
  return db.select().from(apiTokens).where(eq(apiTokens.userId, userId));
}

/**
A Google runner (no password) sent a link at NOW: the runner and the link.
*/
async function linked() {
  const seeded = await seedUser();
  const mail = fakeMail();
  await sendTokenLink(db, seeded.userId, mail, NOW);
  return { ...seeded, link: linkIn(mail) };
}

function effectsFor(mail: ReturnType<typeof fakeMail>) {
  const later = owedTo(mail);
  const keepAlive = vi.fn(later.owed.keepAlive);
  const effects: ApiTokenEffects = {
    ...later.owed,
    keepAlive,
    secret: SECRET,
  };
  return { effects, keepAlive, settled: later.settled };
}

/**
A press proved by `link`, for an account with no password.
*/
function press(
  userId: string,
  link: string | undefined,
  overrides: Partial<Parameters<typeof createApiToken>[1]> = {},
): Parameters<typeof createApiToken>[1] {
  return {
    userId,
    name: "Blog",
    scope: "everything",
    expiresOn: undefined,
    currentPassword: undefined,
    checkPassword: vi.fn<(password: string) => Promise<PasswordCheck>>(() =>
      Promise.resolve({ status: "own" }),
    ),
    signedInAt: NOW - 60,
    idempotencyKey: newUlid(),
    link,
    ...overrides,
  };
}

describe("tokenLinkUrl", () => {
  it("opens API tokens with the link in its search", () => {
    expect(tokenLinkUrl(ORIGIN, "token.u.s+/")).toBe(
      `${ORIGIN}/account/tokens?link=token.u.s%2B%2F`,
    );
  });
});

describe("sendTokenLink", () => {
  it("claims a link for the hour and emails it to the account's own address, counted as a link send", async () => {
    const { userId, email } = await seedUser();
    const mail = fakeMail();

    expect(await sendTokenLink(db, userId, mail, NOW)).toStrictEqual({
      status: "sent",
    });

    expect(await linkRowsOf(userId)).toStrictEqual([
      { purpose: "token", email, expiresAt: NOW + 3600, usedAt: undefined },
    ]);
    expect(TOKEN_LINK_TTL_S).toBe(3600);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({
      to: email,
      subject: "Your link to create a read token",
    });
    const text = (mail.sent[0]?.text ?? "").replaceAll(/\s+/gu, " ");
    expect(text).toContain(
      "You asked to create a read token. This link lets you create one, once, within the hour.",
    );
    expect(text).toContain(
      "If you didn't ask, ignore this email. No token is created without it.",
    );
    const link = linkIn(mail);
    expect(link).toMatch(new RegExp(String.raw`^token\.${userId}\.`, "u"));
    expect(text).toContain(
      `Create a read token [${tokenLinkUrl(ORIGIN, link)}]`,
    );
    const [count] = await db
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(and(eq(rateLimits.kind, "verify"), eq(rateLimits.subject, email)));
    expect(count?.count).toBe(1);
  });

  it("sends nothing while a link is live, and a fresh one once it ran out", async () => {
    const { userId } = await seedUser();
    const mail = fakeMail();
    await sendTokenLink(db, userId, mail, NOW);

    expect(
      await sendTokenLink(db, userId, mail, NOW + TOKEN_LINK_TTL_S - 1),
    ).toStrictEqual({ status: "already-sent" });
    expect(mail.sent).toHaveLength(1);

    expect(
      await sendTokenLink(db, userId, mail, NOW + TOKEN_LINK_TTL_S),
    ).toStrictEqual({ status: "sent" });
    expect(mail.sent).toHaveLength(2);
    expect(linkIn(mail, 1)).not.toBe(linkIn(mail));
  });

  it("sends a fresh link once the last one made its token, and the fresh one makes the next", async () => {
    const { userId, link } = await linked();
    const fx = effectsFor(fakeMail());
    await createApiToken(db, press(userId, link), fx.effects, NOW);
    const mail = fakeMail();

    expect(await sendTokenLink(db, userId, mail, NOW + 1)).toStrictEqual({
      status: "sent",
    });
    const next = linkIn(mail);
    expect(await tokenLinkState(db, userId, next, NOW + 1)).toBe("live");
    expect(
      await createApiToken(db, press(userId, next), fx.effects, NOW + 1),
    ).toMatchObject({ status: "created" });
    expect(await tokensOf(userId)).toHaveLength(2);
  });

  it("refuses an account with a password, and writes no link", async () => {
    const { userId } = await seedUser();
    await withPassword(userId);
    const mail = fakeMail();

    expect(await sendTokenLink(db, userId, mail, NOW)).toStrictEqual({
      status: "has-password",
    });
    expect(await linkRowsOf(userId)).toStrictEqual([]);
    expect(mail.sent).toStrictEqual([]);
  });

  it("refuses past the hour's link sends to the address, saying when the next may go", async () => {
    const { userId, email } = await seedUser();
    await db.insert(rateLimits).values({
      kind: "verify",
      subject: email,
      windowStartedAt: NOW - 60,
      count: EMAIL_SENDS_PER_HOUR,
    });
    const mail = fakeMail();

    expect(await sendTokenLink(db, userId, mail, NOW)).toStrictEqual({
      status: "limited",
      until: NOW - 60 + 3600,
    });
    expect(await linkRowsOf(userId)).toStrictEqual([]);
    expect(mail.sent).toStrictEqual([]);
  });

  it("withdraws its link when the send fails, so the next press sends", async () => {
    const { userId } = await seedUser();
    const mail = fakeMail();
    mail.failing(true);

    await expect(sendTokenLink(db, userId, mail, NOW)).rejects.toThrow(
      "send failed",
    );
    expect(await linkRowsOf(userId)).toStrictEqual([]);

    mail.failing(false);
    expect(await sendTokenLink(db, userId, mail, NOW)).toStrictEqual({
      status: "sent",
    });
  });

  it("throws for an account that is gone", async () => {
    await expect(sendTokenLink(db, newUlid(), fakeMail(), NOW)).rejects.toThrow(
      "signed in to an account that is gone",
    );
  });
});

describe("tokenLinkState", () => {
  it("reads none with no link, and live for the runner's own unspent link until its hour is out", async () => {
    const { userId, link } = await linked();
    expect(await tokenLinkState(db, userId, undefined, NOW)).toBe("none");
    expect(
      await tokenLinkState(db, userId, link, NOW + TOKEN_LINK_TTL_S - 1),
    ).toBe("live");
    expect(await tokenLinkState(db, userId, link, NOW + TOKEN_LINK_TTL_S)).toBe(
      "run-out",
    );
  });

  it("reads another runner's link, a wrong secret and not a link at all as run out", async () => {
    const { userId, link } = await linked();
    const other = await seedUser();
    expect(await tokenLinkState(db, other.userId, link, NOW)).toBe("run-out");
    expect(await tokenLinkState(db, userId, `${link}x`, NOW)).toBe("run-out");
    expect(await tokenLinkState(db, userId, "nonsense", NOW)).toBe("run-out");
  });
});

describe("createApiToken with the emailed link", () => {
  it("makes a token, spends the link in the mint's batch, and tells the runner to sign out everywhere", async () => {
    const { userId, email, link } = await linked();
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const request = press(userId, link);

    const made = await createApiToken(db, request, fx.effects, NOW + 60);

    if (made.status !== "created") throw new Error(made.status);
    expect(request.checkPassword).not.toHaveBeenCalled();
    expect(await tokensOf(userId)).toHaveLength(1);
    expect(await linkRowsOf(userId)).toMatchObject([{ usedAt: NOW + 60 }]);
    expect(await keyRowsOf(userId)).toStrictEqual([
      {
        kind: "api_token",
        key: request.idempotencyKey,
        targetId: made.token.id,
      },
    ]);
    await fx.settled();
    expect(mail.sent[0]).toMatchObject({ to: email });
    expect((mail.sent[0]?.text ?? "").replaceAll(/\s+/gu, " ")).toContain(
      "It asks before it revokes the token. Then log out everywhere.",
    );
  });

  it("refuses the same link a second time, and makes nothing", async () => {
    const { userId, link } = await linked();
    const fx = effectsFor(fakeMail());
    await createApiToken(db, press(userId, link), fx.effects, NOW);

    expect(await tokenLinkState(db, userId, link, NOW)).toBe("run-out");
    expect(
      await createApiToken(db, press(userId, link), fx.effects, NOW),
    ).toStrictEqual({ status: "link-run-out" });
    expect(await tokensOf(userId)).toHaveLength(1);
  });

  it("answers a repeat of the press that spent the link with its token", async () => {
    const { userId, link } = await linked();
    const fx = effectsFor(fakeMail());
    const request = press(userId, link);
    const made = await createApiToken(db, request, fx.effects, NOW);
    if (made.status !== "created") throw new Error(made.status);

    expect(
      await createApiToken(db, request, fx.effects, NOW + 1),
    ).toStrictEqual({ status: "replayed", token: made.token });
    expect(await tokensOf(userId)).toHaveLength(1);
  });

  it.each([
    ["run out at its hour", 0, (link: string) => link],
    ["with a wrong secret", -1, (link: string) => `${link}x`],
    [
      "of another purpose",
      -1,
      (link: string) => link.replace("token.", "verify."),
    ],
  ])("refuses a link %s, and writes nothing", async (_, before, linkOf) => {
    const { userId, link } = await linked();
    const fx = effectsFor(fakeMail());
    const at = NOW + TOKEN_LINK_TTL_S + before;
    const request = press(userId, linkOf(link));

    expect(await createApiToken(db, request, fx.effects, at)).toStrictEqual({
      status: "link-run-out",
    });
    expect(await tokensOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("refuses another runner's link, and leaves it live for them", async () => {
    const owner = await linked();
    const other = await seedUser();
    const fx = effectsFor(fakeMail());

    expect(
      await createApiToken(
        db,
        press(other.userId, owner.link),
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({ status: "link-run-out" });
    expect(await tokensOf(other.userId)).toStrictEqual([]);
    expect(await tokenLinkState(db, owner.userId, owner.link, NOW)).toBe(
      "live",
    );
  });

  it("refuses a link from an account with a password, without asking the password", async () => {
    const { userId, link } = await linked();
    await withPassword(userId);
    const fx = effectsFor(fakeMail());
    const request = press(userId, link, { currentPassword: "pw-1" });

    expect(await createApiToken(db, request, fx.effects, NOW)).toStrictEqual({
      status: "link-run-out",
    });
    expect(request.checkPassword).not.toHaveBeenCalled();
    expect(await tokensOf(userId)).toStrictEqual([]);
  });

  it("refuses a link spent between its read and the mint's batch", async () => {
    const { userId, link } = await linked();
    const fx = effectsFor(fakeMail());
    beforeNextWriteBatch(async () => {
      const read = await readEmailLink(db, link, ["token"]);
      if (read === undefined) throw new Error("no link");
      await emailLinkSpend(db, read, NOW);
    });

    expect(
      await createApiToken(db, press(userId, link), fx.effects, NOW),
    ).toStrictEqual({ status: "link-run-out" });
    expect(await tokensOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("refuses a link when a password is set between its read and the mint's batch", async () => {
    const { userId, link } = await linked();
    const fx = effectsFor(fakeMail());
    const race = beforeNextWriteBatch(() => withPassword(userId));

    expect(
      await createApiToken(db, press(userId, link), fx.effects, NOW),
    ).toStrictEqual({ status: "link-run-out" });
    expect(race.fired()).toBe(true);
    expect(await tokensOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it.each([
    [
      "at the most a runner may hold",
      "held-max",
      API_TOKENS_HELD_MAX,
      undefined,
    ],
    ["past the day's creates", "day-limit", 0, API_TOKENS_MADE_PER_DAY],
  ] as const)(
    "rolls the spend back with the token %s: the link still works",
    async (_, status, held, madeToday) => {
      const { userId, link } = await linked();
      for (let index = 0; index < held; index += 1) {
        await db.insert(apiTokens).values({
          id: newUlid(),
          userId,
          name: `held ${String(index)}`,
          tokenHash: newUlid(),
          scope: "everything",
          createdAt: NOW - 1000 + index,
        });
      }
      if (madeToday !== undefined) {
        await db.insert(rateLimits).values({
          kind: "api-token-runner",
          subject: userId,
          windowStartedAt: NOW - 60,
          count: madeToday,
        });
      }
      const fx = effectsFor(fakeMail());

      expect(
        await createApiToken(db, press(userId, link), fx.effects, NOW),
      ).toStrictEqual({ status });
      expect(await tokenLinkState(db, userId, link, NOW)).toBe("live");
    },
  );
});

describe("a link's spend", () => {
  it("spends nothing once the link has run out, though it was read live", async () => {
    const { userId, link } = await linked();
    const read = await readEmailLink(db, link, ["token"]);
    if (read === undefined) throw new Error("no link");

    const spent = await runGuarded(db, [
      ...guarded(db, emailLinkSpend(db, read, NOW + TOKEN_LINK_TTL_S), "spent"),
    ]);

    expect(spent).toMatchObject({ ok: false, missed: "spent" });
    expect(await linkRowsOf(userId)).toStrictEqual([
      expect.objectContaining({ usedAt: undefined }),
    ]);
    const live = await runGuarded(db, [
      ...guarded(
        db,
        emailLinkSpend(db, read, NOW + TOKEN_LINK_TTL_S - 1),
        "spent",
      ),
    ]);
    expect(live).toMatchObject({ ok: true });
  });
});

describe("a fresh link's claim over a spent one", () => {
  it.each([
    ["writes over a spent token link", "token", 1, true],
    ["never writes over a spent deletion link", "delete", 1, false],
    [
      "never writes over a spent deletion link that ran out",
      "delete",
      LINK_SEND_WINDOW_S,
      false,
    ],
  ] as const)("%s", async (_, purpose, after, isWritten) => {
    const { userId, email } = await seedUser();
    const claim = { userId, purpose, email, heldTo: sql`1` };
    const first = await claimFreshEmailLink(db, claim, NOW);
    const read = await readEmailLink(db, first?.token, [purpose]);
    if (read === undefined) throw new Error("no link");
    await emailLinkSpend(db, read, NOW);

    const again = await claimFreshEmailLink(db, claim, NOW + after);

    expect(again !== undefined).toBe(isWritten);
    expect(await linkRowsOf(userId)).toStrictEqual([
      expect.objectContaining({ usedAt: isWritten ? undefined : NOW }),
    ]);
  });
});

describe("provedPress for a new token", () => {
  it("never takes a fresh sign-in for an account with no password: refused as changed", async () => {
    const { userId } = await seedUser();
    const asked = {
      userId,
      currentPassword: undefined,
      checkPassword: vi.fn<(password: string) => Promise<PasswordCheck>>(),
      signedInAt: NOW,
      idempotencyKey: newUlid(),
    };
    const repeat = vi.fn();

    await expect(
      provedPress(db, asked, "api_token", {
        now: NOW,
        repeat,
      }),
    ).rejects.toStrictEqual(changedSinceLoaded());
    // Delete account's proof still takes the fresh sign-in.
    await expect(
      provedPress(db, asked, "deletion", {
        now: NOW,
        repeat,
      }),
    ).resolves.toMatchObject({ status: "proved" });
    expect(asked.checkPassword).not.toHaveBeenCalled();
  });
});
