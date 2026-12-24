/**
 * The iOS lane scripts (design 388, REPO-05): `lane-up`, `lane-env`,
 * `lane-down` and `lane-prune` in `ios/scripts/`, and the part of
 * `scripts/worktrees-prune.sh` that takes a lane down with its worktree.
 * They run on a throwaway machine whose simulators are a file
 * (`ios-machine.ts`).
 *
 * In the `node` project because it runs a shell.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { newMachine, type Machine, type Run } from "./ios-machine";

function laneFile(tree: string): string {
  return path.join(tree, "ios/.derived/lane.env");
}

function laneEnv(tree: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    readFileSync(laneFile(tree), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function grandchild(machine: Machine): number {
  return Number(
    readFileSync(path.join(machine.directory, "grandchild"), "utf8"),
  );
}

function port(machine: Machine, lane: number): string {
  return String(machine.portBase + lane);
}

/**
The first lane's seed server: its Worker's port + 100.
*/
function seedPort(machine: Machine): string {
  return port(machine, 101);
}

function isServing(machine: Machine, tree: string): boolean {
  const url = `${String(laneEnv(tree).API_BASE_URL)}/v1/meta`;
  return machine.run("curl", ["-sf", "-m", "5", url]).status === 0;
}

function machineWithServers(): Machine {
  const machine = newMachine();
  mkdirSync(path.join(machine.repo, "node_modules"));
  machine.script(machine.repo, "lane-up", "a");
  return machine;
}

function isSeeding(machine: Machine): boolean {
  const url = `http://127.0.0.1:${seedPort(machine)}/health`;
  return machine.run("curl", ["-sf", "-m", "5", url]).status === 0;
}

function serverPid(machine: Machine, name: string): number {
  const file = path.join(machine.repo, "ios/.derived", name, "pid");
  return Number(readFileSync(file, "utf8"));
}

/**
A `gh` that says the branch `merged` has merged.
*/
function prune(machine: Machine, ...args: string[]): Run {
  const gh = path.join(machine.directory, "bin/gh");
  writeFileSync(gh, "#!/bin/sh\necho 'merged MERGED'\n");
  chmodSync(gh, 0o755);
  return machine.run(
    path.join(machine.repo, "scripts/worktrees-prune.sh"),
    args,
  );
}

describe("lane-up", () => {
  it("makes the lane's simulator and writes its lane.env", () => {
    const machine = newMachine();
    const run = machine.script(machine.repo, "lane-up", "33-ios");
    expect(run.status).toBe(0);
    expect(machine.devices()).toStrictEqual(["dialed-33-ios-iPhone-17"]);
    const env = laneEnv(machine.repo);
    expect(env).toStrictEqual({
      DIALED_LANE: "33-ios",
      DIALED_LANE_NUMBER: "1",
      SIM_UDID: env.SIM_UDID,
      SIM_NAME: "dialed-33-ios-iPhone-17",
      DIALED_E2E_PORT: port(machine, 1),
      BETTER_AUTH_URL: `http://localhost:${port(machine, 1)}`,
      API_BASE_URL: `http://localhost:${port(machine, 1)}`,
    });
    expect(run.out).toContain(
      `RESULT lane-up passed lane=33-ios simulator=dialed-33-ios-iPhone-17 udid=${String(env.SIM_UDID)} port=${port(machine, 1)}`,
    );
  });

  it("makes the device ios.yml tests on, at the pinned runtime", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    const pins = readFileSync("ios/toolchain.env", "utf8");
    const runtime = /^IOS_RUNTIME=(.*)$/mu.exec(pins)?.[1]?.replace(".", "-");
    const type = /SimDeviceType\.\S+/u.exec(
      readFileSync(".github/workflows/ios.yml", "utf8"),
    )?.[0];
    expect(type).toBeDefined();
    expect(machine.calls()).toContain(
      `xcrun simctl create dialed-a-iPhone-17 com.apple.CoreSimulator.${String(type)} com.apple.CoreSimulator.SimRuntime.iOS-${String(runtime)}`,
    );
  });

  it("run again, reports the lane that is up and makes nothing", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    const before = laneEnv(machine.repo);
    const run = machine.script(machine.repo, "lane-up", "a");
    expect(run.status).toBe(0);
    expect(run.out).toContain("RESULT lane-up passed already-up lane=a");
    expect(laneEnv(machine.repo)).toStrictEqual(before);
    expect(machine.devices()).toHaveLength(1);
  });

  it("replaces a simulator that is gone, on the same port", () => {
    const machine = newMachine();
    const other = machine.addWorktree("other");
    machine.script(other, "lane-up", "first");
    machine.script(machine.repo, "lane-up", "a");
    const before = laneEnv(machine.repo);
    machine.run("xcrun", ["simctl", "delete", String(before.SIM_UDID)]);
    machine.script(other, "lane-down");
    expect(machine.script(machine.repo, "lane-up", "a").status).toBe(0);
    const after = laneEnv(machine.repo);
    expect(after.SIM_UDID).not.toBe(before.SIM_UDID);
    expect(after.DIALED_E2E_PORT).toBe(port(machine, 2));
    expect(machine.devices()).toStrictEqual(["dialed-a-iPhone-17"]);
  });

  it("gives each worktree the lowest port no other holds", () => {
    const machine = newMachine();
    const [b, c, d] = ["b", "c", "d"].map((name) => machine.addWorktree(name));
    if (b === undefined || c === undefined || d === undefined)
      throw new Error("no worktrees");
    machine.script(machine.repo, "lane-up", "a");
    machine.script(b, "lane-up", "b");
    machine.script(c, "lane-up", "c");
    expect(laneEnv(c).DIALED_E2E_PORT).toBe(port(machine, 3));
    machine.script(b, "lane-down");
    machine.script(d, "lane-up", "d");
    expect(laneEnv(d).DIALED_E2E_PORT).toBe(port(machine, 2));
  });

  it("counts a lane's port from 3200, unless told otherwise", () => {
    const machine = newMachine();
    const script = path.join(machine.repo, "ios/scripts/lane-up");
    machine.run("env", ["LANE_PORT_BASE=", script, "a"]);
    expect(laneEnv(machine.repo).DIALED_E2E_PORT).toBe("3201");
  });

  it("refuses another lane's name in a worktree that has one", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    const run = machine.script(machine.repo, "lane-up", "b");
    expect(run.status).toBe(3);
    expect(run.out).toContain("this worktree is already lane a");
    expect(laneEnv(machine.repo).DIALED_LANE).toBe("a");
  });

  it.each(["", "-a", "A", "a b", "a;b", "a/b"])(
    "refuses %j as a lane name",
    (name) => {
      const machine = newMachine();
      const run = machine.script(machine.repo, "lane-up", name);
      expect(run.status).toBe(3);
      expect(run.out).toContain("usage: lane-up <lane>");
      expect(machine.devices()).toStrictEqual([]);
    },
  );

  it.each([
    ["no-preflight", "FAIL xcode: a stub"],
    ["no-create", "simctl could not create dialed-a-iPhone-17"],
  ])("leaves no lane behind when it fails (%s)", (flag, message) => {
    const machine = newMachine();
    machine.flag(flag, true);
    const run = machine.script(machine.repo, "lane-up", "a");
    expect(run.status).toBe(3);
    expect(run.out).toContain(message);
    expect(run.out).toContain("RESULT lane-up failed");
    expect(machine.devices()).toStrictEqual([]);
    expect(existsSync(laneFile(machine.repo))).toBe(false);
  });
});

describe("lane-env", () => {
  it("prints the lane's values, and fails when no lane is up", () => {
    const machine = newMachine();
    const before = machine.script(machine.repo, "lane-env");
    expect(before.status).toBe(3);
    expect(before.out).toContain("fix: run ios/scripts/lane-up <lane>");
    machine.script(machine.repo, "lane-up", "a");
    const run = machine.script(machine.repo, "lane-env");
    expect(run.status).toBe(0);
    expect(run.out).toBe(readFileSync(laneFile(machine.repo), "utf8"));
  });

  it("starts the Worker once on the lane's port, and stops all of it", async () => {
    const machine = newMachine();
    mkdirSync(path.join(machine.repo, "node_modules"));
    machine.script(machine.repo, "lane-up", "a");
    const started = machine.script(machine.repo, "lane-env", "start");
    expect(started.out).toContain(
      `RESULT lane-env passed worker=http://localhost:${port(machine, 1)} seed=http://127.0.0.1:${seedPort(machine)}`,
    );
    expect(started.status).toBe(0);
    expect(isServing(machine, machine.repo)).toBe(true);
    expect(machine.script(machine.repo, "lane-env", "start").status).toBe(0);

    const calls = machine.calls().filter((call) => !call.startsWith("xcrun"));
    expect(calls).toStrictEqual([
      "preflight",
      "npx --no-install wrangler d1 migrations apply dialed-core --local",
      "npx --no-install wrangler d1 migrations apply dialed-weather --local",
      "npx --no-install wrangler d1 migrations apply dialed-ops --local",
      `npx --no-install vite dev --port ${port(machine, 1)} --strictPort`,
      "env CLOUDFLARE_ENV=ios",
      "npx --no-install tsx e2e/support/seed-server.ts",
    ]);

    const child = grandchild(machine);
    expect(isAlive(child)).toBe(true);
    expect(machine.script(machine.repo, "lane-env", "stop").status).toBe(0);
    expect(isServing(machine, machine.repo)).toBe(false);
    await vi.waitFor(() => {
      expect(isAlive(child)).toBe(false);
    });
  }, 60_000);

  it("gives the Worker the lane's origin, over the worktree's own vars or the example's", () => {
    const machine = newMachine();
    mkdirSync(path.join(machine.repo, "node_modules"));
    machine.script(machine.repo, "lane-up", "a");
    const written = path.join(machine.repo, ".dev.vars.ios");
    expect(machine.script(machine.repo, "lane-env", "start").out).toContain(
      "RESULT lane-env passed",
    );
    expect(readFileSync(written, "utf8")).toBe(
      `# Written by ios/scripts/lane-env from .dev.vars.example; edit that instead.\nBETTER_AUTH_SECRET=a-placeholder\nBETTER_AUTH_URL=http://localhost:${port(machine, 1)}\n`,
    );
    machine.script(machine.repo, "lane-env", "stop");
    writeFileSync(
      path.join(machine.repo, ".dev.vars"),
      "BETTER_AUTH_URL=http://localhost:3000\nMINE=1\n",
    );
    expect(machine.script(machine.repo, "lane-env", "start").out).toContain(
      "RESULT lane-env passed",
    );
    expect(readFileSync(written, "utf8")).toBe(
      `# Written by ios/scripts/lane-env from .dev.vars; edit that instead.\nMINE=1\nBETTER_AUTH_URL=http://localhost:${port(machine, 1)}\n`,
    );
  }, 60_000);

  it("runs two lanes' Workers at once", () => {
    const machine = newMachine();
    const other = machine.addWorktree("other");
    for (const [tree, lane] of [
      [machine.repo, "a"],
      [other, "b"],
    ] as const) {
      mkdirSync(path.join(tree, "node_modules"));
      machine.script(tree, "lane-up", lane);
      expect(machine.script(tree, "lane-env", "start").status).toBe(0);
    }
    expect(isServing(machine, machine.repo)).toBe(true);
    expect(isServing(machine, other)).toBe(true);
    machine.script(machine.repo, "lane-env", "stop");
    expect(isServing(machine, other)).toBe(true);
  }, 60_000);

  it("says why it could not start, and leaves nothing running", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    expect(machine.script(machine.repo, "lane-env", "start").out).toContain(
      "no node_modules; fix: run npm ci",
    );
    mkdirSync(path.join(machine.repo, "node_modules"));
    machine.flag("no-migrate", true);
    const migrate = machine.script(machine.repo, "lane-env", "start");
    expect(migrate.status).toBe(3);
    expect(migrate.out).toContain("could not migrate dialed-core");
    machine.flag("no-migrate", false);
    machine.flag("no-serve", true);
    const serve = machine.script(machine.repo, "lane-env", "start");
    expect(serve.status).toBe(3);
    expect(serve.out).toContain("vite: broken");
    expect(serve.out).toContain(`did not answer on port ${port(machine, 1)}`);
    expect(
      readFileSync(
        path.join(machine.repo, "ios/.derived/worker-failed.log"),
        "utf8",
      ),
    ).toContain("vite: broken");
  }, 60_000);

  it("never signals a process that only has the Worker's old PID", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    const worker = path.join(machine.repo, "ios/.derived/worker");
    mkdirSync(worker);
    writeFileSync(path.join(worker, "pid"), String(process.pid));
    writeFileSync(path.join(worker, "started"), "another time\n");
    expect(machine.script(machine.repo, "lane-env", "stop").status).toBe(0);
    expect(existsSync(worker)).toBe(false);
  });
});

describe("lane-env's seed server", () => {
  it("starts beside the Worker, and stops with it", () => {
    const machine = machineWithServers();
    machine.script(machine.repo, "lane-env", "start");
    expect(isSeeding(machine)).toBe(true);
    const stopped = machine.script(machine.repo, "lane-env", "stop");
    expect(stopped.out).toContain("worker=stopped seed=stopped");
    expect(isSeeding(machine)).toBe(false);
    expect(isServing(machine, machine.repo)).toBe(false);
  }, 60_000);

  it("is started again alone when only it has died, and stop still works", () => {
    const machine = machineWithServers();
    machine.script(machine.repo, "lane-env", "start");
    const worker = serverPid(machine, "worker");
    process.kill(serverPid(machine, "seed"), "SIGKILL");
    expect(machine.script(machine.repo, "lane-env", "start").status).toBe(0);
    expect(isSeeding(machine)).toBe(true);
    expect(serverPid(machine, "worker")).toBe(worker);
    process.kill(serverPid(machine, "seed"), "SIGKILL");
    expect(machine.script(machine.repo, "lane-env", "stop").status).toBe(0);
    expect(isServing(machine, machine.repo)).toBe(false);
  }, 60_000);

  it("takes down with it only a Worker the same start brought up", () => {
    const machine = machineWithServers();
    machine.flag("no-seed", true);
    const run = machine.script(machine.repo, "lane-env", "start");
    expect(run.status).toBe(3);
    expect(run.out).toContain("seed: broken");
    expect(run.out).toContain(`did not answer on port ${seedPort(machine)}`);
    expect(isServing(machine, machine.repo)).toBe(false);

    machine.flag("no-seed", false);
    machine.script(machine.repo, "lane-env", "start");
    process.kill(serverPid(machine, "seed"), "SIGKILL");
    machine.flag("no-seed", true);
    expect(machine.script(machine.repo, "lane-env", "start").status).toBe(3);
    expect(isServing(machine, machine.repo)).toBe(true);
  }, 60_000);

  it("refuses a port something else answers on, whatever it answers", async () => {
    const machine = machineWithServers();
    const other = createServer((_request, response) => {
      response.statusCode = 404;
      response.end();
    });
    other.listen(Number(seedPort(machine)), "127.0.0.1");
    await once(other, "listening");
    onTestFinished(() => {
      other.close();
    });
    // The script runs beside this process, which has to go on answering.
    const child = spawn(
      path.join(machine.repo, "ios/scripts/lane-env"),
      ["start"],
      { env: machine.env, stdio: ["ignore", "pipe", "ignore"] },
    );
    const closed = once(child, "close");
    const out = await text(child.stdout);
    await closed;
    expect(out).toContain(
      `seed: something else answers on port ${seedPort(machine)}`,
    );
    expect(child.exitCode).toBe(3);
  }, 60_000);
});

describe("lane-down", () => {
  it("stops the Worker, deletes the simulator and removes ios/.derived", () => {
    const machine = newMachine();
    mkdirSync(path.join(machine.repo, "node_modules"));
    machine.addDevice("iPhone 17");
    machine.script(machine.repo, "lane-up", "a");
    machine.script(machine.repo, "lane-env", "start");
    const run = machine.script(machine.repo, "lane-down");
    expect(run.status).toBe(0);
    expect(run.out).toContain("RESULT lane-down passed lane=a");
    expect(machine.devices()).toStrictEqual(["iPhone 17"]);
    expect(existsSync(path.join(machine.repo, "ios/.derived"))).toBe(false);
    expect(
      machine.run("curl", ["-sf", `localhost:${port(machine, 1)}/v1/meta`])
        .status,
    ).toBe(7);
    expect(machine.script(machine.repo, "lane-down").status).toBe(0);
  }, 60_000);

  it("keeps lane.env when the simulator would not go", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    machine.flag("no-delete", true);
    const run = machine.script(machine.repo, "lane-down");
    expect(run.status).toBe(3);
    expect(run.out).toContain("RESULT lane-down failed lane=a");
    expect(existsSync(laneFile(machine.repo))).toBe(true);
  });
});

describe("lane-prune", () => {
  it("lists the lane simulators no worktree names, and deletes them with --yes", () => {
    const machine = newMachine();
    machine.script(machine.repo, "lane-up", "a");
    machine.addDevice("dialed-gone-iPhone-17");
    machine.addDevice("iPhone 17");
    const dry = machine.script(machine.repo, "lane-prune");
    expect(dry.status).toBe(0);
    expect(dry.out).toBe("delete   simulator dialed-gone-iPhone-17\n");
    expect(machine.devices()).toHaveLength(3);
    const run = machine.script(machine.repo, "lane-prune", "--yes");
    expect(run.status).toBe(0);
    expect(run.out).toBe("deleted  simulator dialed-gone-iPhone-17\n");
    expect(machine.devices()).toStrictEqual([
      "dialed-a-iPhone-17",
      "iPhone 17",
    ]);
  });

  it("fails when one could not be deleted", () => {
    const machine = newMachine();
    machine.addDevice("dialed-gone-iPhone-17");
    machine.flag("no-delete", true);
    const run = machine.script(machine.repo, "lane-prune", "--yes");
    expect(run.status).toBe(3);
    expect(run.out).toContain("could not delete dialed-gone-iPhone-17");
  });
});

describe("worktrees-prune.sh and a lane", () => {
  it("takes a merged worktree's lane down with it, and an orphan simulator", () => {
    const machine = newMachine();
    const tree = machine.addWorktree("merged");
    const live = machine.addWorktree("live");
    machine.script(tree, "lane-up", "a");
    machine.script(live, "lane-up", "b");
    machine.addDevice("dialed-gone-iPhone-17");

    const dry = prune(machine);
    expect(dry.out).toContain(`remove   ${tree} + merged`);
    expect(dry.out).toContain("delete   simulator dialed-gone-iPhone-17");
    expect(machine.devices()).toHaveLength(3);
    expect(existsSync(laneFile(tree))).toBe(true);

    const run = prune(machine, "--yes");
    expect(run.status).toBe(0);
    expect(run.out).toContain(`removed  ${tree} + merged`);
    expect(existsSync(tree)).toBe(false);
    expect(machine.devices()).toStrictEqual(["dialed-b-iPhone-17"]);
  });

  it("keeps a worktree whose lane would not go down", () => {
    const machine = newMachine();
    const tree = machine.addWorktree("merged");
    machine.script(tree, "lane-up", "a");
    machine.flag("no-delete", true);
    const run = prune(machine, "--yes");
    expect(run.status).toBe(0);
    expect(run.out).toContain(
      `keep     ${tree} (its iOS lane would not go down`,
    );
    expect(existsSync(laneFile(tree))).toBe(true);
  });
});
