/**
 * **Test-only code stays out of a Release app** (design 394, TEST-04;
 * `docs/ios/workplan/05-testing.md`, section 4):
 *
 * - a `DEBUG` condition appears only in `DialedDebugHooks`, and every file
 *   there is wrapped in one;
 * - the app's Info.plist has no `NSAppTransportSecurity`, whose local
 *   networking exception is in `Config/Debug-Info.plist` alone.
 *
 * `ios/scripts/check-release` reads the built app for the same things.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { IOS, swift, swiftFiles, type SourceFile } from "./ios-source";
import { codeOnly } from "./source-text";

const DEBUG_SOURCES = `${IOS}/Packages/DialedDebugHooks/Sources/`;
const RELEASE_PLIST = `${IOS}/App/Info.plist`;
const DEBUG_PLIST = `${IOS}/Config/Debug-Info.plist`;

function debugProblems(file: SourceFile): readonly string[] {
  const code = codeOnly(file.text).trim();
  if (file.path.startsWith(DEBUG_SOURCES))
    return code.startsWith("#if DEBUG\n") && code.endsWith("#endif")
      ? []
      : [`${file.path} is not wrapped in #if DEBUG`];
  return /#(?:else)?if\b.*\bDEBUG\b/u.test(code)
    ? [`${file.path} has a DEBUG condition`]
    : [];
}

function hasTransportException(plist: string): boolean {
  return plist.includes("<key>NSAppTransportSecurity</key>");
}

describe("the rules themselves", () => {
  it.each(["#if DEBUG\n#endif", "#if !DEBUG\n#endif", "#if os(iOS) && DEBUG"])(
    "refuses %j outside the debug hooks",
    (code) => {
      expect(debugProblems(swift(`import A\n${code}`))).toStrictEqual([
        "Planted.swift has a DEBUG condition",
      ]);
    },
  );

  it("accepts another condition, and DEBUG in a comment", () => {
    const code = "// #if DEBUG\n#if canImport(UIKit)\n#endif";
    expect(debugProblems(swift(code))).toStrictEqual([]);
  });

  it("wants each debug hook file wrapped whole", () => {
    const file = `${DEBUG_SOURCES}DialedDebugHooks/A.swift`;
    const wrapped = "// why\n#if DEBUG\n  enum A {}\n#endif\n";
    const message = `${file} is not wrapped in #if DEBUG`;
    expect(debugProblems(swift(wrapped, file))).toStrictEqual([]);
    expect(debugProblems(swift(`import B\n${wrapped}`, file))).toStrictEqual([
      message,
    ]);
    expect(debugProblems(swift(`${wrapped}enum C {}`, file))).toStrictEqual([
      message,
    ]);
  });
});

describe("ios/", () => {
  const files = swiftFiles(IOS);

  it("has the debug hooks to read", () => {
    expect(files.some((file) => file.path.startsWith(DEBUG_SOURCES))).toBe(
      true,
    );
  });

  it("keeps DEBUG in DialedDebugHooks", () => {
    expect(files.flatMap((file) => debugProblems(file))).toStrictEqual([]);
  });

  it("excepts local networking in the Debug plist only", () => {
    expect(hasTransportException(readFileSync(RELEASE_PLIST, "utf8"))).toBe(
      false,
    );
    expect(hasTransportException(readFileSync(DEBUG_PLIST, "utf8"))).toBe(true);
  });
});
