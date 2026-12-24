/**
 * `ios/scripts/regenerate-client` (design 396, REPO-09), on a throwaway
 * machine (`ios-machine.ts`) whose generator writes what the test says.
 * What the real generator makes of `openapi/v1.json` is CI's to check: the
 * iOS workflow runs `regenerate-client --check`.
 *
 * In the `node` project because it runs a shell.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { newMachine, type Machine } from "./ios-machine";

const GENERATED = "ios/Packages/DialedAPI/Sources/DialedAPI/Generated";

function machineWithContract(): Machine {
  const machine = newMachine();
  machine.write("repo/openapi/v1.json", "{}");
  machine.write("generated/Client.swift", "client");
  machine.write("generated/Types.swift", "types");
  return machine;
}

function clientOf(machine: Machine): readonly string[] {
  return readdirSync(path.join(machine.repo, GENERATED)).toSorted((a, b) =>
    a.localeCompare(b),
  );
}

function commitClient(machine: Machine, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files))
    machine.write(`repo/${GENERATED}/${name}`, text);
}

function regenerate(machine: Machine, ...args: string[]) {
  const run = machine.script(machine.repo, "regenerate-client", ...args);
  // The RESULT line ends with the time taken and the run's folder.
  const lines = run.out
    .trimEnd()
    .split("\n")
    .map((line) => line.replace(/ \d+s dir=.*$/u, ""));
  return { status: run.status, lines };
}

describe("regenerate-client", () => {
  it("replaces the folder with what the generator wrote", () => {
    const machine = machineWithContract();
    commitClient(machine, { "Client.swift": "old", "Gone.swift": "old" });
    expect(regenerate(machine)).toStrictEqual({
      status: 0,
      lines: ["RESULT regenerate-client passed files=2"],
    });
    const folder = path.join(machine.repo, GENERATED);
    expect(clientOf(machine)).toStrictEqual(["Client.swift", "Types.swift"]);
    expect(readFileSync(path.join(folder, "Client.swift"), "utf8")).toBe(
      "client",
    );
  });

  it("builds only the pinned versions, and reads the contract and the config", () => {
    const machine = machineWithContract();
    regenerate(machine);
    const calls = machine.calls();
    expect(calls.find((call) => call.startsWith("swift build"))).toContain(
      "--only-use-versions-from-resolved-file",
    );
    const generated = calls.find((call) => call.startsWith("generator "));
    expect(generated).toContain(`generate ${machine.repo}/openapi/v1.json`);
    expect(generated).toContain(
      "ios/Tools/OpenAPIGenerator/openapi-generator-config.yaml",
    );
  });

  it("fails on a property the client does not have, and leaves the client", () => {
    const machine = machineWithContract();
    commitClient(machine, { "Client.swift": "old" });
    const properties = { id: {}, layer: {} };
    machine.write(
      "repo/openapi/v1.json",
      JSON.stringify({ components: { schemas: { Piece: { properties } } } }),
    );
    machine.write(
      "generated/Types.swift",
      "/// - Remark: Generated from `#/components/schemas/Piece/id`.\n",
    );
    for (const args of [[], ["--check"]]) {
      const run = regenerate(machine, ...args);
      expect(run.status).toBe(1);
      expect(run.lines[0]).toBe(
        "FAIL contract: the generator leaves out #/components/schemas/Piece/layer",
      );
      expect(run.lines[1]).toContain("count=1 fix: spell it another way");
    }
    expect(clientOf(machine)).toStrictEqual(["Client.swift"]);
  });

  it("lets it leave out a property that is always null", () => {
    const machine = machineWithContract();
    commitClient(machine, { "Client.swift": "old" });
    const properties = { movingS: { type: "null" } };
    machine.write(
      "repo/openapi/v1.json",
      JSON.stringify({ components: { schemas: { Run: { properties } } } }),
    );
    machine.write(
      "generate.log",
      'warning: Schema "null" is not supported, reason: "schema type", skipping [context: foundIn=Components.Schemas.Run (#/components/schemas/Run)/movingS]\n',
    );
    expect(regenerate(machine)).toStrictEqual({
      status: 0,
      lines: ["RESULT regenerate-client passed files=2"],
    });
  });

  it("fails on whatever else the generator says it skipped", () => {
    const machine = machineWithContract();
    machine.write(
      "generate.log",
      'warning: Schema "null" is not supported, reason: "schema type", skipping [context: foundIn=Components.Schemas.Run.KitPayload (#/components/schemas/Run/KitPayload)/flag]\n',
    );
    const run = regenerate(machine);
    expect(run.status).toBe(1);
    expect(run.lines[0]).toBe(
      "FAIL contract: the generator leaves out #/components/schemas/Run/KitPayload/flag",
    );
  });

  it("limits the build's jobs when asked", () => {
    const machine = machineWithContract();
    machine.env.SWIFT_BUILD_JOBS = "2";
    regenerate(machine);
    expect(
      machine.calls().find((call) => call.startsWith("swift build")),
    ).toContain("--jobs 2");
  });

  it.each([
    ["the generator does not build", "generator", 3, "generator: it did not"],
    ["the generator refuses the contract", "generate", 1, "the generator re"],
  ])("stops when %s, and leaves the client", (_, stub, status, message) => {
    const machine = machineWithContract();
    commitClient(machine, { "Client.swift": "old" });
    machine.write(`${stub}.log`, "x.swift:1:1: error: broken\n");
    machine.write(`${stub}.exit`, "1");
    const run = regenerate(machine);
    expect(run.status).toBe(status);
    expect(run.lines.join("\n")).toContain("error: broken");
    expect(run.lines.join("\n")).toContain(message);
    const kept = path.join(machine.repo, GENERATED, "Client.swift");
    expect(readFileSync(kept, "utf8")).toBe("old");
  });

  it("does not empty the client when the generator wrote nothing", () => {
    const machine = newMachine();
    machine.write("repo/openapi/v1.json", "{}");
    commitClient(machine, { "Client.swift": "old" });
    expect(regenerate(machine).status).toBe(3);
    expect(existsSync(path.join(machine.repo, GENERATED, "Client.swift"))).toBe(
      true,
    );
  });

  it("fails with no contract, and on an option it does not know", () => {
    const machine = newMachine();
    expect(regenerate(machine).status).toBe(3);
    expect(regenerate(machine, "--force").status).toBe(3);
  });
});

describe("regenerate-client --check", () => {
  it("passes on the generator's own files", () => {
    const machine = machineWithContract();
    commitClient(machine, { "Client.swift": "client", "Types.swift": "types" });
    expect(regenerate(machine, "--check")).toStrictEqual({
      status: 0,
      lines: ["RESULT regenerate-client passed"],
    });
  });

  it("names a stale, a missing and an extra file, and changes none", () => {
    const machine = machineWithContract();
    commitClient(machine, { "Client.swift": "old", "Extra.swift": "mine" });
    const run = regenerate(machine, "--check");
    expect(run.status).toBe(1);
    expect(run.lines.slice(0, 3)).toStrictEqual([
      "FAIL client: Generated/Client.swift is stale",
      "FAIL client: Generated/Extra.swift is not the generator's",
      "FAIL client: Generated/Types.swift is missing",
    ]);
    expect(run.lines.at(-1)).toContain("run ios/scripts/regenerate-client");
    expect(clientOf(machine)).toStrictEqual(["Client.swift", "Extra.swift"]);
  });

  it("fails when no client is committed", () => {
    expect(regenerate(machineWithContract(), "--check").status).toBe(1);
  });
});
