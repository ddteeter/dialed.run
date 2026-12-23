import { expect, vi } from "vitest";
import { z } from "zod";

import { apiTokens } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import type { Audience } from "../../src/lib/contracts/audience";
import type { ApiTokenScope } from "../../src/lib/contracts/api-tokens";
import { runsPageSchemas } from "../../src/lib/contracts/api-v1/runs";
import { newUlid } from "../../src/lib/ids";
import { operationRows } from "../../src/modules/api/operation-rows";
import type {
  BodyReader,
  OperationInput,
  OperationResult,
} from "../../src/modules/api/operations";
import { apiDeps } from "../../src/modules/api/deps";
import { runDeps, type RunDeps } from "../../src/modules/api/runs";
import { serveApi } from "../../src/modules/api/serve";
import type { TokenHolder } from "../../src/modules/auth/api-tokens";
import { mintApiToken } from "../../src/modules/auth/api-tokens/token";
import { seedUser } from "../email/helpers";
import { makeEntry, makeRun, makeVerifiedUser, NOW } from "../feed/helpers";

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

/**
 * What a request with no body hands a row besides its path and query: a
 * reader that must not be called, no body type and no address.
 */
export const BARE = {
  readBody: UNREAD,
  bodyType: undefined,
  connectingIp: undefined,
  ifNoneMatch: undefined,
  idempotencyKey: undefined,
};

/**
 * What a session row answers `userId`, from a table built for the test.
 * The Worker builds its table once, so a row that calls nothing would
 * still answer every test after the first in a file.
 */
export async function answeredBy(
  id: string,
  userId: string,
  sent: Partial<OperationInput>,
): Promise<OperationResult | undefined> {
  const row = operationRows().find((candidate) => candidate.id === id);
  if (row?.scheme !== "session") return undefined;
  const session = { userId, sessionId: newUlid() };
  return row.handle({ ...BARE, params: {}, query: {}, ...sent, session });
}

/**
 * The run reads' deps for a holder whose `garmin` runs are served or
 * not, with the weather's own reads: what `runDeps` answers, without a
 * binding a test cannot set.
 */
export function runReads(isGarminServed: boolean): RunDeps {
  return { ...runDeps({}, ""), servesGarmin: isGarminServed };
}

/**
A holder as the gate hands one on.
*/
export function holderOf(userId: string, scope: ApiTokenScope): TokenHolder {
  return {
    userId,
    tokenId: newUlid(),
    scope,
    lastUsedAt: z.null().parse(JSON.parse("null")),
  };
}

/**
 * A run of `userId`'s with a kit of `audience` holding `itemIds`, at
 * `startedAt`.
 */
export async function runWithKit(
  userId: string,
  audience: Audience,
  startedAt: number,
  itemIds: string[] = [],
): Promise<{ runId: string; entryId: string }> {
  const runId = await makeRun({ userId, startedAt });
  const entryId = await makeEntry({ userId, runId, audience, itemIds });
  return { runId, entryId };
}

/**
A confirmed runner and a live token of theirs under `scope`.
*/
export async function runnerWithToken(scope: ApiTokenScope) {
  const userId = await makeVerifiedUser();
  const { token } = await liveToken({ scope }, userId);
  return { userId, token };
}

/**
 * `path` read with `token` through the Worker's own deps, at the tests'
 * `NOW`.
 */
export async function readApi(path: string, token: string): Promise<Response> {
  return serveApi(apiGet(path, token), {
    ...apiDeps(NOW),
    keepAlive: vi.fn(),
  });
}

type RunsPages = ReturnType<typeof runsPageSchemas>;
type EverythingRuns = z.output<RunsPages["everything"]>;
type SharedRuns = z.output<RunsPages["shared_and_public"]>;

/**
 * The page of runs `path` answers under `scope`: a 200 whose body is
 * exactly what that scope's schema reads.
 */
export async function runsPageOf(
  path: string,
  token: string,
  scope: "everything",
): Promise<EverythingRuns>;
export async function runsPageOf(
  path: string,
  token: string,
  scope: "shared_and_public",
): Promise<SharedRuns>;
export async function runsPageOf(
  path: string,
  token: string,
  scope: ApiTokenScope,
): Promise<EverythingRuns | SharedRuns> {
  const response = await readApi(path, token);
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  const page = runsPageSchemas()[scope].parse(body);
  expect(page).toStrictEqual(body);
  return page;
}

/**
The ids on the page of runs `path` answers an `everything` token.
*/
export async function runIdsOf(path: string, token: string): Promise<string[]> {
  const { data } = await runsPageOf(path, token, "everything");
  return data.map(({ id }) => id);
}

/**
 * What `path` answers the app, through the real frame: a `GET` with
 * `bearer`, or a `POST` of `sent.body` under `sent.key`.
 */
export async function responseOf(
  path: string,
  bearer: string,
  sent?: { body: unknown; key?: string },
): Promise<Response> {
  const headers = new Headers({ authorization: `Bearer ${bearer}` });
  if (sent !== undefined) headers.set("content-type", "application/json");
  if (sent?.key !== undefined) headers.set("idempotency-key", sent.key);
  return serveApi(
    new Request(`${API_ORIGIN}${path}`, {
      headers,
      ...(sent !== undefined && {
        method: "POST",
        body: JSON.stringify(sent.body),
      }),
    }),
    { ...apiDeps(), keepAlive: vi.fn() },
  );
}

/**
`responseOf`, with its JSON body read.
*/
export async function call(...asked: Parameters<typeof responseOf>) {
  const response = await responseOf(...asked);
  const body: unknown = await response.json();
  return { status: response.status, headers: response.headers, body };
}

/**
What a `GET` of `path` answers, whatever its status.
*/
export async function bodyOf(path: string, bearer: string): Promise<unknown> {
  const { body } = await call(path, bearer);
  return body;
}
