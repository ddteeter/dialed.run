import { describe, expect, it } from "vitest";

import { firstLoad, staticImports } from "../../scripts/bundle-closure";

describe("staticImports", () => {
  it("reads every static form a minifier writes", () => {
    const chunk = [
      'import{a as b,c}from"./client-D1uRZKZH.js";',
      'import"./preload-helper-oaWPtA9r.js";',
      'import*as z from"./zod-Ab12.js";',
      'export{x as y}from"./ui-Bl6p64Fd.js";',
      "import d from './Layout-BhQD5RVi.js';",
    ].join("");

    expect(staticImports(chunk)).toStrictEqual([
      "client-D1uRZKZH.js",
      "preload-helper-oaWPtA9r.js",
      "zod-Ab12.js",
      "ui-Bl6p64Fd.js",
      "Layout-BhQD5RVi.js",
    ]);
  });

  it("leaves out a dynamic import, which loads only when asked for", () => {
    const chunk =
      'const m=()=>import("./vision_bundle-X1.js");__vitePreload(()=>import("./photo-Y2.js"),[]);';

    expect(staticImports(chunk)).toStrictEqual([]);
  });

  it("leaves out a package specifier and a path outside the folder", () => {
    expect(
      staticImports('import"react";import"../server/x.js";import"/a.js";'),
    ).toStrictEqual([]);
  });

  it("names a chunk imported twice once", () => {
    expect(
      staticImports('import{a}from"./c.js";import{b}from"./c.js";'),
    ).toStrictEqual(["c.js"]);
  });

  it("does not read an identifier that ends in import as an import", () => {
    expect(staticImports('reimport"./c.js";')).toStrictEqual([]);
  });
});

describe("firstLoad", () => {
  it("follows static imports through other chunks, each once, entry first", () => {
    const chunks: Record<string, string> = {
      "index.js": 'import"./a.js";import"./b.js";',
      "a.js": 'import"./c.js";import"./b.js";',
      "b.js": 'import"./a.js";',
      "c.js": 'const v=()=>import("./lazy.js");',
      "lazy.js": "",
    };

    expect(firstLoad("index.js", (name) => chunks[name] ?? "")).toStrictEqual([
      "index.js",
      "a.js",
      "b.js",
      "c.js",
    ]);
  });

  it("is the entry alone when it imports nothing", () => {
    expect(firstLoad("index.js", () => "")).toStrictEqual(["index.js"]);
  });
});
