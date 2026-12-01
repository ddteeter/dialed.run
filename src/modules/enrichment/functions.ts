/**
 * Server-fn glue for a pasted link's read (design 318), imported directly
 * by route files so `./index.ts` stays loadable in the vitest workers pool.
 */
import { createServerFn } from "@tanstack/react-start";

import { coreDb, env, primaryCoreDb } from "../../env";
import { requireUserId } from "../auth";
import { captureException } from "../ops/sentry";
import { isDeniedLink } from "../safety/rules";
import { readLinkInput, linkReadInput } from "./inputs";
import { readProductLink, startingValuesFor } from "./link-reads";

/**
 * F's paste (Design 390.1). An unconfirmed runner reads too, counted in
 * the same day (owner, 2026-12-01): a read makes no product and shows
 * nothing to anyone else until a confirmed save names one. The primary,
 * so a read claimed a moment ago is found rather than claimed twice.
 */
export const readProductLinkFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => readLinkInput.parse(data))
  .handler(async ({ data }) =>
    readProductLink(primaryCoreDb(), data.url, await requireUserId(), {
      queue: env.ENRICHMENT_QUEUE,
      captureException,
      isDenied: isDeniedLink,
    }),
  );

/**
 * F's poll while a read runs (390.2): what it fills now, and whether it
 * is still worth waiting for. A shop's page and nothing of anyone's, so
 * signed in is enough.
 */
export const linkReadQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => linkReadInput.parse(data))
  .handler(async ({ data }) => {
    await requireUserId();
    return startingValuesFor(coreDb(), data.readId);
  });
