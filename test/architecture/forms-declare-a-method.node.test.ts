/**
 * **Every `<form>` says how it submits.**
 *
 * Each form submits through an `onSubmit` that calls `preventDefault`, so
 * once the page has hydrated its `method` changes nothing. Before that, a
 * press is the browser's own submit, and a form with no `method` is a GET:
 * every named field goes into the URL, and so into the history and the
 * logs. A save says `method="post"`; a search that is navigation says
 * `method="get"` on purpose.
 *
 * Read with the TypeScript parser rather than a regex: an opening tag
 * holds `onSubmit={(event) => …}`, so "up to the next `>`" is not the end
 * of the tag.
 *
 * In the `node` project because it reads the source tree from disk.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const METHODS = new Set(["post", "get"]);

/**
 * The `method` a JSX `<form>` opening states, if it states one as a plain
 * string; `undefined` for none, or for one computed at runtime.
 */
function statedMethod(
  attributes: ts.JsxAttributes,
  source: ts.SourceFile,
): string | undefined {
  for (const attribute of attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || (attribute.name.getText(source) !== "method")) continue;
    const value = attribute.initializer;
    return value !== undefined && ts.isStringLiteral(value)
      ? value.text
      : undefined;
  }
  return undefined;
}

/**
 * The 1-based lines of each `<form>` in `code` that states no method, or
 * one that is neither `post` nor `get`.
 */
function formsWithoutAMethod(code: string): number[] {
  const source = ts.createSourceFile(
    "probe.tsx",
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(source) === "form" &&
      !METHODS.has(statedMethod(node.attributes, source) ?? "")
    ) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

const COMPONENTS = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
  .map((file) => path.join("src", file));

function formCount(code: string): number {
  return code.match(/<form[\s>]/gu)?.length ?? 0;
}

describe("forms declare a method", () => {
  it("found forms to check, so nothing below is vacuous", () => {
    expect(
      COMPONENTS.filter((file) => formCount(readFileSync(file, "utf8")) > 0)
        .length,
    ).toBeGreaterThan(15);
  });

  it('every <form> in src says method="post" or method="get"', () => {
    expect(
      COMPONENTS.flatMap((file) =>
        formsWithoutAMethod(readFileSync(file, "utf8")).map(
          (line) => `${file}:${String(line)}`,
        ),
      ),
      'a form with no method submits by GET before hydration: say method="post" (a save) or method="get" (a search)',
    ).toEqual([]);
  });

  it("would catch a form with no method, or a computed one, wherever its tag ends", () => {
    expect(
      formsWithoutAMethod(
        "const a = <form onSubmit={(e) => { e.preventDefault(); }}>x</form>;",
      ),
    ).toEqual([1]);
    expect(formsWithoutAMethod("const a = <form />;")).toEqual([1]);
    expect(
      formsWithoutAMethod("const a = <form method={kind}>x</form>;"),
    ).toEqual([1]);
    expect(
      formsWithoutAMethod('const a = <form method="dialog">x</form>;'),
    ).toEqual([1]);
    expect(
      formsWithoutAMethod('const a = (\n  <form\n    data-x="1"\n  >\n  </form>\n);'),
    ).toEqual([2]);
  });

  it("passes a form that states post or get, and ignores other tags and comments", () => {
    expect(
      formsWithoutAMethod(
        'const a = <form onSubmit={(e) => go(e)} method="post">x</form>;',
      ),
    ).toEqual([]);
    expect(
      formsWithoutAMethod('const a = <form method="get" role="search" />;'),
    ).toEqual([]);
    expect(
      formsWithoutAMethod(
        "// a <form> with no method\nconst a = <formish />; const b = <Form />;",
      ),
    ).toEqual([]);
  });
});
