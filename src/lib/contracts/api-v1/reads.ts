/**
 * What the read API answers (design 346 §Endpoints), as a caller parses
 * it. Every list is `{ data, next, scope }`, `next` absent on the last
 * page, and one object `{ data, scope }`; members are camelCase; instants are ISO 8601.
 *
 * **One schema per scope.** A token's scope (`everything` or
 * `shared_and_public`) decides what it reads, and each scope's shape is
 * pinned on its own (`test/lib/api-v1-reads.test.ts`), so a field added later
 * is given to a scope on purpose. The API parses each answer through its
 * scope's schema before sending it: a strict object refuses a member it
 * does not name, so a field one scope must not see cannot leak by a
 * slip in a read.
 *
 * Every leaf is bounded where it is built (a string's length or enum, a
 * number's range, an array's size): the shapes are also the API's
 * contract with callers, and nothing in them is open.
 *
 * Each schema is built on call, not at module load (design 363).
 *
 * A contract between deploys and with every caller: within `/v1/` a member
 * is never renamed or repurposed, and only new optional members are added.
 */
import { z } from "zod";

import { type ApiTokenScope } from "../api-tokens";
import {
  GARMENT_BRAND_MAX,
  GARMENT_NAME_MAX,
  garmentCategories,
} from "../garments";

/**
The most rows a page holds, and how many a page holds when `limit` is not given.
*/
export const PAGE_MAX = 200;

/**
A ULID's length: every id the API names is one.
*/
const ID_LENGTH = 26;

/**
`2027-01-15T08:00:00.000Z`'s length: the API writes no longer instant.
*/
const INSTANT_LENGTH = 24;

/**
A catalogue product's name, as `products.ts` holds it.
*/
const MODEL_MAX = 120;

/**
A piece's type: one of the garment types, and never a long one.
*/
const TYPE_MAX = 40;

/**
 * The most a page's `next` may hold, as the contract bounds it for a
 * caller: a cursor the API writes is `CURSOR_LENGTH`.
 */
export const CURSOR_MAX = 36;

/**
A cursor's length: a 26-character id in base64, unpadded.
*/
const CURSOR_LENGTH = 35;

/**
 * A cursor's alphabet. An id is a ULID, whose characters never encode to
 * base64's `+` or `/`, so its cursor is letters and digits alone: base64
 * and base64url at once, and one `atob` always reads.
 */
const CURSOR_CHARACTERS = /^[A-Za-z\d]+$/u;

const ULID = /^[0-9A-HJKMNP-TV-Z]+$/u;

const BASE64URL = /^[\w-]+$/u;

/**
An id as a path parameter: a ULID, refused with a 404 otherwise.
*/
export function apiIdSchema() {
  return z.string().min(ID_LENGTH).max(ID_LENGTH).regex(ULID);
}

export function instantSchema() {
  return z.iso.datetime().max(INSTANT_LENGTH);
}

/**
An instant in unix seconds, as the API writes it.
*/
export function apiInstant(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/**
An instant that may not be there: the API's instant, or nothing.
*/
export function apiInstantIfAny(
  seconds: number | undefined,
): string | undefined {
  return seconds === undefined ? undefined : apiInstant(seconds);
}

/**
 * JSON's `null`, for a member that has no value. Parsed, never written:
 * the lint keeps the literal out of the app.
 */
export function apiNull(): null {
  return z.null().parse(JSON.parse("null"));
}

/**
 * The names the OpenAPI document gives the schemas more than one answer
 * holds (design 346, PR 5): a registry of its own, never zod's global
 * one, since every schema here is built on call and a second build would
 * register each id again. The document's build makes one, hands it to
 * the operation table, and reads it back with
 * `z.toJSONSchema(answer, { metadata: names })`, which then writes a
 * `$ref` to `#/$defs/<id>` wherever a named schema stands.
 *
 * An id is never a row's id followed by a scope (`PieceEverything`):
 * the document names each row's answer that way.
 */
export type ApiSchemaNames = z.core.$ZodRegistry<{ id: string }>;

export function apiSchemaNames(): ApiSchemaNames {
  return z.registry<{ id: string }>();
}

/**
`schema`, named `id` in `names`.
*/
export function named<Schema extends z.ZodType>(
  names: ApiSchemaNames,
  id: string,
  schema: Schema,
): Schema {
  names.add(schema, { id });
  return schema;
}

/**
What an answer holds, for each scope a token may have.
*/
interface ByScope<Everything, SharedAndPublic> {
  readonly everything: Everything;
  readonly shared_and_public: SharedAndPublic;
}

/**
 * Each scope's schema, named for the document: `<name>Everything` and
 * `<name>SharedAndPublic`.
 */
export function namedByScope<
  Everything extends z.ZodType,
  SharedAndPublic extends z.ZodType,
>(
  names: ApiSchemaNames,
  name: string,
  schemas: ByScope<Everything, SharedAndPublic>,
) {
  return {
    everything: named(names, `${name}Everything`, schemas.everything),
    shared_and_public: named(
      names,
      `${name}SharedAndPublic`,
      schemas.shared_and_public,
    ),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}

/**
An id as a cursor: its base64, unpadded (`CURSOR_CHARACTERS` says why that is base64url too).
*/
export function cursorOf(id: string): string {
  return btoa(id).replaceAll("=", "");
}

/**
 * A `cursor` and `limit` as a query gives them. A cursor that is not one
 * the API makes, or does not decode to an id, is refused as `cursor` (a
 * 400), as is a `limit` that is not a whole number from 1 to `PAGE_MAX`.
 */
export function pageQueryShape() {
  return {
    cursor: z
      .string()
      .length(CURSOR_LENGTH)
      .regex(CURSOR_CHARACTERS)
      .transform((cursor) => atob(cursor))
      .pipe(apiIdSchema())
      .optional(),
    limit: limitSchema().optional(),
  };
}

/**
A `limit` as a query gives it: a whole number from 1 to `PAGE_MAX`.
*/
export function limitSchema() {
  return z
    .string()
    .max(3)
    .regex(/^\d+$/u)
    .transform(Number)
    .pipe(z.number().int().min(1).max(PAGE_MAX));
}

/**
 * A page of `item` under `scope`: at most `PAGE_MAX` of them, and the
 * following page's cursor, absent on the last page.
 */
export function pageSchema<S extends ApiTokenScope, Item extends z.ZodType>(
  scope: S,
  item: Item,
  cursorMax: number,
) {
  return z.strictObject({
    data: z.array(item).max(PAGE_MAX),
    next: z.string().max(cursorMax).regex(BASE64URL).optional(),
    scope: z.literal(scope),
  });
}

/**
 * A page of each scope's `items`, by scope: the table hands every answer
 * that holds an item the same schemas, so the document writes each
 * scope's item once.
 */
export function pagesByScope<
  Everything extends z.ZodType,
  SharedAndPublic extends z.ZodType,
>(items: ByScope<Everything, SharedAndPublic>, cursorMax: number) {
  return {
    everything: pageSchema("everything", items.everything, cursorMax),
    shared_and_public: pageSchema(
      "shared_and_public",
      items.shared_and_public,
      cursorMax,
    ),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}

/**
 * What every piece the API answers holds, whoever reads it (design 374,
 * the owner's ruling 2): a token's piece here, and the app's closet
 * piece (`./closet.ts`), which extends it.
 */
export function pieceCoreShape() {
  return {
    id: apiIdSchema(),
    name: z.string().max(GARMENT_NAME_MAX),
    brand: z.string().max(GARMENT_BRAND_MAX).nullable(),
    category: z.enum(garmentCategories),
    type: z.string().max(TYPE_MAX).nullable(),
    // Retired, whether or not it says when: a piece retired before
    // `retiredAt` was kept has none. Always answered; optional to a
    // reader, as every member added within `/v1/` is.
    retired: z.boolean().optional(),
    retiredAt: instantSchema().nullable(),
    addedAt: instantSchema(),
  };
}

/**
 * A piece (design 130 §Pieces, design 346's indicators): the closet's
 * facts, and whether it is on a shared run, on a public run, and whether
 * its runner's closet is public on the web. Its model follows its brand,
 * as it always has on the wire.
 */
function pieceShape() {
  const { id, name, brand, ...core } = pieceCoreShape();
  return {
    id,
    name,
    brand,
    model: z.string().max(MODEL_MAX).nullable(),
    ...core,
    onSharedRun: z.boolean(),
    onPublicRun: z.boolean(),
    closetPublic: z.boolean(),
  };
}

/**
 * Each scope's piece, named for the document. The same members today; a
 * member one scope must not read is added to the other alone.
 */
export function pieceSchemas(names: ApiSchemaNames = apiSchemaNames()) {
  return namedByScope(names, "PieceRecord", {
    everything: z.strictObject(pieceShape()),
    shared_and_public: z.strictObject(pieceShape()),
  });
}

export type ApiPiece = z.infer<
  z.ZodObject<ReturnType<typeof pieceShape>, z.core.$strict>
>;

type PieceSchemas = ReturnType<typeof pieceSchemas>;

/**
 * `/v1/pieces`: a page of the closet, newest first, by scope, over
 * `pieces`.
 */
export function piecesPageSchemas(pieces: PieceSchemas = pieceSchemas()) {
  return pagesByScope(pieces, CURSOR_MAX);
}

/**
`/v1/pieces/{pieceId}`: one piece, by scope, over `pieces`.
*/
export function onePieceSchemas(pieces: PieceSchemas = pieceSchemas()) {
  return {
    everything: z.strictObject({
      data: pieces.everything,
      scope: z.literal("everything"),
    }),
    shared_and_public: z.strictObject({
      data: pieces.shared_and_public,
      scope: z.literal("shared_and_public"),
    }),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}
