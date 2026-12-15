import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { garmentCategories } from "../../../src/lib/contracts";
import { env } from "../../../src/env";
import { newUlid } from "../../../src/lib/ids";
import { countWithin, Uncounted } from "../../../src/modules/ops/limits";
import { MAX_BYTES } from "../../../src/modules/enrichment/bounds";
import { knownFibres } from "../../../src/modules/enrichment/fibres";
import { FIELD_GUIDE } from "../../../src/modules/enrichment/model/field-guide";

import {
  createChatCompletionsModel,
  MAX_ANSWER_TOKENS,
  MAX_PROMPT_ADDRESS_LENGTH,
  ModelUnavailableError,
  OPENAI_ENDPOINT,
  OPENROUTER_ENDPOINT,
  promptAddress,
  UnreadableAnswerError,
} from "../../../src/modules/enrichment/model/chat-completions";

/**
 * The LLM rung as a network boundary. The cases below are the shapes a
 * failure actually takes: a provider rejecting the request and a body that
 * is not the documented envelope, which the queue retries; an answer that
 * is not an object, no answer at all, or none in time, which are
 * `UnreadableAnswerError` and one try; and an answer that is well-formed
 * but not a valid extraction, whose bad fields are dropped.
 */

const KEY = "or-test-key";
const OPTIONS = {
  endpoint: OPENROUTER_ENDPOINT,
  model: "test/model",
  provider: "TestProvider",
};
const PAGE_TEXT = "Rover Tee\n100% merino wool";
const HINT = { url: "https://shop.example.com/products/tee" };

function answering(content: string) {
  const impl: typeof fetch = () =>
    Promise.resolve(Response.json({ choices: [{ message: { content } }] }));
  return vi.fn(impl);
}

function raw(body: string, status = 200) {
  const impl: typeof fetch = () =>
    Promise.resolve(new Response(body, { status }));
  return vi.fn(impl);
}

/**
 * A call made outside any count, the receipt every case here that is not
 * about the count hands in. Built on each use (design 283).
 */
function uncountedCall(): Uncounted<"owner only"> {
  return new Uncounted("owner only");
}

function modelWith(fetchImpl: typeof fetch) {
  return createChatCompletionsModel(KEY, { ...OPTIONS, fetchImpl });
}

/**
 * The request body, parsed rather than cast — the repo's own trust-boundary
 * rule, and it earns its keep here: the assertions below read typed fields
 * instead of indexing an `unknown`, and a request that stops carrying one
 * fails at the parse with the whole shape in view.
 */
const providerSchema = z.object({
  order: z.array(z.string()),
  allow_fallbacks: z.boolean(),
});
const optionSchema = z.object({
  enum: z.array(z.string()).optional(),
  description: z.string().optional(),
});
const propertySchema = z.object({ anyOf: z.array(optionSchema).optional() });
const requiredKeysSchema = z.object({
  required: z.array(z.string()),
  properties: z.record(z.string(), propertySchema),
});
const jsonSchemaSchema = z.object({
  name: z.string(),
  strict: z.boolean(),
  schema: requiredKeysSchema,
});
const responseFormatSchema = z.object({
  type: z.string(),
  json_schema: jsonSchemaSchema,
});
const messageSchema = z.object({ role: z.string(), content: z.string() });
const requestSchema = z.object({
  model: z.string(),
  max_completion_tokens: z.number(),
  provider: providerSchema.optional(),
  temperature: z.number().optional(),
  reasoning_effort: z.string().optional(),
  response_format: responseFormatSchema,
  messages: z.array(messageSchema),
});

function sentBody(fetchImpl: ReturnType<typeof answering>) {
  const body = fetchImpl.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") throw new TypeError("body was not a string");
  return requestSchema.parse(JSON.parse(body));
}

/**
 * A model's answer, as the JSON it arrives as. Written as text rather than
 * an object because that is what a completion is — and because `null` is
 * how the request asks the model to say "not stated", which the repo does
 * not write as a literal.
 */
const FOUND = `{
    "name": "Rover Tee",
    "brand": "Janji",
    "categoryHint": "top",
    "fabricComposition": {
      "verbatim": "100% merino wool",
      "parts": [{ "part": null, "materials": [{ "material": "merino wool", "pct": 100 }] }]
    },
    "weight": null,
    "fabric": "merino",
    "windResistant": null,
    "waterResistant": null,
    "imageUrl": null
  }`;

describe("createChatCompletionsModel: the count", () => {
  it("spends one of the hour's calls on one call, and refuses a second before asking", async () => {
    const receipt = await countWithin(
      drizzle(env.DIALED_CORE),
      "model-call",
      newUlid(),
      1,
      3600,
    );
    if (receipt === undefined) throw new Error("the first count is allowed");
    const fetchImpl = answering(FOUND);
    const model = modelWith(fetchImpl);
    await model.extract(receipt, PAGE_TEXT, HINT);
    await expect(model.extract(receipt, PAGE_TEXT, HINT)).rejects.toThrow(
      "A model-call count spent twice",
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("takes the operator's press uncounted, as often as it is pressed", async () => {
    const fetchImpl = answering(FOUND);
    const model = modelWith(fetchImpl);
    const press = new Uncounted("operator");
    await model.extract(press, PAGE_TEXT, HINT);
    await model.extract(press, PAGE_TEXT, HINT);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("createChatCompletionsModel: the request", () => {
  it("asks the pinned provider, with fallbacks off", async () => {
    // Structured output is per *endpoint*, not per model: measured, seven
    // endpoints serve `openai/gpt-5.6-luna` and the Amazon Bedrock one does
    // not support it. Unpinned, a request can be routed to an endpoint that
    // ignores `response_format` and answers with prose — a success nobody
    // can parse, not an error.
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);

    const body = sentBody(fetchImpl);
    expect(body.provider).toStrictEqual({
      order: ["TestProvider"],
      allow_fallbacks: false,
    });
    expect(body.model).toBe("test/model");
  });

  it("asks for strict structured output against the derived schema", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);

    const format = sentBody(fetchImpl).response_format;
    expect(format.type).toBe("json_schema");
    expect(format.json_schema.strict).toBe(true);
    expect(format.json_schema.schema.required).toContain("fabricComposition");
    expect(format.json_schema.schema.required).not.toContain("extras");
  });

  it("never asks the model a product's gender, which is the page's to say (design 369 §2)", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    const { schema } = sentBody(fetchImpl).response_format.json_schema;
    expect(schema.required).not.toContain("gender");
    expect(schema.required).toContain("name");
  });

  it("sends the page and its URL, and no sampling parameter", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);

    const { temperature, messages } = sentBody(fetchImpl);
    // Not sent: OpenAI refuses any value but the default for this model
    // (measured, `400 unsupported_value`), and OpenRouter had been dropping
    // it silently — so it was never in effect anywhere.
    expect(temperature).toBeUndefined();
    expect(messages[0]?.role).toBe("system");
    // The page is the *user* turn. Sent as anything else, a provider either
    // rejects it or folds it into the instructions, where page text becomes
    // something the model takes orders from.
    expect(messages[1]?.role).toBe("user");
    expect(messages[1]?.content).toContain(HINT.url);
    expect(messages[1]?.content).toContain("100% merino wool");
  });

  it("carries the key as a bearer token and a timeout", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    const init = fetchImpl.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(headers.get("content-type")).toBe("application/json");
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    // The literal, not the constant: a mutated constant would agree with
    // itself.
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://openrouter.ai/api/v1/chat/completions",
    );
    expect(OPENROUTER_ENDPOINT).toBe(fetchImpl.mock.calls[0]?.[0]);
  });

  it("sends no provider field when none is pinned, because OpenAI refuses unknown ones", async () => {
    // The production shape (PR #72 review): straight to OpenAI, where
    // there is one endpoint to pin and the router's field is an
    // "unrecognized request argument". The eval keeps the pin because it
    // keeps the router.
    const fetchImpl = answering(FOUND);
    await createChatCompletionsModel(KEY, {
      endpoint: OPENAI_ENDPOINT,
      model: "gpt-test",
      fetchImpl,
    }).extract(uncountedCall(), PAGE_TEXT, HINT);

    const body = sentBody(fetchImpl);
    expect(body.provider).toBeUndefined();
    expect(body.model).toBe("gpt-test");
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
    expect(OPENAI_ENDPOINT).toBe(fetchImpl.mock.calls[0]?.[0]);
  });

  it("falls back to a real default timeout, never to no timeout at all", async () => {
    // The bound is optional so the eval can be patient (a slow provider is
    // not an incapable one), and the hazard of an optional bound is that a
    // missing one degrades to zero rather than to the default — which
    // aborts every request instantly. Observed by letting the clock run a
    // beat and asking the signal, since a 30-second signal and a
    // 90-second one look identical from outside.
    let abortedAfterATick: boolean | undefined;
    const watching: typeof fetch = async (_input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      abortedAfterATick = init?.signal?.aborted;
      return Response.json({ choices: [{ message: { content: FOUND } }] });
    };

    await modelWith(watching).extract(uncountedCall(), PAGE_TEXT, HINT);

    expect(abortedAfterATick).toBe(false);
  });

  it("names the schema, because a provider matches the answer to it", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    expect(sentBody(fetchImpl).response_format.json_schema.name).toBe(
      "extracted_product",
    );
  });

  it("tells the model to report, not to infer", async () => {
    // Each of these was chosen against observed behaviour rather than
    // taste, so each is pinned. A model that knows the brand will tell you
    // a Janji tee is merino when the page never said so; "null" is how the
    // strict schema says "not on the page"; and `verbatim` is evidence for
    // a later, better parser (D-31), which a paraphrase would destroy.
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    const system = sentBody(fetchImpl).messages[0]?.content ?? "";

    // Read as sentences, not run together: the instructions are joined,
    // and a prompt reading "page states.Never infer" is one a model parses
    // worse for no reason.
    expect(system).toContain("only what the page states. Never infer");
    expect(system).toContain("return null");
    expect(system).toContain("copied from the page exactly");
  });

  it("teaches the model what a fibre is, from the vocabulary", async () => {
    // **Where `fibres.ts` went when it stopped being a gate**
    // (2026-09-14). The eval measured the need: models called
    // `Coreloft™ 80`, `Arato™ 15`, `2:09 Mesh` and `decoration` materials.
    // And the hint is examples, never an allow-list — a shop may state
    // `100% Primeflex`, and dropping it for not being on our list was the
    // gate's mistake, which the prompt must not inherit.
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    const system = sentBody(fetchImpl).messages[0]?.content ?? "";

    expect(system).toContain(
      `A material is a fibre, such as: ${knownFibres().join(", ")}.`,
    );
    expect(system).toContain("trade name is not a material");
    // And where to put it instead — a trade name is a *part label*, which
    // is how `Coreloft™ 80` and `PacerWeave body` reach the row without
    // being claimed as fibres.
    expect(system).toContain("part label where the page puts it");
    expect(system).toContain("not in that list, report it as written");
  });

  it("asks the category as the contract's own enum, not from memory", async () => {
    // Derived: the eight words are the garment category enum, carried on
    // the schema (design 318), and a copy typed out in the prompt would be
    // a rival truth the compiler cannot check.
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    const body = sentBody(fetchImpl);
    const hint =
      body.response_format.json_schema.schema.properties.categoryHint;

    expect(hint?.anyOf?.[0]?.enum).toStrictEqual([...garmentCategories]);
    expect(body.messages[0]?.content).not.toContain("categoryHint must be");
  });

  it("describes every field it asks for with its guide", async () => {
    // A field added to the contract without a guide would go out described
    // as "undefined"; this is where that fails.
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    const { properties } =
      sentBody(fetchImpl).response_format.json_schema.schema;

    // Inside the nullable wrapper, where the eval's request carried it too
    // (`json-schema.ts` makes "optional" into "this, or null").
    const described = Object.fromEntries(
      Object.entries(properties).map(([key, value]) => [
        key,
        value.anyOf?.[0]?.description,
      ]),
    );
    expect(described).toStrictEqual(FIELD_GUIDE);
  });

  it("tells the model that category, type and layer are judged from the product", async () => {
    // Without it, "never infer" forbids the very fields design 318 added.
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    expect(sentBody(fetchImpl).messages[0]?.content).toContain(
      "Category, type and layer describe what the product is: judge them from the page's own description of the product.",
    );
  });

  it("sends a reasoning effort only when one is given", async () => {
    const unset = answering(FOUND);
    await modelWith(unset).extract(uncountedCall(), PAGE_TEXT, HINT);
    expect(sentBody(unset).reasoning_effort).toBeUndefined();

    const set = answering(FOUND);
    await createChatCompletionsModel("sk-key", {
      endpoint: OPENAI_ENDPOINT,
      model: "gpt-6-luna",
      reasoningEffort: "none",
      fetchImpl: set,
    }).extract(uncountedCall(), PAGE_TEXT, HINT);
    expect(sentBody(set).reasoning_effort).toBe("none");
  });
});

describe("createChatCompletionsModel: the answer", () => {
  it("parses what the model found, dropping the nulls it used for 'not stated'", async () => {
    const found = await modelWith(answering(FOUND)).extract(
      uncountedCall(),
      PAGE_TEXT,
      HINT,
    );

    expect(found).toStrictEqual({
      name: "Rover Tee",
      brand: "Janji",
      categoryHint: "top",
      fabricComposition: {
        verbatim: "100% merino wool",
        parts: [{ materials: [{ material: "merino wool", pct: 100 }] }],
      },
      fabric: "merino",
    });
  });

  it.each([["null"], ["none"], ["n/a"], ["na"], ["undefined"], [" None "]])(
    "drops a composition whose verbatim is the word %s",
    async (verbatim) => {
      // **Observed, not imagined.** Asked about a page that states no
      // composition, a model answered `{"verbatim": "null"}` — the string,
      // not the JSON value. The schema accepts it, because a string is what
      // the field wants, and it would reach
      // `products.fabric_composition`: a runner shown the word "null" as
      // their garment's fabric.
      const content = JSON.stringify({
        name: "Rover Tee",
        fabricComposition: { verbatim },
      });
      const found = await modelWith(answering(content)).extract(
        uncountedCall(),
        PAGE_TEXT,
        HINT,
      );
      expect(found.fabricComposition).toBeUndefined();
      // Only that field: the rest of the extraction is still good.
      expect(found.name).toBe("Rover Tee");
    },
  );

  it("keeps a composition a shop really wrote, whatever it says", async () => {
    // The guard is for four exact words, not for anything short or odd. A
    // shop writing something unusual meant it.
    const content = JSON.stringify({
      fabricComposition: { verbatim: "Nulltex 100% polyester" },
    });
    const found = await modelWith(answering(content)).extract(
      uncountedCall(),
      PAGE_TEXT,
      HINT,
    );
    expect(found.fabricComposition?.verbatim).toBe("Nulltex 100% polyester");
  });

  it("keeps a false, which is a finding and not an absence", async () => {
    const content = JSON.stringify({ windResistant: false });
    const found = await modelWith(answering(content)).extract(
      uncountedCall(),
      PAGE_TEXT,
      HINT,
    );
    expect(found).toStrictEqual({ windResistant: false });
  });
});

/**
The error a call refused with. Every case below reads one.
*/
async function refuses(fetchImpl: typeof fetch): Promise<unknown> {
  try {
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the call to fail, and it did not");
}

/**
An envelope with no choices in it — a completion that completed nothing.
*/
/**
`refuses`, with a timeout of a millisecond.
*/
async function refusesWithin(fetchImpl: typeof fetch): Promise<unknown> {
  const model = createChatCompletionsModel(KEY, {
    ...OPTIONS,
    fetchImpl,
    timeoutMs: 1,
  });
  try {
    await model.extract(uncountedCall(), PAGE_TEXT, HINT);
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the call to fail, and it did not");
}

/**
The fetch itself failing, rather than the model refusing.
*/
const networkDown: typeof fetch = () =>
  Promise.reject(new TypeError("network down"));

/**
A model that never answers: the fetch waits until the timeout aborts it.
*/
const hangs: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(new Error("The operation was aborted"));
    });
  });

/**
A model whose answer is still arriving when the timeout aborts it.
*/
const trickles: typeof fetch = (_input, init) =>
  Promise.resolve(
    new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => {
            controller.error(new Error("body read aborted"));
          });
        },
      }),
    ),
  );

describe("createChatCompletionsModel: every way it can fail", () => {
  it("reports the provider's own complaint, not just the status", async () => {
    // The first 400 said "'propertyNames' is not permitted", which is the
    // difference between a fix and a week of guessing. A status alone is
    // not actionable.
    const body = JSON.stringify({
      error: { message: "Invalid schema for response_format" },
    });
    const error = await refuses(raw(body, 400));

    expect(error).toBeInstanceOf(ModelUnavailableError);
    // Named, because a consumer matches on it and a human reads it in a
    // DLQ report.
    expect(error).toMatchObject({ name: "ModelUnavailableError" });
    expect(String(error)).toContain("400");
    expect(String(error)).toContain("Invalid schema for response_format");
  });

  it("trims a very long error body rather than carrying it whole", async () => {
    // The provider's complaint is what makes a 400 actionable, but an
    // upstream that answers with a page of HTML should not put a page of
    // HTML in a Sentry event.
    const error = await refuses(raw("x".repeat(5000), 500));
    expect(String(error).length).toBeLessThan(600);
    expect(String(error)).toContain("500");
  });

  it.each([200, 500])(
    "stops reading a %i body past a page's cap, and fails as retryable",
    async (status) => {
      const error = await refuses(raw("x".repeat(MAX_BYTES + 1), status));
      expect(error).toBeInstanceOf(ModelUnavailableError);
      expect(error).not.toBeInstanceOf(UnreadableAnswerError);
      expect(String(error)).toContain(
        `Model response exceeded ${String(MAX_BYTES)} bytes`,
      );
    },
  );

  it("fails on a body that is not JSON at all", async () => {
    const error = await refuses(raw("<html>gateway timeout</html>"));
    expect(error).toBeInstanceOf(ModelUnavailableError);
    expect(String(error)).toContain("did not match its contract");
  });

  it.each([
    ["no choices in it", '{"choices": []}'],
    ["a choice with no message", '{"choices": [{}]}'],
    [
      "a message whose content is null",
      '{"choices": [{"message": {"content": null}}]}',
    ],
    ["a message with no content", '{"choices": [{"message": {}}]}'],
  ])("fails as unreadable on an envelope with %s", async (_, envelope) => {
    // A completion that completed nothing. Reported as its own sentence
    // rather than defaulted to an empty string, and one try on the
    // product, as an answer that is not an object is.
    const error = await refuses(raw(envelope));
    expect(error).toBeInstanceOf(UnreadableAnswerError);
    expect(String(error)).toContain("no completion");
  });

  it("fails as unreadable when the model does not answer in time", async () => {
    const error = await refusesWithin(hangs);
    expect(error).toBeInstanceOf(UnreadableAnswerError);
    expect(String(error)).toContain("did not answer in time");
    expect(error).toHaveProperty("cause.message", "The operation was aborted");
  });

  it("fails as unreadable when the body is still arriving at the timeout", async () => {
    const error = await refusesWithin(trickles);
    expect(error).toBeInstanceOf(UnreadableAnswerError);
    expect(error).toHaveProperty("cause.message", "body read aborted");
  });

  it("fails as retryable, not unreadable, on a 5xx", async () => {
    const error = await refuses(raw("upstream overloaded", 503));
    expect(error).toBeInstanceOf(ModelUnavailableError);
    expect(error).not.toBeInstanceOf(UnreadableAnswerError);
  });

  it("fails on prose where JSON was asked for", async () => {
    // The unpinned-endpoint failure, seen from the inside: a perfectly
    // successful completion that ignored `response_format`.
    const error = await refuses(answering("Sure! This tee is 100% merino."));
    expect(String(error)).toContain("output did not match the contract");
  });

  it("drops a field the contract rejects and keeps the rest", async () => {
    // A weight outside the enum costs the weight; an image that is not
    // https costs the image. The name beside them is kept.
    const fetchImpl = answering(
      JSON.stringify({
        name: "Rover Tee",
        weight: "chunky",
        imageUrl: ["http:", "//cdn.shop.example/tee.jpg"].join(""),
      }),
    );
    await expect(
      modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT),
    ).resolves.toStrictEqual({ name: "Rover Tee" });
  });

  it("keeps no field the model is not asked for", async () => {
    const fetchImpl = answering(
      JSON.stringify({ name: "Rover Tee", extras: { note: "x" } }),
    );
    await expect(
      modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT),
    ).resolves.toStrictEqual({ name: "Rover Tee" });
  });

  it.each([
    ["a list", "[]"],
    ["a string", JSON.stringify("Rover Tee")],
    ["an answer cut off partway", '{"name": "Rover'],
  ])("fails on %s where an object was asked for", async (_, content) => {
    // Unreadable, which the consumer fails the try on rather than retrying.
    const error = await refuses(answering(content));
    expect(error).toBeInstanceOf(UnreadableAnswerError);
    expect(error).toBeInstanceOf(ModelUnavailableError);
    expect(error).toMatchObject({ name: "UnreadableAnswerError" });
    expect(String(error)).toContain("output did not match the contract");
  });

  it("fails as retryable, not unreadable, on an envelope it cannot read", async () => {
    const error = await refuses(raw("<html>gateway timeout</html>"));
    expect(error).not.toBeInstanceOf(UnreadableAnswerError);
  });

  it("lets a network failure through as itself", async () => {
    // Not the model refusing: the fetch failing. The consumer treats both
    // as retryable, but nothing should dress one up as the other.
    const error = await refuses(vi.fn(networkDown));
    expect(error).toBeInstanceOf(TypeError);
  });
});

describe("what the request asks of the model", () => {
  it("caps the answer at MAX_ANSWER_TOKENS", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, HINT);
    expect(MAX_ANSWER_TOKENS).toBe(4000);
    expect(sentBody(fetchImpl).max_completion_tokens).toBe(MAX_ANSWER_TOKENS);
  });

  it("names the page's origin and path, never its query or fragment", async () => {
    const fetchImpl = answering(FOUND);
    await modelWith(fetchImpl).extract(uncountedCall(), PAGE_TEXT, {
      url: `https://shop.example.com/p/tee?token=${"t".repeat(50)}#frag`,
    });
    const prompt = sentBody(fetchImpl).messages[1]?.content;
    expect(prompt).toBe(
      `Page URL: https://shop.example.com/p/tee\n\n${PAGE_TEXT}`,
    );
  });
});

describe("promptAddress", () => {
  it("cuts a long path to MAX_PROMPT_ADDRESS_LENGTH", () => {
    const url = `https://shop.example.com/${"p".repeat(5000)}`;
    expect(promptAddress(url)).toBe(url.slice(0, MAX_PROMPT_ADDRESS_LENGTH));
    expect(MAX_PROMPT_ADDRESS_LENGTH).toBe(300);
  });

  it("keeps an address no longer than the cut whole", () => {
    const url = "https://shop.example.com/".padEnd(
      MAX_PROMPT_ADDRESS_LENGTH,
      "p",
    );
    expect(promptAddress(url)).toBe(url);
  });

  it("names nothing for an address that does not parse", () => {
    expect(promptAddress("not a url")).toBe("");
  });
});
