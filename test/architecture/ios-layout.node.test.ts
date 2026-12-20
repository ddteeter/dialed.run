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
 * - The pins agree (REPO-08): every `DEVELOPER_DIR` in
 *   `.github/workflows/ios.yml` is the Xcode `toolchain.env` pins, and each
 *   pinned tool has the SHA-256 `scripts/install-tools` checks it against.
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

const IOS = "ios";
const SCRIPTS = "ios/scripts";
const TOOLCHAIN = "ios/toolchain.env";
const WORKFLOW = ".github/workflows/ios.yml";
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
 * Each way the workflow and the pins disagree.
 */
function pinProblems(env: string, workflow: string): readonly string[] {
  const lines = pinsOf(env);
  const pins = new Map(lines);
  const xcode = `/Applications/Xcode_${pins.get("XCODE_VERSION") ?? ""}.app/Contents/Developer`;
  const developerDirs = workflow
    .split("\n")
    .map((line) => /^\s*DEVELOPER_DIR:\s*(\S+)\s*$/u.exec(line)?.[1])
    .filter((value) => value !== undefined);
  const tools = lines
    .map(([key]) => key)
    .filter((key) => key.endsWith("_VERSION") && !key.startsWith("XCODE_"))
    .map((key) => key.slice(0, -"_VERSION".length));
  return [
    ...(developerDirs.length === 0
      ? ["the workflow sets no DEVELOPER_DIR"]
      : []),
    ...developerDirs
      .filter((value) => value !== xcode)
      .map((value) => `DEVELOPER_DIR ${value} is not ${xcode}`),
    ...tools
      .filter(
        (tool) => !/^[\da-f]{64}$/u.test(pins.get(`${tool}_SHA256`) ?? ""),
      )
      .map((tool) => `${tool}_VERSION has no ${tool}_SHA256`),
  ];
}

describe("the rules themselves", () => {
  const env = [
    "# a comment",
    "XCODE_VERSION=26.6",
    "SWIFTLINT_VERSION=0.65.1",
    `SWIFTLINT_SHA256=${"a".repeat(64)}`,
  ].join("\n");
  const workflow =
    "    env:\n      DEVELOPER_DIR: /Applications/Xcode_26.6.app/Contents/Developer\n";

  it("accepts a workflow on the pinned Xcode and a tool with its checksum", () => {
    expect(pinProblems(env, workflow)).toStrictEqual([]);
  });

  it("names a DEVELOPER_DIR on another Xcode", () => {
    expect(pinProblems(env, workflow.replace("26.6", "26.5"))).toStrictEqual([
      "DEVELOPER_DIR /Applications/Xcode_26.5.app/Contents/Developer is not /Applications/Xcode_26.6.app/Contents/Developer",
    ]);
  });

  it("names a workflow with no DEVELOPER_DIR", () => {
    expect(pinProblems(env, "jobs:\n")).toStrictEqual([
      "the workflow sets no DEVELOPER_DIR",
    ]);
  });

  it("names a tool whose checksum is missing or malformed", () => {
    expect(
      pinProblems(
        `${env}\nPERIPHERY_VERSION=3.8.0\nPERIPHERY_SHA256=abc`,
        workflow,
      ),
    ).toStrictEqual(["PERIPHERY_VERSION has no PERIPHERY_SHA256"]);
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

  it("pins the same Xcode in ios.yml as in toolchain.env, and a checksum for each tool", () => {
    expect(
      pinProblems(
        readFileSync(TOOLCHAIN, "utf8"),
        readFileSync(WORKFLOW, "utf8"),
      ),
    ).toStrictEqual([]);
  });
});
