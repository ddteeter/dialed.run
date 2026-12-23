/**
 * Add by link (design 378 §B), through the same `enrichment/ops` functions
 * the web's paste calls. A link the web answers `unread` was not read, so
 * here it is a problem (A-04); `startLinkRead` compiles only while it says
 * what each reason is.
 */
import type { z } from "zod";

import { coreDb, env, primaryCoreDb } from "../../env";
import type {
  apiLinkReadSchema,
  linkReadBodySchema,
} from "../../lib/contracts/api-v1/links";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { nowSeconds } from "../../lib/now";
import {
  readProductLink,
  startingValuesFor,
  type LinkRead,
} from "../enrichment/ops";
import { captureException } from "../ops/sentry";
import { isDeniedLink } from "../safety/rules";
import { Refused, Unreadable } from "./answers";

type WireRead = z.input<ReturnType<typeof apiLinkReadSchema>>;

/**
A link's read as the wire says it: the read, or why there is none.
*/
export function linkReadOf(
  read: LinkRead,
  now = nowSeconds(),
): WireRead | Refused | Unreadable {
  if (read.state !== "unread") return read;
  switch (read.reason) {
    case "not-a-link": {
      return new Unreadable("url");
    }
    case "denied": {
      return new Refused("LINK_DENIED");
    }
    case "over-limit": {
      return new Refused("RATE_LIMITED", Math.max(1, read.until - now));
    }
    case "failed": {
      // Its cause is reported already; this one is the caller's 500.
      throw new Error("a link's read could not be started");
    }
  }
}

/**
`POST /v1/link-reads`: the link's read, found or started.
*/
export async function startLinkRead({
  session,
  body,
}: {
  readonly session: ApiSession;
  readonly body: z.output<ReturnType<typeof linkReadBodySchema>>;
}): Promise<WireRead | Refused | Unreadable> {
  return linkReadOf(
    await readProductLink(primaryCoreDb(), body.url, session.userId, {
      queue: env.ENRICHMENT_QUEUE,
      captureException,
      isDenied: isDeniedLink,
    }),
  );
}

/**
 * `GET /v1/link-reads/{readId}`: what the read fills now. An id that names
 * no read is a miss, as the web's poll says.
 */
export async function linkRead({
  params: { readId },
}: {
  readonly params: { readonly readId: string };
}): Promise<WireRead> {
  return { readId, ...(await startingValuesFor(coreDb(), readId)) };
}
