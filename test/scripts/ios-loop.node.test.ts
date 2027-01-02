/**
 * The iOS loop's commands (design 392, TEST-03): `sim`, `build`,
 * `test-logic`, `test-hosted`, `test-screens`, `journeys`, `results`,
 * `shot` and `video`, and `check` (REPO-13), which calls them, in `ios/scripts/`. They run on a throwaway machine
 * (`ios-machine.ts`) whose tools answer with output Xcode 26.6 and Swift
 * 6.3.3 really gave (`test/fixtures/ios-results/`), except where a test
 * builds its own and says so.
 *
 * In the `node` project because it runs a shell.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { newMachine, type Machine, type Run } from "./ios-machine";

const FIXTURES = "test/fixtures/ios-results";
const EVENTS = "swift-testing-failing.events";
const SCREENS = "screens-failed.json";

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), "utf8");
}

/**
A machine whose lane `a` is up.
*/
function machineWithLane(): Machine {
  const machine = newMachine();
  machine.script(machine.repo, "lane-up", "a");
  return machine;
}

/**
The same, able to start its servers: `lane-env` wants an install.
*/
function machineWithServers(): Machine {
  const machine = machineWithLane();
  mkdirSync(path.join(machine.repo, "node_modules"));
  return machine;
}

function command(
  machine: Machine,
  name: string,
  args: readonly string[] = [],
): Run {
  return machine.run(path.join(machine.repo, "ios/scripts", name), args);
}

/**
The run's lines, which every command keeps to 20, ending in RESULT.
*/
function linesOf(run: Run): readonly string[] {
  const lines = run.out.trimEnd().split("\n");
  expect(lines.length).toBeLessThanOrEqual(20);
  expect(lines.at(-1)).toMatch(/^RESULT /u);
  return lines;
}

function callsOf(machine: Machine, tool: string): readonly string[] {
  return machine.calls().filter((call) => call.startsWith(`${tool} `));
}

const failureSchema = z.record(z.string(), z.unknown());
const resultSchema = z.object({
  command: z.string(),
  status: z.string(),
  durationS: z.number(),
  device: z.string().nullable(),
  counts: z.object({ tests: z.number(), passed: z.number() }),
  failures: failureSchema.array(),
  artifacts: z.array(z.string()),
});

function resultOf(machine: Machine, name: string) {
  const file = path.join(
    machine.repo,
    `ios/.derived/results/latest-${name}/result.json`,
  );
  return resultSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/**
What `get test-results tests` prints for these cases, in one suite.
*/
function testsJson(cases: readonly unknown[]): string {
  const suite = { nodeType: "Test Suite", name: "S", children: cases };
  const bundle = { nodeType: "UI test bundle", name: "B", children: [suite] };
  const plan = { nodeType: "Test Plan", name: "Screens", children: [bundle] };
  const device = { modelName: "iPhone 17", osVersion: "26.5" };
  return JSON.stringify({ devices: [device], testNodes: [plan] });
}

function testCase(
  name: string,
  result: string,
  children: readonly unknown[] = [],
) {
  return { nodeType: "Test Case", name, result, children };
}

const PASSING = testsJson([testCase("testA()", "Passed")]);

/**
What a recorded call is about: simctl's verb, or swift's package.
*/
function subjectOf(call: string): string {
  return call.split(" ", 3)[2] ?? "";
}

const STARTED_EVENT = JSON.stringify({
  kind: "test",
  payload: { kind: "function", id: "M.t()/T.swift:1:1", name: "t()" },
});
const ENDED_EVENT = JSON.stringify({
  kind: "event",
  payload: { kind: "testEnded", testID: "M.t()/T.swift:1:1" },
});
const PASSING_EVENTS = `${STARTED_EVENT}\n${ENDED_EVENT}\n`;

function message(name: string) {
  return { nodeType: "Failure Message", name };
}

/**
One attempt at a retried test, by hand: no real retry was recorded.
*/
function repetition(name: string, result: string) {
  const children = result === "Failed" ? [message("T.swift:1: once")] : [];
  return { nodeType: "Repetition", name, result, children };
}

/**
Three packages: C depends on B, and B on A. C has no tests of its own.
*/
function machineWithPackages(): Machine {
  const machine = newMachine();
  const depends = { A: [], B: ["../A"], C: ["../../B"] };
  for (const [name, paths] of Object.entries(depends)) {
    const folder = `repo/ios/Packages/${name === "C" ? "Features/C" : name}`;
    machine.write(
      `${folder}/Package.swift`,
      paths.map((to) => `    .package(path: "${to}"),\n`).join(""),
    );
    if (name !== "C") machine.write(`${folder}/Tests/T.swift`, "");
  }
  machine.git(machine.repo, "add", "--all");
  machine.git(machine.repo, "commit", "--quiet", "-m", "packages");
  machine.git(machine.repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  return machine;
}

function tested(machine: Machine): readonly string[] {
  return callsOf(machine, "swift").map((call) => subjectOf(call));
}

function testRuns(machine: Machine): readonly string[] {
  return callsOf(machine, "xcodebuild").filter((call) =>
    call.startsWith("xcodebuild test-without-building"),
  );
}

/**
Reads a bundle holding this JSON, with these checks beside it.
*/
function read(
  machine: Machine,
  json: string,
  checks: readonly unknown[] = [],
  args: readonly string[] = [],
): Run {
  machine.write("out/a.xcresult/tests.json", json);
  machine.write(
    "out/checks/a.jsonl",
    checks.map((check) => `${JSON.stringify(check)}\n`).join(""),
  );
  return command(machine, "results", [
    path.join(machine.directory, "out/a.xcresult"),
    ...args,
  ]);
}

function bootedMachine(): Machine {
  const machine = machineWithLane();
  command(machine, "sim", ["boot"]);
  return machine;
}

describe("sim", () => {
  it("boots the lane's device by UDID, once, and shuts it down", () => {
    const machine = machineWithLane();
    const boot = command(machine, "sim", ["boot"]);
    expect(boot.status).toBe(0);
    expect(linesOf(boot)).toStrictEqual([
      "RESULT sim passed dialed-a-iPhone-17 Booted",
    ]);
    command(machine, "sim", ["boot"]);
    const boots = machine
      .calls()
      .filter((call) => call.includes("simctl boot"));
    expect(boots).toHaveLength(2);
    expect(boots[0]).toMatch(/^xcrun simctl boot UDID-\d+$/u);
    expect(boots[1]).toMatch(/^xcrun simctl bootstatus UDID-\d+$/u);
    expect(command(machine, "sim", ["shutdown"]).out).toContain("Shutdown");
    expect(command(machine, "sim", ["shutdown"]).status).toBe(0);
  });

  it("erases only once it is shut down, then boots it", () => {
    const machine = machineWithLane();
    command(machine, "sim", ["boot"]);
    const before = machine.calls().length;
    expect(command(machine, "sim", ["erase"]).out).toContain("Booted");
    expect(
      machine
        .calls()
        .slice(before)
        .map((call) => subjectOf(call))
        .filter((verb) => verb !== "list"),
    ).toStrictEqual(["shutdown", "erase", "boot", "bootstatus", "ui", "ui"]);
  });

  it("switches dark on and off after each boot, and not on a booted one", () => {
    const machine = machineWithLane();
    const switches = () =>
      machine
        .calls()
        .filter((call) => call.includes("simctl ui"))
        .map((call) => call.split(" ").at(-1));
    command(machine, "sim", ["boot"]);
    expect(switches()).toStrictEqual(["dark", "light"]);
    command(machine, "sim", ["boot"]);
    expect(switches()).toHaveLength(2);
    command(machine, "sim", ["erase"]);
    expect(switches()).toStrictEqual(["dark", "light", "dark", "light"]);
  });

  it("resets the app's own permissions, and fails with no lane or a bad verb", () => {
    const machine = newMachine();
    expect(command(machine, "sim", ["boot"]).status).toBe(3);
    machine.script(machine.repo, "lane-up", "a");
    machine.write(
      "repo/ios/Config/Personal.xcconfig",
      "PRODUCT_BUNDLE_IDENTIFIER = an.app\n",
    );
    expect(command(machine, "sim", ["reset-privacy"]).status).toBe(0);
    expect(machine.calls().at(-2)).toMatch(
      /privacy UDID-\d+ reset all an\.app$/u,
    );
    expect(command(machine, "sim", ["dance"]).status).toBe(3);
  });
});

describe("build", () => {
  it("builds for testing, for the lane's device, in the worktree's own folder", () => {
    const machine = machineWithLane();
    const run = command(machine, "build");
    expect(run.status).toBe(0);
    expect(linesOf(run)).toHaveLength(1);
    const [call] = callsOf(machine, "xcodebuild");
    expect(call).toMatch(
      /^xcodebuild build-for-testing -destination id=UDID-\d+ /u,
    );
    expect(call).toContain(`-derivedDataPath ${machine.repo}/ios/.derived/dd `);
    expect(call).toContain("-disableAutomaticPackageResolution");
  });

  it("builds Release unsigned, which no test run counts as its build", () => {
    const machine = machineWithLane();
    expect(command(machine, "build", ["--release"]).status).toBe(0);
    expect(callsOf(machine, "xcodebuild")[0]).toMatch(
      /^xcodebuild build -configuration Release .*CODE_SIGNING_ALLOWED=NO/u,
    );
    expect(existsSync(path.join(machine.repo, "ios/.derived/built"))).toBe(
      false,
    );
  });

  it("refuses a Debug app that lost a Debug-only key, and does not count it as built", () => {
    const machine = machineWithLane();
    machine.write("built-plist", '{"NSAppTransportSecurity": {}}');
    const run = command(machine, "build");
    expect(run.status).toBe(3);
    expect(linesOf(run)[0]).toBe(
      "FAIL plist: the app was built without OnlyInDebug; fix: delete ios/.derived/dd and build again (#2216)",
    );
    expect(existsSync(path.join(machine.repo, "ios/.derived/built"))).toBe(
      false,
    );
    machine.write("built-plist", '{"CFBundleName": "Dialed"}');
    expect(command(machine, "build").out).toContain(
      "without NSAppTransportSecurity,OnlyInDebug;",
    );
    expect(command(machine, "build", ["--release"]).status).toBe(0);
  });

  it("refuses an app whose Info.plist it cannot read", () => {
    const machine = machineWithLane();
    machine.write("built-plist", "");
    const run = command(machine, "build");
    expect(run.status).toBe(3);
    expect(linesOf(run)[0]).toMatch(/^FAIL plist: no keys read from /u);
  });

  it("check-release wants an app with none of the Debug-only keys", () => {
    const machine = machineWithLane();
    machine.write(
      "repo/ios/Packages/DialedDebugHooks/Sources/A.swift",
      'environment["API_BASE_URL"]',
    );
    const app = path.join(machine.directory, "Dialed.app");
    machine.write("Dialed.app/Info.plist", '{"CFBundleName": "Dialed"}');
    expect(command(machine, "check-release", [app])).toStrictEqual({
      status: 0,
      out: "RESULT check-release passed keys=1\n",
    });
    machine.write("Dialed.app/Info.plist", '{"OnlyInDebug": "why"}');
    expect(command(machine, "check-release", [app])).toStrictEqual({
      status: 1,
      out: "FAIL Info.plist has OnlyInDebug, which only Debug builds may carry\nRESULT check-release failed failures=1\n",
    });
  });

  it("names a compile error's place and exits 2", () => {
    const machine = machineWithLane();
    machine.write(
      "bundle/build-results.json",
      fixture("build-type-error.json").replaceAll(
        "/repo/",
        () => `${machine.repo}/`,
      ),
    );
    machine.write("xcode-exit", "65");
    const run = command(machine, "build");
    expect(run.status).toBe(2);
    expect(linesOf(run)[0]).toBe(
      "[x] App/Broken.swift:3:12: Cannot convert return expression of type 'String' to return type 'Int'",
    );
  });

  it("prints 15 errors at most, each once", () => {
    const machine = machineWithLane();
    const errors = Array.from({ length: 40 }, (_, index) => ({
      message: `error ${String(index % 20)}`,
    }));
    machine.write(
      "bundle/build-results.json",
      JSON.stringify({ status: "failed", errors }),
    );
    machine.write("xcode-exit", "65");
    const lines = linesOf(command(machine, "build"));
    expect(lines).toHaveLength(16);
    expect(lines[14]).toBe("[x] … 6 more errors");
  });

  it("exits 3 when the environment stopped it, saying why", () => {
    const machine = machineWithLane();
    machine.write("xcode-log", "xcodebuild: error: no such scheme\n");
    machine.write("xcode-exit", "65");
    const refused = command(machine, "build");
    expect(refused.status).toBe(3);
    expect(refused.out).toContain("no such scheme");
    machine.flag("no-xcodegen", true);
    const ungenerated = command(machine, "build");
    expect(ungenerated.status).toBe(3);
    expect(ungenerated.out).toContain("Spec validation error");
  });
});

describe("test-logic", () => {
  it("runs every package that has tests, with no simulator", () => {
    const machine = machineWithPackages();
    machine.write("A.events", PASSING_EVENTS);
    machine.write("B.events", PASSING_EVENTS);
    const run = command(machine, "test-logic");
    expect(run.status).toBe(0);
    expect(linesOf(run)[0]).toContain(
      "RESULT test-logic passed tests=2 passed=2 failed=0",
    );
    expect(tested(machine)).toStrictEqual(["A", "B"]);
    expect(callsOf(machine, "xcrun")).toStrictEqual([]);
  });

  it("prints a failing test's file and line, and counts a known issue as expected", () => {
    const machine = machineWithPackages();
    machine.write("A.events", fixture(EVENTS));
    machine.write("A.exit", "1");
    const run = command(machine, "test-logic", ["A"]);
    expect(run.status).toBe(1);
    const lines = linesOf(run);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'FAIL Bronze/bronze() TierTests.swift:11 Expectation failed: (tier(10) → "bronze") == "silver"',
    );
    expect(lines[1]).toContain(
      "RESULT test-logic failed tests=3 passed=1 failed=1 skipped=0 expected=1",
    );
    expect(resultOf(machine, "test-logic")).toMatchObject({
      command: "test-logic",
      status: "failed",
      failures: [{ suite: "Bronze", test: "bronze()", line: 11 }],
    });
  });

  it("fails a test that never finished", () => {
    const machine = machineWithPackages();
    machine.write("A.events", STARTED_EVENT);
    machine.write("A.exit", "1");
    const run = command(machine, "test-logic", ["A"]);
    expect(run.status).toBe(1);
    expect(run.out).toContain("FAIL M/t() - it never finished");
  });

  it("exits 2 with the compiler's errors when a package does not build", () => {
    const machine = machineWithPackages();
    const file = `${machine.repo}/ios/Packages/A/Tests/T.swift`;
    machine.write(
      "A.log",
      `${file}:5:18: error: cannot convert\n  | error: x\n`,
    );
    machine.write("A.exit", "1");
    const run = command(machine, "test-logic", ["A"]);
    expect(run.status).toBe(2);
    expect(linesOf(run)[0]).toBe(
      "[x] ios/Packages/A/Tests/T.swift:5:18: cannot convert",
    );
    expect(linesOf(run)).toHaveLength(2);
  });

  it("--changed runs a changed package and everything above it", () => {
    const machine = machineWithPackages();
    expect(command(machine, "test-logic", ["--changed"]).out).toContain(
      "tests=0",
    );
    expect(tested(machine)).toStrictEqual([]);
    machine.write("repo/ios/Packages/B/Sources/B.swift", "");
    command(machine, "test-logic", ["--changed"]);
    expect(tested(machine)).toStrictEqual(["B"]);
    machine.write("repo/ios/Packages/A/Sources/A.swift", "");
    command(machine, "test-logic", ["--changed"]);
    expect(new Set(tested(machine).slice(1))).toStrictEqual(
      new Set(["A", "B"]),
    );
  });

  it("refuses a package it does not know, and passes TEST_RUNNER_ values on", () => {
    const machine = machineWithPackages();
    expect(command(machine, "test-logic", ["Nope"]).status).toBe(3);
    machine.run("env", [
      "TEST_RUNNER_PLANT_FAIL=1",
      "ios/scripts/test-logic",
      "A",
    ]);
    expect(callsOf(machine, "swift")).toStrictEqual([
      "swift test A PLANT_FAIL=1",
    ]);
  });
});

describe("the simulator tiers", () => {
  it.each([
    ["test-hosted", "Hosted", ""],
    ["test-screens", "Screens", ""],
    ["journeys", "Journeys", " -parallel-testing-enabled NO"],
  ])("%s runs the %s plan on the lane's device", (name, plan, extra) => {
    const machine = machineWithServers();
    machine.write("bundle/tests.json", PASSING);
    const run = command(machine, name);
    expect(run.status).toBe(0);
    expect(linesOf(run)[0]).toContain(`RESULT ${name} passed tests=1 passed=1`);
    const [call] = testRuns(machine);
    expect(call).toMatch(/-destination id=UDID-\d+ /u);
    expect(call?.endsWith(`-testPlan ${plan}${extra}`)).toBe(true);
    expect(resultOf(machine, name)).toMatchObject({
      command: name,
      device: "iPhone 17 26.5",
      counts: { tests: 1, passed: 1 },
    });
  });

  it("builds only when a source is newer than the last build", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    const builds = () =>
      callsOf(machine, "xcodebuild").filter((call) =>
        call.startsWith("xcodebuild build-for-testing"),
      ).length;
    command(machine, "test-hosted");
    expect(builds()).toBe(1);
    command(machine, "test-hosted");
    expect(builds()).toBe(1);
    machine.write("repo/ios/App/New.swift", "");
    command(machine, "test-hosted");
    expect(builds()).toBe(2);
  });

  it("stops with the build's code when it does not build", () => {
    const machine = machineWithLane();
    machine.write(
      "bundle/build-results.json",
      fixture("build-type-error.json"),
    );
    machine.write("xcode-exit", "65");
    const run = command(machine, "test-hosted");
    expect(run.status).toBe(2);
    expect(run.out).toContain("[x] ");
    expect(testRuns(machine)).toStrictEqual([]);
  });

  it("leaves a device sim booted as it was, and shuts down one it booted", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    command(machine, "test-hosted");
    expect(command(machine, "sim", ["status"]).out).toContain("Shutdown");
    command(machine, "sim", ["boot"]);
    const before = machine.calls().length;
    command(machine, "test-hosted");
    expect(command(machine, "sim", ["status"]).out).toContain("Booted");
    expect(
      machine
        .calls()
        .slice(before)
        .filter((call) => / boot | shutdown /u.test(call)),
    ).toStrictEqual([]);
  });

  it.each([
    ["never set", undefined, "0"],
    ["off", "0\n", "0"],
    ["on", "1\n", "0"],
    ["never set, and the tests fail", undefined, "70"],
    ["off, and the tests fail", "0\n", "70"],
  ])(
    "test-hosted has the screen read, and puts the setting back: %s",
    (_, before, exit) => {
      const machine = machineWithLane();
      machine.write("bundle/tests.json", PASSING);
      command(machine, "build");
      if (before !== undefined) machine.write("reading", before);
      machine.write("xcode-exit", exit);
      command(machine, "test-hosted");
      expect(testRuns(machine)).toHaveLength(1);
      expect(callsOf(machine, "reading").at(-1)).toBe("reading 1");
      const file = path.join(machine.directory, "reading");
      expect(existsSync(file) ? readFileSync(file, "utf8") : undefined).toBe(
        before,
      );
    },
  );

  it("runs no hosted test when the screen cannot be read", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    machine.flag("no-reading", true);
    const run = command(machine, "test-hosted");
    expect(run.status).toBe(3);
    expect(run.out).toContain("reading could not be turned on");
    expect(testRuns(machine)).toStrictEqual([]);
  });

  it("leaves the setting to XCTest for the screen tests", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    command(machine, "test-screens");
    expect(testRuns(machine)).toHaveLength(1);
    expect(callsOf(machine, "reading").at(-1)).toBe("reading unset");
  });

  it("says so when the disk is low, and runs all the same", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    machine.write("free-kb", String(4 * 1024 * 1024));
    const run = command(machine, "test-screens");
    expect(run.status).toBe(0);
    expect(run.out).toContain("WARN disk: 4 GB free, under 15;");
    expect(testRuns(machine)).toHaveLength(1);
  });

  it("prints each failure with its file and line and exits 1", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", fixture(SCREENS));
    machine.write("xcode-log", 'unable to find utility "simctl"\n');
    // The build comes first and passes: only the test run fails.
    command(machine, "build");
    machine.write("xcode-exit", "65");
    const run = command(machine, "test-screens");
    expect(run.status).toBe(1);
    const lines = linesOf(run);
    expect(lines).toHaveLength(4);
    // What the simulator says of its touches; ios-touch-log has the cases.
    expect(lines[0]).toMatch(/^touches: /u);
    for (const line of lines.slice(1, 3))
      expect(line).toMatch(
        /^FAIL TypeSpecimenTests\/testTheAuditFindsOnlyTheRuledCaps\(\) TypeSpecimenTests\.swift:20 XCTAssertEqual failed/u,
      );
    expect(lines[3]).toContain(
      "RESULT test-screens failed tests=3 passed=2 failed=1",
    );
    expect(run.out).not.toContain("simctl");
    const { artifacts } = resultOf(machine, "test-screens");
    expect(artifacts.map((file) => path.basename(file))).toEqual(
      expect.arrayContaining(["attachments", "Screens.xcresult"]),
    );
  });

  it("leaves no record of touches running when it is stopped", () => {
    const machine = machineWithLane();
    command(machine, "build");
    machine.flag("stops-run", true);
    expect(command(machine, "test-screens").status).toBe(143);
    const recorder = readFileSync(
      path.join(machine.directory, "recorder"),
      "utf8",
    ).trim();
    expect(machine.run("ps", ["-p", recorder]).status).toBe(1);
  });

  it("is an environment failure when xcodebuild fails and no test did", () => {
    const machine = machineWithLane();
    command(machine, "build");
    machine.write("xcode-exit", "70");
    machine.write("xcode-log", "xcodebuild: error: no destination\n");
    const none = command(machine, "test-hosted");
    expect(none.status).toBe(3);
    expect(none.out).toContain("no destination");
    expect(none.out).toContain("left no result bundle");
    machine.write("bundle/tests.json", PASSING);
    const passed = command(machine, "test-hosted");
    expect(passed.status).toBe(3);
    expect(linesOf(passed).at(-2)).toContain("exited 70 with no failing test");
  });

  it("exits 3 before it builds when the lane's simulator is not on the pinned runtime", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    const pins = path.join(machine.repo, "ios/toolchain.env");
    machine.write(pins, `${readFileSync(pins, "utf8")}\nIOS_RUNTIME=99.9\n`);
    const run = command(machine, "test-hosted");
    expect(run.status).toBe(3);
    expect(run.out).toMatch(
      /FAIL simulator: .* runs iOS-[\d-]+, but toolchain\.env pins iOS 99\.9; fix: /u,
    );
    expect(testRuns(machine)).toStrictEqual([]);
    expect(machine.calls()).not.toContain("xcodegen");
  });

  it("turns its options into tests to run and the runner's environment", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    command(machine, "build");
    command(machine, "test-screens", [
      "--only",
      "S/testA",
      "--screen",
      "Auth",
      "--size",
      "ax5",
      "--appearance",
      "dark",
      "--reduce-motion",
      "--record",
      "--fresh",
    ]);
    expect(testRuns(machine)[0]).toContain(
      "-only-testing:DialedUITests/S/testA -only-testing:DialedUITests/AuthScreenTests",
    );
    const checks = readlinkSync(
      path.join(machine.repo, "ios/.derived/results/latest-test-screens"),
    );
    expect(callsOf(machine, "runner")).toStrictEqual([
      "runner TEST_RUNNER_A11Y_RECORD=1",
      "runner TEST_RUNNER_DIALED_APPEARANCE=dark",
      `runner TEST_RUNNER_DIALED_CHECKS_DIR=${machine.repo}/ios/.derived/results/${checks}/checks`,
      "runner TEST_RUNNER_DIALED_REDUCE_MOTION=1",
      "runner TEST_RUNNER_DIALED_SIZE=ax5",
      `runner TEST_RUNNER_DIALED_TOUCH_LOG=${machine.repo}/ios/.derived/results/${checks}/touches.ndjson`,
    ]);
    expect(
      callsOf(machine, "xcrun").some((call) => call.includes(" erase ")),
    ).toBe(true);
  });

  it.each([
    [["--only"]],
    [["--size", "huge"]],
    [["--appearance", "sepia"]],
    [["--nope"]],
  ])("refuses %j", (args) => {
    const machine = machineWithLane();
    const run = command(machine, "test-screens", args);
    expect(run.status).toBe(3);
    expect(run.out).toContain("usage: test-screens [--only");
    expect(callsOf(machine, "xcodebuild")).toStrictEqual([]);
  });

  it("--changed runs the changed features' screen tests, or all of them", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    machine.write("repo/ios/UITests/Screens/AuthScreenTests.swift", "");
    machine.git(machine.repo, "add", "--all");
    machine.git(machine.repo, "commit", "--quiet", "-m", "screens");
    machine.git(machine.repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    const changed = () => command(machine, "test-screens", ["--changed"]);
    expect(changed().out).toContain("tests=0 no screen changed");
    machine.write("repo/ios/Packages/FeatureUI/FeedFeatureUI/a.swift", "");
    expect(changed().out).toContain("no screen tests for: Feed");
    expect(testRuns(machine)).toStrictEqual([]);
    machine.write("repo/ios/Packages/FeatureUI/AuthFeatureUI/a.swift", "");
    changed();
    expect(testRuns(machine)[0]).toMatch(
      /-testPlan Screens -only-testing:DialedUITests\/AuthScreenTests$/u,
    );
    machine.write("repo/ios/Packages/DialedDesignSystem/a.swift", "");
    changed();
    expect(testRuns(machine)[1]).toMatch(/-testPlan Screens$/u);
  });
});

describe("results", () => {
  it("counts skipped and expected failures, which do not fail a run", () => {
    const run = read(
      newMachine(),
      testsJson([
        testCase("a()", "Passed"),
        testCase("b()", "Skipped"),
        testCase("c()", "Expected Failure"),
      ]),
    );
    expect(run.status).toBe(0);
    expect(linesOf(run)[0]).toContain(
      "RESULT results passed tests=3 passed=1 failed=0 skipped=1 expected=1 flaky=0",
    );
  });

  it("finds a failure under an argument, a crash with no place, and the runner's own", () => {
    const argument = {
      nodeType: "Arguments",
      name: "1",
      children: [message("T.swift:7: no\n  good")],
    };
    const crash = message("Crash: Dialed at main");
    const cases = [
      testCase("a(_:)", "Failed", [argument]),
      testCase("b()", "Failed", [crash]),
      testCase("c()", "Failed"),
      message("The test runner exited"),
    ];
    const run = read(newMachine(), testsJson(cases));
    expect(run.status).toBe(1);
    expect(linesOf(run).slice(0, 4)).toStrictEqual([
      "FAIL S/a(_:) T.swift:7 no good",
      "FAIL S/b() - Crash: Dialed at main",
      "FAIL S/c() - failed with no message",
      "FAIL S/(runner) - The test runner exited",
    ]);
  });

  it("reports a pass on retry as flaky, not failed", () => {
    const attempts = [
      repetition("First Run", "Failed"),
      repetition("Retry 1", "Passed"),
    ];
    const retried = testCase("a()", "Passed", attempts);
    const run = read(newMachine(), testsJson([retried]));
    expect(run.status).toBe(0);
    expect(linesOf(run)[0]).toBe("FLAKY S/a() passed on retry 2");
    expect(run.out).toContain("flaky=1");
  });

  it.each([
    ["a visited and a listed screen", ["closet"], ["feed"], []],
    [
      "a screen neither visited nor listed",
      ["closet"],
      [],
      ["COVERAGE unvisited feed (no entry in a11y-coverage.json)"],
    ],
    [
      "a listed screen that is visited",
      ["closet", "feed"],
      ["feed"],
      ["COVERAGE visited feed (remove its entry from a11y-coverage.json)"],
    ],
  ])("--coverage judges %s", (_, visited, listed, findings) => {
    const machine = newMachine();
    machine.write(
      "repo/ios/Packages/DialedDomain/Sources/DialedDomain/ScreenID.swift",
      "public enum ScreenID: String {\n  /// In case it matters.\n  case closet, feed\n}\n",
    );
    machine.write(
      "repo/ios/UITests/a11y-coverage.json",
      JSON.stringify({
        unvisited: listed.map((screen) => ({ screen, reason: "later" })),
      }),
    );
    const visits = visited.map((screen) => ({
      kind: "visit",
      screen,
      state: "empty",
    }));
    const run = read(machine, PASSING, visits, ["--coverage"]);
    expect(run.status).toBe(findings.length);
    expect(linesOf(run).slice(0, -1)).toStrictEqual(findings);
    expect(read(machine, PASSING, visits).status).toBe(0);
  });

  it("--coverage joins the visits of every bundle, and wants ScreenID", () => {
    const machine = newMachine();
    expect(read(machine, PASSING, [], ["--coverage"]).status).toBe(3);
    machine.write(
      "repo/ios/Packages/DialedDomain/Sources/DialedDomain/ScreenID.swift",
      "  case closet\n  case feed\n",
    );
    machine.write("journeys/b.xcresult/tests.json", PASSING);
    machine.write(
      "journeys/checks/b.jsonl",
      `${JSON.stringify({ kind: "visit", screen: "feed", state: "a" })}\n`,
    );
    const closet = [{ kind: "visit", screen: "closet", state: "a" }];
    const other = path.join(machine.directory, "journeys/b.xcresult");
    expect(read(machine, PASSING, closet, [other, "--coverage"]).status).toBe(
      0,
    );
    expect(read(machine, PASSING, closet, ["--coverage"]).status).toBe(1);
  });

  it("joins what checkScreen found, which fails a run whose tests passed", () => {
    const at = { screen: "closet", state: "empty" };
    const run = read(newMachine(), PASSING, [
      { kind: "coverage", screen: "feed" },
      { kind: "ax5", ...at, id: "x", maxX: 410, width: 402 },
      { kind: "transcript", ...at, diff: "/d.txt" },
      {
        kind: "target",
        ...at,
        type: "button",
        id: "x",
        label: "Add",
        width: 14,
        height: 14,
      },
      {
        kind: "audit",
        ...at,
        type: "contrast",
        description: "Contrast failed",
        label: "Add",
        id: "x",
        shot: "/s.png",
      },
    ]);
    expect(run.status).toBe(1);
    expect(linesOf(run).slice(0, 5)).toStrictEqual([
      'AUDIT closet/empty contrast "Contrast failed" label="Add" id=x shot=/s.png',
      'TARGET closet/empty button id=x label="Add" 14x14',
      "TRANSCRIPT closet/empty mismatch diff=/d.txt",
      "AX5 closet/empty overflow id=x maxX=410 width=402",
      "COVERAGE unvisited feed (no entry in a11y-coverage.json)",
    ]);
    expect(run.out).toContain("audit=1 targets=1 transcripts=1 coverage=1");
  });

  it("prints 20 lines at most and says how many more there are", () => {
    const machine = newMachine();
    const cases = Array.from({ length: 30 }, (_, index) =>
      testCase(`t${String(index)}()`, "Failed"),
    );
    const lines = linesOf(read(machine, testsJson(cases)));
    expect(lines).toHaveLength(20);
    expect(lines[18]).toBe(`… 12 more in ${machine.directory}/out/result.json`);
  });

  it("--json prints result.json, and a bundle it cannot read is an environment failure", () => {
    const machine = newMachine();
    const run = read(machine, PASSING, [], ["--json"]);
    expect(run.out).toBe(
      readFileSync(path.join(machine.directory, "out/result.json"), "utf8"),
    );
    mkdirSync(path.join(machine.directory, "empty.xcresult"));
    for (const args of [
      [],
      ["--nope"],
      ["/none.xcresult"],
      [path.join(machine.directory, "empty.xcresult")],
    ])
      expect(command(machine, "results", args).status).toBe(3);
  });
});

describe("shot and video", () => {
  it("shoots the booted simulator, and puts its appearance and size back", () => {
    const machine = bootedMachine();
    const file = path.join(machine.directory, "a.png");
    const before = machine.calls().length;
    const run = command(machine, "shot", [
      "--appearance",
      "dark",
      "--size",
      "extra-large",
      file,
    ]);
    expect(run.status).toBe(0);
    expect(linesOf(run)[0]).toBe(`SHOT ${file}`);
    expect(existsSync(file)).toBe(true);
    expect(
      machine
        .calls()
        .slice(before)
        .filter((call) => call.includes("simctl ui"))
        .map((call) => call.split(" ").slice(4).join(" ")),
    ).toStrictEqual([
      "appearance",
      "content_size",
      "appearance dark",
      "content_size extra-large",
      "appearance light",
      "content_size large",
    ]);
  });

  it("needs a booted simulator, and options it knows", () => {
    const machine = machineWithLane();
    expect(command(machine, "shot").out).toContain(
      "fix: run ios/scripts/sim boot",
    );
    expect(command(machine, "video", ["start"]).status).toBe(3);
    expect(command(machine, "shot", ["--appearance"]).status).toBe(3);
    expect(command(machine, "video", ["--"]).status).toBe(3);
  });

  it("takes the set: light, dark and the largest text", () => {
    const machine = bootedMachine();
    const before = machine.calls().length;
    const run = command(machine, "shot", ["--set"]);
    expect(run.status).toBe(0);
    const files = linesOf(run)
      .slice(0, -1)
      .map((line) => path.basename(line));
    expect(files).toStrictEqual(["light.png", "dark.png", "largest.png"]);
    expect(
      machine
        .calls()
        .slice(before)
        .filter((call) => /simctl (?:ui|io)/u.test(call))
        .map((call) => call.split(" ").slice(4, 6).join(" "))
        .map((call) => call.replace(/^screenshot .*/u, "screenshot")),
    ).toStrictEqual([
      "appearance",
      "content_size",
      "appearance light",
      "content_size large",
      "screenshot",
      "appearance dark",
      "content_size large",
      "screenshot",
      "appearance light",
      "content_size accessibility-extra-extra-extra-large",
      "screenshot",
      "appearance light",
      "content_size large",
    ]);
    expect(command(machine, "shot", ["--set", "a.png"]).status).toBe(3);
  });

  it("records from start to stop, and finishes the file", () => {
    const machine = bootedMachine();
    expect(command(machine, "video", ["start"]).status).toBe(0);
    expect(command(machine, "video", ["start"]).out).toContain(
      "already recording",
    );
    const run = command(machine, "video", ["stop"]);
    expect(run.status).toBe(0);
    const file = linesOf(run)[0]?.slice("VIDEO ".length) ?? "";
    expect(readFileSync(file, "utf8")).toBe("finished\n");
    expect(command(machine, "video", ["stop"]).out).toContain(
      "nothing is recording",
    );
  });

  it("records a command, and exits with its code", () => {
    const machine = bootedMachine();
    const run = command(machine, "video", ["--", "sh", "-c", "exit 7"]);
    expect(run.status).toBe(7);
    expect(run.out).toMatch(/^VIDEO .*\/video\.mp4$/mu);
    expect(linesOf(run).at(-1)).toContain("RESULT video failed exit=7");
  });

  it("waits for a log that is not there yet, and says nothing of it", () => {
    const machine = bootedMachine();
    machine.flag("late-log", true);
    const run = command(machine, "video", ["--", "true"]);
    expect(run.status).toBe(0);
    expect(run.out).not.toContain("No such file");
    expect(run.out).toMatch(/^VIDEO .*\/video\.mp4$/mu);
  });

  it("fails on a recording too short to show anything", () => {
    const machine = bootedMachine();
    machine.flag("short-video", true);
    const run = command(machine, "video", ["--", "true"]);
    expect(run.status).toBe(3);
    expect(run.out).toContain("is under a second long");
    expect(run.out).not.toContain("VIDEO ");
  });

  it("says so when simctl does not start recording", () => {
    const machine = bootedMachine();
    machine.flag("no-record", true);
    const run = command(machine, "video", ["start"]);
    expect(run.status).toBe(3);
    expect(run.out).toContain("did not start recording");
    expect(readdirSync(path.join(machine.repo, "ios/.derived"))).not.toContain(
      "recording",
    );
  });
});

/**
A lane whose package B changed since main, and whose tests all pass.
*/
function machineWithChange(): Machine {
  const machine = machineWithPackages();
  machine.script(machine.repo, "lane-up", "a");
  machine.write("repo/ios/Packages/B/Sources/B.swift", "");
  machine.write("B.events", PASSING_EVENTS);
  machine.write("bundle/tests.json", PASSING);
  return machine;
}

/**
The commands whose RESULT lines it printed, in order.
*/
function stepsOf(run: Run): readonly string[] {
  return linesOf(run)
    .filter((line) => line.startsWith("RESULT "))
    .map((line) => line.split(" ", 3).slice(1).join(" "));
}

describe("check", () => {
  it("runs preflight, the changed logic tests and the build, in that order", () => {
    const machine = machineWithChange();
    const run = command(machine, "check");
    expect(run.status).toBe(0);
    expect(stepsOf(run)).toStrictEqual([
      "preflight passed",
      "test-logic passed",
      "build passed",
      "check passed",
    ]);
    expect(tested(machine)).toStrictEqual(["B"]);
    expect(testRuns(machine)).toStrictEqual([]);
  });

  it.each([
    "openapi/v1.json",
    "ios/Tools/OpenAPIGenerator/openapi-generator-config.yaml",
    "ios/Packages/DialedAPI/Sources/DialedAPI/Generated/Client.swift",
  ])("holds the API client to its contract when %s changed", (file) => {
    const machine = machineWithChange();
    machine.write("repo/openapi/v1.json", "{}");
    machine.git(machine.repo, "add", "openapi");
    machine.git(machine.repo, "commit", "--quiet", "-m", "a contract");
    machine.git(machine.repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    machine.write("generated/Client.swift", "new");
    machine.write(`repo/${file}`, '{"info": "changed"}');
    const run = command(machine, "check");
    expect(run.status).toBe(1);
    expect(stepsOf(run)).toStrictEqual([
      "preflight passed",
      "regenerate-client failed",
      "check failed",
    ]);
  });

  it("--ui adds the changed screen tests", () => {
    const machine = machineWithChange();
    machine.write("repo/ios/Packages/DialedDesignSystem/a.swift", "");
    const run = command(machine, "check", ["--ui"]);
    expect(run.status).toBe(0);
    expect(stepsOf(run).slice(-2)).toStrictEqual([
      "test-screens passed",
      "check passed",
    ]);
    expect(testRuns(machine)).toHaveLength(1);
  });

  it("stops at a failing test, with its line and exit code", () => {
    const machine = machineWithChange();
    machine.write("B.events", fixture(EVENTS));
    machine.write("B.exit", "1");
    const run = command(machine, "check");
    expect(run.status).toBe(1);
    expect(run.out).toContain("FAIL Bronze/bronze() TierTests.swift:11");
    expect(linesOf(run).at(-1)).toContain("RESULT check failed at=test-logic");
    expect(callsOf(machine, "xcodebuild")).toStrictEqual([]);
  });

  it("stays within 20 lines, and exits with the build's code", () => {
    const machine = machineWithChange();
    const errors = Array.from({ length: 40 }, (_, index) => ({
      message: `error ${String(index)}`,
    }));
    machine.write(
      "bundle/build-results.json",
      JSON.stringify({ status: "failed", errors }),
    );
    machine.write("xcode-exit", "65");
    const run = command(machine, "check");
    expect(run.status).toBe(2);
    expect(run.out).toContain("… more in ");
    expect(stepsOf(run).slice(-2)).toStrictEqual([
      "build failed",
      "check failed",
    ]);
  });

  it("refuses an option it does not know", () => {
    expect(command(newMachine(), "check", ["--all"]).status).toBe(3);
  });
});

describe("the commands that test against the real Worker", () => {
  it("journeys tells the tests where the lane's servers are", () => {
    const machine = machineWithServers();
    machine.write("bundle/tests.json", PASSING);
    expect(command(machine, "journeys").status).toBe(0);
    expect(callsOf(machine, "runner")).toStrictEqual(
      expect.arrayContaining([
        `runner TEST_RUNNER_API_BASE_URL=http://localhost:${String(machine.portBase + 1)}`,
        `runner TEST_RUNNER_SEED_URL=http://127.0.0.1:${String(machine.portBase + 101)}`,
      ]),
    );
  }, 60_000);

  it("journeys fails before a build or a simulator when a server will not start", () => {
    const machine = machineWithServers();
    machine.flag("no-seed", true);
    const run = command(machine, "journeys");
    expect(run.status).toBe(3);
    expect(linesOf(run)).toContain("RESULT journeys failed at=lane-env");
    expect(run.out).toContain("seed: broken");
    expect(run.out).not.toContain("RESULT lane-env");
    expect(callsOf(machine, "xcodebuild")).toStrictEqual([]);
    expect(run.out).not.toContain("SLOT");
  }, 60_000);

  it("journeys warms a Worker that has just started, and only then", () => {
    const machine = machineWithServers();
    machine.write("bundle/tests.json", PASSING);
    const asked = [
      'seed /accounts {"journey":"warm-up"}',
      'seed /seed/following-feed {"userId":"runner-1"}',
    ];
    expect(command(machine, "journeys").status).toBe(0);
    expect(callsOf(machine, "seed")).toStrictEqual(asked);
    expect(command(machine, "journeys").status).toBe(0);
    expect(callsOf(machine, "seed")).toStrictEqual(asked);
    command(machine, "lane-env", ["stop"]);
    expect(command(machine, "journeys").status).toBe(0);
    expect(callsOf(machine, "seed")).toStrictEqual([...asked, ...asked]);
  }, 60_000);

  it.each(["accounts", "seeding"])(
    "journeys stops before a build when the warm-up's %s fails",
    (made) => {
      const machine = machineWithServers();
      machine.flag(`no-${made}`, true);
      const run = command(machine, "journeys");
      expect(run.status).toBe(3);
      expect(linesOf(run)).toContain("RESULT journeys failed at=warm-up");
      expect(run.out).toContain("FAIL seed: the seed that warms the Worker");
      expect(run.out).not.toContain("hush");
      expect(callsOf(machine, "xcodebuild")).toStrictEqual([]);
      expect(run.out).not.toContain("SLOT");
    },
    60_000,
  );

  it("test-api runs DialedAPI's tests with both servers up", () => {
    const machine = machineWithServers();
    machine.write(
      "repo/ios/Packages/DialedAPI/Package.swift",
      "// swift-tools-version: 6.2\n",
    );
    machine.write("repo/ios/Packages/DialedAPI/Tests/T.swift", "");
    machine.write("DialedAPI.events", PASSING_EVENTS);
    const run = command(machine, "test-api");
    expect(run.status).toBe(0);
    expect(linesOf(run).at(-1)).toContain("RESULT test-logic passed tests=1");
    expect(callsOf(machine, "api")).toStrictEqual([
      `api DIALED_API_URL=http://localhost:${String(machine.portBase + 1)} SEED_URL=http://127.0.0.1:${String(machine.portBase + 101)}`,
    ]);
  }, 60_000);

  it("test-api says no lane is up", () => {
    const run = command(newMachine(), "test-api");
    expect(run.status).toBe(3);
    expect(run.out).toContain("fix: run ios/scripts/lane-up <lane>");
    expect(linesOf(run).at(-1)).toBe("RESULT test-api failed at=lane-env");
  });
});

/**
Runs a probe with these steps, in a file of their own.
*/
function probe(machine: Machine, steps: unknown): Run {
  machine.write("steps.json", JSON.stringify(steps));
  const file = path.join(machine.directory, "steps.json");
  return command(machine, "probe", [file]);
}

describe("probe", () => {
  it("runs the steps in the app, and prints each picture", () => {
    const machine = machineWithLane();
    machine.write("bundle/tests.json", PASSING);
    machine.flag("probe-shots", true);
    const run = probe(machine, [{ wait: "closet" }, { check: "open" }]);
    expect(run.status).toBe(0);
    const lines = linesOf(run);
    expect(lines[0]).toMatch(/^SHOT .*\/checks\/open\.png$/u);
    expect(lines.at(-1)).toContain("RESULT probe passed tests=1");
    expect(callsOf(machine, "runner")).toContain(
      `runner TEST_RUNNER_PROBE_STEPS=${machine.directory}/steps.json`,
    );
    expect(
      callsOf(machine, "xcodebuild").find((call) =>
        call.includes("test-without-building"),
      ),
    ).toMatch(/-testPlan Probe$/u);
    // Nothing asked for the real Worker.
    expect(callsOf(machine, "npx")).toStrictEqual([]);
  });

  it("prints the pictures a failed probe took on the way", () => {
    const machine = machineWithLane();
    const why = message("P.swift:1: no");
    const failed = testCase("testProbe()", "Failed", [why]);
    machine.write("bundle/tests.json", testsJson([failed]));
    // The build comes first and passes: only the test run fails.
    command(machine, "build");
    machine.write("xcode-exit", "65");
    machine.flag("probe-shots", true);
    const run = probe(machine, [{ check: "open" }, { tap: "gone" }]);
    expect(run.status).toBe(1);
    expect(run.out).toContain("/checks/open.png");
    expect(linesOf(run).at(-1)).toContain("RESULT probe failed");
  });

  it("starts the servers for a seed step", () => {
    const machine = machineWithServers();
    machine.write("bundle/tests.json", PASSING);
    const run = probe(machine, [{ seed: "full-closet" }, { check: "open" }]);
    expect(run.status).toBe(0);
    expect(callsOf(machine, "runner")).toContain(
      `runner TEST_RUNNER_SEED_URL=http://127.0.0.1:${String(machine.portBase + 101)}`,
    );
  }, 60_000);

  it.each([
    ["it is not a list of steps", {}],
    ["it is not a list of steps", []],
    ["step 1: not an object", ["wait"]],
    ["step 1: every value is a string", [{ wait: 1 }]],
    ["step 1: one action each", [{ wait: "a", tap: "b" }]],
    ["step 1: one action each", [{ text: "a" }]],
    ["step 2: no action press", [{ wait: "a" }, { press: "b" }]],
    ["step 1: text goes with type", [{ type: "a" }]],
    ["step 1: text goes with type", [{ tap: "a", text: "b" }]],
    ["step 1: scroll is up or down", [{ scroll: "left" }]],
    ["step 1: a check is named in lower-case", [{ check: "../a" }]],
    ["step 2: stub or seed goes first", [{ wait: "a" }, { seed: "b" }]],
  ])("says what is wrong with a file before it builds: %s", (wrong, steps) => {
    const machine = machineWithLane();
    const run = probe(machine, steps);
    expect(run.status).toBe(3);
    expect(run.out).toContain(`FAIL steps: ${wrong}`);
    expect(linesOf(run).at(-1)).toBe("RESULT probe failed at=steps");
    expect(callsOf(machine, "xcodebuild")).toStrictEqual([]);
  });

  it("says a file that is not JSON, or not there", () => {
    const machine = machineWithLane();
    machine.write("bad.json", "[{");
    const file = path.join(machine.directory, "bad.json");
    expect(command(machine, "probe", [file]).out).toContain("FAIL steps: ");
    expect(command(machine, "probe", ["gone.json"]).out).toContain(
      "usage: probe <steps.json>",
    );
  });
});
