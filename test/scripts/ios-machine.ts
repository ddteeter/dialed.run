/**
 * A throwaway machine for the iOS lane scripts (design 388): a home
 * folder, a git repo holding the scripts as they are in this tree, and
 * stubs first on PATH for what CI's Linux runner lacks or a test must not
 * touch. The stub `xcrun` keeps its simulators in a file; preflight passes
 * or fails as the test says; the stub `npx` serves `/v1/meta` in place of
 * the dev server. Locks, processes, signals and git are real.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { onTestFinished } from "vitest";
import { z } from "zod";

import { withoutGitEnv } from "./git-env";

const GIT = "/usr/bin/git";

/**
 * `simctl`'s four calls the scripts make. A device named in `stuck` cannot
 * be deleted.
 */
const XCRUN = `#!/bin/sh
state="$MACHINE/devices.json"
echo "xcrun $*" >>"$MACHINE/calls"
case "$1 $2" in
"simctl list") cat "$state" ;;
"simctl create")
  [ ! -e "$MACHINE/no-create" ] || exit 1
  udid="UDID-$(wc -l <"$MACHINE/calls" | tr -d ' ')"
  jq --arg u "$udid" --arg name "$3" '.devices.ios += [{udid: $u, name: ($name)}]' "$state" >"$state.new"
  mv "$state.new" "$state"
  echo "$udid" ;;
"simctl shutdown") exit 1 ;;
"simctl delete")
  [ ! -e "$MACHINE/no-delete" ] || exit 1
  jq --arg u "$3" '.devices[] |= map(select(.udid != $u))' "$state" >"$state.new"
  mv "$state.new" "$state" ;;
*) echo "unexpected: xcrun $*" >&2; exit 64 ;;
esac
`;

/**
 * `wrangler` records its call. `vite` becomes a server on the port it was
 * given, with a child of its own as vite has workerd, unless the test asks
 * for one that exits.
 */
const NPX = `#!/bin/sh
echo "npx $*" >>"$MACHINE/calls"
case "$2" in
wrangler) [ ! -e "$MACHINE/no-migrate" ] ;;
vite)
  if [ -e "$MACHINE/no-serve" ]; then echo "vite: broken"; exit 1; fi
  echo "env CLOUDFLARE_ENV=$CLOUDFLARE_ENV" >>"$MACHINE/calls"
  sleep 300 &
  echo $! >"$MACHINE/grandchild"
  exec "$NODE" "$MACHINE/server.cjs" "$5" ;;
esac
`;

const SERVER = `
require("node:http")
  .createServer((request, response) => {
    response.statusCode = request.url === "/v1/meta" ? 200 : 404;
    response.end();
  })
  .listen(Number(process.argv[2]));
`;

const PREFLIGHT = `#!/bin/sh
echo preflight >>"$MACHINE/calls"
[ ! -e "$MACHINE/no-preflight" ] || { echo "FAIL xcode: a stub"; exit 3; }
`;

/**
 * macOS has `lockf` and Linux has `flock`; both take the same kernel lock
 * on an open descriptor.
 */
const LOCKF = `#!/bin/sh
exec /usr/bin/flock -E 75 -w "$3" "$4"
`;

const deviceSchema = z.object({ udid: z.string(), name: z.string() });
const devicesSchema = z.object({
  devices: z.record(z.string(), deviceSchema.array()),
});

export interface Run {
  readonly status: number | null;
  readonly out: string;
}

export interface Machine {
  /**
  The folder everything is in; its flag files turn a stub's failure on.
  */
  readonly directory: string;
  /**
  The primary checkout.
  */
  readonly repo: string;
  readonly env: NodeJS.ProcessEnv;
  readonly run: (command: string, args?: readonly string[]) => Run;
  readonly git: (cwd: string, ...args: readonly string[]) => string;
  readonly addWorktree: (branch: string) => string;
  readonly devices: () => readonly string[];
  readonly addDevice: (name: string) => void;
  readonly calls: () => readonly string[];
  readonly flag: (name: string, isOn: boolean) => void;
  /**
  Runs one of `ios/scripts` in the worktree `tree`.
  */
  readonly script: (tree: string, name: string, ...args: string[]) => Run;
}

function executable(file: string, text: string): void {
  writeFileSync(file, text);
  chmodSync(file, 0o755);
}

/**
The scripts under test, committed to a new repo with a stub preflight.
*/
function fillRepo(repo: string): void {
  mkdirSync(path.join(repo, "scripts"), { recursive: true });
  cpSync("ios/scripts", path.join(repo, "ios/scripts"), { recursive: true });
  cpSync("ios/toolchain.env", path.join(repo, "ios/toolchain.env"));
  cpSync(
    "scripts/worktrees-prune.sh",
    path.join(repo, "scripts/worktrees-prune.sh"),
  );
  executable(path.join(repo, "ios/scripts/preflight"), PREFLIGHT);
  writeFileSync(
    path.join(repo, ".gitignore"),
    "ios/.derived/\n.dev.vars*\n!.dev.vars.example\nnode_modules/\n",
  );
  writeFileSync(
    path.join(repo, ".dev.vars.example"),
    "BETTER_AUTH_SECRET=a-placeholder\nBETTER_AUTH_URL=http://localhost:3000\n",
  );
}

/**
A machine for the running test. When it ends, its Workers are stopped and it is deleted.
*/
export function newMachine(): Machine {
  const prefix = path.join(tmpdir(), "ios-machine-");
  const directory = realpathSync(mkdtempSync(prefix));
  const repo = path.join(directory, "repo");
  const bin = path.join(directory, "bin");
  const state = path.join(directory, "devices.json");
  const callLog = path.join(directory, "calls");
  mkdirSync(bin);
  mkdirSync(path.join(directory, "home"));
  executable(path.join(bin, "xcrun"), XCRUN);
  executable(path.join(bin, "npx"), NPX);
  if (!existsSync("/usr/bin/lockf")) executable(path.join(bin, "lockf"), LOCKF);
  writeFileSync(path.join(directory, "server.cjs"), SERVER);
  writeFileSync(callLog, "");
  writeFileSync(state, JSON.stringify({ devices: { ios: [] } }));
  fillRepo(repo);

  const env = {
    ...withoutGitEnv(process.env),
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    HOME: path.join(directory, "home"),
    MACHINE: directory,
    NODE: process.execPath,
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.test",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.test",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const run = (command: string, args: readonly string[] = []): Run => {
    const child = spawnSync("/bin/sh", [command, ...args], {
      cwd: repo,
      encoding: "utf8",
      env,
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    return { status: child.status, out: `${child.stdout}${child.stderr}` };
  };
  const script = (tree: string, name: string, ...args: string[]): Run =>
    run(path.join(tree, "ios/scripts", name), args);
  const git = (cwd: string, ...args: readonly string[]): string => {
    const child = spawnSync(GIT, args, {
      cwd,
      encoding: "utf8",
      env,
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    if (child.status !== 0)
      throw new Error(`git ${args.join(" ")}: ${child.stderr}`);
    return child.stdout.trim();
  };
  const readDevices = () =>
    devicesSchema.parse(JSON.parse(readFileSync(state, "utf8"))).devices;

  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "-m", "the scripts");

  onTestFinished(() => {
    const trees = git(repo, "worktree", "list", "--porcelain")
      .split("\n")
      .filter((line) => line.startsWith("worktree "));
    for (const tree of trees)
      script(tree.slice("worktree ".length), "lane-env", "stop");
    rmSync(directory, { recursive: true, force: true });
  });

  return {
    directory,
    repo,
    env,
    run,
    script,
    git,
    addWorktree: (branch) => {
      const tree = path.join(directory, "trees", branch);
      git(repo, "worktree", "add", "--quiet", "-b", branch, tree);
      return tree;
    },
    devices: () =>
      Object.values(readDevices())
        .flat()
        .map((device) => device.name),
    addDevice: (name) => {
      const devices = readDevices();
      const ios = [...(devices.ios ?? []), { udid: `UDID-${name}`, name }];
      writeFileSync(state, JSON.stringify({ devices: { ...devices, ios } }));
    },
    calls: () => readFileSync(callLog, "utf8").split("\n").filter(Boolean),
    flag: (name, isOn) => {
      const file = path.join(directory, name);
      if (isOn) appendFileSync(file, "");
      else rmSync(file, { force: true });
    },
  };
}
