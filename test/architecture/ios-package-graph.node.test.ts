/**
 * **The iOS packages depend on each other in one direction** (design 394,
 * TEST-04; `docs/ios/workplan/05-testing.md`, section 2). Read from each
 * `Package.swift`:
 *
 * - every dependency is one its package's row in `ALLOWED` names;
 * - a logic package names macOS, so `swift test` runs it, and an iOS-only
 *   one does not;
 * - only a test target, or `DialedDebugHooks`, links `DialedTestSupport`;
 * - a third-party package is declared in `Dependencies` alone, but for
 *   Sentry, in `DialedCrashReporting` (owner, 2026-12-23, design 419).
 *
 * Which modules a file may import is the Swift gate's
 * (`ios/guardrails-imports.json`). This is what a manifest may declare.
 *
 * In the `node` project because it reads the files from disk.
 *
 * Read as text: a manifest is Swift, and no Swift parser is installed here.
 */
import path from "node:path";

import { describe, expect, it } from "vitest";

import { IOS, swift, swiftFiles, type SourceFile } from "./ios-source";
import { withoutComments } from "./source-text";

const PACKAGES = `${IOS}/Packages`;
const TEST_SUPPORT = "DialedTestSupport";

interface Row {
  readonly builds: "logic" | "ios-only";
  readonly dependsOn: readonly string[];
}

const SERVICES = [
  "DialedDomain",
  "DialedPlatform",
  "DialedAPI",
  "DialedOutbox",
];

/**
Each package's kind, and the kinds it may depend on. `store` is any other `Dialed<Name>` package: the plan lets a feature lane add one.
*/
const ALLOWED: Readonly<Record<string, Row>> = {
  Dependencies: { builds: "logic", dependsOn: [] },
  DialedDomain: { builds: "logic", dependsOn: [] },
  DialedPlatform: { builds: "logic", dependsOn: ["DialedDomain"] },
  DialedAPI: {
    builds: "logic",
    dependsOn: ["DialedDomain", "DialedPlatform", "Dependencies"],
  },
  DialedOutbox: {
    builds: "logic",
    dependsOn: ["DialedDomain", "DialedPlatform", "DialedAPI", "Dependencies"],
  },
  DialedTestSupport: { builds: "logic", dependsOn: SERVICES },
  DialedDesignCore: { builds: "logic", dependsOn: ["DialedDomain"] },
  DialedArchitectureTests: { builds: "logic", dependsOn: [] },
  store: { builds: "logic", dependsOn: SERVICES },
  feature: {
    builds: "logic",
    dependsOn: [...SERVICES, "DialedDesignCore", "store"],
  },
  DialedDesignSystem: {
    builds: "ios-only",
    dependsOn: ["DialedDomain", "DialedDesignCore"],
  },
  featureUI: {
    builds: "ios-only",
    dependsOn: [
      "feature",
      "DialedDesignSystem",
      "DialedDesignCore",
      "DialedDomain",
    ],
  },
  DialedAdapters: {
    builds: "ios-only",
    dependsOn: ["DialedDomain", "DialedPlatform", "Dependencies"],
  },
  DialedCrashReporting: { builds: "ios-only", dependsOn: ["DialedPlatform"] },
  DialedDebugHooks: {
    builds: "ios-only",
    dependsOn: [
      ...SERVICES,
      TEST_SUPPORT,
      "DialedDesignCore",
      "DialedDesignSystem",
      "DialedAdapters",
      "store",
      "feature",
      "featureUI",
    ],
  },
};

/**
Where each third-party package may be declared: one folder for all but Sentry, whose unused binaries every package that sees its pin unpacks.
*/
const REMOTES: Readonly<Record<string, RegExp>> = {
  Dependencies: /^(?!.*sentry)/u,
  DialedCrashReporting: /\/getsentry\/sentry-cocoa"$/u,
};

/**
The row of a package, by its folder from `ios/Packages`.
*/
function kindOf(folder: string): string | undefined {
  if (folder.startsWith("Features/")) return "feature";
  if (folder.startsWith("FeatureUI/")) return "featureUI";
  if (Object.hasOwn(ALLOWED, folder)) return folder;
  return /^Dialed[A-Z]\w*$/u.test(folder) ? "store" : undefined;
}

function manifestProblems(file: SourceFile): readonly string[] {
  const folder = path.relative(PACKAGES, path.dirname(file.path));
  const kind = kindOf(folder);
  const row = kind === undefined ? undefined : ALLOWED[kind];
  if (row === undefined) return [`${folder} is no kind of package`];
  const code = withoutComments(file.text);
  const isLogic = code.includes(".macOS(");
  const local = Array.from(
    code.matchAll(/\.package\(\s*path:\s*"([^"]+)"/gu),
    (match) => path.join(folder, match[1] ?? ""),
  );
  // What precedes the first test target: the library's own targets.
  const [library = ""] = code
    .slice(code.indexOf("targets: [\n"))
    .split(".testTarget(", 1);
  return [
    ...(isLogic === (row.builds === "logic")
      ? []
      : [`${folder} is ${row.builds}, and its platforms say otherwise`]),
    ...local
      .filter((to) => {
        const target = kindOf(to);
        return (
          target !== TEST_SUPPORT &&
          (target === undefined || !row.dependsOn.includes(target))
        );
      })
      .map((to) => `${folder} may not depend on ${to}`),
    ...(folder !== TEST_SUPPORT &&
    library.includes(`"${TEST_SUPPORT}"`) &&
    !row.dependsOn.includes(TEST_SUPPORT)
      ? [`${folder} links ${TEST_SUPPORT} outside its tests`]
      : []),
    ...Array.from(
      code.matchAll(/\.package\(\s*(?:url|id):\s*("[^"]*")/gu),
      (match) => match[1] ?? "",
    )
      .filter((remote) => REMOTES[folder]?.test(remote) !== true)
      .map((remote) => `${folder} may not declare ${remote}`),
  ];
}

/**
A manifest at a folder, with these dependencies and targets.
*/
function manifest(folder: string, platforms: string, body: string): SourceFile {
  return swift(
    `let package = Package(\n  platforms: [${platforms}],\n${body})\n`,
    `${PACKAGES}/${folder}/Package.swift`,
  );
}

const LOGIC = ".iOS(.v26), .macOS(.v26)";
const IOS_ONLY = ".iOS(.v26)";

describe("the rules themselves", () => {
  it("accepts a feature on the services, and its view on the feature", () => {
    const feature = manifest(
      "Features/Feed",
      LOGIC,
      '.package(path: "../../DialedAPI"), .package(path: "../../DialedFeedStore")',
    );
    const view = manifest(
      "FeatureUI/FeedFeatureUI",
      IOS_ONLY,
      '.package(path: "../../Features/Feed")',
    );
    expect(manifestProblems(feature)).toStrictEqual([]);
    expect(manifestProblems(view)).toStrictEqual([]);
  });

  it.each([
    ["DialedDomain", LOGIC, "../DialedAPI", "DialedAPI"],
    ["DialedPlatform", LOGIC, "../DialedAdapters", "DialedAdapters"],
    ["Features/Feed", LOGIC, "../Closet", "Features/Closet"],
    ["DialedFeedStore", LOGIC, "../Features/Feed", "Features/Feed"],
    ["Features/Feed", LOGIC, "../../../../src", "../../src"],
  ])("refuses %s (%s) on %s", (folder, platforms, to, named) => {
    const planted = manifest(folder, platforms, `.package(path: "${to}")`);
    expect(manifestProblems(planted)).toStrictEqual([
      `${folder} may not depend on ${named}`,
    ]);
  });

  it("refuses a view that skips its feature for the API", () => {
    const planted = manifest(
      "FeatureUI/FeedFeatureUI",
      IOS_ONLY,
      '.package(path: "../../DialedAPI")',
    );
    expect(manifestProblems(planted)).toStrictEqual([
      "FeatureUI/FeedFeatureUI may not depend on DialedAPI",
    ]);
  });

  it("refuses platforms that do not match the package's kind", () => {
    expect(
      manifestProblems(manifest("Features/Feed", IOS_ONLY, "")),
    ).toStrictEqual([
      "Features/Feed is logic, and its platforms say otherwise",
    ]);
    expect(
      manifestProblems(manifest("DialedAdapters", LOGIC, "")),
    ).toStrictEqual([
      "DialedAdapters is ios-only, and its platforms say otherwise",
    ]);
  });

  it("lets only a test target or the debug hooks link the test support", () => {
    const support = '.package(path: "../DialedTestSupport")';
    const inTests = `${support}\ntargets: [\n.target(name: "A"), .testTarget(name: "T", dependencies: ["DialedTestSupport"])]`;
    const inLibrary = `${support}\ntargets: [\n.target(name: "A", dependencies: ["DialedTestSupport"])]`;
    expect(
      manifestProblems(manifest("DialedOutbox", LOGIC, inTests)),
    ).toStrictEqual([]);
    expect(
      manifestProblems(manifest("DialedOutbox", LOGIC, inLibrary)),
    ).toStrictEqual(["DialedOutbox links DialedTestSupport outside its tests"]);
    expect(
      manifestProblems(manifest("DialedDebugHooks", IOS_ONLY, inLibrary)),
    ).toStrictEqual([]);
  });

  it("keeps third-party packages in Dependencies, and names an unknown folder", () => {
    const remote = '.package(url: "https://example.invalid/x", exact: "1.0.0")';
    expect(
      manifestProblems(manifest("Dependencies", LOGIC, remote)),
    ).toStrictEqual([]);
    expect(
      manifestProblems(manifest("DialedAPI", LOGIC, remote)),
    ).toStrictEqual(['DialedAPI may not declare "https://example.invalid/x"']);
    expect(
      manifestProblems(manifest("DialedCrashReporting", IOS_ONLY, remote)),
    ).toStrictEqual([
      'DialedCrashReporting may not declare "https://example.invalid/x"',
    ]);
    expect(manifestProblems(manifest("Helpers", LOGIC, ""))).toStrictEqual([
      "Helpers is no kind of package",
    ]);
  });

  it("keeps Sentry out of Dependencies", () => {
    const sentry =
      '.package(url: "https://github.com/getsentry/sentry-cocoa", exact: "1.0.0")';
    expect(
      manifestProblems(manifest("DialedCrashReporting", IOS_ONLY, sentry)),
    ).toStrictEqual([]);
    expect(
      manifestProblems(manifest("Dependencies", LOGIC, sentry)),
    ).toStrictEqual([
      'Dependencies may not declare "https://github.com/getsentry/sentry-cocoa"',
    ]);
  });

  it("does not count a dependency in a comment", () => {
    const planted = manifest(
      "DialedDomain",
      LOGIC,
      '// .package(path: "../DialedAPI")\n',
    );
    expect(manifestProblems(planted)).toStrictEqual([]);
  });
});

describe("ios/Packages", () => {
  const manifests = swiftFiles(PACKAGES).filter(
    (file) =>
      path.basename(file.path) === "Package.swift" &&
      !file.path.includes("/_template-"),
  );

  it("has the packages this file reads", () => {
    expect(manifests.map((file) => file.path)).toEqual(
      expect.arrayContaining([
        `${PACKAGES}/DialedDomain/Package.swift`,
        `${PACKAGES}/Features/Shell/Package.swift`,
        `${PACKAGES}/FeatureUI/ShellFeatureUI/Package.swift`,
      ]),
    );
  });

  it("depends only the way the table allows", () => {
    expect(manifests.flatMap((file) => manifestProblems(file))).toStrictEqual(
      [],
    );
  });
});
