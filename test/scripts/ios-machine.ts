/**
 * A throwaway machine for the iOS lane scripts (design 388): a home
 * folder, a git repo holding the scripts as they are in this tree, and
 * stubs first on PATH for what CI's Linux runner lacks or a test must not
 * touch. The stub `xcrun` keeps its simulators in a file; preflight passes
 * or fails as the test says; the stub `npx` serves `/v1/meta` in place of
 * the dev server. Locks, processes, signals and git are real.
 */
import { spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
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
 * The `simctl` and `xcresulttool` calls the scripts make. A simulator is
 * created shut down, and shutting down one that is not booted fails, as
 * simctl's does. Whether its screen is read is the 1 or 0 in `reading`, and
 * no file is a setting never made. A result bundle is a folder holding the
 * JSON the real tool prints for it.
 */
const XCRUN = `#!/bin/sh
state="$MACHINE/devices.json"
echo "xcrun $*" >>"$MACHINE/calls"
change() { jq "$@" "$state" >"$state.new" && mv "$state.new" "$state"; }
set_state() { change --arg u "$1" --arg s "$2" '(.devices[][] | select(.udid == $u)).state = $s'; }
state_of() { jq -r --arg u "$1" '.devices[][] | select(.udid == $u) | .state' "$state"; }
case "$1 $2" in
"simctl list") cat "$state" ;;
"simctl create")
  [ ! -e "$MACHINE/no-create" ] || exit 1
  udid="UDID-$(wc -l <"$MACHINE/calls" | tr -d ' ')"
  change --arg u "$udid" --arg n "$3" --arg r "$5" '.devices[$r] += [{udid: $u, name: ($n), state: "Shutdown"}]'
  echo "$udid" ;;
"simctl boot") [ ! -e "$MACHINE/no-boot" ] && set_state "$3" Booted ;;
"simctl shutdown") [ "$(state_of "$3")" = Booted ] && set_state "$3" Shutdown ;;
"simctl delete")
  [ ! -e "$MACHINE/no-delete" ] || exit 1
  change --arg u "$3" '.devices[] |= map(select(.udid != $u))' ;;
"simctl bootstatus" | "simctl erase" | "simctl privacy") ;;
"simctl spawn")
  [ "$(state_of "$3")" = Booted ] || exit 1
  case "$4 $5 $6 $7 $8" in
  "log stream "*) echo $$ >"$MACHINE/recorder"; exec sleep 300 ;;
  "defaults read com.apple.Accessibility ApplicationAccessibilityEnabled ") cat "$MACHINE/reading" ;;
  "defaults delete com.apple.Accessibility ApplicationAccessibilityEnabled ") rm "$MACHINE/reading" ;;
  "defaults write com.apple.Accessibility ApplicationAccessibilityEnabled -bool")
    [ ! -e "$MACHINE/no-reading" ] || exit 1
    case "$9" in true) echo 1 ;; false) echo 0 ;; *) exit 64 ;; esac >"$MACHINE/reading" ;;
  *) echo "unexpected: xcrun $*" >&2; exit 64 ;;
  esac ;;
"simctl ui")
  [ "$#" -eq 5 ] || case "$4" in appearance) echo light ;; *) echo large ;; esac ;;
"simctl io")
  for last; do :; done
  case "$4" in
  screenshot) echo png >"$last" ;;
  recordVideo)
    [ ! -e "$MACHINE/no-record" ] || exit 1
    trap 'echo finished >"$last"; exit 0' INT
    if [ -e "$MACHINE/late-log" ]; then
      log="$(dirname "$last")/simctl.log"
      rm "$log"
      sleep 0.3
      echo "Recording started" >"$log"
    else
      echo "Recording started" >&2
    fi
    while :; do sleep 0.05; done ;;
  esac ;;
"xcresulttool get") cat "$6/$4.json" 2>/dev/null || cat "$5/$3.json" ;;
"xcresulttool export") mkdir -p "$7" ;;
*) echo "unexpected: xcrun $*" >&2; exit 64 ;;
esac
`;

/**
 * macOS's own reader of a recording's length.
 */
const AVMEDIAINFO = `#!/bin/sh
echo "Asset: $1"
if [ -e "$MACHINE/short-video" ]; then echo "Duration: 0.070 seconds (42/600)"; else echo "Duration: 12.197 seconds (7318/600)"; fi
echo "	Duration: 99.000 seconds"
`;

/**
 * Answers `-version` with the pinned Xcode. Any other call leaves a result
 * bundle holding what the test put in `bundle/`, prints `xcode-log`, and
 * exits with the number in `xcode-exit`. The app it builds has the Debug-only
 * keys, or the plist in `built-plist`. It records the test runner's
 * environment, and whether the simulator's screen is read. With `stops-run`
 * it stops the script that called it, once the touches are being recorded.
 */
const XCODEBUILD = `#!/bin/sh
if [ "$1" = -version ]; then echo "Xcode $XCODE_VERSION"; exit 0; fi
echo "xcodebuild $*" >>"$MACHINE/calls"
env | sed -n 's/^TEST_RUNNER_/runner &/p' | sort >>"$MACHINE/calls"
echo "reading $(cat "$MACHINE/reading" 2>/dev/null || echo unset)" >>"$MACHINE/calls"
while [ "$#" -gt 0 ]; do
  [ "$1" != -resultBundlePath ] || bundle=$2
  shift
done
cat "$MACHINE/xcode-log" 2>/dev/null
if [ -e "$MACHINE/stops-run" ]; then
  while [ ! -s "$MACHINE/recorder" ]; do sleep 0.05; done
  kill -TERM "$PPID"
fi
[ ! -d "$MACHINE/bundle" ] || cp -R "$MACHINE/bundle" "$bundle"
app="$IOS_DIR/.derived/dd/Build/Products/Debug-iphonesimulator/Dialed.app"
mkdir -p "$app"
cat "$MACHINE/built-plist" >"$app/Info.plist" 2>/dev/null || cp "$IOS_DIR/Config/Debug-Info.plist" "$app/Info.plist"
# The picture a probe's "open" check takes.
if [ -e "$MACHINE/probe-shots" ] && [ -n "\${TEST_RUNNER_DIALED_CHECKS_DIR:-}" ]; then
  echo "SHOT $TEST_RUNNER_DIALED_CHECKS_DIR/open.png" >"$TEST_RUNNER_DIALED_CHECKS_DIR/probe.txt"
fi
exit "$(cat "$MACHINE/xcode-exit" 2>/dev/null || echo 0)"
`;

/**
 * `swift test` in a package: writes the test's `<package>.events` as the
 * event stream, prints its `<package>.log`, and exits with the number in its
 * `<package>.exit`.
 *
 * `swift build` is the client generator's: it prints `generator.log` and
 * exits with `generator.exit`, and the tool it built is `GENERATOR`.
 */
const SWIFT = `#!/bin/sh
if [ "$1" = build ]; then
  case "$*" in *--show-bin-path*) echo "$MACHINE/generator"; exit 0 ;; esac
  echo "swift $*" >>"$MACHINE/calls"
  cat "$MACHINE/generator.log" 2>/dev/null
  exit "$(cat "$MACHINE/generator.exit" 2>/dev/null || echo 0)"
fi
name=$(basename "$PWD")
echo "swift $1 $name PLANT_FAIL=\${PLANT_FAIL:-}" >>"$MACHINE/calls"
[ -z "\${DIALED_API_URL:-}" ] || echo "api DIALED_API_URL=$DIALED_API_URL SEED_URL=$SEED_URL" >>"$MACHINE/calls"
while [ "$#" -gt 0 ]; do
  [ "$1" != --event-stream-output-path ] || events=$2
  shift
done
cat "$MACHINE/$name.events" >"$events" 2>/dev/null
cat "$MACHINE/$name.log" 2>/dev/null
exit "$(cat "$MACHINE/$name.exit" 2>/dev/null || echo 0)"
`;

/**
 * `plutil -convert json -o - -- <file>`: a plist here is JSON already.
 */
const PLUTIL = `#!/bin/sh
exec cat "$6"
`;

/**
 * Prints `generate.log`, writes what the test put in `generated/`, and
 * exits with the number in `generate.exit`.
 */
const GENERATOR = `#!/bin/sh
echo "generator $*" >>"$MACHINE/calls"
for last; do :; done
cat "$MACHINE/generate.log" 2>/dev/null
[ ! -d "$MACHINE/generated" ] || cp -R "$MACHINE/generated/." "$last"
exit "$(cat "$MACHINE/generate.exit" 2>/dev/null || echo 0)"
`;

const XCODEGEN = `#!/bin/sh
echo xcodegen >>"$MACHINE/calls"
[ ! -e "$MACHINE/no-xcodegen" ] || { echo "Spec validation error"; exit 1; }
`;

/**
 * `wrangler` records its call. `vite` becomes a server on the port it was
 * given, with a child of its own as vite has workerd, and `tsx` the seed
 * server for that port, unless the test asks for one that exits.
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
tsx)
  if [ -e "$MACHINE/no-seed" ]; then echo "seed: broken"; exit 1; fi
  exec "$NODE" "$MACHINE/seed-server.cjs" "$DIALED_E2E_PORT" ;;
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

/**
 * The seed server's `/health` and its port, the Worker's + 100
 * (`e2e/support/seed-server.ts`). It records what it is asked to make, and
 * refuses an account or a seed when the test asks for that.
 */
const SEED_SERVER = `
require("node:http")
  .createServer((request, response) => {
    if (request.method !== "POST") {
      response.statusCode = request.url === "/health" ? 200 : 404;
      response.end();
      return;
    }
    const { appendFileSync, existsSync } = require("node:fs");
    const made = request.url === "/accounts" ? "accounts" : "seeding";
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      appendFileSync(process.env.MACHINE + "/calls", "seed " + request.url + " " + body + "\\n");
      response.statusCode = existsSync(process.env.MACHINE + "/no-" + made) ? 500 : 200;
      response.end(made === "accounts" ? '{"password":"hush","userId":"runner-1"}' : '{"ids":{}}');
    });
  })
  .listen(Number(process.argv[2]) + 100, "127.0.0.1");
`;

const PREFLIGHT = `#!/bin/sh
echo preflight >>"$MACHINE/calls"
[ ! -e "$MACHINE/no-preflight" ] || { echo "FAIL xcode: a stub"; exit 3; }
echo "RESULT preflight passed"
`;

/**
 * macOS has `lockf` and Linux has `flock`; both take the same kernel lock
 * on an open descriptor.
 */
const LOCKF = `#!/bin/sh
exec /usr/bin/flock -E 75 -w "$3" "$4"
`;

/**
 * What the script reads of lsof, for Linux: each process and its working
 * folder.
 */
const LSOF = `#!/bin/sh
for process in /proc/[0-9]*; do
  folder=$(readlink "$process/cwd") && printf 'p%s\\nn%s\\n' "\${process#/proc/}" "$folder"
done 2>/dev/null
`;

/**
 * A disk with the free kilobytes in `free-kb`, or plenty.
 */
const DF = `#!/bin/sh
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "/dev/disk 999999999 0 $(cat "$MACHINE/free-kb" 2>/dev/null || echo 900000000) 1% /"
`;

const deviceSchema = z.object({
  udid: z.string(),
  name: z.string(),
  state: z.string(),
});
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
  /**
  What a lane's number is added to for its port. Its own for each machine:
  two pushes run these tests at once, and a real lane may be on 3201.
  */
  readonly portBase: number;
  readonly run: (command: string, args?: readonly string[]) => Run;
  readonly git: (cwd: string, ...args: readonly string[]) => string;
  readonly addWorktree: (branch: string) => string;
  readonly devices: () => readonly string[];
  readonly addDevice: (name: string) => void;
  readonly calls: () => readonly string[];
  /**
  Writes a file a stub reads, or one in the repo.
  */
  readonly write: (file: string, text: string) => void;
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
  for (const script of [
    "worktrees-clear.sh",
    "worktrees-install.sh",
    "worktrees-prune.sh",
  ])
    cpSync(`scripts/${script}`, path.join(repo, "scripts", script));
  mkdirSync(path.join(repo, "ios/Config"), { recursive: true });
  writeFileSync(
    path.join(repo, "ios/Config/Debug-Info.plist"),
    JSON.stringify({ NSAppTransportSecurity: {}, OnlyInDebug: "why" }),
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
 * The bases a machine's ports are counted from: its lanes' Workers take the
 * nine ports after its base, and their seed servers the same nine 100 higher.
 * No two bases share a port. All are below the ports the system hands out, on
 * macOS and on Linux.
 */
const PORT_BASES = Array.from(
  { length: 1100 },
  (_, index) => 10_000 + Math.floor(index / 10) * 200 + (index % 10) * 10,
);

/**
Whether a program on this computer already answers on one of a base's ports.
*/
function isTaken(portBase: number): boolean {
  const tries = `for port in $(seq ${String(portBase + 1)} ${String(portBase + 9)}); do
    for host in 127.0.0.1 ::1; do
      for at in $port $((port + 100)); do
        { true 3<>"/dev/tcp/$host/$at"; } 2>/dev/null && exit 0
      done
    done
  done
  exit 1`;
  const child = spawnSync("/bin/bash", ["-c", tries], {
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  return child.status !== 1;
}

/**
 * The first of these bases that no other test holds and no program answers
 * on. An empty folder named after the base holds its ports against every test
 * running beside this one. It goes when the test ends, after everything the
 * test cleans up later than this call, so after a machine's servers stop.
 */
export function holdPorts(portBases: readonly number[]): number {
  for (const portBase of portBases) {
    const hold = path.join(tmpdir(), `ios-ports-${String(portBase)}`);
    if (existsSync(hold) || isTaken(portBase)) continue;
    try {
      mkdirSync(hold, { mode: 0o700 });
    } catch (error) {
      if (existsSync(hold)) continue;
      throw error;
    }
    onTestFinished(() => {
      rmSync(hold, { recursive: true, force: true });
    });
    return portBase;
  }
  throw new Error("every port a machine could use is taken");
}

/**
A machine for the running test. When it ends, its Workers are stopped and it is deleted.
*/
export function newMachine(): Machine {
  const first = randomInt(PORT_BASES.length);
  const portBase = holdPorts([
    ...PORT_BASES.slice(first),
    ...PORT_BASES.slice(0, first),
  ]);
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
  executable(path.join(bin, "avmediainfo"), AVMEDIAINFO);
  executable(path.join(bin, "xcodebuild"), XCODEBUILD);
  executable(path.join(bin, "xcodegen"), XCODEGEN);
  executable(path.join(bin, "plutil"), PLUTIL);
  executable(path.join(bin, "swift"), SWIFT);
  mkdirSync(path.join(directory, "generator"));
  executable(
    path.join(directory, "generator/swift-openapi-generator"),
    GENERATOR,
  );
  executable(path.join(bin, "df"), DF);
  if (!existsSync("/usr/bin/lockf")) executable(path.join(bin, "lockf"), LOCKF);
  if (!existsSync("/usr/sbin/lsof")) executable(path.join(bin, "lsof"), LSOF);
  writeFileSync(path.join(directory, "server.cjs"), SERVER);
  writeFileSync(path.join(directory, "seed-server.cjs"), SEED_SERVER);
  writeFileSync(callLog, "");
  writeFileSync(state, JSON.stringify({ devices: {} }));
  fillRepo(repo);

  const env = {
    ...withoutGitEnv(process.env),
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    HOME: path.join(directory, "home"),
    MACHINE: directory,
    NODE: process.execPath,
    APPEARANCE_WAIT_S: "0",
    LANE_PORT_BASE: String(portBase),
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.test",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.test",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const run = (command: string, args: readonly string[] = []): Run => {
    const child = spawnSync(command, args, {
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
    portBase,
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
      const ios = [
        ...(devices.ios ?? []),
        { udid: `UDID-${name}`, name, state: "Shutdown" },
      ];
      writeFileSync(state, JSON.stringify({ devices: { ...devices, ios } }));
    },
    calls: () => readFileSync(callLog, "utf8").split("\n").filter(Boolean),
    write: (file, text) => {
      const target = path.resolve(directory, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    },
    flag: (name, isOn) => {
      const file = path.join(directory, name);
      if (isOn) appendFileSync(file, "");
      else rmSync(file, { force: true });
    },
  };
}
