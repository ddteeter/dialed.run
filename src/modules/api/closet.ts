/**
 * `/v1/closet/pieces…` (design 374 §B3): the app's closet on its session,
 * read through the same `closet/ops` functions the web's server functions
 * call, so the two cannot answer differently. Each answer is mapped to the
 * wire here, by plain functions: times to RFC 3339, a value with nothing
 * to say left out (a column's own NULL passes as it is),
 * a stored photo to the app's own path at each size, and nothing that
 * names the runner or the photo's stored key.
 */
import type { z } from "zod";

import { coreDb, primaryCoreDb } from "../../env";
import type {
  addedPieceSchema,
  closetPieceBandsSchema,
  closetSchemas,
  newPieceBodySchema,
} from "../../lib/contracts/api-v1/closet";
import { apiInstant, apiInstantIfAny } from "../../lib/contracts/api-v1/reads";
import { unlessNotFound } from "../../lib/errors";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { garmentVersionId, type PhotoSize } from "../../lib/garment-photo-key";
import { Created, Served } from "./answers";
import type { ClosetItemView, WardrobeItemRow } from "../closet";
import {
  createItemWithProduct,
  getItemDetailWithPairs,
  isPhotoBeingChecked,
  itemPhotoResponse,
  listItems,
} from "../closet/ops";
import { garmentBandCountOrNone } from "../feed/ops";

type Schemas = ReturnType<typeof closetSchemas>;
type WireList = z.input<Schemas["list"]>;
type WireOne = z.input<Schemas["one"]>;
type WirePiece = WireList["data"][number];
type WireDetail = WireOne["data"];

/**
What `listItems` answers, as the web's closet reads it.
*/
type ClosetListing = Awaited<ReturnType<typeof listItems>>;

/**
What `getItemDetailWithPairs` answers, as garment detail reads it.
*/
type PieceDetail = Awaited<ReturnType<typeof getItemDetailWithPairs>>;

/**
`/v1/closet/pieces`' filters, as its query parsed them.
*/
type ClosetQuery = Parameters<typeof listItems>[2];

/**
`value`, or nothing for the wire to write: a key it leaves out.
*/
function orNone<Value>(value: Value | null | undefined): Value | undefined {
  return value ?? undefined;
}

/**
 * The app's path to a piece's photo at `size`, versioned as the web's
 * address is, so a replaced photo is a new path.
 */
function photoPath(itemId: string, version: string, size: PhotoSize): string {
  return `/v1/closet/pieces/${itemId}/photos/${size}?v=${version}`;
}

/**
The app's paths to one version of a piece's photo, at each size the web serves.
*/
export function photoPathsOf(itemId: string, version: string) {
  return {
    thumb: photoPath(itemId, version, "thumb"),
    card: photoPath(itemId, version, "card"),
    full: photoPath(itemId, version, "full"),
  };
}

/**
 * `item`'s photo at each size the web serves, and whether it is still
 * being checked; `null` when it has none.
 */
function photoOf(item: WardrobeItemRow): WirePiece["photo"] {
  const { id, photoKey } = item;
  if (photoKey === null) return undefined;
  return {
    ...photoPathsOf(id, garmentVersionId(photoKey)),
    checking: isPhotoBeingChecked(item),
  };
}

/**
What every piece the API answers holds, read from the closet's row.
*/
function coreOf(item: WardrobeItemRow) {
  return {
    id: item.id,
    name: item.name,
    brand: item.brand,
    category: item.category,
    type: item.type,
    retired: item.retired,
    // The column's own NULL while the piece is in use.
    retiredAt:
      item.retiredAt === null ? item.retiredAt : apiInstant(item.retiredAt),
    addedAt: apiInstant(item.createdAt),
  };
}

type Attributes = WirePiece["stated"];

/**
The four attributes a piece is read by, each left out when nothing says.
*/
function attributesOf(attributes: {
  readonly weight: Attributes["weight"] | null;
  readonly fabric: Attributes["fabric"] | null;
  readonly windResistant: boolean | null | undefined;
  readonly waterResistant: boolean | null | undefined;
}): Attributes {
  return {
    weight: orNone(attributes.weight),
    fabric: orNone(attributes.fabric),
    windResistant: orNone(attributes.windResistant),
    waterResistant: orNone(attributes.waterResistant),
  };
}

type View = Omit<ClosetItemView, "reading">;

/**
A piece's record, or nothing for one the closet has none for.
*/
function recordOf(performance: View["performance"]): WirePiece["record"] {
  if (performance === undefined) return undefined;
  const { summary, buckets, pairsWith } = performance;
  return {
    runCount: summary.runCount,
    verdictCount: summary.verdictCount,
    dialedCount: summary.dialedCount,
    warmCount: summary.warmCount,
    coldCount: summary.coldCount,
    lastWornAt: apiInstantIfAny(summary.lastWornAt),
    mileageM: summary.mileageM,
    buckets,
    pairsWith: pairsWith.map(({ itemId, count }) => ({
      pieceId: itemId,
      count,
    })),
  };
}

/**
What the list and the detail both say of a piece.
*/
function pieceOf(view: View): Omit<WirePiece, "reading"> {
  const { item, tempRange } = view;
  return {
    ...coreOf(item),
    group: view.uiGroup,
    generic: view.isGeneric,
    layer: item.layer,
    size: item.size,
    color: item.color,
    colorName: item.colorName,
    colorHex: item.colorHex,
    visibility: item.visibilityLevel,
    gender: item.gender,
    stated: attributesOf(item),
    effective: attributesOf(view.effective),
    range:
      tempRange === undefined
        ? undefined
        : { lowC: orNone(tempRange.lowC), highC: orNone(tempRange.highC) },
    record: recordOf(view.performance),
    photo: photoOf(item),
  };
}

/**
The closet's list, as the wire writes it.
*/
function closetListOf(listing: ClosetListing): WireList {
  return {
    data: listing.items.map((view) => ({
      ...pieceOf(view),
      reading: view.reading,
    })),
    totalCount: listing.totalCount,
  };
}

type Outcome = WireDetail["link"]["outcome"];

/**
What enrichment made of a piece's link, as the wire writes it.
*/
function outcomeOf(outcome: PieceDetail["linkDetail"]["outcome"]): Outcome {
  if (outcome === undefined) return undefined;
  switch (outcome.kind) {
    case "found":
    case "nothing": {
      return { kind: outcome.kind, source: orNone(outcome.source) };
    }
    case "unread": {
      return {
        kind: outcome.kind,
        source: orNone(outcome.source),
        retrying: outcome.isRetrying,
      };
    }
    case "mismatch":
    case "reading":
    case "noIdentity":
    case "unconfirmed":
    case "noProduct": {
      return { kind: outcome.kind };
    }
  }
}

/**
One piece in full, as the wire writes it.
*/
function pieceDetailOf(detail: PieceDetail): WireOne {
  const { productDefaults, composition, linkDetail } = detail;
  return {
    data: {
      ...pieceOf(detail),
      defaults:
        productDefaults === undefined
          ? undefined
          : {
              ...attributesOf(productDefaults),
              categoryHint: productDefaults.categoryHint,
            },
      composition:
        composition === undefined
          ? undefined
          : {
              verbatim: orNone(composition.verbatim),
              parts: [...composition.parts],
            },
      link: {
        url: orNone(linkDetail.link),
        outcome: outcomeOf(linkDetail.outcome),
        specSource: orNone(linkDetail.specSource),
      },
      pairs: detail.pairedItems.map(({ item, count }) => ({
        piece: { ...coreOf(item), photo: photoOf(item) },
        count,
      })),
    },
  };
}

interface InSession {
  readonly session: ApiSession;
}

/**
`GET /v1/closet/pieces`: the runner's closet, as the web's grid lists it.
*/
export async function closetPieces({
  session,
  query,
}: InSession & { readonly query: ClosetQuery }): Promise<WireList> {
  return closetListOf(await listItems(coreDb(), session.userId, query));
}

/**
 * `GET /v1/closet/pieces/{pieceId}`: one of the runner's pieces in full,
 * or nothing for an id that is not theirs, which answers as a made-up id.
 */
export async function closetPiece({
  session,
  params,
}: InSession & { readonly params: { readonly pieceId: string } }): Promise<
  WireOne | undefined
> {
  const detail = await unlessNotFound(() =>
    getItemDetailWithPairs(coreDb(), session.userId, params.pieceId),
  );
  return detail === undefined ? undefined : pieceDetailOf(detail);
}

/**
 * `GET /v1/closet/pieces/{pieceId}/photos/{size}`: the photo as the
 * web's photo route serves it, a 304 when `ifNoneMatch` already names
 * it, or nothing for a piece that is not the runner's or has no photo.
 */
export async function closetPhoto({
  session,
  params,
  query,
  ifNoneMatch,
}: InSession & {
  readonly params: { readonly pieceId: string; readonly size: PhotoSize };
  readonly query: { readonly v?: string | undefined };
  readonly ifNoneMatch: string | undefined;
}): Promise<Served | undefined> {
  const response = await itemPhotoResponse(
    coreDb(),
    session.userId,
    params.pieceId,
    params.size,
    ifNoneMatch,
    query.v,
  );
  if (response === undefined) return undefined;
  // The answer is the bearer's alone: a cache on a device two runners
  // share keeps one copy per bearer, never hands one runner's photo to
  // the other.
  response.headers.set("vary", "Authorization");
  return new Served(response);
}

/**
 * `POST /v1/closet/pieces`: the piece saved as the web's Add saves it,
 * once per key. A repeat answers the piece the first made, and is refused
 * (`CONFLICT`) once that piece is deleted.
 */
export async function addPiece({
  session,
  body,
  idempotencyKey,
}: InSession & {
  readonly body: z.output<ReturnType<typeof newPieceBodySchema>>;
  readonly idempotencyKey: string;
}): Promise<Created> {
  const { id } = await createItemWithProduct(
    primaryCoreDb(),
    session.userId,
    body.garment,
    idempotencyKey,
  );
  const added: z.input<ReturnType<typeof addedPieceSchema>> = { data: { id } };
  return new Created(added, `/v1/closet/pieces/${id}`);
}

/**
 * `GET /v1/closet/pieces/{pieceId}/bands`: the bands the runner's piece
 * has a record in. An id that is not theirs has a record in none.
 */
export async function closetPieceBands({
  session,
  params,
}: InSession & { readonly params: { readonly pieceId: string } }): Promise<
  z.input<ReturnType<typeof closetPieceBandsSchema>>
> {
  const bandCount = await garmentBandCountOrNone(
    coreDb(),
    session.userId,
    params.pieceId,
  );
  return { data: { bandCount } };
}
