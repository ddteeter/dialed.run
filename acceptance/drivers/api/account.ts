/**
 * A spec's runner as an account: made through Better Auth's real sign-up
 * with the production access gate, confirmed through the link the
 * confirm email carries, and given a handle the way O0 claims one.
 *
 * What it fakes, because the pool cannot reach them: Turnstile (passes),
 * the breached-password screen (clean) and the handle screen (clear).
 * The other ports act as the signed-up runner's id, so they prove no gate
 * (design 282, the P0 tier's limits); the session port (`./session`) signs
 * in for real, through `auth`.
 *
 * Deep imports (design 282's debt, one file): `createAuth`
 * (`src/modules/auth/create-auth.ts:304`), `createInviteCode`
 * (`src/modules/account/access/invites.ts:432`), `claimUsername`
 * (`src/modules/account/handles/username.ts:441`) and `confirmEmail`
 * (`src/modules/account/verification/verification.ts:414`), the last two
 * dropped from their doors by 261's C2 since no source file imports them.
 * All clear at P1's `ops.ts`.
 */
import { env, primaryCoreDb } from "../../../src/env";
import { usernameInput } from "../../../src/lib/contracts";
import { ACCESS_HEADERS } from "../../../src/lib/contracts/access";
import { BIRTH_DATE_HEADER } from "../../../src/lib/contracts/age";
import { newUlid } from "../../../src/lib/ids";
import { accessGate } from "../../../src/modules/account/access";
import { createInviteCode } from "../../../src/modules/account/access/invites";
import { claimUsername } from "../../../src/modules/account/handles/username";
import { authMail } from "../../../src/modules/account/verification";
import { confirmEmail } from "../../../src/modules/account/verification/verification";
import { stillWorkingTokens } from "../../../src/modules/auth/api-tokens/recovery";
import { createAuth } from "../../../src/modules/auth/create-auth";
import { purgePublicPagesFor } from "../../../src/modules/ops/public-web";
import { madeUpHandle } from "./handle";

export interface Account {
  readonly userId: string;
  readonly handle: string;
  readonly email: string;
  readonly password: string;
  /**
  The web's auth instance the account was made on.
  */
  readonly auth: ReturnType<typeof createAuth>;
}

/**
Not a secret: a throwaway account in a throwaway isolate.
*/
const PASSWORD = ["acceptance", "spec", "runner"].join("-");

/**
An adult's date, as Au2 sends it.
*/
const BIRTH_DATE = "1990-04-21";

/**
 * What a report would have sent to Sentry: here it fails the spec, since
 * nothing on the sign-up path should fail quietly in a spec's account.
 */
function failLoudly(error: unknown): never {
  throw error;
}

/**
 * The confirm token in the one confirm email the sign-up sent. The plain
 * text bracket-wraps each link (`[https://…]`), so a link ends at a `]`.
 */
function confirmTokenIn(texts: readonly string[]): string {
  const link = texts
    .flatMap(
      (text) =>
        /https?:\/\/[^\s\]]+\/account\/verify\?[^\s\]]+/u.exec(text) ?? [],
    )
    .at(0);
  const token =
    link === undefined
      ? undefined
      : (new URL(link).searchParams.get("token") ?? undefined);
  if (token === undefined) throw new Error("the sign-up sent no confirm link");
  return token;
}

export async function signUp(): Promise<Account> {
  const db = primaryCoreDb();
  const sent: string[] = [];
  const sends: Promise<unknown>[] = [];
  const auth = createAuth({
    db,
    secret: env.BETTER_AUTH_SECRET,
    background: (work) => {
      sends.push(work);
    },
    baseUrl: env.BETTER_AUTH_URL,
    passwordScreen: {
      verdict: () => Promise.resolve("clean"),
      report: failLoudly,
    },
    mail: authMail(
      db,
      () => ({
        send: (message) => {
          sent.push(message.text ?? "");
          return Promise.resolve();
        },
        origin: env.BETTER_AUTH_URL ?? "",
        secret: undefined,
      }),
      failLoudly,
      (userId) => stillWorkingTokens(db, userId),
    ),
    // In-process, with no request to place: placed nowhere, as a test's
    // gate may be (design 370 §A4).
    access: {
      ...accessGate(db, () => Promise.resolve({ ok: true })),
      signUpPlacement: "none-in-tests",
    },
  });
  const { code } = await createInviteCode(db, {
    operatorId: "acceptance",
    label: "acceptance",
    maxUses: 1,
    idempotencyKey: newUlid(),
  });
  const handle = madeUpHandle();

  const email = `${handle}@example.test`;

  const { user } = await auth.api.signUpEmail({
    body: { name: "", email, password: PASSWORD },
    headers: new Headers({
      [ACCESS_HEADERS.inviteCode]: code,
      [ACCESS_HEADERS.turnstileToken]: "acceptance",
      [BIRTH_DATE_HEADER]: BIRTH_DATE,
    }),
  });
  await Promise.all(sends);
  const landing = await confirmEmail(db, confirmTokenIn(sent));
  if (landing.state !== "confirmed") {
    throw new Error(`the confirm link landed ${landing.state}`);
  }
  const { username } = usernameInput().parse({ username: handle });
  const claim = await claimUsername(
    db,
    user.id,
    username,
    () => Promise.resolve("clear"),
    purgePublicPagesFor(user.id),
  );
  if (claim.kind !== "claimed") {
    throw new Error(`the handle claim answered ${claim.kind}`);
  }
  return {
    userId: user.id,
    handle: claim.username,
    email,
    password: PASSWORD,
    auth,
  };
}
