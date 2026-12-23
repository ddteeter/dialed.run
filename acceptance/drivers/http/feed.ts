/**
 * The following feed over `/v1/feed`, as the app reads it (design 395):
 * its first page, as E1 opens. A follow is the in-process port's.
 */
import type { FeedPort } from "../../dsl";
import { kitSchemas } from "../../../src/lib/contracts/api-v1/kits";
import { verdictOf } from "./runs";
import type { Read } from "./transport";

export function appFeed(read: Read, inProcess: FeedPort): FeedPort {
  return {
    ...inProcess,
    following: async () => {
      const { data } = kitSchemas().feed.parse(await read("/v1/feed"));
      return data.map((card) => ({
        handle: card.runner.handle,
        kitId: card.id,
        verdict: verdictOf(card.verdict),
      }));
    },
  };
}
