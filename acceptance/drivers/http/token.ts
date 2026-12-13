/**
 * A runner's read token, made the way Settings › API tokens makes one
 * (design 346 §Tokens): through `auth/api-tokens`' door, with the scope
 * that reads everything.
 *
 * What it fakes: no session is made (design 282's P0 limits; B4 signs in
 * over `/v1`), so the password check answers as the runner's own, and
 * the new-token email stays owed in the outbox, never sent.
 */
import { env, primaryCoreDb } from "../../../src/env";
import { newUlid } from "../../../src/lib/ids";
import { nowSeconds } from "../../../src/lib/now";
import { createApiToken } from "../../../src/modules/auth/api-tokens";

/**
What a report would have sent to Sentry fails the spec instead.
*/
function failLoudly(error: unknown): never {
  throw error;
}

export async function readToken(userId: string): Promise<string> {
  const kept: Promise<unknown>[] = [];
  const made = await createApiToken(
    primaryCoreDb(),
    {
      userId,
      link: undefined,
      name: "Acceptance",
      scope: "everything",
      expiresOn: undefined,
      idempotencyKey: newUlid(),
      currentPassword: "the runner's own",
      checkPassword: () => Promise.resolve({ status: "own" }),
      signedInAt: nowSeconds(),
    },
    {
      secret: env.API_TOKEN_SECRET,
      keepAlive: (work) => {
        kept.push(work);
      },
      report: failLoudly,
      settle: () => Promise.resolve(),
    },
  );
  await Promise.all(kept);
  if (made.status !== "created") {
    throw new Error(`Create answered ${made.status}`);
  }
  return made.value;
}
