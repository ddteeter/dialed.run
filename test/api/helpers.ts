import { apiTokens } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { mintApiToken } from "../../src/modules/auth/api-tokens/token";
import { seedUser } from "../email/helpers";

async function newRunner(): Promise<string> {
  const { userId } = await seedUser();
  return userId;
}

/**
 * A live token for a new runner, signed with the test pool's
 * `API_TOKEN_SECRET`, as the Worker's own gate reads it.
 */
export async function liveToken(
  overrides: Partial<typeof apiTokens.$inferInsert> = {},
  owner?: string,
): Promise<{ userId: string; tokenId: string; token: string }> {
  const userId = owner ?? (await newRunner());
  const { token, hash } = await mintApiToken(env.API_TOKEN_SECRET ?? "");
  const tokenId = newUlid();
  await primaryCoreDb()
    .insert(apiTokens)
    .values({
      id: tokenId,
      userId,
      name: "Build",
      tokenHash: hash,
      scope: "everything",
      createdAt: 1_700_000_000,
      ...overrides,
    });
  return { userId, tokenId, token };
}

/**
A `GET` of `path` on the API's host, with `token` as its bearer.
*/
export function apiGet(path: string, token?: string): Request {
  return new Request(`https://api.dialed.run${path}`, {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
}
