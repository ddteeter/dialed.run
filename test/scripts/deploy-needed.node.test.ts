/**
 * `scripts/deploy-needed.sh`, the decision that lets an iOS-only merge to
 * main skip the Worker's deploy (design 375, REPO-08), run against a temp
 * git repository and a stub `gh` on PATH. The stub prints the commit a test
 * names as main's last successful CI run, prints nothing for "no run", or
 * fails. A wrongly skipped deploy is silent, so every way the script can
 * doubt is a case here, and each must deploy.
 *
 * Also pins `ci.yml`: `changes` runs the script on a push, and `bundle`,
 * which the deploy needs, waits on its answer.
 *
 * In the `node` project because it runs git and a shell.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { withoutGitEnv } from "./git-env";

const SCRIPT = path.resolve("scripts/deploy-needed.sh");
const GIT = "/usr/bin/git";

/**
 * Stands in for `gh` as each call prints it after its own `--jq`: the run
 * list as `<id>:<sha>`, and one run's commit. Any other call fails.
 */
const STUB = `#!/bin/sh
answer=$(cat "$STUB_DIR/answer")
case "$answer" in
fail) exit 1 ;;
none) exit 0 ;;
esac
case "$*" in
"run list --workflow ci.yml --branch main --event push --status success --limit 100 "*)
  echo "42:\${answer#lost }" ;;
"api repos/owner/repo/actions/runs/42 --jq .head_sha")
  case "$answer" in lost*) exit 1 ;; esac
  echo "$answer" ;;
*) echo "unexpected: gh $*" >&2; exit 1 ;;
esac
`;

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

interface Repo {
  readonly directory: string;
  /**
  Commits the files given, returning the new commit's sha.
  */
  readonly commit: (files: readonly string[]) => string;
}

function git(directory: string, args: readonly string[]): string {
  const run = spawnSync(GIT, args, {
    cwd: directory,
    encoding: "utf8",
    env: {
      ...withoutGitEnv(process.env),
      GIT_AUTHOR_NAME: "test",
      GIT_AUTHOR_EMAIL: "test@example.test",
      GIT_COMMITTER_NAME: "test",
      GIT_COMMITTER_EMAIL: "test@example.test",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

function newRepo(): Repo {
  const directory = mkdtempSync(path.join(tmpdir(), "deploy-needed-"));
  directories.push(directory);
  const work = path.join(directory, "repo");
  mkdirSync(work);
  git(work, ["init", "--quiet", "--initial-branch=main"]);
  let count = 0;
  return {
    directory,
    commit: (files) => {
      for (const file of files) {
        count += 1;
        mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        writeFileSync(path.join(work, file), `${String(count)}\n`);
      }
      git(work, ["add", "--all"]);
      git(work, ["commit", "--quiet", "--allow-empty", "-m", "c"]);
      return git(work, ["rev-parse", "HEAD"]);
    },
  };
}

/**
Runs the script with the stub's answer; its stdout and stderr.
*/
function decide(
  repo: Repo,
  answer: string,
): { readonly out: string; readonly why: string } {
  writeFileSync(path.join(repo.directory, "gh"), STUB);
  chmodSync(path.join(repo.directory, "gh"), 0o755);
  writeFileSync(path.join(repo.directory, "answer"), answer);
  const run = spawnSync("/bin/sh", [SCRIPT], {
    cwd: path.join(repo.directory, "repo"),
    encoding: "utf8",
    env: {
      ...withoutGitEnv(process.env),
      PATH: `${repo.directory}:${process.env.PATH ?? ""}`,
      STUB_DIR: repo.directory,
      GITHUB_REPOSITORY: "owner/repo",
    },
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  expect(run.status).toBe(0);
  return { out: run.stdout.trim(), why: run.stderr.trim() };
}

describe("deploy-needed.sh", () => {
  it("skips when only ios/ and docs/ios/ changed since main last passed", () => {
    const repo = newRepo();
    const passed = repo.commit(["src/a.ts"]);
    repo.commit(["ios/App/DialedApp.swift"]);
    repo.commit(["docs/ios/architecture.md"]);
    expect(decide(repo, passed)).toStrictEqual({
      out: "deploy=false",
      why: `Only iOS changed since ${passed}: the deploy skips.`,
    });
  });

  it("deploys when a file the Worker ships changed beside the iOS ones", () => {
    const repo = newRepo();
    const passed = repo.commit(["src/a.ts"]);
    repo.commit(["ios/project.yml", "src/b.ts"]);
    expect(decide(repo, passed).out).toBe("deploy=true");
  });

  it("deploys an earlier web merge whose own run was replaced", () => {
    const repo = newRepo();
    const passed = repo.commit(["src/a.ts"]);
    repo.commit(["src/b.ts"]);
    repo.commit(["ios/project.yml"]);
    expect(decide(repo, passed).out).toBe("deploy=true");
  });

  it("counts docs outside docs/ios as shipped", () => {
    const repo = newRepo();
    const passed = repo.commit(["src/a.ts"]);
    repo.commit(["docs/legal/terms.md"]);
    expect(decide(repo, passed).out).toBe("deploy=true");
  });

  it("deploys when no successful main run is found", () => {
    const repo = newRepo();
    repo.commit(["ios/project.yml"]);
    expect(decide(repo, "none")).toStrictEqual({
      out: "deploy=true",
      why: "No successful main run found in this history: deploying.",
    });
  });

  it("deploys when gh fails", () => {
    const repo = newRepo();
    repo.commit(["ios/project.yml"]);
    expect(decide(repo, "fail").out).toBe("deploy=true");
  });

  it("deploys when main's last pass is not in this history", () => {
    const repo = newRepo();
    repo.commit(["ios/project.yml"]);
    expect(decide(repo, "0".repeat(40)).out).toBe("deploy=true");
  });

  it("deploys when the run's commit cannot be read", () => {
    const repo = newRepo();
    const passed = repo.commit(["src/a.ts"]);
    repo.commit(["ios/project.yml"]);
    expect(decide(repo, `lost ${passed}`)).toStrictEqual({
      out: "deploy=true",
      why: "Run 42 names no commit: deploying.",
    });
  });

  it("deploys a re-run of the commit that last passed", () => {
    const repo = newRepo();
    repo.commit(["src/a.ts"]);
    const passed = repo.commit(["ios/project.yml"]);
    expect(decide(repo, passed)).toStrictEqual({
      out: "deploy=true",
      why: `Nothing changed since ${passed} (a re-run): deploying.`,
    });
  });
});

/**
One job's section of a workflow, from its header to the next job's.
*/
function jobIn(source: string, name: string): string {
  const start = source.indexOf(`\n  ${name}:\n`);
  const next = source.slice(start + 1).search(/\n {2}[\w-]+:\n/u);
  return next === -1
    ? source.slice(start)
    : source.slice(start, start + 1 + next);
}

describe("ci.yml", () => {
  const source = readFileSync(".github/workflows/ci.yml", "utf8");
  const code = (job: string): string =>
    jobIn(source, job)
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n");

  it("runs the script in `changes` on a push, with the read it needs", () => {
    expect(code("changes")).toContain(
      'scripts/deploy-needed.sh >> "$GITHUB_OUTPUT"',
    );
    expect(code("changes")).toContain("actions: read");
    expect(code("changes")).toContain(
      "deploy: ${{ steps.classify.outputs.deploy }}",
    );
  });

  it("builds for the deploy only when the script said so", () => {
    expect(code("bundle")).toContain("needs: [test, e2e, changes]");
    expect(code("bundle")).toContain("needs.changes.outputs.deploy == 'true'");
  });
});
