import { describe, expect, it } from "vitest";

import {
  API_SESSION,
  capOf,
  cappedRenewal,
  madeOfRenewed,
  WEB_SESSION,
} from "../../src/modules/auth/session-life";

/**
 * Each instance's session life, and the renewal held to a cap (design
 * 370 §A3). That the hook is wired, and a real session at 364 days renews
 * only to its cap, is `./api-sessions.test.ts`'.
 */
const DAY_S = 24 * 60 * 60;
const MADE = new Date("2026-01-01T00:00:00Z");

describe("the two lives", () => {
  it("are a week for the web, renewed daily, with no cap", () => {
    expect(WEB_SESSION).toStrictEqual({
      expiresIn: 7 * DAY_S,
      updateAge: DAY_S,
    });
  });

  it("are thirty days for the app, renewed daily, never past a year", () => {
    expect(API_SESSION).toStrictEqual({
      expiresIn: 30 * DAY_S,
      updateAge: DAY_S,
      cap: 365 * DAY_S,
    });
  });
});

describe("capOf", () => {
  it("is the making plus the cap, in seconds", () => {
    expect(capOf(MADE, 10).toISOString()).toBe("2026-01-01T00:00:10.000Z");
  });
});

describe("madeOfRenewed", () => {
  it("is when the session the renewing endpoint read was made", () => {
    expect(
      madeOfRenewed({ context: { session: { session: { createdAt: MADE } } } }),
    ).toBe(MADE);
  });

  it("is nothing for a write outside an endpoint, or from one that read no session", () => {
    expect(madeOfRenewed(undefined)).toBeUndefined();
    expect(madeOfRenewed({ context: {} })).toBeUndefined();
  });
});

describe("cappedRenewal", () => {
  const cap = 365 * DAY_S;
  // Built when a test runs, not while the file is collected (#1844).
  const last = () => capOf(MADE, cap);

  it("holds an expiry past the cap to the cap", () => {
    const past = new Date(last().getTime() + 1000);
    expect(cappedRenewal(cap, { expiresAt: past }, MADE)).toStrictEqual({
      data: { expiresAt: last() },
    });
  });

  it("leaves an expiry at or inside the cap as it is", () => {
    expect(cappedRenewal(cap, { expiresAt: last() }, MADE)).toBeUndefined();
    const inside = new Date(last().getTime() - 1000);
    expect(cappedRenewal(cap, { expiresAt: inside }, MADE)).toBeUndefined();
  });

  it("holds an expiry it cannot compare to the cap", () => {
    expect(
      cappedRenewal(cap, { expiresAt: new Date(NaN) }, MADE),
    ).toStrictEqual({ data: { expiresAt: last() } });
  });

  it("changes nothing with no cap, no session read, or no expiry written", () => {
    const past = new Date(last().getTime() + 1000);
    expect(cappedRenewal(undefined, { expiresAt: past }, MADE)).toBeUndefined();
    expect(cappedRenewal(cap, { expiresAt: past }, undefined)).toBeUndefined();
    expect(cappedRenewal(cap, {}, MADE)).toBeUndefined();
    expect(
      cappedRenewal(cap, { expiresAt: past.getTime() }, MADE),
    ).toBeUndefined();
  });
});
