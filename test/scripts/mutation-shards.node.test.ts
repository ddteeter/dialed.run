/**
 * Which Mutation shards a PR runs (design 259): `scripts/mutation-shards/`.
 * The decisions run on a hand-built graph and hand-built coverage, so each
 * case shows the rule it is about; the last cases cruise this repository,
 * as CI does. The `node` project: dependency-cruiser and the TypeScript
 * compiler cannot load in workerd.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { IDependency } from "dependency-cruiser";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  readCoverage,
  shardCoverage,
} from "../../scripts/mutation-shards/coverage";
import { isDocsOnly } from "../../scripts/mutation-shards/docs";
import {
  doesRunEslint,
  filesLoaded,
  hasModuleGlob,
  localImports,
  modulesLoaded,
  pathLiterals,
  readGraph,
  readPathLiterals,
} from "../../scripts/mutation-shards/graph";
import {
  filesNaming,
  type Named,
  namedPaths,
} from "../../scripts/mutation-shards/literals";
import {
  type Change,
  describeHelpers,
  type Graph,
  isInScope,
  type ShardCoverage,
  keptShards,
  parseNameStatus,
  selectShards,
  shardsOf,
} from "../../scripts/mutation-shards/select";
import strykerConfig from "../../stryker.conf.json";

import { withoutGitEnv } from "./git-env";

const SHARDS = shardsOf([
  "src/lib/a.ts,src/lib/b.ts",
  "src/modules/x/**/*.ts,!src/modules/x/functions.ts",
  "src/modules/y/**/*.ts",
  "src/ui/**/*.tsx",
]);

/**
y's service imports x's door, which reaches lib/a; x's service reads env,
which no scope holds; x's functions.ts is negated, and a route wires it.
*/
const IMPORTS: Record<string, string[]> = {
  "src/lib/a.ts": [],
  "src/lib/b.ts": [],
  "src/env/index.ts": [],
  "src/modules/x/index.ts": ["src/modules/x/service.ts"],
  "src/modules/x/service.ts": ["src/lib/a.ts", "src/env/index.ts"],
  "src/modules/x/functions.ts": ["src/modules/x/service.ts"],
  "src/modules/y/service.ts": ["src/modules/x/index.ts"],
  "src/ui/Button.tsx": [],
  "src/routes/x.tsx": ["src/modules/x/functions.ts"],
  "src/lib/words.txt": [],
  "test/x/service.test.ts": ["src/modules/x/index.ts", "test/support.ts"],
  "test/lib/a.test.ts": ["src/lib/a.ts"],
  "test/ui/button.dom.test.tsx": ["src/ui/Button.tsx"],
  "test/y/service.test.ts": ["src/modules/y/service.ts"],
  "test/x/newer.test.ts": ["src/modules/x/service.ts"],
  "test/support.ts": [],
};

/**
What main's reports say covers each shard's mutants: x's service test
covers x and, through it, lib/a; y's mutants are covered by y's own test.
*/
const COVERAGE: Record<string, string[]> = {
  "lib/a (ts)": ["test/lib/a.test.ts", "test/x/service.test.ts"],
  "modules/x (ts)": ["test/x/service.test.ts"],
  "modules/y (ts)": ["test/y/service.test.ts"],
  "ui (tsx)": ["test/ui/button.dom.test.tsx"],
};

function edgesOf(files: Record<string, string[]>): Graph["imports"] {
  return new Map(Object.entries(files));
}

function graphOf(unseen: readonly string[] = []): Graph {
  return {
    imports: edgesOf(IMPORTS),
    unseen: new Set(unseen),
    globbed: new Map(),
  };
}

/**
The test files main's reports know: every one but the newer test, which
main added after them.
*/
const KNOWN = new Set([
  "test/x/service.test.ts",
  "test/lib/a.test.ts",
  "test/ui/button.dom.test.tsx",
  "test/y/service.test.ts",
]);

function coverageOf(
  without: readonly string[] = [],
  statics: readonly string[] = [],
): Map<string, ShardCoverage> {
  return new Map(
    Object.entries(COVERAGE)
      .filter(([name]) => !without.includes(name))
      .map(([name, tests]) => [
        name,
        {
          tests: new Set(tests),
          known: KNOWN,
          hasStatic: statics.includes(name),
        },
      ]),
  );
}

const NAMED: Named = namedPaths(new Map());

function changed(...paths: string[]): Change[] {
  return paths.map((file) => ({ path: file, deleted: false }));
}

interface Inputs {
  readonly graph?: Graph;
  readonly coverage?: Map<string, ShardCoverage>;
  readonly named?: Named;
}

function keptNames(
  changes: readonly Change[],
  { graph = graphOf(), coverage = coverageOf(), named = NAMED }: Inputs = {},
): string[] {
  const selection = selectShards(SHARDS, changes, graph, coverage, named);
  return keptShards(SHARDS, selection).map((shard) => shard.name);
}

function everyShardReason(
  changes: readonly Change[],
  { graph = graphOf(), named = NAMED }: Inputs = {},
) {
  const selection = selectShards(SHARDS, changes, graph, coverageOf(), named);
  return selection.kind === "all" ? selection.reason : undefined;
}

/**
What `files` name, as `namedPaths` reads their literals.
*/
function namedBy(files: Record<string, string[]>): Named {
  return namedPaths(new Map(Object.entries(files)));
}

describe("a PR's shards", () => {
  it("keep a changed file's own shard, and not the shards that import it", () => {
    expect(keptNames(changed("src/modules/x/service.ts"))).toStrictEqual([
      "modules/x (ts)",
    ]);
    expect(keptNames(changed("src/lib/a.ts"))).toStrictEqual(["lib/a (ts)"]);
  });

  it("keep, for a changed test, the shards whose report lists it as covering a mutant", () => {
    expect(keptNames(changed("test/x/service.test.ts"))).toStrictEqual([
      "lib/a (ts)",
      "modules/x (ts)",
    ]);
    expect(keptNames(changed("test/ui/button.dom.test.tsx"))).toStrictEqual([
      "ui (tsx)",
    ]);
  });

  it("keep, for a deleted test, the shards its tests covered", () => {
    expect(
      keptNames([{ path: "test/x/service.test.ts", deleted: true }]),
    ).toStrictEqual(["lib/a (ts)", "modules/x (ts)"]);
  });

  it("keep none for a test no report lists that imports no scope file", () => {
    expect(keptNames(changed("test/x/new.test.ts"))).toStrictEqual([]);
  });

  it("keep, for a changed file outside every scope, the shards of the files that import it", () => {
    expect(keptNames(changed("src/env/index.ts"))).toStrictEqual([
      "modules/x (ts)",
      "modules/y (ts)",
    ]);
  });

  it("say why each was kept", () => {
    const selection = selectShards(
      SHARDS,
      changed("src/env/index.ts", "test/lib/a.test.ts"),
      graphOf(),
      coverageOf(),
      NAMED,
    );
    expect(selection).toStrictEqual({
      kind: "some",
      kept: new Map([
        ["modules/x (ts)", "src/modules/x/service.ts imports src/env/index.ts"],
        ["modules/y (ts)", "src/modules/y/service.ts imports src/env/index.ts"],
        ["lib/a (ts)", "test/lib/a.test.ts covers its mutants"],
      ]),
    });
  });

  it("keep a shard whose report could not be found or read", () => {
    const selection = selectShards(
      SHARDS,
      changed("docs/a.md"),
      graphOf(),
      coverageOf(["ui (tsx)"]),
      NAMED,
    );
    expect(selection).toStrictEqual({
      kind: "some",
      kept: new Map([["ui (tsx)", "no report to read"]]),
    });
  });

  it("keep none for a docs-only change, or a route nothing in a scope imports", () => {
    expect(
      keptNames(changed("docs/designs/259-x.md", "README.md", ".claude/a.md")),
    ).toStrictEqual([]);
    expect(keptNames(changed("src/routes/x.tsx"))).toStrictEqual([]);
    expect(keptNames(changed("e2e/transcripts/x.txt"))).toStrictEqual([]);
  });

  it("keep none for a workflow that runs no Stryker (design 376)", () => {
    expect(
      keptNames(
        changed(
          ".github/workflows/ci.yml",
          ".github/workflows/guardrails.yml",
          ".github/dependabot.yml",
        ),
      ),
    ).toStrictEqual([]);
  });

  it("keep none for a dependency bump the reports were measured under (design 400)", () => {
    expect(
      keptNames(changed("package.json", "package-lock.json")),
    ).toStrictEqual([]);
    expect(
      keptNames(changed("package-lock.json", "src/lib/a.ts")),
    ).toStrictEqual(["lib/a (ts)"]);
  });

  it("keep every shard for a bump that leaves no report to read", () => {
    const names = SHARDS.map((shard) => shard.name);
    const selection = selectShards(
      SHARDS,
      changed("package-lock.json"),
      graphOf(),
      coverageOf(names),
      NAMED,
    );
    expect(selection).toStrictEqual({
      kind: "some",
      kept: new Map(names.map((name) => [name, "no report to read"])),
    });
  });

  it("keep a deleted file's own shard, and only that", () => {
    expect(
      keptNames([{ path: "src/modules/x/service.ts", deleted: true }]),
    ).toStrictEqual(["modules/x (ts)"]);
    expect(
      keptNames([{ path: "src/env/gone.ts", deleted: true }]),
    ).toStrictEqual([]);
  });

  it("keep the shards of a file whose imports the graph cannot see, for a change outside every scope", () => {
    expect(
      keptNames(changed("src/routes/x.tsx"), {
        graph: graphOf(["src/lib/b.ts"]),
      }),
    ).toStrictEqual(["lib/a (ts)"]);
  });
});

describe("a shard with a static mutant (design 360)", () => {
  const STATIC = coverageOf([], ["lib/a (ts)"]);

  it("is kept for a changed test that imports one of its files, through any chain", () => {
    expect(
      keptNames(changed("test/y/service.test.ts"), { coverage: STATIC }),
    ).toStrictEqual(["lib/a (ts)", "modules/y (ts)"]);
  });

  it("is kept for a changed test that loads a file nothing can read, wherever that is in the chain", () => {
    const button = "test/ui/button.dom.test.tsx";
    const imports = {
      ...IMPORTS,
      [button]: ["src/ui/Button.tsx", "scripts/read.ts"],
      "scripts/read.ts": ["scripts/loader.ts"],
      "scripts/loader.ts": [],
    };
    const graph: Graph = {
      ...graphOf(["scripts/loader.ts"]),
      imports: edgesOf(imports),
    };
    expect(
      keptNames(changed(button), { graph, coverage: STATIC }),
    ).toStrictEqual(["lib/a (ts)", "ui (tsx)"]);
    // One whose globs say what it loads reaches those files and no others.
    const loading = (file: string): Graph => ({
      ...graph,
      globbed: new Map([["scripts/loader.ts", [file]]]),
    });
    expect(
      keptNames(changed(button), {
        graph: loading("src/ui/Button.tsx"),
        coverage: STATIC,
      }),
    ).toStrictEqual(["ui (tsx)"]);
    expect(
      keptNames(changed(button), {
        graph: loading("src/lib/a.ts"),
        coverage: STATIC,
      }),
    ).toStrictEqual(["lib/a (ts)", "ui (tsx)"]);
  });

  it("is not kept for that test when it has no static mutant", () => {
    expect(keptNames(changed("test/y/service.test.ts"))).toStrictEqual([
      "modules/y (ts)",
    ]);
  });

  it("is not kept for a test that reaches none of its files", () => {
    expect(
      keptNames(changed("test/ui/button.dom.test.tsx"), { coverage: STATIC }),
    ).toStrictEqual(["ui (tsx)"]);
  });

  it("is kept for a test whose imports the graph cannot see, or a deleted test", () => {
    const button = "test/ui/button.dom.test.tsx";
    expect(
      keptNames(changed(button), {
        graph: graphOf([button]),
        coverage: STATIC,
      }),
    ).toStrictEqual(["lib/a (ts)", "ui (tsx)"]);
    expect(
      keptNames([{ path: button, deleted: true }], { coverage: STATIC }),
    ).toStrictEqual(["lib/a (ts)", "ui (tsx)"]);
  });

  it("says why", () => {
    expect(
      selectShards(
        SHARDS,
        changed("test/y/service.test.ts"),
        graphOf(),
        STATIC,
        NAMED,
      ),
    ).toStrictEqual({
      kind: "some",
      kept: new Map([
        [
          "lib/a (ts)",
          "test/y/service.test.ts imports its files, and it has a static mutant",
        ],
        ["modules/y (ts)", "test/y/service.test.ts covers its mutants"],
      ]),
    });
  });
});

describe("a changed test main's reports do not know (design 360)", () => {
  it("keeps the shards its imports reach, and no others", () => {
    expect(keptNames(changed("test/x/newer.test.ts"))).toStrictEqual([
      "lib/a (ts)",
      "modules/x (ts)",
    ]);
  });

  it("says why", () => {
    expect(
      selectShards(
        SHARDS,
        changed("test/x/newer.test.ts"),
        graphOf(),
        coverageOf(),
        NAMED,
      ),
    ).toStrictEqual({
      kind: "some",
      kept: new Map([
        [
          "lib/a (ts)",
          "test/x/newer.test.ts imports its files, and its report does not know it",
        ],
        [
          "modules/x (ts)",
          "test/x/newer.test.ts imports its files, and its report does not know it",
        ],
      ]),
    });
  });
});

describe("a changed file a literal names (design 360)", () => {
  const named = namedPaths(
    new Map([
      ["test/y/service.test.ts", ["../../docs/y.md?raw"]],
      ["src/modules/x/service.ts", ["docs/x/"]],
      ["test/support.ts", ["fixtures/data.json"]],
      ["test/lib/a.test.ts", ["src/ui/Button.tsx"]],
    ]),
  );

  it("counts as a change to the test that names it", () => {
    expect(keptNames(changed("docs/y.md"), { named })).toStrictEqual([
      "modules/y (ts)",
    ]);
  });

  it("counts as a change to the scope file that names it", () => {
    expect(
      selectShards(
        SHARDS,
        changed("docs/x/a.md"),
        graphOf(),
        coverageOf(),
        named,
      ),
    ).toStrictEqual({
      kind: "some",
      kept: new Map([
        ["modules/x (ts)", "src/modules/x/service.ts reads docs/x/a.md"],
      ]),
    });
  });

  it("counts as a change to the test helper that names it, so to the tests that load it (design 465)", () => {
    expect(keptNames(changed("fixtures/data.json"), { named })).toStrictEqual([
      "lib/a (ts)",
      "modules/x (ts)",
    ]);
  });

  it("is not asked of code, which is read by import", () => {
    expect(keptNames(changed("src/ui/Button.tsx"), { named })).toStrictEqual([
      "ui (tsx)",
    ]);
  });
});

/**
The shards a change to one file keeps.
*/
function keptFor(file: string, inputs?: Inputs): string[] {
  return keptNames(changed(file), inputs);
}

describe("a changed test helper (design 465)", () => {
  /**
  y's service test imports a helper that imports a second one; a script in
  no scope imports that second one too.
  */
  const imports = {
    ...IMPORTS,
    "test/y/rows.ts": ["test/y/clock.ts"],
    "test/y/clock.ts": [],
    "test/y/service.test.ts": ["src/modules/y/service.ts", "test/y/rows.ts"],
    "scripts/report.ts": ["test/y/clock.ts"],
    "test/scripts/report.node.test.ts": [],
  };
  const graph: Graph = {
    ...graphOf(),
    imports: edgesOf(imports),
  };

  it("keeps the shards of the tests that import it, through any chain, and no others", () => {
    for (const helper of ["test/y/rows.ts", "test/y/clock.ts"]) {
      expect(keptFor(helper, { graph })).toStrictEqual(["modules/y (ts)"]);
    }
  });

  it("says which test, and which helper", () => {
    expect(
      selectShards(
        SHARDS,
        changed("test/support.ts"),
        graphOf(),
        coverageOf(),
        NAMED,
      ),
    ).toStrictEqual({
      kind: "some",
      kept: new Map([
        [
          "lib/a (ts)",
          "test/x/service.test.ts, which can load test/support.ts, covers its mutants",
        ],
        [
          "modules/x (ts)",
          "test/x/service.test.ts, which can load test/support.ts, covers its mutants",
        ],
      ]),
    });
  });

  it("keeps a static shard those tests reach, as a changed test does", () => {
    expect(
      keptFor("test/y/rows.ts", {
        graph,
        coverage: coverageOf([], ["lib/a (ts)", "ui (tsx)"]),
      }),
    ).toStrictEqual(["lib/a (ts)", "modules/y (ts)"]);
  });

  it("keeps none when only tests no shard runs import it", () => {
    const script = {
      ...imports,
      "test/scripts/machine.ts": [],
      "test/scripts/report.node.test.ts": ["test/scripts/machine.ts"],
    };
    expect(
      keptFor("test/scripts/machine.ts", {
        graph: { ...graph, imports: edgesOf(script) },
      }),
    ).toStrictEqual([]);
  });

  it("keeps the shard of a scope file that imports it", () => {
    const inScope = {
      ...imports,
      "src/ui/Button.tsx": ["test/scripts/machine.ts"],
      "test/scripts/machine.ts": [],
    };
    expect(
      selectShards(
        SHARDS,
        changed("test/scripts/machine.ts"),
        { ...graph, imports: edgesOf(inScope) },
        coverageOf(),
        NAMED,
      ),
    ).toStrictEqual({
      kind: "some",
      kept: new Map([
        ["ui (tsx)", "src/ui/Button.tsx can load test/scripts/machine.ts"],
      ]),
    });
  });

  it("follows a path a literal names: a test that spawns a script that imports it", () => {
    const named = namedBy({
      "test/ui/button.dom.test.tsx": ["scripts/report.ts"],
    });
    expect(keptFor("test/y/clock.ts", { graph, named })).toStrictEqual([
      "modules/y (ts)",
      "ui (tsx)",
    ]);
  });

  it("does not follow the files that name a test, as a changed test does not", () => {
    const named = namedBy({
      "test/ui/button.dom.test.tsx": ["test/y/service.test.ts"],
    });
    expect(keptFor("test/y/rows.ts", { graph, named })).toStrictEqual([
      "modules/y (ts)",
    ]);
  });

  it("follows a glob to the files it loads, and past them", () => {
    const button = "test/ui/button.dom.test.tsx";
    const loads = (files: string[]): Graph => ({
      imports: graph.imports,
      unseen: new Set([button]),
      globbed: new Map([[button, files]]),
    });
    expect(
      keptFor("test/y/clock.ts", {
        graph: loads(["scripts/report.ts"]),
      }),
    ).toStrictEqual(["modules/y (ts)", "ui (tsx)"]);
    expect(
      keptFor("test/y/clock.ts", { graph: loads(["src/lib/b.ts"]) }),
    ).toStrictEqual(["modules/y (ts)"]);
  });

  it("may be loaded by any file whose imports nothing can show, and by what loads that", () => {
    const button = "test/ui/button.dom.test.tsx";
    expect(
      keptFor("test/y/clock.ts", {
        graph: { ...graph, unseen: new Set([button]) },
      }),
    ).toStrictEqual(["modules/y (ts)", "ui (tsx)"]);
    const behind = {
      ...imports,
      "scripts/loader.ts": [],
      [button]: ["src/ui/Button.tsx", "scripts/loader.ts"],
    };
    expect(
      keptFor("test/y/clock.ts", {
        graph: {
          ...graph,
          imports: edgesOf(behind),
          unseen: new Set(["scripts/loader.ts"]),
        },
      }),
    ).toStrictEqual(["modules/y (ts)", "ui (tsx)"]);
  });
});

describe("changed code of the acceptance suite (design 465)", () => {
  const DRIVER = "acceptance/drivers/http.ts";
  const HOST = "acceptance/hosts/http/feed.host.ts";
  const imports = {
    ...IMPORTS,
    [DRIVER]: [],
    [HOST]: [DRIVER],
    "acceptance/dsl/steps.ts": [],
    "test/y/service.test.ts": ["src/modules/y/service.ts", DRIVER],
  };
  const graph: Graph = { ...graphOf(), imports: edgesOf(imports) };

  it("keeps the shards of the tests that load it, though the config names every host", () => {
    const named = namedBy({ "vitest.config.ts": ["acceptance/hosts/**/*.ts"] });
    expect(keptFor(DRIVER, { graph, named })).toStrictEqual(["modules/y (ts)"]);
  });

  it("keeps none for a host, which Stryker's run leaves out", () => {
    expect(keptFor(HOST, { graph })).toStrictEqual([]);
  });

  it("keeps every shard when it was deleted, or nothing imports it", () => {
    expect(everyShardReason([{ path: DRIVER, deleted: true }])).toBe(
      `${DRIVER} was deleted, so the graph cannot say what loaded it`,
    );
    expect(everyShardReason(changed("acceptance/drivers/new.ts"))).toBe(
      "acceptance/drivers/new.ts supports the tests, and nothing in the graph imports it",
    );
  });

  it("keeps a mutated file's own shard, and none for its docs", () => {
    const shards = shardsOf(["acceptance/dsl/steps.ts", "src/lib/a.ts"]);
    const kept = (file: string) =>
      keptShards(
        shards,
        selectShards(shards, changed(file), graph, coverageOf(), NAMED),
      ).map((shard) => shard.name);
    const unread = "acceptance/dsl/steps (ts)";
    expect(kept("acceptance/dsl/steps.ts")).toStrictEqual([unread]);
    expect(keptFor("acceptance/README.md", { graph })).toStrictEqual([]);
  });
});

describe("changed code outside src/ that no shard mutates (design 465)", () => {
  const RULE = "eslint/rule.ts";
  const imports = {
    ...IMPORTS,
    [RULE]: [],
    "scripts/unused.ts": [],
    "src/db/schema.ts": [],
    "test/y/service.test.ts": [
      "src/modules/y/service.ts",
      RULE,
      "src/db/schema.ts",
    ],
  };
  const graph: Graph = { ...graphOf(), imports: edgesOf(imports) };

  it("keeps the shards of the tests that load it", () => {
    expect(keptFor(RULE, { graph })).toStrictEqual(["modules/y (ts)"]);
  });

  it("keeps none when no test loads it", () => {
    expect(keptFor("scripts/unused.ts", { graph })).toStrictEqual([]);
  });

  it("keeps none for a file of src/, which nearly every test loads: main's run measures it", () => {
    expect(keptFor("src/db/schema.ts", { graph })).toStrictEqual([]);
  });
});

describe("the log's line for a changed helper (design 465)", () => {
  it("says how many tests can load it, for support files alone", () => {
    expect(
      describeHelpers(
        SHARDS,
        changed("test/support.ts", "src/lib/a.ts", "test/lib/a.test.ts"),
        graphOf(),
        NAMED,
      ),
    ).toStrictEqual(["test/support.ts: 1 tests can load it."]);
  });
});

describe("a docs-only PR (design 360)", () => {
  /**
  x's service reads the terms with `?raw`; a test reads the deployment
  runbook and the legal folder at runtime.
  */
  const graph: Graph = {
    imports: new Map([
      ...Object.entries(IMPORTS),
      ["src/modules/x/terms.ts", ["docs/legal/terms.md"]],
    ]),
    unseen: new Set(),
    globbed: new Map(),
  };
  const LITERALS = namedPaths(
    new Map([
      [
        "test/x/service.test.ts",
        [
          "../../docs/deployment.md?raw",
          "../../docs/legal/*.md",
          "docs/design-deltas/",
          "/docs/launch/plan/",
          "**/",
          "docs",
          "src/lib/a.ts",
        ],
      ],
    ]),
  );

  function isSkipped(...paths: string[]): boolean {
    return isDocsOnly(changed(...paths), graph, LITERALS);
  }

  it("skips a doc nothing imports or names, and a .md outside src and test", () => {
    expect(isSkipped("docs/designs/360-x.md")).toBe(true);
    expect(isSkipped("README.md", ".claude/skills/a/SKILL.md")).toBe(true);
    expect(
      isDocsOnly(
        [{ path: "docs/designs/359-x.md", deleted: true }],
        graph,
        LITERALS,
      ),
    ).toBe(true);
  });

  it("runs for a doc an import reads (?raw)", () => {
    expect(isSkipped("docs/legal/terms.md")).toBe(false);
  });

  it("runs for a doc a literal names: the path, a folder above it, a glob", () => {
    expect(isSkipped("docs/deployment.md")).toBe(false);
    expect(isSkipped("docs/design-deltas/359-x.md")).toBe(false);
    expect(isSkipped("docs/legal/privacy-policy.md")).toBe(false);
    expect(isSkipped("docs/launch/plan/x.md")).toBe(false);
  });

  it("runs for design/, which tests read, and for a .md under src or test", () => {
    expect(isSkipped("design/tokens.js")).toBe(false);
    expect(isSkipped("design/notes.md")).toBe(false);
    expect(isSkipped("src/lib/notes.md")).toBe(false);
    expect(isSkipped("test/notes.md")).toBe(false);
  });

  it("runs when a doc comes with anything else, and for an empty diff", () => {
    expect(isSkipped("docs/designs/360-x.md", "src/lib/a.ts")).toBe(false);
    expect(isSkipped("docs/designs/360-x.md", "docs/a.json")).toBe(true);
    expect(isSkipped()).toBe(false);
  });

  it("reads a file's string literals and template pieces, not its comments", () => {
    expect(
      pathLiterals(
        "a.ts",
        [
          "// docs/product.md",
          'import x from "../docs/a.md?raw";',
          "const b = `${root}/docs/b/${name}.md`;",
          "const c = `docs/c.md`;",
        ].join("\n"),
      ),
    ).toStrictEqual(["../docs/a.md?raw", "", "/docs/b/", ".md", "docs/c.md"]);
  });

  it("leaves out what a watch ignores, and nothing else named ignored (#2252)", () => {
    expect(
      pathLiterals(
        "a.ts",
        [
          'const a = { watch: { ignored: ["**/x/**"], paths: ["docs/a/"] } };',
          'const b = { ignored: ["docs/b/"] };',
          'const c = { other: { ignored: ["docs/c/"] } };',
          'const d = { watch: { ignored: "docs/d/" } };',
        ].join("\n"),
      ),
    ).toStrictEqual(["docs/a/", "docs/b/", "docs/c/", "docs/d/"]);
  });
});

describe("every shard runs", () => {
  it("when the diff changes what every shard runs on", () => {
    for (const file of [
      ".npmrc",
      "mise.toml",
      "stryker.conf.json",
      "vitest.config.ts",
      "vite.config.ts",
      "tsconfig.json",
      "wrangler.jsonc",
      "worker-configuration.d.ts",
      ".github/workflows/mutation.yml",
      ".github/actions/setup/action.yml",
      "public/mediapipe/x.wasm",
      "src/db/migrations/core/0001_x.sql",
      "scripts/mutation-shards.ts",
      "scripts/mutation-shards/select.ts",
      "scripts/main-mutation-reports.sh",
      "scripts/main-mutation-runs.sh",
    ]) {
      expect(everyShardReason(changed("docs/a.md", file))).toBe(
        `${file} is what every shard runs on`,
      );
    }
  });

  it("when a fixture changes, imported or not", () => {
    const fixture = "test/fixtures/rows.json";
    const imports = {
      ...IMPORTS,
      [fixture]: [],
      "test/lib/a.test.ts": ["src/lib/a.ts", fixture],
    };
    const graph = { ...graphOf(), imports: edgesOf(imports) };
    for (const file of [fixture, "test/fixtures/sample-photo.bin"]) {
      expect(everyShardReason(changed(file), { graph })).toBe(
        `${file} supports the tests, and is not code`,
      );
    }
  });

  it("when a test helper changes that nothing in the graph imports, or that is gone", () => {
    expect(everyShardReason(changed("test/unknown.ts"))).toBe(
      "test/unknown.ts supports the tests, and nothing in the graph imports it",
    );
    expect(everyShardReason([{ path: "test/support.ts", deleted: true }])).toBe(
      "test/support.ts was deleted, so the graph cannot say what loaded it",
    );
  });

  it("when the selector's own imports change, wherever they are", () => {
    const imports = {
      ...IMPORTS,
      "scripts/mutation-shards.ts": ["scripts/mutation-shards/graph.ts"],
      "scripts/mutation-shards/graph.ts": ["scripts/diagrams/syntax.ts"],
      "scripts/diagrams/syntax.ts": [],
      "scripts/diagrams/draw.ts": ["scripts/diagrams/syntax.ts"],
    };
    const graph = { ...graphOf(), imports: edgesOf(imports) };
    expect(
      everyShardReason(changed("scripts/diagrams/syntax.ts"), { graph }),
    ).toBe("scripts/diagrams/syntax.ts is what every shard runs on");
    expect(
      everyShardReason(changed("scripts/diagrams/draw.ts"), { graph }),
    ).toBeUndefined();
  });

  it("when a helper changes that a support file imports, and nothing imports that one", () => {
    const imports = {
      ...IMPORTS,
      // A setup file whose path a config puts together, say.
      "test/setup-two.ts": ["test/clock.ts"],
      "test/clock.ts": [],
      // A test that imports it too does not place it.
      "test/lib/a.test.ts": ["src/lib/a.ts", "test/clock.ts"],
    };
    expect(
      everyShardReason(changed("test/clock.ts"), {
        graph: { ...graphOf(), imports: edgesOf(imports) },
      }),
    ).toBe(
      "test/setup-two.ts, which loads test/clock.ts, supports the tests, and nothing in the graph imports it",
    );
  });

  it("when a setup file changes, or a helper one of them imports", () => {
    const imports = {
      ...IMPORTS,
      "vitest.config.ts": [],
      "test/dom-setup.ts": ["test/platform.ts"],
      "test/platform.ts": [],
      // A test that imports it too does not place it.
      "test/lib/a.test.ts": ["src/lib/a.ts", "test/platform.ts"],
    };
    const graph = { ...graphOf(), imports: edgesOf(imports) };
    const named = namedBy({ "vitest.config.ts": ["test/dom-setup.ts"] });
    for (const file of ["test/dom-setup.ts", "test/platform.ts"]) {
      expect(everyShardReason(changed(file), { graph, named })).toBe(
        `vitest.config.ts loads ${file}`,
      );
    }
  });

  it("when a changed file is one the graph did not find", () => {
    for (const file of [
      "src/modules/x/new.ts",
      "src/styles.css",
      "e2e/support/new.ts",
      "scripts/new.ts",
    ]) {
      expect(everyShardReason(changed(file))).toBe(
        `${file} is not in the import graph`,
      );
    }
    expect(everyShardReason(changed("src/lib/words.txt"))).toBeUndefined();
  });

  it("in the order stryker.conf.json lists them", () => {
    expect(
      keptShards(SHARDS, { kind: "all", reason: "package.json" }),
    ).toStrictEqual(SHARDS);
  });
});

describe("main's report for a shard", () => {
  const report = {
    files: {
      "src/a.ts": {
        mutants: [
          { coveredBy: ["0", "1"], killedBy: ["0"] },
          { killedBy: ["2"] },
          { coveredBy: ["9"] },
          {},
        ],
      },
    },
    testFiles: {
      "test/a.test.ts": { tests: [{ id: "0" }, { id: "1" }] },
      "test/b.test.ts": { tests: [{ id: "2" }] },
      "test/c.test.ts": { tests: [{ id: "3" }] },
    },
  };
  const known = new Set(["test/a.test.ts", "test/b.test.ts", "test/c.test.ts"]);
  const read = {
    tests: new Set(["test/a.test.ts", "test/b.test.ts"]),
    known,
    hasStatic: false,
  };

  it("names the test files any of whose tests cover or kill a mutant, and every test file it knows", () => {
    expect(shardCoverage(report)).toStrictEqual(read);
  });

  it("says whether a mutant is static, by Stryker's own flag", () => {
    const withStatic = {
      ...report,
      files: {
        "src/a.ts": { mutants: [{ static: false }, { static: true }] },
      },
    };
    expect(shardCoverage(withStatic)).toStrictEqual({
      tests: new Set(),
      known,
      hasStatic: true,
    });
    expect(
      shardCoverage({
        ...report,
        files: { "src/a.ts": { mutants: [{ static: false }] } },
      }),
    ).toStrictEqual({ tests: new Set(), known, hasStatic: false });
  });

  it("is not read when it is not a report", () => {
    expect(shardCoverage({ files: {} })).toBeUndefined();
    expect(shardCoverage("text")).toBeUndefined();
  });

  it("is read from its slug's folder; one missing or broken leaves its shard out", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "mutation-reports-"));
    try {
      const [a, x, y] = SHARDS;
      const write = (slug: string, text: string) => {
        mkdirSync(path.join(directory, slug));
        writeFileSync(
          path.join(directory, slug, "stryker-incremental.json"),
          text,
        );
      };
      write(a?.slug ?? "", JSON.stringify(report));
      write(x?.slug ?? "", "{ not json");
      write(y?.slug ?? "", JSON.stringify({ files: [] }));
      expect(readCoverage(directory, SHARDS)).toStrictEqual(
        new Map([["lib/a (ts)", read]]),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("a shard's scope", () => {
  it("is its positive paths, less its negations", () => {
    const [, x] = SHARDS;
    expect(x && isInScope(x, "src/modules/x/deep/file.ts")).toBe(true);
    expect(x && isInScope(x, "src/modules/x/functions.ts")).toBe(false);
    expect(x && isInScope(x, "src/modules/x/a.tsx")).toBe(false);
  });
});

describe("the shards' names and slugs", () => {
  it("are the job and artifact names Mutation has always used", () => {
    const shards = shardsOf(strykerConfig.mutate);
    expect(shards.map((shard) => shard.mutate)).toStrictEqual(
      strykerConfig.mutate,
    );
    const names = shards.map(({ name, slug }) => `${name} | ${slug}`);
    expect(names).toEqual(
      expect.arrayContaining([
        "lib/contracts/garments (ts) | lib-contracts-garments-ts",
        "lib/sql (ts) | lib-sql-ts",
        "ui (tsx) | ui-tsx",
        "modules/safety (tsx) | modules-safety-tsx",
        "modules/closet/tap-list-data (ts) | modules-closet-tap-list-data-ts",
        "e2e/audit/shot-plan (ts) | e2e-audit-shot-plan-ts",
      ]),
    );
  });
});

describe("git's name-status records", () => {
  it("read as NUL-separated status and path pairs, a D as deleted", () => {
    expect(
      parseNameStatus(
        'M\0src/a.ts\0D\0test/b.test.ts\0A\0docs/c.md\0T\0src/café "x".ts\0',
      ),
    ).toStrictEqual([
      { path: "src/a.ts", deleted: false },
      { path: "test/b.test.ts", deleted: true },
      { path: "docs/c.md", deleted: false },
      { path: 'src/café "x".ts', deleted: false },
    ]);
    expect(parseNameStatus("")).toStrictEqual([]);
  });

  it("are refused when they are not -z output", () => {
    expect(() => parseNameStatus("M\tsrc/a.ts\n")).toThrow(
      "git diff -z output does not end in NUL",
    );
    expect(() => parseNameStatus("M\tsrc/a.ts\0")).toThrow(
      'git diff -z status "M\tsrc/a.ts" is not one git prints',
    );
    expect(() => parseNameStatus("R100\0src/a.ts\0src/b.ts\0")).toThrow(
      'git diff -z status "R100" is not one git prints',
    );
    expect(() => parseNameStatus("M\0src/a.ts\0D\0")).toThrow(
      'git diff -z record "D" has no path',
    );
  });
});

describe("a path git would print quoted", () => {
  it("keeps every shard when it reaches the selector still quoted", () => {
    expect(everyShardReason(changed('"src/modules/x/caf\\303\\251.ts"'))).toBe(
      '"src/modules/x/caf\\303\\251.ts" is a path git quoted',
    );
  });

  it("keeps its own shard when it reaches the selector raw", () => {
    const file = "src/modules/x/café.ts";
    const graph: Graph = {
      imports: new Map([...Object.entries(IMPORTS), [file, []]]),
      unseen: new Set(),
      globbed: new Map(),
    };
    expect(keptNames(changed(file), { graph })).toStrictEqual([
      "modules/x (ts)",
    ]);
  });
});

describe("an import.meta.glob", () => {
  it("hides imports when it loads modules, not when it reads text", () => {
    expect(
      hasModuleGlob("a.ts", 'const m = import.meta.glob("../src/**/*.ts");'),
    ).toBe(true);
    expect(
      hasModuleGlob(
        "a.ts",
        'const m = import.meta.glob("../src/**/*.ts", { query: "?raw", eager: true });',
      ),
    ).toBe(false);
    expect(hasModuleGlob("a.ts", 'import x from "./x";')).toBe(false);
  });

  it("hides none when every pattern matches only data files (design 360)", () => {
    expect(
      hasModuleGlob("a.ts", 'const m = import.meta.glob("../e2e/**/*.txt");'),
    ).toBe(false);
    expect(
      hasModuleGlob(
        "a.ts",
        'const m = import.meta.glob(["../a/*.json", "!../a/x.json"]);',
      ),
    ).toBe(false);
  });

  it("hides imports when any pattern can match code, or cannot be read", () => {
    for (const call of [
      'import.meta.glob(["../a/*.txt", "../b/*.ts"])',
      'import.meta.glob("../a/*.{ts,tsx}")',
      'import.meta.glob("../a/**")',
      "import.meta.glob(patterns)",
      'import.meta.glob(["../a/*.txt", pattern])',
      "import.meta.glob()",
    ]) {
      expect(hasModuleGlob("a.ts", `const m = ${call};`)).toBe(true);
    }
  });
});

const CRUISE_MS = 120_000;
/**
The CLI reads the whole repository's graph: about a minute on a busy
machine. A test's own limit is longer, so a stuck child is what ends it.
*/
const CLI_MS = 240_000;

describe("the modules a file loads by glob (design 465)", () => {
  const FILE = "test/architecture/x.test.ts";

  it("are its patterns, from the repository's root", () => {
    expect(
      modulesLoaded(
        FILE,
        'import.meta.glob("../../acceptance/specs/**/*.accept.ts"); import.meta.glob(["/src/**/*.ts", "!/src/x/**"]);',
      ),
    ).toStrictEqual(["acceptance/specs/**/*.accept.ts", "src/**/*.ts"]);
    expect(
      modulesLoaded(
        FILE,
        'import.meta.glob(["/src//modules/**/*.ts", "../../src/ui/*.tsx"]);',
      ),
    ).toStrictEqual(["src/modules/**/*.ts", "src/ui/*.tsx"]);
  });

  it("are none for a file that hides nothing", () => {
    expect(
      modulesLoaded(
        FILE,
        'await import("./a"); import.meta.glob("../../src/*.ts", { query: "?raw" });',
      ),
    ).toStrictEqual([]);
  });

  it("are every file a computed path's written end can name", () => {
    const globs =
      modulesLoaded(FILE, "await import(`${at}/design/tokens.js`);") ?? [];
    expect(globs).toStrictEqual(["**/design/tokens.{js,ts,tsx}"]);
    // Nothing says which folder the path opens with, so two files with the
    // same end both count, and one whose name only ends the same does not.
    // A `.js` can be the TypeScript file of that name.
    const same = [
      "design/tokens.js",
      "test/copy/design/tokens.js",
      "scripts/design/tokens.ts",
    ];
    const others = ["test/redesign/tokens.js", "design/old-tokens.js"];
    expect(filesLoaded(globs, [...same, ...others])).toStrictEqual(same);
    // An end no file here has names one the graph does not hold.
    expect(filesLoaded(globs, others)).toBeUndefined();
    expect(filesLoaded(["src/none/*.ts"], others)).toStrictEqual([]);
    expect(
      modulesLoaded(FILE, "import(`${at}/a.mjs`); import(`${at}/b.ts`);"),
    ).toStrictEqual(["**/a.{mjs,mts}", "**/b.ts"]);
    expect(
      modulesLoaded(FILE, "import(`${at}/a.jsx`); import(`${at}/b.cjs`);"),
    ).toStrictEqual(["**/a.{jsx,tsx}", "**/b.{cjs,cts}"]);
  });

  it("cannot be read from a path whose end is not a whole file name written out", () => {
    for (const target of [
      "`${at}/${name}`",
      "`${at}/design/${name}.js`",
      "`${at}.js`",
      "`${at}/.js`",
      "`${at}/design/`",
      "`${at}/design`",
      "`${at}tokens.js`",
      "`${at}/../design/tokens.js`",
      "`${at}/design/tokens.js?v=${version}`",
      "`${at}/design/*.js`",
      "`${at}/design/tokens.json`",
      "`${at}/feed.server`",
      '`${at}` + "/design/tokens.js"',
    ]) {
      expect(modulesLoaded(FILE, `await import(${target});`)).toBeUndefined();
    }
    expect(
      modulesLoaded(FILE, "import(`${at}/design/tokens.js`); import(url);"),
    ).toBeUndefined();
  });

  it("cannot be read from a computed path, an alias, or a glob outside the graph's folders", () => {
    for (const text of [
      "await import(url);",
      "import.meta.glob(PATTERN);",
      'import.meta.glob(["../../src/*.ts", PATTERN]);',
      'import.meta.glob("#/lib/*.ts");',
      'import.meta.glob("../../design/*.js");',
      'import.meta.glob("../../*/x.ts");',
      'import.meta.glob("../../src/*.ts"); await import(url);',
      'import.meta.glob("./*.ts", { base: "../../src" });',
      'await vi.importActual("./a");',
      'vi.mock(import("./a"), async (importOriginal) => importOriginal());',
      "require(name);",
      "createRequire(import.meta.url)(name);",
      'import.meta.glob("/scripts/../../x/*.ts");',
      'import.meta.glob("/test/../src/ui/*.tsx");',
      'import.meta.glob("./{..,x}/*.test.ts");',
      'import.meta.glob("./x/**/../*.test.ts");',
      'import.meta.glob("./{../../src/modules,x}/**/*.ts");',
    ]) {
      expect(modulesLoaded(FILE, text)).toBeUndefined();
    }
  });
});

/**
A dependency as dependency-cruiser reports one, with every field it types.
Only the module, what it resolved to and whether it did vary here; the rest
are the values of a plain import.
*/
function dependencyOf(
  module: string,
  resolved: string,
  isResolved: boolean,
): IDependency {
  return {
    circular: false,
    coreModule: false,
    couldNotResolve: !isResolved,
    dependencyTypes: [],
    dynamic: false,
    exoticallyRequired: false,
    followable: isResolved,
    instability: 0,
    module,
    moduleSystem: "es6",
    mimeType: "",
    protocol: "file:",
    resolved,
    valid: true,
  };
}

describe("a file that runs ESLint (design 465)", () => {
  it("makes one, and is not one that only names it", () => {
    const FILE = "test/x.node.test.ts";
    for (const text of [
      "const eslint = new ESLint({ cwd });",
      "it('x', () => { lint(new ESLint()); });",
    ]) {
      expect(doesRunEslint(FILE, text)).toBe(true);
    }
    for (const text of [
      'import { ESLint } from "eslint"; // new ESLint()',
      "new Linter();",
    ]) {
      expect(doesRunEslint(FILE, text)).toBe(false);
    }
  });
});

describe("a file's imports as the resolver gives them", () => {
  it("are its local files, without the packages", () => {
    expect(
      localImports({
        dependencies: [
          dependencyOf("./a", "src/a.ts", true),
          dependencyOf("zod", "node_modules/zod/index.js", true),
        ],
      }),
    ).toStrictEqual({ imports: ["src/a.ts"], isResolved: true });
  });

  it("are not all there when one of ours did not resolve, and are when a package did not", () => {
    for (const module of ["./gone", "../gone", "#/gone", "@/gone"]) {
      expect(
        localImports({
          dependencies: [dependencyOf(module, module, false)],
        }),
      ).toStrictEqual({ imports: [], isResolved: false });
    }
    expect(
      localImports({
        dependencies: [
          dependencyOf("cloudflare:workers", "cloudflare:workers", false),
        ],
      }),
    ).toStrictEqual({ imports: [], isResolved: true });
  });
});

describe("a relative path in a literal (design 465)", () => {
  it("names the file from the folder it is written in, and from the root", () => {
    const named = namedBy({
      "test/y/service.test.ts": ["./rows.ts", "../x.ts?raw", "./cases/"],
    });
    for (const file of [
      "test/y/rows.ts",
      "rows.ts",
      "test/x.ts",
      "test/y/cases/a.json",
    ]) {
      expect(filesNaming(file, named)).toStrictEqual([
        "test/y/service.test.ts",
      ]);
    }
    expect(filesNaming("test/z/rows.ts", named)).toStrictEqual([]);
  });
});

describe("this repository's graph", () => {
  it(
    "resolves aliases, leaves packages out, and marks what it cannot see",
    async () => {
      const graph = await readGraph();
      expect(graph.imports.get("src/lib/contracts.ts")).toEqual(
        expect.arrayContaining(["src/lib/contracts/garments.ts"]),
      );
      const everyImport = [...graph.imports].flatMap(([, files]) => files);
      expect(
        everyImport.filter((file) => file.startsWith("node_modules/")),
      ).toStrictEqual([]);
      expect(
        graph.unseen.has("test/architecture/server-functions-are-glue.test.ts"),
      ).toBe(true);
      expect(graph.unseen.has("test/architecture/audience-only.test.ts")).toBe(
        false,
      );
      // It loads the acceptance specs by glob, and the graph holds them.
      const specs = graph.globbed.get(
        "test/architecture/acceptance-sabotage.test.ts",
      );
      expect(specs?.length).toBeGreaterThan(0);
      expect(
        specs?.filter((file) => !file.startsWith("acceptance/specs/")),
      ).toStrictEqual([]);
      // Assembled, so this file's own literals do not name it.
      const swift = ["ios", "Packages", "Dependencies", "Package.swift"];
      const named = namedPaths(readPathLiterals(graph));
      expect(filesNaming(swift.join("/"), named)).not.toContain(
        "vite.config.ts",
      );
      // The real config names the setup files, and one imports the other two.
      const reasonFor = (file: string) =>
        everyShardReason(changed(file), { graph, named });
      for (const file of [
        "test/apply-migrations.ts",
        "test/dom-setup.ts",
        "test/platform/strict-r2.ts",
        "test/platform/refuse-network.ts",
      ]) {
        expect(reasonFor(file)).toBe(`vitest.config.ts loads ${file}`);
      }
      for (const file of [
        "scripts/diagrams/syntax.ts",
        "scripts/lib/reach.ts",
      ]) {
        expect(reasonFor(file)).toBe(`${file} is what every shard runs on`);
      }
      expect(reasonFor("test/scripts/git-env.ts")).toBeUndefined();
      // ESLint loads its config by itself, and that imports our rules. The
      // config's own patterns name no file.
      expect(
        graph.imports.get("test/eslint/measures-door.node.test.ts"),
      ).toContain("eslint.config.js");
      expect(graph.imports.get("eslint.config.js")).toContain(
        "eslint/measures-door.ts",
      );
      expect(filesNaming("test/scripts/git-env.ts", named)).not.toContain(
        "eslint.config.js",
      );
      // Every file says what it loads. One that does not is counted as
      // loading every helper, and keeps shards for each (#2315).
      expect(
        [...graph.unseen].filter((file) => !graph.globbed.has(file)),
      ).toStrictEqual([]);
    },
    CRUISE_MS,
  );

  it(
    "keeps, through the CLI, a changed file's shard when every other report lists nothing",
    () => {
      const directory = mkdtempSync(path.join(tmpdir(), "mutation-shards-"));
      try {
        const changes = path.join(directory, "changes.txt");
        writeFileSync(changes, "M\0src/modules/weather/index.ts\0");
        const reports = path.join(directory, "reports");
        for (const { slug } of shardsOf(strykerConfig.mutate)) {
          mkdirSync(path.join(reports, slug), { recursive: true });
          writeFileSync(
            path.join(reports, slug, "stryker-incremental.json"),
            JSON.stringify({ files: {}, testFiles: {} }),
          );
        }
        const run = spawnSync(
          path.resolve("node_modules/.bin/tsx"),
          ["scripts/mutation-shards.ts", changes, reports],
          {
            encoding: "utf8",
            env: withoutGitEnv(process.env),
            timeout: CLI_MS,
            killSignal: "SIGKILL",
          },
        );
        expect(run.status).toBe(0);
        const names = z
          .array(z.object({ name: z.string() }))
          .parse(JSON.parse(run.stdout))
          .map((shard) => shard.name);
        expect(names).toStrictEqual(["modules/weather (ts)"]);
        expect(run.stderr).toContain(
          "modules/weather (ts): src/modules/weather/index.ts changed",
        );
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    CLI_MS + CRUISE_MS,
  );

  it(
    "answers --docs-only for this repository: a design doc skips, the terms do not",
    () => {
      const directory = mkdtempSync(path.join(tmpdir(), "mutation-shards-"));
      // Assembled, so this file's own literals name neither path.
      const designDoc = ["docs", "designs", "360-mutation-shard-skip.md"];
      const terms = ["docs", "legal", "terms.md"];
      try {
        const answers = [designDoc, terms].map((parts) => {
          const changes = path.join(directory, "changes.txt");
          writeFileSync(changes, `M\0${parts.join("/")}\0`);
          const run = spawnSync(
            path.resolve("node_modules/.bin/tsx"),
            ["scripts/mutation-shards.ts", "--docs-only", changes],
            {
              encoding: "utf8",
              env: withoutGitEnv(process.env),
              timeout: CLI_MS,
              killSignal: "SIGKILL",
            },
          );
          expect(run.status).toBe(0);
          return run.stdout.trim();
        });
        expect(answers).toStrictEqual(["true", "false"]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    2 * CLI_MS + CRUISE_MS,
  );

  it("prints every shard when given no changes, as a push to main is", () => {
    const run = spawnSync(
      path.resolve("node_modules/.bin/tsx"),
      ["scripts/mutation-shards.ts"],
      { encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL" },
    );
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toStrictEqual(
      shardsOf(strykerConfig.mutate),
    );
  });
});
