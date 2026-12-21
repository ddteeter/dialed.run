/**
 * A mutated file builds nothing at module scope (design 373, #2021).
 *
 * A mutant in code that runs when its module loads is static: Stryker
 * cannot tell which test covers it, so it re-runs every related test for
 * it, and those were 80% of a Mutation run's test executions. So a file a
 * Mutation shard mutates holds, at its top level, only imports, exports,
 * types, function declarations, classes with no static initializer, and
 * `const` declarations whose initializer is inert: a number, `null`, a
 * name, an `as const` table of literals and names (Stryker skips what an
 * `as` wraps), or a call of a package's or the platform's bare name with
 * inert arguments (`createContext(undefined)`, `new WeakMap()`).
 *
 * Everything else is a site, and the fix is to build it on call: a
 * function declaration that returns the value, called where it is used.
 * Not a cache, which credits only the first test that builds, and not a
 * bare `"…" as const`, which takes the value out of mutation.
 * `npm run build-on-call -- "<shard>"` converts a shard's sites and lists
 * the ones it leaves for a hand edit.
 *
 * The rule is `scripts/build-on-call/scope.ts`, read here over every
 * mutated file ("mutated" is `scripts/mutation-shards/select.ts`'s, as
 * #1844's check reads it). It reads syntax only, so no program is built.
 *
 * In the `node` project because it reads the tree from disk.
 */
import nodePath from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  describeSite,
  HOLDERS,
  moduleScopeSites,
} from "../../scripts/build-on-call/scope";
import { isInScope, shardsOf } from "../../scripts/mutation-shards/select";
import strykerConfig from "../../stryker.conf.json";

const ROOT = `${process.cwd()}/`;
const SHARDS = shardsOf(strykerConfig.mutate);

/**
 * The shards design 373's later PRs convert. A shard comes off when its
 * sites are gone, and the last PR removes the list: it only shrinks.
 */
const NOT_YET: ReadonlySet<string> = new Set([
  "lib/contracts/garments (ts)",
  "lib/contracts/email (ts)",
  "lib/contracts/age (ts)",
  "lib/contracts/products (ts)",
  "lib/contracts/runs (ts)",
  "lib/contracts/thermal (ts)",
  "lib/contracts/api-v1 (ts)",
  "lib/sql (ts)",
  "lib/browser (ts)",
  "lib/photo-constraints (ts)",
  "lib/dates (ts)",
  "lib/photo-pipeline (ts)",
  "lib/wire-error (ts)",
  "lib/copy (ts)",
  "lib/visitor-address (ts)",
  "ui (tsx)",
  "ui (ts)",
  "modules/account/terms (ts)",
  "modules/account/route-decisions (ts)",
  "modules/api (ts)",
  "modules/auth (ts)",
  "modules/closet/service (ts)",
  "modules/email (ts)",
  "modules/enrichment (ts)",
  "modules/feed (ts)",
  "modules/notifications (ts)",
  "modules/onboarding (ts)",
  "modules/ops/public-web (ts)",
  "modules/ops/outbox (ts)",
  "modules/products (ts)",
  "modules/runs/parsers (ts)",
  "modules/runs/service (ts)",
  "modules/safety/rules (ts)",
  "modules/safety/screening (ts)",
  "modules/safety/blur (ts)",
  "modules/safety/reports (ts)",
  "modules/weather (ts)",
  "e2e/audit/shot-plan (ts)",
  "e2e/support/caption (ts)",
]);

const CONFIG = ts.getParsedCommandLineOfConfigFile(
  "tsconfig.json",
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
    },
  },
);

const PATHS = (CONFIG?.fileNames ?? []).map((name) =>
  nodePath.relative(ROOT, name),
);

function parsed(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
}

/**
Each site in the files `shard` mutates, as `file:line name: what`.
*/
function sitesOf(shard: (typeof SHARDS)[number]): string[] {
  return PATHS.filter((path) => isInScope(shard, path)).flatMap((path) => {
    const source = parsed(path, ts.sys.readFile(path) ?? "");
    return moduleScopeSites(source, HOLDERS[path]).map((site) =>
      describeSite(source, site),
    );
  });
}

/**
Each site in `code`, as `name: what`.
*/
function probe(code: string, holders?: Readonly<Record<string, string>>) {
  const source = parsed("probe.tsx", code);
  return moduleScopeSites(source, holders).map(
    (site) => `${site.name}: ${site.what}`,
  );
}

describe("#2021 · a mutated file builds nothing at module scope", () => {
  it("reads the mutated files, so the cases below are not vacuous", () => {
    const mutated = PATHS.filter((path) =>
      SHARDS.some((shard) => isInScope(shard, path)),
    );

    expect(mutated.length).toBeGreaterThan(900);
  });

  it("finds no site in a converted shard", () => {
    const converted = SHARDS.filter((shard) => !NOT_YET.has(shard.name));

    expect(converted.flatMap((shard) => sitesOf(shard))).toStrictEqual([]);
  });

  it("lists only real shards that still hold a site, so the list shrinks", () => {
    const names = new Set(SHARDS.map((shard) => shard.name));
    const emptied = SHARDS.filter(
      (shard) => NOT_YET.has(shard.name) && sitesOf(shard).length === 0,
    );

    expect([...NOT_YET].filter((name) => !names.has(name))).toStrictEqual([]);
    expect(emptied.map((shard) => shard.name)).toStrictEqual([]);
  });

  it("names as a holder only a let, with no initializer, in a mutated file", () => {
    const wrong = Object.entries(HOLDERS).flatMap(([path, holders]) => {
      const text = ts.sys.readFile(path) ?? "";
      const isMutated = SHARDS.some((shard) => isInScope(shard, path));
      return Object.keys(holders)
        .filter(
          (name) =>
            !isMutated ||
            !new RegExp(`^let ${name}(?::[^=]+)?;$`, "mu").test(text),
        )
        .map((name) => `${path} ${name}`);
    });

    expect(wrong).toStrictEqual([]);
  });

  it("fails a value Stryker mutates", () => {
    expect(
      probe(`
        const KEY = "theme";
        export const LINE = \`\${KEY} is set\`;
        const SHAPE = /^[a-z]+$/u;
        const IS_OPEN = true;
        const ROWS = [1, 2];
        const LABELS = { a: "A" };
        const DAY_S = 24 * 60 * 60;
        const FLOOR = -4;
        const pad = (n: number) => String(n);
        const later = function () { return 1; };
      `),
    ).toStrictEqual([
      "KEY: string",
      "LINE: template",
      "SHAPE: regex",
      "IS_OPEN: boolean",
      "ROWS: array",
      "LABELS: object",
      "DAY_S: arithmetic",
      "FLOOR: signed number",
      "pad: arrow function",
      "later: function expression",
    ]);
  });

  it("fails code the module runs as it loads", () => {
    expect(
      probe(`
        import { z } from "zod";
        import { tableOf } from "./table";
        function local() { return 1; }
        const schema = z.object({});
        const TABLE = tableOf(1);
        const ONE = local();
        const SEEN = new Set(["a"]);
        const SPREAD = new Set(...[1]);
        const NOW = new Date();
        const FIRST = ROWS[0];
        const MAYBE = ROWS?.length;
        let count = 0;
        const [A, B] = PAIR;
        register();
        namespace Loaded { export const at = Date.now(); }
        export default { a: 1 };
        class Holder { static rows = [1]; }
      `),
    ).toStrictEqual([
      "schema: call",
      "TABLE: call into the project",
      "ONE: call into the project",
      "SEEN: new",
      "SPREAD: new",
      "FIRST: expression",
      "MAYBE: expression",
      "count: let",
      "[A, B]: destructuring",
      "statement: top-level statement",
      "statement: top-level statement",
      "default: object",
      "Holder: static initializer",
    ]);
  });

  it("fails a scalar or code under as const, which would only hide it", () => {
    expect(
      probe(`
        const KEY = "theme" as const;
        const ROWS = [build()] as const;
        const HANDLERS = { run: () => 1 } as const;
      `),
    ).toStrictEqual([
      "KEY: scalar under as const",
      "ROWS: code under as const",
      "HANDLERS: code under as const",
    ]);
  });

  it("lets through what holds no mutant and runs no project code", () => {
    expect(
      probe(`
        import { createContext } from "react";
        import { OTHER, table } from "./other";
        export type Row = { id: string };
        interface Shape { id: string }
        declare const injected: string;
        declare module "virtual:probe" { export const at: number; }
        import legacy = require("./legacy");
        ;
        enum Mode { On, Off }
        export const MAX = 80;
        const BIG = 10n;
        const NOTHING = null;
        const ALIAS = OTHER;
        const WIDTH = table.width;
        export const KINDS = ["a", "b"] as const;
        const TABLE = {
          a: { label: "A", rows: [1, -2], on: true, kinds: KINDS },
          ...OTHER,
          [ALIAS]: \`\${MAX} wide\`,
        } as const satisfies Record<string, unknown>;
        const Context = createContext(undefined);
        const cache = /*#__PURE__*/ new WeakMap<object, string>();
        const encoder = new TextEncoder();
        const NEVER = Symbol("never sent");
        function build() { return { a: "A" }; }
        export default function main() { return build(); }
        class Refusal extends Error { readonly code = "refused"; }
        export { build };
        export * from "./other";
      `),
    ).toStrictEqual([]);
  });

  it("lets a named holder through, and only without an initializer", () => {
    const holders = { instance: "the auth instance is one object" };

    expect(probe(`let instance: object | undefined;`, holders)).toStrictEqual(
      [],
    );
    expect(probe(`let instance = build();`, holders)).toStrictEqual([
      "instance: let",
    ]);
    expect(probe(`let other: object | undefined;`, holders)).toStrictEqual([
      "other: let",
    ]);
  });
});
