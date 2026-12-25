/**
 * A kit on a run and its verdict, on the wire (design 383): what the app
 * picks from, what it attaches, how it felt, and the runner's own record
 * in a band. An entry is a **kit** here, and a garment a **piece**.
 *
 * Temperatures are Celsius and distances metres: the app writes them in
 * the runner's units. A verdict and an audience take the words the read
 * API uses (`./runs`). A value with nothing to say is left out.
 *
 * Built on call, as every schema the Worker holds is. `names` is where the
 * OpenAPI document names the shapes several answers hold.
 */
import { z } from "zod";

import { CONDITIONS_SOURCES } from "../conditions";
import {
  GARMENT_BRAND_MAX,
  GARMENT_NAME_MAX,
  garmentCategories,
  garmentLayers,
  uiGroups,
} from "../garments";
import {
  effortSchema,
  rpeSchema,
  RUN_METERS_MAX,
  RUN_SECONDS_MAX,
} from "../runs";
import { entryTagSchema, itemFlagSchema, verdictScale } from "../verdicts";
import { manualSkySchema, weatherReadingShape } from "../weather";
import { rowIdSchema } from "../../ids";
import { celsius, COUNT_MAX, listUpTo, textUpTo } from "../../sized";
import { seenRevisionSchema } from "../../seen-revision";
import { celsiusQuery, countSchema, LINK_MAX, PHOTO_PATH_MAX } from "./closet";
import {
  apiIdSchema,
  apiSchemaNames,
  instantSchema,
  named,
  PAGE_MAX,
  type ApiSchemaNames,
} from "./reads";
import { KIT_MAX, RUN_CURSOR_LENGTH, verdictWords, whenSchema } from "./runs";

/**
A sentence or a provider's words for the sky, at its longest.
*/
const WORDS_MAX = 500;

/**
A label's: a day, a type word, a handle, a zone, a device.
*/
const LABEL_MAX = 80;

/**
The most photos, removals or band runs an answer lists: far past any run's.
*/
const LISTED_MAX = 200;

/**
A start on its own clock, with its offset: `2026-03-03T06:42:00-05:00`.
*/
const START_MAX = 25;

/**
Who may see a kit, in the words the app draws: PRIVATE, SHARED, PUBLIC.
*/
export const kitVisibilities = ["private", "shared", "public"] as const;

function verdictSchema() {
  return z.enum(Object.values(verdictWords()));
}

/**
 * A run's conditions: its starting hour, the coldest and warmest it got,
 * and whose reading it is. `visualcrossing` is the provider's, which the
 * app credits beside it; `manual` is a band its runner set, with the
 * `sky` they picked.
 */
function conditionsSchema() {
  const { tempC, feelsLikeC, precipMm, windKph, condition } =
    weatherReadingShape();
  return z.strictObject({
    tempC,
    feelsLikeC,
    precipMm,
    windKph,
    condition,
    source: z.enum(CONDITIONS_SOURCES),
    sky: manualSkySchema.optional(),
    span: z.strictObject({
      minTempC: celsius(),
      maxTempC: celsius(),
      minFeelsLikeC: celsius(),
      maxFeelsLikeC: celsius(),
    }),
  });
}

type ConditionsSchema = ReturnType<typeof conditionsSchema>;

function pieceNameShape() {
  return { id: apiIdSchema(), name: textUpTo(GARMENT_NAME_MAX) };
}

/**
 * A piece the picker offers: whether it matches the run's conditions, and
 * whether nobody has said yet where it works (`untested`, which matches).
 */
function optionSchema() {
  const path = z.string().max(PHOTO_PATH_MAX).startsWith("/v1/closet/pieces/");
  return z.strictObject({
    ...pieceNameShape(),
    brand: textUpTo(GARMENT_BRAND_MAX).nullable(),
    category: z.enum(garmentCategories),
    layer: z.enum(garmentLayers).nullable(),
    kind: textUpTo(LABEL_MAX),
    matches: z.boolean(),
    untested: z.boolean(),
    photo: z.strictObject({ thumb: path, card: path, full: path }).optional(),
  });
}

/**
 * What the runner can put on a run. `kitId` is the kit the run already
 * has, which an attach never replaces; `weatherPending`, that its weather
 * is on its way and the suggestion with it.
 */
function kitOptionsSchema(conditions: ConditionsSchema) {
  const group = z.strictObject({
    group: z.enum(uiGroups),
    matchCount: countSchema(),
    hiddenCount: countSchema(),
    pieces: listUpTo(optionSchema(), COUNT_MAX),
  });
  return z.strictObject({
    distanceM: z.number().min(0).max(RUN_METERS_MAX),
    conditions: conditions.optional(),
    weatherPending: z.boolean(),
    kitId: apiIdSchema().optional(),
    groups: listUpTo(group, uiGroups.length),
  });
}

/**
When a run started, on its own clock, and that clock's zone when one is known.
*/
function startShape() {
  return {
    startedAt: z.iso.datetime({ offset: true }).max(START_MAX),
    timeZone: textUpTo(LABEL_MAX).optional(),
  };
}

/**
 * The runner's own kit worn nearest these conditions. It may name a piece
 * retired since, which the options do not list and an attach refuses.
 */
function suggestedKitSchema(conditions: ConditionsSchema) {
  return z.strictObject({
    id: apiIdSchema(),
    pieceIds: listUpTo(apiIdSchema(), KIT_MAX),
    ...startShape(),
    conditions,
    feelsLikeDeltaC: z.number().min(0).max(300),
  });
}

/**
 * What a kit says wherever it is drawn, on its own or in the feed.
 * `runner.id` is the account's, which is not a ULID.
 */
function kitCardShape(conditions: ConditionsSchema) {
  const photo = z.string().max(PHOTO_PATH_MAX).startsWith("/v1/kits/");
  return {
    id: apiIdSchema(),
    runId: apiIdSchema(),
    runner: z.strictObject({
      id: rowIdSchema,
      handle: textUpTo(LABEL_MAX).optional(),
    }),
    own: z.boolean(),
    createdAt: instantSchema(),
    ...startShape(),
    distanceM: z.number().min(0).max(RUN_METERS_MAX),
    durationS: z.number().int().min(0).max(RUN_SECONDS_MAX),
    indoor: z.boolean(),
    device: textUpTo(LABEL_MAX).optional(),
    conditions: conditions.optional(),
    verdict: verdictSchema().optional(),
    tags: listUpTo(entryTagSchema, entryTagSchema.options.length),
    photos: listUpTo(photo, LISTED_MAX),
    usefulCount: countSchema(),
    markedUseful: z.boolean(),
    underReview: z.boolean(),
  };
}

/**
 * A kit as this runner may see it. `effort`, `revision` and each piece's
 * `flag` are its own runner's alone, and left out for anyone else.
 * `revision` is what a verdict sends back as the state it saw.
 */
function kitSchema(conditions: ConditionsSchema) {
  const piece = z.strictObject({
    ...pieceNameShape(),
    brand: textUpTo(GARMENT_BRAND_MAX).optional(),
    category: z.enum(garmentCategories),
    layer: z.enum(garmentLayers).optional(),
    kind: textUpTo(LABEL_MAX).optional(),
    flag: itemFlagSchema.optional(),
    url: textUpTo(LINK_MAX).optional(),
  });
  const effort = z.strictObject({
    chosen: effortSchema.optional(),
    watchRpe: rpeSchema.optional(),
  });
  return z.strictObject({
    ...kitCardShape(conditions),
    visibility: z.enum(kitVisibilities),
    pieces: listUpTo(piece, KIT_MAX),
    effort: effort.optional(),
    revision: countSchema().optional(),
  });
}

/**
 * A page of the Following feed, newest first: `next` is the following
 * page's cursor, absent on the last. `following` is how many runners the
 * viewer follows, which tells an empty feed from one with nobody in it.
 */
function feedSchema(conditions: ConditionsSchema) {
  const card = z.strictObject({
    ...kitCardShape(conditions),
    pieceNames: listUpTo(textUpTo(GARMENT_NAME_MAX), KIT_MAX),
  });
  return z.strictObject({
    data: listUpTo(card, PAGE_MAX),
    next: textUpTo(RUN_CURSOR_LENGTH).optional(),
    following: countSchema(),
  });
}

/**
One of the runner's last runs in a band, its day as the app draws it ("Aug 14").
*/
function bandRunSchema(conditions: ConditionsSchema) {
  const piece = z.strictObject(pieceNameShape());
  return z.strictObject({
    kitId: apiIdSchema(),
    runId: apiIdSchema(),
    day: textUpTo(LABEL_MAX),
    verdict: verdictSchema(),
    conditions,
    pieces: listUpTo(piece, KIT_MAX),
  });
}

export function dataOf<Data extends z.ZodType>(data: Data) {
  return z.strictObject({ data });
}

/**
The answers that hold a run's conditions, over one schema of them.
*/
export function kitSchemas(names: ApiSchemaNames = apiSchemaNames()) {
  const conditions = named(names, "RunConditions", conditionsSchema());
  // No `kit` when no kit of the runner's is near.
  const suggested = z.strictObject({
    kit: suggestedKitSchema(conditions).optional(),
  });
  return {
    options: dataOf(kitOptionsSchema(conditions)),
    suggested: dataOf(suggested),
    one: dataOf(kitSchema(conditions)),
    bandRuns: dataOf(listUpTo(bandRunSchema(conditions), LISTED_MAX)),
    feed: feedSchema(conditions),
  };
}

/**
 * What the Desk took off a run, newest first: the runner's kit or a photo
 * on it, and the one sentence its author is told.
 */
export function runRemovalsSchema() {
  const removal = z.strictObject({
    id: apiIdSchema(),
    removed: z.enum(["kit", "photo"]),
    sentence: textUpTo(WORDS_MAX),
  });
  return dataOf(listUpTo(removal, LISTED_MAX));
}

/**
 * `since` keeps out a removal from before it: a kit's own page asks from
 * its `createdAt`, since a run can have had another kit.
 */
export function runRemovalsQueryShape() {
  return { since: whenSchema("from").optional() };
}

/**
`POST /v1/kits`' body: the run, and what was worn on it.
*/
export function newKitBodySchema() {
  return z.strictObject({
    runId: apiIdSchema(),
    pieceIds: listUpTo(apiIdSchema(), KIT_MAX),
  });
}

/**
The kit an attach made or a verdict was saved on.
*/
export function kitIdSchema() {
  return dataOf(z.strictObject({ id: apiIdSchema() }));
}

/**
 * `POST /v1/kits/{kitId}/verdict`'s body, whole: the tags are the kit's
 * from now on, and a piece in `flags` with no `flag` has its flag taken
 * off. `effort` is sent only when the runner picked one. `revision` is the
 * kit's as the app read it.
 */
export function verdictBodySchema() {
  const flag = z.strictObject({
    pieceId: apiIdSchema(),
    flag: itemFlagSchema.optional(),
  });
  return z.strictObject({
    verdict: verdictSchema(),
    visibility: z.enum(kitVisibilities),
    tags: listUpTo(entryTagSchema, entryTagSchema.options.length),
    flags: listUpTo(flag, KIT_MAX),
    effort: effortSchema.optional(),
    revision: seenRevisionSchema,
  });
}

/**
 * A 5 °C band as a query names it: its floor in Celsius.
 */
export function bandQueryShape() {
  return { bandFloorC: celsiusQuery() };
}

/**
A band, and a kit to leave out of its own history.
*/
export function bandHistoryQueryShape() {
  return { ...bandQueryShape(), excludeKitId: apiIdSchema().optional() };
}

/**
 * How each piece of a kit has done in a band, over the runner's other
 * runs there, and the tags they have used there: what the app's
 * "Anything specific?" is chosen from.
 */
export function kitSignalsSchema() {
  const count = countSchema();
  const piece = z.strictObject({
    pieceId: apiIdSchema(),
    total: count,
    dialed: count,
    colder: count,
    warmer: count,
  });
  const used = z.strictObject({ tag: entryTagSchema, uses: count });
  const signals = z.strictObject({
    pieces: listUpTo(piece, KIT_MAX),
    tags: listUpTo(used, entryTagSchema.options.length),
  });
  return dataOf(signals);
}

/**
The runner's verdicts in a band, each of the scale's with its count, coldest first.
*/
export function bandVerdictsSchema() {
  const counted = z.strictObject({
    verdict: verdictSchema(),
    count: countSchema(),
  });
  return dataOf(listUpTo(counted, verdictScale.length));
}

/**
The runner's kits in a band, and how many of them wore the piece.
*/
export function closetPieceWearSchema() {
  const wear = z.strictObject({ worn: countSchema(), total: countSchema() });
  return dataOf(wear);
}

/**
 * Whether the runner's runs count in the anonymous totals, and the
 * switch's revision for its next press.
 */
export function apiAccountTotalsSchema() {
  return z.strictObject({
    countInTotals: z.boolean(),
    revision: countSchema(),
  });
}
