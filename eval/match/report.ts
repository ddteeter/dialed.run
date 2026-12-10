import { fileURLToPath } from "node:url";

import {
  isMatchKind,
  KINDS,
  type Kind,
  loadCases,
  type MatchCase,
  NEW,
} from "./cases";
import { readFacts } from "./facts";
import {
  costOf,
  type DecisionRecord,
  decisionRecordSchema,
  type FactsRecord,
  readLog,
} from "./records";
import { applyRules, cleanedName, type RuleOutcome } from "./rules";
import { MODEL_ARMS, type ModelArm } from "./run";

/**
 * The design-364 match eval's tables, as Markdown on stdout, from the raw
 * logs in `eval/pages/364-runs/`: `npx tsx eval/match/report.ts`. The prose
 * of `eval/results-364.md` is written around them.
 *
 * Scoring (design 364, eval plan): a **wrong match** is a product picked
 * when gold is new, or the wrong product picked. Each model arm's
 * threshold is the lowest at which no run of the three makes one. A failed
 * call is new (law 5), as production's fallback makes it.
 */

const REPS = 3;
const PASS_SHARE = 0.7;
const PASS_P90_MS = 2000;

interface Row {
  one: MatchCase;
  facts: FactsRecord;
  rules: RuleOutcome;
}

function rowsOf(): Row[] {
  const facts = readFacts();
  return loadCases().map((one) => {
    const record = facts.get(one.id);
    if (record === undefined) throw new Error(`no facts for ${one.id}`);
    return { one, facts: record, rules: applyRules(one, record.facts) };
  });
}

type Pick = (row: Row, rep: number) => string;

/**
The rules' own answer: exact is that product, anything else is new.
*/
const baseline = ({ rules }: Row): string =>
  rules.rule === "exact" ? rules.key : NEW;

function modelPick(
  records: ReadonlyMap<string, DecisionRecord>,
  threshold: number,
): Pick {
  return (row, rep) => {
    const { one, rules } = row;
    if (rules.rule !== "model") return baseline(row);
    const said = records.get(`${String(rep)}|${one.id}`);
    if (
      said?.outcome !== "ok" ||
      said.choice === undefined ||
      said.choice === NEW
    )
      return NEW;
    return (said.probability ?? 0) >= threshold ? said.choice : NEW;
  };
}

interface Tally {
  right: number;
  wrong: number;
}

/**
The set's true matches: the bar's 70% is of these.
*/
function matchCount(rows: readonly Row[]): number {
  return rows.filter((row) => isMatchKind(row.one.kind)).length;
}

function isWrong(row: Row, picked: string): boolean {
  return picked !== NEW && picked !== row.one.gold;
}

function isRightMatch(row: Row, picked: string): boolean {
  return picked !== NEW && picked === row.one.gold;
}

function tally(rows: readonly Row[], pick: Pick, rep: number): Tally {
  let right = 0;
  let wrong = 0;
  for (const row of rows) {
    const picked = pick(row, rep);
    if (isRightMatch(row, picked)) right += 1;
    if (isWrong(row, picked)) wrong += 1;
  }
  return { right, wrong };
}

function totalWrong(rows: readonly Row[], pick: Pick): number {
  let wrong = 0;
  for (let rep = 1; rep <= REPS; rep++) wrong += tally(rows, pick, rep).wrong;
  return wrong;
}

function recordsOf(arm: ModelArm): Map<string, DecisionRecord> {
  return new Map(
    readLog(arm, decisionRecordSchema).map((record) => [
      `${String(record.rep)}|${record.caseId}`,
      record,
    ]),
  );
}

/**
 * The lowest threshold with no wrong match over every run: the next
 * probability up from each candidate cut, tried in order. Infinity when
 * only refusing every model match does it.
 */
function lowestSafe(
  rows: readonly Row[],
  records: ReadonlyMap<string, DecisionRecord>,
  all: readonly DecisionRecord[],
): number {
  const cuts = [
    0,
    ...new Set(
      all
        .filter(
          (record) => record.choice !== NEW && record.choice !== undefined,
        )
        .map((record) => record.probability ?? 0),
    ),
  ].toSorted((a, b) => a - b);
  for (const cut of cuts) {
    if (totalWrong(rows, modelPick(records, cut)) === 0) return cut;
  }
  return Infinity;
}

function percentile(values: readonly number[], share: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  if (sorted.length === 0) return NaN;
  const at = Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1);
  return sorted[Math.max(0, at)] ?? NaN;
}

function seconds(ms: number): string {
  return Number.isNaN(ms) ? "–" : (ms / 1000).toFixed(2);
}

function kindCounts(rows: readonly Row[], pick: Pick): string {
  return KINDS.map((kind: Kind) => {
    const ofKind = rows.filter((row) => row.one.kind === kind);
    const counts = [1, 2, 3].map(
      (rep) =>
        ofKind.filter((row) =>
          isMatchKind(kind)
            ? isRightMatch(row, pick(row, rep))
            : isWrong(row, pick(row, rep)),
        ).length,
    );
    return `${kind} ${counts.join("/")} of ${String(ofKind.length)}`;
  }).join("; ");
}

function printSet(rows: readonly Row[]): void {
  const matches = rows.filter((row) => isMatchKind(row.one.kind));
  console.log("## Set\n");
  console.log(
    `cases ${String(rows.length)}; match ${String(matches.length)} (discontinued ${String(rows.filter((row) => row.one.kind === "match-discontinued").length)}); new ${String(rows.length - matches.length)}`,
  );
  for (const kind of KINDS) {
    console.log(
      `- ${kind}: ${String(rows.filter((row) => row.one.kind === kind).length)}`,
    );
  }
  const collapsed = rows.filter((row) => row.one.collapsed.length > 0);
  const remapped = rows.filter(
    (row) => row.one.gold !== row.one.goldAsLabelled,
  );
  const collapses = collapsed.map((row) => {
    const pairs = row.one.collapsed.map((c) => c.dropped + "→" + c.kept);
    return `${row.one.id} (${pairs.join(", ")})`;
  });
  const remaps = remapped.map(
    (row) => `${row.one.id} ${row.one.goldAsLabelled}→${row.one.gold}`,
  );
  console.log(
    `\ncollapsed: ${String(collapsed.length)} cases: ${collapses.join("; ")}`,
  );
  console.log(
    `gold remapped: ${String(remapped.length)}: ${remaps.join("; ")}`,
  );
}

function printFacts(rows: readonly Row[]): void {
  console.log("\n## Reads\n");
  const fetched = rows.filter((row) => row.facts.fetched).length;
  const failed = rows.filter((row) => row.facts.fetchError !== undefined);
  const noName = rows.filter((row) => (row.facts.facts.name ?? "") === "");
  const modelNamed = rows.filter(
    (row) =>
      row.facts.ladderName === undefined && row.facts.facts.name !== undefined,
  );
  const withCodes = rows.filter((row) => row.facts.facts.codes.length > 0);
  const usage = rows.flatMap((row) => row.facts.usage);
  console.log(
    `fetched ${String(fetched)}; fetch failed ${String(failed.length)} (${failed.map((row) => row.one.id).join(", ")}); no name ${String(noName.length)}; name from the model ${String(modelNamed.length)}; pages with codes ${String(withCodes.length)}; extraction calls ${String(usage.length)}, $${costOf(usage).toFixed(4)}`,
  );
  console.log(
    "\n| case | kind | gold | name as read | cleaned | rule | candidates |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  for (const row of rows) {
    const { rules } = row;
    let candidates = rules.rule === "exact" ? rules.key : "";
    if (rules.rule === "model") {
      candidates = rules.candidates
        .map((c) => c.key + (c.key === row.one.gold ? "*" : ""))
        .join(" ");
    }
    console.log(
      `| ${row.one.id} | ${row.one.kind} | ${row.one.gold} | ${(row.facts.facts.name ?? "–").replaceAll("|", "/")} | ${cleanedName(row.one, row.facts.facts).replaceAll("|", "/")} | ${rules.rule} | ${candidates} |`,
    );
  }
}

function printRules(rows: readonly Row[]): void {
  console.log("\n## Rules 2 and 3\n");
  const count = (rule: RuleOutcome["rule"]) =>
    rows.filter((row) => row.rules.rule === rule).length;
  console.log(
    `exact ${String(count("exact"))}, far ${String(count("far"))}, reach rule 4 ${String(count("model"))}`,
  );
  const matches = rows.filter((row) => isMatchKind(row.one.kind));
  const exactRight = matches.filter(
    (row) => row.rules.rule === "exact" && row.rules.key === row.one.gold,
  );
  const exactWrong = rows.filter(
    (row) => row.rules.rule === "exact" && row.rules.key !== row.one.gold,
  );
  const far = matches.filter((row) => row.rules.rule === "far");
  const goldShown = matches.filter(
    (row) =>
      row.rules.rule === "model" &&
      row.rules.candidates.some((c) => c.key === row.one.gold),
  );
  const reachedNoGold = matches.filter(
    (row) =>
      row.rules.rule === "model" &&
      row.rules.candidates.every((c) => c.key !== row.one.gold),
  );
  console.log(
    `true matches: exact ${String(exactRight.length)}; gold shown to the model ${String(goldShown.length)}; reached rule 4 without gold among candidates ${String(reachedNoGold.length)} (${reachedNoGold.map((row) => row.one.id).join(", ")}); called far ${String(far.length)} (${far.map((row) => row.one.id).join(", ")})`,
  );
  console.log(
    `rule 2 wrong: ${String(exactWrong.length)} (${exactWrong.map((row) => row.one.id).join(", ")})`,
  );
  console.log(
    `new cases reaching rule 4: ${String(rows.filter((row) => !isMatchKind(row.one.kind) && row.rules.rule === "model").length)}`,
  );
  printTitleSensitivity(matches);
}

/**
 * Rule 3's recall had the name been the page title the set records
 * (`incoming.title`) rather than what the read found: how much of the
 * loss is the read's.
 */
function printTitleSensitivity(matches: readonly Row[]): void {
  const byTitle = matches.map((row) => ({
    row,
    rules: applyRules(row.one, { name: row.one.incoming.title, codes: [] }),
  }));
  const reached = byTitle.filter(
    ({ row, rules }) =>
      (rules.rule === "exact" && rules.key === row.one.gold) ||
      (rules.rule === "model" &&
        rules.candidates.some((c) => c.key === row.one.gold)),
  );
  const far = byTitle.filter(({ rules }) => rules.rule === "far");
  console.log(
    `with the title as the name: true matches exact or shown ${String(reached.length)}; far ${String(far.length)} (${far.map(({ row }) => row.one.id).join(", ")})`,
  );
}

function printArm(
  rows: readonly Row[],
  name: string,
  pick: Pick,
  extra: string,
): void {
  const runs = [1, 2, 3].map((rep) => tally(rows, pick, rep));
  const share = Math.min(...runs.map((run) => run.right)) / matchCount(rows);
  console.log(
    `| ${name} | ${extra} | ${runs.map((run) => String(run.right)).join(" / ")} | ${String(runs.reduce((sum, run) => sum + run.wrong, 0))} | ${(share * 100).toFixed(0)}% |`,
  );
  console.log(
    `  per kind (runs 1/2/3; match kinds: right matches, new kinds: wrong matches): ${kindCounts(rows, pick)}`,
  );
}

function described(record: DecisionRecord): string {
  const said = record.choice ?? record.outcome;
  const probability = (record.probability ?? 0).toFixed(3);
  return `${record.caseId} r${String(record.rep)} ${said} ${probability}`;
}

/**
The records whose case is in `rows` and that `isWanted` keeps against its row.
*/
function recordsWhere(
  rows: readonly Row[],
  records: readonly DecisionRecord[],
  isWanted: (row: Row, record: DecisionRecord) => boolean,
): DecisionRecord[] {
  return records.filter((record) => {
    const row = rows.find((one) => one.one.id === record.caseId);
    return row !== undefined && isWanted(row, record);
  });
}

function printModelArm(rows: readonly Row[], arm: ModelArm): void {
  const records = recordsOf(arm);
  const all = readLog(arm, decisionRecordSchema);
  // Rule 2's wrong matches are made before the model is asked, and no
  // threshold moves them: the threshold is set on the model's own.
  const asked = rows.filter((row) => row.rules.rule === "model");
  const threshold = lowestSafe(asked, records, all);
  const latencies = all.map((record) => record.latencyMs);
  const ok = all.filter((record) => record.outcome === "ok");
  const failures = all.length - ok.length;
  const usage = ok.flatMap((record) => record.usage);
  const perCall = ok.length === 0 ? 0 : costOf(usage) / ok.length;
  const input =
    usage.reduce((sum, one) => sum + one.input, 0) / Math.max(1, ok.length);
  const output =
    usage.reduce((sum, one) => sum + one.output, 0) / Math.max(1, ok.length);
  const p90 = percentile(latencies, 0.9);
  printArm(
    rows,
    arm,
    modelPick(records, threshold),
    `threshold ${Number.isFinite(threshold) ? threshold.toFixed(4) : "none"}; calls ${String(all.length)} (failed ${String(failures)}); p50 ${seconds(percentile(latencies, 0.5))} s, p90 ${seconds(p90)} s; tokens in ${input.toFixed(0)} out ${output.toFixed(0)}; $${(perCall * 1000).toFixed(3)} / 1000 decisions`,
  );
  const runs = [1, 2, 3].map((rep) =>
    tally(rows, modelPick(records, threshold), rep),
  );
  const isPass =
    Number.isFinite(threshold) &&
    totalWrong(rows, modelPick(records, threshold)) === 0 &&
    Math.min(...runs.map((run) => run.right)) >=
      PASS_SHARE * matchCount(rows) &&
    p90 <= PASS_P90_MS;
  console.log(
    `  pass: ${isPass ? "yes" : "no"}; spent $${costOf(usage).toFixed(4)}`,
  );
  const anyConfidence = modelPick(records, 0);
  const rightAtZero = [1, 2, 3].map((rep) =>
    String(tally(rows, anyConfidence, rep).right),
  );
  console.log(
    `  at threshold 0: right ${rightAtZero.join("/")}, wrong ${String(totalWrong(rows, anyConfidence))}`,
  );
  console.log(`  at threshold 0, per kind: ${kindCounts(rows, anyConfidence)}`);
  const wrongs = recordsWhere(
    rows,
    all,
    (row, record) => record.choice !== undefined && isWrong(row, record.choice),
  );
  console.log(
    `  wrong picks at any confidence: ${wrongs.map((record) => described(record)).join("; ") || "none"}`,
  );
  const missed = recordsWhere(
    rows,
    all,
    (row, record) =>
      isMatchKind(row.one.kind) && record.choice !== row.one.gold,
  );
  console.log(
    `  true matches not picked: ${missed.map((record) => described(record)).join("; ") || "none"}`,
  );
  const rightProbs = recordsWhere(
    rows,
    all,
    (row, record) => record.choice === row.one.gold && record.choice !== NEW,
  ).map((record) => (record.probability ?? 0).toFixed(3));
  console.log(`  right-pick probabilities: ${rightProbs.join(" ")}`);
}

function main(): void {
  const rows = rowsOf();
  printSet(rows);
  printFacts(rows);
  printRules(rows);
  console.log("\n## Arms\n");
  console.log(
    `| arm | detail | true matches (runs 1/2/3) of ${String(matchCount(rows))} | wrong matches, all runs | worst run |`,
  );
  console.log("| --- | --- | --- | --- | --- |");
  printArm(rows, "baseline", baseline, "rules 2–3 only");
  for (const arm of MODEL_ARMS) printModelArm(rows, arm);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
