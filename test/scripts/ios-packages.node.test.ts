/**
 * The shared copy of Sentry's unpacked frameworks (design 419):
 * `ios/scripts/lib/packages.sh`, sourced by `build`. The folders and the
 * shell are real. `cp -c`, a copy-on-write clone, is macOS's own, so a stub
 * drops the flag for CI's Linux runner.
 *
 * In the `node` project because it runs a shell.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it, onTestFinished } from "vitest";

import { withoutGitEnv } from "./git-env";

const HELPER = path.resolve("ios/scripts/lib/packages.sh");
const CP = `#!/bin/sh
[ "$1" = -Rc ] && shift && set -- -R "$@"
exec /bin/cp "$@"
`;

interface Machine {
  readonly shared: string;
  readonly folder: (worktree: string) => string;
  readonly run: (worktree: string, command: string) => void;
}

function machine(): Machine {
  const root = mkdtempSync(path.join(tmpdir(), "ios-packages-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const pin = path.join(root, "ios/Packages/DialedCrashReporting");
  const bin = path.join(root, "bin");
  mkdirSync(pin, { recursive: true });
  mkdirSync(bin);
  writeFileSync(path.join(pin, "Package.resolved"), "sentry 1");
  writeFileSync(path.join(bin, "cp"), CP);
  chmodSync(path.join(bin, "cp"), 0o755);
  const shared = path.join(root, "shared");
  return {
    shared,
    folder: (worktree) => path.join(root, worktree, "SourcePackages"),
    run: (worktree, command) => {
      const script = `PATH="${bin}:$PATH"; . "${HELPER}"; ${command}`;
      const ran = spawnSync("/bin/sh", ["-uc", script], {
        encoding: "utf8",
        env: {
          ...withoutGitEnv(process.env),
          IOS_DIR: path.join(root, "ios"),
          DERIVED: path.join(root, worktree),
          DIALED_SHARED_PACKAGES: shared,
        },
        timeout: 10_000,
        killSignal: "SIGKILL",
      });
      expect(ran.stderr).toBe("");
      expect(ran.status).toBe(0);
    },
  };
}

/**
A build's package folder, holding the frameworks with these checksums.
*/
function unpack(folder: string, sums: readonly string[]): void {
  mkdirSync(path.join(folder, "artifacts"), { recursive: true });
  const artifacts = sums.map((checksum) => ({
    path: `${folder}/artifacts/${checksum}`,
    source: { checksum },
  }));
  writeFileSync(
    path.join(folder, "workspace-state.json"),
    JSON.stringify({ object: { artifacts } }, undefined, 2),
  );
}

function stateOf(folder: string): string {
  return readFileSync(path.join(folder, "workspace-state.json"), "utf8");
}

function kept(shared: string): string {
  const [name = ""] = readdirSync(shared);
  return path.join(shared, name);
}

it("keeps the first build's folder, and starts a new worktree from it", () => {
  const { shared, folder, run } = machine();
  unpack(folder("a"), ["one", "two"]);
  run("a", "packages_keep");
  run("b", "packages_seed");
  const state = stateOf(folder("b"));
  const copy = kept(shared);
  expect(state).toContain(`"${copy}/artifacts/one"`);
  expect(state).not.toContain(folder("a"));
  const beside = path.dirname(folder("b"));
  expect(readdirSync(beside)).toStrictEqual(["SourcePackages"]);
});

it("replaces a folder from before Sentry was added", () => {
  const { folder, run } = machine();
  unpack(folder("a"), ["one", "two"]);
  run("a", "packages_keep");
  unpack(folder("b"), []);
  run("b", "packages_seed");
  expect(stateOf(folder("b"))).toContain("/artifacts/two");
});

it("starts again after a build that was stopped half way", () => {
  const { folder, run } = machine();
  unpack(folder("a"), ["one"]);
  run("a", "packages_keep");
  mkdirSync(`${folder("b")}.seed`, { recursive: true });
  run("b", "packages_seed");
  const beside = path.dirname(folder("b"));
  expect(readdirSync(beside)).toStrictEqual(["SourcePackages"]);
});

it("leaves a folder that has every framework, and others of its own", () => {
  const { folder, run } = machine();
  unpack(folder("a"), ["one"]);
  run("a", "packages_keep");
  unpack(folder("b"), ["one", "other"]);
  const before = stateOf(folder("b"));
  run("b", "packages_seed");
  expect(stateOf(folder("b"))).toBe(before);
});

it("does nothing with no shared copy, and keeps no folder without frameworks", () => {
  const { shared, folder, run } = machine();
  run("a", "packages_seed");
  expect(existsSync(folder("a"))).toBe(false);
  unpack(folder("a"), []);
  run("a", "packages_keep");
  expect(existsSync(shared)).toBe(false);
});

it("never replaces the shared copy", () => {
  const { shared, folder, run } = machine();
  unpack(folder("a"), ["one"]);
  run("a", "packages_keep");
  const before = stateOf(kept(shared));
  unpack(folder("b"), ["one", "other"]);
  run("b", "packages_keep");
  expect(readdirSync(shared)).toHaveLength(1);
  expect(stateOf(kept(shared))).toBe(before);
});
