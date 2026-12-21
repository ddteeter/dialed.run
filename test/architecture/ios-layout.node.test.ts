/**
 * **The iOS app's layout keeps the two stacks apart** (design 375, REPO-03;
 * `docs/ios/workplan/06-repo.md`, "Layout" and "Toolchain").
 *
 * - Every script in `ios/scripts/` sources `lib/toolchain.sh` first, so it
 *   gets Xcode and the tools from the pins in `ios/toolchain.env`.
 * - No script changes the machine's selected Xcode. Reading it
 *   (`-p`, `--print-path`) is allowed: preflight warns from it.
 * - No directory under `ios/` is named `e2e`, `src`, `test` or `tests`, so a
 *   web rule's `paths:` glob never matches Swift work.
 * - No `package.json` and no JavaScript or TypeScript under `ios/`: scripts
 *   are `sh` or Swift, and web-side code `ios/` needs lives in the web tree.
 *
 * - The pins agree (REPO-08, GR-13): every `DEVELOPER_DIR` in
 *   `.github/workflows/ios.yml` is the Xcode `toolchain.env` pins; the CI
 *   setup script `guardrails init` seeded
 *   (`.github/guardrails/swift-ci-setup.sh`) installs that Xcode and each
 *   tool at its `toolchain.env` version; and the Swift stack's `tools` in
 *   `guardrails.config.json`, which the gate holds the machine to, pin the
 *   same versions. The script holds the checksums.
 *
 * Build output (`.build/`, `.derived/`, DerivedData, `.swiftpm/`, the
 * generated `.xcodeproj`) is gitignored and not walked. REPO-04 adds its
 * assertions here.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

const IOS = "ios";
const SCRIPTS = "ios/scripts";
const TOOLCHAIN = "ios/toolchain.env";
const WORKFLOW = ".github/workflows/ios.yml";
const SETUP = ".github/guardrails/swift-ci-setup.sh";
const CONFIG = "guardrails.config.json";
const SOURCE_LINE = '. "$(dirname -- "$0")/lib/toolchain.sh"';

const BUILD_OUTPUT = new Set([
  ".build",
  ".derived",
  ".swiftpm",
  "DerivedData",
  "xcuserdata",
]);
const WEB_NAMES = new Set(["e2e", "src", "test", "tests"]);
const WEB_EXTENSIONS = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);

interface Entry {
  readonly path: string;
  readonly directory: boolean;
}

function isBuildOutput(name: string): boolean {
  return BUILD_OUTPUT.has(name) || name.endsWith(".xcodeproj");
}

function walk(directory: string): readonly Entry[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((dirent) => !isBuildOutput(dirent.name))
    .flatMap((dirent) => {
      const entry = {
        path: path.join(directory, dirent.name),
        directory: dirent.isDirectory(),
      };
      return entry.directory ? [entry, ...walk(entry.path)] : entry;
    });
}

function webDirectories(entries: readonly Entry[]): readonly string[] {
  return entries
    .filter(
      (entry) => entry.directory && WEB_NAMES.has(path.basename(entry.path)),
    )
    .map((entry) => entry.path);
}

function webFiles(entries: readonly Entry[]): readonly string[] {
  return entries
    .filter(
      (entry) =>
        !entry.directory &&
        (path.basename(entry.path) === "package.json" ||
          WEB_EXTENSIONS.has(path.extname(entry.path))),
    )
    .map((entry) => entry.path);
}

/**
A line that runs `xcode-select` with anything but a read of its path.
*/
function doesChangeXcode(text: string): boolean {
  return text
    .split("\n")
    .some(
      (line) =>
        line.includes("xcode-select") &&
        !/xcode-select (?:-p|--print-path)\b/u.test(line),
    );
}

/**
Each problem with one script, by its path under `ios/scripts/`.
*/
function scriptProblems(path: string, text: string): readonly string[] {
  const isInLibrary = path.startsWith(`${SCRIPTS}/lib/`);
  return [
    ...(isInLibrary || text.split("\n").includes(SOURCE_LINE)
      ? []
      : [`${path} does not source lib/toolchain.sh`]),
    ...(doesChangeXcode(text) ? [`${path} runs xcode-select`] : []),
  ];
}

/**
 * `KEY=value` lines of an env file, comments and blanks skipped.
 */
function pinsOf(text: string): readonly (readonly [string, string])[] {
  return text
    .split("\n")
    .filter((line) => /^[A-Z][\dA-Z_]*=/u.test(line))
    .map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1)] as const;
    });
}

/**
 * The four places a pin is written.
 */
interface PinSources {
  /**
   * `ios/toolchain.env`.
   */
  readonly env: string;
  /**
   * `.github/workflows/ios.yml`.
   */
  readonly workflow: string;
  /**
   * `.github/guardrails/swift-ci-setup.sh`.
   */
  readonly setup: string;
  /**
   * The Swift stack's `tools` in `guardrails.config.json`.
   */
  readonly stackTools: Readonly<Record<string, string>>;
}

type Pins = readonly (readonly [string, string])[];

/**
 * The version `pins` gives `name`, if any.
 */
function pinOf(pins: Pins, name: string): string | undefined {
  return pins.find(([tool]) => tool === name)?.[1];
}

/**
 * Each tool `toolchain.env` pins, named as the setup script and the stack
 * name it (`AST_GREP_VERSION` is `ast-grep`), with its version.
 */
function toolPins(env: string): Pins {
  return pinsOf(env)
    .filter(([key]) => key.endsWith("_VERSION") && !key.startsWith("XCODE_"))
    .map(([key, value]) => {
      const prefix = key.slice(0, -"_VERSION".length);
      return [prefix.toLowerCase().replaceAll("_", "-"), value] as const;
    });
}

/**
 * The setup script's table rows, `name|pin|…`, as name and pin.
 */
function setupToolPins(setup: string): Pins {
  return setup
    .split("\n")
    .map((line) => /^([a-z][a-z-]*)\|([^|]*)\|/u.exec(line))
    .filter((match) => match !== null)
    .map((match) => [match[1] ?? "", match[2] ?? ""] as const);
}

/**
 * Each Xcode that is not the one `toolchain.env` pins: in the workflow's
 * `DEVELOPER_DIR`s, and in the setup script's `XCODE_VERSION`.
 */
function xcodeProblems(sources: PinSources): readonly string[] {
  const version = new Map(pinsOf(sources.env)).get("XCODE_VERSION") ?? "";
  const xcode = `/Applications/Xcode_${version}.app/Contents/Developer`;
  const developerDirs = sources.workflow
    .split("\n")
    .map((line) => /^\s*DEVELOPER_DIR:\s*(\S+)\s*$/u.exec(line)?.[1])
    .filter((value) => value !== undefined);
  const installed = sources.setup
    .split("\n")
    .map((line) => /^XCODE_VERSION='([^']*)'$/u.exec(line)?.[1])
    .find((value) => value !== undefined);
  return [
    ...(developerDirs.length === 0
      ? ["the workflow sets no DEVELOPER_DIR"]
      : []),
    ...developerDirs
      .filter((value) => value !== xcode)
      .map((value) => `DEVELOPER_DIR ${value} is not ${xcode}`),
    ...(installed === version
      ? []
      : [
          `the setup script installs Xcode ${String(installed)}, not ${version}`,
        ]),
  ];
}

/**
 * Each way the workflow and the pins disagree.
 */
function pinProblems(sources: PinSources): readonly string[] {
  const tools = toolPins(sources.env);
  const setup = setupToolPins(sources.setup);
  return [
    ...xcodeProblems(sources),
    ...tools
      .filter(([tool, pin]) => pinOf(setup, tool) !== pin)
      .map(
        ([tool, pin]) =>
          `the setup script installs ${tool} ${String(pinOf(setup, tool))}, not ${pin}`,
      ),
    ...setup
      .filter(([tool]) => pinOf(tools, tool) === undefined)
      .map(
        ([tool]) =>
          `the setup script installs ${tool}, which toolchain.env does not pin`,
      ),
    ...Object.entries(sources.stackTools)
      .filter(([tool, pin]) => pinOf(tools, tool) !== pin)
      .map(
        ([tool, pin]) =>
          `the Swift stack pins ${tool} ${pin}, not ${String(pinOf(tools, tool))}`,
      ),
  ];
}

const stackSchema = z.object({
  pack: z.string(),
  tools: z.record(z.string(), z.string()).optional(),
});
const configSchema = z.object({ stacks: z.array(stackSchema) });

/**
 * The Swift stack's `tools`, read from `guardrails.config.json`.
 */
function swiftStackTools(config: string): Readonly<Record<string, string>> {
  const { stacks } = configSchema.parse(JSON.parse(config));
  return stacks.find((stack) => stack.pack === "swift")?.tools ?? {};
}

describe("the rules themselves", () => {
  const env = [
    "# a comment",
    "XCODE_VERSION=26.6",
    "SWIFTLINT_VERSION=0.65.1",
    "AST_GREP_VERSION=0.51.3",
  ].join("\n");
  const workflow =
    "    env:\n      DEVELOPER_DIR: /Applications/Xcode_26.6.app/Contents/Developer\n";
  const setup = [
    "XCODE_VERSION='26.6'",
    "tools='",
    "swiftlint|0.65.1|version|https://example.invalid/s.zip|abc|.",
    "ast-grep|0.51.3|--version|https://example.invalid/a.zip|abc|.",
    "'",
  ].join("\n");
  const sources = {
    env,
    workflow,
    setup,
    stackTools: { swiftlint: "0.65.1", "ast-grep": "0.51.3" },
  };

  it("accepts four copies that agree", () => {
    expect(pinProblems(sources)).toStrictEqual([]);
  });

  it("names a DEVELOPER_DIR on another Xcode", () => {
    expect(
      pinProblems({ ...sources, workflow: workflow.replace("26.6", "26.5") }),
    ).toStrictEqual([
      "DEVELOPER_DIR /Applications/Xcode_26.5.app/Contents/Developer is not /Applications/Xcode_26.6.app/Contents/Developer",
    ]);
  });

  it("names a workflow with no DEVELOPER_DIR", () => {
    expect(pinProblems({ ...sources, workflow: "jobs:\n" })).toStrictEqual([
      "the workflow sets no DEVELOPER_DIR",
    ]);
  });

  it("names a setup script on another Xcode, or with none", () => {
    const other = setup.replace("'26.6'", "'26.5'");
    const none = setup.replace("XCODE_VERSION='26.6'", "");
    expect(pinProblems({ ...sources, setup: other })).toStrictEqual([
      "the setup script installs Xcode 26.5, not 26.6",
    ]);
    expect(pinProblems({ ...sources, setup: none })).toStrictEqual([
      "the setup script installs Xcode undefined, not 26.6",
    ]);
  });

  it("names a tool the setup script installs at another version, or not at all", () => {
    const other = setup.replace("swiftlint|0.65.1", "swiftlint|0.65.2");
    const missing = setup.replace(/^ast-grep.*$/mu, "");
    expect(pinProblems({ ...sources, setup: other })).toStrictEqual([
      "the setup script installs swiftlint 0.65.2, not 0.65.1",
    ]);
    expect(pinProblems({ ...sources, setup: missing })).toStrictEqual([
      "the setup script installs ast-grep undefined, not 0.51.3",
    ]);
  });

  it("names a tool the setup script installs that toolchain.env does not pin", () => {
    expect(
      pinProblems({
        ...sources,
        setup: `${setup}\nperiphery|3.8.0|version|u|abc|.`,
      }),
    ).toStrictEqual([
      "the setup script installs periphery, which toolchain.env does not pin",
    ]);
  });

  it("names a stack pin that differs from toolchain.env, or that it lacks", () => {
    expect(
      pinProblems({
        ...sources,
        stackTools: { swiftlint: "0.65.2", periphery: "3.8.0" },
      }),
    ).toStrictEqual([
      "the Swift stack pins swiftlint 0.65.2, not 0.65.1",
      "the Swift stack pins periphery 3.8.0, not undefined",
    ]);
  });

  it("reads the Swift stack's tools, and none when there is no Swift stack", () => {
    const config = JSON.stringify({
      stacks: [
        { pack: "typescript", root: "." },
        { pack: "swift", root: "ios", tools: { swiftlint: "0.65.1" } },
      ],
    });
    expect(swiftStackTools(config)).toStrictEqual({ swiftlint: "0.65.1" });
    expect(swiftStackTools(JSON.stringify({ stacks: [] }))).toStrictEqual({});
  });

  it("names a directory a web glob would match", () => {
    expect(
      webDirectories([
        { path: "ios/Packages/A/Tests", directory: true },
        { path: "ios/Packages/A/tests", directory: true },
        { path: "ios/src", directory: true },
        { path: "ios/e2e", directory: true },
        { path: "ios/test", directory: true },
        { path: "ios/test.swift", directory: false },
      ]),
    ).toStrictEqual(["ios/Packages/A/tests", "ios/src", "ios/e2e", "ios/test"]);
  });

  it("names every JavaScript, TypeScript or package.json file", () => {
    expect(
      webFiles([
        { path: "ios/a.ts", directory: false },
        { path: "ios/b.mjs", directory: false },
        { path: "ios/c.js", directory: false },
        { path: "ios/d/package.json", directory: false },
        { path: "ios/e.swift", directory: false },
        { path: "ios/f.ts", directory: true },
        { path: "ios/Package.swift", directory: false },
      ]),
    ).toStrictEqual([
      "ios/a.ts",
      "ios/b.mjs",
      "ios/c.js",
      "ios/d/package.json",
    ]);
  });

  it("skips build output and the generated project", () => {
    expect(
      [".build", ".derived", "DerivedData", ".swiftpm", "xcuserdata"].every(
        (name) => isBuildOutput(name),
      ),
    ).toBe(true);
    expect(isBuildOutput("Dialed.xcodeproj")).toBe(true);
    expect(isBuildOutput("Packages")).toBe(false);
  });

  it("refuses a script that skips the toolchain library", () => {
    expect(
      scriptProblems(`${SCRIPTS}/build`, "#!/bin/sh\nxcodebuild\n"),
    ).toStrictEqual([`${SCRIPTS}/build does not source lib/toolchain.sh`]);
    expect(scriptProblems(`${SCRIPTS}/lib/slots.sh`, "true\n")).toStrictEqual(
      [],
    );
  });

  it("refuses a script that changes the selected Xcode, and lets one read it", () => {
    const sourced = `#!/bin/sh\n${SOURCE_LINE}\n`;
    expect(
      scriptProblems(`${SCRIPTS}/a`, `${sourced}sudo xcode-select -s /X\n`),
    ).toStrictEqual([`${SCRIPTS}/a runs xcode-select`]);
    expect(
      scriptProblems(`${SCRIPTS}/lib/b.sh`, "xcode-select --switch /X\n"),
    ).toStrictEqual([`${SCRIPTS}/lib/b.sh runs xcode-select`]);
    expect(
      scriptProblems(`${SCRIPTS}/c`, `${sourced}clt=$(xcode-select -p)\n`),
    ).toStrictEqual([]);
    expect(
      scriptProblems(`${SCRIPTS}/d`, `${sourced}xcode-select --print-path\n`),
    ).toStrictEqual([]);
  });
});

describe("ios/", () => {
  const entries = walk(IOS);
  const scripts = entries.filter(
    (entry) => !entry.directory && entry.path.startsWith(`${SCRIPTS}/`),
  );

  it("has the toolchain pins and the scripts this file reads", () => {
    expect(entries.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([
        "ios/toolchain.env",
        `${SCRIPTS}/lib/toolchain.sh`,
        `${SCRIPTS}/preflight`,
      ]),
    );
  });

  it("sources the toolchain library from every script and never changes Xcode", () => {
    expect(
      scripts.flatMap((entry) =>
        scriptProblems(entry.path, readFileSync(entry.path, "utf8")),
      ),
    ).toStrictEqual([]);
  });

  it("names no directory e2e, src, test or tests", () => {
    expect(webDirectories(entries)).toStrictEqual([]);
  });

  it("holds no package.json, JavaScript or TypeScript", () => {
    expect(webFiles(entries)).toStrictEqual([]);
  });

  it("pins one Xcode and one version of each tool in toolchain.env, ios.yml, the setup script and the Swift stack", () => {
    const stackTools = swiftStackTools(readFileSync(CONFIG, "utf8"));
    expect(
      pinProblems({
        env: readFileSync(TOOLCHAIN, "utf8"),
        workflow: readFileSync(WORKFLOW, "utf8"),
        setup: readFileSync(SETUP, "utf8"),
        stackTools,
      }),
    ).toStrictEqual([]);
  });
});
