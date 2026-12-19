import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { user } from "../../src/db/schema-auth";
import { primaryCoreDb } from "../../src/env";
import {
  REGION_BLOCKED_CODE,
  type BlockedRegion,
} from "../../src/lib/contracts/access";
import { newUlid } from "../../src/lib/ids";
import type { AccessGate } from "../../src/modules/auth/access-hook";
import { createAuth } from "../../src/modules/auth/create-auth";
import {
  inPlacement,
  requestPlacement,
} from "../../src/modules/auth/placement";
import { inBackground } from "./background";
import { recordingMail } from "./mail-recorder";

/**
 * The placement scope (design 370 §A4): a sign-up reads where its request
 * was placed from the scope the Worker opens, however the request then
 * reached Better Auth, and one outside any scope is refused before
 * anything is asked or written.
 */
const db = primaryCoreDb();

const ORIGIN = "https://dialed.test";

const PASSWORD = ["placement", "test", "passphrase"].join("-");

/**
The app's gate, open and watched: it places each sign-up from the scope.
*/
function placedGate() {
  const gate = {
    isInviteOnly: false,
    checksAge: false,
    passesTurnstile: vi.fn<AccessGate["passesTurnstile"]>(() =>
      Promise.resolve(true),
    ),
    standing: vi.fn<AccessGate["standing"]>(() => Promise.resolve("open")),
    claim: vi.fn<AccessGate["claim"]>(() => Promise.resolve("redeemed")),
    isClosedAddress: vi.fn<AccessGate["isClosedAddress"]>(() =>
      Promise.resolve(false),
    ),
    signUpPlacement: "from-the-request",
    confirm: vi.fn<AccessGate["confirm"]>(() => Promise.resolve()),
  } satisfies AccessGate;
  return gate;
}

function instance(access: AccessGate) {
  return createAuth({
    db,
    secret: "test-secret-not-for-production",
    background: inBackground,
    baseUrl: ORIGIN,
    mail: recordingMail(),
    passwordScreen: {
      verdict: () => Promise.resolve("clean" as const),
      report: () => {
        // this screen always answers
      },
    },
    access,
  });
}

function address(): string {
  return `placement-${newUlid().toLowerCase()}@example.test`;
}

/**
The Worker's request, as Cloudflare's edge placed it.
*/
function placedAt(regionCode: string): Request {
  return new Request(`${ORIGIN}/`, { cf: { country: "US", regionCode } });
}

const TENNESSEE = placedAt("TN");
const OREGON = placedAt("OR");

/**
A sign-up over HTTP, made here: a new request with no `cf` of its own.
*/
function signUpRequest(email: string): Request {
  return new Request(`${ORIGIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, name: "" }),
  });
}

async function accountFor(email: string) {
  const [row] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  return row;
}

describe("the placement scope", () => {
  it("is the request's own cf, read once, and none outside a request", () => {
    expect(requestPlacement()).toBeUndefined();
    const seen = inPlacement(TENNESSEE, () => requestPlacement());
    expect(seen).toStrictEqual({ blockedRegion: "TN" satisfies BlockedRegion });
    expect(inPlacement(OREGON, () => requestPlacement())).toStrictEqual({
      blockedRegion: undefined,
    });
    // Local dev: no cf, placed nowhere, and not blocked.
    expect(
      inPlacement(new Request(`${ORIGIN}/`), () => requestPlacement()),
    ).toStrictEqual({ blockedRegion: undefined });
    expect(requestPlacement()).toBeUndefined();
  });

  it("reads no header for a place", () => {
    const claimed = new Request(`${ORIGIN}/`, {
      headers: { "cf-ipcountry": "US", "cf-region-code": "TN" },
    });
    expect(inPlacement(claimed, () => requestPlacement())).toStrictEqual({
      blockedRegion: undefined,
    });
  });

  it("keeps two requests in flight in one isolate apart", async () => {
    const auth = instance(placedGate());
    const blocked = address();
    const placed = address();
    const [fromTennessee, fromOregon] = await Promise.allSettled([
      inPlacement(TENNESSEE, () =>
        auth.api.signUpEmail({
          body: { email: blocked, password: PASSWORD, name: "" },
        }),
      ),
      inPlacement(OREGON, () =>
        auth.api.signUpEmail({
          body: { email: placed, password: PASSWORD, name: "" },
        }),
      ),
    ]);
    expect(fromTennessee.status).toBe("rejected");
    expect(fromOregon.status).toBe("fulfilled");
    expect(await accountFor(blocked)).toBeUndefined();
    expect(await accountFor(placed)).toBeDefined();
  });
});

describe("a sign-up inside a blocked request", () => {
  it("is refused when the server calls auth directly", async () => {
    const auth = instance(placedGate());
    const email = address();
    await expect(
      inPlacement(TENNESSEE, () =>
        auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "" } }),
      ),
    ).rejects.toMatchObject({ body: { code: REGION_BLOCKED_CODE } });
    expect(await accountFor(email)).toBeUndefined();
  });

  it("is refused through the handler, on a request made here with no cf", async () => {
    const auth = instance(placedGate());
    const email = address();
    const answered = await inPlacement(TENNESSEE, () =>
      auth.handler(signUpRequest(email)),
    );
    expect(answered.status).toBe(403);
    await expect(answered.json()).resolves.toMatchObject({
      code: REGION_BLOCKED_CODE,
    });
    expect(await accountFor(email)).toBeUndefined();
  });

  it("is made inside a request placed elsewhere, or nowhere", async () => {
    const auth = instance(placedGate());
    for (const request of [OREGON, new Request(`${ORIGIN}/`)]) {
      const email = address();
      const answered = await inPlacement(request, () =>
        auth.handler(signUpRequest(email)),
      );
      expect(answered.status).toBe(200);
      expect(await accountFor(email)).toBeDefined();
    }
  });
});

describe("a sign-up outside any request", () => {
  it("is refused before the gate is asked anything, and writes no account", async () => {
    const gate = placedGate();
    const auth = instance(gate);
    const email = address();
    await expect(
      auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "" } }),
    ).rejects.toThrow();
    const answered = await auth.handler(signUpRequest(address()));
    expect(answered.ok).toBe(false);
    expect(await accountFor(email)).toBeUndefined();
    for (const asked of [
      gate.passesTurnstile,
      gate.standing,
      gate.claim,
      gate.isClosedAddress,
      gate.confirm,
    ]) {
      expect(asked).not.toHaveBeenCalled();
    }
  });

  it("is placed nowhere by a test's gate, and made", async () => {
    const auth = instance({
      ...placedGate(),
      signUpPlacement: "none-in-tests",
    });
    const email = address();
    await auth.api.signUpEmail({
      body: { email, password: PASSWORD, name: "" },
    });
    expect(await accountFor(email)).toBeDefined();
  });
});
