/**
 * How the HTTP driver reaches `/v1` (design 371, B3): a request in, the
 * API's response out. In `npm test` that is the Worker's own `serveApi`
 * with its own deps, in process, over the spec's D1 (owner, 2026-12-11).
 * A deployed API would be another transport of the same shape.
 */
import { z } from "zod";

import { API_ORIGIN } from "../../../src/lib/api-origin";
import { apiProblemSchema } from "../../../src/lib/contracts/api-v1/problems";
import { apiDeps, serveApi } from "../../../src/modules/api";

export type Transport = (request: Request) => Promise<Response>;

/**
 * `serveApi` with the Worker's deps. The work it leaves running (a
 * token's `last_used_at`) is awaited before the answer is handed back, so
 * nothing of one request is still writing when the next one reads.
 */
export async function inProcess(request: Request): Promise<Response> {
  const kept: Promise<unknown>[] = [];
  const response = await serveApi(request, {
    ...apiDeps(),
    keepAlive: (work) => {
      kept.push(work);
    },
  });
  await Promise.all(kept);
  return response;
}

/**
 * An answer the API refused, as the problem it says it is. It fails the
 * spec as itself: a read the driver makes is one the spec expects to
 * succeed.
 */
export class ProblemAnswered extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`/v1 answered ${String(status)} ${code}`);
    this.name = "ProblemAnswered";
    this.status = status;
    this.code = code;
  }
}

/**
A `GET` of a `/v1` path as `token`'s holder: its body, or the problem it answered.
*/
export type Read = (path: string) => Promise<unknown>;

export function reader(transport: Transport, token: string): Read {
  return async (path) => {
    const response = await transport(
      new Request(`${API_ORIGIN}${path}`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    const body = z.unknown().parse(await response.json());
    if (!response.ok) {
      const { status, code } = apiProblemSchema.parse(body);
      throw new ProblemAnswered(status, code);
    }
    return body;
  };
}
