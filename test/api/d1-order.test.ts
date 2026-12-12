import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { userProfiles } from "../../src/db/schema-core";
import { coreDb, env } from "../../src/env";
import { apiDeps } from "../../src/modules/api/deps";
import { tokenOperation } from "../../src/modules/api/operations";
import { serveApi } from "../../src/modules/api/serve";
import { apiGet, liveToken, ANY_SCOPED } from "./helpers";

/**
 * The D1 order (design 346 §Test plan): the gate's primary read runs
 * before any core read, and the operation's core session starts from the
 * primary's bookmark, so it reads what the gate read or newer.
 */
describe("a token row's reads", () => {
  it("open the primary first, then core from the primary's bookmark", async () => {
    const { token } = await liveToken();
    const opened = vi.spyOn(env.DIALED_CORE, "withSession");
    const row = tokenOperation({
      id: "reads",
      path: "/v1/reads",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_SCOPED,
      run: async () => {
        await coreDb()
          .select({ id: userProfiles.userId })
          .from(userProfiles)
          .limit(1);
        return { read: true };
      },
    });
    const response = await serveApi(apiGet("/v1/reads", token), {
      ...apiDeps(1_800_000_000),
      operations: [row],
      withinLimit: () => Promise.resolve(true),
      keepAlive: vi.fn(),
    });
    expect(response.status).toBe(200);
    const constraints = opened.mock.calls.map(([constraint]) => constraint);
    expect(constraints).toHaveLength(2);
    expect(constraints[0]).toBe("first-primary");
    expect(constraints[1]).not.toBe("first-unconstrained");
    expect(constraints[1]).toMatch(/\S/u);
  });
});
