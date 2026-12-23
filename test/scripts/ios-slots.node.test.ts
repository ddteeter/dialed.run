/**
 * `ios/scripts/lib/slots.sh` (design 388, REPO-05): at most `SIM_SLOTS`
 * lanes run simulator tests at once on one machine. Real processes and
 * real kernel locks, in a throwaway home folder (`ios-machine.ts`).
 *
 * In the `node` project because it runs a shell.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { newMachine, type Machine } from "./ios-machine";

/**
 * Takes a slot, says so, then does what its second argument says: waits to
 * be killed, or leaves a child behind and exits.
 */
const HOLDER = `#!/bin/sh
. "$(dirname -- "$0")/lib/toolchain.sh"
. "$IOS_DIR/scripts/lib/slots.sh"
slot_acquire "$1" || exit 3
echo "HELD $1"
case "$2" in
wait) exec sleep 300 ;;
leave) sleep 300 >/dev/null 2>&1 & echo "CHILD $!" ;;
esac
`;

interface Holder {
  readonly child: ChildProcess;
  readonly output: () => string;
}

/**
A machine whose repo also holds the script above.
*/
function machineWithHolder(): Machine {
  const machine = newMachine();
  const holder = path.join(machine.repo, "ios/scripts/hold");
  writeFileSync(holder, HOLDER);
  chmodSync(holder, 0o755);
  return machine;
}

function allowOneSlot(machine: Machine): void {
  writeFileSync(
    path.join(machine.repo, "ios/toolchain.env"),
    "SIM_SLOTS=1\nXCODE_APP=/none\n",
  );
}

function hold(
  machine: Machine,
  lane: string,
  then: "wait" | "leave" | "exit",
  env: Readonly<Record<string, string>> = {},
): Holder {
  const child = spawn(
    "/bin/sh",
    [path.join(machine.repo, "ios/scripts/hold"), lane, then],
    { env: { ...machine.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  onTestFinished(() => {
    child.kill("SIGKILL");
  });
  let text = "";
  const collect = (chunk: Buffer) => {
    text += chunk.toString();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  return { child, output: () => text };
}

async function sees(holder: Holder, text: string): Promise<void> {
  await vi.waitFor(
    () => {
      expect(holder.output()).toContain(text);
    },
    { timeout: 20_000, interval: 50 },
  );
}

describe("slot_acquire", () => {
  it("lets SIM_SLOTS lanes in, and holds the next until one is killed", async () => {
    const machine = machineWithHolder();
    const pins = readFileSync("ios/toolchain.env", "utf8");
    const count = Number(/^SIM_SLOTS=(\d+)$/mu.exec(pins)?.[1]);
    expect(count).toBeGreaterThan(0);
    const holders = Array.from({ length: count }, (_, index) =>
      hold(machine, `lane-${String(index)}`, "wait"),
    );
    for (const holder of holders) await sees(holder, "HELD");

    const next = hold(machine, "late", "wait");
    await sees(next, `SLOT waiting for one of ${String(count)}, held by `);
    for (const [index, holder] of holders.entries())
      expect(next.output()).toContain(
        `lane-${String(index)} (pid ${String(holder.child.pid)})`,
      );
    expect(next.output()).not.toContain("HELD");

    // SIGKILL runs no trap: the kernel alone frees the slot.
    holders[0]?.child.kill("SIGKILL");
    await sees(next, "HELD late");
  }, 60_000);

  it("keeps a slot while anything its script started still runs", async () => {
    const machine = machineWithHolder();
    allowOneSlot(machine);
    const first = hold(machine, "a", "leave");
    await sees(first, "CHILD ");
    const pid = Number(/CHILD (\d+)/u.exec(first.output())?.[1]);
    await vi.waitFor(() => {
      expect(first.child.exitCode).toBe(0);
    });

    const second = hold(machine, "b", "exit");
    await sees(second, "SLOT waiting");
    expect(second.output()).not.toContain("HELD");
    process.kill(pid, "SIGKILL");
    await sees(second, "HELD b");
  }, 60_000);

  it("gives up with the environment-failure code, naming who holds the slots", async () => {
    const machine = machineWithHolder();
    allowOneSlot(machine);
    const first = hold(machine, "a", "wait");
    await sees(first, "HELD a");
    const second = hold(machine, "b", "exit", { SLOT_WAIT_S: "0" });
    await vi.waitFor(
      () => {
        expect(second.child.exitCode).toBe(3);
      },
      { timeout: 20_000 },
    );
    await sees(
      second,
      `FAIL slot: none of the 1 simulator slots came free; held by a (pid ${String(first.child.pid)})`,
    );
  }, 60_000);
});
