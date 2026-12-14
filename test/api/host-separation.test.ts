import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { session } from "../../src/db/schema-auth";
import { env, primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { apiDeps, dispatchOf, serveApi } from "../../src/modules/api";
import { auth } from "../../src/modules/auth/instance";
import {
  account,
  cookieFor,
  PASSWORD,
  rowOf,
  signedIn,
} from "../auth/app-sessions";

/**
 * The two hosts keep their credentials apart (design 370 §A3), through
 * the Worker's own dispatch: the app's side reads no bearer and hands
 * none out; the API's side reads no cookie and sets none, renewing or
 * signing in; and neither credential's value passes for the other.
 */
const db = primaryCoreDb();

/**
The app's origin: the test cannot name the app's host without it.
*/
function appOrigin(): string {
  const origin = env.BETTER_AUTH_URL;
  if (origin === undefined) throw new Error("BETTER_AUTH_URL is not set");
  return origin;
}

const APP_ORIGIN = appOrigin();

/**
`request` as the Worker hands it on, to the side its host names.
*/
function dispatched(request: Request, side: "api" | "app"): Request {
  const sent = dispatchOf(request, APP_ORIGIN);
  if (sent.side !== side) throw new Error(`dispatched to ${sent.side}`);
  return sent.request;
}

/**
The app's own session read, over `headers`, on the app's host.
*/
async function appSession(headers: Record<string, string>): Promise<unknown> {
  const request = new Request(`${APP_ORIGIN}/api/auth/get-session`, {
    headers,
  });
  const answered = await auth.handler(dispatched(request, "app"));
  return answered.json();
}

/**
`GET /v1/session` on the API's host, over `headers`.
*/
function apiSession(headers: Record<string, string>): Promise<Response> {
  const request = new Request(`${API_ORIGIN}/v1/session`, { headers });
  return serveApi(dispatched(request, "api"), apiDeps());
}

/**
The session cookie's name and value, as the web's sign-in set it.
*/
async function webSessionCookie(): Promise<{ name: string; value: string }> {
  const { email } = await account();
  const cookie = await cookieFor(email);
  const [name = "", value = ""] = cookie.split("=", 2);
  return { name, value };
}

describe("the app's host", () => {
  it("reads no bearer, even a live one", async () => {
    const runner = await signedIn();
    await expect(
      appSession({ authorization: `Bearer ${runner.bearer}` }),
    ).resolves.toBeNull();
    // Nor would the web's instance, were the header to reach it.
    const unstripped = await auth.handler(
      new Request(`${APP_ORIGIN}/api/auth/get-session`, {
        headers: { authorization: `Bearer ${runner.bearer}` },
      }),
    );
    await expect(unstripped.json()).resolves.toBeNull();
  });

  it("takes a bearer's value for no cookie", async () => {
    const runner = await signedIn();
    const { name, value } = await webSessionCookie();
    expect(value).not.toBe("");
    await expect(
      appSession({ cookie: `${name}=${value}` }),
    ).resolves.not.toBeNull();
    await expect(
      appSession({ cookie: `${name}=${runner.bearer}` }),
    ).resolves.toBeNull();
  });
});

describe("the API's host", () => {
  it("reads no cookie: the web's own is a bare challenge", async () => {
    const { name, value } = await webSessionCookie();
    const answered = await apiSession({ cookie: `${name}=${value}` });
    expect(answered.status).toBe(401);
    expect(answered.headers.get("www-authenticate")).toBe("Bearer");
    await expect(answered.json()).resolves.toMatchObject({
      code: "AUTH_REQUIRED",
    });
  });

  it("takes a cookie's value for no bearer", async () => {
    const { value } = await webSessionCookie();
    const answered = await apiSession({ authorization: `Bearer ${value}` });
    expect(answered.status).toBe(401);
    expect(answered.headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token"',
    );
  });

  it("sets no cookie when it signs in", async () => {
    const { email } = await account();
    const request = new Request(`${API_ORIGIN}/v1/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    const answered = await serveApi(dispatched(request, "api"), apiDeps());
    expect(answered.status).toBe(200);
    expect(answered.headers.get("set-auth-token")).not.toBeNull();
    expect(answered.headers.get("set-cookie")).toBeNull();
  });

  it("sets no cookie when it renews a session", async () => {
    const runner = await signedIn();
    const row = await rowOf(runner.bearer);
    // Two days into thirty: past the day a renewal waits for.
    const twoDaysIn = Date.now() + 28 * 24 * 60 * 60 * 1000;
    await db
      .update(session)
      .set({ expiresAt: new Date(twoDaysIn) })
      .where(eq(session.id, row?.id ?? ""));
    const answered = await apiSession({
      authorization: `Bearer ${runner.bearer}`,
    });
    expect(answered.status).toBe(200);
    expect(answered.headers.get("set-cookie")).toBeNull();
    expect(answered.headers.get("set-auth-token")).toBeNull();
    // It did renew: the row's expiry moved on.
    const renewed = await rowOf(runner.bearer);
    expect(renewed?.expiresAt.getTime()).toBeGreaterThan(twoDaysIn);
  });
});
