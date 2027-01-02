/**
 * A public kit, read for the open web (round 41 #86c, D-151): what
 * `/kit/<id>` and its card show to anyone, signed in or not.
 *
 * **One gate.** The entry is read through `worldVisibleEntry()` and
 * nothing else: PUBLIC, nothing pending or settled against it, its runner
 * neither banned nor leaving. Every other reason a kit is not public —
 * shared, private, removed, held, deleted, never existed — is the same
 * `undefined`, so the page and the card cannot tell them apart (#86f).
 *
 * **An explicit pick.** The result is built field by field from the rows
 * into `PublicKit`, which has no field for the run's start time, its
 * coordinates or route, a piece's flag or note, a Useful count or a
 * follow. The runner's id leaves beside the kit, for the cache tags only,
 * and never reaches the page.
 *
 * **In the runner's units and on the runner's day.** A visitor has no
 * units of their own, so the runner's are used (`unitsFor`), and the day
 * is where the run was: its observation's zone (R-96, as every run date
 * the app shows), else the runner's own place's zone, else UTC. A day,
 * never a time (D-151), with its year when that is not this year's on the
 * same clock (Round 74 #442).
 */
import { and, eq } from "drizzle-orm";

import { outfitEntries, runs, userProfiles } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import {
  verdictScale,
  type DistanceUnit,
  type Units,
  type VerdictValue,
} from "../../../lib/contracts";
import {
  distanceNumber,
  distanceUnitSaid,
  gainNumber,
  measuredLine,
  paceNumber,
  paceUnit,
} from "../../../lib/contracts/measures";
import { precipWord, precipClassOf } from "../../../lib/contracts/temperature";
import { entryCacheTag } from "../../../lib/cache-tags";
import { dayLabel, dayLabelWithYear, runZoneOf } from "../../../lib/dates";
import { ulidSchema } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import {
  type EntryCardData,
  kitCardResponse,
  publicPageHeaders,
  publicPageTags,
  publishedPhotoUrls,
} from "../../ops/public-web";
import { captureException } from "../../ops/sentry";
import { allowedLinksOf, typeWordOf } from "../../closet";
import { kitPiecesSelect, worldVisibleEntry } from "../../safety/rules";

import {
  conditionsOrNone,
  type Conditions,
  isProvidersReading,
  unitsFor,
} from "../conditions";
import { judgedFeelsLikeC } from "../judged-conditions";
import type {
  PublicKit,
  PublicKitAnswer,
  PublicDistance,
  PublicPiece,
} from "./public-kit-shape";

type Database = ReturnType<typeof coreDb>;
type Run = typeof runs.$inferSelect;

/**
 * The kit and the runner whose it is, or nothing: not public, for every
 * reason alike.
 */
export interface PublicKitRead {
  readonly kit: PublicKit;
  readonly runnerId: string;
  /**
   * The day as the share card draws it, never with its year: Round 74 #442
   * names the page, not the card, and a card's version is what it shows, so
   * a year would give every old card a new URL each January.
   */
  readonly cardDay: string;
}

export async function publicKitRead(
  entryId: string,
  report: typeof captureException = captureException,
  now = nowSeconds(),
): Promise<PublicKitRead | undefined> {
  // A path that is not an id is a kit that never existed, without a read.
  const id = ulidSchema.safeParse(entryId);
  if (!id.success) return undefined;
  const database = coreDb();
  const entry = await firstRowWhere(
    database,
    outfitEntries,
    and(eq(outfitEntries.id, id.data), worldVisibleEntry()),
  );
  if (entry === undefined) return undefined;
  const [run, runner] = await Promise.all([
    firstRowWhere(database, runs, eq(runs.id, entry.runId)),
    firstRowWhere(
      database,
      userProfiles,
      eq(userProfiles.userId, entry.userId),
    ),
  ]);
  // A handle is how the page names its runner; a runner with none has
  // nothing to show under (and cannot have got past O0 to share one).
  if (run === undefined || typeof runner?.username !== "string") {
    return undefined;
  }
  const [units, pieces, observed, photos] = await Promise.all([
    unitsFor(database, entry.userId),
    piecesOf(database, entry.id),
    conditionsOrNone(
      [run],
      { entryId: entry.id, surface: "public-kit-conditions" },
      report,
    ),
    publishedPhotoUrls(database, entry.id),
  ]);
  const conditions = observed.get(run.id);
  const verdict = verdictOf(entry.verdict);
  const zone = runZoneOf(conditions?.timeZone, runner.timeZone);
  const cardDay = dayLabel(run.startedAt, zone);
  const kit = {
    entryId: entry.id,
    handle: runner.username,
    day: dayLabelWithYear(run.startedAt, zone, now),
    ...conditionsOf(conditions, entry.verdict, units),
    ...(verdict !== undefined && { verdict }),
    ...statsOf(run, units),
    ...(photos.length > 0 && { photos }),
    pieces,
  };
  return {
    kit: { ...kit, cardVersion: await versionOf(entryCardOf(kit, cardDay)) },
    runnerId: entry.userId,
    cardDay,
  };
}

/**
A stored verdict as one on the scale, or none.
*/
export function verdictOf(stored: number | null): VerdictValue | undefined {
  return verdictScale.find((step) => step.value === stored)?.value;
}

/**
 * Feels-like at the hour the verdict judged (`judgedFeelsLikeC`, R-5), the
 * sky as the precipitation class the app says it in, and whether the
 * reading is the provider's. A field to spread: nothing for no conditions.
 */
export function conditionsOf(
  conditions: Conditions | undefined,
  verdict: number | null,
  units: Units,
): Pick<PublicKit, "conditions"> {
  if (conditions === undefined) return {};
  const feelsLike = {
    kind: "temp",
    tempC: judgedFeelsLikeC(conditions, verdict),
  } as const;
  const sky = precipWord()[precipClassOf(conditions.precipMm)];
  return {
    conditions: {
      feelsLike: measuredLine([[feelsLike]], units).shown,
      sky,
      said: measuredLine([[feelsLike, { kind: "word", word: sky }]], units)
        .said,
      isProviders: isProvidersReading(conditions),
    },
  };
}

/**
 * A run's distance as the kit's stats and the profile's rows draw it,
 * "6.2" and "mi", and as a screen reader should say it, "6.2" and
 * "miles": "mi" is read "m i" (#1581).
 */
export function distanceOf(
  distanceM: number,
  unit: DistanceUnit,
): PublicDistance {
  const value = distanceNumber(distanceM, unit);
  return { value, unit, said: { unit: distanceUnitSaid(value, unit) } };
}

function statsOf(
  run: Run,
  units: Units,
): Pick<PublicKit, "distance" | "time" | "pace" | "gain"> {
  const seconds = run.movingS ?? run.durationS;
  const time = measuredLine(
    [[{ kind: "duration", durationS: seconds }]],
    units,
  );
  const pace = paceNumber(seconds, run.distanceM, units.distance);
  const per = paceUnit(units.distance);
  return {
    distance: distanceOf(run.distanceM, units.distance),
    time: {
      value: time.shown,
      said: time.said,
      isMoving: run.movingS !== null,
    },
    ...(pace !== undefined && {
      pace: {
        value: pace.shown,
        unit: per.shown,
        said: { value: pace.said, unit: per.said },
      },
    }),
    ...(run.elevationGainM !== null && {
      gain: gainNumber(run.elevationGainM, units.distance),
    }),
  };
}

/**
 * The pieces, in the order they were put on the kit, each with its kind
 * as the closet's TYPE chip says it, else its category's word (round 42
 * #90), and its product link when closet's one read of it allows it
 * (design 163): a link an operator has since denied is not passed on to
 * the open web, nor one that does not parse or is not https.
 */
async function piecesOf(
  database: Database,
  entryId: string,
): Promise<PublicPiece[]> {
  const rows = await kitPiecesSelect(database, entryId);
  const links = await allowedLinksOf(database, rows);
  return rows.map((row) => {
    const url = links.get(row.id);
    return {
      name: row.brand === null ? row.name : `${row.brand} ${row.name}`,
      model: row.name,
      kind: typeWordOf(row.category, row.type),
      ...(url !== undefined && { link: { url, garmentId: row.id } }),
    };
  });
}

/**
 * What the share card shows of a kit: the models without brands, and whether
 * the credit is owed (D-144). Never the photos (D-152).
 */
export function entryCardOf(
  kit: Omit<PublicKit, "cardVersion">,
  day: string,
): EntryCardData {
  const stats = [
    `${kit.distance.value} ${kit.distance.unit}`,
    kit.time.value,
    ...(kit.pace === undefined ? [] : [`${kit.pace.value} ${kit.pace.unit}`]),
    ...(kit.gain === undefined ? [] : [`${kit.gain.value} ${kit.gain.unit}`]),
  ];
  return {
    handle: kit.handle,
    day,
    ...(kit.conditions !== undefined && {
      conditions: {
        feelsLike: kit.conditions.feelsLike,
        sky: kit.conditions.sky,
      },
    }),
    ...(kit.verdict !== undefined && { verdict: kit.verdict }),
    stats: stats.join(" · "),
    kit: kit.pieces.map((piece) => piece.model),
    isCredited: kit.conditions?.isProviders ?? false,
  };
}

/**
 * The card's version: the first 16 hex digits of a SHA-256 of what it
 * shows, so any edit that changes the card changes its URL, and nothing
 * else does.
 */
async function versionOf(card: EntryCardData): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(card));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  // Two digits a byte, each looked up rather than padded, so a byte under
  // 16 is still two digits whatever this digest happens to hold.
  return [...digest]
    .slice(0, 8)
    .map(
      (byte) =>
        `${HEX_DIGITS.charAt(byte >> 4)}${HEX_DIGITS.charAt(byte & 15)}`,
    )
    .join("");
}

const HEX_DIGITS = "0123456789abcdef";

/**
 * The kit's own tag: a path that is not an id names nothing a purge could.
 */
function kitTag(entryId: string): string | undefined {
  return ulidSchema.safeParse(entryId).success
    ? entryCacheTag(entryId)
    : undefined;
}

/**
 * The page's cache headers (design 163, D-154): a minute at the edge,
 * public or not, tagged with the kit and — when public — its runner.
 */
export function publicKitHeaders(
  entryId: string,
  read: PublicKitRead | undefined,
): Record<string, string> {
  return publicPageHeaders(kitTag(entryId), read?.runnerId);
}

/**
 * The page's read, for its server function: the kit or nothing, with the
 * headers the page must leave with handed to `setHeaders` (the framework's
 * `setResponseHeaders`, passed in so this stays testable).
 *
 * Always an object, so the framework serializes the answer the same way
 * for every caller, whatever headers the request carried.
 */
export async function publicKitForPage(
  entryId: string,
  setHeaders: (headers: Record<string, string>) => void,
): Promise<PublicKitAnswer> {
  const read = await publicKitRead(entryId);
  setHeaders(publicKitHeaders(entryId, read));
  return { kit: read?.kit };
}

/**
 * `/og/kit/<id>`: the kit's card when it is public, the default card for
 * every other reason (round 41 #86e).
 */
export async function publicKitCardResponse(
  request: Request,
  entryId: string,
): Promise<Response> {
  const read = await publicKitRead(entryId);
  return kitCardResponse(request, entryId, {
    ...(read !== undefined && {
      found: {
        card: entryCardOf(read.kit, read.cardDay),
        version: read.kit.cardVersion,
      },
    }),
    tags: publicPageTags(kitTag(entryId), read?.runnerId),
  });
}
