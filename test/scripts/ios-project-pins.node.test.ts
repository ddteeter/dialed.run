/**
 * `ios/scripts/project-pins`: the versions the app is built with, written into
 * the generated project (design 419, #1959). In the `node` project because it
 * runs a script.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";

import { withoutGitEnv } from "./git-env";

const SCRIPT = "scripts/project-pins";
const WRITTEN =
  "Dialed.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved";

const stateSchema = z.object({ version: z.string() });
const pinSchema = z.object({ identity: z.string(), state: stateSchema });
const resolvedSchema = z.object({
  pins: pinSchema.array(),
  version: z.number(),
});

function run(cwd: string, command: string, ...args: readonly string[]) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: withoutGitEnv(process.env),
    timeout: 10_000,
    killSignal: "SIGKILL",
  });
}

/**
 * An `ios` folder with these packages' pins committed.
 */
function iosFolder(
  committed: Readonly<Record<string, Readonly<Record<string, string>>>>,
): string {
  const ios = mkdtempSync(path.join(tmpdir(), "ios-pins-"));
  onTestFinished(() => {
    rmSync(ios, { recursive: true });
  });
  for (const file of [SCRIPT, "scripts/lib/toolchain.sh", "toolchain.env"])
    cpSync(path.join("ios", file), path.join(ios, file));
  for (const [name, pins] of Object.entries(committed)) pin(ios, name, pins);
  expect(run(ios, "git", "init", "--quiet").status).toBe(0);
  expect(run(ios, "git", "add", "--all").status).toBe(0);
  return ios;
}

function pin(
  ios: string,
  name: string,
  pins: Readonly<Record<string, string>>,
): void {
  const folder = path.join(ios, "Packages", name);
  mkdirSync(folder, { recursive: true });
  const states = Object.entries(pins).map(([identity, version]) => ({
    identity,
    state: { version },
  }));
  const text = JSON.stringify({ originHash: name, pins: states, version: 3 });
  writeFileSync(path.join(folder, "Package.resolved"), text);
}

function written(ios: string): readonly string[] {
  const text = readFileSync(path.join(ios, WRITTEN), "utf8");
  const file = resolvedSchema.parse(JSON.parse(text));
  expect(file.version).toBe(3);
  return file.pins.map((each) => `${each.identity} ${each.state.version}`);
}

describe("project-pins", () => {
  it("is what XcodeGen runs once it has written the project", () => {
    expect(readFileSync("ios/project.yml", "utf8")).toMatch(
      /^ {2}postGenCommand: scripts\/project-pins$/mu,
    );
  });

  it("writes the pins of every committed file, each once", () => {
    const ios = iosFolder({
      Dependencies: { grdb: "7.0.0", runtime: "1.8.0" },
      Crash: { sentry: "9.37.1", grdb: "7.0.0" },
      "Features/Deep": { deep: "1.0.0" },
    });
    pin(ios, "Local", { stray: "0.0.1" });
    const result = run(ios, path.join(ios, SCRIPT));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(written(ios)).toStrictEqual([
      "deep 1.0.0",
      "grdb 7.0.0",
      "runtime 1.8.0",
      "sentry 9.37.1",
    ]);
  });

  it("refuses two versions of one package, and leaves what was there", () => {
    const ios = iosFolder({ A: { grdb: "7.0.0" } });
    expect(run(ios, path.join(ios, SCRIPT)).status).toBe(0);
    pin(ios, "B", { grdb: "7.1.0" });
    run(ios, "git", "add", "--all");
    const result = run(ios, path.join(ios, SCRIPT));
    expect(result.stderr).toContain("FAIL pins: two versions of grdb");
    expect(result.status).not.toBe(0);
    expect(written(ios)).toStrictEqual(["grdb 7.0.0"]);
  });

  it("refuses when nothing is committed", () => {
    const ios = iosFolder({});
    const result = run(ios, path.join(ios, SCRIPT));
    expect(result.stderr).toContain("FAIL pins: no Package.resolved");
    expect(result.status).toBe(1);
  });
});
