import { afterEach, describe, expect, it, vi } from "vitest";

import { env } from "../../src/env";
import {
  cardFaces,
  emojiKey,
  sliceKey,
  type AssetStore,
  type CardFace,
} from "../../src/modules/ops/public-web/og/card-assets";
import faceTable from "../../src/modules/ops/public-web/og/card-faces.json";
import {
  EntryCard,
  type EntryCardData,
} from "../../src/modules/ops/public-web/og/cards";
import {
  CARD_ASSET_TIMEOUT_MS,
  renderCardSvg,
  type CardAssets,
} from "../../src/modules/ops/public-web/og/render";
import arabic from "../fixtures/card-fonts/ar.woff.bin";
import runner from "../fixtures/card-fonts/emoji_u1f3c3.svg?raw";
import kana from "../fixtures/card-fonts/jp.woff.bin";
import hangul from "../fixtures/card-fonts/kr.woff.bin";

/**
 * A share card in any script and with any emoji (#966, design 343): text
 * the bundled faces lack is drawn from our own store, and nothing else is
 * asked. The fixtures are Noto faces cut to the few characters below, and
 * one Noto Emoji SVG.
 */

const KIT = ["ジャケット", "재킷", "سترة", "Shell 🏃"];

const ENTRY: EntryCardData = {
  handle: "maya_runs",
  day: "Sat Oct 18",
  conditions: { feelsLike: "38°", sky: "damp" },
  verdict: 0,
  stats: "6.2 mi",
  kit: KIT,
  isCredited: true,
};

const FACES: readonly CardFace[] = [
  { name: "fixture-jp", locale: "ja-JP", slices: [[0x30_a0, 0x30_ff]] },
  { name: "fixture-kr", locale: "ko-KR", slices: [[0xac_00, 0xd7_a3]] },
  { name: "fixture-ar", locale: "ar-AR", slices: [[0x06_00, 0x06_ff]] },
];

/**
 * The store's objects by key. Built when a test runs, not while the file
 * is collected (#1844).
 */
function fixtureObjects(): Readonly<Record<string, ArrayBuffer>> {
  return {
    [sliceKey("fixture-jp", 0)]: kana,
    [sliceKey("fixture-kr", 0)]: hangul,
    [sliceKey("fixture-ar", 0)]: arabic,
    [emojiKey("🏃")]: new TextEncoder().encode(runner).buffer,
  };
}

/**
A store of the fixtures that records what it was asked for.
*/
function fixtureStore(): AssetStore & { asked: string[] } {
  const asked: string[] = [];
  const objects = fixtureObjects();
  return {
    asked,
    get: (key) => {
      asked.push(key);
      const object = objects[key];
      return Promise.resolve(
        object === undefined
          ? undefined
          : { arrayBuffer: () => Promise.resolve(object) },
      );
    },
  };
}

/**
 * Every request a render makes outside the store, refused, so a render
 * that asked a font CDN would show it here.
 */
function watchTheNetwork(): string[] {
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    asked.push(input instanceof Request ? input.url : String(input));
    return Promise.reject(new Error("no network in a card render"));
  });
  return asked;
}

async function svgOf(
  kit: readonly string[],
  assets: CardAssets,
): Promise<string> {
  const response = await renderCardSvg(
    <EntryCard entry={{ ...ENTRY, kit: [...kit] }} />,
    assets,
  );
  return response.text();
}

const EMPTY: AssetStore = { get: () => Promise.resolve(undefined) };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a card in any script, with any emoji", () => {
  it("reads each face and emoji its kit needs from the store, and asks nothing else", async () => {
    const network = watchTheNetwork();
    const store = fixtureStore();

    await svgOf(KIT, { store, faces: FACES });

    expect(network).toStrictEqual([]);
    expect(store.asked).toHaveLength(4);
    expect(store.asked).toEqual(
      expect.arrayContaining([
        sliceKey("fixture-ar", 0),
        sliceKey("fixture-jp", 0),
        sliceKey("fixture-kr", 0),
        emojiKey("🏃"),
      ]),
    );
  });

  it.each(KIT.map((name) => [name]))(
    "draws %s from the store, where it drew a box before",
    async (name) => {
      watchTheNetwork();
      const boxed = await svgOf([name], { store: EMPTY, faces: FACES });
      const drawn = await svgOf([name], {
        store: fixtureStore(),
        faces: FACES,
      });

      expect(drawn).not.toBe(boxed);
    },
  );

  it("draws the emoji as its SVG", async () => {
    const svg = await svgOf(["🏃"], { store: fixtureStore(), faces: FACES });
    expect(svg).toContain("<image");
    expect(svg).toContain("data:image/svg+xml;base64,");
  });

  it("still draws the card when the store fails, with the boxes", async () => {
    const failing: AssetStore = {
      get: () => Promise.reject(new Error("bucket is down")),
    };
    const failed = await svgOf(KIT, { store: failing, faces: FACES });
    const boxed = await svgOf(KIT, { store: EMPTY, faces: FACES });

    expect(failed).toBe(boxed);
  });

  it("gives each read two seconds", () => {
    expect(CARD_ASSET_TIMEOUT_MS).toBe(2000);
  });
});

describe("the live card's assets", () => {
  it("are STATIC and the generated table, read once an isolate", async () => {
    // The emoji's SVG in the test STATIC bucket: the live loader finds it
    // there, and the card draws it. An emoji no other test draws, because
    // the isolate keeps what it read: one a file before this had looked
    // for is not asked for again (#1891).
    await env.STATIC.put(emojiKey("🪁"), runner);
    const get = vi.spyOn(env.STATIC, "get");
    try {
      const response = await renderCardSvg(
        <EntryCard entry={{ ...ENTRY, kit: ["🪁"] }} />,
      );
      const first = await response.text();
      const asked = get.mock.calls.length;
      await renderCardSvg(<EntryCard entry={{ ...ENTRY, kit: ["🪁"] }} />);

      expect(first).toContain("data:image/svg+xml;base64,");
      expect(asked).toBe(1);
      expect(get).toHaveBeenCalledTimes(1);
    } finally {
      await env.STATIC.delete(emojiKey("🪁"));
    }
  });
});

function generatedFaces() {
  return cardFaces(faceTable);
}

describe("the generated table", () => {
  it("is refused when a row lost its shape", () => {
    expect(() => cardFaces([{ name: "x", slices: [[1]] }])).toThrow();
    expect(() => cardFaces([{ name: "", slices: [] }])).toThrow();
    expect(() => cardFaces([{ name: "x", locale: "", slices: [] }])).toThrow();
    expect(() => cardFaces([{ name: "x", slices: [[1.5, 2]] }])).toThrow();
    expect(cardFaces([{ name: "x", slices: [[1, 2]] }])).toStrictEqual([
      { name: "x", slices: [[1, 2]] },
    ]);
  });

  it("names each face once", () => {
    const names = generatedFaces().map((face) => face.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("holds each face's slices in order, none overlapping", () => {
    for (const face of generatedFaces()) {
      let previous = -1;
      for (const [first, last] of face.slices) {
        expect(first, face.name).toBeGreaterThan(previous);
        expect(last, face.name).toBeGreaterThanOrEqual(first);
        previous = last;
      }
    }
  });

  it("has a face for each script satori names", () => {
    const locales = new Set(generatedFaces().map((face) => face.locale));
    for (const locale of [
      "ja-JP",
      "ko-KR",
      "zh-CN",
      "zh-TW",
      "zh-HK",
      "th-TH",
      "bn-IN",
      "ar-AR",
      "ta-IN",
      "ml-IN",
      "he-IL",
      "te-IN",
      "devanagari",
      "kannada",
    ]) {
      expect(locales.has(locale), locale).toBe(true);
    }
  });
});
