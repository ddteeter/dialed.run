/**
 * What `npm run e2e:ci` leaves behind (#1878): scripts/e2e-ci.sh sets a
 * worktree's `.dev.vars` aside, runs CI's legs over a fresh one, and puts
 * it back. In a lane's worktree it is a relative link to the main
 * checkout's, which resolves in the worktree and dangles in the deeper
 * folder it is kept in meanwhile.
 *
 * The script, git and the files are real. A stub `npx` writes the plan
 * that scripts/e2e-ci-plan.ts would: one leg of one step, which writes its
 * own `.dev.vars` as CI's does and exits as the test says.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { withoutGitEnv } from "./git-env";

const GIT = "/usr/bin/git";
const SCRIPT = path.resolve("scripts/e2e-ci.sh");
const OWN_VARS = "BETTER_AUTH_SECRET=the-lanes-own\n";
const LINK = "../../../.dev.vars";

const NPX = `#!/bin/sh
for plan; do :; done
echo 4123 >"$plan/port"
echo dev >"$plan/legs"
mkdir "$plan/dev"
printf '# the step\\necho CI=true >.dev.vars\\nexit %s\\n' "$STEP_EXIT" >"$plan/dev/01.sh"
`;

/**
 * A main checkout with its own `.dev.vars`, and a lane's worktree in it.
 */
function machine() {
  const root = mkdtempSync(path.join(tmpdir(), "e2e-ci-restore-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const bin = path.join(root, "bin");
  const temporary = path.join(root, "tmp");
  const main = path.join(root, "main");
  const lane = path.join(main, ".claude", "worktrees", "lane");
  for (const folder of [bin, temporary, lane])
    mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(bin, "npx"), NPX);
  chmodSync(path.join(bin, "npx"), 0o755);
  const mainVars = path.join(main, ".dev.vars");
  writeFileSync(mainVars, OWN_VARS);

  const env = {
    ...withoutGitEnv(process.env),
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    TMPDIR: temporary,
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    // The run's second half, past the machine-wide lock.
    E2E_CI_LOCK_HELD: "1",
  };
  const git = (...args: string[]) =>
    execFileSync(GIT, args, {
      cwd: lane,
      env,
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
  git("init", "--quiet");
  git("commit", "--quiet", "--allow-empty", "-m", "head");

  return {
    mainVars,
    laneVars: path.join(lane, ".dev.vars"),
    run: (stepExit: number) =>
      spawnSync("/bin/sh", [SCRIPT], {
        cwd: lane,
        env: { ...env, STEP_EXIT: String(stepExit) },
        encoding: "utf8",
        timeout: 60_000,
        killSignal: "SIGKILL",
      }),
    kept: () => readdirSync(path.join(lane, ".wrangler")),
  };
}

describe("e2e:ci's restore", () => {
  it.each([
    { ends: "green", stepExit: 0 },
    { ends: "red", stepExit: 1 },
  ])(
    "puts a linked .dev.vars back when the run ends $ends",
    ({ ends, stepExit }) => {
      const { mainVars, laneVars, run, kept } = machine();
      symlinkSync(LINK, laneVars);

      const { status, stdout, stderr } = run(stepExit);

      expect(stdout).toContain(`e2e:ci: ${ends}: `);
      expect(status).toBe(stepExit);
      expect(stderr).toBe("");
      expect(kept()).toStrictEqual([]);
      expect(readlinkSync(laneVars)).toBe(LINK);
      expect(readFileSync(mainVars, "utf8")).toBe(OWN_VARS);
    },
  );

  it("puts a .dev.vars that is a file back", () => {
    const { laneVars, run, kept } = machine();
    writeFileSync(laneVars, OWN_VARS);

    expect(run(0)).toMatchObject({ status: 0, stderr: "" });

    expect(kept()).toStrictEqual([]);
    expect(readFileSync(laneVars, "utf8")).toBe(OWN_VARS);
  });
});
