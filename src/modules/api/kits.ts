/**
 * A kit on a run and its verdict (design 383): the web's A2, A3 and D
 * through the same `ops/` functions, mapped to the wire by plain
 * functions. An entry is a kit here. A run or a kit that is not the
 * runner's to use answers as one that is not there.
 */
import type { z } from "zod";

import { coreDb } from "../../env";
import {
  entryTags,
  garmentCategorySchema,
  layerSchema,
  verdictScale,
  writableAudienceOf,
  type Audience,
  type Conditions,
  type WritableAudience,
} from "../../lib/contracts";
import type {
  bandVerdictsSchema,
  closetPieceWearSchema,
  kitIdSchema,
  kitSchemas,
  kitSignalsSchema,
  kitVisibilities,
  newKitBodySchema,
  runRemovalsSchema,
  verdictBodySchema,
} from "../../lib/contracts/api-v1/kits";
import { apiInstant } from "../../lib/contracts/api-v1/reads";
import {
  apiStart,
  verdictValues,
  verdictWords,
} from "../../lib/contracts/api-v1/runs";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { runZoneOf } from "../../lib/dates";
import { entryPhotoIdOf } from "../../lib/entry-photo-key";
import { ForbiddenError, NotFoundError } from "../../lib/errors";
import {
  attachContext,
  attachKit,
  bandSignalsForEntry,
  entryDetailForViewer,
  itemBandWearStat,
  kitPhotoKey,
  photoResponse,
  prefillForRun,
  recentRunsInBand,
  saveVerdict,
  UnusablePieceError,
  verdictBandCounts,
  type AttachContext,
  type FeedEntry,
} from "../feed/ops";
import { removalNotice, removalsOnRun } from "../safety/ops";
import { Created, Served } from "./answers";
import { photoPathsOf } from "./closet";

type Schemas = ReturnType<typeof kitSchemas>;
type WireOptions = z.input<Schemas["options"]>;
type WireOption = WireOptions["data"]["groups"][number]["pieces"][number];
type WireSuggested = z.input<Schemas["suggested"]>;
type WireKit = z.input<Schemas["one"]>;
type WireBandRuns = z.input<Schemas["bandRuns"]>;
type WireVerdict = WireBandRuns["data"][number]["verdict"];
type WireConditions = WireBandRuns["data"][number]["conditions"];
type Visibility = (typeof kitVisibilities)[number];

interface InSession {
  readonly session: ApiSession;
}
interface OfRun {
  readonly params: { readonly runId: string };
}
interface OfKit {
  readonly params: { readonly kitId: string };
}
interface InBand {
  readonly query: { readonly bandFloorC: number };
}
interface InBandHistory {
  readonly query: InBand["query"] & {
    readonly excludeKitId?: string | undefined;
  };
}

/**
A run's conditions but its zone, which its start is written in.
*/
function conditionsOf(conditions: Conditions): WireConditions {
  const { tempC, feelsLikeC, precipMm, windKph } = conditions;
  const { condition, source, sky, span } = conditions;
  return {
    tempC,
    feelsLikeC,
    precipMm,
    windKph,
    condition,
    source,
    sky,
    span,
  };
}

/**
A run's start on the clock it was run by, and that clock's zone.
*/
function startOf(
  startedAt: number,
  conditions: Conditions | undefined,
  runnerZone: string | undefined,
) {
  const timeZone = runZoneOf(conditions?.timeZone, runnerZone);
  return { startedAt: apiStart(startedAt, timeZone), timeZone };
}

/**
A stored verdict's wire word. One off the scale was never stored: it throws.
*/
export function verdictWordOf(stored: number): WireVerdict {
  const found = verdictScale.find(({ value }) => value === stored);
  if (found === undefined) throw new Error("a verdict off the scale");
  return verdictWords()[found.value];
}

/**
 * Each stored audience's wire word. `groups`, which nothing can store
 * yet, reads as private.
 */
function visibilityOf(audience: Audience): Visibility {
  const words = {
    private: "private",
    runners: "shared",
    world: "public",
  } as const satisfies Record<WritableAudience, Visibility>;
  return words[writableAudienceOf(audience)];
}

function audienceOf(visibility: Visibility): WritableAudience {
  const audiences = {
    private: "private",
    shared: "runners",
    public: "world",
  } as const satisfies Record<Visibility, WritableAudience>;
  return audiences[visibility];
}

/**
 * The picker's photo, as the web addresses it, as the app's paths: the
 * version is the web address's own (`closet/photo-url`).
 */
function optionPhotoOf(id: string, web: string | undefined) {
  return web === undefined
    ? undefined
    : photoPathsOf(id, web.slice(web.indexOf("=") + 1));
}

type Option = AttachContext["groups"][number]["items"][number];

function optionOf(item: Option): WireOption {
  return {
    id: item.id,
    name: item.name,
    brand: item.brand,
    category: item.category,
    layer: item.layer,
    kind: item.typeWord,
    matches: item.matches,
    untested: item.untested,
    photo: optionPhotoOf(item.id, item.photo),
  };
}

/**
 * What `write` answers, or nothing when the run or the kit it names is
 * not there or is another runner's: the two are one answer, so an id says
 * nothing about what exists. A piece the kit cannot take is thrown on, to
 * be answered as what it is (`./thrown`).
 */
async function unlessNotTheirs<T>(
  write: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof UnusablePieceError) throw error;
    if (error instanceof NotFoundError || error instanceof ForbiddenError) {
      return undefined;
    }
    // fallow-ignore-next-line code-duplication -- one helper's tail and kitOptions' head; they rhyme with kitCardOf's tail and oneKit's head only as a read, a miss and a wrapped answer
    throw error;
  }
}

/**
`GET /v1/runs/{runId}/kit-options`: the runner's closet against the run.
*/
export async function kitOptions({
  session,
  params,
}: InSession & OfRun): Promise<WireOptions | undefined> {
  const context = await attachContext(session.userId, params.runId);
  if (context === undefined) return undefined;
  return {
    data: {
      distanceM: context.distanceM,
      conditions: context.conditions && conditionsOf(context.conditions),
      weatherPending: context.isWeatherPending,
      kitId: context.entryId,
      groups: context.groups.map((group) => ({
        group: group.group,
        matchCount: group.matchCount,
        hiddenCount: group.hiddenByFilterCount,
        pieces: group.items.map((item) => optionOf(item)),
      })),
    },
  };
}

/**
 * `GET /v1/runs/{runId}/suggested-kit`: the runner's own kit nearest the
 * run's conditions. A run that is not theirs has nothing near it.
 */
export async function suggestedKit({
  session,
  params,
}: InSession & OfRun): Promise<WireSuggested> {
  const near = await prefillForRun(session.userId, params.runId);
  if (near === undefined) return { data: {} };
  return {
    data: {
      kit: {
        id: near.entryId,
        pieceIds: near.itemIds,
        ...startOf(near.startedAt, near.conditions, near.runnerZone),
        conditions: conditionsOf(near.conditions),
        feelsLikeDeltaC: near.feelsLikeDeltaC,
      },
    },
  };
}

/**
 * `GET /v1/runs/{runId}/removals`: what the Desk took off the runner's
 * run. Another's run has had nothing of theirs taken off.
 */
export async function runRemovals({
  session,
  params,
  query,
}: InSession &
  OfRun & {
    readonly query: { readonly since?: number | undefined };
  }): Promise<z.input<ReturnType<typeof runRemovalsSchema>>> {
  const removals = await removalsOnRun(
    coreDb(),
    session.userId,
    params.runId,
    query.since,
  );
  return {
    data: removals.map(({ id, subjectType, action, reason }) => ({
      id,
      removed: subjectType === "entry" ? "kit" : "photo",
      sentence: removalNotice(subjectType, action, reason),
    })),
  };
}

/**
 * `POST /v1/kits`: the kit put on the run, once per key. A run that has a
 * kit answers that one, its pieces as they were.
 */
export async function addKit({
  session,
  body,
  idempotencyKey,
}: InSession & {
  readonly body: z.output<ReturnType<typeof newKitBodySchema>>;
  readonly idempotencyKey: string;
}): Promise<Created | undefined> {
  const id = await unlessNotTheirs(() =>
    attachKit({
      userId: session.userId,
      runId: body.runId,
      itemIds: body.pieceIds,
      idempotencyKey,
    }),
  );
  if (id === undefined) return undefined;
  const made: z.input<ReturnType<typeof kitIdSchema>> = { data: { id } };
  return new Created(made, `/v1/kits/${id}`);
}

/**
What a kit says on its own or in the feed, as `viewerId` sees it.
*/
export function kitCardOf(
  id: string,
  entry: Omit<FeedEntry, "entryId" | "itemNames" | "isOwn">,
  viewerId: string,
) {
  const { runId, distanceM, durationS, indoor, conditions, verdict } = entry;
  return {
    id,
    runId,
    runner: { id: entry.userId, handle: entry.authorUsername },
    own: entry.userId === viewerId,
    createdAt: apiInstant(entry.createdAt),
    ...startOf(entry.startedAt, conditions, entry.runnerZone),
    distanceM,
    durationS,
    indoor,
    device: entry.deviceName,
    conditions: conditions && conditionsOf(conditions),
    verdict: verdict === undefined ? undefined : verdictWordOf(verdict),
    // A tag the app does not know is left out, as D leaves it out.
    tags: entryTags.filter((tag) => entry.tags.includes(tag)),
    photos: entry.photoKeys.map(
      (key) => `/v1/kits/${id}/photos/${entryPhotoIdOf(key)}`,
    ),
    usefulCount: entry.usefulCount,
    markedUseful: entry.viewerHasReacted,
    underReview: entry.underReview,
  };
}

/**
`GET /v1/kits/{kitId}`: the kit, as this runner may see it.
*/
export async function oneKit({
  session,
  params,
}: InSession & OfKit): Promise<WireKit | undefined> {
  const kit = await entryDetailForViewer(params.kitId, session.userId);
  if (kit === undefined) return undefined;
  return {
    data: {
      ...kitCardOf(kit.id, kit, session.userId),
      visibility: visibilityOf(kit.audience),
      pieces: kit.items.map(({ itemId, ...piece }) => ({
        ...piece,
        id: itemId,
        category: garmentCategorySchema.parse(piece.category),
        layer: layerSchema.optional().parse(piece.layer),
      })),
      effort: kit.effort,
      revision: kit.revision,
    },
  };
}

/**
 * `GET /v1/kits/{kitId}/photos/{photoId}`: the photo as the web's route
 * serves it, or nothing when there is none or it is not this runner's to
 * see.
 */
export async function kitPhoto({
  session,
  params,
}: InSession & {
  readonly params: { readonly kitId: string; readonly photoId: string };
}): Promise<Served | undefined> {
  const key = await kitPhotoKey(params.kitId, params.photoId);
  const response = await photoResponse(key, session.userId);
  if (!response.ok) return undefined;
  // One copy per bearer, as the closet's photo is kept (`./closet`).
  response.headers.set("vary", "Authorization");
  return new Served(response);
}

/**
 * `POST /v1/kits/{kitId}/verdict`: how the kit felt, held to the revision
 * the app read. A repeat of one that landed is answered as saved.
 */
export async function submitVerdict({
  session,
  params,
  body,
}: InSession &
  OfKit & {
    readonly body: z.output<ReturnType<typeof verdictBodySchema>>;
  }): Promise<z.input<ReturnType<typeof kitIdSchema>> | undefined> {
  const { kitId } = params;
  return unlessNotTheirs(async () => {
    await saveVerdict({
      userId: session.userId,
      entryId: kitId,
      verdict: verdictValues()[body.verdict],
      audience: audienceOf(body.visibility),
      tags: body.tags,
      itemFlags: body.flags.map(({ pieceId, flag }) => ({
        itemId: pieceId,
        flag,
      })),
      effort: body.effort,
      seenRevision: body.revision,
    });
    return { data: { id: kitId } };
  });
}

/**
 * `GET /v1/kits/{kitId}/signals`: how the kit's pieces have done in a
 * band. Another runner's kit reads as one of no pieces.
 */
export async function kitSignals({
  session,
  params,
  query,
}: InSession & OfKit & InBand): Promise<
  z.input<ReturnType<typeof kitSignalsSchema>>
> {
  const { garments, tagUse } = await bandSignalsForEntry(
    session.userId,
    params.kitId,
    query.bandFloorC,
  );
  return {
    data: {
      pieces: Object.entries(garments).map(([pieceId, record]) => ({
        pieceId,
        ...record,
      })),
      tags: entryTags
        .filter((tag) => tagUse[tag] !== undefined)
        .map((tag) => ({ tag, uses: Number(tagUse[tag]) })),
    },
  };
}

/**
`GET /v1/band-runs`: the runner's last runs in a band.
*/
export async function bandRuns({
  session,
  query,
}: InSession & InBandHistory): Promise<WireBandRuns> {
  const inBand = await recentRunsInBand(
    session.userId,
    query.bandFloorC,
    query.excludeKitId,
  );
  return {
    data: inBand.map((run) => ({
      kitId: run.id,
      runId: run.runId,
      day: run.day,
      verdict: verdictWordOf(run.verdict),
      conditions: conditionsOf(run.conditions),
      pieces: run.pieces.map(({ itemId, name }) => ({ id: itemId, name })),
    })),
  };
}

/**
`GET /v1/band-verdicts`: the runner's verdicts in a band, coldest first.
*/
export async function bandVerdicts({
  session,
  query,
}: InSession & InBandHistory): Promise<
  z.input<ReturnType<typeof bandVerdictsSchema>>
> {
  const counts = await verdictBandCounts(
    session.userId,
    query.bandFloorC,
    query.excludeKitId,
  );
  return {
    data: verdictScale.map(({ value }) => ({
      verdict: verdictWords()[value],
      count: Number(counts[value]),
    })),
  };
}

/**
 * `GET /v1/closet/pieces/{pieceId}/wear`: how often the piece is on the
 * runner's kits in a band. One that is not theirs is on none.
 */
export async function closetPieceWear({
  session,
  params,
  query,
}: InSession &
  InBand & { readonly params: { readonly pieceId: string } }): Promise<
  z.input<ReturnType<typeof closetPieceWearSchema>>
> {
  return {
    data: await itemBandWearStat(
      session.userId,
      params.pieceId,
      query.bandFloorC,
    ),
  };
}
