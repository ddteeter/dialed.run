import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { apiTokens } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { apiDeps } from "../../src/modules/api/deps";
import { NOT_FOUND, tokenOperation } from "../../src/modules/api/operations";
import { serveApi, type ApiDeps } from "../../src/modules/api/serve";
import { apiGet, liveToken, ANY_SCOPED } from "./helpers";

/**
 * `last_used_at` through the Worker's own deps (design 346 gate step 7):
 * every request that passed the gate moves a stale value, whatever it
 * answered, and a failed write leaves the answer intact.
 */
const NOW = 1_800_000_000;
const HOUR = 3600;

// Built when a test runs, not while the file is collected (#1844).
const rows = () => [
  tokenOperation({
    id: "ok",
    path: "/v1/ok",
    params: z.strictObject({}),
    query: z.strictObject({ n: z.literal("1").optional() }),
    response: ANY_SCOPED,
    run: () => ({ ok: true }),
  }),
  tokenOperation({
    id: "gone",
    path: "/v1/gone",
    params: z.strictObject({}),
    query: z.strictObject({}),
    problems: ["NOT_FOUND"],
    response: ANY_SCOPED,
    run: () => NOT_FOUND,
  }),
];

function depsAt(overrides: Partial<ApiDeps> = {}) {
  const kept: Promise<unknown>[] = [];
  const deps: ApiDeps = {
    ...apiDeps(NOW),
    operations: rows(),
    keepAlive: (promise) => {
      kept.push(promise);
    },
    ...overrides,
  };
  return { deps, kept };
}

async function lastUsedOf(tokenId: string) {
  const [row] = await primaryCoreDb()
    .select({ lastUsedAt: apiTokens.lastUsedAt })
    .from(apiTokens)
    .where(eq(apiTokens.id, tokenId));
  return row?.lastUsedAt;
}

describe("last_used_at", () => {
  it.each([
    ["a 200", "/v1/ok", 200, true],
    ["a 400", "/v1/ok?n=2", 400, true],
    ["a 404", "/v1/gone", 404, true],
    ["a 429", "/v1/ok", 429, false],
  ] as const)("moves a stale value on %s", async (_, path, status, allowed) => {
    const { tokenId, token } = await liveToken({ lastUsedAt: NOW - HOUR });
    const { deps, kept } = depsAt({
      withinLimit: () => Promise.resolve(allowed),
    });
    const response = await serveApi(apiGet(path, token), deps);
    expect(response.status).toBe(status);
    await Promise.all(kept);
    expect(await lastUsedOf(tokenId)).toBe(NOW);
  });

  it("leaves a value inside the hour", async () => {
    const { tokenId, token } = await liveToken({ lastUsedAt: NOW - 60 });
    const { deps, kept } = depsAt({
      withinLimit: () => Promise.resolve(true),
    });
    await serveApi(apiGet("/v1/ok", token), deps);
    await Promise.all(kept);
    expect(await lastUsedOf(tokenId)).toBe(NOW - 60);
  });

  it("writes nothing for a refused token", async () => {
    const { tokenId, token } = await liveToken({ revokedAt: NOW - 1 });
    const { deps, kept } = depsAt();
    const response = await serveApi(apiGet("/v1/ok", token), deps);
    expect(response.status).toBe(401);
    await Promise.all(kept);
    expect(await lastUsedOf(tokenId)).toBeNull();
  });

  it("keeps the answer when the write fails, and reports it", async () => {
    const { tokenId, token } = await liveToken();
    const report = vi.fn();
    const { deps, kept } = depsAt({
      report,
      withinLimit: () => Promise.resolve(true),
      touch: () => Promise.reject(new Error("D1 is down")),
    });
    const response = await serveApi(apiGet("/v1/ok", token), deps);
    await expect(response.json()).resolves.toStrictEqual({ ok: true });
    await Promise.all(kept);
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: "api",
      operation: "last-used",
      tokenId,
    });
  });
});
