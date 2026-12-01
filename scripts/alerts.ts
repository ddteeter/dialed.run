/**
 * `npm run alerts -- [list|draft|sla] [--dry-run]` (design 317,
 * docs/dependencies.md §Alerts): the open Dependabot and code-scanning
 * alerts of the app and the site, classified, against the private drafts
 * in the dialed.run Project.
 *
 *   list    print the table (the default); writes nothing
 *   draft   also draft every untriaged alert (the coordinator, at wave start)
 *   sla     draft untriaged alerts a week old and mark drafts past their
 *           window, exiting 1 when it wrote anything (the weekly run)
 *
 * It uses the caller's own `gh` login (scopes `repo` and `project`) and
 * holds no secrets. Its output names open alerts: stdout and the private
 * Project only, never a file in the repo, an issue or a PR.
 */
import { execFile } from "node:child_process";
import process from "node:process";
import { promisify } from "node:util";

import {
  DRAFTS_QUERY,
  MODES,
  formatReport,
  parseCodeScanningAlerts,
  parseDependabotAlerts,
  parseDraftsPage,
  planRun,
  triageCodeScanning,
  triageDependabot,
} from "./alerts/core";
import type { Draft, Mode, Triage } from "./alerts/core";
import { parseLockfile } from "./alerts/lockfile";
import {
  PROJECT_NUMBER,
  PROJECT_OWNER,
  PROJECT_QUERY,
  parseProject,
} from "./track/core";

const run = promisify(execFile);

/**
The repositories whose alerts this reads, all under the Project's owner.
*/
const REPOS = ["dialed.run", "dialed.run-site"] as const;

const NO_ANALYSIS = "no analysis found";

async function gh(args: readonly string[]): Promise<string> {
  const { stdout } = await run("gh", [...args], {
    maxBuffer: 256 * 1024 * 1024,
    timeout: 120_000,
  });
  return stdout;
}

async function ghJson(args: readonly string[]): Promise<unknown> {
  const parsed: unknown = JSON.parse(await gh(args));
  return parsed;
}

function listPath(repo: string, kind: string): string {
  return `repos/${PROJECT_OWNER}/${repo}/${kind}/alerts?state=open&per_page=100`;
}

/**
A repository without a code-scanning analysis has no alerts, not an error.
*/
async function codeScanningPages(repo: string): Promise<unknown> {
  try {
    return await ghJson([
      "api",
      "--paginate",
      "--slurp",
      listPath(repo, "code-scanning"),
    ]);
  } catch (error) {
    const stderr =
      error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    if (stderr.includes(NO_ANALYSIS)) return [];
    throw error;
  }
}

async function triagesOf(repo: string): Promise<Triage[]> {
  const [dependabot, codeScanning, lock] = await Promise.all([
    ghJson(["api", "--paginate", "--slurp", listPath(repo, "dependabot")]),
    codeScanningPages(repo),
    ghJson([
      "api",
      "-H",
      "Accept: application/vnd.github.raw+json",
      `repos/${PROJECT_OWNER}/${repo}/contents/package-lock.json`,
    ]),
  ]);
  const lockfile = parseLockfile(lock);
  return [
    ...parseDependabotAlerts(dependabot).map((alert) =>
      triageDependabot(repo, alert, lockfile),
    ),
    ...parseCodeScanningAlerts(codeScanning).map((alert) =>
      triageCodeScanning(repo, alert),
    ),
  ];
}

async function readDrafts(): Promise<Draft[]> {
  const project = parseProject(
    await ghJson([
      "api",
      "graphql",
      "-f",
      `query=${PROJECT_QUERY}`,
      "-f",
      `owner=${PROJECT_OWNER}`,
      "-F",
      `number=${String(PROJECT_NUMBER)}`,
    ]),
  );
  const drafts: Draft[] = [];
  let after: string | undefined;
  do {
    const page = parseDraftsPage(
      await ghJson([
        "api",
        "graphql",
        "-f",
        `query=${DRAFTS_QUERY}`,
        "-f",
        `id=${project.id}`,
        ...(after === undefined ? [] : ["-f", `after=${after}`]),
      ]),
    );
    drafts.push(...page.drafts);
    after = page.next;
  } while (after !== undefined);
  return drafts;
}

function parseArgs(argv: readonly string[]): { mode: Mode; dryRun: boolean } {
  const words = argv.filter((arg) => arg !== "--dry-run");
  const [word = "list", ...rest] = words;
  const mode = MODES.find((known) => known === word);
  if (mode === undefined || rest.length > 0) {
    throw new Error("usage: npm run alerts -- [list|draft|sla] [--dry-run]");
  }
  return { mode, dryRun: argv.includes("--dry-run") };
}

async function main(): Promise<void> {
  const { mode, dryRun } = parseArgs(process.argv.slice(2));
  const [drafts, ...perRepo] = await Promise.all([
    readDrafts(),
    ...REPOS.map((repo) => triagesOf(repo)),
  ]);
  const plan = planRun(perRepo.flat(), drafts, new Date(), mode);
  console.log(formatReport(plan));
  const verb = dryRun ? "would" : "did";
  for (const draft of plan.create) {
    console.log(`${verb} draft: ${draft.title}`);
    if (dryRun) continue;
    await gh([
      "project",
      "item-create",
      String(PROJECT_NUMBER),
      "--owner",
      PROJECT_OWNER,
      "--title",
      draft.title,
      "--body",
      draft.body,
    ]);
  }
  for (const draft of plan.mark) {
    console.log(`${verb} mark past its window: ${draft.title}`);
    if (dryRun) continue;
    await gh([
      "project",
      "item-edit",
      "--id",
      draft.id,
      "--title",
      draft.title,
      "--body",
      draft.body,
    ]);
  }
  const isWrote = plan.create.length + plan.mark.length > 0;
  if (mode === "sla" && isWrote) process.exitCode = 1;
}

await main();
