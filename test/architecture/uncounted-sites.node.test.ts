import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Where a call goes uncounted as an operator's own press, or as the
 * owner's own (`Uncounted`'s "operator" and "owner only"): a counted sink
 * takes either in place of a count, so a queue path or a runner's request
 * that started passing one would spend nothing. Each place one is built
 * is listed here, with the press it stands for; a new one fails until it
 * is. "owner only" is built nowhere in the app: the owner's eval
 * (`eval/`), run on the owner's machine with the owner's key, is its one
 * maker.
 *
 * Every `new Uncounted` in `src` and `eval` is read as written: its
 * reason must be a string written in place, with no type argument, and
 * the class is never imported under another name, so no reason reaches
 * a sink unread here. Other reasons pass without a row.
 */
const SITES: Readonly<Record<string, string>> = {
  "src/modules/account/access/invites.ts inviteFromRequest operator":
    "the Desk's invite from an access request",
  "src/modules/account/data/deletion-link.ts ageClosure operator":
    "the Desk's age closure",
  "src/modules/account/data/deletion-link.ts sendDeletionLink operator":
    "the Desk's deletion link",
  "src/modules/account/handles/username.ts forceRename operator":
    "the Desk's rename, its purge's default",
  "src/modules/enrichment/consume.ts operatorTurn operator":
    "the Desk's re-run of an extraction (reextract), owner 2026-11-21",
  "src/modules/feed/moderation/garment-moderation.ts removalWrites operator":
    "the Desk's removal of a garment photo",
  "src/modules/feed/moderation/moderation.ts authorNotice operator":
    "the Desk's notice to a removed entry's author",
  "src/modules/feed/moderation/moderation.ts moderateContent operator":
    "the Desk's Remove, takedown and quarantine, its purge's default",
  "src/modules/feed/moderation/removal-requests.ts decideRemovalRequest operator":
    "the Desk's decision on a removal request, its notice to the requester",
  "src/modules/feed/moderation/removal-requests.ts decideRemovalRequest operator (2)":
    "the Desk's decision on a removal request, its purge's default",
  "src/modules/safety/functions.ts banUserAction operator":
    "the Desk's ban, behind requireAdmin",
  "src/modules/safety/runners/bans.ts banEmail operator":
    "the Desk's closure notice",
  "src/modules/safety/runners/bans.ts reopenEmail operator":
    "the Desk's reopen notice",
  "eval/extractions.ts askOne owner only": "the owner's extraction eval",
  "eval/match/facts.ts readCase owner only": "the owner's match eval",
  "eval/match/four-brands.ts main owner only":
    "the owner's four-brand eval, its page",
  "eval/match/four-brands.ts main owner only (2)":
    "the owner's four-brand eval, its proxy",
  "eval/match/name-guide.ts askProduction owner only": "the owner's name guide",
};

const NAMED = new Set(["operator", "owner only"]);
const ROOT = path.resolve(import.meta.dirname, "../..");

interface Scan {
  readonly sites: string[];
  readonly unread: string[];
}

/**
The name of the top-level statement `node` sits in, for a site's row.
*/
function declarationOf(node: ts.Node): string {
  let top = node;
  while (!ts.isSourceFile(top.parent)) top = top.parent;
  if (ts.isVariableStatement(top)) {
    const [first] = top.declarationList.declarations;
    return first?.name.getText() ?? "(module scope)";
  }
  return ts.isFunctionDeclaration(top) || ts.isClassDeclaration(top)
    ? (top.name?.text ?? "(default export)")
    : "(module scope)";
}

function isUncounted(node: ts.Node): node is ts.NewExpression {
  return (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "Uncounted"
  );
}

/**
The reason a construction writes in place, or undefined if it writes none.
*/
function writtenReason(built: ts.NewExpression): string | undefined {
  const [reason] = built.arguments ?? [];
  if (reason === undefined || built.typeArguments !== undefined) return;
  return ts.isStringLiteral(reason) ? reason.text : undefined;
}

/**
Each site a source builds, and each construction or import this cannot read.
*/
function scan(file: string, source: string): Scan {
  const parsed = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const sites: string[] = [];
  const unread: string[] = [];
  const where = (node: ts.Node) =>
    `${file}:${String(parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1)}`;
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportSpecifier(node) &&
      node.propertyName?.getText() === "Uncounted"
    ) {
      unread.push(`${where(node)} imports Uncounted under another name`);
    }
    if (isUncounted(node)) {
      const reason = writtenReason(node);
      if (reason === undefined) {
        unread.push(`${where(node)} ${node.getText()}`);
      } else if (NAMED.has(reason)) {
        const site = `${file} ${declarationOf(node)} ${reason}`;
        const seen = sites.filter((s) => s.startsWith(site)).length;
        sites.push(seen === 0 ? site : `${site} (${String(seen + 1)})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return { sites, unread };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((file) => /\.tsx?$/u.test(file))
    .map((file) => path.join(dir, file));
}

function scanTree(): Scan {
  const scans = ["src", "eval"]
    .flatMap((dir) => sourceFiles(dir))
    .map((file) => scan(file, readFileSync(path.join(ROOT, file), "utf8")));
  return {
    sites: scans.flatMap((s) => s.sites),
    unread: scans.flatMap((s) => s.unread),
  };
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

describe("an operator's or the owner's uncounted call", () => {
  it("is built only where a row here says whose press it is", () => {
    expect(scanTree().sites.toSorted(byName)).toStrictEqual(
      Object.keys(SITES).toSorted(byName),
    );
  });

  it("is built nowhere in the app as the owner's", () => {
    const owners = Object.keys(SITES).filter((site) =>
      site.includes(" owner only"),
    );
    expect(owners.filter((site) => site.startsWith("src/"))).toStrictEqual([]);
    expect(owners).toHaveLength(5);
  });

  it("writes its reason where a reader can see it", () => {
    expect(scanTree().unread).toStrictEqual([]);
  });
});

describe("the scan", () => {
  it.each([
    {
      name: "a reason given as a type argument",
      source: `const x = new Uncounted<"operator">("operator");`,
    },
    {
      name: "a reason held in a variable",
      source: `function f(reason) { return new Uncounted(reason); }`,
    },
    {
      name: "no reason",
      source: `const x = new Uncounted();`,
    },
  ])("cannot read $name, and says so", ({ source }) => {
    expect(scan("probe.ts", source)).toStrictEqual({
      sites: [],
      unread: [expect.stringMatching(/^probe\.ts:1 new Uncounted/u)],
    });
  });

  it("refuses the class imported under another name", () => {
    const source = `import { Uncounted as Free } from "../ops/limits";`;
    expect(scan("probe.ts", source).unread).toStrictEqual([
      "probe.ts:1 imports Uncounted under another name",
    ]);
  });

  it("reads a reason across lines, in the declaration it is built in", () => {
    const source = [
      "export async function press() {",
      "  return send(",
      "    new Uncounted(",
      '      "operator",',
      "    ),",
      "  );",
      "}",
    ].join("\n");
    expect(scan("probe.ts", source)).toStrictEqual({
      sites: ["probe.ts press operator"],
      unread: [],
    });
  });

  it("counts a second build in one declaration on its own row", () => {
    const source = `const pick = () => [new Uncounted("owner only"), new Uncounted("owner only")];`;
    expect(scan("probe.ts", source).sites).toStrictEqual([
      "probe.ts pick owner only",
      "probe.ts pick owner only (2)",
    ]);
  });

  it("needs no row for another reason", () => {
    const source = `const x = new Uncounted("free");`;
    expect(scan("probe.ts", source)).toStrictEqual({ sites: [], unread: [] });
  });
});
