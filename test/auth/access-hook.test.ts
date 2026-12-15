import * as betterAuthApi from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  account as authAccount,
  session,
  user,
} from "../../src/db/schema-auth";
import {
  closedAddresses,
  inviteCodes,
  inviteRedemptions,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import {
  ADDRESS_CLOSED_CODE,
  INVITE_COPY,
  INVITE_TYPED_MAX,
  REGION_BLOCKED_CODE,
  regionBlockedCopy,
  TURNSTILE_REFUSED,
  mintInviteCode,
} from "../../src/lib/contracts/access";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { accessGate } from "../../src/modules/account/access";
import { closedAddressRows } from "../../src/modules/account/access/closed-addresses";
import {
  admitSignUp,
  claimInvite,
  signUpKind,
  type HookRequest,
  type AccessGate,
} from "../../src/modules/auth/access-hook";
import { createAuth } from "../../src/modules/auth/create-auth";
import { inPlacement } from "../../src/modules/auth/placement";
import type { TurnstileAttempt } from "../../src/modules/ops/edge";
import { recordingMail } from "./mail-recorder";
import { OPEN_ACCESS } from "./open-access";
import { inBackground } from "./background";

/**
 * The way in (task 126, ACC-5), through Better Auth itself on real D1:
 * the gate is its before-hook and its user create hook, so what is under
 * test is the instance as it loads them — with the account module's real
 * gate and only Turnstile's answer stubbed.
 */
/**
 * Better Auth's `null` context (a create outside a request), without a
 * `null` literal: the parse is what makes it the value.
 */
const NO_CONTEXT = z.null().parse(JSON.parse("null"));

const db = primaryCoreDb();
const ORIGIN = "http://localhost";
const PASSWORD = ["a", "long", "enough", "passphrase"].join("-");
/**
A birth date well past the cut-off, which every sign-up here sends unless a test says otherwise.
*/
const ADULT = "1990-04-21";
const CLEAN_SCREEN = {
  verdict: () => Promise.resolve("clean" as const),
  report: () => {
    // this screen always answers
  },
};

/**
Turnstile's verdicts, recorded: which attempts it was asked about.
*/
function turnstile(shouldPass = true) {
  const attempts: TurnstileAttempt[] = [];
  const verify = (attempt: TurnstileAttempt) => {
    attempts.push(attempt);
    return Promise.resolve(
      shouldPass
        ? { ok: true as const }
        : { ok: false as const, reason: "rejected" as const, codes: [] },
    );
  };
  return { attempts, verify };
}

/**
 * An instance whose handler answers each request as the Worker does: in a
 * placement scope opened from that request's own `cf` (design 370 §A4).
 */
function instance(access: AccessGate, mail = recordingMail()) {
  const made = createAuth({
    db,
    secret: "test-secret-not-for-production",
    background: inBackground,
    baseUrl: ORIGIN,
    mail,
    passwordScreen: CLEAN_SCREEN,
    access,
    google: { clientId: "test-client", clientSecret: "test-client-secret" },
  });
  return {
    ...made,
    handler: (request: Request) =>
      inPlacement(request, () => made.handler(request)),
  };
}

async function seedCode(
  code: string,
  { revokedAt }: { revokedAt?: number } = {},
): Promise<string> {
  const id = newUlid();
  await db
    .insert(inviteCodes)
    .values({ id, code, maxUses: 1, createdAt: nowSeconds(), revokedAt });
  return id;
}

/**
A fresh code for each test: the app's own minting. The shape allows only
32^4 codes and every test's codes share one table, so a draw that is already
taken is drawn again rather than failing the insert on UNIQUE.
*/
async function freshCode(): Promise<string> {
  const code = mintInviteCode();
  const taken = await db
    .select({ id: inviteCodes.id })
    .from(inviteCodes)
    .where(eq(inviteCodes.code, code))
    .limit(1);
  return taken.length === 0 ? code : freshCode();
}

function address(): string {
  return `${newUlid().toLowerCase()}@example.test`;
}

/**
Where Cloudflare's edge placed a request: `request.cf`'s two fields the region gate reads.
*/
type Placed = Readonly<{ country: string; regionCode: string }>;

const TENNESSEE: Placed = { country: "US", regionCode: "TN" };
const MISSISSIPPI: Placed = { country: "US", regionCode: "MS" };
const OREGON: Placed = { country: "US", regionCode: "OR" };

function signUpRequest(
  email: string,
  headers: Record<string, string>,
  {
    cf = {},
    more = {},
  }: { cf?: Partial<Placed>; more?: Record<string, string> } = {},
): Request {
  return new Request(`${ORIGIN}/api/auth/sign-up/email`, {
    cf,
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "x-birth-date": ADULT,
      ...headers,
    },
    body: JSON.stringify({
      email,
      password: PASSWORD,
      name: "Maya Runner",
      ...more,
    }),
  });
}

const errorSchema = z.object({ code: z.string(), message: z.string() });

/**
An address of `length` characters at the test domain.
*/
function at(length: number): string {
  return "@example.test".padStart(length, "a");
}

async function refusal(response: Response) {
  return errorSchema.parse(await response.json());
}

async function accountFor(email: string) {
  const [row] = await db
    .select({ id: user.id, name: user.name, image: user.image })
    .from(user)
    .where(eq(user.email, email));
  return row;
}

describe("email sign-up through the gate", () => {
  it("makes the account with a valid code, spends it on that account, and keeps no name", async () => {
    const { verify } = turnstile();
    const auth = instance(accessGate(db, verify));
    const code = await freshCode();
    const codeId = await seedCode(code);
    const email = address();
    const response = await auth.handler(
      signUpRequest(email, {
        "x-invite-code": code.toLowerCase(),
        "x-turnstile-token": "token",
      }),
    );
    expect(response.status).toBe(200);
    const account = await accountFor(email);
    expect(account?.name).toBe("");
    const [spent] = await db
      .select()
      .from(inviteRedemptions)
      .where(eq(inviteRedemptions.codeId, codeId));
    // The id the hook minted is the id Better Auth wrote.
    expect(spent?.userId).toBe(account?.id);
    expect(spent?.email).toBe(email);
    // …and once it was written, the use is the account's for good.
    expect(spent?.confirmedAt).toBeGreaterThan(0);
  });

  it("keeps no image a sign-up sends", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    const response = await auth.handler(
      signUpRequest(
        email,
        { "x-invite-code": code, "x-turnstile-token": "token" },
        { cf: {}, more: { image: "https://example.test/maya.jpg" } },
      ),
    );
    expect(response.status).toBe(200);
    const account = await accountFor(email);
    expect(account?.name).toBe("");
    expect(account?.image).toBeNull();
  });

  it("makes an account for an address of 254 characters, and refuses 255 before Turnstile or a code", async () => {
    const { attempts, verify } = turnstile();
    const auth = instance(accessGate(db, verify));
    const code = await freshCode();
    const codeId = await seedCode(code);
    const headers = { "x-invite-code": code, "x-turnstile-token": "token" };

    const tooLong = await auth.handler(signUpRequest(at(255), headers));
    expect(tooLong.status).toBe(400);
    expect(await refusal(tooLong)).toMatchObject({ code: "INVALID_EMAIL" });
    expect(attempts).toStrictEqual([]);
    expect(await accountFor(at(255))).toBeUndefined();
    expect(
      await db
        .select()
        .from(inviteRedemptions)
        .where(eq(inviteRedemptions.codeId, codeId)),
    ).toStrictEqual([]);

    const longest = await auth.handler(signUpRequest(at(254), headers));
    expect(longest.status).toBe(200);
    expect(await accountFor(at(254))).toBeDefined();
  });

  it("refuses a new Google account of 255 characters on the callback, and makes none", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    const codeId = await seedCode(code);
    const { landing } = await googleRoundTrip(
      auth,
      at(255),
      { requestSignUp: true },
      { headers: { "x-invite-code": code, "x-turnstile-token": "token" } },
    );
    expect(landing?.pathname).toBe("/auth/signup");
    expect(landing?.searchParams.get("error")).toBe("INVALID_EMAIL");
    expect(await accountFor(at(255))).toBeUndefined();
    expect(
      await db
        .select()
        .from(inviteRedemptions)
        .where(eq(inviteRedemptions.codeId, codeId)),
    ).toStrictEqual([]);
  });

  it("keeps a single-use code spent after its account is deleted", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    await auth.handler(
      signUpRequest(email, { "x-invite-code": code, "x-turnstile-token": "t" }),
    );
    await db.delete(user).where(eq(user.email, email));
    const other = address();
    const response = await auth.handler(
      signUpRequest(other, { "x-invite-code": code, "x-turnstile-token": "t" }),
    );
    expect(await refusal(response)).toMatchObject({ code: "INVITE_INVALID" });
    expect(await accountFor(other)).toBeUndefined();
  });

  it.each([
    ["no code", {}, "INVITE_MISSING", INVITE_COPY.missing],
    [
      "a code of the wrong shape",
      { "x-invite-code": "hello" },
      "INVITE_INVALID",
      INVITE_COPY.invalid,
    ],
    [
      "a code nobody made",
      { "x-invite-code": "DIAL-ZZZZ-ZZZZ" },
      "INVITE_INVALID",
      INVITE_COPY.invalid,
    ],
  ])("refuses %s, and makes no account", async (_, headers, code, message) => {
    const auth = instance(accessGate(db, turnstile().verify));
    const email = address();
    const response = await auth.handler(
      signUpRequest(email, { "x-turnstile-token": "token", ...headers }),
    );
    expect(response.status).toBe(400);
    expect(await refusal(response)).toStrictEqual({ code, message });
    expect(await accountFor(email)).toBeUndefined();
  });

  it("refuses a revoked code as it refuses one nobody made", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code, { revokedAt: nowSeconds() });
    const response = await auth.handler(
      signUpRequest(address(), {
        "x-invite-code": code,
        "x-turnstile-token": "token",
      }),
    );
    expect(await refusal(response)).toMatchObject({ code: "INVITE_INVALID" });
  });

  it("refuses a used code the second time, in the words of an invalid one", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const headers = { "x-invite-code": code, "x-turnstile-token": "token" };
    const first = await auth.handler(signUpRequest(address(), headers));
    expect(first.status).toBe(200);
    const second = address();
    const response = await auth.handler(signUpRequest(second, headers));
    expect(await refusal(response)).toStrictEqual({
      code: "INVITE_INVALID",
      message: INVITE_COPY.invalid,
    });
    expect(await accountFor(second)).toBeUndefined();
  });

  it("does not spend a code on an address that already has an account, and answers alike", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const first = await freshCode();
    await seedCode(first);
    const email = address();
    await auth.handler(
      signUpRequest(email, {
        "x-invite-code": first,
        "x-turnstile-token": "t",
      }),
    );
    const second = await freshCode();
    const secondId = await seedCode(second);
    const again = await auth.handler(
      signUpRequest(email, {
        "x-invite-code": second,
        "x-turnstile-token": "t",
      }),
    );
    expect(again.status).toBe(200);
    const spent = await db
      .select()
      .from(inviteRedemptions)
      .where(eq(inviteRedemptions.codeId, secondId));
    expect(spent).toStrictEqual([]);
  });

  it("asks Turnstile first, with the visitor's address and the host, and refuses as NOT SENT", async () => {
    const { attempts, verify } = turnstile(false);
    const auth = instance(accessGate(db, verify));
    const email = address();
    const response = await auth.handler(
      signUpRequest(email, {
        "x-turnstile-token": "token",
        "cf-connecting-ip": "203.0.113.9",
      }),
    );
    expect(response.status).toBe(403);
    expect(await refusal(response)).toStrictEqual({
      code: "TURNSTILE_REFUSED",
      message: TURNSTILE_REFUSED,
    });
    expect(attempts).toStrictEqual([
      {
        token: "token",
        remoteIp: "203.0.113.9",
        hostname: "localhost",
        action: "sign-up",
      },
    ]);
    expect(await accountFor(email)).toBeUndefined();
  });

  it("sends no token as none", async () => {
    const { attempts, verify } = turnstile(false);
    const auth = instance(accessGate(db, verify));
    await auth.handler(signUpRequest(address(), {}));
    expect(attempts).toMatchObject([{ token: undefined, remoteIp: undefined }]);
  });

  it("leaves sign-in alone: no Turnstile and no code", async () => {
    const { attempts, verify } = turnstile(false);
    const auth = instance(accessGate(db, verify));
    const request = new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({ email: address(), password: PASSWORD }),
    });
    const response = await auth.handler(request);
    expect(response.status).toBe(401);
    expect(attempts).toStrictEqual([]);
  });

  it("with invite-only off, asks for no code but still for Turnstile, and keeps no name", async () => {
    const { attempts, verify } = turnstile();
    const auth = instance({ ...accessGate(db, verify), isInviteOnly: false });
    const email = address();
    const response = await auth.handler(
      signUpRequest(email, { "x-turnstile-token": "token" }),
    );
    expect(response.status).toBe(200);
    expect(attempts).toHaveLength(1);
    const account = await accountFor(email);
    expect(account?.name).toBe("");
  });
});

function base64url(value: object): string {
  return btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
An id token Google would return — `getUserInfo` decodes, never verifies.
*/
function googleIdToken(email: string): string {
  const now = nowSeconds();
  const claims = {
    iss: "https://accounts.google.com",
    aud: "test-client",
    // One Google account per address, as Google has it: a second round
    // trip for the same address is the same Google account signing in.
    sub: `google-${email}`,
    email,
    email_verified: true,
    name: "Maya Runner",
    picture: "https://lh3.example.test/maya.jpg",
    iat: now,
    exp: now + 3600,
  };
  return `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url(claims)}.sig`;
}

/**
 * Google's way in, through Better Auth's real start and callback: the
 * token endpoint is the only thing stubbed.
 */
async function googleRoundTrip(
  auth: ReturnType<typeof instance>,
  email: string,
  body: Record<string, unknown>,
  {
    headers = {},
    cf = {},
  }: { headers?: Record<string, string>; cf?: Partial<Placed> } = {},
): Promise<{ started: Response; landing?: URL }> {
  const started = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/social`, {
      cf,
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-birth-date": ADULT,
        ...headers,
      },
      body: JSON.stringify({
        provider: "google",
        callbackURL: "/",
        errorCallbackURL: "/auth/signup",
        ...body,
      }),
    }),
  );
  if (started.status !== 200) return { started };
  const consent = z.object({ url: z.string() }).parse(await started.json());
  const state = new URL(consent.url).searchParams.get("state") ?? "";
  const cookie = started.headers
    .getSetCookie()
    .map((line) => line.split(";", 1)[0])
    .join("; ");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    // Everything Google could send, a refresh token included, though
    // online access is never given one: what is kept of it is asserted
    // under "Google's tokens".
    Response.json({
      access_token: "google-access-token",
      refresh_token: "google-refresh-token",
      id_token: googleIdToken(email),
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token_expires_in: 7200,
    }),
  );
  const callback = await auth.handler(
    new Request(
      `${ORIGIN}/api/auth/callback/google?code=granted&state=${encodeURIComponent(state)}`,
      { cf, headers: { cookie } },
    ),
  );
  return {
    started,
    landing: new URL(callback.headers.get("location") ?? "", ORIGIN),
  };
}

describe("Google for an address that already has an email account", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is refused as not linked, signs nobody in and adds no Google login", async () => {
    const auth = instance(OPEN_ACCESS);
    const email = address();
    const signedUp = await auth.handler(signUpRequest(email, {}));
    expect(signedUp.status).toBe(200);
    // Confirmed, so Better Auth's default would link it.
    await db
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.email, email));
    const owner = await accountFor(email);

    const { started, landing } = await googleRoundTrip(auth, email, {
      errorCallbackURL: "/auth/login",
    });

    expect(started.status).toBe(200);
    expect(landing?.pathname).toBe("/auth/login");
    expect(landing?.searchParams.get("error")).toBe("account_not_linked");
    const ownerId = owner?.id ?? "";
    expect(
      await db.select().from(session).where(eq(session.userId, ownerId)),
    ).toStrictEqual([]);
    const logins = await db
      .select({ providerId: authAccount.providerId })
      .from(authAccount)
      .where(eq(authAccount.userId, ownerId));
    expect(logins).toStrictEqual([{ providerId: "credential" }]);
  });
});

describe("Google sign-up through the gate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carries a checked code through the round trip and spends it on the new account", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    const codeId = await seedCode(code);
    const email = address();
    const { landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-invite-code": code, "x-turnstile-token": "token" } },
    );
    expect(landing?.pathname).toBe("/");
    const account = await accountFor(email);
    // Google's profile name and picture are not kept: a runner is their
    // handle.
    expect(account?.name).toBe("");
    expect(account?.image).toBeNull();
    const [spent] = await db
      .select({ userId: inviteRedemptions.userId })
      .from(inviteRedemptions)
      .where(eq(inviteRedemptions.codeId, codeId));
    expect(spent?.userId).toBe(account?.id);
  });

  it("signs an existing account in from Au2 with no code", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-invite-code": code, "x-turnstile-token": "token" } },
    );
    vi.restoreAllMocks();
    const { started, landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-turnstile-token": "token", "x-birth-date": "" } },
    );
    expect(started.status).toBe(200);
    expect(landing?.pathname).toBe("/");
    expect(landing?.searchParams.get("error")).toBeNull();
  });

  it("refuses a new account from Au2 with no code, after the round trip, and makes none", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const email = address();
    const { started, landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-turnstile-token": "token" } },
    );
    expect(started.status).toBe(200);
    expect(landing?.pathname).toBe("/auth/signup");
    expect(landing?.searchParams.get("error")).toBe("INVITE_MISSING");
    expect(await accountFor(email)).toBeUndefined();
  });

  it("refuses before the redirect when the code is refused", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const { started } = await googleRoundTrip(
      auth,
      address(),
      { requestSignUp: true },
      {
        headers: {
          "x-invite-code": "DIAL-ZZZZ-ZZZZ",
          "x-turnstile-token": "token",
        },
      },
    );
    expect(started.status).toBe(400);
    expect(await refusal(started)).toMatchObject({ code: "INVITE_INVALID" });
  });

  it("refuses before the redirect when Turnstile refuses", async () => {
    const auth = instance(accessGate(db, turnstile(false).verify));
    const code = await freshCode();
    await seedCode(code);
    const { started } = await googleRoundTrip(
      auth,
      address(),
      { requestSignUp: true },
      { headers: { "x-invite-code": code } },
    );
    expect(started.status).toBe(403);
  });

  it("makes no account from the log-in page, where nothing asked to sign up", async () => {
    const { attempts, verify } = turnstile();
    const auth = instance(accessGate(db, verify));
    const email = address();
    const { landing } = await googleRoundTrip(auth, email, {
      errorCallbackURL: "/auth/login",
    });
    expect(landing?.pathname).toBe("/auth/login");
    expect(landing?.searchParams.get("error")).toBe("signup_disabled");
    expect(await accountFor(email)).toBeUndefined();
    // Signing in with Google is not signing up: no Turnstile, no code.
    expect(attempts).toStrictEqual([]);
  });

  it("refuses to make an account when the create hook finds no code", async () => {
    // The last word: whatever admitted the request, an account made with
    // invite-only on and no code to spend is refused, and nothing claimed.
    const claims: unknown[] = [];
    const create = claimInvite({
      isInviteOnly: true,
      checksAge: false,
      signUpPlacement: "none-in-tests",
      passesTurnstile: () => Promise.resolve(true),
      standing: () => Promise.resolve("open"),
      claim: (claim) => {
        claims.push(claim);
        return Promise.resolve("redeemed");
      },
      isClosedAddress: () => Promise.resolve(false),
      confirm: () => Promise.resolve(),
    });
    await expect(
      create({ email: address() }, { path: "/sign-up/email" }),
    ).rejects.toMatchObject({ body: { code: "INVITE_MISSING" } });
    expect(claims).toStrictEqual([]);
  });

  it("refuses to make an account when the claim itself is refused", async () => {
    const create = claimInvite({
      isInviteOnly: true,
      checksAge: false,
      signUpPlacement: "none-in-tests",
      passesTurnstile: () => Promise.resolve(true),
      standing: () => Promise.resolve("open"),
      claim: () => Promise.resolve("used"),
      isClosedAddress: () => Promise.resolve(false),
      confirm: () => Promise.resolve(),
    });
    await expect(
      create(
        { email: address() },
        {
          path: "/sign-up/email",
          headers: new Headers({ "x-invite-code": "DIAL-ABCD-EFGH" }),
        },
      ),
    ).rejects.toMatchObject({ body: { code: "INVITE_INVALID" } });
  });

  it("treats a missing request context as no header code, not a thrown error", async () => {
    // `codeForCreate`'s `context?.path` and `state.data?.serverContext` are
    // both optional chains a real Better Auth call site can hit with a null
    // context or a state that fails to parse — `getOAuthState` is stubbed so
    // the test controls that shape rather than depending on Better Auth's
    // own behaviour outside a real OAuth round trip.
    const stateSpy = vi
      .spyOn(betterAuthApi, "getOAuthState")
      // No OAuth state at all: what Better Auth answers outside a round trip.
      .mockResolvedValueOnce(NO_CONTEXT);
    try {
      const create = claimInvite({
        isInviteOnly: true,
        checksAge: false,
        signUpPlacement: "none-in-tests",
        passesTurnstile: () => Promise.resolve(true),
        standing: () => Promise.resolve("open"),
        claim: () => Promise.resolve("redeemed"),
        isClosedAddress: () => Promise.resolve(false),
        confirm: () => Promise.resolve(),
      });
      await expect(
        create({ email: address() }, NO_CONTEXT),
      ).rejects.toMatchObject({
        body: { code: "INVITE_MISSING" },
      });
    } finally {
      stateSpy.mockRestore();
    }
  });
});

/**
 * The runner's Google account row: its link to Google, and the names of
 * the token columns that hold anything — which should be none.
 */
async function googleGrantFor(email: string) {
  const [row] = await db
    .select({
      accountId: authAccount.accountId,
      accessToken: authAccount.accessToken,
      refreshToken: authAccount.refreshToken,
      idToken: authAccount.idToken,
      accessTokenExpiresAt: authAccount.accessTokenExpiresAt,
      refreshTokenExpiresAt: authAccount.refreshTokenExpiresAt,
    })
    .from(authAccount)
    .innerJoin(user, eq(user.id, authAccount.userId))
    .where(and(eq(user.email, email), eq(authAccount.providerId, "google")));
  if (row === undefined) return;
  const { accountId, ...tokens } = row;
  const held = Object.entries(tokens)
    .filter(([, value]) => value !== null)
    .map(([column]) => column);
  return { accountId, held };
}

describe("Google's tokens (legal C4)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps none of them on sign-up, or on a later sign-in, which still works", async () => {
    // Google's OAuth 2.0 Policies: delete the tokens you do not need. The
    // callback has used them by the time the row is written, and nothing
    // reads them after; the link to Google is the account id alone.
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-invite-code": code, "x-turnstile-token": "token" } },
    );
    const created = await googleGrantFor(email);
    expect(created?.accountId).toMatch(/\S/u);
    expect(created?.held).toStrictEqual([]);

    vi.restoreAllMocks();
    // A sign-in refreshes the row's tokens from the new grant: still none.
    const { landing } = await googleRoundTrip(auth, email, {
      errorCallbackURL: "/auth/login",
    });
    expect(landing?.pathname).toBe("/");
    expect(landing?.searchParams.get("error")).toBeNull();
    expect(await googleGrantFor(email)).toStrictEqual(created);
  });
});

/**
 * The blocked states (owner, 2026-10-18): no new account from Mississippi
 * or Tennessee, by email or Google; an account that exists still signs in.
 */
describe("the region gate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["Mississippi", MISSISSIPPI],
    ["Tennessee", TENNESSEE],
  ])(
    "refuses an email sign-up from %s before Turnstile, and makes no account",
    async (_, cf) => {
      const { attempts, verify } = turnstile();
      const auth = instance(accessGate(db, verify));
      const code = await freshCode();
      await seedCode(code);
      const email = address();
      const response = await auth.handler(
        signUpRequest(
          email,
          { "x-invite-code": code, "x-turnstile-token": "token" },
          { cf },
        ),
      );
      expect(response.status).toBe(403);
      expect(await refusal(response)).toStrictEqual({
        code: REGION_BLOCKED_CODE,
        message: regionBlockedCopy(),
      });
      expect(attempts).toStrictEqual([]);
      expect(await accountFor(email)).toBeUndefined();
      // The code is not spent: it still opens an account from elsewhere.
      const retry = signUpRequest(
        address(),
        { "x-invite-code": code, "x-turnstile-token": "token" },
        { cf: OREGON },
      );
      const retried = await auth.handler(retry);
      expect(retried.status).toBe(200);
    },
  );

  it("refuses a new Google account from Tennessee on the callback, and makes none", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    const { started, landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      {
        headers: { "x-invite-code": code, "x-turnstile-token": "token" },
        cf: TENNESSEE,
      },
    );
    expect(started.status).toBe(200);
    expect(landing?.pathname).toBe("/auth/signup");
    expect(landing?.searchParams.get("error")).toBe(REGION_BLOCKED_CODE);
    expect(await accountFor(email)).toBeUndefined();
  });

  it("makes a Google account from another state", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    const { landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      {
        headers: { "x-invite-code": code, "x-turnstile-token": "token" },
        cf: OREGON,
      },
    );
    expect(landing?.pathname).toBe("/");
    expect(await accountFor(email)).toBeDefined();
  });

  it("signs an existing account in with Google from Au2 in Mississippi", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-invite-code": code, "x-turnstile-token": "token" } },
    );
    vi.restoreAllMocks();
    const { started, landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-turnstile-token": "token" }, cf: MISSISSIPPI },
    );
    expect(started.status).toBe(200);
    expect(landing?.pathname).toBe("/");
    expect(landing?.searchParams.get("error")).toBeNull();
  });

  it("signs an existing account in with a password from Tennessee", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = address();
    await auth.handler(
      signUpRequest(email, {
        "x-invite-code": code,
        "x-turnstile-token": "token",
      }),
    );
    await db
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.email, email));
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        cf: TENNESSEE,
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ email, password: PASSWORD }),
      }),
    );
    expect(response.status).toBe(200);
  });
});

/**
The shape of a sign-up's answer: its keys and the types of its values.
*/
async function shapeOf(response: Response) {
  const body = z
    .object({ token: z.null(), user: z.record(z.string(), z.unknown()) })
    .parse(await response.json());
  return Object.entries(body.user)
    .map(([key, value]) => `${key}:${typeof value}`)
    .toSorted((a, b) => a.localeCompare(b));
}

/**
 * SA-L09 (owner, 2026-11-16): an address an operator closed, kept after
 * its account was purged, makes no account. The email form answers it as
 * it answers a registered address; Google says so on Au2. A test key, not
 * a deployed one.
 */
describe("a closed address", () => {
  const KEY = "closed-address-test-key";

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function closed(): Promise<string> {
    const email = address();
    await db
      .insert(closedAddresses)
      .values(await closedAddressRows(KEY, [email], nowSeconds()));
    return email;
  }

  it("answers the email form as a new address is answered, makes no account, sends nothing and spends no code", async () => {
    const mail = recordingMail();
    const auth = instance(
      accessGate(db, turnstile().verify, undefined, KEY),
      mail,
    );
    const code = await freshCode();
    const codeId = await seedCode(code);
    const headers = { "x-invite-code": code, "x-turnstile-token": "t" };
    const email = await closed();

    const response = await auth.handler(signUpRequest(email, headers));

    expect(response.status).toBe(200);
    expect(await accountFor(email)).toBeUndefined();
    expect(mail.calls).toStrictEqual([]);
    const spent = await db
      .select()
      .from(inviteRedemptions)
      .where(eq(inviteRedemptions.codeId, codeId));
    expect(spent).toStrictEqual([]);
    // The same code then makes a new address's account, whose answer has
    // the closed address's shape.
    const fresh = await auth.handler(signUpRequest(address(), headers));
    expect(fresh.status).toBe(200);
    expect(await shapeOf(response)).toStrictEqual(await shapeOf(fresh));
  });

  it("refuses Google on the callback with its code, and makes no account", async () => {
    const auth = instance(accessGate(db, turnstile().verify, undefined, KEY));
    const code = await freshCode();
    await seedCode(code);
    const email = await closed();

    const { landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-invite-code": code, "x-turnstile-token": "token" } },
    );

    expect(landing?.pathname).toBe("/auth/signup");
    expect(landing?.searchParams.get("error")).toBe(ADDRESS_CLOSED_CODE);
    expect(await accountFor(email)).toBeUndefined();
  });

  it("refuses nobody when the gate has no key", async () => {
    const auth = instance(accessGate(db, turnstile().verify));
    const code = await freshCode();
    await seedCode(code);
    const email = await closed();

    const response = await auth.handler(
      signUpRequest(email, { "x-invite-code": code, "x-turnstile-token": "t" }),
    );

    expect(response.status).toBe(200);
    expect(await accountFor(email)).toBeDefined();
  });

  it("makes another address's account under the key", async () => {
    const auth = instance(accessGate(db, turnstile().verify, undefined, KEY));
    const code = await freshCode();
    await seedCode(code);
    await closed();
    const email = address();

    await auth.handler(
      signUpRequest(email, { "x-invite-code": code, "x-turnstile-token": "t" }),
    );

    expect(await accountFor(email)).toBeDefined();
  });
});

/**
Google's state as the callback reads it back, carrying this code.
*/
const stateWith = (inviteCode: string) => ({
  callbackURL: "/",
  codeVerifier: "verifier",
  expiresAt: 0,
  serverContext: { inviteCode },
});

describe("a code carried through Google's state", () => {
  const codes: string[] = [];
  const gate: AccessGate = {
    isInviteOnly: true,
    checksAge: false,
    passesTurnstile: () => Promise.resolve(true),
    standing: () => Promise.resolve("open"),
    signUpPlacement: "none-in-tests",
    claim: ({ code }) => {
      codes.push(code);
      return Promise.resolve("redeemed");
    },
    isClosedAddress: () => Promise.resolve(false),
    confirm: () => Promise.resolve(),
  };

  it("is read back at the longest a typed code is, and a longer one is no code", async () => {
    const longest = "A".repeat(INVITE_TYPED_MAX);
    const stateSpy = vi
      .spyOn(betterAuthApi, "getOAuthState")
      .mockResolvedValueOnce(stateWith(longest))
      .mockResolvedValueOnce(stateWith(`${longest}A`));
    try {
      const create = claimInvite(gate);
      await create({ email: address() }, NO_CONTEXT);
      expect(codes).toStrictEqual([longest]);
      await expect(
        create({ email: address() }, NO_CONTEXT),
      ).rejects.toMatchObject({ body: { code: "INVITE_MISSING" } });
      expect(codes).toStrictEqual([longest]);
    } finally {
      stateSpy.mockRestore();
    }
  });
});

describe("signUpKind", () => {
  it('names the email form\'s request "email", not just non-undefined', () => {
    expect(signUpKind("/sign-up/email", {})).toBe("email");
  });

  it("only treats a social attempt as one on the social path", () => {
    // isSocial gates on the path, not on the body alone: a request that
    // asks to sign up from a different path must not read as Google's.
    expect(
      signUpKind("/sign-in/email", { requestSignUp: true }),
    ).toBeUndefined();
  });

  it("reads a social body that is not the app's press as no sign-up", () => {
    expect(signUpKind("/sign-in/social", { requestSignUp: true })).toBe(
      "google",
    );
    expect(
      signUpKind("/sign-in/social", { requestSignUp: "yes" }),
    ).toBeUndefined();
    expect(signUpKind("/sign-in/social", "requestSignUp")).toBeUndefined();
  });
});

describe("admitSignUp", () => {
  it("carries Google's OAuth state only for a Google sign-up attempt", async () => {
    const contextSpy = vi
      .spyOn(betterAuthApi, "addOAuthServerContext")
      .mockResolvedValue(undefined);
    try {
      const gate: AccessGate = {
        isInviteOnly: true,
        checksAge: false,
        signUpPlacement: "none-in-tests",
        passesTurnstile: () => Promise.resolve(true),
        standing: () => Promise.resolve("open"),
        claim: () => Promise.resolve("redeemed"),
        isClosedAddress: () => Promise.resolve(false),
        confirm: () => Promise.resolve(),
      };
      await admitSignUp(gate, {
        path: "/sign-up/email",
        headers: new Headers({ "x-invite-code": "DIAL-ABCD-EFGH" }),
      });
      expect(contextSpy).not.toHaveBeenCalled();
    } finally {
      contextSpy.mockRestore();
    }
  });
});

describe("admitSignUp without a code", () => {
  const standings: string[] = [];
  const gate: AccessGate = {
    isInviteOnly: true,
    checksAge: false,
    signUpPlacement: "none-in-tests",
    passesTurnstile: () => Promise.resolve(true),
    standing: (code) => {
      standings.push(code);
      return Promise.resolve("open");
    },
    claim: () => Promise.resolve("redeemed"),
    isClosedAddress: () => Promise.resolve(false),
    confirm: () => Promise.resolve(),
  };
  const google = { path: "/sign-in/social", body: { requestSignUp: true } };

  it("lets Google from Au2 through with none, asking nothing of it", async () => {
    await expect(admitSignUp(gate, google)).resolves.toBeUndefined();
    expect(standings).toStrictEqual([]);
  });

  it("still refuses an email sign-up with none, before Better Auth", async () => {
    await expect(
      admitSignUp(gate, { path: "/sign-up/email" }),
    ).rejects.toMatchObject({ body: { code: "INVITE_MISSING" } });
  });

  it("still refuses Google a code of the wrong shape, before the redirect", async () => {
    await expect(
      admitSignUp(gate, {
        ...google,
        headers: new Headers({ "x-invite-code": "hello" }),
      }),
    ).rejects.toMatchObject({ body: { code: "INVITE_INVALID" } });
    expect(standings).toStrictEqual([]);
  });

  it("answers a spent code as an invalid one", async () => {
    await expect(
      admitSignUp(
        { ...gate, standing: () => Promise.resolve("used") },
        {
          path: "/sign-up/email",
          headers: new Headers({ "x-invite-code": "DIAL-ABCD-EFGH" }),
        },
      ),
    ).rejects.toMatchObject({
      body: { code: "INVITE_INVALID", message: INVITE_COPY.invalid },
    });
  });
});

/**
An email sign-up with a fresh code, Turnstile passing, and these headers on top.
*/
async function emailSignUp(
  access: AccessGate,
  headers: Record<string, string>,
) {
  const code = await freshCode();
  await seedCode(code);
  const email = address();
  const response = await instance(access).handler(
    signUpRequest(email, {
      "x-invite-code": code,
      "x-turnstile-token": "token",
      ...headers,
    }),
  );
  return { response, email };
}

/**
 * The age gate (design 134, D-114): asked on both ways in, refused on the
 * server, held by a cookie for a day, and never kept.
 */
describe("the age gate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const UNDER_AGE = `${String(new Date().getUTCFullYear() - 10)}-01-01`;

  it("refuses an email sign-up with no date, and makes no account", async () => {
    const { response, email } = await emailSignUp(
      accessGate(db, turnstile().verify),
      { "x-birth-date": "" },
    );
    expect(response.status).toBe(400);
    expect(await refusal(response)).toEqual({
      code: "AGE_MISSING",
      message: "Enter your date of birth.",
    });
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(await accountFor(email)).toBeUndefined();
  });

  it("refuses a date that is not one as it refuses none: the form said which", async () => {
    const { response } = await emailSignUp(accessGate(db, turnstile().verify), {
      "x-birth-date": "1899-12-31",
    });
    expect(await refusal(response)).toEqual({
      code: "AGE_MISSING",
      message: "Enter your date of birth.",
    });
  });

  it("refuses someone under 18, sets the day-long cookie, and makes no account", async () => {
    const { response, email } = await emailSignUp(
      accessGate(db, turnstile().verify),
      { "x-birth-date": UNDER_AGE },
    );
    expect(response.status).toBe(403);
    expect(await refusal(response)).toEqual({
      code: "AGE_REFUSED",
      message: "dialed.run is for runners 18 and over.",
    });
    expect(response.headers.getSetCookie()).toEqual([
      "__Host-dialed_age_refused=1; Max-Age=86400; Path=/; HttpOnly; Secure; SameSite=Lax",
    ]);
    expect(await accountFor(email)).toBeUndefined();
  });

  it("refuses a browser it refused in the last day, whatever date it sends now", async () => {
    const { response, email } = await emailSignUp(
      accessGate(db, turnstile().verify),
      { cookie: "theme=dark; __Host-dialed_age_refused=1" },
    );
    expect(response.status).toBe(403);
    expect(await refusal(response)).toMatchObject({ code: "AGE_REFUSED" });
    expect(await accountFor(email)).toBeUndefined();
  });

  it("reads only its own cookie, not one whose name merely ends the same", async () => {
    const { response, email } = await emailSignUp(
      accessGate(db, turnstile().verify),
      { cookie: "not___Host-dialed_age_refused=1" },
    );
    expect(response.status).toBe(200);
    expect(await accountFor(email)).toBeDefined();
  });

  it("reads only the __Host- name, which no other host can set (SA-M35)", async () => {
    const { response, email } = await emailSignUp(
      accessGate(db, turnstile().verify),
      { cookie: "dialed_age_refused=1" },
    );
    expect(response.status).toBe(200);
    expect(await accountFor(email)).toBeDefined();
  });

  it("still asks with invite-only off", async () => {
    const { response } = await emailSignUp(
      { ...accessGate(db, turnstile().verify), isInviteOnly: false },
      { "x-birth-date": UNDER_AGE },
    );
    expect(response.status).toBe(403);
  });

  it("asks nothing when the gate does not check age", async () => {
    const { response, email } = await emailSignUp(
      { ...accessGate(db, turnstile().verify), checksAge: false },
      { "x-birth-date": "" },
    );
    expect(response.status).toBe(200);
    expect(await accountFor(email)).toBeDefined();
  });

  it("refuses Google under 18 before the redirect, with the cookie", async () => {
    const code = await freshCode();
    await seedCode(code);
    const auth = instance(accessGate(db, turnstile().verify));
    const { started } = await googleRoundTrip(
      auth,
      address(),
      { requestSignUp: true },
      {
        headers: {
          "x-invite-code": code,
          "x-turnstile-token": "token",
          "x-birth-date": UNDER_AGE,
        },
      },
    );
    expect(started.status).toBe(403);
    expect(await refusal(started)).toMatchObject({ code: "AGE_REFUSED" });
    expect(started.headers.getSetCookie()[0]).toMatch(
      /^__Host-dialed_age_refused=1;/u,
    );
  });

  it("refuses a new Google account made with no date, after the round trip, and spends no code", async () => {
    const code = await freshCode();
    const codeId = await seedCode(code);
    const email = address();
    const auth = instance(accessGate(db, turnstile().verify));
    const { landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      {
        headers: {
          "x-invite-code": code,
          "x-turnstile-token": "token",
          "x-birth-date": "",
        },
      },
    );
    expect(landing?.pathname).toBe("/auth/signup");
    expect(landing?.searchParams.get("error")).toBe("AGE_MISSING");
    expect(await accountFor(email)).toBeUndefined();
    const spent = await db
      .select()
      .from(inviteRedemptions)
      .where(eq(inviteRedemptions.codeId, codeId));
    expect(spent).toEqual([]);
  });

  it("refuses that account with invite-only off too", async () => {
    const email = address();
    const auth = instance({
      ...accessGate(db, turnstile().verify),
      isInviteOnly: false,
    });
    const { landing } = await googleRoundTrip(
      auth,
      email,
      { requestSignUp: true },
      { headers: { "x-turnstile-token": "token", "x-birth-date": "" } },
    );
    expect(landing?.searchParams.get("error")).toBe("AGE_MISSING");
    expect(await accountFor(email)).toBeUndefined();
  });

  it("refuses an account made outside a request when the gate checks age", async () => {
    const create = claimInvite({
      ...accessGate(db, turnstile().verify),
      isInviteOnly: false,
    });
    // A request's scope, placed nowhere, with no Better Auth context: the
    // age is what refuses it. Outside any scope, placement refuses first.
    await expect(
      inPlacement(new Request(ORIGIN), () =>
        create({ email: address() }, NO_CONTEXT),
      ),
    ).rejects.toMatchObject({ body: { code: "AGE_MISSING" } });
    await expect(create({ email: address() }, NO_CONTEXT)).rejects.toThrow(
      "A sign-up ran outside a placed request",
    );
    await expect(
      claimInvite(OPEN_ACCESS)({ email: "a@example.test" }, NO_CONTEXT),
    ).resolves.toEqual({ data: { email: "a@example.test", name: "" } });
  });
});

/**
An email sign-up's request, as the before-hook reads it, with no headers at all when none are given.
*/
function emailHook(headers?: Record<string, string>): HookRequest {
  return headers === undefined
    ? { path: "/sign-up/email" }
    : { path: "/sign-up/email", headers: new Headers(headers) };
}

/**
A Google attempt from Au2, as the before-hook reads it.
*/
function googleHook(headers: Record<string, string>): HookRequest {
  return {
    path: "/sign-in/social",
    body: { requestSignUp: true },
    headers: new Headers(headers),
  };
}

/**
 * The age half of `admitSignUp` called directly, outside any request:
 * what it reads from the headers, and when it touches Google's state.
 */
describe("admitSignUp's age check", () => {
  const ageGate: AccessGate = {
    ...OPEN_ACCESS,
    checksAge: true,
  };
  const email = emailHook;
  const google = googleHook;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("refuses a request with no headers at all as a missing date", async () => {
    await expect(admitSignUp(ageGate, email())).rejects.toMatchObject({
      body: { code: "AGE_MISSING", message: "Enter your date of birth." },
    });
  });

  it("lets a Google attempt with no headers at all through, as with no date", async () => {
    await expect(
      admitSignUp(ageGate, {
        path: "/sign-in/social",
        body: { requestSignUp: true },
      }),
    ).resolves.toBeUndefined();
  });

  it("refuses on the cookie alone, before reading any date", async () => {
    await expect(
      admitSignUp(ageGate, google({ cookie: "__Host-dialed_age_refused=1" })),
    ).rejects.toMatchObject({ body: { code: "AGE_REFUSED" } });
  });

  it("admits an adult's email sign-up without touching Google's state", async () => {
    const contextSpy = vi.spyOn(betterAuthApi, "addOAuthServerContext");
    await expect(
      admitSignUp(ageGate, email({ "x-birth-date": "1990-04-21" })),
    ).resolves.toBeUndefined();
    expect(contextSpy).not.toHaveBeenCalled();
  });

  it("marks an adult's Google attempt as checked, for the create hook", async () => {
    const contextSpy = vi
      .spyOn(betterAuthApi, "addOAuthServerContext")
      .mockResolvedValue(undefined);
    await admitSignUp(ageGate, google({ "x-birth-date": "1990-04-21" }));
    expect(contextSpy).toHaveBeenCalledExactlyOnceWith({ ageChecked: true });
  });
});

/**
Google's state as the callback reads it back, carrying this server context.
*/
const stateMarked = (serverContext: Record<string, unknown>) => ({
  callbackURL: "/",
  codeVerifier: "verifier",
  expiresAt: 0,
  serverContext,
});

describe("the create hook's age check on Google's callback", () => {
  const callback: HookRequest = { path: "/callback/google" };
  const create = (user: Parameters<ReturnType<typeof claimInvite>>[0]) =>
    claimInvite({ ...OPEN_ACCESS, checksAge: true })(user, callback);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("makes the account when the state carries the before-hook's mark", async () => {
    vi.spyOn(betterAuthApi, "getOAuthState").mockResolvedValueOnce(
      stateMarked({ ageChecked: true }),
    );
    await expect(
      create({ email: "marked@example.test" }),
    ).resolves.toMatchObject({
      data: { email: "marked@example.test", name: "" },
    });
  });

  it("refuses as a missing date when the state carries no mark", async () => {
    vi.spyOn(betterAuthApi, "getOAuthState").mockResolvedValueOnce(
      stateMarked({}),
    );
    await expect(
      create({ email: "unmarked@example.test" }),
    ).rejects.toMatchObject({ body: { code: "AGE_MISSING" } });
  });
});
