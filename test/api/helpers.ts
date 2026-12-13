import { z } from "zod";

import { apiTokens } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import type { BodyReader } from "../../src/modules/api/operations";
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

/**
A test row's answer schema that takes any body.
*/
export const ANY_BODY = z.unknown();

/**
A test token row's answer schemas, any body in either scope.
*/
export const ANY_SCOPED = { everything: ANY_BODY, shared_and_public: ANY_BODY };

/**
 * A body reader for a row that takes no body: the test fails if it is
 * called.
 */
export const UNREAD: BodyReader = () =>
  Promise.reject(new Error("a row with no body read the body"));
