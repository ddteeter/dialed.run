/**
 * Every step of every story names where it was read, and the name still
 * resolves (design 229, step 3): the path is a file, and the file holds
 * each name. A move or a rename that leaves a story behind fails here.
 * The comment's form is in `scripts/diagrams/anchors.ts`.
 *
 * In the `node` project because the steps come from LikeC4's parse tree,
 * which the workers pool cannot load.
 */
import { existsSync, readFileSync, statSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { anchorProblems, storyOf } from "../../scripts/diagrams/anchors";
import { readModelStories } from "../../scripts/diagrams/model";

const stories = await readModelStories();

const cited = new Set(
  stories.flatMap((story) =>
    story.steps.flatMap((step) => (step.cites ?? []).map((cite) => cite.path)),
  ),
);

const files = new Map(
  [...cited]
    .filter((path) => existsSync(path) && statSync(path).isFile())
    .map((path) => [path, readFileSync(path, "utf8")]),
);

describe("the stories' source comments", () => {
  it("reads the flows", () => {
    expect(stories.map((story) => story.view)).toContain("importStory");
  });

  it("anchor every step to a file and names that exist", () => {
    expect(anchorProblems(stories, files)).toStrictEqual([]);
  });
});

/**
One story whose one step, on line 2, has `source` above it.
*/
function oneStep(source: string) {
  return storyOf("s", "a.c4", `// source: ${source}\n  a -> b`, [2]);
}

function namesIn(source: string) {
  return oneStep(source).steps[0]?.cites?.map((cite) => cite.names);
}

describe("a note in a source comment", () => {
  it("belongs to the name before it, mid-list as at the end", () => {
    expect(namesIn("src/a.ts f, g (a note), h")).toStrictEqual([
      [{ symbol: "f" }, { symbol: "g", note: "a note" }, { symbol: "h" }],
    ]);
    expect(namesIn("src/a.ts f, g (a note)")).toStrictEqual([
      [{ symbol: "f" }, { symbol: "g", note: "a note" }],
    ]);
  });

  it("may follow each of several names", () => {
    expect(
      namesIn("src/a.ts f (one), g, h (two); src/b.ts i (three), j"),
    ).toStrictEqual([
      [
        { symbol: "f", note: "one" },
        { symbol: "g" },
        { symbol: "h", note: "two" },
      ],
      [{ symbol: "i", note: "three" }, { symbol: "j" }],
    ]);
  });

  it("keeps its own commas, semicolons and parentheses", () => {
    expect(namesIn("src/a.ts f (one, two; three (four)), g")).toStrictEqual([
      [{ symbol: "f", note: "one, two; three (four)" }, { symbol: "g" }],
    ]);
  });

  it("is not needed", () => {
    expect(namesIn("src/a.ts f, g.h")).toStrictEqual([
      [{ symbol: "f" }, { symbol: "g.h" }],
    ]);
  });
});

describe("a name beside a note", () => {
  const held = new Map([["src/a.ts", "function f() {}\nfunction g() {}"]]);

  function problemsIn(source: string) {
    return anchorProblems([oneStep(source)], held);
  }

  it("is caught when it is stale, after a mid-list note or two", () => {
    expect(problemsIn("src/a.ts f (a note), gone, g")).toStrictEqual([
      "a.c4:2 (s): src/a.ts has no gone",
    ]);
    expect(problemsIn("src/a.ts f (one), g (two, three), gone")).toStrictEqual([
      "a.c4:2 (s): src/a.ts has no gone",
    ]);
  });

  it("is refused when no comma parts it from the note before it", () => {
    expect(problemsIn("src/a.ts f (a note) gone")).toStrictEqual([
      'a.c4:2 (s): "f gone" is not a symbol',
    ]);
  });

  it("is not hidden by a parenthesis left open", () => {
    expect(problemsIn("src/a.ts f (a note, gone, g (two)")).toStrictEqual([
      'a.c4:2 (s): "f (a note, gone, g (two)" is not a symbol',
    ]);
  });
});
