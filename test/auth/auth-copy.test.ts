import { describe, expect, it } from "vitest";

import {
  ACCESS_CODES,
  ADDRESS_CLOSED_CODE,
  INVITE_COPY,
  TURNSTILE_REFUSED,
} from "../../src/lib/contracts/access";
import {
  AUTH_COPY,
  AUTH_KICKER,
  AccessRefused,
  AccountClosedRefusal,
  AuthRejected,
  GOOGLE_NOT_LINKED,
  GOOGLE_BUSY,
  googleRefusals,
  NOT_CREATED,
  NOT_LOGGED_IN,
  NOT_SENT,
  SIGNUP_DISABLED,
  authFailure,
  reauthBand,
  authStatus,
  isAccountClosed,
  turnstileRefused,
} from "../../src/modules/auth/auth-copy";

/**
The band's sentence alone, as the old tests read it.
*/
function authFailureMessage(
  failure: Parameters<typeof authFailure>[0],
  cause: unknown,
): string | undefined {
  return authFailure(failure, cause, AUTH_KICKER)?.message;
}

/**
 * The Auth board's failure sentences (round 22, Au3–Au6), and the two
 * words that open them.
 */
describe("authFailure", () => {
  it("opens every band of its own with the page's words (Round 71 · 421)", () => {
    expect(
      authFailure(
        { kind: "server", message: "x" },
        new AuthRejected(500),
        AUTH_KICKER,
      ),
    ).toStrictEqual({ kicker: AUTH_KICKER, message: AUTH_COPY.server });
    // Au2's: a fault there opens as every refusal band there does.
    expect(
      authFailure(
        { kind: "network", message: "x" },
        new TypeError("Failed to fetch"),
        NOT_CREATED,
      ),
    ).toStrictEqual({ kicker: NOT_CREATED, message: AUTH_COPY.network });
  });

  it("has no band for a closed account, whose notice sits above the form (item 23)", () => {
    const failure = { kind: "server", message: "x" } as const;
    expect(
      authFailure(failure, new AccountClosedRefusal(), AUTH_KICKER),
    ).toBeUndefined();
    expect(isAccountClosed(failure, new AccountClosedRefusal())).toBe(true);
    // Only while that submit's failure stands, and only for that refusal.
    expect(isAccountClosed(undefined, new AccountClosedRefusal())).toBe(false);
    expect(isAccountClosed(failure, new AuthRejected(403))).toBe(false);
  });

  it("lets a refusal of the way in say its own kicker and words", () => {
    expect(
      authFailure(
        { kind: "server", message: "x" },
        turnstileRefused(),
        NOT_CREATED,
      ),
    ).toMatchObject({ kicker: NOT_SENT, message: TURNSTILE_REFUSED });
    expect(NOT_SENT).toBe("Not sent");
  });

  it("builds a refusal that is an error with a kicker", () => {
    const refusal = new AccessRefused({ kicker: "Kicker", message: "Words." });
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal.name).toBe("AccessRefused");
    expect(refusal).toMatchObject({ kicker: "Kicker", message: "Words." });
    expect(refusal.retry).toBeUndefined();
    expect(
      new AccessRefused({ kicker: "Kicker", message: "Words.", retry: false }),
    ).toMatchObject({ retry: false });
  });

  it("has nothing to say when nothing failed", () => {
    expect(
      authFailureMessage(undefined, new AuthRejected(429)),
    ).toBeUndefined();
  });

  it("says the connection dropped, whatever else is known", () => {
    expect(
      authFailureMessage(
        { kind: "network", message: "Your connection dropped." },
        new AuthRejected(429),
      ),
    ).toBe(AUTH_COPY.network);
  });

  it("names a rate limit, and only a 429 is one", () => {
    const server = { kind: "server", message: "x" } as const;
    expect(authFailureMessage(server, new AuthRejected(429))).toBe(
      AUTH_COPY.rateLimited,
    );
    expect(authFailureMessage(server, new AuthRejected(500))).toBe(
      AUTH_COPY.server,
    );
    // A status on something that is not Better Auth's refusal is not one.
    expect(authFailureMessage(server, { status: 429 })).toBe(AUTH_COPY.server);
  });
});

describe("googleRefusals()", () => {
  it("offers no Try again for a missing code, and points nowhere", () => {
    expect(googleRefusals().get(ACCESS_CODES.missing)).toStrictEqual({
      kicker: NOT_CREATED,
      message: AUTH_COPY.googleNoCode,
      retry: false,
    });
  });

  // Round 55 · 177: no band names a page, because the page under it
  // already does ("No code? Request access", "New here? Create an account").
  it("offers no Try again for a refused code, and points nowhere", () => {
    expect(googleRefusals().get(ACCESS_CODES.invalid)).toStrictEqual({
      kicker: NOT_CREATED,
      message: INVITE_COPY.invalid,
      retry: false,
    });
  });

  it("sends an address whose account has a password to that password, or a reset", () => {
    expect(googleRefusals().get(GOOGLE_NOT_LINKED)).toStrictEqual({
      kicker: NOT_LOGGED_IN,
      message:
        "That address already has an account. Log in with your password, or reset it.",
      retry: false,
    });
    expect(GOOGLE_NOT_LINKED).toBe("account_not_linked");
  });

  it("says a closed address makes no account, with no Try again (SA-L09)", () => {
    expect(googleRefusals().get(ADDRESS_CLOSED_CODE)).toStrictEqual({
      kicker: NOT_CREATED,
      message: "This address can't be used to make an account.",
      retry: false,
    });
    expect(ADDRESS_CLOSED_CODE).toBe("ADDRESS_CLOSED");
  });

  it("says the hour's Google sign-ins are taken in the Google band, with no Try again", () => {
    expect(googleRefusals().get(GOOGLE_BUSY)).toStrictEqual({
      kicker: AUTH_KICKER,
      message:
        "Lots of people are logging in with Google right now. Try again in a few minutes, or use your email.",
      retry: false,
    });
    expect(GOOGLE_BUSY).toBe("google_busy");
  });

  it("offers no Try again for a Google address with no account, and points nowhere", () => {
    expect(googleRefusals().get(SIGNUP_DISABLED)).toStrictEqual({
      kicker: NOT_LOGGED_IN,
      message: AUTH_COPY.googleNoAccount,
      retry: false,
    });
  });
});

describe("reauthBand", () => {
  it("opens Delete account's sign-in again Not confirmed, with no email to use instead", () => {
    expect(
      reauthBand({ kicker: AUTH_KICKER, message: AUTH_COPY.google }),
    ).toStrictEqual({
      kicker: "Not confirmed",
      message: "Google didn't answer. Try again.",
    });
    expect(
      reauthBand({
        kicker: AUTH_KICKER,
        message: AUTH_COPY.googleBusy,
        retry: false,
      }),
    ).toStrictEqual({
      kicker: "Not confirmed",
      message:
        "Lots of people are using Google sign-in right now. Try again in a few minutes.",
      retry: false,
    });
  });

  it("keeps any other refusal's own words", () => {
    const notLinked = {
      kicker: NOT_LOGGED_IN,
      message: AUTH_COPY.googleNotLinked,
    };
    expect(reauthBand(notLinked)).toBe(notLinked);
  });
});

describe("authStatus", () => {
  it("opens with Auth's words where the contract says Nothing saved", () => {
    expect(
      authStatus({
        status: "Nothing saved. One field needs a fix.",
        band: undefined,
        google: undefined,
        kicker: AUTH_KICKER,
      }),
    ).toBe("Not logged in. One field needs a fix.");
  });

  it("opens with the page's kicker: Not created on Au2 (Round 71 · 421)", () => {
    expect(
      authStatus({
        status: "Nothing saved. One field needs a fix.",
        band: undefined,
        google: undefined,
        kicker: NOT_CREATED,
      }),
    ).toBe("Not created. One field needs a fix.");
  });

  it("leaves any other sentence as it is", () => {
    expect(
      authStatus({
        status: "Logged in.",
        band: undefined,
        google: undefined,
        kicker: AUTH_KICKER,
      }),
    ).toBe("Logged in.");
    // Only an opener is replaced, never the words mid-sentence.
    expect(
      authStatus({
        status: "Done. Nothing saved.",
        band: undefined,
        google: undefined,
        kicker: AUTH_KICKER,
      }),
    ).toBe("Done. Nothing saved.");
  });

  it("says the band's sentence when there is a band, before Google's", () => {
    expect(
      authStatus({
        status: "Nothing saved. We had a problem on our end. Nothing changed.",
        band: { kicker: AUTH_KICKER, message: AUTH_COPY.server },
        google: { kicker: AUTH_KICKER, message: AUTH_COPY.google },
        kicker: AUTH_KICKER,
      }),
    ).toBe(`${AUTH_KICKER}. ${AUTH_COPY.server}`);
  });

  it("says Google's when only Google failed", () => {
    expect(
      authStatus({
        status: "",
        band: undefined,
        google: { kicker: AUTH_KICKER, message: AUTH_COPY.google },
        kicker: AUTH_KICKER,
      }),
    ).toBe(
      "Not logged in. Google didn't answer. Try again, or use your email.",
    );
  });

  it("says a band's own kicker", () => {
    expect(
      authStatus({
        status: `Nothing saved. ${TURNSTILE_REFUSED}`,
        band: { kicker: NOT_SENT, message: TURNSTILE_REFUSED },
        google: undefined,
        kicker: AUTH_KICKER,
      }),
    ).toBe(`Not sent. ${TURNSTILE_REFUSED}`);
  });

  it("lets the band fall quiet once the form's sentence has cleared (R-179)", () => {
    // The runner typed after the failure: the hook emptied its sentence,
    // and the band, still drawn, must not go on saying it.
    expect(
      authStatus({
        status: "",
        band: { kicker: AUTH_KICKER, message: AUTH_COPY.server },
        google: undefined,
        kicker: AUTH_KICKER,
      }),
    ).toBe("");
    // Google's band is its own control's, and still speaks.
    expect(
      authStatus({
        status: "",
        band: { kicker: AUTH_KICKER, message: AUTH_COPY.server },
        google: { kicker: AUTH_KICKER, message: AUTH_COPY.google },
        kicker: AUTH_KICKER,
      }),
    ).toBe(`${AUTH_KICKER}. ${AUTH_COPY.google}`);
  });

  it("keeps the rejection's status on the error it throws", () => {
    const rejected = new AuthRejected(503);
    expect(rejected).toBeInstanceOf(Error);
    expect(rejected.name).toBe("AuthRejected");
    expect(rejected.message).toBe("auth rejected with status 503");
  });
});
