/**
 * The faces and emoji a share card falls back to (#966, design 343): any
 * script or emoji a runner can type, drawn from files we serve ourselves.
 *
 * The bundled faces (`render.ts`) draw the card's own words. When text
 * holds a character none of them has, satori asks `loadAdditionalAsset`
 * for it, naming the script it saw (`ja-JP`, `ar-AR`, … or `unknown`) or
 * `emoji`. This answers from the `STATIC` bucket's `fonts/` prefix (owner,
 * 2026-11-22; its own bucket, 2026-12-07), never from a font CDN: a face is cut into slices of its
 * characters, and only the slices a card's text needs are read; an emoji
 * is one Noto Emoji SVG (owner, 2026-12-06).
 *
 * **A card never fails over a glyph** (law 5). A read that fails, finds
 * nothing or takes longer than its timeout answers nothing, and satori
 * draws the box it drew before.
 *
 * `scripts/card-fonts.ts` makes the slices and SVGs, uploads them, and
 * writes `card-faces.ts`, the table that says which slice holds which
 * characters; the keys below are the one place both read them from.
 */
import type { SatoriOptions } from "@cf-wasm/og/workerd";
import { z } from "zod";

/**
 * A face cut into slices. Each slice holds the face's characters from its
 * first codepoint to its last, inclusive, and the slices are in order.
 * `locale` is the satori language a face is for, when it is for one: a
 * Han character is drawn by the face of the language satori saw it in.
 */
export interface CardFace {
  readonly name: string;
  readonly locale?: string | undefined;
  readonly slices: readonly (readonly [first: number, last: number])[];
}

const sliceSchema = z.tuple([z.number().int(), z.number().int()]);

const cardFacesSchema = z.array(
  z.object({
    name: z.string().min(1),
    locale: z.string().min(1).optional(),
    slices: z.array(sliceSchema),
  }),
);

/**
 * The generated table (`card-faces.json`, written by
 * `scripts/card-fonts.ts`) as faces. A JSON file rather than a module, so
 * its thousand-odd rows are data to Stryker, not static mutants; parsed
 * here, so a table that lost its shape fails the first card's test
 * rather than reading the wrong slice.
 */
export function cardFaces(table: unknown): readonly CardFace[] {
  return cardFacesSchema.parse(table);
}

/**
Where every fallback asset lives in `STATIC` (owner, 2026-11-22 and 2026-12-07).
*/
export const CARD_ASSET_PREFIX = "fonts/";

/**
The key of one slice of a face.
*/
export function sliceKey(face: string, index: number): string {
  return `${CARD_ASSET_PREFIX}${face}/${String(index)}.woff`;
}

const VARIATION_SELECTOR = 0xfe_0f;

/**
 * The key of an emoji's SVG, named as Noto Emoji names its files: each
 * codepoint in lower-case hex of four digits or more, joined by `_`, with
 * the emoji variation selector dropped (`🏃‍♀️` is
 * `emoji_u1f3c3_200d_2640`, `#️⃣` is `emoji_u0023_20e3`, and a flag is
 * its two regional indicators, `🇺🇸` `emoji_u1f1fa_1f1f8`).
 */
export function emojiKey(grapheme: string): string {
  const name = Array.from(
    grapheme,
    (character) => character.codePointAt(0) ?? 0,
  )
    .filter((codepoint) => codepoint !== VARIATION_SELECTOR)
    .map((codepoint) => codepoint.toString(16).padStart(4, "0"))
    .join("_");
  return `${CARD_ASSET_PREFIX}emoji/emoji_u${name}.svg`;
}

/**
 * The slice of a face that holds a codepoint, if any does. The slices are
 * in order and few, so a scan is enough.
 */
function sliceHolding(face: CardFace, codepoint: number): number | undefined {
  const index = face.slices.findIndex(
    ([first, last]) => codepoint >= first && codepoint <= last,
  );
  return index === -1 ? undefined : index;
}

/**
 * The face and slice a codepoint is read from, for text satori saw as
 * `language`: the face for that language first, then every face in the
 * table's order. That second pass meets the language's face again, which
 * changes nothing: the first face holding the codepoint is the answer.
 */
function sliceFor(
  faces: readonly CardFace[],
  language: string,
  codepoint: number,
): { face: string; index: number } | undefined {
  const ordered = [
    ...faces.filter((face) => face.locale === language),
    ...faces,
  ];
  for (const face of ordered) {
    const index = sliceHolding(face, codepoint);
    if (index !== undefined) return { face: face.name, index };
  }
  return undefined;
}

/**
 * The slices a segment's characters need, each slice once.
 */
function slicesFor(
  faces: readonly CardFace[],
  language: string,
  segment: string,
): { face: string; index: number }[] {
  const keys = new Set<string>();
  const slices: { face: string; index: number }[] = [];
  const characters = new Set(segment);
  for (const character of characters) {
    const slice = sliceFor(faces, language, character.codePointAt(0) ?? 0);
    if (slice === undefined) continue;
    const key = sliceKey(slice.face, slice.index);
    if (keys.has(key)) continue;
    keys.add(key);
    slices.push(slice);
  }
  return slices;
}

/**
 * Where the assets are read from: `STATIC`, or a test's own. Only what the
 * loader reads of a bucket's `get`, so a test needs no whole bucket.
 */
export interface AssetStore {
  get(
    key: string,
  ): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null | undefined>;
}

/**
 * What the loader keeps between cards: an isolate reads a slice once.
 * Capped, so a run of cards in many scripts cannot grow it without end.
 */
export const CARD_ASSET_CACHE_LIMIT = 64;

/**
 * The isolate's assets by key: the bytes read, or `undefined` for a key
 * the store holds nothing under.
 */
export type CardAssetCache = Map<string, ArrayBuffer | undefined>;

type Loader = NonNullable<SatoriOptions["loadAdditionalAsset"]>;

interface LoaderDeps {
  readonly store: AssetStore;
  readonly faces: readonly CardFace[];
  /**
  How long one read may take before the card is drawn without it.
  */
  readonly timeoutMs: number;
  readonly cache: CardAssetCache;
  /**
  Where a store that fails is seen (law 7): the card still draws.
  */
  readonly report: (error: unknown, context: Record<string, string>) => void;
}

/**
 * One asset's bytes, from the cache or the store, or nothing: a miss, a
 * failure or a read past the timeout all answer `undefined`. A miss is
 * kept, so an emoji with no SVG costs one read an isolate, not one a card;
 * a failure or a late read is not, so the next card asks again. A failure
 * is reported; a late read is the timeout doing its job, and is not.
 */
async function read(
  deps: LoaderDeps,
  key: string,
): Promise<ArrayBuffer | undefined> {
  if (deps.cache.has(key)) return deps.cache.get(key);
  const late = new Promise<undefined>((resolve) => {
    AbortSignal.timeout(deps.timeoutMs).addEventListener("abort", () => {
      resolve(undefined);
    });
  });
  const fetched = async (): Promise<{ bytes: ArrayBuffer | undefined }> => {
    const object = await deps.store.get(key);
    return { bytes: await object?.arrayBuffer() };
  };
  try {
    const answer = await Promise.race([fetched(), late]);
    if (answer === undefined) return undefined;
    if (deps.cache.size >= CARD_ASSET_CACHE_LIMIT) deps.cache.clear();
    deps.cache.set(key, answer.bytes);
    return answer.bytes;
  } catch (error) {
    deps.report(error, { surface: "og.cardAsset" });
    return undefined;
  }
}

/**
An SVG's bytes as the data URL satori draws an emoji from.
*/
function svgDataUrl(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCodePoint(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * Satori's `loadAdditionalAsset`, answered from the store. An emoji is its
 * SVG, or nothing; any other text is the slices that hold its characters,
 * each under a name of its own so no slice stands in for another.
 */
export function cardAssetLoader(deps: LoaderDeps): Loader {
  return async (language, segment) => {
    type LoadedFont = Exclude<Awaited<ReturnType<Loader>>, string>[number];
    if (language === "emoji") {
      const bytes = await read(deps, emojiKey(segment));
      return bytes === undefined ? [] : svgDataUrl(bytes);
    }
    const slices = slicesFor(deps.faces, language, segment);
    const loaded = await Promise.all(
      slices.map(async ({ face, index }): Promise<LoadedFont | undefined> => {
        const data = await read(deps, sliceKey(face, index));
        return data === undefined
          ? undefined
          : {
              name: `${face}-${String(index)}`,
              data,
              weight: 400,
              style: "normal",
            };
      }),
    );
    return loaded.filter((font) => font !== undefined);
  };
}
