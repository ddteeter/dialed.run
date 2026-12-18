import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiBands, bandsSchemas } from "../../src/lib/contracts/api-v1/bands";
import type { ApiTokenScope } from "../../src/lib/contracts/api-tokens";
import { apiDeps } from "../../src/modules/api/deps";
import { serveApi } from "../../src/modules/api/serve";
import { NOW, resetTables } from "../feed/helpers";
import { apiGet, readApi, runnerWithToken } from "./helpers";

/**
 * `/v1/bands` (design 346 §Endpoints) through the Worker's own deps: the
 * contract's list, the same for every token, under the token's scope.
 */
beforeEach(async () => {
  await resetTables();
});

async function read(scope: ApiTokenScope, path = "/v1/bands") {
  const { token } = await runnerWithToken(scope);
  return readApi(path, token);
}

describe("/v1/bands", () => {
  it.each(["everything", "shared_and_public"] as const)(
    "answers the band list under %s, every band unpublished",
    async (scope) => {
      const response = await read(scope);
      expect(response.status).toBe(200);
      const body: unknown = await response.json();
      expect(bandsSchemas()[scope].parse(body)).toStrictEqual(body);
      expect(body).toStrictEqual({ data: apiBands(), scope });
      expect(response.headers.get("etag")).toMatch(/^"[\w-]{43}"$/u);
    },
  );

  it("takes no parameter", async () => {
    const response = await read("everything", "/v1/bands?unit=f");
    expect(response.status).toBe(400);
  });

  it("needs a token", async () => {
    const response = await serveApi(apiGet("/v1/bands"), {
      ...apiDeps(NOW),
      keepAlive: vi.fn(),
    });
    expect(response.status).toBe(401);
  });
});
