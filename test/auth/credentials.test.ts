import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetSession,
  isRememberedForSession,
  rememberForSession,
} from "../../src/lib/browser/session-memo";
import {
  INVITE_COPY,
  regionBlockedCopy,
  signInLimitedCode,
  TURNSTILE_REFUSED,
  signInLimitedMessage,
} from "../../src/lib/contracts/access";
import { LAST_SECOND } from "../../src/lib/sized";
import {
  AUTH_COPY,
  AUTH_KICKER,
  GOOGLE_BUSY,
  NOT_LOGGED_IN,
  AccessRefused,
  AccountClosedRefusal,
  AuthRejected,
} from "../../src/modules/auth/auth-copy";
import {
  AuthFieldError,
  googleConsentUrl,
  requestPasswordReset,
  resetPassword,
  ResetLinkExpired,
  signIn,
  signOut,
  signOutEverywhere,
  signUp,
} from "../../src/modules/auth/credentials";

/**
 * Better Auth's answers, translated into the two failures the Auth board
 * draws: a field (Au3) or the band (Au4). The network client is the one
 * thing replaced.
 */
const client = vi.hoisted(() => ({
  email: vi.fn(),
  social: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  revokeSessions: vi.fn(),
}));
vi.mock("../../src/modules/auth/auth-client", () => ({
  authClient: {
    signIn: { email: client.email, social: client.social },
    signUp: { email: client.signUp },
    signOut: client.signOut,
    requestPasswordReset: client.requestPasswordReset,
    resetPassword: client.resetPassword,
    revokeSessions: client.revokeSessions,
  },
}));

/**
What a promise rejected with, or nothing if it resolved.
*/
async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

beforeEach(() => {
  client.email.mockReset();
  client.social.mockReset();
  client.signUp.mockReset();
  client.signOut.mockReset();
  client.requestPasswordReset.mockReset();
  client.resetPassword.mockReset();
  client.revokeSessions.mockReset();
  forgetSession();
});

/**
Not a secret: a fixture handed to a mocked client.
*/
const person = {
  email: "dana.k@hey.com",
  password: ["a", "long", "passphrase"].join("-"),
};

/**
The server's answer to an address past its tries, until this second.
*/
const limited = (until: number) => ({
  data: undefined,
  error: { code: signInLimitedCode(), until, status: 429 },
});

describe("signIn", () => {
  it("resolves when Better Auth answers without an error", async () => {
    client.email.mockResolvedValue({ data: {}, error: undefined });
    await expect(signIn(person)).resolves.toBeUndefined();
    expect(client.email).toHaveBeenCalledWith(person);
  });

  it("forgets what the browser remembered about the last runner, once it has signed someone in", async () => {
    rememberForSession("u1", "has-handle");
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
    });
    await caught(signIn(person));
    // Nobody new is signed in, so nothing is forgotten.
    expect(isRememberedForSession("has-handle")).toBe(true);
    client.email.mockResolvedValue({ data: {}, error: undefined });
    await signIn(person);
    expect(isRememberedForSession("has-handle")).toBe(false);
  });

  it("lands a wrong password on Password, in the board's one sentence", async () => {
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 401 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AuthFieldError);
    expect(thrown).toMatchObject({
      name: "AuthFieldError",
      message: AUTH_COPY.wrongPassword,
      issues: [{ path: ["password"], message: AUTH_COPY.wrongPassword }],
    });
  });

  it("throws the ban gate's refusal as a closed account, neither a field nor the band (SAF-4)", async () => {
    rememberForSession("u1", "has-handle");
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "ACCOUNT_CLOSED", status: 403 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AccountClosedRefusal);
    expect(thrown).toMatchObject({
      name: "AccountClosedRefusal",
      message: "account closed",
    });
    // Nobody was signed in.
    expect(isRememberedForSession("has-handle")).toBe(true);
  });

  it("says when the address may try again once its tries are used up, with no retry", async () => {
    rememberForSession("u1", "has-handle");
    const until = 1_800_000_900;
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: signInLimitedCode(), until, status: 429 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AccessRefused);
    // R60·324: NOT LOGGED IN, the app's word.
    expect(thrown).toMatchObject({
      kicker: NOT_LOGGED_IN,
      message: signInLimitedMessage(until),
      retry: false,
    });
    expect(isRememberedForSession("has-handle")).toBe(true);
  });

  it("reads a time up to the last a Date holds, and a later one as no time", async () => {
    client.email.mockResolvedValue(limited(LAST_SECOND));
    expect(await caught(signIn(person))).toBeInstanceOf(AccessRefused);

    client.email.mockResolvedValue(limited(LAST_SECOND + 1));
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 429 });
  });

  it("reads a limit refusal with no time as Better Auth's own limit", async () => {
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: signInLimitedCode(), status: 429 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 429 });
  });

  it("reads Better Auth's own limit as its own, even with a time on it", async () => {
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "TOO_MANY_REQUESTS", until: 1_800_000_900, status: 429 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 429 });
  });

  it("keeps any other refusal's status for the band", async () => {
    client.email.mockResolvedValue({
      data: undefined,
      error: { code: "TOO_MANY_REQUESTS", status: 429 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 429, name: "AuthRejected" });
    expect(thrown).not.toHaveProperty("issues");
  });

  it("sends a refusal with no code to the band", async () => {
    client.email.mockResolvedValue({
      data: undefined,
      error: { status: 500 },
    });
    const thrown = await caught(signIn(person));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 500 });
  });
});

describe("signUp", () => {
  const account = person;
  const TOKEN = "turnstile-token";

  it("resolves when the account is made, sending Better Auth an empty name", async () => {
    // Sign-up asks email and password only (round 26 #7); Better Auth's
    // endpoint requires a `name`, which nothing reads.
    client.signUp.mockResolvedValue({ data: {}, error: undefined });
    await expect(
      signUp(
        { ...account, inviteCode: "DIAL-7K3P-2QXM", birthDate: "1990-04-21" },
        TOKEN,
      ),
    ).resolves.toBeUndefined();
    expect(client.signUp).toHaveBeenCalledWith(
      { ...person, name: "" },
      {
        headers: {
          "x-invite-code": "DIAL-7K3P-2QXM",
          "x-birth-date": "1990-04-21",
          "x-turnstile-token": TOKEN,
        },
      },
    );
  });

  it("sends empty headers rather than none when there is no code, date or token", async () => {
    client.signUp.mockResolvedValue({ data: {}, error: undefined });
    await signUp(account, undefined);
    expect(client.signUp).toHaveBeenCalledWith(
      { ...person, name: "" },
      {
        headers: {
          "x-invite-code": "",
          "x-birth-date": "",
          "x-turnstile-token": "",
        },
      },
    );
  });

  it("lands a missing date on the date field", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "AGE_MISSING", status: 400 },
    });
    expect(await caught(signUp(account, TOKEN))).toMatchObject({
      issues: [{ path: ["birthDate"], message: "Enter your date of birth." }],
    });
  });

  it("puts an age refusal in the band as NOT CREATED, with no retry (design 134)", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "AGE_REFUSED", status: 403 },
    });
    const thrown = await caught(signUp(account, TOKEN));
    expect(thrown).toBeInstanceOf(AccessRefused);
    expect(thrown).toMatchObject({
      kicker: "Not created",
      message: "dialed.run is for runners 18 and over.",
      retry: false,
    });
  });

  it("puts a blocked state's refusal in the band as NOT CREATED, with no retry", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "REGION_BLOCKED", status: 403 },
    });
    const thrown = await caught(signUp(account, TOKEN));
    expect(thrown).toBeInstanceOf(AccessRefused);
    expect(thrown).toMatchObject({
      kicker: "Not created",
      message: regionBlockedCopy(),
      retry: false,
    });
  });

  it.each([
    ["INVITE_MISSING", INVITE_COPY.missing],
    ["INVITE_INVALID", INVITE_COPY.invalid],
  ])(
    "lands %s on the invite code, in the board's words",
    async (code, message) => {
      client.signUp.mockResolvedValue({
        data: undefined,
        error: { code, status: 400 },
      });
      expect(await caught(signUp(account, TOKEN))).toMatchObject({
        issues: [{ path: ["inviteCode"], message }],
      });
    },
  );

  it("puts a Turnstile refusal in the band as NOT SENT (round 27 #12)", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "TURNSTILE_REFUSED", status: 403 },
    });
    const thrown = await caught(signUp(account, TOKEN));
    expect(thrown).toBeInstanceOf(AccessRefused);
    expect(thrown).toMatchObject({
      kicker: "Not sent",
      message: TURNSTILE_REFUSED,
    });
  });

  it("no longer lands a taken email on Email — Au3's exception is retired (round 26 #11)", async () => {
    // Better Auth no longer says "taken" at all (sign-up signs nobody in),
    // and should it ever, it is a fault for the band, not a field fix.
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", status: 422 },
    });
    const thrown = await caught(signUp(account, TOKEN));
    expect(thrown).toBeInstanceOf(AuthRejected);
  });

  it("lands a breached password on Password (NIST SP 800-63B §3.1.1.2)", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "PASSWORD_BREACHED", status: 400 },
    });
    const thrown = await caught(signUp(account, TOKEN));
    expect(thrown).toMatchObject({
      issues: [{ path: ["password"], message: AUTH_COPY.passwordBreached }],
    });
  });

  it("does not read a wrong-password code as a taken email", async () => {
    client.signUp.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 500 },
    });
    const thrown = await caught(signUp(account, TOKEN));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 500 });
  });
});

describe("requestPasswordReset (ACC-4)", () => {
  it("asks Better Auth for the link, and fails only on a fault", async () => {
    client.requestPasswordReset.mockResolvedValue({
      data: {},
      error: undefined,
    });
    await expect(
      requestPasswordReset({ email: person.email }),
    ).resolves.toBeUndefined();
    expect(client.requestPasswordReset).toHaveBeenCalledWith({
      email: person.email,
    });

    client.requestPasswordReset.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_EMAIL_OR_PASSWORD", status: 429 },
    });
    const thrown = await caught(requestPasswordReset({ email: person.email }));
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(thrown).toMatchObject({ status: 429 });
  });
});

describe("resetPassword (ACC-4)", () => {
  it("sets the new password with the link's token", async () => {
    client.resetPassword.mockResolvedValue({ data: {}, error: undefined });
    await expect(
      resetPassword("tok", { password: person.password }),
    ).resolves.toBeUndefined();
    expect(client.resetPassword).toHaveBeenCalledWith({
      newPassword: person.password,
      token: "tok",
    });
  });

  it("says the link has run out when the token is spent or unknown", async () => {
    client.resetPassword.mockResolvedValue({
      data: undefined,
      error: { code: "INVALID_TOKEN", status: 400 },
    });
    const thrown = await caught(resetPassword("tok", { password: "x" }));
    expect(thrown).toBeInstanceOf(ResetLinkExpired);
    expect(thrown).toMatchObject({
      name: "ResetLinkExpired",
      message: "reset link expired",
    });
  });

  it("lands a breached password on Password, and anything else on the band", async () => {
    client.resetPassword.mockResolvedValue({
      data: undefined,
      error: { code: "PASSWORD_BREACHED", status: 400 },
    });
    expect(await caught(resetPassword("t", { password: "x" }))).toMatchObject({
      issues: [{ path: ["password"], message: AUTH_COPY.passwordBreached }],
    });
    client.resetPassword.mockResolvedValue({
      data: undefined,
      error: { code: "OTHER", status: 500 },
    });
    expect(await caught(resetPassword("t", { password: "x" }))).toBeInstanceOf(
      AuthRejected,
    );
  });
});

describe("signOutEverywhere (ACC-7)", () => {
  it("ends every session and forgets what the browser kept about this one", async () => {
    rememberForSession("u1", "has-handle");
    client.revokeSessions.mockResolvedValue({ data: {}, error: undefined });
    await expect(signOutEverywhere()).resolves.toBeUndefined();
    expect(client.revokeSessions).toHaveBeenCalledTimes(1);
    expect(isRememberedForSession("has-handle")).toBe(false);
  });

  it("says still signed in when Better Auth refuses", async () => {
    rememberForSession("u1", "has-handle");
    client.revokeSessions.mockResolvedValue({
      data: undefined,
      error: { status: 500 },
    });
    const thrown = await caught(signOutEverywhere());
    expect(thrown).toBeInstanceOf(AuthRejected);
    expect(isRememberedForSession("has-handle")).toBe(true);
  });
});

describe("googleConsentUrl", () => {
  it("asks for the consent URL without leaving, and returns to the form if refused", async () => {
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent", redirect: false },
      error: undefined,
    });
    await expect(googleConsentUrl("/closet", "/auth/signup")).resolves.toBe(
      "https://accounts.example/consent",
    );
    expect(client.social).toHaveBeenCalledWith(
      {
        provider: "google",
        callbackURL: "/closet",
        // Back to the page it left from — sign-up stays sign-up.
        errorCallbackURL: "/auth/signup",
        disableRedirect: true,
      },
      {},
    );
  });

  it("asks to sign up, carrying the code and token, only when admitted (Au2)", async () => {
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent", redirect: false },
      error: undefined,
    });
    await googleConsentUrl("/", "/auth/signup", {
      inviteCode: "DIAL-7K3P-2QXM",
      birthDate: "1990-04-21",
      turnstileToken: "t",
    });
    expect(client.social).toHaveBeenCalledWith(
      {
        provider: "google",
        callbackURL: "/",
        errorCallbackURL: "/auth/signup",
        disableRedirect: true,
        requestSignUp: true,
      },
      {
        headers: {
          "x-invite-code": "DIAL-7K3P-2QXM",
          "x-birth-date": "1990-04-21",
          "x-turnstile-token": "t",
        },
      },
    );
  });

  it.each([
    [
      "AGE_MISSING",
      "Enter your date of birth above, then continue with Google.",
    ],
    ["AGE_REFUSED", "dialed.run is for runners 18 and over."],
    [
      "REGION_BLOCKED",
      "dialed.run isn't open to new sign-ups from Mississippi or Tennessee. State laws there require ID age checks for every new account, which we don't do.",
    ],
  ])(
    "says %s in the band as NOT CREATED, with no retry",
    async (code, message) => {
      client.social.mockResolvedValue({
        data: undefined,
        error: { code, status: 400 },
      });
      const thrown = await caught(
        googleConsentUrl("/", "/auth/signup", { turnstileToken: "t" }),
      );
      expect(thrown).toBeInstanceOf(AccessRefused);
      expect(thrown).toMatchObject({
        kicker: "Not created",
        message,
        retry: false,
      });
      // R55·177: no refusal names a page; the page under the band does.
      expect(thrown).not.toHaveProperty("link");
    },
  );

  it("sends no sign-up request and no headers from the log-in page", async () => {
    client.social.mockResolvedValue({
      data: { url: "https://accounts.example/consent", redirect: false },
      error: undefined,
    });
    await googleConsentUrl("/", "/auth/login");
    expect(client.social).toHaveBeenCalledWith(
      {
        provider: "google",
        callbackURL: "/",
        errorCallbackURL: "/auth/login",
        disableRedirect: true,
      },
      {},
    );
  });

  it("says a refused code in the band as round 28 #9's NOT CREATED, with no retry and Request access", async () => {
    client.social.mockResolvedValue({
      data: undefined,
      error: { code: "INVITE_INVALID", status: 400 },
    });
    const thrown = await caught(
      googleConsentUrl("/", "/auth/signup", {
        inviteCode: "DIAL-7K3P-2QXM",
        turnstileToken: "t",
      }),
    );
    expect(thrown).toBeInstanceOf(AccessRefused);
    expect(thrown).toMatchObject({
      kicker: "Not created",
      message: INVITE_COPY.invalid,
      retry: false,
    });
  });

  it("says the hour's Google sign-ins are taken in the Google band, with no retry", async () => {
    client.social.mockResolvedValue({
      data: undefined,
      error: { code: GOOGLE_BUSY, status: 429 },
    });
    const thrown = await caught(googleConsentUrl("/", "/auth/login"));
    expect(thrown).toBeInstanceOf(AccessRefused);
    expect(thrown).toMatchObject({
      kicker: AUTH_KICKER,
      message: AUTH_COPY.googleBusy,
      retry: false,
    });
  });

  it("says a Turnstile refusal as NOT SENT", async () => {
    client.social.mockResolvedValue({
      data: undefined,
      error: { code: "TURNSTILE_REFUSED", status: 403 },
    });
    expect(
      await caught(
        googleConsentUrl("/", "/auth/signup", {
          inviteCode: "DIAL-7K3P-2QXM",
          turnstileToken: undefined,
        }),
      ),
    ).toMatchObject({ kicker: "Not sent", message: TURNSTILE_REFUSED });
  });

  it("reads a breach code as the status, not a field (Google has no password)", async () => {
    client.social.mockResolvedValue({
      data: undefined,
      error: { code: "PASSWORD_BREACHED", status: 400 },
    });
    const thrown = await caught(
      googleConsentUrl("/", "/auth/signup", {
        turnstileToken: "t",
      }),
    );
    expect(thrown).toBeInstanceOf(AuthRejected);
  });

  it("fails with the status when Better Auth refuses", async () => {
    client.social.mockResolvedValue({
      data: undefined,
      error: { status: 503 },
    });
    await expect(googleConsentUrl("/", "/auth/login")).rejects.toMatchObject({
      status: 503,
    });
  });

  it("fails rather than going nowhere when no URL comes back", async () => {
    client.social.mockResolvedValue({
      data: { redirect: false },
      error: undefined,
    });
    await expect(googleConsentUrl("/", "/auth/login")).rejects.toThrow(
      "no consent URL in Google's answer",
    );
  });
});

describe("signOut", () => {
  it("resolves when the session is gone", async () => {
    client.signOut.mockResolvedValue({
      data: { success: true },
      error: undefined,
    });
    rememberForSession("u1", "has-handle");
    await expect(signOut()).resolves.toBeUndefined();
    expect(client.signOut).toHaveBeenCalledTimes(1);
    // The next runner to sign in on this page is asked about afresh.
    expect(isRememberedForSession("has-handle")).toBe(false);
  });

  it("rejects with the status when Better Auth refuses, so Sign out can say Still signed in", async () => {
    client.signOut.mockResolvedValue({
      data: undefined,
      error: { status: 500 },
    });
    rememberForSession("u1", "has-handle");
    const error = await caught(signOut());
    expect(isRememberedForSession("has-handle")).toBe(true);
    expect(error).toBeInstanceOf(AuthRejected);
    expect(error).toMatchObject({ status: 500 });
  });
});
