import { randomInt } from "node:crypto";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { userProfiles } from "../../src/db/schema-core";
import { apiSignedInSchema } from "../../src/lib/contracts/api-v1/auth";
import { newUlid } from "../../src/lib/ids";
import { firstColumnWhere } from "../../src/lib/sql/keyed-read";
import { userIdForEmail } from "../conformance/logging-fixtures";
import { confirmLinkFor } from "./email-links";
import { admissionHeaders, ensureInviteCode } from "./invites";
import { withLocalDb } from "./local-db";
import { postServerFn } from "./server-fn";

/**
 * One fresh account for one iOS journey (#1917), made the way a runner
 * makes one: sign up, confirm the address, claim a handle, sign in. Every
 * step but the link's secret goes through the Worker's own endpoints, so
 * nothing test-only is added to it and no session is minted here. The
 * order is `acceptance/drivers/api/account.ts`'s.
 */

const ACCOUNT_FUNCTIONS = "src/modules/account/functions.ts";

/**
 * How long one call may take. Generous, because a dev server compiles a
 * route's modules on its first request.
 */
const CALL_MS = 60_000;

/**
 * The step an account can be left without, for a journey about the gate
 * that asks for it: the address confirmed, or the handle claimed.
 */
const stopAtSchema = z.enum(["unconfirmed", "no-handle"]);
type StopAt = z.infer<typeof stopAtSchema>;

export const accountRequestSchema = z.object({
  journey: z.string().regex(/^[a-z\d-]{1,40}$/u),
  stopAt: stopAtSchema.optional(),
});

export interface SeedAccount {
  readonly email: string;
  readonly password: string;
  readonly userId: string;
  /**
  Absent only on an account stopped at `no-handle`.
  */
  readonly handle: string | undefined;
  readonly token: string;
}

/**
A JSON POST to the Worker at `origin`, or a throw naming what failed.
*/
async function post(
  origin: string,
  path: string,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  const response = await fetch(new URL(path, origin), {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CALL_MS),
  });
  if (!response.ok) {
    const said = await response.text();
    throw new Error(`${path} answered ${String(response.status)}: ${said}`);
  }
  return response;
}

/**
 * The new user's id, from this checkout's database. A Worker on the port
 * that belongs to another checkout signs up into its own, which is what a
 * missing row means here.
 */
async function signedUpId(origin: string, email: string): Promise<string> {
  try {
    return await userIdForEmail(email);
  } catch (error) {
    throw new Error(
      `the Worker at ${origin} does not use this checkout's local database`,
      { cause: error },
    );
  }
}

/**
 * Opens the confirm link and presses its button: the token the link
 * carries, spent by the server function the landing calls.
 */
async function confirm(origin: string, email: string): Promise<void> {
  const link = new URL(await confirmLinkFor(email), origin);
  await postServerFn(
    origin,
    { file: ACCOUNT_FUNCTIONS, name: "confirmEmailFn" },
    { token: link.searchParams.get("token") ?? "" },
  );
}

type Credentials = Pick<SeedAccount, "email" | "password" | "userId">;

/**
 * A runner signed in to the website: `act` calls one POST server function
 * as them. It answers nothing, a refusal included, so the caller checks
 * the row the call was for.
 */
export interface RunnerSession extends Credentials {
  readonly act: (
    file: string,
    name: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
}

/**
 * Does `work` as a runner, in a web session of its own that is signed out
 * after, so the journey's account has the app's session alone.
 */
export async function asSignedIn<T>(
  origin: string,
  { email, password, userId }: Credentials,
  work: (runner: RunnerSession) => Promise<T>,
): Promise<T> {
  const signedIn = await post(origin, "/api/auth/sign-in/email", {
    email,
    password,
  });
  const cookie = signedIn.headers
    .getSetCookie()
    .map((set) => set.split(";", 1)[0] ?? "")
    .join("; ");
  try {
    return await work({
      email,
      password,
      userId,
      act: (file, name, data) =>
        postServerFn(origin, { file, name }, data, cookie),
    });
  } finally {
    await post(origin, "/api/auth/sign-out", {}, { cookie });
  }
}

/**
 * Claims a handle as O0 does. The claim answers a refusal as a value, so
 * the row is what says it landed.
 */
async function claimHandle(
  origin: string,
  credentials: Credentials,
): Promise<string> {
  // Digits alone after the underscore: the word list reads each part of a
  // handle, digits as letters too, and refuses about 1 in 600 random ends
  // of letters and digits. It holds no word this long made of digits.
  const handle = `seed_${String(randomInt(1e14, 2e14))}`;
  await asSignedIn(origin, credentials, (runner) =>
    runner.act(ACCOUNT_FUNCTIONS, "claimUsernameFn", {
      username: handle,
      shown: undefined,
      idempotencyKey: newUlid(),
    }),
  );
  const held = await withLocalDb(({ core }) =>
    firstColumnWhere(
      core,
      userProfiles,
      userProfiles.username,
      eq(userProfiles.userId, credentials.userId),
    ),
  );
  if (held !== handle) throw new Error(`the handle ${handle} was not claimed`);
  return handle;
}

/**
The bearer `/v1` sign-in hands the app, for a runner confirmed or not.
*/
async function appBearer(
  origin: string,
  credentials: Readonly<{ email: string; password: string }>,
  isConfirmed: boolean,
): Promise<string> {
  const response = await post(origin, "/v1/auth/sign-in/email", credentials);
  const { user } = apiSignedInSchema().parse(await response.json());
  if (user.emailConfirmed !== isConfirmed) {
    throw new Error(`${user.email} is ${isConfirmed ? "not " : ""}confirmed`);
  }
  const token = response.headers.get("set-auth-token");
  if (token === null) throw new Error("/v1 sign-in answered no bearer");
  return token;
}

/**
 * `<journey>-<run>-<seq>@example.com`, signed up on the Worker at
 * `origin`, confirmed, with a handle, and signed in over `/v1`; without
 * the one step `stopAt` names.
 */
export async function makeAccount(
  origin: string,
  localPart: string,
  stopAt?: StopAt,
): Promise<SeedAccount> {
  const credentials = {
    email: `${localPart}@example.com`,
    password: crypto.randomUUID(),
  };
  await ensureInviteCode();
  await post(
    origin,
    "/api/auth/sign-up/email",
    { name: "", ...credentials },
    admissionHeaders(),
  );
  const userId = await signedUpId(origin, credentials.email);
  const isConfirmed = stopAt !== "unconfirmed";
  if (isConfirmed) await confirm(origin, credentials.email);
  const handle =
    stopAt === "no-handle"
      ? undefined
      : await claimHandle(origin, { ...credentials, userId });
  const token = await appBearer(origin, credentials, isConfirmed);
  return { ...credentials, userId, handle, token };
}
