/**
 * The feed (design 383 §D): the web's Following and Your conditions,
 * through the same `feed/ops` functions, mapped to the wire by plain
 * functions.
 */
import type { z } from "zod";

import type {
  feedPlaceSchema,
  feedQueryShape,
  placeQueryShape,
  wornNowSchema,
} from "../../lib/contracts/api-v1/feed";
import type { kitSchemas } from "../../lib/contracts/api-v1/kits";
import { runCursorOf } from "../../lib/contracts/api-v1/runs";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { nowSeconds } from "../../lib/now";
import {
  compactConditions,
  conditionsHome,
  consensusAt,
  followingFeed,
  summarySentence,
  withShares,
  type ConsensusResult,
} from "../feed/ops";
import { kitCardOf } from "./kits";

type WireFeed = z.input<ReturnType<typeof kitSchemas>["feed"]>;
type WireWorn = z.input<ReturnType<typeof wornNowSchema>>;
type QueryOf<Shape extends () => z.core.$ZodLooseShape> = z.output<
  z.ZodObject<ReturnType<Shape>>
>;

interface InSession {
  readonly session: ApiSession;
}

/**
 * `GET /v1/feed`: a page of the runners the viewer follows, and their own.
 * An entry's cursor has a run's shape: a time, then an id.
 */
export async function feedPage({
  session: { userId },
  query: { cursor },
}: InSession & {
  readonly query: QueryOf<typeof feedQueryShape>;
}): Promise<WireFeed> {
  const page = await followingFeed(
    userId,
    cursor && { createdAt: cursor.startedAt, id: cursor.id },
  );
  const { nextCursor } = page;
  return {
    data: page.items.map((item) => ({
      ...kitCardOf(item.entryId, item, userId),
      pieceNames: item.itemNames,
    })),
    next: nextCursor && runCursorOf(nextCursor.createdAt, nextCursor.id),
    following: page.followeeCount,
  };
}

/**
`GET /v1/feed/place`: where the runner's profile says to look.
*/
export async function feedPlace({
  session,
}: InSession): Promise<z.input<ReturnType<typeof feedPlaceSchema>>> {
  const { coords, cityLabel } = await conditionsHome(session.userId);
  return { data: { place: coords, city: cityLabel } };
}

/**
The match as the wire says it, or nothing when there was no reading.
*/
function wornNowOf(result: ConsensusResult | undefined): WireWorn {
  if (result === undefined) return { data: {} };
  const { band, windowDays } = result;
  const matched =
    result.status === "matched"
      ? {
          runners: result.runners,
          groups: withShares(result.groups, result.runners).map(
            ({ row: { group, runners }, share }) => ({ group, runners, share }),
          ),
          summary: summarySentence(result.dialed),
        }
      : undefined;
  return {
    data: {
      conditions: {
        feelsLikeC: band.feelsC,
        minFeelsLikeC: band.minC,
        maxFeelsLikeC: band.maxC,
        precip: band.precip,
        windowDays,
        matched,
      },
    },
  };
}

/**
`GET /v1/feed/conditions`: what other runners wore in the conditions at a place now.
*/
export async function feedConditions({
  session,
  query: { lat, lng },
}: InSession & {
  readonly query: QueryOf<typeof placeQueryShape>;
}): Promise<WireWorn> {
  return wornNowOf(await consensusAt(lat, lng, nowSeconds(), session.userId));
}

/**
 * `GET /v1/feed/conditions/saved`: the same at the runner's saved place,
 * and only when enough runners matched: the feed's one line. A failure is
 * reported and answers nothing.
 */
export async function savedConditions({
  session,
}: InSession): Promise<WireWorn> {
  return wornNowOf(await compactConditions(session.userId, nowSeconds()));
}
