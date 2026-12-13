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

function instantSchema() {
  return z.iso.datetime().max(INSTANT_LENGTH);
}

/**
An instant in unix seconds, as the API writes it.
*/
export function apiInstant(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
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
    limit: z
      .string()
      .max(3)
      .regex(/^\d+$/u)
      .transform(Number)
      .pipe(z.number().int().min(1).max(PAGE_MAX))
      .optional(),
  };
}

/**
 * A piece (design 130 §Pieces, design 346's indicators): the closet's
 * facts, and whether it is on a shared run, on a public run, and whether
 * its runner's closet is public on the web.
 */
function pieceShape() {
  return {
    id: apiIdSchema(),
    name: z.string().max(GARMENT_NAME_MAX),
    brand: z.string().max(GARMENT_BRAND_MAX).nullable(),
    model: z.string().max(MODEL_MAX).nullable(),
    category: z.enum(garmentCategories),
    type: z.string().max(TYPE_MAX).nullable(),
    retiredAt: instantSchema().nullable(),
    addedAt: instantSchema(),
    onSharedRun: z.boolean(),
    onPublicRun: z.boolean(),
    closetPublic: z.boolean(),
  };
}

/**
 * Each scope's piece. The same members today; a member one scope must
 * not read is added to the other alone.
 */
export function pieceSchemas() {
  return {
    everything: z.strictObject(pieceShape()),
    shared_and_public: z.strictObject(pieceShape()),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}

export type ApiPiece = z.infer<
  z.ZodObject<ReturnType<typeof pieceShape>, z.core.$strict>
>;

/**
`/v1/pieces`: a page of the closet, newest first, by scope.
*/
export function piecesPageSchemas() {
  const pieces = pieceSchemas();
  const page = <S extends ApiTokenScope>(scope: S) =>
    z.strictObject({
      data: z.array(pieces[scope]).max(PAGE_MAX),
      // The following page's cursor; absent on the last page.
      next: z.string().max(CURSOR_MAX).regex(BASE64URL).optional(),
      scope: z.literal(scope),
    });
  return {
    everything: page("everything"),
    shared_and_public: page("shared_and_public"),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}

/**
`/v1/pieces/{pieceId}`: one piece, by scope.
*/
export function onePieceSchemas() {
  const pieces = pieceSchemas();
  const one = <S extends ApiTokenScope>(scope: S) =>
    z.strictObject({ data: pieces[scope], scope: z.literal(scope) });
  return {
    everything: one("everything"),
    shared_and_public: one("shared_and_public"),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}
