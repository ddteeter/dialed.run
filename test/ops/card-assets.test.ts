import { describe, expect, it, vi } from "vitest";

import {
  CARD_ASSET_CACHE_LIMIT,
  cardAssetLoader,
  emojiKey,
  sliceKey,
  type AssetStore,
  type CardAssetCache,
  type CardFace,
} from "../../src/modules/ops/public-web/og/card-assets";

/**
 * How a share card finds a face or an emoji for text its bundled faces
 * lack (#966, design 343): the keys, the slice it picks, and that it
 * answers something whatever the store does.
 */

const encoder = new TextEncoder();

function bytes(text: string): ArrayBuffer {
  return encoder.encode(text).buffer;
}

/**
 * A store holding `objects` by key, recording every key it was asked
 * for, in order.
 */
function storeOf(objects: Record<string, string> = {}): AssetStore & {
  asked: string[];
} {
  const asked: string[] = [];
  return {
    asked,
    get: (key: string) => {
      asked.push(key);
      const text = objects[key];
      return Promise.resolve(
        text === undefined
          ? undefined
          : {
              arrayBuffer: () => Promise.resolve(bytes(text)),
            },
      );
    },
  };
}

type Report = (error: unknown, context: Record<string, string>) => void;

function loaderFor(
  store: AssetStore,
  {
    faces = [],
    timeoutMs = 1000,
    cache = new Map(),
    report = vi.fn<Report>(),
  }: {
    faces?: readonly CardFace[];
    timeoutMs?: number;
    cache?: CardAssetCache;
    report?: Report;
  } = {},
) {
  return cardAssetLoader({ store, faces, timeoutMs, cache, report });
}

describe("the keys", () => {
  it("names a slice by its face and place", () => {
    expect(sliceKey("noto-sans-jp", 3)).toBe("fonts/noto-sans-jp/3.woff");
  });

  it.each([
    ["🏃", "emoji_u1f3c3"],
    ["🏃‍♀️", "emoji_u1f3c3_200d_2640"],
    ["❤️", "emoji_u2764"],
    ["#️⃣", "emoji_u0023_20e3"],
    ["🇺🇸", "emoji_u1f1fa_1f1f8"],
    ["🏃🏽", "emoji_u1f3c3_1f3fd"],
  ])("names %s as Noto Emoji names it", (emoji, name) => {
    expect(emojiKey(emoji)).toBe(`fonts/emoji/${name}.svg`);
  });
});

const KANA: CardFace = {
  name: "kana",
  locale: "ja-JP",
  slices: [
    [0x30_a0, 0x30_bf],
    [0x30_c0, 0x30_ff],
  ],
};
const HANGUL: CardFace = {
  name: "hangul",
  locale: "ko-KR",
  slices: [[0xac_00, 0xd7_a3]],
};
const WIDE: CardFace = { name: "wide", slices: [[0x30_00, 0xd7_ff]] };

type Answer = Awaited<ReturnType<ReturnType<typeof cardAssetLoader>>>;

/**
 * What each loaded font is: its name, weight and style, and its bytes as
 * text (a test's slice is a word, not a face).
 */
function named(answer: Answer): unknown {
  return typeof answer === "string"
    ? answer
    : answer.map((font) => ({
        name: font.name,
        weight: font.weight,
        style: font.style,
        data: new TextDecoder().decode(font.data),
      }));
}

describe("a face for a script", () => {
  it("reads the slice that holds a character, and names the font for it", async () => {
    const store = storeOf({ [sliceKey("kana", 1)]: "font" });
    const fonts = await loaderFor(store, { faces: [KANA] })("ja-JP", "ト");

    expect(store.asked).toStrictEqual(["fonts/kana/1.woff"]);
    expect(named(fonts)).toStrictEqual([
      { name: "kana-1", weight: 400, style: "normal", data: "font" },
    ]);
  });

  it("holds both ends of a slice's span, and nothing past them", async () => {
    const store = storeOf();
    // A loader each, so no read is a miss the last one kept.
    for (const codepoint of [0x30_a0, 0x30_bf, 0x30_ff, 0x30_9f, 0x31_00]) {
      await loaderFor(store, { faces: [KANA] })(
        "ja-JP",
        String.fromCodePoint(codepoint),
      );
    }

    expect(store.asked).toStrictEqual([
      "fonts/kana/0.woff",
      "fonts/kana/0.woff",
      "fonts/kana/1.woff",
    ]);
  });

  it("tries the face for the language satori saw before the table's order", async () => {
    const store = storeOf();
    await loaderFor(store, { faces: [WIDE, KANA] })("ja-JP", "ト");
    await loaderFor(store, { faces: [WIDE, KANA] })("unknown", "ト");

    expect(store.asked).toStrictEqual([
      "fonts/kana/1.woff",
      "fonts/wide/0.woff",
    ]);
  });

  it("reads each slice once, however many of its characters the text holds", async () => {
    const store = storeOf();
    await loaderFor(store, { faces: [KANA, HANGUL] })(
      "unknown",
      "トトット재킷",
    );

    expect(store.asked).toStrictEqual([
      "fonts/kana/1.woff",
      "fonts/hangul/0.woff",
    ]);
  });

  it("reads nothing for a character no face holds", async () => {
    const store = storeOf();
    const fonts = await loaderFor(store, { faces: [KANA] })("unknown", "ա");

    expect(store.asked).toStrictEqual([]);
    expect(fonts).toStrictEqual([]);
  });

  it("answers only the slices it could read", async () => {
    const store = storeOf({ [sliceKey("hangul", 0)]: "font" });
    const fonts = await loaderFor(store, { faces: [KANA, HANGUL] })(
      "unknown",
      "ト재",
    );

    expect(named(fonts)).toStrictEqual([
      { name: "hangul-0", weight: 400, style: "normal", data: "font" },
    ]);
  });
});

describe("an emoji", () => {
  it("is its SVG, as a data URL", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const store = storeOf({ "fonts/emoji/emoji_u1f3c3.svg": svg });

    expect(await loaderFor(store)("emoji", "🏃")).toBe(
      `data:image/svg+xml;base64,${btoa(svg)}`,
    );
  });

  it("is nothing when there is no SVG for it", async () => {
    expect(await loaderFor(storeOf())("emoji", "🏃")).toStrictEqual([]);
  });
});

describe("a store that fails (law 5)", () => {
  it("answers nothing when the read throws, reports it, and keeps nothing", async () => {
    const down = new Error("bucket is down");
    const store: AssetStore = { get: () => Promise.reject(down) };
    const report = vi.fn<Report>();
    const cache: CardAssetCache = new Map();
    const load = loaderFor(store, { faces: [KANA], cache, report });

    expect(await load("ja-JP", "ト")).toStrictEqual([]);
    expect(await load("emoji", "🏃")).toStrictEqual([]);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(down, { surface: "og.cardAsset" });
    expect(cache.size).toBe(0);
  });

  it("answers nothing when the read outlasts the timeout, and neither reports nor keeps it", async () => {
    const store: AssetStore = {
      get: () =>
        new Promise(() => {
          // Never answers.
        }),
    };
    const report = vi.fn<Report>();
    const cache: CardAssetCache = new Map();
    expect(
      await loaderFor(store, { faces: [KANA], timeoutMs: 5, cache, report })(
        "ja-JP",
        "ト",
      ),
    ).toStrictEqual([]);
    expect(report).not.toHaveBeenCalled();
    expect(cache.size).toBe(0);
  });

  it("asks again after a read that failed", async () => {
    let tries = 0;
    const store: AssetStore = {
      get: () => {
        tries += 1;
        return tries === 1
          ? Promise.reject(new Error("once"))
          : Promise.resolve({
              arrayBuffer: () => Promise.resolve(bytes("font")),
            });
      },
    };
    const load = loaderFor(store, { faces: [KANA] });
    expect(await load("ja-JP", "ト")).toStrictEqual([]);
    expect(named(await load("ja-JP", "ト"))).toStrictEqual([
      { name: "kana-1", weight: 400, style: "normal", data: "font" },
    ]);
  });
});

describe("the isolate's cache", () => {
  it("keeps a miss, so a key the store lacks is read once across cards", async () => {
    const store = storeOf();
    const cache: CardAssetCache = new Map();
    const load = loaderFor(store, { faces: [KANA], cache });
    expect(await load("emoji", "🏃")).toStrictEqual([]);
    expect(await load("emoji", "🏃")).toStrictEqual([]);

    expect(store.asked).toStrictEqual([emojiKey("🏃")]);
    expect([...cache]).toStrictEqual([[emojiKey("🏃"), undefined]]);
  });

  it("reads a slice once across cards", async () => {
    const store = storeOf({ [sliceKey("kana", 1)]: "font" });
    const load = loaderFor(store, { faces: [KANA] });
    await load("ja-JP", "ト");
    await load("ja-JP", "ト");

    expect(store.asked).toStrictEqual(["fonts/kana/1.woff"]);
  });

  it("starts again once it holds its limit, so it never grows past it", async () => {
    const slices = Array.from(
      { length: CARD_ASSET_CACHE_LIMIT + 1 },
      (_, index): [number, number] => [0x4e_00 + index, 0x4e_00 + index],
    );
    const face: CardFace = { name: "han", slices };
    const objects = Object.fromEntries(
      slices.map((_, index) => [sliceKey("han", index), "font"]),
    );
    const cache: CardAssetCache = new Map();
    const load = loaderFor(storeOf(objects), { faces: [face], cache });
    for (const [first] of slices.slice(0, CARD_ASSET_CACHE_LIMIT)) {
      await load("unknown", String.fromCodePoint(first));
    }
    expect(cache.size).toBe(CARD_ASSET_CACHE_LIMIT);

    await load(
      "unknown",
      String.fromCodePoint(0x4e_00 + CARD_ASSET_CACHE_LIMIT),
    );
    expect(cache.size).toBe(1);
    expect(cache.has(sliceKey("han", CARD_ASSET_CACHE_LIMIT))).toBe(true);
  });

  it("is sixty-four slices", () => {
    expect(CARD_ASSET_CACHE_LIMIT).toBe(64);
  });
});
