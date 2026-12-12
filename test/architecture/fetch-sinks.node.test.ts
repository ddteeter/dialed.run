/**
 * **Only the files `eslint/fetch-sinks-data.ts` lists reach the network.**
 *
 * Law 4 asks every outbound call for a timeout and a parsed answer, and
 * that is only checkable where the calls are known. The registry lists
 * every file that uses the global `fetch`, and this test holds it to the
 * source both ways: a file that starts calling out fails until it has a
 * row, and a row whose file stopped fails until it goes. ESLint's
 * `no-restricted-globals` (`eslint.config.js`) says the same thing at the
 * line, with this list as its exception, so this also checks that the
 * config takes its list from the registry.
 *
 * A sink is a file that calls a fetch: the global one, or one it holds
 * as a parameter or variable typed `typeof fetch` or defaulted to the
 * global. The sinks are exactly the registry's sink rows, and every such
 * call passes a `signal`, so one timed call in a file does not vouch for
 * another. A row's facts are read against its file: the hosts it names
 * are in the source, the timeout it names is what the file hands
 * `AbortSignal.timeout`, and the file that reads its answer imports it.
 * Each call a row names is in its file, a counted call's receipt is spent
 * where the row says, and every receipt spent in `src` is one a row
 * names.
 *
 * In the `node` project because it reads the source tree from disk and
 * asks ESLint for its config.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { ESLint, Linter, type Rule, type Scope } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { fetchingLibraries, globalFetchFiles } from "../../eslint/fetch-sinks";
import {
  bindingSinks,
  fetchSinks,
  type FetchRow,
  type SinkCall,
} from "../../eslint/fetch-sinks-data";
import { codeOnly, withoutComments } from "./source-text";

const RULE = "no-restricted-globals";

const linter = new Linter();

/**
 * Where `code` uses the global `fetch` as a value: a call, a default, an
 * argument. Read by ESLint's own scope analysis, so a method named
 * `fetch`, a key named `fetch` and `typeof fetch` in a type are not uses.
 */
function globalFetchUses(code: string): number {
  return linter
    .verify(
      code,
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: { [RULE]: ["error", "fetch"] },
      },
      { filename: "probe.tsx" },
    )
    .filter((message) => message.ruleId === RULE).length;
}

/**
 * `fetch` reached as a property of the global object, which no scope
 * sees: `globalThis.fetch` in code, `self["fetch"]` with the name
 * written as a string, or `const { fetch: f } = window`.
 */
function doesReachThroughGlobal(source: string): boolean {
  const owner = String.raw`\b(?:globalThis|self|window)\b`;
  const code = codeOnly(source);
  return (
    new RegExp(String.raw`${owner}\s*\.\s*fetch\b`, "u").test(code) ||
    new RegExp(
      String.raw`\{[^{}]*\bfetch\b[^{}]*\}\s*=\s*${owner}(?!\s*[.[])`,
      "u",
    ).test(code) ||
    new RegExp(`${owner}\\s*\\[\\s*(["'\`])fetch\\1\\s*\\]`, "u").test(
      withoutComments(source),
    )
  );
}

const fetchName = z.object({
  type: z.literal("Identifier"),
  name: z.literal("fetch"),
});

/**
A value that is the global fetch: `fetch`, or `x ?? fetch`.
*/
const fetchValue = z.union([
  fetchName,
  z.object({ type: z.literal("LogicalExpression"), right: fetchName }),
]);

/**
A binding typed `typeof fetch`.
*/
const typeofFetch = z.object({
  type: z.literal("TSTypeQuery"),
  exprName: fetchName,
});

const typedAsFetch = z.object({
  typeAnnotation: z.object({ typeAnnotation: typeofFetch }),
});

/**
A binding defaulted to the global fetch: `{ f = fetch }`, `(f = fetch)`.
*/
const defaultedToFetch = z.object({
  parent: z.object({ type: z.literal("AssignmentPattern"), right: fetchValue }),
});

const declaredAsFetch = z.object({
  type: z.literal("VariableDeclarator"),
  init: fetchValue,
});

/**
Whether a variable holds a fetch, read from how it is declared.
*/
function doesHoldFetch(variable: Scope.Variable): boolean {
  return variable.defs.some(
    (def) =>
      typedAsFetch.safeParse(def.name).success ||
      defaultedToFetch.safeParse(def.name).success ||
      declaredAsFetch.safeParse(def.node).success,
  );
}

function variableNamed(
  scope: Scope.Scope,
  name: string,
): Scope.Variable | undefined {
  for (let at: Scope.Scope | null = scope; at !== null; at = at.upper) {
    const variable = at.set.get(name);
    if (variable !== undefined) return variable;
  }
  return undefined;
}

const abortSignalTimeout = z.object({
  type: z.literal("MemberExpression"),
  object: z.object({ name: z.literal("AbortSignal") }),
  property: z.object({ name: z.literal("timeout") }),
});

const timeoutCall = z.object({
  type: z.literal("CallExpression"),
  callee: abortSignalTimeout,
});

const signalHandedIn = z.object({
  type: z.literal("Identifier"),
  name: z.string().refine((name) => name !== "undefined"),
});

const signalKey = z.object({
  type: z.literal("Identifier"),
  name: z.literal("signal"),
});

const signalProperty = z.object({
  type: z.literal("Property"),
  key: signalKey,
  value: z.union([timeoutCall, signalHandedIn]),
});

const objectLiteral = z.object({
  type: z.literal("ObjectExpression"),
  properties: z.array(z.unknown()),
});

/**
Whether a fetch's options carry a `signal`: a timeout, or one handed in.
*/
function isSignalled(options: unknown): boolean {
  const parsed = objectLiteral.safeParse(options);
  return (
    parsed.success &&
    parsed.data.properties.some(
      (property) => signalProperty.safeParse(property).success,
    )
  );
}

/**
 * Reports each call to a fetch, the global one (a name no scope declares)
 * or one held in a binding, and says whether it passes a signal.
 */
const fetchCallsRule: Rule.RuleModule = {
  meta: {
    type: "problem",
    schema: [],
    messages: { signalled: "a timed fetch", unsignalled: "an untimed fetch" },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== "Identifier") return;
        const variable = variableNamed(
          context.sourceCode.getScope(node),
          node.callee.name,
        );
        const isFetch =
          variable === undefined
            ? node.callee.name === "fetch"
            : doesHoldFetch(variable);
        if (!isFetch) return;
        context.report({
          node,
          messageId: isSignalled(node.arguments[1])
            ? "signalled"
            : "unsignalled",
        });
      },
    };
  },
};

const CALLS = "probe/fetch-calls";

/**
The lines of `code` that call a fetch, and of those the ones with no signal.
*/
function fetchCalls(code: string): { calls: number[]; untimed: number[] } {
  const messages = linter
    .verify(
      code,
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: { probe: { rules: { "fetch-calls": fetchCallsRule } } },
        rules: { [CALLS]: "error" },
      },
      { filename: "probe.tsx" },
    )
    .filter((message) => message.ruleId === CALLS);
  return {
    calls: messages.map((message) => message.line),
    untimed: messages
      .filter((message) => message.messageId === "unsignalled")
      .map((message) => message.line),
  };
}

/**
Whether `source` imports the module at `file`, by any relative path.
*/
function doesImport(source: string, file: string): boolean {
  const name = path.posix.basename(file, ".ts");
  return new RegExp(String.raw`from "\.{1,2}/(?:[\w.-]+/)*${name}"`, "u").test(
    source,
  );
}

function sourceFiles(): string[] {
  return readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/u.test(file))
    .map((file) => path.posix.join("src", file.split(path.sep).join("/")))
    .filter((file) => !file.startsWith("src/db/migrations/"));
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

const rows: [string, FetchRow][] = Object.entries(fetchSinks);

/**
The file that mints receipts, and spends them for its callers.
*/
const LIMITER = "src/modules/ops/limits/rate-limit.ts";

/**
The kinds `file` spends a receipt as, one per `spendReceipt` call.
*/
function spends(file: string): string[] {
  return Array.from(
    withoutComments(read(file)).matchAll(/\bspendReceipt\(\w+, "([\w-]+)"\)/gu),
    (match) => match[1] ?? "",
  );
}

function callsOf(row: FetchRow): readonly SinkCall[] {
  return row.kind === "sink" ? (row.calls ?? []) : [];
}

function isCounted(
  entry: SinkCall,
): entry is Extract<SinkCall, { counted: unknown }> {
  return "counted" in entry;
}

function read(file: string): string {
  return readFileSync(file, "utf8");
}

describe("the fetch registry", () => {
  const files = sourceFiles();
  // Parsed only where the word appears: a file without it cannot use it.
  const mentioning = files
    .map((file) => [file, read(file)] as const)
    .filter(([, source]) => source.includes("fetch"));

  it("lists exactly the files that use the global fetch", () => {
    const using = mentioning
      .filter(([, source]) => globalFetchUses(source) > 0)
      .map(([file]) => file);
    expect(using).toContain("src/modules/runs/strava/api.ts");
    expect(using.toSorted(byName)).toStrictEqual(
      globalFetchFiles().toSorted(byName),
    );
  });

  it("has a sink row for exactly the files that call a fetch", () => {
    const calling = mentioning
      .filter(([, source]) => fetchCalls(source).calls.length > 0)
      .map(([file]) => file);
    expect(calling).toContain("src/modules/enrichment/firecrawl.ts");
    expect(calling.toSorted(byName)).toStrictEqual(
      rows
        .filter(([, row]) => row.kind === "sink")
        .map(([file]) => file)
        .toSorted(byName),
    );
  });

  it("gives every fetch call a signal", () => {
    const untimed = mentioning.flatMap(([file, source]) =>
      fetchCalls(source).untimed.map((line) => `${file}:${String(line)}`),
    );
    expect(untimed).toStrictEqual([]);
  });

  it("has no file reach fetch through the global object", () => {
    const reaching = files.filter((file) => doesReachThroughGlobal(read(file)));
    expect(reaching).toStrictEqual([]);
  });

  it.each(rows)("finds %s as its row describes it", (file, row) => {
    const source = withoutComments(read(file));
    if (row.kind === "passes on") {
      expect(existsSync(row.to)).toBe(true);
      expect(doesImport(source, row.to)).toBe(true);
      return;
    }
    expect(source).toContain(`AbortSignal.timeout(${row.timeout})`);
    const hostSource = read(row.hostsIn ?? file);
    const hosts = row.hosts === "any public host" ? [] : row.hosts;
    for (const host of hosts) expect(hostSource).toContain(`https://${host}`);
    if (row.movedBy !== undefined) {
      expect(read("src/env/env.d.ts")).toContain(`${row.movedBy}?: string`);
    }
    if (row.parsed !== "here") {
      expect(doesImport(read(row.parsed.by), file)).toBe(true);
    }
    const calls = callsOf(row);
    for (const entry of calls) {
      for (const name of entry.names) {
        expect(source).toMatch(new RegExp(String.raw`\b${name}\b`, "u"));
      }
      if (isCounted(entry)) {
        expect(spends(entry.spentIn ?? file)).toContain(entry.counted);
      }
    }
  });

  it("names every receipt a sink spends", () => {
    const spent = files
      .filter((file) => file !== LIMITER)
      .flatMap((file) => spends(file).map((kind) => `${file} ${kind}`));
    expect(spent).toContain(
      "src/modules/runs/strava/api.ts strava-connect-runner",
    );
    const named = [
      ...rows.map(([file, row]) => [file, callsOf(row)] as const),
      ...Object.entries(bindingSinks).map(
        ([file, row]) => [file, row.calls] as const,
      ),
    ].flatMap(([file, calls]) =>
      calls
        .filter((entry) => isCounted(entry))
        .map((entry) => `${entry.spentIn ?? file} ${entry.counted}`),
    );
    expect(new Set(spent)).toStrictEqual(new Set(named));
  });

  it.each(Object.entries(bindingSinks))(
    "reads %s's binding sink against its file",
    (file, row) => {
      const source = withoutComments(read(file));
      expect(source).toMatch(new RegExp(String.raw`\b${row.binding}\b`, "u"));
      for (const entry of row.calls) {
        for (const name of entry.names) {
          expect(source).toMatch(new RegExp(String.raw`\b${name}\b`, "u"));
        }
        expect(spends(file)).toContain(entry.counted);
      }
    },
  );

  it("names the calls of every sink but the pinned few", () => {
    // Only shrinks: a row leaves this list when its calls are named.
    const unnamed = rows
      .filter(([, row]) => row.kind === "sink" && row.calls === undefined)
      .map(([file]) => file);
    expect(unnamed.toSorted(byName)).toStrictEqual([
      "src/modules/enrichment/fetch-page.ts",
      "src/modules/enrichment/firecrawl.ts",
      "src/modules/enrichment/model/chat-completions.ts",
    ]);
  });

  it("lists only libraries the app depends on", () => {
    const manifest = z
      .object({ dependencies: z.record(z.string(), z.string()) })
      .parse(JSON.parse(read("package.json")));
    expect(
      Object.keys(fetchingLibraries).filter(
        (library) => manifest.dependencies[library] === undefined,
      ),
    ).toStrictEqual([]);
  });
});

describe("ESLint's fetch rule", () => {
  const eslint = new ESLint();

  const ruleSchema = z.object({ rules: z.record(z.string(), z.unknown()) });

  async function ruleFor(file: string): Promise<unknown> {
    const config: unknown = await eslint.calculateConfigForFile(file);
    return ruleSchema.parse(config).rules[RULE];
  }

  it("refuses the global fetch outside the registry", async () => {
    expect(await ruleFor("src/modules/feed/functions.ts")).toStrictEqual([
      2,
      expect.objectContaining({ name: "fetch" }),
    ]);
  });

  it.each(globalFetchFiles())("allows it in %s", async (file) => {
    expect(await ruleFor(file)).toStrictEqual([
      0,
      expect.objectContaining({ name: "fetch" }),
    ]);
  });

  it("would catch a call, a default and a handed-on fetch", () => {
    expect(globalFetchUses("/* eslint-disable */ const a = 1;")).toBe(0);
    expect(globalFetchUses('await fetch("https://example.com");')).toBe(1);
    expect(globalFetchUses("function a(f = fetch) { return f; }")).toBe(1);
    expect(globalFetchUses("const b = { fetchImpl: deps.f ?? fetch };")).toBe(
      1,
    );
    expect(globalFetchUses("const c = { fetch };")).toBe(1);
  });

  it("does not count a type, a method or a key named fetch", () => {
    expect(globalFetchUses("type F = typeof fetch;")).toBe(0);
    expect(
      globalFetchUses("const o = { async fetch(r: Request) { return r; } };"),
    ).toBe(0);
    expect(globalFetchUses("const o = { fetch: forecast }; o.fetch();")).toBe(
      0,
    );
  });

  it("would catch fetch through the global object", () => {
    expect(doesReachThroughGlobal("globalThis.fetch(url)")).toBe(true);
    expect(doesReachThroughGlobal("window . fetch")).toBe(true);
    expect(doesReachThroughGlobal('self["fetch"](url)')).toBe(true);
    expect(doesReachThroughGlobal("globalThis.crypto")).toBe(false);
    expect(doesReachThroughGlobal("const { fetch: f } = globalThis;")).toBe(
      true,
    );
    expect(doesReachThroughGlobal("const { fetch } = window.deps;")).toBe(
      false,
    );
    expect(doesReachThroughGlobal("window[reach]")).toBe(false);
    expect(doesReachThroughGlobal('const m = "globalThis.fetch";')).toBe(false);
  });

  it("would find a fetch held in a binding, and one without a signal", () => {
    expect(
      fetchCalls("async function f(go: typeof fetch) { await go(u); }"),
    ).toStrictEqual({ calls: [1], untimed: [1] });
    expect(
      fetchCalls(
        "const { go = fetch } = o;\ngo(u, { signal: AbortSignal.timeout(T) });",
      ),
    ).toStrictEqual({ calls: [2], untimed: [] });
    expect(
      fetchCalls("function f(go = fetch) { go(u, { signal }); }"),
    ).toStrictEqual({ calls: [1], untimed: [] });
    expect(
      fetchCalls("const go = deps.go ?? fetch;\ngo(u, { signal: undefined });"),
    ).toStrictEqual({ calls: [2], untimed: [2] });
    expect(
      fetchCalls("fetch(u, { signal: AbortSignal.any([]) });"),
    ).toStrictEqual({ calls: [1], untimed: [1] });
    expect(
      fetchCalls("fetch(u, { timeout: AbortSignal.timeout(T) });"),
    ).toStrictEqual({ calls: [1], untimed: [1] });
  });

  it("does not count a call to anything else", () => {
    expect(
      fetchCalls(
        "o.fetch(u);\nfunction f(fetch: Getter) { fetch(u); }\nconst go = fetchPage;\ngo(u);",
      ),
    ).toStrictEqual({ calls: [], untimed: [] });
  });
});
