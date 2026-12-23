import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { user } from "../../src/db/schema-auth";
import { accountDeletions, userProfiles } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import {
  accountGates,
  apiAccountGateSchema,
} from "../../src/lib/contracts/api-v1/account";
import { apiMetaSchema } from "../../src/lib/contracts/api-v1/meta";
import { nowSeconds } from "../../src/lib/now";
import { apiDeps, serveApi } from "../../src/modules/api";
import { MINIMUM_APP_VERSION } from "../../src/modules/api/meta";
import { signedIn } from "../auth/app-sessions";

/**
 * What the app asks at launch (design 378, #1911), through the real frame.
 */
const db = primaryCoreDb();

async function answered(path: string, bearer?: string) {
  const response = await serveApi(
    new Request(`${API_ORIGIN}${path}`, {
      headers:
        bearer === undefined ? {} : { authorization: `Bearer ${bearer}` },
    }),
    { ...apiDeps(), keepAlive: vi.fn() },
  );
  const body: unknown = await response.json();
  return { status: response.status, body };
}

async function bodyOf(path: string, bearer?: string): Promise<unknown> {
  const { body } = await answered(path, bearer);
  return body;
}

/**
Whether `/v1/meta`'s schema reads `minimumAppVersion`, or none.
*/
function isVersionRead(minimumAppVersion?: string): boolean {
  return apiMetaSchema.safeParse({ apiVersion: 1, minimumAppVersion }).success;
}

/**
Sets `userId`'s profile row, made when there is none.
*/
async function withProfile(
  userId: string,
  set: Partial<typeof userProfiles.$inferInsert>,
) {
  await db
    .insert(userProfiles)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: userProfiles.userId, set });
}

describe("GET /v1/account", () => {
  it("answers the address, and that it is not confirmed", async () => {
    const { userId, email, bearer } = await signedIn();
    await db
      .update(user)
      .set({ emailVerified: false })
      .where(eq(user.id, userId));
    expect(await answered("/v1/account", bearer)).toStrictEqual({
      status: 200,
      body: { email, emailConfirmed: false },
    });
  });

  it("says so once it is confirmed", async () => {
    const { userId, email, bearer } = await signedIn();
    await db
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, userId));
    expect(await answered("/v1/account", bearer)).toStrictEqual({
      status: 200,
      body: { email, emailConfirmed: true },
    });
  });
});

describe("GET /v1/account/preferences", () => {
  const path = "/v1/account/preferences";

  it("answers the default units and no zone for a runner who has set none", async () => {
    const { bearer } = await signedIn();
    expect(await answered(path, bearer)).toStrictEqual({
      status: 200,
      body: { units: { temperature: "f", distance: "mi" } },
    });
  });

  it("answers the runner's units and their place's zone", async () => {
    const { userId, bearer } = await signedIn();
    await withProfile(userId, {
      tempUnit: "c",
      distanceUnit: "km",
      timeZone: "Europe/Oslo",
    });
    expect(await bodyOf(path, bearer)).toStrictEqual({
      units: { temperature: "c", distance: "km" },
      timeZone: "Europe/Oslo",
    });
  });
});

describe("GET /v1/account/gate", () => {
  it("walks a runner from no handle, to a handle, to a rename owed", async () => {
    const { userId, bearer } = await signedIn();
    const gate = () => bodyOf("/v1/account/gate", bearer);
    expect(await gate()).toStrictEqual({ gate: "needs-handle" });
    await withProfile(userId, {
      username: `u${userId.slice(-12).toLowerCase()}`,
    });
    expect(await gate()).toStrictEqual({ gate: "has-handle" });
    await withProfile(userId, { usernameResetReason: "impersonation" });
    expect(await gate()).toStrictEqual({ gate: "renamed" });
  });

  it("tells a leaving runner so, where every other row refuses them", async () => {
    const { userId, bearer } = await signedIn();
    const now = nowSeconds();
    await db.insert(accountDeletions).values({
      userId,
      requestedAt: now,
      purgeAfter: now + 24 * 3600,
    });
    expect(await answered("/v1/account/gate", bearer)).toStrictEqual({
      status: 200,
      body: { gate: "leaving" },
    });
    expect(await answered("/v1/account/onboarding", bearer)).toMatchObject({
      status: 403,
      body: { code: "ACCOUNT_LEAVING" },
    });
  });

  it("names every gate the web's has but signed out", () => {
    for (const gate of accountGates) {
      expect(apiAccountGateSchema().parse({ gate })).toStrictEqual({ gate });
    }
    expect(
      apiAccountGateSchema().safeParse({ gate: "signed-out" }).success,
    ).toBe(false);
  });
});

describe("GET /v1/account/onboarding", () => {
  it("is required until the runner has finished it", async () => {
    const { userId, bearer } = await signedIn();
    const path = "/v1/account/onboarding";
    expect(await bodyOf(path, bearer)).toStrictEqual({
      required: true,
    });
    await withProfile(userId, { onboardingComplete: true });
    expect(await bodyOf(path, bearer)).toStrictEqual({
      required: false,
    });
  });
});

it.each([
  "/v1/account",
  "/v1/account/gate",
  "/v1/account/onboarding",
  "/v1/account/preferences",
])("%s refuses a caller with no session", async (path) => {
  expect(await answered(path)).toMatchObject({
    status: 401,
    body: { code: "AUTH_REQUIRED" },
  });
});

describe("GET /v1/meta", () => {
  it("says the oldest app the API serves, which today is any", async () => {
    expect(MINIMUM_APP_VERSION).toBe("0.0.0");
    expect(await bodyOf("/v1/meta")).toStrictEqual({
      apiVersion: 1,
      minimumAppVersion: "0.0.0",
    });
  });

  it("writes a version as three numbers, and may leave it out", () => {
    expect(isVersionRead()).toBe(true);
    expect(isVersionRead("1.20.3")).toBe(true);
    for (const wrong of [
      "1.2",
      "v1.2.3",
      "1.2.3-beta",
      `${"1".repeat(17)}.2.3`,
    ]) {
      expect(isVersionRead(wrong), wrong).toBe(false);
    }
  });
});
