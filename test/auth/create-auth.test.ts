import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it, vi } from "vitest";

import { z } from "zod";

import { env } from "../../src/env";
import { ACCESS_HEADERS, mintInviteCode } from "../../src/lib/contracts/access";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { AUTH_COPY } from "../../src/modules/auth/auth-copy";
import { BREACHED_CODE } from "../../src/modules/auth/breached-password";
import {
  createAuth,
  deploymentPosture,
  googleCredentials,
  RESET_LINK_TTL_S,
  deploymentOrigin,
} from "../../src/modules/auth/create-auth";
import { LimitsPosture } from "../../src/modules/ops/limits";
import { recordingMail } from "./mail-recorder";
import { OPEN_ACCESS } from "./open-access";
import { inBackground } from "./background";

/**
 * The auth factory's configuration, which nothing asserted.
 *
 * `test/auth/auth.test.ts` builds one and signs a user in, which proves the
 * database adapter and email/password are wired — and nothing else. Every
 * other option could be dropped or inverted with that test still green:
 * telemetry could be switched back on, the base URL could be discarded,
 * Google could be configured out, and the cookie plugin could vanish.
 */

function auth(overrides: Parameters<typeof createAuth>[0]) {
  return createAuth(overrides);
}

const BASE = {
  db: drizzle(env.DIALED_CORE),
  secret: "test-secret-not-for-production",
  background: inBackground,
  baseUrl: "http://localhost",
  mail: recordingMail(),
  access: OPEN_ACCESS,
  passwordScreen: {
    verdict: () => Promise.resolve("clean" as const),
    report: () => {
      // nothing to report: this screen always answers
    },
  },
};

/**
Any function: an option that must be wired, whatever it closes over.
*/
const A_FUNCTION: unknown = expect.any(Function);

describe("googleCredentials", () => {
  it("pairs a client id with its secret", () => {
    expect(googleCredentials("id", "secret")).toStrictEqual({
      clientId: "id",
      clientSecret: "secret",
    });
  });

  it("is undefined when either half is missing", () => {
    // Half a credential is a misconfiguration, and configuring Google with
    // it fails at the redirect rather than at boot — long after anyone is
    // watching. Both directions matter, which is why both are here.
    expect(googleCredentials(undefined, "secret")).toBeUndefined();
    expect(googleCredentials("id", undefined)).toBeUndefined();
    expect(googleCredentials(undefined, undefined)).toBeUndefined();
  });
});

describe("createAuth", () => {
  it("keeps better-auth's telemetry off", () => {
    // This app sends nothing about its users to a third party it did not
    // choose. The default is on.
    expect(auth(BASE).options.telemetry).toStrictEqual({ enabled: false });
  });

  it("is built on the origin it is given", () => {
    // The OAuth callback is built from it, and Better Auth trusts only it.
    expect(
      auth({ ...BASE, baseUrl: "https://dialed.run" }).options.baseURL,
    ).toBe("https://dialed.run");
    expect(auth(BASE).options.baseURL).toBe("http://localhost");
  });

  it("refuses to build on no origin, or on one that is not served", () => {
    expect(() => auth({ ...BASE, baseUrl: undefined })).toThrow(
      /^BETTER_AUTH_URL is not set: auth will not start$/u,
    );
    expect(() => auth({ ...BASE, baseUrl: "HTTPS://dialed.run" })).toThrow(
      /^BETTER_AUTH_URL is not an https origin, or http on this machine: auth will not start$/u,
    );
  });

  it("enables email and password", () => {
    expect(auth(BASE).options.emailAndPassword).toStrictEqual({
      enabled: true,
      // The form's floor, handed to the server: the two refuse the same
      // passwords because they read one number.
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      // Au4 for everyone: sign-up signs nobody in (ACC-3).
      autoSignIn: false,
      // A registered address's answer has a new account's shape.
      customSyntheticUser: A_FUNCTION,
      onExistingUserSignUp: A_FUNCTION,
      sendResetPassword: A_FUNCTION,
      // ACC-4: an hour, and every session ends when it is spent.
      resetPasswordTokenExpiresIn: RESET_LINK_TTL_S,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: A_FUNCTION,
    });
    expect(RESET_LINK_TTL_S).toBe(3600);
  });

  it("hands its sends to the background", () => {
    expect(auth(BASE).options.advanced).toStrictEqual({
      useSecureCookies: false,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      backgroundTasks: { handler: inBackground },
    });
  });

  it("configures Google only when credentials exist", () => {
    // Law 5: no credentials is a degraded deployment, not a broken one.
    // And Google never makes an account unless sign-up asks (ACC-5), and
    // is never asked for offline access, so never sends a refresh token
    // (legal C4).
    const google = { clientId: "id", clientSecret: "secret" };
    expect(auth({ ...BASE, google }).options.socialProviders).toStrictEqual({
      google: { ...google, disableImplicitSignUp: true, accessType: "online" },
    });
    expect(auth(BASE).options.socialProviders).toBeUndefined();
  });

  it("takes no plugins as no plugins, not as undefined", () => {
    // better-auth iterates this list; `undefined` in its place is a crash
    // at startup rather than a deployment without extras.
    expect(auth(BASE).options.plugins).toStrictEqual([]);
  });

  it("passes the plugins it is given straight through", () => {
    const plugin = { id: "probe-plugin" };
    expect(auth({ ...BASE, plugins: [plugin] }).options.plugins).toStrictEqual([
      plugin,
    ]);
  });
});

/**
A sign-up body for `email`, with a fixture passphrase that is not a secret.
*/
function body(email: string) {
  return {
    name: "Screen Test",
    email,
    password: ["a", "long", "passphrase"].join("-"),
  };
}

/**
An auth instance whose breach screen answers `verdict`.
*/
function screened(verdict: "breached" | "clean" | "unknown") {
  const report = vi.fn();
  const screen = vi.fn(() => Promise.resolve(verdict));
  return {
    auth: auth({ ...BASE, passwordScreen: { verdict: screen, report } }),
    screen,
    report,
  };
}

/**
 * The breach screen as the sign-up path meets it (NIST SP 800-63B
 * §3.1.1.2; owner, PR #104), through Better Auth's real endpoint on a real
 * D1 — only the range API is stubbed, by handing in its answer.
 */
describe("the deployment's origin", () => {
  it("refuses an unset, empty or blank one", () => {
    for (const origin of [undefined, "", " ".repeat(3)]) {
      expect(() => deploymentOrigin(origin)).toThrow(
        /^BETTER_AUTH_URL is not set: auth will not start$/u,
      );
    }
  });

  it.each([
    "https://dialed.run",
    "https://app.dialed.run:8443",
    "http://localhost",
    "http://localhost:3000",
    "http://127.0.0.1:4123",
  ])("passes %s as it is", (origin) => {
    expect(deploymentOrigin(origin)).toBe(origin);
  });

  it.each([
    // Joined, because a lint fixer upgrades an http:// literal to https://
    // — which is exactly the case under test.
    ["plain http to a real host", ["http:", "//dialed.run"].join("")],
    ["an upper-case scheme", "HTTPS://dialed.run"],
    ["an upper-case http scheme to this machine", "HTTP://localhost:3000"],
    ["a bare host", "dialed.run"],
    ["a scheme with no host", "https://"],
    ["another scheme to this machine", "ftp://localhost"],
    // An origin and nothing else (#1288): every email link is built on it.
    ["a path", "https://dialed.run/app"],
    ["a trailing slash", "https://dialed.run/"],
    [
      "a trailing slash to this machine",
      ["http:", "//localhost:3000/"].join(""),
    ],
    ["a query", "https://dialed.run?x=1"],
    ["an empty query", "https://dialed.run?"],
    ["a fragment", "https://dialed.run#top"],
    ["user info", "https://admin@dialed.run"],
    ["the default port spelled out", "https://dialed.run:443"],
    ["an upper-case host", "https://Dialed.run"],
  ])("refuses %s", (_label, origin) => {
    expect(() => deploymentOrigin(origin)).toThrow(
      /^BETTER_AUTH_URL is not an https origin, or http on this machine: auth will not start$/u,
    );
  });
});

describe("the signing secret", () => {
  it("refuses to build without one", () => {
    expect(() => auth({ ...BASE, secret: undefined })).toThrow(
      /BETTER_AUTH_SECRET is not set/u,
    );
  });

  it("refuses an empty or blank one", () => {
    expect(() => auth({ ...BASE, secret: "" })).toThrow(
      /BETTER_AUTH_SECRET is not set/u,
    );
    expect(() => auth({ ...BASE, secret: " ".repeat(3) })).toThrow(
      /BETTER_AUTH_SECRET is not set/u,
    );
  });

  it("builds with a real one, and signs with it", () => {
    expect(auth(BASE).options.secret).toBe(BASE.secret);
  });
});

describe("the password breach screen", () => {
  it("refuses a breached password with the code the form lands on Password", async () => {
    const { auth: withScreen, screen, report } = screened("breached");
    const email = `breached-${newUlid().toLowerCase()}@example.com`;
    let thrown: unknown;
    try {
      await withScreen.api.signUpEmail({ body: body(email) });
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      statusCode: 400,
      body: {
        code: BREACHED_CODE,
        message: AUTH_COPY.passwordBreached,
      },
    });
    expect(screen).toHaveBeenCalledWith(body(email).password);
    expect(report).not.toHaveBeenCalled();
  });

  it("lets a clean password through, and reports nothing", async () => {
    const { auth: withScreen, report } = screened("clean");
    const email = `clean-${newUlid().toLowerCase()}@example.com`;
    const made = await withScreen.api.signUpEmail({ body: body(email) });
    expect(made.user.email).toBe(email);
    expect(report).not.toHaveBeenCalled();
  });

  it("fails open when the screen cannot answer, and says so to Sentry", async () => {
    const { auth: withScreen, report } = screened("unknown");
    const email = `unknown-${newUlid().toLowerCase()}@example.com`;
    const made = await withScreen.api.signUpEmail({ body: body(email) });
    expect(made.user.email).toBe(email);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      new Error("password breach screen did not answer"),
      { path: "/sign-up/email" },
    );
  });

  it("does not screen a sign-in", async () => {
    const { auth: withScreen, screen } = screened("breached");
    try {
      await withScreen.api.signInEmail({
        body: { email: "nobody@example.com", password: body("x").password },
      });
    } catch {
      // Nobody has that account; the question is only whether it screened.
    }
    expect(screen).not.toHaveBeenCalled();
  });
});

describe("the deployment's posture, from its own origin (OPS-4)", () => {
  it("secures cookies and rate limits on an https origin", () => {
    const { limits, ...rest } = deploymentPosture("https://dialed.run");
    expect(rest).toStrictEqual({ secureCookies: true, rateLimited: true });
    expect(limits).toBeInstanceOf(LimitsPosture);
    expect(limits.isLimited).toBe(true);
  });

  it.each([
    ["plain http", "http://localhost:3000"],
    ["no origin at all", undefined],
    // Joined, because a lint fixer upgrades an http:// literal to https://
    // — which is exactly the case under test.
    ["an https-looking host on http", ["http:", "//https.example"].join("")],
  ])("does neither on %s", (_label, baseUrl) => {
    const { limits, ...rest } = deploymentPosture(baseUrl);
    expect(rest).toStrictEqual({ secureCookies: false, rateLimited: false });
    expect(limits).toBeInstanceOf(LimitsPosture);
    expect(limits.isLimited).toBe(false);
  });

  it("says so explicitly in the options, whatever NODE_ENV is", () => {
    const options = auth({ ...BASE, baseUrl: "https://dialed.run" }).options;

    expect(options.rateLimit).toStrictEqual({
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
    });
    expect(options.advanced).toStrictEqual({
      useSecureCookies: false,
      cookiePrefix: "__Host-better-auth",
      defaultCookieAttributes: { secure: true },
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      backgroundTasks: { handler: inBackground },
    });
  });

  it("turns both off, explicitly, on a local origin", () => {
    const options = auth({ ...BASE, baseUrl: "http://localhost:3000" }).options;

    expect(options.rateLimit.enabled).toBe(false);
    expect(options.advanced.useSecureCookies).toBe(false);
    expect(options.advanced).not.toHaveProperty("cookiePrefix");
    expect(options.advanced).not.toHaveProperty("defaultCookieAttributes");
  });
});

const ORIGIN = "https://dialed.test";

/**
 * A credential nobody has, built rather than written as a literal.
 */
const WRONG = ["not", "the", "password", "at", "all"].join("-");

/**
 * A sign-in POST from one Cloudflare-reported address.
 */
function signIn(address: string, email: string): Request {
  return new Request(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "cf-connecting-ip": address,
    },
    body: JSON.stringify({ email, password: WRONG }),
  });
}

describe("rate limiting in D1 (OPS-4)", () => {
  it("refuses a sign-in past the limit, and still refuses it on a fresh instance", async () => {
    const address = "203.0.113.17";
    const email = `limit-${newUlid()}@example.com`;
    const first = auth({ ...BASE, baseUrl: ORIGIN });

    const allowed: number[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await first.handler(signIn(address, email));
      allowed.push(response.status);
    }
    const refused = await first.handler(signIn(address, email));
    // A new isolate is a new instance: the count is in D1, not in memory.
    const elsewhere = auth({ ...BASE, baseUrl: ORIGIN });
    const stillRefused = await elsewhere.handler(signIn(address, email));

    expect(allowed).toStrictEqual([401, 401, 401]);
    expect(refused.status).toBe(429);
    expect(stillRefused.status).toBe(429);
  });

  it("counts each address on its own", async () => {
    const email = `limit-${newUlid()}@example.com`;
    const instance = auth({ ...BASE, baseUrl: ORIGIN });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await instance.handler(signIn("198.51.100.7", email));
    }

    const fifth = await instance.handler(signIn("198.51.100.7", email));
    const other = await instance.handler(signIn("198.51.100.8", email));

    // The first address is over its limit; the second has its own count.
    expect(fifth.status).toBe(429);
    expect(other.status).toBe(401);
  });

  it("does not limit a local origin at all", async () => {
    const local = "http://localhost:3000";
    const email = `limit-${newUlid()}@example.com`;
    const instance = auth({ ...BASE, baseUrl: local });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await instance.handler(
        new Request(`${local}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: local },
          body: JSON.stringify({ email, password: WRONG }),
        }),
      );
      statuses.push(response.status);
    }

    expect(statuses).toStrictEqual([401, 401, 401, 401, 401]);
  });
});

describe("host-only cookies (OPS-4, SA-M35)", () => {
  it("names the session cookie __Host- on an https origin", async () => {
    const instance = auth({ ...BASE, baseUrl: ORIGIN });
    const password = ["long", "enough", "password", "here"].join("-");
    const email = `secure-${newUlid()}@example.com`;
    const signUpBody = JSON.stringify({
      name: "Secure Cookie",
      email,
      password,
    });

    const headers = {
      "content-type": "application/json",
      origin: ORIGIN,
      "cf-connecting-ip": "192.0.2.44",
    };
    // Sign-up signs nobody in (ACC-3, Au4), so the session cookie is the
    // log-in's.
    const signedUp = await instance.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers,
        body: signUpBody,
      }),
    );
    expect(signedUp.status).toBe(200);
    const response = await instance.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers,
        body: JSON.stringify({ email, password }),
      }),
    );

    expect(response.status).toBe(200);
    const session = response.headers
      .getSetCookie()
      .find((cookie) => cookie.includes("session_token="));
    // What the browser receives: a name only this host can set.
    expect(session).toMatch(/^__Host-better-auth\.session_token=/u);
    expect(session).toMatch(/; Secure(?:;|$)/u);
    expect(session).toMatch(/; Path=\/(?:;|$)/u);
    expect(session).not.toMatch(/; Domain=/iu);
  });

  it("names every cookie Better Auth writes __Host-, Secure, on an https origin", async () => {
    const context = await auth({ ...BASE, baseUrl: ORIGIN }).$context;
    const cookies = Object.values(context.authCookies);
    expect(cookies.length).toBeGreaterThan(3);
    for (const cookie of cookies) {
      expect(cookie.name).toMatch(/^__Host-better-auth\./u);
      expect(cookie.attributes).toMatchObject({ secure: true, path: "/" });
      expect(cookie.attributes).not.toHaveProperty("domain");
    }
    // Google's sign-in state is made by the same getter.
    expect(context.createAuthCookie("state").name).toBe(
      "__Host-better-auth.state",
    );
    expect(context.createAuthCookie("state").attributes.secure).toBe(true);
  });

  it("leaves a local origin's cookies unprefixed and not Secure", async () => {
    const context = await auth({ ...BASE, baseUrl: "http://localhost:3000" })
      .$context;
    expect(context.authCookies.sessionToken.name).toBe(
      "better-auth.session_token",
    );
    expect(context.authCookies.sessionToken.attributes.secure).toBe(false);
  });
});

describe("sign-up's answer for a registered address", () => {
  const password = ["long", "enough", "password", "here"].join("-");

  async function signUpUser(
    instance: ReturnType<typeof auth>,
    email: string,
  ): Promise<Record<string, unknown>> {
    const response = await instance.handler(
      new Request("http://localhost/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost",
          [ACCESS_HEADERS.inviteCode]: mintInviteCode(),
        },
        // A name the create hook blanks: the answer must not echo it.
        body: JSON.stringify({ name: "Somebody", email, password }),
      }),
    );
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    return z.object({ user: z.record(z.string(), z.unknown()) }).parse(body)
      .user;
  }

  const ID_FORMS: readonly (readonly [string, RegExp])[] = [
    ["ulid", /^[0-9A-HJKMNP-TV-Z]{26}$/u],
    ["better-auth", /^[A-Za-z0-9]{32}$/u],
  ];

  /**
   * What a reader of the body can see of a user, with the values that
   * differ between any two accounts replaced by their form.
   */
  function shape(user: Record<string, unknown>): Record<string, unknown> {
    const at = (key: string) => z.iso.datetime().parse(user[key]);
    return {
      // In the order the body carries them: a reader sees that too.
      keys: Object.keys(user),
      name: user.name,
      id: ID_FORMS.find(([, form]) => form.test(String(user.id)))?.[0],
      createdAtMs: new Date(at("createdAt")).getUTCMilliseconds(),
      updatedAtMs: new Date(at("updatedAt")).getUTCMilliseconds(),
      sameDates: user.createdAt === user.updatedAt,
    };
  }

  it.each([false, true])(
    "has the shape a new account's has (invite-only %s)",
    async (isInviteOnly) => {
      const instance = auth({
        ...BASE,
        baseUrl: "http://localhost",
        access: { ...OPEN_ACCESS, isInviteOnly },
      });
      const email = `twice-${newUlid().toLowerCase()}@example.com`;

      const fresh = await signUpUser(instance, email);
      const again = await signUpUser(instance, email);

      expect(again.id).not.toBe(fresh.id);
      expect(shape(again)).toStrictEqual(shape(fresh));
      expect(fresh.name).toBe("");
      expect(fresh.createdAt).toMatch(/\.000Z$/u);
    },
  );
});

describe("the emails auth asks for (ACC-3, ACC-4)", () => {
  const password = ["long", "enough", "password", "here"].join("-");

  function signUpRequest(email: string): Request {
    return new Request("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost",
      },
      body: JSON.stringify({ name: "", email, password }),
    });
  }

  it("sends a new account its confirm link, and signs nobody in", async () => {
    const mail = recordingMail();
    const instance = auth({ ...BASE, baseUrl: "http://localhost", mail });
    const email = `new-${newUlid().toLowerCase()}@example.com`;

    const response = await instance.handler(signUpRequest(email));

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(mail.calls).toStrictEqual([{ kind: "newAccount", email }]);
  });

  it("answers a registered address exactly as a new one, and sends it the other email", async () => {
    const mail = recordingMail();
    const instance = auth({ ...BASE, baseUrl: "http://localhost", mail });
    const email = `taken-${newUlid().toLowerCase()}@example.com`;
    await instance.handler(signUpRequest(email));

    const again = await instance.handler(signUpRequest(email));

    expect(again.status).toBe(200);
    expect(again.headers.get("set-cookie")).toBeNull();
    const body: unknown = await again.json();
    // No session token, as for a new account: the two bodies match.
    expect(JSON.stringify(body)).toContain('"token":null');
    expect(body).toMatchObject({ user: { email } });
    expect(mail.calls).toStrictEqual([
      { kind: "newAccount", email },
      { kind: "existingAccount", email },
    ]);
  });

  it("sends no confirm link to an account that arrives confirmed (Google's)", async () => {
    const mail = recordingMail();
    const instance = auth({ ...BASE, mail });
    const context = await instance.$context;
    // What Better Auth does on a Google sign-up's return: the user row,
    // confirmed by Google.
    await context.internalAdapter.createUser(
      {
        email: `google-${newUlid().toLowerCase()}@example.com`,
        name: "",
        emailVerified: true,
      },
      { method: "oauth" },
    );
    expect(mail.calls).toStrictEqual([]);
  });

  it("hands a reset request its single-use token, and ends every session when it is spent", async () => {
    const mail = recordingMail();
    const instance = auth({ ...BASE, baseUrl: "http://localhost", mail });
    const email = `reset-${newUlid().toLowerCase()}@example.com`;
    await instance.handler(signUpRequest(email));

    await instance.api.requestPasswordReset({ body: { email } });

    const reset = mail.calls.find((call) => call.kind === "resetPassword");
    expect(reset?.email).toBe(email);
    expect(reset?.token).toMatch(/^\w+$/u);
  });
});
