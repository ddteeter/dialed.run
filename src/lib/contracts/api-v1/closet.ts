/**
 * The app's closet on the wire (design 374 §B3): what `/v1/closet/pieces`
 * and `/v1/closet/pieces/{pieceId}` answer the app's session. They mirror
 * the web's closet (`listItemsFn`, `getItemFn`), so a piece here says what
 * the closet grid and garment detail show: its group, its working range,
 * the attributes it has once its product's defaults are merged in, its
 * record, and its photo.
 *
 * A piece extends the members every piece the API answers holds
 * (`pieceCoreShape`, the owner's ruling 2). Times are RFC 3339; a photo is
 * an API path, versioned as the web's is, never its stored key. Nothing
 * here names the runner: the session already does. A column's own NULL
 * is the wire's `null`; anything else with nothing to say is left out.
 *
 * Built on call, as every schema the Worker holds is, so none is made at
 * load. `names` is where the OpenAPI document names the shapes two
 * answers hold.
 */
import { z } from "zod";

import {
  colorNames,
  garmentCategories,
  garmentFabrics,
  garmentLayers,
  garmentSchema,
  garmentVisibilities,
  garmentWeights,
  performanceBuckets,
  uiGroups,
} from "../garments";
import { photoSizes } from "../../garment-photo-key";
import { maxPhotoBytes } from "../../photo-constraints";
import { celsius, COUNT_MAX } from "../../sized";
import { RUN_METERS_MAX } from "../runs";
import { PRODUCT_GENDERS } from "../product-genders";
import { EXTRACTED_LIST_MAX, fabricPartSchema } from "../products";
import {
  apiIdSchema,
  apiSchemaNames,
  instantSchema,
  named,
  pieceCoreShape,
  type ApiSchemaNames,
} from "./reads";

/**
A short label a piece's row holds (its size, its colour as typed): never long.
*/
const LABEL_MAX = 40;

/**
A link, or the name of the site a link was read from.
*/
export const LINK_MAX = 2048;

/**
`#rrggbb`.
*/
const HEX_LENGTH = 7;

/**
A photo's API path: `/v1/closet/pieces/{id}/photos/{size}?v={version}`, or a
kit's, which is shorter.
*/
export const PHOTO_PATH_MAX = 120;

/**
A composition's text, as `products` holds it.
*/
const COMPOSITION_MAX = 8192;

/**
A product's category hint, as `products` holds it.
*/
const HINT_MAX = 120;

/**
The pieces a "pairs with" row names at most (`closet/service.ts`' limit).
*/
const PAIRS_MAX = 3;

export function countSchema() {
  return z.number().int().min(0).max(COUNT_MAX);
}

/**
 * The four attributes a piece is read by, each left out when nothing says:
 * as the runner set them, or with the product's defaults merged in.
 */
function attributesShape() {
  return {
    weight: z.enum(garmentWeights).optional(),
    fabric: z.enum(garmentFabrics).optional(),
    windResistant: z.boolean().optional(),
    waterResistant: z.boolean().optional(),
  };
}

/**
 * Where a piece works, in Celsius: each end left out when nothing lighter
 * (or warmer) exists to switch into.
 */
function rangeSchema() {
  const end = celsius().optional();
  return z.strictObject({ lowC: end, highC: end });
}

/**
One "pairs with" chip: the other piece, and the dialed runs they share.
*/
function pairWithSchema() {
  return z.strictObject({ pieceId: apiIdSchema(), count: countSchema() });
}

/**
 * A piece's record: the runs it was worn on, their verdicts, its
 * mileage, the closet's buckets for it, and the pieces it is dialed with
 * most.
 */
function recordSchema() {
  const count = countSchema();
  const bucket = z.enum(performanceBuckets);
  return z.strictObject({
    runCount: count,
    verdictCount: count,
    dialedCount: count,
    warmCount: count,
    coldCount: count,
    lastWornAt: instantSchema().optional(),
    // At most every run counted, each at most the longest a run is.
    mileageM: z
      .number()
      .min(0)
      .max(COUNT_MAX * RUN_METERS_MAX),
    buckets: z.array(bucket).max(performanceBuckets.length),
    pairsWith: z.array(pairWithSchema()).max(PAIRS_MAX),
  });
}

/**
 * A piece's photo at each size the app may ask for (`photoSizes`, which
 * `test/api/closet-contract.test.ts` holds these to), and whether it is
 * still being checked: the closet shows its own runner a photo in review.
 */
function photoSchema() {
  const path = z.string().max(PHOTO_PATH_MAX).startsWith("/v1/closet/pieces/");
  return z.strictObject({
    thumb: path,
    card: path,
    full: path,
    checking: z.boolean(),
  });
}

/**
What a closet piece holds, in the list and in its detail.
*/
function closetPieceShape<Photo extends z.ZodType>(photo: Photo) {
  const label = z.string().max(LABEL_MAX).nullable();
  return {
    ...pieceCoreShape(),
    retired: z.boolean(),
    group: z.enum(uiGroups),
    generic: z.boolean(),
    layer: z.enum(garmentLayers).nullable(),
    size: label,
    color: label,
    colorName: z.enum(colorNames).nullable(),
    colorHex: z.string().length(HEX_LENGTH).nullable(),
    visibility: z.enum(garmentVisibilities).nullable(),
    gender: z.enum(PRODUCT_GENDERS).nullable(),
    stated: z.strictObject(attributesShape()),
    effective: z.strictObject(attributesShape()),
    range: rangeSchema().optional(),
    record: recordSchema().optional(),
    photo: photo.optional(),
  };
}

/**
 * What enrichment made of a piece's link (design 163): one of its
 * outcomes, by `kind`, with the site its specs came from where it has one.
 */
function linkOutcomeSchema() {
  const source = z.string().max(LINK_MAX).optional();
  // Each outcome is its `kind` and what that kind says; the OpenAPI
  // document names each for its place and its kind.
  const variant = <Kind extends string, Shape extends z.core.$ZodLooseShape>(
    kind: Kind,
    shape: Shape,
  ) => z.strictObject({ kind: z.literal(kind), ...shape });
  return z.discriminatedUnion("kind", [
    variant("found", { source }),
    variant("nothing", { source }),
    variant("unread", { source, retrying: z.boolean() }),
    variant("mismatch", {}),
    variant("reading", {}),
    variant("noIdentity", {}),
    variant("unconfirmed", {}),
    variant("noProduct", {}),
  ]);
}

/**
The product's defaults a piece falls back on, and its category hint.
*/
function defaultsSchema() {
  const hint = z.string().max(HINT_MAX).nullable();
  return z.strictObject({ ...attributesShape(), categoryHint: hint });
}

/**
What the piece's product is made of: as published, and in its parts.
*/
function compositionSchema() {
  const parts = z.array(fabricPartSchema).max(EXTRACTED_LIST_MAX);
  const verbatim = z.string().max(COMPOSITION_MAX).optional();
  return z.strictObject({ verbatim, parts });
}

/**
The piece's link, what enrichment made of it, and where its specs came from.
*/
function linkSchema() {
  const url = z.string().max(LINK_MAX).optional();
  return z.strictObject({
    url,
    outcome: linkOutcomeSchema().optional(),
    specSource: url,
  });
}

/**
A piece it pairs with, by name, and the dialed runs they share.
*/
function pairSchema<Photo extends z.ZodType>(photo: Photo) {
  const piece = z.strictObject({
    ...pieceCoreShape(),
    photo: photo.optional(),
  });
  return z.strictObject({ piece, count: countSchema() });
}

/**
 * One piece in full: what the list holds but whether its link is still
 * being read, and the product's defaults, what it is made of, its link
 * and what was read from it, and the pieces it pairs with by name.
 */
function closetPieceDetailSchema<Photo extends z.ZodType>(photo: Photo) {
  return z.strictObject({
    ...closetPieceShape(photo),
    defaults: defaultsSchema().optional(),
    composition: compositionSchema().optional(),
    link: linkSchema(),
    pairs: z.array(pairSchema(photo)).max(PAIRS_MAX),
  });
}

/**
 * The closet's rows' answers: the list (`data`, the closet in the web's
 * order, and `totalCount`, the pieces before the filters a view applies)
 * and one piece. The list is not paged, as the web's is not: it is held
 * only to `COUNT_MAX`, more rows than a closet holds.
 */
export function closetSchemas(names: ApiSchemaNames = apiSchemaNames()) {
  const photo = named(names, "ClosetPhoto", photoSchema());
  const listed = z.strictObject({
    ...closetPieceShape(photo),
    reading: z.boolean(),
  });
  const detail = closetPieceDetailSchema(photo);
  return {
    list: z.strictObject({
      data: z.array(named(names, "ClosetPieceSummary", listed)).max(COUNT_MAX),
      totalCount: countSchema(),
    }),
    one: z.strictObject({
      data: named(names, "ClosetPieceDetail", detail),
    }),
  };
}

/**
The closet photo's path parameter: one of the sizes the web serves.
*/
export function photoSizeSchema() {
  return z.enum(photoSizes);
}

/**
 * A number in `range` as a query gives it, to the hundredth. The document
 * shows the number and not the text, so it says the step too: what it says
 * a caller may send is all it may send.
 */
export function hundredthsQuery(range: z.ZodNumber) {
  return z
    .string()
    .max(7)
    .regex(/^-?\d{1,3}(?:\.\d{1,2})?$/u)
    .transform(Number)
    .pipe(range.multipleOf(0.01));
}

/**
A temperature as a query gives it, in degrees Celsius.
*/
export function celsiusQuery() {
  return hundredthsQuery(celsius());
}

/**
A yes or no as a query gives it: `true` or `false`.
*/
function flagQuery() {
  return z.enum(["true", "false"]).transform((flag) => flag === "true");
}

/**
 * `/v1/closet/pieces`' query: the web closet's filters
 * (`closetFiltersInput`, which `test/api/closet-contract.test.ts` holds
 * this to), each as a query string writes it.
 */
export function closetQueryShape() {
  return {
    category: z.enum(garmentCategories).optional(),
    minTempC: celsiusQuery().optional(),
    maxTempC: celsiusQuery().optional(),
    windResistant: flagQuery().optional(),
    waterResistant: flagQuery().optional(),
    performance: z.enum(performanceBuckets).optional(),
    includeRetired: flagQuery().optional(),
  };
}

/**
 * What a photo's row answers: the stored image's bytes, as the
 * web's photo route serves them, a closet piece's or a kit's. Never parsed: the frame sends the
 * object as it is, and the OpenAPI document writes it as binary.
 */
export function photoBytesSchema(
  mediaType: "image/webp" | "image/jpeg" = "image/webp",
) {
  return z.string().max(maxPhotoBytes()).meta({
    format: "binary",
    contentMediaType: mediaType,
  });
}

/**
 * `POST /v1/closet/pieces`' body: the piece, in the one garment contract
 * every write goes through. Its key is the request's `Idempotency-Key`.
 */
export function newPieceBodySchema() {
  return z.strictObject({ garment: garmentSchema });
}

/**
The piece a save made: its id, which a repeat of the save answers too.
*/
export function addedPieceSchema() {
  return z.strictObject({ data: z.strictObject({ id: apiIdSchema() }) });
}

/**
 * How many temperature bands a piece has a record in, for what deleting it
 * would cost. Left out when it could not be counted.
 */
export function closetPieceBandsSchema() {
  return z.strictObject({
    data: z.strictObject({ bandCount: countSchema().optional() }),
  });
}
