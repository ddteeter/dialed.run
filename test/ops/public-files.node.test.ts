import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * `public/` holds no document a browser would run (design 346 §Host and
 * dispatch). Workers Static Assets serves these files on every host the
 * Worker has, before the Worker runs, so on the API's host, where no
 * page's policy applies, a file here is served as the app's own origin
 * would serve it. So: no `.html`, `.htm` or `.xml`, and no `.svg` that
 * carries a script, an event handler or a `javascript:` URL.
 *
 * In the node project because it reads the folder off disk (#821).
 */
const ROOT = "public";

const files = readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name));

const DOCUMENTS = new Set([".html", ".htm", ".xhtml", ".xml"]);

const SCRIPT_IN_SVG = [/<script/iu, /\son[a-z]+\s*=/iu, /javascript:/iu];

describe("public/", () => {
  it("is read whole", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(
      files.filter((file) => path.extname(file) === ".svg").length,
    ).toBeGreaterThan(0);
  });

  it("holds no document", () => {
    expect(
      files.filter((file) => DOCUMENTS.has(path.extname(file).toLowerCase())),
    ).toStrictEqual([]);
  });

  it("holds no svg that runs anything", () => {
    const running = files
      .filter((file) => path.extname(file).toLowerCase() === ".svg")
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return SCRIPT_IN_SVG.some((pattern) => pattern.test(text));
      });
    expect(running).toStrictEqual([]);
  });

  it("would catch each kind of script in an svg", () => {
    for (const text of [
      "<svg><script>x()</script></svg>",
      '<svg><rect onload="x()"/></svg>',
      '<svg><a href="javascript:x()"/></svg>',
    ]) {
      expect(SCRIPT_IN_SVG.some((pattern) => pattern.test(text))).toBe(true);
    }
    expect(
      SCRIPT_IN_SVG.some((pattern) =>
        pattern.test('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>'),
      ),
    ).toBe(false);
  });
});
