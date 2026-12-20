import { Ruleset, Spectral } from "@stoplight/spectral-core";
import { oas } from "@stoplight/spectral-rulesets";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { DocumentedRow } from "../../src/modules/api/openapi";

import committed from "../../openapi/v1.json?raw";

import { documentOf } from "./openapi-document";

/**
 * The `/v1` contract under Spectral (design 371, B5): its `oas` ruleset,
 * and the checks this API adds, over a document assembled from rows made
 * for the test. Every finding fails, whatever its severity.
 *
 * The API's own checks are functions here, not Spectral rules: a rule is
 * an object with a `then` member, which this repo's lint refuses.
 *
 * In the node project: Spectral does not load in workerd, and the
 * operation table does not load outside it, so the table's own document
 * is linted from the committed file, which the drift test holds to the
 * table.
 */

const PROBLEM = {
  "application/problem+json": {
    schema: { $ref: "#/components/schemas/Problem" },
  },
};

const node = z.record(z.string(), z.unknown());

/**
What the API's own checks read of a document: each path's operations' answers.
*/
const operation = z.looseObject({
  responses: z.record(z.string(), z.looseObject({})),
});
const pathItem = z.record(z.string(), operation);
const answered = z.looseObject({ paths: z.record(z.string(), pathItem) });
type Answered = z.infer<typeof answered>;

/**
A path this API serves is under its version.
*/
function outsideVersion({ paths }: Answered): readonly string[] {
  return Object.keys(paths)
    .filter((path) => !path.startsWith("/v1/"))
    .map((path) => `v1-path-under-version at paths/${path}: not under /v1/`);
}

/**
 * Every refusal (a 4xx or a 5xx) is a `Problem`, as
 * `application/problem+json`. A 304 has no body to be one.
 */
function refusalsNotProblems({ paths }: Answered): readonly string[] {
  return Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item).flatMap(([method, { responses }]) =>
      Object.entries(responses)
        .filter(
          ([status, { content }]) =>
            Number(status) >= 400 &&
            JSON.stringify(content) !== JSON.stringify(PROBLEM),
        )
        .map(
          ([status]) =>
            `v1-refusal-is-a-problem at paths/${path}/${method}/responses/${status}: not a Problem`,
        ),
    ),
  );
}

/**
 * `oas` rules that ask for words the operation table does not hold. A
 * row has an id, a path, a scheme and its schemas: no prose, no tag, no
 * contact.
 */
const wordless = {
  "info-contact": "off",
  "info-description": "off",
  "operation-description": "off",
  "operation-tags": "off",
} as const;

/**
Each finding as its rule, its place and its words: Spectral's, then the API's own.
*/
async function lint(
  document: unknown,
  rules: Readonly<Record<string, "off">> = wordless,
): Promise<readonly string[]> {
  const spectral = new Spectral();
  // `Ruleset` checks a definition as it is made. The type `setRuleset`
  // asks of one is narrower than what `oas` is declared as.
  spectral.setRuleset(new Ruleset({ extends: [oas], rules }));
  const diagnostics = await spectral.run(node.parse(document));
  const read = answered.parse(document);
  return [
    ...diagnostics.map(
      ({ code, path, message }) =>
        `${String(code)} at ${path.join("/")}: ${message}`,
    ),
    ...outsideVersion(read),
    ...refusalsNotProblems(read),
  ];
}

/**
A copy of `value` with `leaf` at the end of `path`.
*/
function put(value: unknown, path: readonly string[], leaf: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) {
    return leaf;
  }
  const held = node.parse(value);
  return { ...held, [key]: put(held[key], rest, leaf) };
}

const thing = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("top"),
    sleeves: z.enum(["short", "long"]),
  }),
  z.strictObject({ kind: z.literal("hat"), brim: z.boolean().nullable() }),
]);

function pageAt<Scope extends string>(scope: Scope) {
  return z.strictObject({
    data: z.array(thing).max(200),
    next: z.string().max(36).nullable(),
    scope: z.literal(scope),
  });
}

function oneAt<Scope extends string>(scope: Scope) {
  return z.strictObject({ data: thing, scope: z.literal(scope) });
}

const rows: readonly DocumentedRow[] = [
  {
    id: "status",
    path: "/v1/status",
    scheme: "none",
    problems: [],
    params: z.strictObject({}),
    query: z.strictObject({}),
    response: z.strictObject({
      state: z.enum(["up", "down"]),
      since: z.string().max(30).nullable(),
    }),
  },
  {
    id: "things",
    path: "/v1/things",
    scheme: "apiToken",
    problems: [],
    params: z.strictObject({}),
    query: z.strictObject({
      kind: z.enum(["top", "hat"]).optional(),
      limit: z
        .string()
        .max(3)
        .regex(/^\d+$/u)
        .transform(Number)
        .pipe(z.number().int().min(1).max(200))
        .optional(),
    }),
    response: {
      everything: pageAt("everything"),
      shared_and_public: pageAt("shared_and_public"),
    },
  },
  {
    id: "thing",
    path: "/v1/things/:thingId",
    scheme: "apiToken",
    problems: ["NOT_FOUND", "UPSTREAM_UNAVAILABLE"],
    params: z.strictObject({ thingId: z.string().min(26).max(26) }),
    query: z.strictObject({}),
    response: {
      everything: oneAt("everything"),
      shared_and_public: oneAt("shared_and_public"),
    },
  },
];

/**
An operation `oas` has nothing to say about, to put at a made-up path.
*/
const bare = {
  get: { operationId: "bare", responses: { "200": { description: "OK" } } },
};

describe("the /v1 contract under Spectral", () => {
  it("has nothing to say about the committed contract", async () => {
    await expect(lint(JSON.parse(committed))).resolves.toStrictEqual([]);
  });

  it("has nothing to say about a document the assembler made", async () => {
    await expect(lint(documentOf(rows))).resolves.toStrictEqual([]);
  });

  it("has turned off the rules that ask it for words, and no other", async () => {
    const asked = await lint(documentOf(rows), {});
    const rules = new Set(asked.map((line) => line.split(" at ", 1)[0]));

    expect(rules).toStrictEqual(new Set(Object.keys(wordless)));
  });

  it.each([
    [
      "a path that names what its operation does not take",
      ["paths", "/v1/others/{otherId}"],
      bare,
      "path-params at paths//v1/others/{otherId}/get",
    ],
    [
      "a component nothing answers",
      ["components", "schemas", "Orphan"],
      {},
      "oas3-unused-component at components/schemas/Orphan",
    ],
    [
      "a version that is no string",
      ["info", "version"],
      1,
      "oas3-schema at info/version",
    ],
    [
      "a path outside the version",
      ["paths", "/others"],
      bare,
      "v1-path-under-version at paths//others",
    ],
    [
      "a refusal that is no Problem",
      ["paths", "/v1/things", "get", "responses", "401", "content"],
      { "application/json": { schema: {} } },
      "v1-refusal-is-a-problem at paths//v1/things/get/responses/401",
    ],
  ])("names %s", async (_, path, leaf, said) => {
    const found = await lint(put(documentOf(rows), path, leaf));

    // The rule and the place: the words after them are Spectral's.
    expect(found.map((line) => line.split(": ", 1)[0])).toStrictEqual([said]);
  });
});
