/**
 * `npm run alerts`' logic (design 317), apart from `gh`: parsing the
 * alerts and the Project's drafts, classifying each alert, its window, and
 * what a run writes. Everything here takes data, so tests need no network.
 *
 * What it prints and writes names open alerts, so it goes only to stdout
 * and to private drafts in the Project, never to a file in the repo.
 */
import { satisfies } from "semver";
import { z } from "zod";

import { copiesOf, dependentsOf, doesAdmit } from "./lockfile";
import type { Lockfile } from "./lockfile";

const DAY_MS = 86_400_000;

/**
An untriaged alert gets its draft at this age, in days, from the weekly run.
*/
export const DRAFT_AFTER_DAYS = 7;

/**
A runtime or shipped alert rated high or critical is resolved in this many days.
*/
export const URGENT_DAYS = 14;

/**
Every other alert is resolved in this many days.
*/
export const STANDARD_DAYS = 30;

const packageSchema = z.object({ name: z.string() });
const scopeSchema = z.enum(["development", "runtime"]).nullable();
const patchedSchema = z.object({ identifier: z.string() }).nullable();
const alertNumberSchema = z.number().int();

const dependabotAlertSchema = z.object({
  number: alertNumberSchema,
  html_url: z.string(),
  created_at: z.string(),
  dependency: z.object({ package: packageSchema, scope: scopeSchema }),
  security_advisory: z.object({ severity: z.string(), summary: z.string() }),
  security_vulnerability: z.object({
    vulnerable_version_range: z.string(),
    first_patched_version: patchedSchema,
  }),
});

const locationSchema = z.object({
  path: z.string(),
  start_line: alertNumberSchema,
});
const nullableText = z.string().nullable();

const codeScanningAlertSchema = z.object({
  number: alertNumberSchema,
  html_url: z.string(),
  created_at: z.string(),
  rule: z.object({
    id: z.string(),
    severity: nullableText,
    security_severity_level: nullableText,
  }),
  most_recent_instance: z.object({ location: locationSchema }),
});

/**
`gh api --paginate --slurp` answers with an array of pages.
*/
function pagesOf<Item extends z.ZodType>(item: Item) {
  return z.array(z.array(item)).transform((pages) => pages.flat());
}

export type DependabotAlert = z.infer<typeof dependabotAlertSchema>;
export type CodeScanningAlert = z.infer<typeof codeScanningAlertSchema>;

export function parseDependabotAlerts(raw: unknown): DependabotAlert[] {
  return pagesOf(dependabotAlertSchema).parse(raw);
}

export function parseCodeScanningAlerts(raw: unknown): CodeScanningAlert[] {
  return pagesOf(codeScanningAlertSchema).parse(raw);
}

/**
One open alert, classified.
*/
export interface Triage {
  /**
  `<repo>/<tool>/<number>`: the line a draft carries to name its alert.
  */
  readonly key: string;
  readonly url: string;
  readonly openedAt: string;
  readonly severity: string;
  /**
  The package and its scope, or the rule.
  */
  readonly what: string;
  /**
  Why it is still open (Dependabot) or where it is (CodeQL).
  */
  readonly where: string;
  /**
  A runtime dependency, or code under `src/`.
  */
  readonly exposed: boolean;
  /**
  Alerts with one group share a draft: one package held by the same pins.
  */
  readonly group: string;
}

/**
GitHub writes ">= 7.0.0, < 7.30.1"; semver reads the same without commas.
*/
export function semverRange(githubRange: string): string {
  return githubRange.replaceAll(",", "");
}

/**
 * Why a Dependabot alert is still open, read from the lockfile: each
 * vulnerable copy's dependents either already take the patched version (a
 * refresh or the weekly PR fixes it) or pin below it.
 */
export function dependabotWhere(
  alert: DependabotAlert,
  lock: Lockfile,
): string {
  const name = alert.dependency.package.name;
  const range = semverRange(
    alert.security_vulnerability.vulnerable_version_range,
  );
  const copies = copiesOf(lock, name).filter((copy) => {
    const version = lock.packages[copy]?.version;
    return version !== undefined && satisfies(version, range);
  });
  if (copies.length === 0) return "not in the lockfile: closes on next scan";
  const patched = alert.security_vulnerability.first_patched_version;
  if (patched === null) return "no patched version yet";
  const blockers = new Set<string>();
  for (const copy of copies) {
    for (const dependent of dependentsOf(lock, copy)) {
      if (!doesAdmit(dependent.range, patched.identifier)) {
        blockers.add(
          `${dependent.name}@${dependent.version} wants ${dependent.range}`,
        );
      }
    }
  }
  return blockers.size === 0
    ? `awaiting-update: every dependent takes ${patched.identifier}`
    : `pinned: ${[...blockers].join("; ")} (fixed in ${patched.identifier})`;
}

/**
The "(fixed in …)" tail: alerts held by the same pins share a draft whatever their fix.
*/
const FIXED_IN = / \(fixed in [^)]*\)$/;

export function triageDependabot(
  repo: string,
  alert: DependabotAlert,
  lock: Lockfile,
): Triage {
  const scope = alert.dependency.scope ?? "unknown scope";
  const name = alert.dependency.package.name;
  const where = dependabotWhere(alert, lock);
  return {
    key: `${repo}/dependabot/${String(alert.number)}`,
    url: alert.html_url,
    openedAt: alert.created_at,
    severity: alert.security_advisory.severity,
    what: `${name} (${scope}): ${alert.security_advisory.summary}`,
    where,
    exposed: alert.dependency.scope === "runtime",
    group: `${repo}/dependabot ${name} ${where.replace(FIXED_IN, "")}`,
  };
}

const ZONES: readonly (readonly [prefix: string, zone: string])[] = [
  ["src/", "shipped"],
  ["test/", "test"],
  ["e2e/", "test"],
  ["design/", "archive"],
  ["plan/", "archive"],
];

/**
Where a path sits: shipped code, tests, the read-only archives, or tooling.
*/
export function zoneOf(path: string): string {
  return ZONES.find(([prefix]) => path.startsWith(prefix))?.[1] ?? "tooling";
}

export function triageCodeScanning(
  repo: string,
  alert: CodeScanningAlert,
): Triage {
  const { path, start_line: line } = alert.most_recent_instance.location;
  const zone = zoneOf(path);
  const key = `${repo}/codeql/${String(alert.number)}`;
  return {
    key,
    group: key,
    url: alert.html_url,
    openedAt: alert.created_at,
    severity:
      alert.rule.security_severity_level ?? alert.rule.severity ?? "unrated",
    what: alert.rule.id,
    where: `${zone}: ${path}:${String(line)}`,
    exposed: zone === "shipped",
  };
}

const SEVERE: ReadonlySet<string> = new Set(["high", "critical"]);

/**
The days an alert has to be resolved in.
*/
export function windowDays(triage: Triage): number {
  const isSevere = SEVERE.has(triage.severity);
  return isSevere && triage.exposed ? URGENT_DAYS : STANDARD_DAYS;
}

/**
Whole days from `openedAt` to `now`.
*/
export function ageDays(openedAt: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(openedAt)) / DAY_MS);
}

const DRAFTS_PAGE_SIZE = 100;

export const DRAFTS_QUERY = `query($id: ID!, $after: String) {
  node(id: $id) {
    ... on ProjectV2 {
      items(first: ${String(DRAFTS_PAGE_SIZE)}, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          status: fieldValueByName(name: "Status") {
            ... on ProjectV2ItemFieldSingleSelectValue { name }
          }
          content {
            __typename
            ... on DraftIssue { id title body }
          }
        }
      }
    }
  }
}`;

const pageInfoSchema = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});
const optionalText = z.string().optional();
const contentSchema = z
  .object({
    __typename: z.string(),
    id: optionalText,
    title: optionalText,
    body: optionalText,
  })
  .nullable();
const itemSchema = z.object({
  status: z.object({ name: optionalText }).nullable(),
  content: contentSchema,
});
const itemsSchema = z.object({
  pageInfo: pageInfoSchema,
  nodes: z.array(itemSchema),
});
const draftsResponseSchema = z.object({
  data: z.object({ node: z.object({ items: itemsSchema }) }),
});

/**
A draft in the Project that names one or more alerts.
*/
export interface Draft {
  /**
  The DraftIssue's id, which `gh project item-edit --id` takes.
  */
  readonly id: string;
  readonly keys: readonly string[];
  readonly title: string;
  readonly body: string;
  readonly done: boolean;
}

const KEY_LINES = /^alert-key: (\S+)$/gm;

export interface DraftsPage {
  readonly drafts: readonly Draft[];
  readonly next: string | undefined;
}

/**
One page of DRAFTS_QUERY: its drafts that carry an `alert-key` line.
*/
export function parseDraftsPage(raw: unknown): DraftsPage {
  const { pageInfo, nodes } = draftsResponseSchema.parse(raw).data.node.items;
  const drafts: Draft[] = [];
  for (const { status, content } of nodes) {
    if (content?.__typename !== "DraftIssue" || content.id === undefined) {
      continue;
    }
    const body = content.body ?? "";
    const keys = Array.from(
      body.matchAll(KEY_LINES),
      (match) => match[1] ?? "",
    );
    if (keys.length === 0) continue;
    drafts.push({
      id: content.id,
      keys,
      title: content.title ?? "",
      body,
      done: status?.name === "Done",
    });
  }
  const next = pageInfo.hasNextPage
    ? (pageInfo.endCursor ?? undefined)
    : undefined;
  return { drafts, next };
}

function isoDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function dueAt(triage: Triage): number {
  return Date.parse(triage.openedAt) + windowDays(triage) * DAY_MS;
}

export interface DraftText {
  readonly title: string;
  readonly body: string;
}

/**
One draft for a group of alerts: a key line each, then each alert.
*/
export function draftFor(group: readonly [Triage, ...Triage[]]): DraftText {
  const [first] = group;
  const subject = first.what.split(":", 1)[0] ?? "";
  const more = group.length > 1 ? ` and ${String(group.length - 1)} more` : "";
  const due = Math.min(...group.map((triage) => dueAt(triage)));
  return {
    title: `Alert ${first.key}${more}: ${subject}`,
    body: [
      ...group.map((triage) => `alert-key: ${triage.key}`),
      "",
      `Resolve by ${isoDay(due)}.`,
      "",
      ...group.flatMap((triage) => [
        `- ${triage.severity}, opened ${isoDay(Date.parse(triage.openedAt))}: ${triage.what}`,
        `  ${triage.where}`,
        `  ${triage.url}`,
      ]),
      "",
      "Disposition: the coordinator writes it here (fix in a lane, override, a dismissal for the owner, or wait for the update).",
    ].join("\n"),
  };
}

const PAST_LINE = /^past-window: /m;

export const MODES = ["list", "draft", "sla"] as const;

export type Mode = (typeof MODES)[number];

export type RowState = "untriaged" | "triaged" | "past window";

export interface Row {
  readonly triage: Triage;
  readonly age: number;
  readonly window: number;
  readonly state: RowState;
}

export interface Plan {
  readonly rows: readonly Row[];
  readonly create: readonly DraftText[];
  readonly mark: readonly (DraftText & { readonly id: string })[];
  /**
  Open drafts none of whose alerts is still open: the coordinator closes them.
  */
  readonly stale: readonly Draft[];
}

function stateOf(isPast: boolean, isDrafted: boolean): RowState {
  if (isPast) return "past window";
  return isDrafted ? "triaged" : "untriaged";
}

function rowOf(triage: Triage, isDrafted: boolean, now: Date): Row {
  const age = ageDays(triage.openedAt, now);
  const window = windowDays(triage);
  return { triage, age, window, state: stateOf(age >= window, isDrafted) };
}

/**
The untriaged alerts this run drafts, grouped by what holds them open.
*/
function draftsToCreate(rows: readonly Row[], mode: Mode): DraftText[] {
  const groups = new Map<string, [Triage, ...Triage[]]>();
  for (const { triage, age } of rows) {
    const isDue =
      mode === "draft" || (mode === "sla" && age >= DRAFT_AFTER_DAYS);
    if (!isDue) continue;
    const group = groups.get(triage.group);
    if (group === undefined) groups.set(triage.group, [triage]);
    else group.push(triage);
  }
  return Array.from(groups.values(), (group) => draftFor(group));
}

/**
Drafts with an alert past its window and no mark yet, each once.
*/
function draftsToMark(
  rows: readonly Row[],
  byKey: ReadonlyMap<string, Draft>,
  now: Date,
): (DraftText & { id: string })[] {
  const marked: (DraftText & { id: string })[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const draft = byKey.get(row.triage.key);
    if (
      draft === undefined ||
      row.state !== "past window" ||
      seen.has(draft.id) ||
      PAST_LINE.test(draft.body)
    )
      continue;
    seen.add(draft.id);
    marked.push({
      id: draft.id,
      title: draft.title,
      body: `${draft.body}\n\npast-window: ${isoDay(now.getTime())}`,
    });
  }
  return marked;
}

/**
 * What a run writes. `draft` drafts every untriaged alert (wave start);
 * `sla` drafts those open DRAFT_AFTER_DAYS and marks, once, a draft one
 * of whose alerts is past its window (the weekly run); `list` writes
 * nothing.
 */
export function planRun(
  triages: readonly Triage[],
  drafts: readonly Draft[],
  now: Date,
  mode: Mode,
): Plan {
  const byKey = new Map<string, Draft>();
  for (const draft of drafts) {
    for (const key of draft.keys) byKey.set(key, draft);
  }
  const rows = triages.map((triage) =>
    rowOf(triage, byKey.has(triage.key), now),
  );
  const untriaged = rows.filter((row) => !byKey.has(row.triage.key));
  const open = new Set(triages.map((triage) => triage.key));
  const stale = drafts.filter(
    (draft) => !draft.done && draft.keys.every((key) => !open.has(key)),
  );
  return {
    rows,
    create: draftsToCreate(untriaged, mode),
    mark: mode === "sla" ? draftsToMark(rows, byKey, now) : [],
    stale,
  };
}

/**
The table `npm run alerts` prints, worst state first.
*/
export function formatReport(plan: Plan): string {
  const order: readonly RowState[] = ["past window", "untriaged", "triaged"];
  const lines: string[] = [];
  for (const state of order) {
    const rows = plan.rows.filter((row) => row.state === state);
    if (rows.length === 0) continue;
    lines.push(`${state} (${String(rows.length)})`);
    for (const { triage, age, window } of rows) {
      lines.push(
        `  ${triage.key}  ${triage.severity}  ${String(age)}/${String(window)}d  ${triage.what}`,
        `      ${triage.where}`,
      );
    }
  }
  if (plan.stale.length > 0) {
    lines.push(`drafts whose alerts closed (${String(plan.stale.length)})`);
    for (const draft of plan.stale) lines.push(`  ${draft.title}`);
  }
  if (lines.length === 0) lines.push("no open alerts");
  return lines.join("\n");
}
