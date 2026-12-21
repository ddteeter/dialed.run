/**
 * **Every synchronous child call under `test/` and `scripts/` is
 * bounded** (#2069): `spawnSync`, `execFileSync` and `execSync` pass a
 * `timeout` and a `killSignal` in an options literal.
 *
 * A synchronous call blocks the event loop, so Vitest's test timeout
 * cannot fire while it waits: a child that never exits holds the test
 * run, and the push gate's lock with it. On 2026-12-21 a stub `gh`'s
 * `jq` did so for over 40 minutes. With a `timeout` the call fails
 * instead, naming the command.
 *
 * `scripts/sync-child-timeouts.ts` adds what is missing; run it
 * (`npx tsx scripts/sync-child-timeouts.ts`) rather than bounding a call
 * by hand. It reads the calls through `scripts/sync-child-timeouts/calls.ts`,
 * as this test does, so the two cannot disagree.
 *
 * Code held in a string and written out to run (the stub `gh` in
 * `test/scripts/workflow-step.ts`) is not read here; that stub's own
 * `jq` call is bounded by hand.
 *
 * In the `node` project because it reads the tree from disk.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { syncChildCalls } from "../../scripts/sync-child-timeouts/calls";

const ROOTS = ["test", "scripts"];
const SOURCE = /\.[cm]?tsx?$/u;

function sources(): string[] {
  return ROOTS.flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((name) => SOURCE.test(name))
      .map((name) => path.join(root, name)),
  );
}

describe("synchronous child calls", () => {
  it("bounds every one under test/ and scripts/ with a timeout and a kill signal", () => {
    const unbounded = sources().flatMap((file) =>
      syncChildCalls(file, readFileSync(file, "utf8"))
        .filter((call) => call.missing.length > 0)
        .map(
          (call) =>
            `${file}:${String(call.line)} ${call.callee}(${call.command}) lacks ${call.missing.join(", ")}`,
        ),
    );
    expect(unbounded).toEqual([]);
  });

  it("finds the calls it pins (a reader that finds none passes vacuously)", () => {
    const calls = syncChildCalls(
      "test/scripts/workflow-step.ts",
      readFileSync("test/scripts/workflow-step.ts", "utf8"),
    );
    expect(calls.map((call) => call.command)).toEqual(['"/bin/bash"']);
  });
});

const read = (text: string) =>
  syncChildCalls("example.ts", text).map(({ callee, options, missing }) => ({
    callee,
    options: options.kind,
    missing,
  }));

describe("reading a call's options", () => {
  it("reads execSync's options as its second argument", () => {
    expect(
      read('execSync("ls", { timeout: 1, killSignal: "SIGKILL" });'),
    ).toEqual([{ callee: "execSync", options: "literal", missing: [] }]);
    expect(read('execSync("ls");')).toEqual([
      {
        callee: "execSync",
        options: "absent",
        missing: ["timeout", "killSignal"],
      },
    ]);
  });

  it("reads spawnSync's and execFileSync's after their arguments, or in their place", () => {
    expect(
      read(
        'spawnSync("ls", ["-l"], { timeout: 1 }); execFileSync("ls", { killSignal: "SIGKILL" });',
      ),
    ).toEqual([
      { callee: "spawnSync", options: "literal", missing: ["killSignal"] },
      { callee: "execFileSync", options: "literal", missing: ["timeout"] },
    ]);
    expect(read('child.execFileSync("ls", ["-l"]);')).toEqual([
      {
        callee: "execFileSync",
        options: "absent",
        missing: ["timeout", "killSignal"],
      },
    ]);
  });

  it("counts shorthand properties, and leaves options it cannot read unbounded", () => {
    expect(
      read(
        'const timeout = 1, killSignal = "SIGKILL"; spawnSync("ls", [], { timeout, killSignal });',
      ),
    ).toEqual([{ callee: "spawnSync", options: "literal", missing: [] }]);
    expect(read('spawnSync("ls", [], options);')).toEqual([
      {
        callee: "spawnSync",
        options: "opaque",
        missing: ["timeout", "killSignal"],
      },
    ]);
  });

  it("ignores asynchronous calls and code held in strings", () => {
    expect(
      read('spawn("ls"); execFile("ls"); const s = "spawnSync(\\"gh\\")";'),
    ).toEqual([]);
  });
});
