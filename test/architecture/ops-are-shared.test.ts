import { describe, expect, it } from "vitest";

import { OPERATION_MIRRORS, type Mirror } from "./api-parity-lists";
import {
  codeOnly,
  declarationsIn,
  routeHandlersIn,
  serverFunctionsIn,
  withoutComments,
} from "./source-text";

/**
 * **One body, two doors** (design 374 §B2; the owner's ruling on #1910):
 * what an operation of the app's API mirrors, it reaches through the same
 * function the web does, so the two cannot answer differently.
 *
 * - Each function an operation mirrors is its gate and **one call** to a
 *   name its file imports from its module's `ops/` door. The plumbing
 *   around that call (the D1 handle, the validator, a route's 401 and
 *   404) is allowed; anything more is logic the app would not share.
 * - The mirroring row's `run`, followed through the API module's own
 *   declarations, calls **that same name**.
 * - A mirror whose functions cannot share a body (the session's, which
 *   read the request's cookies) says why in `answersApart`, and that list
 *   only shrinks: its count is pinned, and one whose functions now pass
 *   fails as stale.
 *
 * Read as text, as the parity gate reads them: a `functions.ts` or a
 * route cannot be imported by a test.
 */
const functionSources: Record<string, string> = import.meta.glob(
  "../../src/modules/*/functions.ts",
  { query: "?raw", import: "default", eager: true },
);

const routeSources: Record<string, string> = import.meta.glob(
  "../../src/routes/**/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true },
);

const apiSources: Record<string, string> = import.meta.glob(
  "../../src/modules/api/*.ts",
  { query: "?raw", import: "default", eager: true },
);

/**
How many mirrors answer apart. Lower it as they come to share a body.
*/
const ANSWERS_APART_PIN = 1;

/**
 * What a mirrored function may call besides its one shared call: its
 * gate, the D1 handle, the clock, the server function's own builder and validator,
 * and a route's request: its header, its address (`URL`), and its
 * `Response`.
 */
const PLUMBING = new Set([
  "createServerFn",
  "validator",
  "handler",
  "parse",
  "db",
  "coreDb",
  "primaryCoreDb",
  "nowSeconds",
  "optionalUserId",
  "requireUserId",
  "verifiedUserId",
  "requireUserIdBeforeTerms",
  "requireUserIdWhileLeaving",
  "sessionFromRequest",
  "get",
  "URL",
  "Response",
]);

interface Source {
  readonly name: string;
  readonly body: string;
}

interface Sharing {
  /**
  Each mirrored function or route handler, by its parity name.
  */
  readonly functions: readonly Source[];
  /**
  The names each mirrored file imports from an `ops/` door, by file.
  */
  readonly opsImports: Readonly<Record<string, readonly string[]>>;
  /**
  Each operation's row in the table, by id, as text.
  */
  readonly rows: Readonly<Record<string, string>>;
  /**
  The API module's top-level declarations, by bare name.
  */
  readonly declarations: ReadonlyMap<string, string>;
  readonly mirrors: Readonly<Record<string, Mirror>>;
}

/**
The words before a `(` that are the language's, not a call.
*/
const KEYWORDS = new Set([
  "async",
  "await",
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "function",
  "return",
]);

/**
The names a body calls, in order: each word before a `(` but a keyword.
*/
function callsIn(body: string): string[] {
  return Array.from(
    codeOnly(body).matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/gu),
    ([, name = ""]) => name,
  ).filter((name) => !KEYWORDS.has(name));
}

/**
 * `body` with a schema that is built on call (`placeInput().parse(`) read
 * as one that is not (`placeInput.parse(`): the validator, not a call
 * beside the gate.
 */
function withInputsNamed(body: string): string {
  return body.replaceAll(/\b(\w+Input)\(\)\.parse\(/gu, "$1.parse(");
}

/**
`routes/closet/photo.$itemId.$size.ts GET` → `routes/closet/photo.$itemId.$size.ts`.
*/
function fileOf(name: string): string {
  return name.slice(0, name.lastIndexOf(" "));
}

/**
 * The one `ops/` name `fn` calls, or what is wrong with it: a call to
 * neither the plumbing nor its file's `ops/` imports, or not exactly one
 * shared call.
 */
function sharedCallOf(
  fn: Source,
  opsImports: Sharing["opsImports"],
): { name: string } | { failure: string } {
  const shared = new Set(opsImports[fileOf(fn.name)]);
  const calls = callsIn(withInputsNamed(fn.body)).filter(
    (call) => !PLUMBING.has(call),
  );
  const extra = calls.filter((call) => !shared.has(call));
  if (extra.length > 0) {
    return {
      failure: `${fn.name} calls ${extra.join(", ")} beside its gate`,
    };
  }
  const [only, ...more] = calls;
  return only === undefined || more.length > 0
    ? { failure: `${fn.name} makes ${String(calls.length)} shared calls` }
    : { name: only };
}

/**
 * Whether `text`, followed through the API's declarations it names,
 * calls `name`. Each declaration is read once.
 */
function doesReach(
  text: string,
  name: string,
  declarations: Sharing["declarations"],
  seen = new Set<string>(),
): boolean {
  if (new RegExp(String.raw`\b${name}\s*\(`, "u").test(text)) return true;
  const named = Array.from(
    codeOnly(text).matchAll(/\b([A-Za-z_$][\w$]*)\b/gu),
    ([, word = ""]) => word,
  ).filter((word) => declarations.has(word) && !seen.has(word));
  for (const word of named) seen.add(word);
  return named.some((word) =>
    doesReach(declarations.get(word) ?? "", name, declarations, seen),
  );
}

/**
What is wrong with one mirror that says it shares a body.
*/
function mirrorFailure(
  id: string,
  fnName: string,
  sharing: Sharing,
): string | undefined {
  const fn = sharing.functions.find(({ name }) => name === fnName);
  if (fn === undefined) return `${id} mirrors ${fnName}, which is not read`;
  const shared = sharedCallOf(fn, sharing.opsImports);
  if ("failure" in shared) return shared.failure;
  return doesReach(sharing.rows[id] ?? "", shared.name, sharing.declarations)
    ? undefined
    : `${id} never calls ${shared.name}, which ${fnName} calls`;
}

function mirrorFailures(
  id: string,
  mirrored: readonly string[],
  sharing: Sharing,
): string[] {
  return mirrored
    .map((fnName) => mirrorFailure(id, fnName, sharing))
    .filter((failure) => failure !== undefined);
}

/**
What is wrong with one mirror that answers apart: nothing, unless it no longer has to.
*/
function apartFailures(
  id: string,
  mirrored: readonly string[],
  sharing: Sharing,
): string[] {
  const isShare = mirrored.every((fnName) => {
    const fn = sharing.functions.find(({ name }) => name === fnName);
    return (
      fn !== undefined && !("failure" in sharedCallOf(fn, sharing.opsImports))
    );
  });
  return isShare ? [`${id} answers apart, but its functions share a body`] : [];
}

function sharingFailures(sharing: Sharing): string[] {
  return Object.entries(sharing.mirrors).flatMap(([id, mirror]) => {
    if (!("mirrors" in mirror)) return [];
    return mirror.answersApart === undefined
      ? mirrorFailures(id, mirror.mirrors, sharing)
      : apartFailures(id, mirror.mirrors, sharing);
  });
}

/**
The names a file imports from an `ops/` door, its own module's or another's.
*/
function opsImportsOf(source: string): string[] {
  return Array.from(
    source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"[^"]*\/ops"/gu),
    ([, names = ""]) => names.split(","),
  )
    .flat()
    .map((part) => part.trim())
    .filter((part) => part !== "" && !part.startsWith("type "));
}

/**
`../../src/modules/closet/functions.ts` → `closet/functions.ts`, as the parity names files.
*/
function parityFile(path: string): string {
  return path.replace("../../src/modules/", "").replace("../../src/", "");
}

/**
Each row's text in the table's source, by id: comments out, strings kept.
*/
function rowsIn(source: string): Record<string, string> {
  return Object.fromEntries(
    withoutComments(source)
      .split(/\b(?:open|token|session)Operation\(\{/u)
      .flatMap((row) => {
        const id = /^\s*id:\s*"([^"]+)"/u.exec(row)?.[1];
        return id === undefined ? [] : [[id, row] as const];
      }),
  );
}

function realSharing(): Sharing {
  const sources = { ...functionSources, ...routeSources };
  return {
    functions: [
      ...serverFunctionsIn(functionSources),
      ...routeHandlersIn(routeSources),
    ],
    opsImports: Object.fromEntries(
      Object.entries(sources).map(([path, source]) => [
        parityFile(path),
        opsImportsOf(source),
      ]),
    ),
    rows: rowsIn(apiSources["../../src/modules/api/operation-rows.ts"] ?? ""),
    declarations: new Map(
      declarationsIn(apiSources).map(({ name, body }) => [
        name.slice(name.lastIndexOf(" ") + 1),
        body,
      ]),
    ),
    mirrors: OPERATION_MIRRORS,
  };
}

describe("one body, two doors", () => {
  it("holds every mirrored function to its gate and one shared call, and every mirroring row to that call", () => {
    const sharing = realSharing();
    expect(Object.keys(sharing.rows)).toContain("closetPhoto");
    expect(sharing.opsImports["closet/functions.ts"]).toContain("listItems");
    expect(sharingFailures(sharing)).toStrictEqual([]);
  });

  it("pins how many mirrors answer apart", () => {
    const apart = Object.values(OPERATION_MIRRORS).filter(
      (mirror) => "mirrors" in mirror && mirror.answersApart !== undefined,
    );
    expect(apart).toHaveLength(ANSWERS_APART_PIN);
  });
});

describe("one body, two doors, over fixtures", () => {
  const SHARED = `export const listFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => input.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return listThings(db(), userId, data);
  });
`;
  const ROUTE = `GET: async ({ request, params }) => {
        const session = await sessionFromRequest(request);
        if (!session) return new Response("Unauthorized", { status: 401 });
        const served = await thingPhoto(coreDb(), session.user.id, request.headers.get("x"));
        return served ?? new Response("Not found", { status: 404 });
      },
`;
  const TABLE = `[
    sessionOperation({
      id: "list",
      gate: "requireUserId",
      run: listRun,
    }),
    sessionOperation({
      id: "photo",
      run: async (input) => (await photoRun(input)) ?? NOT_FOUND,
    }),
    sessionOperation({
      id: "apart",
      run: apartRun,
    }),
  ]`;

  function fixture(overrides: Partial<Sharing> = {}): Sharing {
    return {
      functions: [
        ...serverFunctionsIn({
          "../../src/modules/things/functions.ts": SHARED,
        }),
        { name: "routes/things/photo.ts GET", body: ROUTE },
        {
          name: "things/functions.ts apartFn",
          body: "createServerFn().handler(async () => readCookies(request()))",
        },
      ],
      opsImports: {
        "things/functions.ts": ["listThings"],
        "routes/things/photo.ts": ["thingPhoto"],
      },
      rows: rowsIn(TABLE),
      declarations: new Map(
        Object.entries({
          listRun:
            "async function listRun() { return mapped(await listThings(coreDb())); }",
          mapped: "function mapped(x) { return x; }",
          photoRun:
            "async function photoRun() { return new Served(await thingPhoto()); }",
          apartRun: "async function apartRun() { return sessionView(); }",
        }),
      ),
      mirrors: {
        list: { mirrors: ["things/functions.ts listFn"] },
        photo: { mirrors: ["routes/things/photo.ts GET"] },
        apart: {
          mirrors: ["things/functions.ts apartFn"],
          answersApart: "it reads the request's cookies",
        },
      },
      ...overrides,
    };
  }

  it("passes a function that is its gate and one shared call, mirrored by a row that reaches it", () => {
    expect(sharingFailures(fixture())).toStrictEqual([]);
  });

  it("fails a mirrored function with logic beside its shared call", () => {
    const busy = SHARED.replace(
      "return listThings(",
      "audit(userId);\n    return listThings(",
    );
    const sharing = fixture();
    expect(
      sharingFailures({
        ...sharing,
        functions: [
          ...serverFunctionsIn({
            "../../src/modules/things/functions.ts": busy,
          }),
          ...sharing.functions.slice(1),
        ],
      }),
    ).toStrictEqual(["things/functions.ts listFn calls audit beside its gate"]);
  });

  it("reads an input schema built on call as the validator, and no other call", () => {
    const sharing = fixture();
    const failuresOf = (validated: string) =>
      sharingFailures({
        ...sharing,
        functions: [
          ...serverFunctionsIn({
            "../../src/modules/things/functions.ts": SHARED.replace(
              "input.parse(data)",
              () => validated,
            ),
          }),
          ...sharing.functions.slice(1),
        ],
      });
    expect(failuresOf("listInput().parse(data)")).toStrictEqual([]);
    expect(failuresOf("listInput().parse(tidied(data))")).toStrictEqual([
      "things/functions.ts listFn calls tidied beside its gate",
    ]);
    expect(failuresOf("listInput(1).parse(data)")).toStrictEqual([
      "things/functions.ts listFn calls listInput beside its gate",
    ]);
    expect(failuresOf("other().parse(data)")).toStrictEqual([
      "things/functions.ts listFn calls other beside its gate",
    ]);
  });

  it("fails a mirrored function that calls no shared name, or two", () => {
    expect(
      sharingFailures(
        fixture({
          opsImports: {
            "things/functions.ts": ["listThings", "requireAnything"],
            "routes/things/photo.ts": [],
          },
        }),
      ),
    ).toStrictEqual([
      "routes/things/photo.ts GET calls thingPhoto beside its gate",
    ]);
    const twice = SHARED.replace(
      "return listThings(db(), userId, data);",
      "await listThings(db(), userId, data);\n    return listThings(db(), userId, data);",
    );
    const sharing = fixture();
    expect(
      sharingFailures({
        ...sharing,
        functions: [
          ...serverFunctionsIn({
            "../../src/modules/things/functions.ts": twice,
          }),
          ...sharing.functions.slice(1),
        ],
      }),
    ).toStrictEqual(["things/functions.ts listFn makes 2 shared calls"]);
  });

  it("fails a row that never reaches the shared call, however far it is followed", () => {
    const sharing = fixture();
    expect(
      sharingFailures({
        ...sharing,
        declarations: new Map([
          ...sharing.declarations,
          [
            "listRun",
            "async function listRun() { return mapped(await other()); }",
          ],
        ]),
      }),
    ).toStrictEqual([
      "list never calls listThings, which things/functions.ts listFn calls",
    ]);
  });

  it("fails a mirror that names a function it cannot read", () => {
    expect(
      sharingFailures(
        fixture({
          mirrors: { list: { mirrors: ["things/functions.ts goneFn"] } },
        }),
      ),
    ).toStrictEqual([
      "list mirrors things/functions.ts goneFn, which is not read",
    ]);
  });

  it("fails a stale answersApart, whose functions now share a body", () => {
    const sharing = fixture();
    expect(
      sharingFailures({
        ...sharing,
        mirrors: {
          list: {
            mirrors: ["things/functions.ts listFn"],
            answersApart: "it once read cookies",
          },
        },
      }),
    ).toStrictEqual(["list answers apart, but its functions share a body"]);
  });

  it("reads a file's ops imports, leaving out types and other doors", () => {
    expect(
      opsImportsOf(`import { a, type B, c } from "./ops";
import { d } from "../../modules/closet/ops";
import { e } from "./service";`),
    ).toStrictEqual(["a", "c", "d"]);
  });
});
