/**
 * **Every third-party Swift package is one the owner approved, at that
 * version** (D-259; design 396, REPO-09). The Swift gate holds the packages
 * under `ios/Packages/` to the stack's `allowlist`. `ios/Tools/` is outside
 * its packages, so this holds the tools there to the same list: each
 * `Package.resolved` pin, and each requirement in a manifest, which is
 * `exact:`. The app builds with the pins in `Packages/Dependencies`, which
 * XcodeGen copies into the project it writes.
 *
 * In the `node` project because it reads the files from disk.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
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

import { swiftFiles } from "./ios-source";
import { withoutComments } from "./source-text";

const TOOLS = "ios/Tools";
const CONFIG = "guardrails.config.json";

const allowanceSchema = z.object({
  identity: z.string(),
  version: z.string(),
});
const stackSchema = z.object({
  pack: z.string(),
  allowlist: allowanceSchema.array().optional(),
});
const configSchema = z.object({ stacks: stackSchema.array() });

const stateSchema = z.object({ version: z.string().optional() });
const pinSchema = z.object({ identity: z.string(), state: stateSchema });
const resolvedSchema = z.object({ pins: pinSchema.array() });

type Allowed = ReadonlyMap<string, string>;

function allowedBy(config: string): Allowed {
  const { stacks } = configSchema.parse(JSON.parse(config));
  return new Map(
    stacks
      .flatMap((stack) => stack.allowlist ?? [])
      .map((entry) => [entry.identity, entry.version]),
  );
}

function pinProblems(resolved: string, allowed: Allowed): readonly string[] {
  return resolvedSchema
    .parse(JSON.parse(resolved))
    .pins.filter(
      (pin) =>
        pin.state.version === undefined ||
        allowed.get(pin.identity) !== pin.state.version,
    )
    .map(
      (pin) =>
        `${pin.identity} is pinned at ${String(pin.state.version)}, and the allowlist says ${String(allowed.get(pin.identity))}`,
    );
}

/**
Each remote requirement that is not `exact:` at the approved version.
*/
function requirementProblems(
  manifest: string,
  allowed: Allowed,
): readonly string[] {
  const requirements = withoutComments(manifest).matchAll(
    /\.package\(\s*url:\s*"[^"]*\/([^"/]+)"\s*,([^)]*)\)/gu,
  );
  return Array.from(requirements, (match) => ({
    identity: (match[1] ?? "").replace(/\.git$/u, "").toLowerCase(),
    exact: /^\s*exact:\s*"([^"]+)"\s*$/u.exec(match[2] ?? "")?.[1],
  }))
    .filter(
      ({ identity, exact }) =>
        exact === undefined || allowed.get(identity) !== exact,
    )
    .map(
      ({ identity }) => `${identity} is not required at its approved version`,
    );
}

describe("the rules themselves", () => {
  const allowed = new Map([["yams", "6.3.0"]]);

  it("reads the allowlist of whichever stack has one", () => {
    const entry = { identity: "yams", version: "6.3.0", via: "a" };
    const config = {
      stacks: [{ pack: "a" }, { pack: "b", allowlist: [entry] }],
    };
    expect(allowedBy(JSON.stringify(config))).toStrictEqual(allowed);
  });

  it.each([
    [{ version: "6.3.0" }, []],
    [
      { version: "6.4.1" },
      ["yams is pinned at 6.4.1, and the allowlist says 6.3.0"],
    ],
    [
      { branch: "main" },
      ["yams is pinned at undefined, and the allowlist says 6.3.0"],
    ],
  ])("holds a pin of %j to the list", (state, problems) => {
    const resolved = JSON.stringify({ pins: [{ identity: "yams", state }] });
    expect(pinProblems(resolved, allowed)).toStrictEqual(problems);
  });

  it("refuses a pin the list does not have", () => {
    const pin = { identity: "other", state: { version: "1.0.0" } };
    expect(pinProblems(JSON.stringify({ pins: [pin] }), allowed)).toStrictEqual(
      ["other is pinned at 1.0.0, and the allowlist says undefined"],
    );
  });

  it.each([
    ['exact: "6.3.0"', 0],
    ['exact: "6.4.1"', 1],
    ['from: "6.3.0"', 1],
    ['branch: "main"', 1],
  ])("reads a requirement of %s", (requirement, count) => {
    const manifest = `.package(url: "https://github.com/jpsim/Yams.git", ${requirement})`;
    expect(requirementProblems(manifest, allowed)).toHaveLength(count);
  });
});

describe("ios/Tools", () => {
  const allowed = allowedBy(readFileSync(CONFIG, "utf8"));
  const manifests = swiftFiles(TOOLS).filter(
    (file) => path.basename(file.path) === "Package.swift",
  );

  it("has the generator, on a list that is not empty", () => {
    expect(manifests.map((file) => file.path)).toContain(
      `${TOOLS}/OpenAPIGenerator/Package.swift`,
    );
    expect(allowed.size).toBeGreaterThan(0);
  });

  it("requires each package at its approved version", () => {
    expect(
      manifests.flatMap((file) => requirementProblems(file.text, allowed)),
    ).toStrictEqual([]);
  });

  it("commits what they resolve to, all of it approved", () => {
    const resolved = manifests.map((file) =>
      path.join(path.dirname(file.path), "Package.resolved"),
    );
    expect(resolved.filter((file) => !existsSync(file))).toStrictEqual([]);
    expect(
      resolved.flatMap((file) =>
        pinProblems(readFileSync(file, "utf8"), allowed),
      ),
    ).toStrictEqual([]);
  });
});

describe("the generated project", () => {
  it("is given the committed pins, and fails without them", () => {
    const command = /^ {2}postGenCommand: (.+)$/mu.exec(
      readFileSync("ios/project.yml", "utf8"),
    )?.[1];
    const ios = mkdtempSync(path.join(tmpdir(), "ios-pins-"));
    onTestFinished(() => {
      rmSync(ios, { recursive: true });
    });
    const generate = () =>
      execFileSync("/bin/sh", ["-c", command ?? "exit 9"], {
        cwd: ios,
        stdio: "pipe",
        timeout: 10_000,
        killSignal: "SIGKILL",
      });
    expect(generate).toThrow("Package.resolved");

    const pins = path.join(ios, "Packages/Dependencies");
    mkdirSync(pins, { recursive: true });
    writeFileSync(path.join(pins, "Package.resolved"), "the pins");
    generate();
    const swiftpm = "project.xcworkspace/xcshareddata/swiftpm";
    expect(
      readFileSync(
        path.join(ios, "Dialed.xcodeproj", swiftpm, "Package.resolved"),
        "utf8",
      ),
    ).toBe("the pins");
  });
});
