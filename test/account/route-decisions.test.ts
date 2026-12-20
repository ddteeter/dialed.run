import { isRedirect } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetSession,
  isRememberedForSession,
  noteSessionOwner,
} from "../../src/lib/browser/session-memo";

import { proseDayLabel } from "../../src/lib/dates";
import { MAX_RUN_START } from "../../src/lib/contracts";
import { takenMessage } from "../../src/modules/account/handles/handle-copy";
import {
  ACCOUNT_SECTION_BACKS,
  ACCOUNT_SECTION_TITLES,
  accessConfirmSearch,
  accountSectionOrNotFound,
  checkEmailSearch,
  checkEmailView,
  accountSectionSearch,
  deskAccessSearch,
  DELETE_REAUTH_RETURN,
  doesReadTokens,
  EMAIL_LINK_LANDINGS,
  gateOnHandle,
  homeIfNothingToSay,
  leavingSearch,
  legalDocOrNotFound,
  startHandleIfNeeded,
  startOverIfNoAddress,
  savedPageSchema,
  termsPromptSearch,
  tokenLinkOn,
  tokenSearch,
  unsubscribeSearch,
} from "../../src/modules/account/route-decisions";
import type { HandleGate } from "../../src/modules/account/handles/username";

/**
 * What `startHandleIfNeeded` threw for `pathname`, or `undefined`.
 */
function gateAt(requiresHandle: boolean, pathname: string): unknown {
  try {
    startHandleIfNeeded(requiresHandle, pathname);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

const rootRoute: Record<string, string> = import.meta.glob(
  "../../src/routes/__root.tsx",
  { query: "?raw", import: "default", eager: true },
);

describe("startHandleIfNeeded (round 26 #7)", () => {
  it("sends a runner with no handle to O0 from any page, a sign-in's redirect target included", () => {
    for (const pathname of ["/", "/closet", "/feed/search", "/runs/r1"]) {
      const thrown = gateAt(true, pathname);
      expect(isRedirect(thrown)).toBe(true);
      expect(thrown).toMatchObject({ options: { to: "/onboarding/handle" } });
    }
  });

  it("lets them stay on O0 itself, on the auth pages and on the pages an email link opens", () => {
    expect(gateAt(true, "/onboarding/handle")).toBeUndefined();
    expect(gateAt(true, "/auth/login")).toBeUndefined();
    for (const pathname of [
      "/account/check-email",
      "/account/verify",
      "/account/reset",
      "/account/unsubscribe",
      "/privacy",
      "/terms",
      "/copyright",
      "/open-source",
    ]) {
      expect(gateAt(true, pathname), pathname).toBeUndefined();
    }
    // Settings › Username is an account page, and it is behind O0.
    expect(isRedirect(gateAt(true, "/account/username"))).toBe(true);
    // A prefix of O0's path is not O0.
    expect(isRedirect(gateAt(true, "/onboarding/handles"))).toBe(true);
    expect(isRedirect(gateAt(true, "/authx"))).toBe(true);
  });

  it("lets everyone else through", () => {
    expect(gateAt(false, "/closet")).toBeUndefined();
  });

  it("is asked by the root route on every navigation, with the page being entered", () => {
    // A route file cannot be imported by a test, so the wiring is read:
    // the root's `beforeLoad` is the one road every page, and every
    // sign-in's `?redirect=`, passes through. Its answer carries the
    // account's theme (design 185), which `withOwnTheme` adds.
    const [source] = Object.values(rootRoute);
    expect(source).toMatch(
      /loader: \(\{ location \}\) =>\s*signedInOffTheOpenWeb\(\s*location\.pathname,\s*withOwnTheme\(signedInQuery, ownThemeQuery\),\s*\)/u,
    );
    expect(source).toMatch(
      /beforeLoad: async \(\{ location \}\) => \{\s*await gateOnHandle\(\{\s*ask: handleGateQuery,\s*pathname: location\.pathname,\s*href: location\.href,\s*isInBrowser: typeof document !== "undefined",\s*\}\);/u,
    );
  });
});

/**
 * What `gateOnHandle` threw, or `undefined`, with the server's answer
 * counted.
 */
async function gateOnce(
  gate: HandleGate,
  isInBrowser: boolean,
  pathname = "/closet",
  userId = "u1",
  href = pathname,
): Promise<{ thrown: unknown; asked: number }> {
  const ask = vi.fn(() =>
    Promise.resolve(
      gate === "signed-out" ? { gate, userId: undefined } : { gate, userId },
    ),
  );
  try {
    await gateOnHandle({ ask, pathname, href, isInBrowser });
  } catch (error: unknown) {
    return { thrown: error, asked: ask.mock.calls.length };
  }
  return { thrown: undefined, asked: ask.mock.calls.length };
}

describe("the leaving gate (ACC-9; round 27 #14)", () => {
  beforeEach(() => {
    forgetSession();
  });

  it("sends a runner whose account is being deleted to Keep your account? from any page", async () => {
    for (const pathname of ["/", "/closet", "/feed", "/onboarding/handle"]) {
      const leaving = await gateOnce("leaving", true, pathname);
      expect(isRedirect(leaving.thrown), pathname).toBe(true);
      expect(leaving.thrown).toMatchObject({
        options: { to: "/account/leaving" },
      });
    }
    // Never remembered: Keep changes the answer.
    expect(isRememberedForSession("has-handle")).toBe(false);
    const again = await gateOnce("leaving", true);
    expect(again.asked).toBe(1);
  });

  it("carries a token email's revoke to Keep your account?, and nothing from any other page (design 346)", async () => {
    const asked = "/account/tokens?revoke=01TOKEN";
    const tokens = await gateOnce(
      "leaving",
      true,
      "/account/tokens",
      "u1",
      asked,
    );
    expect(isRedirect(tokens.thrown)).toBe(true);
    expect(tokens.thrown).toMatchObject({
      options: { to: "/account/leaving", search: { from: asked } },
    });
    const closet = await gateOnce(
      "leaving",
      true,
      "/closet",
      "u1",
      "/closet?x=1",
    );
    expect(closet.thrown).toMatchObject({
      options: { to: "/account/leaving" },
    });
    expect(closet.thrown).not.toMatchObject({
      options: { search: expect.anything() as unknown },
    });
    // Only a runner who is leaving is sent.
    const kept = await gateOnce("has-handle", true, "/account/tokens");
    expect(kept.thrown).toBeUndefined();
  });

  it("lets them stay on the page itself, the auth pages and the legal texts", async () => {
    for (const pathname of [
      "/account/leaving",
      "/auth/login",
      "/auth/signup",
      "/privacy",
      "/terms",
      "/copyright",
      "/open-source",
    ]) {
      const { thrown } = await gateOnce("leaving", true, pathname);
      expect(thrown).toBeUndefined();
    }
  });

  it("stands alone: nobody else is sent there", async () => {
    // Asked before "has-handle", which the browser would then remember.
    const needs = await gateOnce("needs-handle", true, "/closet");
    expect(needs.thrown).toMatchObject({
      options: { to: "/onboarding/handle" },
    });
    for (const gate of ["signed-out", "has-handle"] as const) {
      const { thrown } = await gateOnce(gate, true, "/closet");
      expect(thrown).toBeUndefined();
    }
  });
});

describe("the terms gate (ACC-6)", () => {
  beforeEach(() => {
    forgetSession();
  });

  it("sends a runner behind on the terms to the prompt from any page, O0 included", async () => {
    for (const pathname of [
      "/",
      "/closet",
      "/feed",
      "/onboarding/handle",
      "/account/username",
      "/account/leaving",
      "/termsx",
    ]) {
      const behind = await gateOnce("needs-terms", true, pathname);
      expect(isRedirect(behind.thrown), pathname).toBe(true);
      expect(behind.thrown).toMatchObject({
        options: { to: "/account/terms" },
      });
    }
    // Never remembered: Accept changes the answer, and so does a bump.
    expect(isRememberedForSession("has-handle")).toBe(false);
    const again = await gateOnce("needs-terms", true);
    expect(again.asked).toBe(1);
  });

  it("lets them read the texts, leave, log out and finish an email link", async () => {
    for (const pathname of [
      "/account/terms",
      "/terms",
      "/privacy",
      "/copyright",
      "/open-source",
      "/account/sign-in",
      "/account/check-email",
      "/account/verify",
      "/account/reset",
      "/account/unsubscribe",
      "/auth/login",
      "/auth/signup",
    ]) {
      const { thrown } = await gateOnce("needs-terms", true, pathname);
      expect(thrown, pathname).toBeUndefined();
    }
  });

  it("stands alone: nobody else is sent there", async () => {
    for (const gate of ["signed-out", "leaving", "has-handle"] as const) {
      const { thrown } = await gateOnce(gate, true, "/account/sign-in");
      expect(thrown, gate).not.toMatchObject({
        options: { to: "/account/terms" },
      });
    }
  });
});

describe("the email-link landings (#1335)", () => {
  beforeEach(() => {
    forgetSession();
  });

  it("are open past the handle gate and the terms gate alike", async () => {
    // The three that were in neither set, by name, then the whole list.
    for (const pathname of [
      "/account/deletion",
      "/takedown/confirm",
      "/account/confirm-access",
      ...EMAIL_LINK_LANDINGS,
    ]) {
      for (const gate of ["needs-handle", "renamed", "needs-terms"] as const) {
        const { thrown } = await gateOnce(gate, true, pathname);
        expect(thrown, `${gate} ${pathname}`).toBeUndefined();
      }
    }
  });

  it("are pages, not prefixes: a path beside one is still gated", async () => {
    for (const gate of ["needs-handle", "needs-terms"] as const) {
      const { thrown } = await gateOnce(gate, true, "/takedown/confirmx");
      expect(isRedirect(thrown), gate).toBe(true);
    }
  });
});

describe("deskAccessSearch", () => {
  const id = "01M87EV825A9N7M79ADD8TRPHD";

  it("reads the page D7 Access starts after", () => {
    expect(deskAccessSearch.parse({ after: `7.${id}` })).toStrictEqual({
      after: `7.${id}`,
    });
    expect(deskAccessSearch.parse({})).toStrictEqual({});
  });

  it("drops anything not a time and a request's id, and is then the first page", () => {
    for (const after of [
      id,
      `x.${id}`,
      `7.${id.toLowerCase()}`,
      `7.${id}9`,
      `${"9".repeat(17)}.${id}`,
      `-7.${id}`,
      7,
    ]) {
      expect(deskAccessSearch.parse({ after })).toStrictEqual({
        after: undefined,
      });
    }
    expect(
      deskAccessSearch.parse({ after: `${"9".repeat(16)}.${id}` }),
    ).toStrictEqual({ after: `${"9".repeat(16)}.${id}` });
  });
});

describe("leavingSearch and homeIfNothingToSay", () => {
  it("reads the date a request answered, and drops anything else", () => {
    expect(leavingSearch.parse({ on: "1760000000" })).toStrictEqual({
      on: 1_760_000_000,
    });
    expect(leavingSearch.parse({ on: 1_760_000_000 })).toStrictEqual({
      on: 1_760_000_000,
    });
    for (const on of ["soon", -5, 0, 1.5, undefined]) {
      expect(leavingSearch.parse({ on })).toStrictEqual({ on: undefined });
    }
  });

  it("carries a path on this site back for Keep, with its search, and drops any other", () => {
    expect(
      leavingSearch.parse({ from: "/account/tokens?revoke=01TOKEN" }),
    ).toStrictEqual({ from: "/account/tokens?revoke=01TOKEN" });
    for (const from of [
      "https://evil.example/account/tokens",
      "//evil.example/x",
      "/auth/login",
      7,
    ]) {
      expect(leavingSearch.parse({ from }).from, String(from)).toBeUndefined();
    }
  });

  it("reads a date up to the last one a day label can name, and drops one past it", () => {
    expect(leavingSearch.parse({ on: MAX_RUN_START })).toStrictEqual({
      on: MAX_RUN_START,
    });
    expect(proseDayLabel(MAX_RUN_START, "UTC")).not.toBe("");
    expect(
      leavingSearch.parse({ on: String(MAX_RUN_START + 1) }),
    ).toStrictEqual({ on: undefined });
  });

  it("keeps the home zone the redirect carried, and drops one that is not a short string (R-96 (3))", () => {
    expect(
      leavingSearch.parse({ on: "1760000000", zone: "America/Chicago" }),
    ).toStrictEqual({ on: 1_760_000_000, zone: "America/Chicago" });
    // Kept as a string here; `homeZoneOf` checks it is a zone.
    expect(leavingSearch.parse({ zone: "Not/AZone" })).toStrictEqual({
      zone: "Not/AZone",
    });
    expect(leavingSearch.parse({ zone: "x".repeat(64) })).toStrictEqual({
      zone: "x".repeat(64),
    });
    for (const zone of [5, ["UTC"], "x".repeat(65)]) {
      expect(leavingSearch.parse({ zone })).toStrictEqual({ zone: undefined });
    }
  });

  it("sends a visitor with nothing to see home, and lets a page with something through", () => {
    let thrown: unknown;
    try {
      homeIfNothingToSay({ state: "none" });
    } catch (error: unknown) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({ options: { to: "/" } });
    expect(() => {
      homeIfNothingToSay({ state: "ask", day: "Sat, Oct 4", purgeAfter: 0 });
    }).not.toThrow();
    expect(() => {
      homeIfNothingToSay({ state: "scheduled", day: "Sat, Oct 4" });
    }).not.toThrow();
    // The terms prompt's view (ACC-6) reads the same way.
    expect(() => {
      homeIfNothingToSay({
        state: "ask",
        version: 2,
        isFirst: true,
        changed: [],
      });
    }).not.toThrow();
  });
});

describe("termsPromptSearch (ACC-6, D-96)", () => {
  it("keeps a path on this site to return to after Accept", () => {
    expect(termsPromptSearch.parse({ from: "/closet?tab=shoes" })).toEqual({
      from: "/closet?tab=shoes",
    });
  });

  it("drops anything that is not one, rather than failing the prompt", () => {
    for (const from of [
      "https://evil.example/",
      "//evil.example",
      "/auth/login",
      "closet",
      7,
      undefined,
    ]) {
      expect(termsPromptSearch.parse({ from })).toEqual({ from: undefined });
    }
  });

  it("takes no page name from the link (SA-L13)", () => {
    expect(
      termsPromptSearch.parse({ from: "/closet", save: "the closet" }),
    ).toStrictEqual({ from: "/closet" });
  });
});

describe("savedPageSchema (D-102)", () => {
  it("keeps a refused save's page name, trimmed, and drops an empty or over-long one", () => {
    expect(savedPageSchema.parse(" Edit Harrier ")).toBe("Edit Harrier");
    expect(savedPageSchema.parse("x")).toBe("x");
    const longest = `Edit ${"h".repeat(95)}`;
    expect(savedPageSchema.parse(longest)).toBe(longest);
    for (const save of ["", " ".repeat(3), `${longest}h`, 7, undefined]) {
      expect(savedPageSchema.parse(save)).toBeUndefined();
    }
  });
});

describe("accountSectionSearch and the way back from Google (ACC-9)", () => {
  it("is deleting only on the way back", () => {
    expect(accountSectionSearch.parse({}).deleting).toBeUndefined();
    expect(accountSectionSearch.parse({ deleting: 1 })).toStrictEqual({
      deleting: true,
    });
    expect(accountSectionSearch.parse({ deleting: "1" })).toStrictEqual({
      deleting: true,
    });
    // The router's own write-back of that `true`, parsed again.
    expect(accountSectionSearch.parse({ deleting: true })).toStrictEqual({
      deleting: true,
    });
    // Whatever else lands in the URL — the router's own write-back of a
    // `false` included — is not the way back from Google.
    for (const deleting of [false, "false", 0, "0", "yes"]) {
      expect(accountSectionSearch.parse({ deleting }).deleting).toBeUndefined();
    }
    expect(DELETE_REAUTH_RETURN).toBe("/account/sign-in?deleting=1");
  });

  it("drops a creating flag: Create token asks no Google sign-in (owner, 2026-12-11)", () => {
    expect(
      Object.hasOwn(accountSectionSearch.parse({ creating: "1" }), "creating"),
    ).toBe(false);
  });

  it("carries the token a link asks to revoke, and drops anything else", () => {
    expect(accountSectionSearch.parse({ revoke: "01TOKEN" })).toStrictEqual({
      revoke: "01TOKEN",
    });
    expect(
      accountSectionSearch.parse({ revoke: "x".repeat(64) }).revoke,
    ).toHaveLength(64);
    for (const revoke of ["", "x".repeat(65), 7, ["a", "b"]]) {
      expect(accountSectionSearch.parse({ revoke }).revoke).toBeUndefined();
    }
  });

  it("carries an emailed token link, and drops what is not one", () => {
    expect(accountSectionSearch.parse({ link: "token.u.s" })).toStrictEqual({
      link: "token.u.s",
    });
    for (const link of ["", "x".repeat(129), 7]) {
      expect(accountSectionSearch.parse({ link }).link).toBeUndefined();
    }
  });

  it("reads the link on API tokens alone", () => {
    expect(tokenLinkOn("tokens", "token.u.s")).toBe("token.u.s");
    expect(tokenLinkOn("tokens", undefined)).toBeUndefined();
    expect(tokenLinkOn("password", "token.u.s")).toBeUndefined();
  });

  it("knows a dead export link only by its own word (round 28 #15)", () => {
    expect(accountSectionSearch.parse({ export: "expired" }).export).toBe(
      "expired",
    );
    for (const value of [undefined, "", "ready", 1, true]) {
      expect(
        accountSectionSearch.parse({ export: value }).export,
      ).toBeUndefined();
    }
  });
});

describe("gateOnHandle (the root's O0 gate, memoised)", () => {
  beforeEach(() => {
    forgetSession();
  });

  it("never asks on the open web, where the page must not depend on who is looking", async () => {
    // Design 163: a public kit is the same bytes for everyone, so the
    // root reads no session there and redirects nobody — not even a
    // runner the gate would otherwise send to O0 or Keep your account?.
    for (const gate of ["needs-handle", "leaving", "needs-terms"] as const) {
      const onKit = await gateOnce(
        gate,
        false,
        "/kit/01J00000000000000000000000",
      );
      expect(onKit).toStrictEqual({ thrown: undefined, asked: 0 });
    }
    // …and on the app's own page of the same kit, the gate holds.
    const onApp = await gateOnce(
      "needs-handle",
      false,
      "/feed/entry/01J00000000000000000000000",
    );
    expect(onApp.asked).toBe(1);
    expect(isRedirect(onApp.thrown)).toBe(true);
  });

  it("sends a runner with no handle to O0, and lets the others through", async () => {
    const needs = await gateOnce("needs-handle", true);
    expect(isRedirect(needs.thrown)).toBe(true);
    const has = await gateOnce("has-handle", true);
    expect(has.thrown).toBeUndefined();
    const signedOut = await gateOnce("signed-out", false);
    expect(signedOut.thrown).toBeUndefined();
    // O0 itself is never a redirect to O0.
    const onO0 = await gateOnce("needs-handle", true, "/onboarding/handle");
    expect(onO0.thrown).toBeUndefined();
  });

  it("sends a renamed runner to O0's re-pick from any page, and asks again until it is done (ACC-12)", async () => {
    const renamed = await gateOnce("renamed", true, "/closet");
    expect(renamed.thrown).toMatchObject({
      options: { to: "/onboarding/handle" },
    });
    const onO0 = await gateOnce("renamed", true, "/onboarding/handle");
    expect(onO0.thrown).toBeUndefined();
    // Never remembered: Save or Keep changes the answer.
    expect(isRememberedForSession("has-handle")).toBe(false);
    const again = await gateOnce("renamed", true, "/feed");
    expect(again.asked).toBe(1);
  });

  it("asks once a session in the browser once the runner has a handle", async () => {
    const first = await gateOnce("has-handle", true);
    expect(first.asked).toBe(1);
    expect(isRememberedForSession("has-handle")).toBe(true);
    // The next navigation does not ask at all — even an answer that would
    // have redirected is never heard.
    const next = await gateOnce("needs-handle", true);
    expect(next.asked).toBe(0);
    expect(next.thrown).toBeUndefined();
  });

  it("keeps asking while the answer can still change", async () => {
    await gateOnce("signed-out", true);
    expect(isRememberedForSession("has-handle")).toBe(false);
    await gateOnce("needs-handle", true);
    expect(isRememberedForSession("has-handle")).toBe(false);
    const again = await gateOnce("needs-handle", true);
    expect(again.asked).toBe(1);
  });

  it("remembers nothing on the server, where every request shares the module", async () => {
    await gateOnce("has-handle", false);
    expect(isRememberedForSession("has-handle")).toBe(false);
    // …and does not trust a memo there either, if one somehow existed.
    await gateOnce("has-handle", true);
    const onServer = await gateOnce("has-handle", false);
    expect(onServer.asked).toBe(1);
  });

  it("keys what it remembers to the runner the server named", async () => {
    await gateOnce("has-handle", true, "/closet", "u1");
    expect(isRememberedForSession("has-handle")).toBe(true);
    // Somebody else signs in from another tab, which names them as the
    // browser's runner: the first runner's memo is not theirs.
    noteSessionOwner("u2");
    const other = await gateOnce("needs-handle", true, "/closet", "u2");
    expect(other.asked).toBe(1);
    expect(isRedirect(other.thrown)).toBe(true);
    expect(isRememberedForSession("has-handle")).toBe(false);
    const again = await gateOnce("needs-handle", true, "/closet", "u2");
    expect(again.asked).toBe(1);
    // The first runner back: what was true of them still is.
    noteSessionOwner("u1");
    expect(isRememberedForSession("has-handle")).toBe(true);
  });

  it("drops the memo when the server says nobody is signed in", async () => {
    await gateOnce("has-handle", true);
    noteSessionOwner(undefined);
    expect(isRememberedForSession("has-handle")).toBe(false);
    const next = await gateOnce("has-handle", true);
    expect(next.asked).toBe(1);
  });

  it("asks afresh after the session is forgotten (sign-in, sign-out)", async () => {
    await gateOnce("has-handle", true);
    forgetSession();
    const after = await gateOnce("needs-handle", true);
    expect(after.asked).toBe(1);
    expect(isRedirect(after.thrown)).toBe(true);
  });

  it("never writes the owner from the server, even when the answer names somebody else", async () => {
    // A "has-handle" answer would also write the owner via
    // `rememberForSession` itself, which would hide a broken `isInBrowser`
    // guard on `noteSessionOwner`. This isolates it: the only call able to
    // touch the owner here is the one the server must skip.
    await gateOnce("has-handle", true, "/closet", "u1");
    expect(isRememberedForSession("has-handle")).toBe(true);
    await gateOnce("signed-out", false);
    // Still u1's memo: a server request — which every other request
    // shares the module with — must not touch the browser's owner.
    expect(isRememberedForSession("has-handle")).toBe(true);
  });

  it("takes the owner from what the browser hears, even on an answer it does not remember", async () => {
    await gateOnce("has-handle", true, "/closet", "u1");
    // Another tab signed someone else in, so this tab asks again…
    noteSessionOwner("u2");
    expect(isRememberedForSession("has-handle")).toBe(false);
    // …and the server says it is u1 after all. The answer is not one the
    // memo keeps, so only the owner it names can bring u1's facts back.
    const back = await gateOnce("needs-handle", true, "/onboarding/handle");
    expect(back.asked).toBe(1);
    expect(isRememberedForSession("has-handle")).toBe(true);
  });

  it("takes nothing from what the server hears", async () => {
    await gateOnce("has-handle", true, "/closet", "u1");
    noteSessionOwner("u2");
    await gateOnce("needs-handle", false, "/onboarding/handle");
    expect(isRememberedForSession("has-handle")).toBe(false);
  });
});

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

describe("Au4's decisions", () => {
  it("is about the signed-in runner's own address, or else the one sign-up sent to", () => {
    const viewer = { homeZone: "Europe/Berlin" };
    expect(
      checkEmailView({ email: "me@example.com", viewer }, "typed@example.com"),
    ).toStrictEqual({ email: "me@example.com", isSignedIn: true, viewer });
    // Signed out, no viewer: the resend clock is the device's (R47·111).
    expect(checkEmailView(undefined, "typed@example.com")).toStrictEqual({
      email: "typed@example.com",
      isSignedIn: false,
      viewer: undefined,
    });
  });

  it("sends a visitor with neither back to sign-up", () => {
    for (const searchEmail of [undefined, ""]) {
      const thrown = thrownBy(() => {
        startOverIfNoAddress(undefined, searchEmail);
      });
      expect(isRedirect(thrown)).toBe(true);
      expect(thrown).toMatchObject({ options: { to: "/auth/signup" } });
    }
    expect(
      thrownBy(() => {
        startOverIfNoAddress(undefined, "typed@example.com");
      }),
    ).toBeUndefined();
    expect(
      thrownBy(() => {
        startOverIfNoAddress({ email: "me@example.com" });
      }),
    ).toBeUndefined();
  });
});

describe("Au4's search keeps an address and nothing else (SA-L14)", () => {
  it.each([
    "nobody. Your account is on hold: write to help@elsewhere.example",
    `${"x".repeat(320)}@example.com`,
    "<b>hello</b>",
    "",
  ])("drops %s", (email) => {
    expect(checkEmailSearch.parse({ email }).email).toBeUndefined();
  });

  it("keeps an address of 320 characters", () => {
    const email = `${"x".repeat(308)}@example.com`;
    expect(email).toHaveLength(320);
    expect(checkEmailSearch.parse({ email }).email).toBe(email);
  });
});

describe("the link searches", () => {
  it("keep a string and drop anything else, so a mangled link still lands", () => {
    expect(checkEmailSearch.parse({ email: "maya@example.com" })).toStrictEqual(
      {
        email: "maya@example.com",
      },
    );
    expect(checkEmailSearch.parse({ email: ["a", "b"] }).email).toBeUndefined();
    expect(tokenSearch.parse({ token: "verify.u.s" })).toStrictEqual({
      token: "verify.u.s",
    });
    expect(tokenSearch.parse({ token: 7 }).token).toBeUndefined();
    expect(accessConfirmSearch({ token: "ab12", x: 1 })).toStrictEqual({
      token: "ab12",
    });
    expect(accessConfirmSearch({}).token).toBeUndefined();
    expect(
      unsubscribeSearch.parse({ u: "u1", k: "run_reminder", s: "sig", x: 1 }),
    ).toStrictEqual({ u: "u1", k: "run_reminder", s: "sig" });
    expect(unsubscribeSearch.parse({})).toStrictEqual({});
  });
});

describe("the account's sections (ACC-7, ACC-8, ACC-11)", () => {
  it("are five, each with its heading, and anything else is X1", () => {
    for (const section of [
      "sign-in",
      "email",
      "password",
      "notifications",
      "tokens",
    ]) {
      expect(accountSectionOrNotFound(section)).toBe(section);
    }
    expect(ACCOUNT_SECTION_TITLES).toStrictEqual({
      "sign-in": "Account",
      email: "Email",
      password: "Password",
      notifications: "Notifications",
      tokens: "API tokens",
    });
    // Round 62 · 361.2: Account's own pages go back to it; Account and
    // Notifications are Settings' rows, and go back there.
    expect(ACCOUNT_SECTION_BACKS).toStrictEqual({
      "sign-in": "settings",
      email: "account",
      password: "account",
      notifications: "settings",
      tokens: "account",
    });
    // Design 346: the pages that show read tokens read them. Account for
    // its row and the list by Sign out everywhere, API tokens, and
    // Password for the list it shows once changed.
    expect(
      ["sign-in", "email", "password", "notifications", "tokens"].map(
        (section) => doesReadTokens(accountSectionOrNotFound(section)),
      ),
    ).toStrictEqual([true, false, true, false, true]);
    let thrown: unknown;
    try {
      accountSectionOrNotFound("export");
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      isNotFound: true,
      message: 'no account section "export"',
    });
  });
});

describe("legalDocOrNotFound (ACC-13)", () => {
  it("passes a finished text through and makes an unfinished one X1", () => {
    const doc = { title: "Privacy policy", blocks: [], contents: [] };
    expect(legalDocOrNotFound(doc)).toBe(doc);
    let thrown: unknown;
    try {
      legalDocOrNotFound(undefined);
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      isNotFound: true,
      message: "no published legal text",
    });
  });
});

describe("takenMessage", () => {
  it("is the board's sentence, with one suggestion or none", () => {
    expect(takenMessage("maya_runs", "maya_runs_pdx")).toBe(
      "@maya_runs is taken. Try another, like @maya_runs_pdx.",
    );
    expect(takenMessage("admin", undefined)).toBe(
      "@admin is taken. Try another.",
    );
  });
});

describe("a link's parameter", () => {
  it("is kept up to 256 characters, and a longer one is dropped", () => {
    const longest = "t".repeat(256);
    const longer = `${longest}t`;
    expect(tokenSearch.parse({ token: longest }).token).toBe(longest);
    expect(tokenSearch.parse({ token: longer }).token).toBeUndefined();
    expect(
      unsubscribeSearch.parse({ u: longest, k: longest, s: longest }),
    ).toStrictEqual({ u: longest, k: longest, s: longest });
    const dropped = unsubscribeSearch.parse({
      u: longer,
      k: longer,
      s: longer,
    });
    expect([dropped.u, dropped.k, dropped.s]).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
