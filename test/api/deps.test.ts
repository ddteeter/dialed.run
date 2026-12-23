import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { env } from "../../src/env";
import { nowSeconds } from "../../src/lib/now";
import { apiDeps } from "../../src/modules/api/deps";
import { operations } from "../../src/modules/api/operation-table";
import { tokenOperation } from "../../src/modules/api/operations";
import { serveApi } from "../../src/modules/api/serve";
import { apiGet, liveToken, ANY_SCOPED } from "./helpers";

/**
 * What the Worker hands `serveApi` (design 346): the real table, the gate
 * over the pool's `API_TOKEN_SECRET`, and the isolate's own memory of
 * refused tokens, shared by every request it serves.
 */
afterEach(() => {
  vi.restoreAllMocks();
});

// Built when a test runs, not while the file is collected (#1844).
const row = () =>
  tokenOperation({
    id: "who",
    path: "/v1/who",
    params: z.strictObject({}),
    query: z.strictObject({}),
    response: ANY_SCOPED,
    run: ({ holder }) => holder,
  });

describe("apiDeps", () => {
  it("serves the operation table", () => {
    expect(apiDeps().operations).toBe(operations());
  });

  it("lets a live token through the gate, under the clock it was built with", async () => {
    const { userId, tokenId, token } = await liveToken({
      expiresAt: 2000,
      lastUsedAt: 1000,
    });
    const answer = (now: number) =>
      serveApi(apiGet("/v1/who", token), {
        ...apiDeps(now),
        operations: [row()],
        keepAlive: vi.fn(),
      });
    const response = await answer(1999);
    await expect(response.json()).resolves.toStrictEqual({
      userId,
      tokenId,
      scope: "everything",
      lastUsedAt: 1000,
    });
    const expired = await answer(2000);
    expect(expired.status).toBe(401);
  });

  it("reads the clock now by default", async () => {
    const { token } = await liveToken({ expiresAt: nowSeconds() + 3600 });
    const response = await serveApi(apiGet("/v1/who", token), {
      ...apiDeps(),
      operations: [row()],
      keepAlive: vi.fn(),
    });
    expect(response.status).toBe(200);
  });

  it("remembers a refused token across requests, in the isolate", async () => {
    const { token } = await liveToken({ expiresAt: 1000 });
    const served = () =>
      serveApi(apiGet("/v1/who", token), {
        ...apiDeps(1500),
        operations: [row()],
      });
    const first = await served();
    expect(first.status).toBe(401);
    const opened = vi.spyOn(env.DIALED_CORE, "withSession");
    const again = await served();
    expect(again.status).toBe(401);
    expect(opened).not.toHaveBeenCalled();
  });
});
