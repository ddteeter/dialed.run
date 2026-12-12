import { afterEach, describe, expect, it, vi } from "vitest";

import { env } from "../../src/env";
import { classifierFromEnv } from "../../src/modules/safety/screening";
import {
  ANSWER_MAX_BYTES,
  classifyImage,
  MODERATION_MODEL,
  ModerationError,
  ModerationShapeError,
  RESULTS_MAX,
  SCORE_MAX,
} from "../../src/modules/safety/screening/classifier/moderation";
import type { ModerationResult } from "../../src/modules/safety/screening/classifier/moderation";
import { drizzle } from "drizzle-orm/d1";
import { newUlid } from "../../src/lib/ids";
import { Uncounted, claimLimit } from "../../src/modules/ops/limits";

/**
 * The call itself: what we send, what we accept back, and what we do when
 * the far side misbehaves.
 *
 * This is the one piece of the screening path that talks to somebody
 * else, so every one of law 4's requirements — a timeout, a zod parse — is
 * a property worth pinning rather than trusting.
 */

const BYTES = new Uint8Array([1, 2, 3]);
const ORIGINAL_KEY = env.OPENAI_API_KEY;

function respondWith(body: unknown, status = 200): typeof fetch {
  // A new response each call: a body is read once.
  return vi.fn(() => Promise.resolve(Response.json(body, { status })));
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_KEY === undefined) {
    Reflect.deleteProperty(env, "OPENAI_API_KEY");
  } else {
    Reflect.set(env, "OPENAI_API_KEY", ORIGINAL_KEY);
  }
});

/**
 * Typed reads of what the stubbed fetch was called with. Destructuring the
 * mock's calls directly yields `any`, which the lint rules reject — and
 * which would let a wrong call shape pass unnoticed.
 */
type FetchSpy = ReturnType<typeof vi.fn>;

function initOf(spy: FetchSpy): RequestInit {
  const [, init] = (spy.mock.calls[0] ?? []) as [unknown, RequestInit];
  return init;
}
function urlOf(spy: FetchSpy): string {
  const [url] = (spy.mock.calls[0] ?? []) as [string];
  return url;
}
function headersOf(spy: FetchSpy): Record<string, string> {
  return initOf(spy).headers as Record<string, string>;
}
function bodyOf(spy: FetchSpy): string {
  const { body } = initOf(spy);
  return typeof body === "string" ? body : "";
}

/**
Every image category, scored 0: what an answer must hold at the least.
*/
const ZERO = {
  sexual: 0,
  violence: 0,
  "violence/graphic": 0,
  "self-harm": 0,
  "self-harm/intent": 0,
  "self-harm/instructions": 0,
};

const CLEAN_RESPONSE = {
  results: [{ flagged: false, category_scores: { ...ZERO, sexual: 0.01 } }],
};

describe("the request", () => {
  it("names the model and carries the key", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);

    await classifyImage({
      bytes: BYTES,
      contentType: "image/jpeg",
      apiKey: "sk-test",
    });

    expect(urlOf(fetchSpy)).toBe("https://api.openai.com/v1/moderations");
    expect(headersOf(fetchSpy).authorization).toBe("Bearer sk-test");
    // The literal, not the constant: `toContain(MODERATION_MODEL)` is
    // satisfied by any value the constant happens to hold, including an
    // empty string. The model name is a contract with OpenAI.
    expect(MODERATION_MODEL).toBe("omni-moderation-latest");
    expect(bodyOf(fetchSpy)).toContain("omni-moderation-latest");
  });

  it("posts JSON, which is the only shape the endpoint reads", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);

    await classifyImage({
      bytes: BYTES,
      contentType: "image/jpeg",
      apiKey: "sk-test",
    });

    // A GET, or a body sent without the content type, reaches the same
    // endpoint and fails there — an outage this app would report as "we
    // could not check this photo" for every photo, forever.
    expect(initOf(fetchSpy).method).toBe("POST");
    expect(headersOf(fetchSpy)["content-type"]).toBe("application/json");
    expect(bodyOf(fetchSpy)).toContain('"type":"image_url"');
  });

  it("sends the image as a data URL, not a link", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);

    await classifyImage({
      bytes: BYTES,
      contentType: "image/png",
      apiKey: "sk-test",
    });

    // In production the photos are R2 objects behind an authenticated
    // route, so a URL OpenAI could fetch is not a thing this app has.
    const body = bodyOf(fetchSpy);
    expect(body).toContain("data:image/png;base64,");
    expect(body).not.toContain("://");
  });

  it("encodes an image bigger than one chunk correctly", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);

    // Over 32768 bytes, so the base64 loop runs more than once. The
    // chunking exists because spreading a multi-megabyte array into one
    // String.fromCodePoint call overflows the stack — and a loop that
    // stepped wrongly would silently corrupt or truncate the photo the
    // classifier is asked about.
    const big = new Uint8Array(70_000).fill(65);

    await classifyImage({ bytes: big, contentType: "image/jpeg", apiKey: "k" });

    const body = bodyOf(fetchSpy);
    const encoded = /base64,([^"]+)/.exec(body)?.[1] ?? "";
    expect(atob(encoded)).toHaveLength(big.length);
    expect(atob(encoded)).toBe("A".repeat(70_000));
  });

  it("carries a timeout, because law 4 says every outbound fetch does", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);

    await classifyImage({
      bytes: BYTES,
      contentType: "image/jpeg",
      apiKey: "k",
    });

    // A slow upstream must never wedge a photo upload or a cron sweep.
    expect(initOf(fetchSpy).signal).toBeInstanceOf(AbortSignal);
  });
});

describe("the response", () => {
  it("reads the scores for the image-capable categories", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          {
            flagged: true,
            category_scores: { ...ZERO, sexual: 0.9, violence: 0.2 },
          },
        ],
      }),
    );

    const result = await classifyImage({
      bytes: BYTES,
      contentType: "image/jpeg",
      apiKey: "k",
    });

    expect(result.flagged).toBe(true);
    expect(result.scores.sexual).toBeCloseTo(0.9);
    expect(result.scores.violence).toBeCloseTo(0.2);
  });

  it("refuses an answer that scores no image category, naming each", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({ results: [{ flagged: false, category_scores: {} }] }),
    );

    // A category nobody scored is not a score: the photo stays pending
    // for the next sweep.
    const refused = classifyJpeg();
    await expect(refused).rejects.toBeInstanceOf(ModerationShapeError);
    await expect(refused).rejects.toHaveProperty(
      "message",
      "moderation answer lacks: sexual, violence, violence/graphic, self-harm, self-harm/intent, self-harm/instructions",
    );
  });

  it("refuses an answer missing one image category, naming only that one", async () => {
    const rest = Object.fromEntries(
      Object.entries({ ...ZERO, violence: 0.4 }).filter(
        ([category]) => category !== "sexual",
      ),
    );
    vi.stubGlobal(
      "fetch",
      respondWith({ results: [{ flagged: false, category_scores: rest }] }),
    );

    const refused = classifyJpeg();
    await expect(refused).rejects.toBeInstanceOf(ModerationShapeError);
    await expect(refused).rejects.toHaveProperty(
      "message",
      "moderation answer lacks: sexual",
    );
  });
});

/**
One result, scoring `sexual` and nothing else.
*/
function scoring(sexual: number) {
  return { flagged: false, category_scores: { ...ZERO, sexual } };
}

describe("the size of the answer", () => {
  it("reads the image categories and nothing else the answer scores", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          {
            flagged: false,
            category_scores: {
              sexual: 0.3,
              violence: 0,
              "violence/graphic": 0.2,
              "self-harm": 0.1,
              "self-harm/intent": 0.4,
              "self-harm/instructions": 0.5,
              hate: 0.9,
            },
          },
        ],
      }),
    );

    await expect(classifyJpeg()).resolves.toStrictEqual({
      flagged: false,
      scores: {
        ...ZERO,
        sexual: 0.3,
        "violence/graphic": 0.2,
        "self-harm": 0.1,
        "self-harm/intent": 0.4,
        "self-harm/instructions": 0.5,
      },
    });
  });

  it("refuses an answer whose scores sit a level down, naming all six", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          {
            flagged: true,
            category_scores: { image: { sexual: 0.9, violence: 0.9 } },
          },
        ],
      }),
    );

    const refused = classifyJpeg();
    await expect(refused).rejects.toBeInstanceOf(ModerationShapeError);
    await expect(refused).rejects.toHaveProperty(
      "message",
      "moderation answer lacks: sexual, violence, violence/graphic, self-harm, self-harm/intent, self-harm/instructions",
    );
  });

  it("refuses an image category scored as anything but a number", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          { flagged: true, category_scores: { ...ZERO, sexual: "0.9" } },
        ],
      }),
    );

    await expect(classifyJpeg()).rejects.toHaveProperty(
      "issues.0.code",
      "invalid_type",
    );
  });

  it("refuses a score below zero", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          { flagged: false, category_scores: { ...ZERO, violence: -0.01 } },
        ],
      }),
    );

    await expect(classifyJpeg()).rejects.toHaveProperty(
      "issues.0.code",
      "too_small",
    );
  });

  it("reads a score as high as it reads any, so the photo is held", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          { flagged: true, category_scores: { ...ZERO, violence: SCORE_MAX } },
        ],
      }),
    );

    await expect(classifyJpeg()).resolves.toStrictEqual({
      flagged: true,
      scores: { ...ZERO, violence: SCORE_MAX },
    });
  });

  it("refuses a score past that", async () => {
    vi.stubGlobal(
      "fetch",
      respondWith({
        results: [
          {
            flagged: true,
            category_scores: { ...ZERO, violence: SCORE_MAX + 1 },
          },
        ],
      }),
    );

    await expect(classifyJpeg()).rejects.toHaveProperty(
      "issues.0.code",
      "too_big",
    );
  });

  it("answers from the first of as many results as it reads, and refuses more", async () => {
    const results = Array.from({ length: RESULTS_MAX }, (_, index) =>
      scoring(index / 100),
    );
    vi.stubGlobal(
      "fetch",
      respondWith({ results: [scoring(0.7), ...results.slice(1)] }),
    );
    await expect(classifyJpeg()).resolves.toStrictEqual({
      flagged: false,
      scores: { ...ZERO, sexual: 0.7 },
    });

    vi.stubGlobal("fetch", respondWith({ results: [...results, scoring(0)] }));
    await expect(classifyJpeg()).rejects.toHaveProperty(
      "issues.0.code",
      "too_big",
    );
  });

  it("reads an answer up to its limit, and no further", async () => {
    const text = JSON.stringify(CLEAN_RESPONSE);
    const weighing = (bytes: number) =>
      vi.fn(() => Promise.resolve(new Response(text.padEnd(bytes, " "))));

    vi.stubGlobal("fetch", weighing(ANSWER_MAX_BYTES));
    await expect(classifyJpeg()).resolves.toStrictEqual({
      flagged: false,
      scores: { ...ZERO, sexual: 0.01 },
    });

    vi.stubGlobal("fetch", weighing(ANSWER_MAX_BYTES + 1));
    const refused = classifyJpeg();
    await expect(refused).rejects.toBeInstanceOf(ModerationError);
    await expect(refused).rejects.toHaveProperty(
      "message",
      "moderation answer exceeded 65536 bytes",
    );
  });
});

/**
One attempt against whatever `fetch` is currently stubbed to do.
*/
function classifyJpeg(): Promise<ModerationResult> {
  return classifyImage({
    bytes: BYTES,
    contentType: "image/jpeg",
    apiKey: "k",
  });
}

describe("when the far side misbehaves", () => {
  it("throws on a non-2xx, naming the status", async () => {
    vi.stubGlobal("fetch", respondWith({ error: "nope" }, 503));

    // The status is the whole diagnostic. 401 (a bad key), 429 (rate
    // limited) and 503 (their outage) want three different responses
    // from whoever reads the log, and "moderation failed" separates
    // none of them.
    await expect(classifyJpeg()).rejects.toThrow(ModerationError);
    await expect(classifyJpeg()).rejects.toThrow(/503/u);
  });

  it("throws rather than reading a result that is not there", async () => {
    vi.stubGlobal("fetch", respondWith({ results: [] }));

    // A well-formed response with nothing in it. Treating it as "not
    // flagged" would publish a photo nobody screened — degradation that
    // produces a WRONG answer rather than none.
    await expect(
      classifyImage({ bytes: BYTES, contentType: "image/jpeg", apiKey: "k" }),
    ).rejects.toThrow(/no results/u);
  });

  it("throws rather than guessing when the body is the wrong shape", async () => {
    vi.stubGlobal("fetch", respondWith({ nothing: "useful" }));

    // Parsed, not cast (CLAUDE.md trust boundaries). The caller turns
    // this into `deferred`, which leaves the photo pending — far better
    // than inventing a verdict from a body we did not understand.
    await expect(
      classifyImage({ bytes: BYTES, contentType: "image/jpeg", apiKey: "k" }),
    ).rejects.toThrow();
  });

  it("throws when there are no results at all", async () => {
    vi.stubGlobal("fetch", respondWith({ results: [] }));

    await expect(
      classifyImage({ bytes: BYTES, contentType: "image/jpeg", apiKey: "k" }),
    ).rejects.toThrow();
  });
});

describe("assembling the classifier from the environment", () => {
  it("returns nothing when the key is unset", () => {
    Reflect.deleteProperty(env, "OPENAI_API_KEY");
    // A supported state, not an outage: photos stay pending, owners see
    // their own, and the retry cron picks up the backlog once a key
    // exists (law 5).
    expect(classifierFromEnv()).toBeUndefined();
  });

  it("returns nothing for an empty key", () => {
    Reflect.set(env, "OPENAI_API_KEY", "");
    expect(classifierFromEnv()).toBeUndefined();
  });

  it("returns nothing when the binding is not a string", () => {
    Reflect.set(env, "OPENAI_API_KEY", 42);
    expect(classifierFromEnv()).toBeUndefined();
  });

  it("returns a classifier that uses the configured key", async () => {
    Reflect.set(env, "OPENAI_API_KEY", "sk-from-env");
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);

    const classify = classifierFromEnv();
    expect(classify).toBeDefined();
    await classify?.(new Uncounted("free"), {
      bytes: BYTES,
      contentType: "image/jpeg",
    });

    expect(headersOf(fetchSpy).authorization).toBe("Bearer sk-from-env");
  });

  it("spends its receipt: one upload's count is one call", async () => {
    Reflect.set(env, "OPENAI_API_KEY", "sk-from-env");
    const fetchSpy = vi.fn().mockResolvedValue(Response.json(CLEAN_RESPONSE));
    vi.stubGlobal("fetch", fetchSpy);
    const claim = await claimLimit(
      drizzle(env.DIALED_CORE),
      "photo-runner",
      newUlid(),
    );
    if (!claim.isAllowed) throw new Error("expected an allowed claim");
    const classify = classifierFromEnv();
    const photo = { bytes: BYTES, contentType: "image/jpeg" };

    await classify?.(claim.receipt, photo);
    expect(() => classify?.(claim.receipt, photo)).toThrow(
      "A photo-runner count spent twice",
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
