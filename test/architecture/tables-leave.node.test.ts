/**
 * Every table's rows can leave (design 340, #1583): each table in
 * `src/db/schema-*.ts` is named by a delete somewhere in `src/`, or is on
 * `KEPT` with a reason. #1224's 3-year sweep had no delete for
 * `review_audit`, and nothing noticed, because the list of what the sweep
 * deletes was written by hand and the schema grew past it.
 *
 * The tables come from the schema modules, never a list here, as
 * `test/account/purge-coverage.test.ts` reads them, so a table added later
 * is asked the day it lands. It asks whether a table's rows can leave, not
 * when: a table only the purge deletes from passes.
 *
 * "Named by a delete" is read with TypeScript's parser, inside one
 * top-level declaration:
 *
 * - `<db>.delete(<table>)`;
 * - a call to a helper that deletes its own parameter (`deletedBefore`,
 *   `heldDelete`), with a table in that parameter's place;
 * - a table in a list, in a declaration that deletes by a variable (the
 *   purge's lists of tables);
 * - `` sql`DELETE FROM ${<table>}` ``.
 *
 * In the `node` project because it reads `src/` from disk with the
 * TypeScript compiler, which workerd cannot load.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { is } from "drizzle-orm";
import { SQLiteTable, getTableConfig } from "drizzle-orm/sqlite-core";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import * as authSchema from "../../src/db/schema-auth";
import * as coreSchema from "../../src/db/schema-core";
import * as opsSchema from "../../src/db/schema-ops";
import * as weatherSchema from "../../src/db/schema-weather";

/**
 * The tables nothing deletes from, and why that is right. Exactly these: a
 * table that no delete names and that has no row here fails, and so does a
 * row here for a table a delete now names, or for no table at all.
 */
const KEPT_REASONS: Readonly<Record<string, string>> = {
  brands:
    "shared catalogue rows (CLAUDE.md: products are shared canonical rows)",
  products: "shared catalogue rows; a hidden product keeps its row",
  invite_codes:
    "an operator's codes; a redemption keeps its code, and the purge blanks a label that names an address",
  cron_checkpoints: "one row a cron, overwritten each run",
  weather_observations:
    "the shared observation cache, in its own database (docs/architecture.md)",
  cities:
    "GeoNames reference data; a reload deletes what an earlier load left (scripts/load-cities.ts)",
  city_names: "GeoNames reference data, loaded and replaced with cities",
  link_reads: "retention owed: #1611",
  product_snapshots: "retention owed: #1611",
  link_landings: "retention owed: #1611",
  brand_domains:
    "data grown by PR, as brands are: a brand's own domains (design 364, owner call 2)",
  product_codes:
    "shop data with no user id, kept with the products they map to (design 364, owner call 3)",
  product_match_decisions:
    "the match log, shop data with no user id, the evidence for a later merge (design 364, owner call 3)",
};

const KEPT: ReadonlyMap<string, string> = new Map(Object.entries(KEPT_REASONS));

/**
 * Each table's export name (what a delete names) with its SQL name (what
 * a failure and `KEPT` say).
 */
const TABLE_ENTRIES: readonly (readonly [string, string])[] = [
  authSchema,
  coreSchema,
  opsSchema,
  weatherSchema,
].flatMap((schema) =>
  Object.entries(schema)
    .filter((entry): entry is [string, SQLiteTable] =>
      is(entry[1], SQLiteTable),
    )
    .map(
      ([exported, table]) => [exported, getTableConfig(table).name] as const,
    ),
);

const TABLES: ReadonlyMap<string, string> = new Map(TABLE_ENTRIES);

const TABLE_NAMES: readonly string[] = TABLE_ENTRIES.map(([, table]) => table);

interface Source {
  readonly name: string;
  readonly text: string;
}

interface Declaration {
  readonly name: string;
  readonly node: ts.Node;
  readonly params: readonly string[];
}

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * What the app ships, outside `src/db/` (the schema names every table, and
 * its migrations are SQL): no tests, no generated route tree.
 */
function shippedSources(): readonly Source[] {
  return readdirSync(path.join(ROOT, "src"), {
    recursive: true,
    withFileTypes: true,
  })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.tsx?$/u.test(entry.name) &&
        !entry.name.includes(".test.") &&
        !entry.name.endsWith(".gen.ts"),
    )
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.startsWith(path.join(ROOT, "src", "db") + path.sep))
    .map((file) => ({
      name: path.relative(ROOT, file),
      text: readFileSync(file, "utf8"),
    }));
}

function paramsOf(node: ts.Node | undefined): readonly string[] {
  return node !== undefined &&
    (ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isFunctionDeclaration(node))
    ? node.parameters.map((param) => param.name.getText())
    : [];
}

function declarationsOf(source: Source): readonly Declaration[] {
  const file = ts.createSourceFile(
    source.name,
    source.text,
    ts.ScriptTarget.Latest,
    true,
  );
  return file.statements.flatMap((statement): Declaration[] => {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      return [
        {
          name: statement.name.text,
          node: statement,
          params: paramsOf(statement),
        },
      ];
    }
    if (!ts.isVariableStatement(statement)) return [];
    return statement.declarationList.declarations.map((declaration) => ({
      name: declaration.name.getText(),
      node: declaration,
      params: paramsOf(declaration.initializer),
    }));
  });
}

/**
 * Every node under `root`, root included.
 */
function nodesUnder(root: ts.Node): readonly ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

/**
 * The identifier in `<x>.delete(<identifier>)`, if `node` is that.
 */
function deleted(node: ts.Node): string | undefined {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== "delete" ||
    node.arguments.length !== 1
  ) {
    return undefined;
  }
  const [argument] = node.arguments;
  return argument !== undefined && ts.isIdentifier(argument)
    ? argument.text
    : undefined;
}

/**
 * Helpers that delete one of their own parameters, by name, with that
 * parameter's place.
 */
function deletingHelpers(
  declarations: readonly Declaration[],
): ReadonlyMap<string, number> {
  const helpers = new Map<string, number>();
  for (const declaration of declarations) {
    for (const node of nodesUnder(declaration.node)) {
      const at = declaration.params.indexOf(deleted(node) ?? "");
      if (at !== -1) helpers.set(declaration.name, at);
    }
  }
  return helpers;
}

/**
 * The table a helper call hands its deleting parameter, if `node` is one.
 */
function handedToHelper(
  node: ts.Node,
  helpers: ReadonlyMap<string, number>,
): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) {
    return undefined;
  }
  const at = helpers.get(node.expression.text);
  const argument = at === undefined ? undefined : node.arguments[at];
  return argument !== undefined && ts.isIdentifier(argument)
    ? argument.text
    : undefined;
}

/**
 * The identifiers a list names: `[a, b]`, or the first of each pair in
 * `[[a, column], [b, column]]`.
 */
function listed(node: ts.Node): readonly string[] {
  if (!ts.isArrayLiteralExpression(node)) return [];
  return node.elements.flatMap((element) => {
    const head = ts.isArrayLiteralExpression(element)
      ? element.elements[0]
      : element;
    return head !== undefined && ts.isIdentifier(head) ? [head.text] : [];
  });
}

/**
 * The identifiers interpolated straight after `DELETE FROM` in a tagged
 * template.
 */
function deletedFromInSql(node: ts.Node): readonly string[] {
  if (
    !ts.isTaggedTemplateExpression(node) ||
    !ts.isTemplateExpression(node.template)
  ) {
    return [];
  }
  const { head, templateSpans } = node.template;
  return templateSpans.flatMap((span, index) => {
    const before =
      index === 0 ? head.text : templateSpans[index - 1]?.literal.text;
    return /DELETE\s+FROM\s*$/iu.test(before ?? "") &&
      ts.isIdentifier(span.expression)
      ? [span.expression.text]
      : [];
  });
}

/**
 * The tables one declaration deletes from, each with how it was read.
 */
function deletesIn(
  declaration: Declaration,
  helpers: ReadonlyMap<string, number>,
): readonly (readonly [string, string])[] {
  const nodes = nodesUnder(declaration.node);
  const direct = nodes
    .map((node) => deleted(node))
    .filter((table) => table !== undefined);
  const isByVariable = direct.some((name) => !TABLES.has(name));
  return [
    ...direct.map((table) => [table, "delete"] as const),
    ...nodes.flatMap((node) => {
      const table = handedToHelper(node, helpers);
      return table === undefined ? [] : [[table, "helper"] as const];
    }),
    ...(isByVariable
      ? nodes.flatMap((node) =>
          listed(node).map((table) => [table, "list"] as const),
        )
      : []),
    ...nodes.flatMap((node) =>
      deletedFromInSql(node).map((table) => [table, "sql"] as const),
    ),
  ];
}

/**
 * Each table's SQL name with where a delete names it.
 */
function leavers(
  sources: readonly Source[],
): ReadonlyMap<string, readonly string[]> {
  const declarations = sources.flatMap((source) =>
    declarationsOf(source).map((declaration) => ({ source, declaration })),
  );
  const helpers = deletingHelpers(
    declarations.map(({ declaration }) => declaration),
  );
  const found = new Map<string, string[]>();
  for (const { source, declaration } of declarations) {
    for (const [exported, how] of deletesIn(declaration, helpers)) {
      const table = TABLES.get(exported);
      if (table === undefined) continue;
      found.set(table, [
        ...(found.get(table) ?? []),
        `${source.name} ${declaration.name} (${how})`,
      ]);
    }
  }
  return found;
}

function failures(
  found: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  return [
    ...TABLE_NAMES.filter((table) => !found.has(table) && !KEPT.has(table)).map(
      (table) =>
        `${table}: no statement in src/ deletes from it, and KEPT has no row for it`,
    ),
    ...TABLE_NAMES.filter((table) => found.has(table) && KEPT.has(table)).map(
      (table) =>
        `${table}: KEPT says nothing deletes from it, but ${(found.get(table) ?? []).join(", ")} does`,
    ),
    ...Object.keys(KEPT_REASONS)
      .filter((table) => !TABLE_NAMES.includes(table))
      .map((table) => `${table}: a KEPT row for no table`),
  ];
}

describe("every table's rows can leave (design 340)", () => {
  it("read the schema, so the check below is not vacuous", () => {
    expect(TABLES.size).toBeGreaterThan(50);
    expect(TABLE_NAMES).toContain("review_audit");
  });

  it("finds a delete for every table not on KEPT, and none for a KEPT one", () => {
    const found = leavers(shippedSources());
    expect(failures(found)).toEqual([]);
  });

  it("reads each of the four ways a delete names a table", () => {
    const found = leavers([
      {
        name: "direct.ts",
        text: "export async function wipe(db) { await db.delete(reviewAudit); }",
      },
      {
        name: "helper.ts",
        text: [
          "export const deleteAll = (db, table) => db.delete(table);",
          "export function sweep(db) { return deleteAll(db, follows); }",
        ].join("\n"),
      },
      {
        name: "list.ts",
        text: [
          "const OWNED = [[blocks, blocks.userId]];",
          "export function purge(db) {",
          "  const lists = [follows];",
          "  for (const table of lists) db.delete(table);",
          "  return OWNED;",
          "}",
        ].join("\n"),
      },
      {
        name: "sql.ts",
        text: "export const tail = sql`DELETE FROM ${session} WHERE 1`;",
      },
    ]);
    const where = (table: string): readonly string[] => found.get(table) ?? [];
    expect(where("review_audit")).toEqual(["direct.ts wipe (delete)"]);
    expect(where("follows")).toEqual([
      "helper.ts sweep (helper)",
      "list.ts purge (list)",
    ]);
    expect(where("session")).toEqual(["sql.ts tail (sql)"]);
    // A list in a declaration that deletes by no variable is not a delete.
    expect(where("blocks")).toEqual([]);
  });

  it("fails a table no delete names, and a KEPT table a delete names", () => {
    const fixtures = TABLE_ENTRIES.map(([exported, table]) => ({
      name: `${table}.ts`,
      text:
        table === "review_audit" || KEPT.has(table)
          ? ""
          : `export const wipe = (db) => db.delete(${exported});`,
    }));
    const [kept = ""] = KEPT.keys();
    const keptExport =
      TABLE_ENTRIES.find(([, table]) => table === kept)?.[0] ?? "";
    const reported = failures(
      leavers([
        ...fixtures,
        {
          name: "kept.ts",
          text: `export const x = (db) => db.delete(${keptExport});`,
        },
      ]),
    );
    expect(reported).toHaveLength(2);
    expect(reported).toContain(
      `${kept}: KEPT says nothing deletes from it, but kept.ts x (delete) does`,
    );
    expect(reported).toContain(
      "review_audit: no statement in src/ deletes from it, and KEPT has no row for it",
    );
  });
});
