import { eq, inArray, max, ne } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { z } from "zod";

import {
  entryPhotos,
  notifications,
  outbox,
  outfitEntries,
  rateLimits,
  reviewQueue,
  takedownBlocks,
  takedownRequests,
  userProfiles,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { removalRequestReceived } from "../../src/lib/contracts/email-kinds";
import { ControlRefusal } from "../../src/lib/control-refusal";
import { newUlid, ulidSchema } from "../../src/lib/ids";
import { readOutboxRow } from "../../src/lib/sql/outbox";
import { decideRemovalRequest } from "../../src/modules/feed/moderation/removal-requests";
import { moderateContent } from "../../src/modules/feed/moderation/moderation";
import { removalRequestNotice } from "../../src/lib/contracts/takedown";
import {
  mintReceiptConfirmToken,
  requestSubjectOf,
} from "../../src/modules/safety/takedowns";
import {
  blockAndDeclineAll,
  confirmTakedownRequest,
  declineLapsedRequests,
  fileTakedownRequest,
  pendingTakedownCount,
  pendingTakedownRequests,
  REMOVAL_REQUESTS_PURGE_KEY,
} from "../../src/modules/safety/takedowns/takedown-requests";
import {
  ipKey,
  requesterKey,
} from "../../src/modules/safety/takedowns/requester-key";
import {
  confirmTokenHash,
  TAKEDOWN_CAP,
  TAKEDOWN_VALVE_PER_HOUR,
  valveHour,
} from "../../src/modules/safety/takedowns/takedown-limits";
import { emailHandler } from "../../src/modules/ops/owed-email/owed-email";
import { queriesDuring } from "../d1-spy";
import { fakeMail } from "../email/helpers";
import { noPurge, purgeSpy } from "../purge-spy";
import type { PurgeTags } from "../../src/lib/cache-tags";
import { resolveReview } from "../../src/modules/safety/review/review";
import { oweInCoreWhere } from "../../src/modules/ops/outbox/owe-in-core";

import {
  makeEntry,
  makeRun,
  makeUser,
  resetSafetyTables,
  shownRequestOf,
  shownBlockOf,
} from "./helpers";
import { limitsOff } from "../limits-posture";

/**
 * `/takedown`'s abuse limits (design 137; owner, 2026-10-10): a cap of
 * two open requests per requester, a valve of ten hides an hour, and a
 * silent receipt for a blocked requester.
 */
const NOW = 1_800_000_000;
const ADMINS = env.ADMIN_USER_IDS;
/**
A column D1 left empty, as drizzle reads it back.
*/
const NOT_SET = z.null().parse(JSON.parse("null"));
const SECRET = "test-takedown-secret";

function core() {
  return primaryCoreDb();
}

const deps = {
  verify: () => Promise.resolve({ ok: true }),
  oweWhere: oweInCoreWhere,
  purge: noPurge,
  secret: SECRET,
};

async function sharedEntry(): Promise<string> {
  const author = await makeUser();
  const runId = await makeRun({ userId: author });
  return makeEntry({ userId: author, runId, audience: "runners" });
}

async function hiddenKit(): Promise<string> {
  const entryId = await sharedEntry();
  await core()
    .update(outfitEntries)
    .set({ moderationStatus: "hidden_pending_review" })
    .where(eq(outfitEntries.id, entryId));
  return entryId;
}

const entryLink = (entryId: string) =>
  `https://dialed.run/feed/entry/${entryId}`;

const photoLink = (entryId: string, photoId: string) =>
  `https://dialed.run/feed/photo/entries/runner/${entryId}/${photoId}`;

/**
A photo on the kit, in `screenStatus`.
*/
async function photoOn(
  entryId: string,
  screenStatus: "pass" | "hidden_pending_review",
  position = 0,
): Promise<string> {
  const photoId = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id: photoId,
      entryId,
      photoKey: `entries/x/${entryId}/${photoId}.jpg`,
      position,
      screenStatus,
    });
  return photoId;
}

async function file(
  email: string,
  location: string,
  options: {
    ip?: string;
    secret?: string | undefined;
    now?: number;
    purge?: PurgeTags;
  } = {},
) {
  await fileTakedownRequest(
    core(),
    {
      email,
      signature: "Sam Runner",
      location,
      description: "",
      isAttested: true,
      idempotencyKey: newUlid(),
      attempt: { token: "token" },
      remoteIp: options.ip ?? "203.0.113.9",
      posture: limitsOff(),
    },
    {
      ...deps,
      purge: options.purge ?? noPurge,
      secret: "secret" in options ? options.secret : SECRET,
    },
    options.now ?? NOW,
  );
  const [row] = await core()
    .select()
    .from(takedownRequests)
    .where(eq(takedownRequests.location, location));
  if (row === undefined) throw new Error("no request filed");
  return row;
}

async function ownerOf(entryId: string) {
  const [row] = await core()
    .select({ userId: outfitEntries.userId })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  return row?.userId ?? "nobody";
}

async function entryStatus(entryId: string) {
  const [row] = await core()
    .select({ status: outfitEntries.moderationStatus })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  return row?.status;
}

const owedTemplate = z.object({ kind: z.string() }).loose();
const owedEmail = z.object({
  dedupeKey: z.string(),
  email: z.object({ to: z.unknown(), template: owedTemplate }),
});

type OwedEmail = z.infer<typeof owedEmail>;
const isValve = (email: OwedEmail) =>
  email.email.template.kind === "takedown_valve";

async function owed() {
  const rows = await core()
    .select({ kind: outbox.kind, payload: outbox.payload })
    .from(outbox)
    // A receipt is `email`, an operator's alert `operator_email` (design 232).
    .where(inArray(outbox.kind, ["email", "operator_email"]));
  return rows.map((row) => {
    const read = readOutboxRow(row.kind, row.payload);
    if (!read.ok) throw new Error(read.problem);
    return owedEmail.parse(read.message.payload);
  });
}

async function owedWhere(
  isWanted: (email: OwedEmail) => boolean,
): Promise<OwedEmail[]> {
  const emails = await owed();
  return emails.filter((email) => isWanted(email));
}

async function kindsOwed(): Promise<string[]> {
  const emails = await owed();
  return emails
    .map((email) => email.email.template.kind)
    .toSorted((one, other) => one.localeCompare(other));
}

async function stateOf(email: string, location: string) {
  const row = await file(email, location);
  return row.holdState;
}

async function pastTheCap() {
  const a = await sharedEntry();
  const b = await sharedEntry();
  const c = await sharedEntry();
  await file("me@example.com", entryLink(a));
  await file("me@example.com", entryLink(b));
  const third = await file("me@example.com", entryLink(c));
  return { entryId: c, request: third };
}

const waitingOn = z.strictObject({
  kind: z.literal("removal_request_received"),
  dueAt: z.number(),
  isHidden: z.boolean(),
  confirmRequestId: z.string(),
  waits: z.literal(true),
  about: z.object({ kind: z.string() }).loose(),
});

/**
 * The token the receipt's link will carry: the receipt is owed with the
 * request and no token (SA-L18), and the token is minted as it is sent,
 * which is what this does.
 */
async function confirmTokenFor(requestId: string): Promise<string> {
  const emails = await owed();
  const receipt = emails.find(
    (email) => email.dedupeKey === `removal_request_received:${requestId}`,
  );
  expect(waitingOn.parse(receipt?.email.template).confirmRequestId).toBe(
    requestId,
  );
  const token = await mintReceiptConfirmToken(core(), requestId);
  if (token === undefined) throw new Error("the request no longer waits");
  return token;
}

beforeEach(async () => {
  await resetSafetyTables();
  await core().delete(takedownRequests);
  await core().delete(takedownBlocks);
  await core().delete(rateLimits);
  Reflect.set(env, "ADMIN_USER_IDS", "op-one,op-two");
});

afterEach(() => {
  if (ADMINS === undefined) Reflect.deleteProperty(env, "ADMIN_USER_IDS");
  else Reflect.set(env, "ADMIN_USER_IDS", ADMINS);
});

describe("the requester cap", () => {
  it("is two open requests, by the inbox, whatever the address's dots and tags", async () => {
    expect(TAKEDOWN_CAP).toBe(2);
    const entries = [
      await sharedEntry(),
      await sharedEntry(),
      await sharedEntry(),
    ];
    const first = await file("me@gmail.com", entryLink(entries[0] ?? ""), {
      ip: "198.51.100.1",
    });
    const second = await file("m.e+2@gmail.com", entryLink(entries[1] ?? ""), {
      ip: "198.51.100.2",
    });
    const third = await file(
      "ME+3@googlemail.com",
      entryLink(entries[2] ?? ""),
      {
        ip: "198.51.100.3",
      },
    );

    expect([first.holdState, second.holdState, third.holdState]).toStrictEqual([
      "held",
      "held",
      "confirm",
    ]);
    expect(third.requesterKey).toBe("me@gmail.com");
    expect(third.heldAt).toBeNull();
    // SA-L18: no token exists until the receipt is sent.
    expect(third.confirmTokenHash).toBeNull();
    expect(await entryStatus(entries[2] ?? "")).toBe("ok");
    // The third alerts nobody until it is confirmed.
    expect(
      await owedWhere((email) =>
        email.dedupeKey.startsWith(`removal_requested:${third.id}`),
      ),
    ).toStrictEqual([]);
    expect(await confirmTokenFor(third.id)).toMatch(/^[\da-f]{64}$/u);
  });

  it("counts by the IP key too, when the secret is set", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const c = await sharedEntry();
    await file("one@example.com", entryLink(a));
    await file("two@example.com", entryLink(b));
    const third = await file("three@example.com", entryLink(c));
    expect(third.holdState).toBe("confirm");
    expect(third.ipKey).toMatch(/^[\da-f]{64}$/u);
  });

  it("matches by email alone without the secret", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const c = await sharedEntry();
    await file("one@example.com", entryLink(a), { secret: undefined });
    await file("two@example.com", entryLink(b), { secret: undefined });
    const third = await file("three@example.com", entryLink(c), {
      secret: undefined,
    });
    expect(third.holdState).toBe("held");
    expect(third.ipKey).toBeNull();
  });

  it("frees a place once a request is decided", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const c = await sharedEntry();
    const first = await file("me@example.com", entryLink(a));
    await file("me@example.com", entryLink(b));
    await decideRemovalRequest(core(), "op-one", first.id, {
      shown: await shownRequestOf(first.id),
      outcome: "declined",
      reason: "shoes",
    });
    expect(await stateOf("me@example.com", entryLink(c))).toBe("held");
  });

  it("records a link that is not ours with no hold state when it may alert", async () => {
    const row = await file("me@example.com", "https://elsewhere.example/x");
    expect(row.holdState).toBeNull();
    expect(row.heldAt).toBeNull();
    expect(await kindsOwed()).toStrictEqual([
      "removal_request_received",
      "removal_requested",
      "removal_requested",
    ]);
  });
});

describe("the confirm", () => {
  it("hides it and alerts every operator, once", async () => {
    const { entryId, request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    const spy = purgeSpy();

    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: spy.purge },
        NOW + 60,
      ),
    ).toBe("confirmed");
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    // Design 163: the hidden kit leaves the edge, with its runner's pages.
    expect(spy.calls).toStrictEqual([
      [`entry:${entryId}`, `runner:${await ownerOf(entryId)}`],
    ]);
    const [row] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, request.id));
    expect(row).toMatchObject({
      holdState: "held",
      heldAt: NOW + 60,
      confirmedAt: NOW + 60,
    });
    const alerts = await owedWhere((email) =>
      email.dedupeKey.startsWith(`removal_requested:${request.id}`),
    );
    expect(alerts.map((email) => email.email.to)).toStrictEqual([
      { userId: "op-one" },
      { userId: "op-two" },
    ]);
    expect(alerts[0]?.email.template).toStrictEqual({
      kind: "removal_requested",
      dueAt: request.dueAt,
      isOurs: true,
    });

    // A second press is the first: nothing new is owed.
    const before = await owed();
    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW + 120,
      ),
    ).toBe("confirmed");
    expect(await owed()).toHaveLength(before.length);
  });

  it("tells the author of what it hides only once it hides it (R-163)", async () => {
    const { entryId, request } = await pastTheCap();
    const hidden = () =>
      core()
        .select({ subjectId: notifications.subjectId })
        .from(notifications)
        .where(eq(notifications.subjectId, entryId));
    // The two before it were held at filing; this one waited.
    expect(await hidden()).toStrictEqual([]);

    await confirmTakedownRequest(
      core(),
      await confirmTokenFor(request.id),
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );

    expect(await hidden()).toStrictEqual([{ subjectId: entryId }]);
  });

  it("refuses a token nobody was sent, and leaves a decided request decided", async () => {
    const { entryId, request } = await pastTheCap();
    expect(
      await confirmTakedownRequest(
        core(),
        "f".repeat(64),
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW,
      ),
    ).toBe("not_found");
    // The receipt went before the decision.
    const sent = await confirmTokenFor(request.id);
    await decideRemovalRequest(core(), "op-one", request.id, {
      shown: await shownRequestOf(request.id),
      outcome: "declined",
      reason: "shoes",
    });
    expect(
      await confirmTakedownRequest(
        core(),
        sent,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW,
      ),
    ).toBe("decided");
    expect(await entryStatus(entryId)).toBe("ok");
  });

  it("hides nothing while the valve is shut, and owes its alert instead", async () => {
    const { entryId, request } = await pastTheCap();
    // The first two requests hid theirs at NOW: with these, exactly ten.
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR - 2, NOW + 60);
    const spy = purgeSpy();
    await confirmTakedownRequest(
      core(),
      await confirmTokenFor(request.id),
      { oweWhere: oweInCoreWhere, purge: spy.purge },
      NOW + 60,
    );
    expect(await entryStatus(entryId)).toBe("ok");
    // Nothing hidden, so nothing to purge.
    expect(spy.calls).toStrictEqual([]);
    const [row] = await core()
      .select({ holdState: takedownRequests.holdState })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, request.id));
    expect(row?.holdState).toBe("valve");
    const valve = await owedWhere((email) =>
      email.dedupeKey.startsWith("takedown_valve:"),
    );
    expect(valve).toHaveLength(2);
    // R62·349: the three filed at NOW, this one among them and counted
    // once, and the eight held since.
    expect(valve[0]?.email.template).toMatchObject({ count: 11 });
  });

  it("counts the request it confirms once, even when it was filed before the hour (R62·349)", async () => {
    const { request } = await pastTheCap();
    const later = NOW + 3660;
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, later);
    await confirmTakedownRequest(
      core(),
      await confirmTokenFor(request.id),
      { oweWhere: oweInCoreWhere, purge: noPurge },
      later,
    );
    const [valve] = await owedWhere((email) =>
      email.dedupeKey.startsWith("takedown_valve:"),
    );
    expect(valve?.email.template).toMatchObject({ count: 11 });
  });
});

/**
A request a blocked stranger filed at `createdAt`: it hid nothing and alerted no one.
*/
async function filedAt(createdAt: number): Promise<void> {
  await core()
    .insert(takedownRequests)
    .values({
      id: newUlid(),
      requesterEmail: `filed${String(createdAt)}@example.com`,
      signature: "x",
      location: "x",
      dueAt: createdAt,
      createdAt,
      idempotencyKey: newUlid(),
      requesterKey: `filed${String(createdAt)}@example.com`,
      holdState: "blocked",
      status: "declined",
    });
}

/**
`count` requests that newly hid something just before `at`, from strangers, each on a kit of its own.
*/
async function heldThisHour(count: number, at: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await core()
      .insert(takedownRequests)
      .values({
        id: newUlid(),
        requesterEmail: `flood${String(index)}@example.com`,
        signature: "x",
        location: "x",
        subjectType: "entry",
        subjectId: newUlid(),
        dueAt: at,
        createdAt: at - 60,
        idempotencyKey: newUlid(),
        requesterKey: `flood${String(index)}@example.com`,
        holdState: "held",
        heldAt: at - 60,
        hidAt: at - 60,
        status: "declined",
      });
  }
}

describe("the valve", () => {
  it("counts subjects newly hidden, not requests: many naming one kit take one place", async () => {
    const once = await sharedEntry();
    for (let index = 0; index < TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await file(`one${String(index)}@example.com`, entryLink(once), {
        ip: `198.51.100.${String(index + 1)}`,
      });
    }
    const hiders = await core()
      .select({ hidAt: takedownRequests.hidAt })
      .from(takedownRequests)
      .where(eq(takedownRequests.subjectId, once));
    expect(hiders.filter((row) => row.hidAt === NOW)).toHaveLength(1);

    const next = await sharedEntry();
    const row = await file("next@example.com", entryLink(next), {
      ip: "203.0.113.77",
    });
    expect(row).toMatchObject({ holdState: "held", heldAt: NOW, hidAt: NOW });
    expect(await entryStatus(next)).toBe("hidden_pending_review");
  });

  it("is ten hides an hour, and then a request hides nothing and alerts once an hour", async () => {
    expect(TAKEDOWN_VALVE_PER_HOUR).toBe(10);
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    const a = await sharedEntry();
    const b = await sharedEntry();
    const first = await file("one@example.com", entryLink(a), {
      ip: "198.51.100.1",
    });
    await file("two@example.com", entryLink(b), { ip: "198.51.100.2" });

    expect(first.holdState).toBe("valve");
    expect(first.heldAt).toBeNull();
    expect(await entryStatus(a)).toBe("ok");
    const valve = await owedWhere(
      (email) => email.email.template.kind === "takedown_valve",
    );
    expect(valve.map((email) => email.dedupeKey)).toStrictEqual([
      `takedown_valve:${String(valveHour(NOW))}:op-one`,
      `takedown_valve:${String(valveHour(NOW))}:op-two`,
    ]);
    // R62·349: the ten before it and itself; the second request's row is
    // the same hour's, so the first one's stands.
    expect(valve[0]?.email.template).toStrictEqual({
      kind: "takedown_valve",
      perHour: 10,
      count: 11,
      hideLimit: 10,
      emailLimit: 10,
    });
    expect(
      await owedWhere(
        (email) => email.email.template.kind === "removal_requested",
      ),
    ).toStrictEqual([]);
  });

  it("alerts each operator once an hour, even after the first alert was sent", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    await file("one@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.1",
    });
    expect(await owedWhere(isValve)).toHaveLength(2);
    // Sent: a sent row is deleted, so the hour's dedupe key is free again.
    await core().delete(outbox);
    await file("two@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.2",
      now: NOW + 60,
    });
    expect(await owedWhere(isValve)).toStrictEqual([]);
  });

  it("spends none of the hour's alert on a request it did not quiet", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR - 1, NOW);
    const held = await file("one@example.com", entryLink(await sharedEntry()));
    expect(held.holdState).toBe("held");
    const quieted = await file(
      "two@example.com",
      entryLink(await sharedEntry()),
      { ip: "198.51.100.2" },
    );
    expect(quieted.holdState).toBe("valve");
    expect(
      await owedWhere(
        (email) => email.email.template.kind === "takedown_valve",
      ),
    ).toHaveLength(2);
  });

  it("alerts once the hour's count is over", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    await file("one@example.com", entryLink(await sharedEntry()));
    await core().delete(outbox);
    const later = NOW + 3600;
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, later);
    await file("two@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.2",
      now: later,
    });
    const valve = await owedWhere(
      (email) => email.email.template.kind === "takedown_valve",
    );
    expect(valve.map((email) => email.dedupeKey)).toStrictEqual([
      `takedown_valve:${String(valveHour(later))}:op-one`,
      `takedown_valve:${String(valveHour(later))}:op-two`,
    ]);
  });

  it("counts every request filed in the hour, whatever became of it, from the hour's first second (R62·349)", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    // One filed at the hour's first second counts; one a second before
    // it does not. Neither hid anything, so neither moves the valve.
    await filedAt(NOW - 3600);
    await filedAt(NOW - 3601);
    await file("one@example.com", entryLink(await sharedEntry()));
    const [valve] = await owedWhere(
      (email) => email.email.template.kind === "takedown_valve",
    );
    expect(valve?.email.template).toMatchObject({ count: 12 });
  });

  it("opens again an hour after the hides", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW - 3600);
    const a = await sharedEntry();
    expect(await stateOf("one@example.com", entryLink(a))).toBe("held");
  });

  it("shuts at exactly ten, not before", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR - 1, NOW);
    const a = await sharedEntry();
    expect(await stateOf("one@example.com", entryLink(a))).toBe("held");
  });
});

describe("the valve, counting kits", () => {
  it("gives a kit and its photos one place between them", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR - 2, NOW);
    const kit = await sharedEntry();
    const photos = await Promise.all(
      [0, 1, 2, 3].map((position) => photoOn(kit, "pass", position)),
    );
    for (const [index, photoId] of photos.entries()) {
      const row = await file(
        `photo${String(index)}@example.com`,
        photoLink(kit, photoId),
        {
          ip: `198.51.100.${String(31 + index)}`,
        },
      );
      expect(row).toMatchObject({ holdState: "held", hidAt: NOW });
    }
    const whole = await file("kit@example.com", entryLink(kit), {
      ip: "198.51.100.30",
    });
    expect(whole).toMatchObject({ holdState: "held", hidAt: NOW });

    const next = await sharedEntry();
    const row = await file("next@example.com", entryLink(next), {
      ip: "198.51.100.40",
    });
    expect(row).toMatchObject({ holdState: "held", hidAt: NOW });
  });

  it("shuts for a new kit, and still lets a photo on a kit it counted hide", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR - 1, NOW);
    const kit = await sharedEntry();
    const photoId = await photoOn(kit, "pass", 0);
    const secondPhoto = await photoOn(kit, "pass", 1);
    await file("kit@example.com", photoLink(kit, photoId), {
      ip: "198.51.100.30",
    });

    const other = await sharedEntry();
    const otherPhoto = await photoOn(other, "pass");
    const shut = await file("other@example.com", photoLink(other, otherPhoto), {
      ip: "198.51.100.31",
    });
    expect(shut).toMatchObject({ holdState: "valve", hidAt: NOT_SET });

    const same = await file("same@example.com", photoLink(kit, secondPhoto), {
      ip: "198.51.100.32",
    });
    expect(same).toMatchObject({ holdState: "held", hidAt: NOW });
  });

  it("reads a photo's kit from the photo, never from its link", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR - 1, NOW);
    const kit = await sharedEntry();
    await file("kit@example.com", entryLink(kit), { ip: "198.51.100.30" });
    const other = await sharedEntry();
    const otherPhoto = await photoOn(other, "pass");

    const row = await file("liar@example.com", photoLink(kit, otherPhoto), {
      ip: "198.51.100.31",
    });

    expect(row).toMatchObject({ holdState: "valve", hidAt: NOT_SET });
  });

  it("gives a photo gone since a place of its own", async () => {
    for (let index = 0; index < TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await core()
        .insert(takedownRequests)
        .values({
          id: newUlid(),
          requesterEmail: `gone${String(index)}@example.com`,
          signature: "x",
          location: `gone${String(index)}`,
          subjectType: "photo",
          subjectId: newUlid(),
          dueAt: NOW,
          createdAt: NOW - 60,
          idempotencyKey: newUlid(),
          requesterKey: `gone${String(index)}@example.com`,
          holdState: "held",
          heldAt: NOW - 60,
          hidAt: NOW - 60,
          status: "declined",
        });
    }
    const kit = await sharedEntry();
    expect(await stateOf("one@example.com", entryLink(kit))).toBe("valve");
  });
});

describe("a blocked requester", () => {
  it("gets the ordinary receipt, and nothing hides and nobody is alerted", async () => {
    await core()
      .insert(takedownBlocks)
      .values({
        key: requesterKey("me@example.com"),
        kind: "email",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const a = await sharedEntry();
    const row = await file("Me+x@Example.com", entryLink(a));
    expect(row.holdState).toBe("blocked");
    expect(await entryStatus(a)).toBe("ok");
    const emails = await owed();
    expect(emails.map((email) => email.email.template)).toStrictEqual([
      {
        kind: "removal_request_received",
        dueAt: NOW + 172_800,
        isHidden: false,
        confirmRequestId: row.id,
        waits: false,
        about: { kind: "kit", entryId: a },
      },
    ]);
  });
});

/**
A request's address as proved by its mailed link, at `at`.
*/
async function confirmedAt(id: string, at: number): Promise<void> {
  await core()
    .update(takedownRequests)
    .set({ confirmedAt: at })
    .where(eq(takedownRequests.id, id));
}

/**
What the request's owed receipt says it is about.
*/
async function receiptAbout(requestId: string) {
  const [receipt] = await owedWhere(
    (email) => email.dedupeKey === `removal_request_received:${requestId}`,
  );
  return receipt?.email.template.about;
}

/**
A receipt owed about the kit `entryId`, as its outbox row carries it.
*/
function receiptAboutKit(entryId: string) {
  return {
    kind: "removal_request_received",
    dueAt: NOW,
    isHidden: false,
    about: { kind: "kit", entryId },
  };
}

describe("a receipt's kit id, on the wire", () => {
  const ID = "01JABCDEFGHJKMNPQRSTVWXYZ0";

  it("is a kit id", () => {
    expect(removalRequestReceived().parse(receiptAboutKit(ID))).toStrictEqual(
      receiptAboutKit(ID),
    );
  });

  it.each([`${ID}/x`, `x${ID}`, `${ID}"`, ID.toLowerCase(), ID.slice(1)])(
    "refuses %s, so nothing but a kit id is built into its link",
    (entryId) => {
      expect(
        removalRequestReceived().safeParse(receiptAboutKit(entryId)).success,
      ).toBe(false);
    },
  );
});

describe("what every receipt says its request is about", () => {
  it("is the kit, a photo on it, or something not ours, by what the link names", async () => {
    const kit = await sharedEntry();
    const photoKit = await sharedEntry();
    const photoId = await photoOn(photoKit, "pass");
    const kitRequest = await file("one@example.com", entryLink(kit));
    const photoRequest = await file(
      "two@example.com",
      photoLink(photoKit, photoId),
      { ip: "198.51.100.50" },
    );
    const elsewhere = await file(
      "three@example.com",
      "https://elsewhere.example/x",
      { ip: "198.51.100.51" },
    );
    expect(await receiptAbout(kitRequest.id)).toStrictEqual({
      kind: "kit",
      entryId: kit,
    });
    expect(await receiptAbout(photoRequest.id)).toStrictEqual({
      kind: "photo",
      entryId: photoKit,
    });
    expect(await receiptAbout(elsewhere.id)).toStrictEqual({
      kind: "elsewhere",
    });
  });
});

describe("every receipt's confirm link", () => {
  it("is owed with the request it is about, and names its link", async () => {
    const a = await sharedEntry();
    const row = await file("me@example.com", entryLink(a));
    const [receipt] = await owedWhere(
      (email) => email.dedupeKey === `removal_request_received:${row.id}`,
    );
    expect(receipt?.email.template).toStrictEqual({
      kind: "removal_request_received",
      dueAt: row.dueAt,
      isHidden: true,
      confirmRequestId: row.id,
      waits: false,
      about: { kind: "kit", entryId: a },
    });
  });

  it("proves the address of a request that already hid, and changes nothing else", async () => {
    const a = await sharedEntry();
    const row = await file("me@example.com", entryLink(a));
    const before = await kindsOwed();
    const token = await mintReceiptConfirmToken(core(), row.id);
    if (token === undefined) throw new Error("no token minted");

    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW + 60,
      ),
    ).toBe("confirmed");
    const [after] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, row.id));
    expect(after).toMatchObject({
      confirmedAt: NOW + 60,
      holdState: "held",
      heldAt: row.heldAt,
      hidAt: row.hidAt,
      alertedAt: row.alertedAt,
      status: "pending",
    });
    expect(await entryStatus(a)).toBe("hidden_pending_review");
    expect(await kindsOwed()).toStrictEqual(before);
  });

  it("proves the address of a valve-quieted request without hiding anything", async () => {
    const row = await file("me@example.com", "https://elsewhere.example/x");
    await core()
      .update(takedownRequests)
      .set({ holdState: "valve" })
      .where(eq(takedownRequests.id, row.id));
    const token = await mintReceiptConfirmToken(core(), row.id);
    if (token === undefined) throw new Error("no token minted");
    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW + 60,
      ),
    ).toBe("confirmed");
    const [after] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, row.id));
    expect(after).toMatchObject({ confirmedAt: NOW + 60, holdState: "valve" });
  });
});

describe("Block and decline all", () => {
  it("declines the request and those sharing both its keys, gives back what they hid, blocks both keys of a confirmed one, and emails no outcome", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const c = await sharedEntry();
    const other = await sharedEntry();
    const first = await file("me@example.com", entryLink(a));
    const sameBoth = await file("me+2@example.com", entryLink(b));
    const elsewhere = await file("me@example.com", entryLink(c), {
      ip: "198.51.100.7",
    });
    const stranger = await file("you@example.com", entryLink(other), {
      ip: "198.51.100.8",
    });
    await confirmedAt(first.id, NOW + 5);

    const blocked = await blockAndDeclineAll(
      core(),
      "op-one",
      { requestId: first.id, shown: await shownBlockOf(first.id) },
      NOW + 10,
    );
    expect(blocked).toMatchObject({
      status: "blocked",
      declined: 2,
      keysBlocked: ["email", "ip"],
    });
    expect(
      blocked.status === "blocked" ? blocked.declinedIds.toSorted(byText) : [],
    ).toStrictEqual([first.id, sameBoth.id].toSorted(byText));

    const rows = await core().select().from(takedownRequests);
    const statusOf = (id: string) => rows.find((row) => row.id === id)?.status;
    expect([
      statusOf(first.id),
      statusOf(sameBoth.id),
      statusOf(elsewhere.id),
      statusOf(stranger.id),
    ]).toStrictEqual(["declined", "declined", "pending", "pending"]);
    expect(rows.find((row) => row.id === sameBoth.id)).toMatchObject({
      declineReason: "Blocked as abuse",
      resolvedAt: NOW + 10,
      resolvedBy: "op-one",
    });
    expect(await entryStatus(a)).toBe("ok");
    expect(await entryStatus(b)).toBe("ok");
    expect(await entryStatus(other)).toBe("hidden_pending_review");
    const blocks = await core().select().from(takedownBlocks);
    expect(
      blocks
        .map(
          (block) =>
            `${block.kind} ${block.createdBy} ${String(block.createdAt)}`,
        )
        .toSorted(byText),
    ).toStrictEqual([
      `email op-one ${String(NOW + 10)}`,
      `ip op-one ${String(NOW + 10)}`,
    ]);
    expect(blocks.find((block) => block.kind === "email")?.key).toBe(
      "me@example.com",
    );
    expect(blocks.find((block) => block.kind === "ip")?.key).toBe(first.ipKey);
    expect(await kindsOwed()).not.toContain("removal_request_decided");
  });

  it("declines only the pressed request when another under its address came from another network, and blocks only that network", async () => {
    const reported = await sharedEntry();
    const other = await sharedEntry();
    const theirs = await file("r@example.com", entryLink(reported));
    const fromElsewhere = await file("r@example.com", entryLink(other), {
      ip: "198.51.100.77",
    });
    expect(await entryStatus(reported)).toBe("hidden_pending_review");

    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        {
          requestId: fromElsewhere.id,
          shown: await shownBlockOf(fromElsewhere.id),
        },
        NOW + 10,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [fromElsewhere.id],
      keysBlocked: ["ip"],
    });

    const rows = await core().select().from(takedownRequests);
    expect(rows.find((row) => row.id === theirs.id)?.status).toBe("pending");
    expect(await entryStatus(reported)).toBe("hidden_pending_review");
    const next = await file("r@example.com", entryLink(await sharedEntry()), {
      now: NOW + 20,
    });
    expect(next.holdState).toBe("held");
    const fromThem = await file(
      "them@example.com",
      entryLink(await sharedEntry()),
      { ip: "198.51.100.77", now: NOW + 30 },
    );
    expect(fromThem.holdState).toBe("blocked");
  });

  it("leaves an unconfirmed address unblocked, so a later request from it on another network hides", async () => {
    const first = await file("r@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.77",
    });
    await file("r@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.77",
    });
    const blocked = await blockAndDeclineAll(
      core(),
      "op-one",
      { requestId: first.id, shown: await shownBlockOf(first.id) },
      NOW + 10,
    );
    expect(blocked).toMatchObject({ declined: 2, keysBlocked: ["ip"] });

    const reported = await sharedEntry();
    const later = await file("r@example.com", entryLink(reported), {
      now: NOW + 20,
    });
    expect(later.holdState).toBe("held");
    expect(await entryStatus(reported)).toBe("hidden_pending_review");
  });

  it("blocks the address only for the pressed request's own confirm, not another's under the key", async () => {
    const confirmed = await file(
      "r@example.com",
      entryLink(await sharedEntry()),
    );
    const fromElsewhere = await file(
      "r@example.com",
      entryLink(await sharedEntry()),
      {
        ip: "198.51.100.77",
      },
    );
    await confirmedAt(confirmed.id, NOW + 5);
    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        {
          requestId: fromElsewhere.id,
          shown: await shownBlockOf(fromElsewhere.id),
        },
        NOW + 10,
      ),
    ).toMatchObject({ declined: 1, keysBlocked: ["ip"] });
    const blocks = await core().select().from(takedownBlocks);
    expect(blocks.map((block) => block.kind)).toStrictEqual(["ip"]);
  });

  it("declines the pressed request alone with no IP key, and blocks the address only once confirmed", async () => {
    const a = await sharedEntry();
    const row = await file("me@example.com", entryLink(a), {
      secret: undefined,
    });
    const sibling = await file(
      "me@example.com",
      entryLink(await sharedEntry()),
      {
        secret: undefined,
      },
    );
    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: row.id, shown: await shownBlockOf(row.id) },
        NOW,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [row.id],
      keysBlocked: [],
    });
    expect(await core().select().from(takedownBlocks)).toStrictEqual([]);
    const [still] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, sibling.id));
    expect(still?.status).toBe("pending");

    await confirmedAt(sibling.id, NOW + 5);
    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: sibling.id, shown: await shownBlockOf(sibling.id) },
        NOW + 10,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [sibling.id],
      keysBlocked: ["email"],
    });
    const blocks = await core().select().from(takedownBlocks);
    expect(blocks.map((block) => `${block.kind} ${block.key}`)).toStrictEqual([
      "email me@example.com",
    ]);
  });

  it("refuses a request already decided, and blocks and declines nothing", async () => {
    const a = await sharedEntry();
    const decided = await file("me@example.com", entryLink(a));
    const sibling = await file(
      "me@example.com",
      entryLink(await sharedEntry()),
    );
    await confirmedAt(decided.id, NOW + 5);
    await core()
      .update(takedownRequests)
      .set({ status: "removed", resolvedAt: NOW + 6, resolvedBy: "op-two" })
      .where(eq(takedownRequests.id, decided.id));

    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: decided.id, shown: await shownBlockOf(decided.id) },
        NOW + 10,
      ),
    ).toStrictEqual({ status: "decided" });
    expect(await core().select().from(takedownBlocks)).toStrictEqual([]);
    const [still] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, sibling.id));
    expect(still?.status).toBe("pending");
  });

  it("declines nothing once a Take it down of the request has been recorded", async () => {
    const a = await sharedEntry();
    const row = await file("me@example.com", entryLink(a));
    await moderateContent(core(), {
      actorId: "op-two",
      action: "takedown",
      subjectType: "entry",
      subjectId: a,
      reason: "intimate",
      notice: removalRequestNotice(row.id),
    });

    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: row.id, shown: await shownBlockOf(row.id) },
        NOW + 10,
      ),
    ).toStrictEqual({ status: "decided" });
    const [still] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, row.id));
    expect(still?.status).toBe("pending");
    expect(await core().select().from(takedownBlocks)).toStrictEqual([]);
  });

  it("declines a request sharing both keys only while no Take it down of it is recorded", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const pressed = await file("me@example.com", entryLink(a));
    const takenDown = await file("me@example.com", entryLink(b));
    await moderateContent(core(), {
      actorId: "op-two",
      action: "takedown",
      subjectType: "entry",
      subjectId: b,
      reason: "intimate",
      notice: removalRequestNotice(takenDown.id),
    });

    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: pressed.id, shown: await shownBlockOf(pressed.id) },
        NOW + 10,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [pressed.id],
      keysBlocked: ["ip"],
    });
  });

  it("counts every request it declined when the requester has filed more than a hundred", async () => {
    const pressed = await file("me@example.com", "elsewhere-pressed");
    const others = Array.from({ length: 110 }, (_, index) => ({
      ...pressed,
      id: newUlid(),
      location: `elsewhere-${String(index)}`,
      idempotencyKey: newUlid(),
      confirmTokenHash: undefined,
    }));
    for (const row of others) {
      await core().insert(takedownRequests).values(row);
    }

    const blocked = await blockAndDeclineAll(
      core(),
      "op-one",
      { requestId: pressed.id, shown: await shownBlockOf(pressed.id) },
      NOW + 10,
    );

    expect(blocked).toMatchObject({ status: "blocked", declined: 111 });
    expect(
      blocked.status === "blocked" ? blocked.declinedIds.toSorted(byText) : [],
    ).toStrictEqual(
      [pressed.id, ...others.map((row) => row.id)].toSorted(byText),
    );
  });

  it("says not found for no request", async () => {
    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        {
          requestId: newUlid(),
          shown: { isConfirmed: false, count: 1, newestAt: 0, readAt: 0 },
        },
        NOW,
      ),
    ).toStrictEqual({ status: "not_found" });
  });
});

describe("the poster's username (round 37 #59g)", () => {
  it("is kept as the requester gave it, normalised, and listed for Review", async () => {
    await fileTakedownRequest(
      core(),
      {
        email: "me@example.com",
        signature: "Sam Runner",
        location: "at the finish line",
        description: "",
        posterUsername: "maya_runs",
        isAttested: true,
        idempotencyKey: newUlid(),
        attempt: { token: "token" },
        remoteIp: "203.0.113.9",
        posture: limitsOff(),
      },
      deps,
      NOW,
    );
    const [listed] = await pendingTakedownRequests(core(), NOW);
    expect(listed?.posterUsername).toBe("maya_runs");
  });

  it("is absent when it was not given", async () => {
    await file("me@example.com", "somewhere");
    const [listed] = await pendingTakedownRequests(core(), NOW);
    expect(listed?.posterUsername).toBeUndefined();
  });

  it("is listed beside the kit's real owner, read from the kit", async () => {
    // Another runner first, so a read that ignored whose kit it is would
    // find them.
    await makeUser({ username: "first_runner" });
    const author = await makeUser({ username: "real_owner" });
    const entryId = await makeEntry({
      userId: author,
      runId: await makeRun({ userId: author }),
      audience: "runners",
    });
    await fileTakedownRequest(
      core(),
      {
        email: "me@example.com",
        signature: "Sam Runner",
        location: entryLink(entryId),
        description: "",
        posterUsername: "someone_else",
        isAttested: true,
        idempotencyKey: newUlid(),
        attempt: { token: "token" },
        remoteIp: "203.0.113.9",
        posture: limitsOff(),
      },
      deps,
      NOW,
    );
    await file("you@example.com", "https://elsewhere.example/x", {
      ip: "198.51.100.3",
    });

    const listed = await pendingTakedownRequests(core(), NOW);

    expect(
      listed.map((request) => [request.owner, request.posterUsername]),
    ).toStrictEqual([
      ["real_owner", "someone_else"],
      [undefined, undefined],
    ]);
  });

  it("names no owner for a kit whose author has no handle yet", async () => {
    const author = await makeUser();
    await core()
      .update(userProfiles)
      .set({ username: NOT_SET })
      .where(eq(userProfiles.userId, author));
    const entryId = await makeEntry({
      userId: author,
      runId: await makeRun({ userId: author }),
      audience: "runners",
    });
    await file("me@example.com", entryLink(entryId));

    const [listed] = await pendingTakedownRequests(core(), NOW);

    expect(listed?.owner).toBeUndefined();
  });
});

describe("Review's list", () => {
  it("says what filing decided and counts the requests the block would decline with it", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const first = await file("me@example.com", entryLink(a));
    const second = await file("me+x@example.com", entryLink(b));
    const elsewhere = await file("me@example.com", "somewhere-else", {
      ip: "198.51.100.9",
    });
    const stranger = await file("you@example.com", "somewhere", {
      ip: "198.51.100.10",
    });
    const listed = await pendingTakedownRequests(core(), NOW);
    const byId = (id: string) => listed.find((row) => row.id === id);
    const [newest] = await core()
      .select({ at: max(takedownRequests.createdAt) })
      .from(takedownRequests)
      .where(inArray(takedownRequests.id, [first.id, second.id]));
    const both = { count: 2, newestAt: newest?.at, readAt: NOW };
    expect(byId(first.id)).toMatchObject({
      holdState: "held",
      requesterOpen: both,
    });
    expect(byId(second.id)?.requesterOpen).toStrictEqual(both);
    expect(byId(elsewhere.id)?.requesterOpen).toStrictEqual({
      count: 1,
      newestAt: byId(elsewhere.id)?.createdAt,
      readAt: NOW,
    });
    expect(byId(stranger.id)).toMatchObject({
      holdState: undefined,
      requesterOpen: { count: 1, newestAt: byId(stranger.id)?.createdAt },
    });
  });

  it("counts a requester's requests on every page, and no longer those decided", async () => {
    const first = await file("me@example.com", "somewhere-1");
    const second = await file("me@example.com", "somewhere-2");
    await core()
      .update(takedownRequests)
      .set({ createdAt: NOW + 30 })
      .where(eq(takedownRequests.id, second.id));
    const third = await file("me@example.com", "somewhere-3");
    await core()
      .update(takedownRequests)
      .set({ status: "declined" })
      .where(eq(takedownRequests.id, third.id));

    const [listed, ...rest] = await pendingTakedownRequests(core(), NOW, 1);

    expect(rest).toStrictEqual([]);
    expect([first.id, second.id]).toContain(listed?.id);
    expect(listed?.requesterOpen).toStrictEqual({
      count: 2,
      newestAt: NOW + 30,
      readAt: NOW,
    });
  });

  it("does not link by the IP key when the emails differ", async () => {
    const one = await file("one@example.com", "somewhere-1");
    const two = await file("two@example.com", "somewhere-2");
    expect(one.ipKey).toBe(two.ipKey);
    const listed = await pendingTakedownRequests(core(), NOW);
    expect(listed.find((row) => row.id === one.id)?.requesterOpen.count).toBe(
      1,
    );
  });

  it("does not link requests with no IP key, and says whether each was confirmed", async () => {
    const one = await file("me@example.com", "somewhere-1", {
      secret: undefined,
    });
    const two = await file("me@example.com", "somewhere-2", {
      secret: undefined,
    });
    await confirmedAt(two.id, NOW - 5);
    const listed = await pendingTakedownRequests(core(), NOW);
    const byId = (id: string) => listed.find((row) => row.id === id);
    expect(byId(one.id)).toMatchObject({
      requesterOpen: { count: 1, newestAt: NOW },
      isConfirmed: false,
      hasNetworkKey: false,
    });
    expect(byId(two.id)).toMatchObject({
      requesterOpen: { count: 1, newestAt: NOW },
      isConfirmed: true,
      hasNetworkKey: false,
    });
  });

  it("says a request filed with a network key has one", async () => {
    const one = await file("me@example.com", "somewhere-1");
    const listed = await pendingTakedownRequests(core(), NOW);
    expect(listed.find((row) => row.id === one.id)).toMatchObject({
      hasNetworkKey: true,
    });
  });

  it("links requests by their stored requester key, whatever their addresses read as", async () => {
    const stored = async (email: string, location: string) => {
      const id = newUlid();
      await core()
        .insert(takedownRequests)
        .values({
          id,
          requesterEmail: email,
          signature: "x",
          location,
          dueAt: NOW + 172_800,
          createdAt: NOW,
          idempotencyKey: newUlid(),
          requesterKey: "kept@example.com",
          ipKey: "a-network",
        });
      return id;
    };
    const first = await stored("first@example.com", "somewhere-1");
    const second = await stored("second@example.com", "somewhere-2");
    const listed = await pendingTakedownRequests(core(), NOW);
    expect(listed.find((row) => row.id === first)?.requesterOpen.count).toBe(2);
    expect(second).not.toBe(first);
  });
});

/**
`/takedown` rows written before design 137's keys existed: no `requester_key`, no `ip_key`.
*/
async function legacyRequest(email: string, location: string) {
  const id = newUlid();
  await core()
    .insert(takedownRequests)
    .values({
      id,
      requesterEmail: email,
      signature: "x",
      location,
      dueAt: NOW + 172_800,
      createdAt: NOW,
      idempotencyKey: newUlid(),
    });
  return id;
}

describe("what filing decides, at its edges", () => {
  it("records a blocked requester's link that is not ours as blocked", async () => {
    await core().insert(takedownBlocks).values({
      key: "me@example.com",
      kind: "email",
      createdAt: NOW,
      createdBy: "op-one",
    });
    const row = await file("me@example.com", "https://elsewhere.example/x");
    expect(row.holdState).toBe("blocked");
  });

  it("blocks by the address alone without the secret", async () => {
    await core().insert(takedownBlocks).values({
      key: "me@example.com",
      kind: "email",
      createdAt: NOW,
      createdBy: "op-one",
    });
    const a = await sharedEntry();
    const row = await file("me@example.com", entryLink(a), {
      secret: undefined,
    });
    expect(row.holdState).toBe("blocked");
  });

  it("blocks by the IP key alone, whatever address it comes from", async () => {
    await core()
      .insert(takedownBlocks)
      .values({
        key: (await ipKey("203.0.113.9", SECRET)) ?? "",
        kind: "ip",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const a = await sharedEntry();
    const row = await file("fresh@example.com", entryLink(a));
    expect(row.holdState).toBe("blocked");
    expect(await entryStatus(a)).toBe("ok");
  });

  it("names the hour a valve alert is about", () => {
    expect(valveHour(0)).toBe(0);
    expect(valveHour(3599)).toBe(0);
    expect(valveHour(3600)).toBe(1);
    expect(valveHour(NOW)).toBe(500_000);
  });

  it("hashes a confirm token as SHA-256 hex, two digits a byte, zero bytes included", async () => {
    // A fixed vector rather than a random token: SHA-256("abc") has the
    // bytes 0x01, 0x03 and 0x00 in it, so a byte written without its
    // leading zero shortens the hash every time, not one run in eight.
    expect(await confirmTokenHash("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("the confirm, at its edges", () => {
  it("confirms a link that is not ours without hiding anything, and says so to the operators", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    await file("me@example.com", entryLink(a));
    await file("me@example.com", entryLink(b));
    const third = await file("me@example.com", "https://elsewhere.example/x");
    expect(third.holdState).toBe("confirm");

    await confirmTakedownRequest(
      core(),
      await confirmTokenFor(third.id),
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );
    const [row] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, third.id));
    // As at filing: a link that is not ours records no state of "held".
    expect(row?.holdState).toBeNull();
    expect(row?.confirmedAt).toBe(NOW + 60);
    expect(row?.heldAt).toBeNull();
    const alerts = await owedWhere((email) =>
      email.dedupeKey.startsWith(`removal_requested:${third.id}`),
    );
    expect(alerts.map((email) => email.email.template)).toStrictEqual([
      { kind: "removal_requested", dueAt: third.dueAt, isOurs: false },
      { kind: "removal_requested", dueAt: third.dueAt, isOurs: false },
    ]);
  });

  it("does nothing on a second press, even once the valve has shut", async () => {
    const { request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    await confirmTakedownRequest(
      core(),
      token,
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW + 120);
    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW + 120,
      ),
    ).toBe("confirmed");
    expect(
      await owedWhere((email) => email.dedupeKey.startsWith("takedown_valve:")),
    ).toStrictEqual([]);
  });
});

describe("requests filed before the keys existed", () => {
  it("are linked to nothing in Review, having no IP key", async () => {
    const first = await legacyRequest("Me+x@example.com", "somewhere-1");
    await legacyRequest("me@example.com", "somewhere-2");
    const listed = await pendingTakedownRequests(core(), NOW);
    expect(listed.find((row) => row.id === first)?.requesterOpen.count).toBe(1);
  });

  it("are blocked by their address's inbox once confirmed", async () => {
    const id = await legacyRequest("Me+x@example.com", "somewhere");
    await confirmedAt(id, NOW - 5);
    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: id, shown: await shownBlockOf(id) },
        NOW,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [id],
      keysBlocked: ["email"],
    });
    const blocks = await core().select().from(takedownBlocks);
    expect(blocks.map((block) => block.key)).toStrictEqual(["me@example.com"]);
  });
});

describe("Block and decline all, for a link that is not ours", () => {
  it("declines it, with nothing to give back", async () => {
    const row = await file("me@example.com", "https://elsewhere.example/x");
    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: row.id, shown: await shownBlockOf(row.id) },
        NOW,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [row.id],
      keysBlocked: ["ip"],
    });
    const [after] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, row.id));
    expect(after?.status).toBe("declined");
  });
});

/**
The receipt's outbox row: its id and its stored payload.
*/
async function receiptRow(requestId: string) {
  const [row] = await core()
    .select({ id: outbox.id, payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.dedupeKey, `removal_request_received:${requestId}`));
  if (row === undefined) throw new Error("no receipt owed");
  const read = readOutboxRow("email", row.payload);
  if (!read.ok) throw new Error(read.problem);
  return { id: row.id, text: row.payload, message: read.message };
}

/**
The receipt, sent through the real email handler and a fake sender.
*/
async function sendReceipt(requestId: string): Promise<string> {
  const mail = fakeMail();
  const row = await receiptRow(requestId);
  if (row.message.kind !== "email") throw new Error("not an email");
  await emailHandler(() => mail).run(core(), row.message.payload, row.id);
  return JSON.stringify(mail.sent);
}

const LINKED_TOKEN = /takedown\/confirm\?token=([\da-f]{64})/u;

/**
A sent receipt with what differs between any two requests taken out.
*/
function asAnyRequest(sent: string, address: string): string {
  return sent
    .replaceAll(
      new RegExp(LINKED_TOKEN.source, "gu"),
      "takedown/confirm?token=TOKEN",
    )
    .replaceAll(address, "ADDRESS");
}

describe("a blocked requester's receipt", () => {
  it("is sent as any other's is, link and words alike", async () => {
    await core()
      .insert(takedownBlocks)
      .values({
        key: requesterKey("blocked@example.com"),
        kind: "email",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const blocked = await file("blocked@example.com", "somewhere-1", {
      ip: "198.51.100.40",
    });
    const ordinary = await file("ordinary@example.com", "somewhere-2", {
      ip: "198.51.100.41",
    });
    expect(blocked.status).toBe("declined");

    const sent = asAnyRequest(
      await sendReceipt(blocked.id),
      "blocked@example.com",
    );
    expect(sent).toContain("takedown/confirm?token=TOKEN");
    expect(sent).toBe(
      asAnyRequest(await sendReceipt(ordinary.id), "ordinary@example.com"),
    );
  });

  it("confirms as any other's does, and changes nothing", async () => {
    await core()
      .insert(takedownBlocks)
      .values({
        key: requesterKey("blocked@example.com"),
        kind: "email",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const kit = await sharedEntry();
    const blocked = await file("blocked@example.com", entryLink(kit));
    const token = LINKED_TOKEN.exec(await sendReceipt(blocked.id))?.[1] ?? "";
    const before = await kindsOwed();

    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW + 60,
      ),
    ).toBe("confirmed");
    const [after] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, blocked.id));
    expect(after).toMatchObject({
      status: "declined",
      holdState: "blocked",
      confirmedAt: NOT_SET,
      heldAt: NOT_SET,
    });
    expect(await entryStatus(kit)).toBe("ok");
    expect(await kindsOwed()).toStrictEqual(before);
  });
});

describe("the receipt's confirm token (SA-L18)", () => {
  it("is in no outbox row: the receipt is owed with its request", async () => {
    const { request } = await pastTheCap();
    const row = await receiptRow(request.id);
    expect(row.text).not.toContain("confirmToken");
    expect(row.text).toContain(`"confirmRequestId":"${request.id}"`);
  });

  it("is minted as the receipt is sent, and only its hash is kept", async () => {
    const { request } = await pastTheCap();
    const sent = await sendReceipt(request.id);
    const token = LINKED_TOKEN.exec(sent)?.[1] ?? "";
    const [row] = await core()
      .select({ hash: takedownRequests.confirmTokenHash })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, request.id));
    expect(row?.hash).toBe(await confirmTokenHash(token));
    expect(
      await confirmTakedownRequest(
        core(),
        token,
        { oweWhere: oweInCoreWhere, purge: noPurge },
        NOW,
      ),
    ).toBe("confirmed");
  });

  it("is left off a receipt whose request no longer waits", async () => {
    const { request } = await pastTheCap();
    await decideRemovalRequest(core(), "op-one", request.id, {
      shown: await shownRequestOf(request.id),
      outcome: "declined",
      reason: "shoes",
    });
    const sent = await sendReceipt(request.id);
    expect(sent).not.toMatch(LINKED_TOKEN);
    expect(await mintReceiptConfirmToken(core(), request.id)).toBeUndefined();
  });

  it("leaves a receipt owed before it, with its own token, as it was (law 9)", async () => {
    const mail = fakeMail();
    const token = "a".repeat(64);
    await emailHandler(() => mail).run(
      core(),
      {
        dedupeKey: "removal_request_received:old",
        email: {
          to: { address: "me@example.com" },
          template: {
            kind: "removal_request_received",
            dueAt: NOW,
            isHidden: false,
            confirmToken: token,
          },
        },
      },
      "no-such-row",
    );
    expect(LINKED_TOKEN.exec(JSON.stringify(mail.sent))?.[1]).toBe(token);
  });

  it("still reads a receipt owed before it, whose token is the whole hex string (law 9)", () => {
    const owed = {
      kind: "removal_request_received",
      dueAt: NOW,
      isHidden: false,
      confirmToken: "c".repeat(64),
    };
    expect(removalRequestReceived().parse(owed)).toStrictEqual(owed);
    expect(
      removalRequestReceived().safeParse({ ...owed, confirmToken: "" }).success,
    ).toBe(false);
  });

  it("leaves a receipt whose request is unset as it was", async () => {
    const mail = fakeMail();
    const token = "b".repeat(64);
    await emailHandler(() => mail).run(
      core(),
      {
        dedupeKey: "removal_request_received:unset",
        email: {
          to: { address: "me@example.com" },
          template: {
            kind: "removal_request_received",
            dueAt: NOW,
            isHidden: false,
            confirmRequestId: undefined,
            confirmToken: token,
          },
        },
      },
      "no-such-row",
    );
    expect(LINKED_TOKEN.exec(JSON.stringify(mail.sent))?.[1]).toBe(token);
  });

  it("is none for a request nobody filed", async () => {
    expect(
      await mintReceiptConfirmToken(core(), "no-such-request"),
    ).toBeUndefined();
  });

  it("works only as the last one minted", async () => {
    const { request } = await pastTheCap();
    const first = await confirmTokenFor(request.id);
    const second = await confirmTokenFor(request.id);
    const effects = { oweWhere: oweInCoreWhere, purge: noPurge };
    expect(await confirmTakedownRequest(core(), first, effects, NOW)).toBe(
      "not_found",
    );
    expect(await confirmTakedownRequest(core(), second, effects, NOW)).toBe(
      "confirmed",
    );
  });

  it("works until the request's due time and not after", async () => {
    const effects = { oweWhere: oweInCoreWhere, purge: noPurge };
    const late = await pastTheCap();
    const lateToken = await confirmTokenFor(late.request.id);
    expect(
      await confirmTakedownRequest(
        core(),
        lateToken,
        effects,
        late.request.dueAt + 1,
      ),
    ).toBe("not_found");
    const due = await pastTheCap();
    const dueToken = await confirmTokenFor(due.request.id);
    expect(
      await confirmTakedownRequest(
        core(),
        dueToken,
        effects,
        due.request.dueAt,
      ),
    ).toBe("confirmed");
  });
});

/**
A request filed from its own address and inbox, as a burst's members are.
*/
function fileAlone(index: number, location: string) {
  return fileTakedownRequest(
    core(),
    {
      email: `burst${String(index)}@example.com`,
      signature: "Sam Runner",
      location,
      description: "",
      isAttested: true,
      idempotencyKey: newUlid(),
      attempt: { token: "token" },
      remoteIp: `203.0.113.${String(index)}`,
      posture: limitsOff(),
    },
    deps,
    NOW,
  );
}

/**
A link that is not ours, one per request.
*/
function elsewhere(index: number): string {
  return `https://elsewhere.example/${String(index)}`;
}

async function hiddenKits(): Promise<number> {
  const rows = await core()
    .select({ id: outfitEntries.id })
    .from(outfitEntries)
    .where(eq(outfitEntries.moderationStatus, "hidden_pending_review"));
  return rows.length;
}

async function heldRows(): Promise<number> {
  const rows = await core().select().from(takedownRequests);
  return rows.filter((row) => row.heldAt !== null).length;
}

describe("the limits, for requests sent together", () => {
  it("hide ten however many filings arrive at once", async () => {
    const entries = await Promise.all(
      Array.from({ length: 15 }, () => sharedEntry()),
    );

    await Promise.all(
      entries.map((entryId, index) => fileAlone(index, entryLink(entryId))),
    );

    expect(await hiddenKits()).toBe(TAKEDOWN_VALVE_PER_HOUR);
    expect(await heldRows()).toBe(TAKEDOWN_VALVE_PER_HOUR);
    const states = await core()
      .select({ holdState: takedownRequests.holdState })
      .from(takedownRequests);
    expect(states.filter((row) => row.holdState === "valve")).toHaveLength(5);
  });

  it("hide ten however many confirms arrive at once", async () => {
    await file("me@example.com", entryLink(await sharedEntry()));
    await file("me@example.com", entryLink(await sharedEntry()));
    const waiting = [];
    for (let index = 0; index < 12; index += 1) {
      const entryId = await sharedEntry();
      waiting.push(await file("me@example.com", entryLink(entryId)));
    }
    const tokens = [];
    for (const row of waiting) tokens.push(await confirmTokenFor(row.id));

    await Promise.all(
      tokens.map((token) =>
        confirmTakedownRequest(
          core(),
          token,
          { oweWhere: oweInCoreWhere, purge: noPurge },
          NOW + 60,
        ),
      ),
    );

    expect(await heldRows()).toBe(TAKEDOWN_VALVE_PER_HOUR);
    expect(await hiddenKits()).toBe(TAKEDOWN_VALVE_PER_HOUR);
  });

  it("hold the requester to the cap however many of theirs arrive at once", async () => {
    const entries = await Promise.all(
      Array.from({ length: 5 }, () => sharedEntry()),
    );

    await Promise.all(
      entries.map((entryId) =>
        fileTakedownRequest(
          core(),
          {
            email: "me@example.com",
            signature: "Sam Runner",
            location: entryLink(entryId),
            description: "",
            isAttested: true,
            idempotencyKey: newUlid(),
            attempt: { token: "token" },
            remoteIp: "203.0.113.9",
            posture: limitsOff(),
          },
          deps,
          NOW,
        ),
      ),
    );

    expect(await heldRows()).toBe(TAKEDOWN_CAP);
  });
});

describe("a request that names nothing a hold moves", () => {
  it("is not counted by the valve, purges nothing and says it hid nothing", async () => {
    const spy = purgeSpy();
    for (let index = 0; index < TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await fileTakedownRequest(
        core(),
        {
          email: `nobody${String(index)}@example.com`,
          signature: "Sam Runner",
          location: entryLink(newUlid()),
          description: "",
          isAttested: true,
          idempotencyKey: newUlid(),
          attempt: { token: "token" },
          remoteIp: `203.0.113.${String(index)}`,
          posture: limitsOff(),
        },
        { ...deps, purge: spy.purge },
        NOW,
      );
    }
    expect(spy.calls).toStrictEqual([]);
    expect(await heldRows()).toBe(0);
    const receipts = await owedWhere(
      (email) => email.email.template.kind === "removal_request_received",
    );
    expect(
      receipts.every((email) => email.email.template.isHidden === false),
    ).toBe(true);

    const real = await sharedEntry();
    await file("someone@example.com", entryLink(real), { ip: "198.51.100.7" });

    expect(await entryStatus(real)).toBe("hidden_pending_review");
  });

  it("alerts one by one for ten an hour, then owes the valve's alert", async () => {
    for (let index = 0; index <= TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await fileAlone(index, elsewhere(index));
    }

    const rows = await core().select().from(takedownRequests);
    const rowAt = (index: number) =>
      rows.find((row) => row.location === elsewhere(index));
    expect(rowAt(0)).toMatchObject({ holdState: NOT_SET, alertedAt: NOW });
    expect(rowAt(TAKEDOWN_VALVE_PER_HOUR - 1)?.alertedAt).toBe(NOW);
    expect(rowAt(TAKEDOWN_VALVE_PER_HOUR)).toMatchObject({
      holdState: "valve",
      alertedAt: NOT_SET,
      heldAt: NOT_SET,
    });
    const alerted = await owedWhere(
      (email) => email.email.template.kind === "removal_requested",
    );
    expect(alerted).toHaveLength(2 * TAKEDOWN_VALVE_PER_HOUR);
    const valve = await owedWhere(
      (email) => email.email.template.kind === "takedown_valve",
    );
    expect(valve).toHaveLength(2);
  });

  it("alerts one by one again once the hour has passed", async () => {
    for (let index = 0; index < TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await fileAlone(index, elsewhere(index));
    }
    const later = await file(
      "later@example.com",
      "https://elsewhere.example/later",
      { now: NOW + 3660, ip: "198.51.100.40" },
    );
    expect(later.alertedAt).toBe(NOW + 3660);
  });

  it("holds a kit a copyright hold has removed, newly hiding nothing", async () => {
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, entryId));
    const spy = purgeSpy();

    const row = await file("me@example.com", entryLink(entryId), {
      purge: spy.purge,
    });

    expect(row).toMatchObject({
      holdState: "held",
      heldAt: NOW,
      hidAt: NOT_SET,
      alertedAt: NOW,
      subjectId: entryId,
    });
    expect(await entryStatus(entryId)).toBe("removed");
    expect(spy.calls).toStrictEqual([]);
  });

  it("pins a kit it held under a copyright hold against a review's Approve", async () => {
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, entryId));
    await file("me@example.com", entryLink(entryId));
    // The hold's restore hands the kit to review, and a report's row is open.
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "hidden_pending_review" })
      .where(eq(outfitEntries.id, entryId));
    const queueId = newUlid();
    await core().insert(reviewQueue).values({
      id: queueId,
      subjectType: "entry",
      subjectId: entryId,
      source: "reports",
      status: "pending",
      createdAt: NOW,
      openedAt: NOW,
    });

    expect(await resolveReview(queueId, await makeUser(), "approve")).toBe(
      "resolved",
    );
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
  });

  it("records a hide for a kit a report already hid, which it pins", async () => {
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "hidden_pending_review" })
      .where(eq(outfitEntries.id, entryId));
    await core().delete(notifications);

    const spy = purgeSpy();
    const row = await file("me@example.com", entryLink(entryId), {
      purge: spy.purge,
    });

    expect(row.heldAt).toBe(NOW);
    expect(row.hidAt).toBeNull();
    expect(row.alertedAt).toBe(NOW);
    // Nothing newly hidden, so nothing to purge.
    expect(spy.calls).toStrictEqual([]);
    // A report already told the author; the request does not again.
    expect(await core().select().from(notifications)).toStrictEqual([]);
  });
});

describe("a request that holds a subject already out of view", () => {
  it("takes one of the hour's one-by-one alerts, and past them keeps its hold and owes the hourly alert", async () => {
    const entryId = await hiddenKit();
    for (let index = 0; index <= TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await file(`held${String(index)}@example.com`, entryLink(entryId), {
        ip: `198.51.100.${String(index + 1)}`,
      });
    }
    const rows = await core().select().from(takedownRequests);
    const filedBy = (index: number) =>
      rows.find(
        (row) => row.requesterEmail === `held${String(index)}@example.com`,
      );

    expect(filedBy(TAKEDOWN_VALVE_PER_HOUR - 1)).toMatchObject({
      holdState: "held",
      heldAt: NOW,
      alertedAt: NOW,
    });
    expect(filedBy(TAKEDOWN_VALVE_PER_HOUR)).toMatchObject({
      holdState: "held",
      heldAt: NOW,
      hidAt: NOT_SET,
      alertedAt: NOT_SET,
    });
    expect(
      await owedWhere(
        (email) => email.email.template.kind === "removal_requested",
      ),
    ).toHaveLength(2 * TAKEDOWN_VALVE_PER_HOUR);
    const valveAlerts = await owedWhere(
      (email) => email.email.template.kind === "takedown_valve",
    );
    expect(valveAlerts.map((email) => email.dedupeKey)).toStrictEqual([
      `takedown_valve:${String(valveHour(NOW))}:op-one`,
      `takedown_valve:${String(valveHour(NOW))}:op-two`,
    ]);
  });

  it("owes no hourly alert while the allowance has room", async () => {
    const entryId = await hiddenKit();
    await file("held@example.com", entryLink(entryId));
    expect(
      await owedWhere(
        (email) => email.email.template.kind === "takedown_valve",
      ),
    ).toStrictEqual([]);
  });

  it("spends the allowance links that are not ours share", async () => {
    for (let index = 0; index < TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await fileAlone(index, elsewhere(index));
    }
    const row = await file("held@example.com", entryLink(await hiddenKit()), {
      ip: "198.51.100.90",
    });
    expect(row).toMatchObject({ holdState: "held", alertedAt: NOT_SET });
    expect(
      await owedWhere((email) =>
        email.dedupeKey.startsWith(`removal_requested:${row.id}`),
      ),
    ).toStrictEqual([]);
  });

  it("leaves the allowance to requests that hide nothing when it hides something new", async () => {
    const hider = await file(
      "hider@example.com",
      entryLink(await sharedEntry()),
    );
    expect(hider).toMatchObject({ hidAt: NOW, alertedAt: NOT_SET });
    expect(
      await owedWhere((email) =>
        email.dedupeKey.startsWith(`removal_requested:${hider.id}`),
      ),
    ).toHaveLength(2);
  });

  it("owes the hourly alert at its confirm past the allowance", async () => {
    const entryId = await hiddenKit();
    const a = await sharedEntry();
    const b = await sharedEntry();
    await file("me@example.com", entryLink(a));
    await file("me@example.com", entryLink(b));
    const waiting = await file("me@example.com", entryLink(entryId));
    expect(waiting.holdState).toBe("confirm");
    // Others' addresses, none of them this requester's.
    for (let index = 20; index < 20 + TAKEDOWN_VALVE_PER_HOUR; index += 1) {
      await fileAlone(index, elsewhere(index));
    }

    await confirmTakedownRequest(
      core(),
      await confirmTokenFor(waiting.id),
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );

    const [row] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, waiting.id));
    expect(row).toMatchObject({
      holdState: "held",
      heldAt: NOW + 60,
      alertedAt: NOT_SET,
    });
    expect(
      await owedWhere((email) =>
        email.dedupeKey.startsWith(`removal_requested:${waiting.id}`),
      ),
    ).toStrictEqual([]);
    expect(
      await owedWhere((email) =>
        email.dedupeKey.startsWith(
          `takedown_valve:${String(valveHour(NOW + 60))}:`,
        ),
      ),
    ).toHaveLength(2);
  });
});

describe("a request about a subject already out of view, while the valve is shut", () => {
  it("holds a kit a report hid, and pins it against a review's Approve", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    const entryId = await hiddenKit();
    const row = await file("me@example.com", entryLink(entryId));

    expect(row).toMatchObject({
      holdState: "held",
      heldAt: NOW,
      hidAt: NOT_SET,
      alertedAt: NOW,
    });
    const queueId = newUlid();
    await core().insert(reviewQueue).values({
      id: queueId,
      subjectType: "entry",
      subjectId: entryId,
      source: "reports",
      status: "pending",
      createdAt: NOW,
      openedAt: NOW,
    });
    await resolveReview(queueId, await makeUser(), "approve");
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
  });

  it("holds a kit a copyright hold removed", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, entryId));

    const row = await file("me@example.com", entryLink(entryId));

    expect(row).toMatchObject({ holdState: "held", heldAt: NOW });
    expect(await entryStatus(entryId)).toBe("removed");
  });

  it("holds a photo a report hid", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    const entryId = await sharedEntry();
    const photoId = await photoOn(entryId, "hidden_pending_review");

    const row = await file("me@example.com", photoLink(entryId, photoId));

    expect(row).toMatchObject({
      subjectType: "photo",
      holdState: "held",
      heldAt: NOW,
    });
  });

  it("still holds nothing for a public kit, or for a blocked requester", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    const open = await file("one@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.61",
    });
    expect(open).toMatchObject({ holdState: "valve", heldAt: NOT_SET });

    await core()
      .insert(takedownBlocks)
      .values({
        key: requesterKey("two@example.com"),
        kind: "email",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const blocked = await file(
      "two@example.com",
      entryLink(await hiddenKit()),
      {
        ip: "198.51.100.62",
      },
    );
    expect(blocked).toMatchObject({ holdState: "blocked", heldAt: NOT_SET });
    // A later request's statements touch only its own row.
    const [after] = await core()
      .select({ holdState: takedownRequests.holdState })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, open.id));
    expect(after?.holdState).toBe("valve");
  });

  it("holds it at its confirm too", async () => {
    const entryId = await hiddenKit();
    await file("me@example.com", entryLink(await sharedEntry()));
    await file("me@example.com", entryLink(await sharedEntry()));
    const waiting = await file("me@example.com", entryLink(entryId));
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW + 60);

    await confirmTakedownRequest(
      core(),
      await confirmTokenFor(waiting.id),
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );

    const [row] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, waiting.id));
    expect(row).toMatchObject({ holdState: "held", heldAt: NOW + 60 });
  });
});

/**
 * A handle on the core database whose next batch first lets `before` run:
 * the moment between a confirm's reads and its batch.
 */
function landingFirst(before: () => Promise<unknown>) {
  const db = core();
  const batch = db.batch.bind(db);
  Reflect.set(
    db,
    "batch",
    async (...statements: Parameters<typeof db.batch>) => {
      await before();
      return batch(...statements);
    },
  );
  return db;
}

describe("a confirm that lands after a decision", () => {
  it("hides nothing and alerts no one once the request was declined", async () => {
    const { entryId, request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    const before = await owedWhere(
      (email) => email.email.template.kind === "removal_requested",
    );

    await confirmTakedownRequest(
      landingFirst(async () =>
        decideRemovalRequest(
          core(),
          "op-one",
          request.id,
          {
            shown: await shownRequestOf(request.id),
            outcome: "declined",
            reason: "Not what it says.",
          },
          NOW + 30,
        ),
      ),
      token,
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );

    expect(await entryStatus(entryId)).toBe("ok");
    const [row] = await core()
      .select()
      .from(takedownRequests)
      .where(eq(takedownRequests.id, request.id));
    expect(row).toMatchObject({
      status: "declined",
      confirmedAt: NOT_SET,
      heldAt: NOT_SET,
    });
    expect(
      await owedWhere(
        (email) => email.email.template.kind === "removal_requested",
      ),
    ).toHaveLength(before.length);
  });

  it("hides nothing again when a second press in the same second lands after the Decline", async () => {
    const { entryId, request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    const effects = { oweWhere: oweInCoreWhere, purge: noPurge };

    await confirmTakedownRequest(
      landingFirst(async () => {
        await confirmTakedownRequest(core(), token, effects, NOW + 60);
        await decideRemovalRequest(
          core(),
          "op-one",
          request.id,
          {
            shown: await shownRequestOf(request.id),
            outcome: "declined",
            reason: "Not what it says.",
          },
          NOW + 60,
        );
      }),
      token,
      effects,
      NOW + 60,
    );

    expect(await entryStatus(entryId)).toBe("ok");
  });
});

describe("what a request that held something already out of view tells", () => {
  it("tells the author once when two requests for one kit land together", async () => {
    const entryId = await sharedEntry();
    await core().delete(notifications);

    await fileTakedownRequest(
      landingFirst(async () => {
        await file("first@example.com", entryLink(entryId), {
          ip: "198.51.100.71",
        });
        // The author reads the first notice before the second lands.
        await core().update(notifications).set({ read: true });
      }),
      {
        email: "second@example.com",
        signature: "Sam Runner",
        location: `${entryLink(entryId)}?again`,
        description: "",
        isAttested: true,
        idempotencyKey: newUlid(),
        attempt: { token: "token" },
        remoteIp: "198.51.100.72",
        posture: limitsOff(),
      },
      deps,
      NOW,
    );

    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    const notices = await core().select().from(notifications);
    expect(notices.map((notice) => notice.read)).toStrictEqual([true]);
  });

  it("tells the requester about a removed kit that it is hidden", async () => {
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, entryId));

    const row = await file("me@example.com", entryLink(entryId));

    const [receipt] = await owedWhere(
      (email) => email.dedupeKey === `removal_request_received:${row.id}`,
    );
    expect(receipt?.email.template).toStrictEqual({
      kind: "removal_request_received",
      dueAt: row.dueAt,
      isHidden: true,
      confirmRequestId: row.id,
      waits: false,
      about: { kind: "kit", entryId },
    });
  });
});

describe("Block and decline all, on a shared address", () => {
  it("declines only the requester's own, and still blocks the network", async () => {
    const a = await sharedEntry();
    const b = await sharedEntry();
    const theirs = await file("me@example.com", entryLink(a));
    const neighbour = await file("you@example.com", entryLink(b));
    expect(neighbour.ipKey).toBe(theirs.ipKey);

    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: theirs.id, shown: await shownBlockOf(theirs.id) },
        NOW + 10,
      ),
    ).toStrictEqual({
      status: "blocked",
      declined: 1,
      declinedIds: [theirs.id],
      keysBlocked: ["ip"],
    });

    const [still] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, neighbour.id));
    expect(still?.status).toBe("pending");
    expect(await entryStatus(b)).toBe("hidden_pending_review");
    const later = await file(
      "someone@example.com",
      entryLink(await sharedEntry()),
    );
    expect(later.holdState).toBe("blocked");
  });
});

describe("what a filed request names", () => {
  it("reads a kit's link as the kit, even when its id is a photo's", async () => {
    const entryId = await sharedEntry();
    const photoId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: photoId,
        entryId,
        photoKey: `entries/x/${entryId}/${photoId}.jpg`,
        position: 0,
        screenStatus: "pass",
      });

    const row = await file(
      "me@example.com",
      `https://dialed.run/kit/${photoId}`,
    );

    expect(await requestSubjectOf(core(), row)).toStrictEqual({
      subjectType: "entry",
      subjectId: photoId,
      entryId: photoId,
    });
  });
});

/**
The reads of one request's own row by its id, outside any batch.
*/
function readsById(statements: readonly string[]): string[] {
  return statements.filter((sql) =>
    /^select .* from "takedown_requests" where "takedown_requests"\."id" = \?/u.test(
      sql,
    ),
  );
}

function requestFor(email: string, location: string, key = newUlid()) {
  return {
    email,
    signature: "Sam Runner",
    location,
    description: "",
    isAttested: true as const,
    idempotencyKey: key,
    attempt: { token: "token" },
    remoteIp: "203.0.113.9",
    posture: limitsOff(),
  };
}

describe("what a request reads back, and its receipt's words", () => {
  it("reads its row back to purge only for a link of ours", async () => {
    const elsewhereReads = await queriesDuring(() =>
      fileTakedownRequest(
        core(),
        requestFor("me@example.com", "https://elsewhere.example/x"),
        deps,
        NOW,
      ),
    );
    const ours = await sharedEntry();
    const oursReads = await queriesDuring(() =>
      fileTakedownRequest(
        core(),
        requestFor("you@example.com", entryLink(ours)),
        deps,
        NOW,
      ),
    );

    expect(readsById(elsewhereReads.statements)).toStrictEqual([]);
    expect(readsById(oursReads.statements)).toHaveLength(1);
  });

  it("alerts every operator once when one confirm is pressed twice at once", async () => {
    const { request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    const effects = { oweWhere: oweInCoreWhere, purge: noPurge };

    await Promise.all([
      confirmTakedownRequest(core(), token, effects, NOW + 60),
      confirmTakedownRequest(core(), token, effects, NOW + 61),
    ]);

    const alerts = await owedWhere((email) =>
      email.dedupeKey.startsWith(`removal_requested:${request.id}:`),
    );
    expect(alerts.map((email) => email.dedupeKey)).toStrictEqual([
      `removal_requested:${request.id}:op-one`,
      `removal_requested:${request.id}:op-two`,
    ]);
  });

  it("alerts every operator once when one confirm is pressed twice in the same second", async () => {
    const { request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    const effects = { oweWhere: oweInCoreWhere, purge: noPurge };

    // Both presses read the row unconfirmed and claim the same moment, so
    // the losing batch's alerts match the winner's claim; the alert's key
    // keeps it owed once. If the drain sends the first between the two
    // batches, the second is owed again: watch item #1865.
    await Promise.all([
      confirmTakedownRequest(core(), token, effects, NOW + 60),
      confirmTakedownRequest(core(), token, effects, NOW + 60),
    ]);

    const alerts = await owedWhere((email) =>
      email.dedupeKey.startsWith(`removal_requested:${request.id}:`),
    );
    expect(alerts.map((email) => email.dedupeKey)).toStrictEqual([
      `removal_requested:${request.id}:op-one`,
      `removal_requested:${request.id}:op-two`,
    ]);
  });

  it("answers a second confirm from the one read of its token", async () => {
    const { request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    const effects = { oweWhere: oweInCoreWhere, purge: noPurge };
    await confirmTakedownRequest(core(), token, effects, NOW + 60);

    let answer = "";
    const { statements } = await queriesDuring(async () => {
      answer = await confirmTakedownRequest(core(), token, effects, NOW + 120);
    });

    expect(answer).toBe("confirmed");
    expect(statements).toHaveLength(1);
  });

  it("files once when the same request is sent twice at once", async () => {
    const entryId = await sharedEntry();
    const key = newUlid();

    const same = requestFor("me@example.com", entryLink(entryId), key);
    const answers = await Promise.all([
      fileTakedownRequest(core(), same, deps, NOW),
      fileTakedownRequest(core(), same, deps, NOW),
    ]);

    expect(answers).toStrictEqual([
      { status: "received" },
      { status: "received" },
    ]);
    expect(await core().select().from(takedownRequests)).toHaveLength(1);
  });

  it("tells a requester whose request hid something exactly that", async () => {
    const entryId = await sharedEntry();
    const row = await file("me@example.com", entryLink(entryId));

    const [receipt] = await owedWhere(
      (email) => email.dedupeKey === `removal_request_received:${row.id}`,
    );
    expect(receipt?.email.template).toStrictEqual({
      kind: "removal_request_received",
      dueAt: row.dueAt,
      isHidden: true,
      confirmRequestId: row.id,
      waits: false,
      about: { kind: "kit", entryId },
    });
  });

  it("tells a requester who must confirm that nothing is hidden yet", async () => {
    const { entryId, request } = await pastTheCap();

    const [receipt] = await owedWhere(
      (email) => email.dedupeKey === `removal_request_received:${request.id}`,
    );
    expect(receipt?.email.template).toStrictEqual({
      kind: "removal_request_received",
      dueAt: request.dueAt,
      isHidden: false,
      confirmRequestId: request.id,
      waits: true,
      about: { kind: "kit", entryId },
    });
  });
});

describe("the removal requests' purge count", () => {
  it("is kept under a key of its own, which no runner's id can be", () => {
    expect(REMOVAL_REQUESTS_PURGE_KEY).toMatch(/^[a-z-]+$/u);
    expect(ulidSchema.safeParse(REMOVAL_REQUESTS_PURGE_KEY).success).toBe(
      false,
    );
  });
});

function byText(one: string, other: string): number {
  return one.localeCompare(other);
}

async function photoStatus(photoId: string) {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId));
  return row?.status;
}

async function requestRow(id: string) {
  const [row] = await core()
    .select()
    .from(takedownRequests)
    .where(eq(takedownRequests.id, id));
  return row;
}

describe("a blocked requester's request", () => {
  it("is declined as it is filed, with the block's reason, and still gets the ordinary receipt", async () => {
    await core()
      .insert(takedownBlocks)
      .values({
        key: requesterKey("me@example.com"),
        kind: "email",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const kit = await sharedEntry();
    const row = await file("me@example.com", entryLink(kit));

    expect(row).toMatchObject({
      holdState: "blocked",
      status: "declined",
      declineReason: "Blocked as abuse",
      resolvedAt: NOW,
      resolvedBy: NOT_SET,
    });
    expect(await entryStatus(kit)).toBe("ok");
    expect(await kindsOwed()).toStrictEqual(["removal_request_received"]);
  });

  it("is declined at its confirm when its network was blocked while it waited", async () => {
    const { entryId, request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    await core()
      .insert(takedownBlocks)
      .values({
        key: z.string().parse(request.ipKey),
        kind: "ip",
        createdAt: NOW,
        createdBy: "op-one",
      });
    const before = await owed();

    await confirmTakedownRequest(
      core(),
      token,
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );

    expect(await requestRow(request.id)).toMatchObject({
      holdState: "blocked",
      status: "declined",
      declineReason: "Blocked as abuse",
      resolvedAt: NOW + 60,
      heldAt: NOT_SET,
    });
    expect(await entryStatus(entryId)).toBe("ok");
    expect(await owed()).toHaveLength(before.length);
  });

  it("is declined at its confirm by its address's block when it was filed with no key of its own", async () => {
    const { entryId, request } = await pastTheCap();
    const token = await confirmTokenFor(request.id);
    await core()
      .update(takedownRequests)
      .set({ requesterKey: NOT_SET, ipKey: NOT_SET })
      .where(eq(takedownRequests.id, request.id));
    await core()
      .insert(takedownBlocks)
      .values({
        key: requesterKey(request.requesterEmail),
        kind: "email",
        createdAt: NOW,
        createdBy: "op-one",
      });

    await confirmTakedownRequest(
      core(),
      token,
      { oweWhere: oweInCoreWhere, purge: noPurge },
      NOW + 60,
    );

    expect(await requestRow(request.id)).toMatchObject({
      holdState: "blocked",
      status: "declined",
      declineReason: "Blocked as abuse",
    });
    expect(await entryStatus(entryId)).toBe("ok");
  });
});

describe("a request still waiting on its confirm", () => {
  it("is declined once its 48 hours have passed, and no other request is", async () => {
    const { request } = await pastTheCap();
    const others = await core()
      .select({ id: takedownRequests.id })
      .from(takedownRequests)
      .where(ne(takedownRequests.id, request.id));

    await declineLapsedRequests(core(), request.dueAt);
    expect(await requestRow(request.id)).toMatchObject({ status: "pending" });

    await declineLapsedRequests(core(), request.dueAt + 1);
    expect(await requestRow(request.id)).toMatchObject({
      status: "declined",
      declineReason: "Not confirmed",
      resolvedAt: request.dueAt + 1,
      resolvedBy: NOT_SET,
    });
    const after = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(
        inArray(
          takedownRequests.id,
          others.map((other) => other.id),
        ),
      );
    expect(after.map((row) => row.status)).toStrictEqual([
      "pending",
      "pending",
    ]);
    expect(await kindsOwed()).not.toContain("removal_request_decided");
  });

  it("does not hold back a Decline's give-back, where one that holds does", async () => {
    const kit = await sharedEntry();
    const hid = await file("me@example.com", entryLink(kit));
    const waiting = (heldAt: number | undefined) =>
      core()
        .insert(takedownRequests)
        .values({
          id: newUlid(),
          requesterEmail: "you@example.com",
          signature: "x",
          location: entryLink(kit),
          subjectType: "entry",
          subjectId: kit,
          dueAt: NOW + 172_800,
          createdAt: NOW,
          idempotencyKey: newUlid(),
          requesterKey: "you@example.com",
          holdState: heldAt === undefined ? "confirm" : "held",
          heldAt,
        });
    await waiting(undefined);

    await decideRemovalRequest(core(), "op-one", hid.id, {
      shown: await shownRequestOf(hid.id),
      outcome: "declined",
      reason: "shoes",
    });
    expect(await entryStatus(kit)).toBe("ok");

    const again = await file("they@example.com", entryLink(kit), {
      ip: "198.51.100.20",
    });
    expect(await entryStatus(kit)).toBe("hidden_pending_review");
    await waiting(NOW);
    await decideRemovalRequest(core(), "op-one", again.id, {
      shown: await shownRequestOf(again.id),
      outcome: "declined",
      reason: "shoes",
    });
    expect(await entryStatus(kit)).toBe("hidden_pending_review");
  });
});

/**
Sixty requests from one network an hour before NOW, none naming a link of ours.
*/
async function junk(secret: string | undefined) {
  for (let index = 0; index < 60; index += 1) {
    await file(`junk${String(index)}@example.com`, `words ${String(index)}`, {
      ip: "203.0.113.7",
      now: NOW - 3600,
      secret,
    });
  }
}

describe("Review's list, behind many requests that may not act", () => {
  it("lists the requests that may act first, and counts every pending one", async () => {
    await junk(SECRET);
    const kit = await sharedEntry();
    const real = await file("someone@example.com", entryLink(kit), {
      ip: "198.51.100.9",
    });

    const listed = await pendingTakedownRequests(core(), NOW);
    expect(listed).toHaveLength(50);
    expect(
      listed.slice(0, 3).map((request) => request.holdState),
    ).not.toContain("confirm");
    expect(listed.map((request) => request.id)).toContain(real.id);
    expect(await pendingTakedownCount(core())).toBe(61);
  });

  it("counts what it cannot list when every request may act", async () => {
    await junk(undefined);
    await file("someone@example.com", entryLink(await sharedEntry()), {
      ip: "198.51.100.9",
      secret: undefined,
    });

    expect(await pendingTakedownRequests(core(), NOW)).toHaveLength(50);
    expect(await pendingTakedownCount(core())).toBe(61);
  });
});

describe("a request naming a photo on a kit already out of view", () => {
  it("holds the photo itself while the valve is shut, so it stays hidden when the kit comes back", async () => {
    await heldThisHour(TAKEDOWN_VALVE_PER_HOUR, NOW);
    const kit = await hiddenKit();
    const photo = await photoOn(kit, "pass");

    const row = await file("me@example.com", photoLink(kit, photo));

    expect(row).toMatchObject({
      holdState: "held",
      heldAt: NOW,
      hidAt: NOT_SET,
    });
    expect(await photoStatus(photo)).toBe("hidden_pending_review");
    const queueId = newUlid();
    await core().insert(reviewQueue).values({
      id: queueId,
      subjectType: "entry",
      subjectId: kit,
      source: "reports",
      status: "pending",
      createdAt: NOW,
      openedAt: NOW,
    });
    await resolveReview(queueId, await makeUser(), "approve");
    expect(await entryStatus(kit)).toBe("ok");
    expect(await photoStatus(photo)).toBe("hidden_pending_review");

    await decideRemovalRequest(core(), "op-one", row.id, {
      shown: await shownRequestOf(row.id),
      outcome: "declined",
      reason: "shoes",
    });
    expect(await photoStatus(photo)).toBe("pending");
  });

  it("holds the photo with the valve open too, taking no place in it", async () => {
    const kit = await hiddenKit();
    const photo = await photoOn(kit, "pass");
    const spy = purgeSpy();

    const row = await file("me@example.com", photoLink(kit, photo), {
      purge: spy.purge,
    });

    expect(row).toMatchObject({
      holdState: "held",
      heldAt: NOW,
      hidAt: NOT_SET,
    });
    expect(await photoStatus(photo)).toBe("hidden_pending_review");
    expect(spy.calls).toStrictEqual([]);
  });
});

/**
 * That a Block and decline all was refused as changed since the page
 * loaded, and declined and blocked nothing.
 */
async function expectBlockRefused(
  blocked: Promise<unknown>,
  ids: readonly string[],
): Promise<void> {
  await expect(blocked).rejects.toBeInstanceOf(ControlRefusal);
  await expect(blocked).rejects.toHaveProperty(
    "message",
    "This changed since the page loaded.",
  );
  const rows = await core()
    .select({ status: takedownRequests.status })
    .from(takedownRequests)
    .where(inArray(takedownRequests.id, [...ids]));
  expect(rows.map((row) => row.status)).toStrictEqual(ids.map(() => "pending"));
  expect(await core().select().from(takedownBlocks)).toStrictEqual([]);
}

describe("Block and decline all, held to the requester's requests the page showed", () => {
  it("blocks nothing when the requester filed another since the page showed them", async () => {
    const first = await file("me@example.com", "somewhere-1");
    const shown = await shownBlockOf(first.id);
    const later = await file("me@example.com", "somewhere-2", {
      now: NOW + 60,
    });

    await expectBlockRefused(
      blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: first.id, shown },
        NOW + 120,
      ),
      [first.id, later.id],
    );
  });

  it("blocks nothing when one of the requester's requests was decided since the page showed them", async () => {
    const first = await file("me@example.com", "somewhere-1", {
      now: NOW + 60,
    });
    const older = await file("me@example.com", "somewhere-2");
    const shown = await shownBlockOf(first.id);
    expect(shown).toMatchObject({ count: 2, newestAt: NOW + 60 });
    await core()
      .update(takedownRequests)
      .set({ status: "declined" })
      .where(eq(takedownRequests.id, older.id));

    await expectBlockRefused(
      blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: first.id, shown },
        NOW + 120,
      ),
      [first.id],
    );
  });

  it("blocks nothing when as many requests are open but a newer one is among them", async () => {
    const first = await file("me@example.com", "somewhere-1");
    const decided = await file("me@example.com", "somewhere-2");
    const shown = await shownBlockOf(first.id);
    await core()
      .update(takedownRequests)
      .set({ status: "declined" })
      .where(eq(takedownRequests.id, decided.id));
    const later = await file("me@example.com", "somewhere-3", {
      now: NOW + 60,
    });

    await expectBlockRefused(
      blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: first.id, shown },
        NOW + 120,
      ),
      [first.id, later.id],
    );
  });

  it("blocks nothing when one request was decided and another filed since, though the count and the newest match", async () => {
    const first = await file("me@example.com", "somewhere-1", {
      now: NOW + 60,
    });
    const older = await file("me@example.com", "somewhere-2");
    const shown = await shownBlockOf(first.id);
    expect(shown).toMatchObject({ count: 2, newestAt: NOW + 60 });
    await core()
      .update(takedownRequests)
      .set({ status: "declined", resolvedAt: NOW + 90 })
      .where(eq(takedownRequests.id, older.id));
    const unseen = await file("me@example.com", "somewhere-3", {
      now: NOW + 60,
    });

    await expectBlockRefused(
      blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: first.id, shown },
        NOW + 120,
      ),
      [first.id, unseen.id],
    );
  });

  it("blocks no address when the request was confirmed since the page showed it", async () => {
    const row = await file("me@example.com", "somewhere-1");
    const shown = await shownBlockOf(row.id);
    expect(shown.isConfirmed).toBe(false);
    await confirmedAt(row.id, NOW + 30);

    await expectBlockRefused(
      blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: row.id, shown },
        NOW + 120,
      ),
      [row.id],
    );
  });

  it("blocks and declines the whole set as the page now shows it", async () => {
    const first = await file("me@example.com", "somewhere-1");
    const later = await file("me@example.com", "somewhere-2", {
      now: NOW + 60,
    });

    expect(
      await blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: first.id, shown: await shownBlockOf(first.id) },
        NOW + 120,
      ),
    ).toMatchObject({ status: "blocked", declined: 2 });
    expect(new Set([first.id, later.id]).size).toBe(2);
  });
});
