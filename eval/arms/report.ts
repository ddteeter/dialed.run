import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isHomeLanding } from "../../src/modules/enrichment/home-landing";
import { pageTextFor } from "../../src/modules/enrichment/model/page-text";
import { CORPUS } from "../corpus";
import { cachedPage } from "../page-cache";
import { writeReport } from "../write-report";
import { perField, SCORED_FIELDS, type ScoredField } from "./contract";
import { type GoldEntry, loadGold } from "./gold";
import { type CallRecord, type Meter, outcomes, type Usage } from "./record";
import { readRecords, RUNS } from "./run";
import { type AnswerScores, type FieldScore, scoreAnswer } from "./score";

/**
 * The design-318 report: `tsx eval/arms/report.ts` re-cuts
 * `eval/results-318.md` from the raw log, so the tables can change without
 * asking any model again.
 */

/**
 * Dollars per million tokens. Sources, read 2026-12-01:
 * - Luna: OpenAI's pricing page, Standard, short context (≤272K input).
 * - Decisions: its guide — $0.10/M uncached input, output not charged;
 *   cache rates are `gpt-6-luna`'s.
 * - Clairic: the owner's figure on #1420 ($0.24/M input from 2026-12-01,
 *   output free). Cloudflare's model page still read $0.10/M that day.
 * - Clef: Cloudflare's model page, $0.24/M input, output not charged.
 */
const PRICES: Record<Meter, { input: number; cached: number; output: number }> =
  {
    "gpt-5.6-luna": { input: 0.2, cached: 0.02, output: 1.2 },
    "gpt-6-luna": { input: 0.1, cached: 0.01, output: 0.5 },
    decisions: { input: 0.1, cached: 0.01, output: 0 },
    clairic: { input: 0.24, cached: 0.24, output: 0 },
    clef: { input: 0.24, cached: 0.24, output: 0 },
  };

const OUT_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "results-318.md",
);

const ARM_ORDER = [
  "gpt-5.6-luna",
  "gpt-6-luna@none",
  "gpt-6-luna@low",
  "gpt-6-luna@default",
  "decisions+gpt-6-luna@none",
  "decisions+gpt-6-luna@low",
  "decisions+gpt-6-luna@default",
  "clairic",
  "clairic+clef",
];

const CHOICE_SCORED: readonly ScoredField[] = [
  "category",
  "type",
  "layer",
  "weight",
  "fabric",
  "windResistant",
  "waterResistant",
];

const HEADINGS: Record<ScoredField, string> = {
  name: "name",
  brand: "brand",
  category: "cat",
  type: "type",
  layer: "layer",
  weight: "weight",
  fabric: "fabric",
  windResistant: "wind",
  waterResistant: "water",
  composition: "comp",
};

interface Scored {
  record: CallRecord;
  scores: AnswerScores;
}

/**
The share of the given fields, over every call, that were scored correct.
*/
function shareCorrect(
  list: readonly Scored[],
  fields: readonly ScoredField[],
): number {
  const right = list.reduce(
    (sum, s) =>
      sum + fields.filter((field) => s.scores[field].isCorrect).length,
    0,
  );
  return right / (list.length * fields.length);
}

function costOf(usage: readonly Usage[]): number {
  let dollars = 0;
  for (const meter of usage) {
    const price = PRICES[meter.meter];
    const uncached = meter.input - meter.cachedInput;
    dollars +=
      (uncached * price.input +
        meter.cachedInput * price.cached +
        meter.output * price.output) /
      1_000_000;
  }
  return dollars;
}

/**
A failed call is wrong on every field, abstentions included.
*/
function failed(score: FieldScore): FieldScore {
  return { isCorrect: false, isLenient: false, isGoldNull: score.isGoldNull };
}

function scoresFor(
  record: CallRecord,
  gold: GoldEntry,
  pageText: string,
): AnswerScores {
  const scores = scoreAnswer(record.answer, gold, pageText);
  if (record.outcome === "ok") return scores;
  return {
    ...perField((field) => failed(scores[field])),
    compositionDetail: {
      fibres: failed(scores.compositionDetail.fibres),
      parts: failed(scores.compositionDetail.parts),
    },
  };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(Math.max(rank, 0), sorted.length - 1)] ?? NaN;
}

/**
 * The probability that a randomly chosen positive outranks a randomly
 * chosen negative, ties counting half: 0.5 is a coin, 1 is perfect.
 */
function auroc(pairs: readonly { score: number; positive: boolean }[]): number {
  const positives = pairs.filter((pair) => pair.positive);
  const negatives = pairs.filter((pair) => !pair.positive);
  if (positives.length === 0 || negatives.length === 0) return NaN;
  let wins = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive.score > negative.score) wins += 1;
      else if (positive.score === negative.score) wins += 0.5;
    }
  }
  return wins / (positives.length * negatives.length);
}

const fixed = (value: number, digits = 1): string =>
  Number.isNaN(value) ? "–" : value.toFixed(digits);

function row(cells: readonly string[]): string {
  return `| ${cells.join(" | ")} |`;
}

function table(header: readonly string[], rows: readonly string[][]): string {
  return [
    row(header),
    row(header.map(() => "---")),
    ...rows.map((cells) => row(cells)),
  ].join("\n");
}

/**
 * Production's home-redirect guard (owner, 2026-12-01, `isHomeLanding`):
 * a fetch that landed on the shop's home page is a miss before the model
 * is asked. Applied after the fact to the chosen arm's own records, on the
 * pages whose landing the corpus records: there the read answers nothing,
 * spends nothing and takes no model time. No model is asked again.
 */
const GUARDED_ARM = "gpt-6-luna@none";

const GUARDED_MISS: Pick<
  CallRecord,
  "outcome" | "detail" | "answer" | "signals" | "usage" | "latencyMs"
> = {
  outcome: "ok",
  detail: "landed on the shop's home page",
  answer: {},
  signals: {},
  usage: [],
  latencyMs: 0,
};

function withHomeGuard(records: readonly CallRecord[]): CallRecord[] {
  const homes = new Set(
    CORPUS.filter(
      (entry) => entry.landedAt !== undefined && isHomeLanding(entry.landedAt),
    ).map((entry) => entry.url),
  );
  return records.map((record) => ({
    ...record,
    arm: `${record.arm}+home-guard`,
    ...(homes.has(record.url) && GUARDED_MISS),
  }));
}

/**
Each arm's records, with the guarded arm's re-score after it.
*/
function recordsOf(arm: string): [string, CallRecord[]][] {
  const records = readRecords(arm);
  return arm === GUARDED_ARM
    ? [
        [arm, records],
        [`${arm}+home-guard`, withHomeGuard(records)],
      ]
    : [[arm, records]];
}

function main(): void {
  const gold = loadGold();
  const pageTexts = new Map(
    CORPUS.map((entry) => {
      const html = cachedPage(entry.url);
      if (html === undefined) throw new Error(`not cached: ${entry.url}`);
      return [entry.url, pageTextFor(html)];
    }),
  );
  const present = new Set(
    readdirSync(RUNS)
      .filter((file) => file.endsWith(".jsonl"))
      .flatMap((file) => readRecords(path.basename(file, ".jsonl")))
      .map((record) => record.arm),
  );
  const arms = ARM_ORDER.filter((arm) => present.has(arm));
  const scored = new Map<string, Scored[]>(
    arms
      .flatMap((arm) => recordsOf(arm))
      .map(([arm, records]) => [
        arm,
        records.map((record) => {
          const entry = gold.get(record.url);
          const text = pageTexts.get(record.url);
          if (entry === undefined || text === undefined) {
            throw new Error(`no gold or page for ${record.url}`);
          }
          return { record, scores: scoresFor(record, entry, text) };
        }),
      ]),
  );

  const sections = [
    header(scored),
    NOTES,
    pagesTable(gold),
    accuracyTable(scored),
    speedTable(scored),
    calibrationTables(scored),
    missesSection(scored, gold),
  ];
  writeReport({
    scriptUrl: import.meta.url,
    markdown: `${sections.join("\n\n")}\n`,
    covered: CORPUS.length,
    total: CORPUS.length,
    noun: "pages",
    outFile: OUT_FILE,
  });
}

/**
How the run was made, where it departs from the plain reading of the arms.
*/
const NOTES = [
  "## Notes on the run",
  "",
  "- **Arm 3's text half runs at effort `none`.** Of arm 2's three efforts, `none` scored at least as well as `low` and the default on name, brand and composition in the first full run, and was the fastest; so arm 3 pairs Decisions with `gpt-6-luna@none`.",
  "- **Arm 4b (Clairic + Clef) was run** because Clairic's own choice fields trailed the OpenAI arms in the first full run. Its latency is the pair's wall time, which is Clairic's.",
  "- **Fourteen Clairic calls were re-run.** Wrangler's OAuth token expired about an hour into the first run and every later call got `401 Authentication error` from Cloudflare — our credential, not the model. Those records were removed and re-asked with a token refreshed between pages.",
  "- **The structured arms are told what each field means** (`FIELD_GUIDE` in `eval/arms/contract.ts`, carried as the schema's descriptions), with production's prompt otherwise restated; Decisions, Clairic and Clef get the same text as instructions. `imageUrl` is left out of the schema (out of scope), so token counts run a little under production's.",
  "- **Prompt caching is defeated on purpose** with a unique `prompt_cache_key` per call: production reads each page once.",
  "- **p05 and p12 hold no product** (a redirect to Satisfy's home page and a Smartwool 404). The page URL in the prompt still names the product, so an arm that names it there has read the URL, not the page.",
  "- **`gpt-6-luna@none+home-guard` is `@none`'s own records under production's home-redirect guard** (`isHomeLanding`, the owner's pick, 2026-12-01). On a page whose fetch landed on the shop's home page, the read is a miss before the model is asked: it answers nothing, spends nothing and takes no model time. `corpus.json`'s `landedAt` records where the production fetch path (Firecrawl's final URL, read 2026-12-01) ended; p05 is the only page it moves. No model was asked again.",
].join("\n");

function header(scored: ReadonlyMap<string, Scored[]>): string {
  let reps = 0;
  for (const list of scored.values()) {
    for (const s of list) reps = Math.max(reps, s.record.rep);
  }
  const prices = table(
    ["meter", "input $/M", "cached input $/M", "output $/M"],
    Object.entries(PRICES).map(([meter, price]) => [
      `\`${meter}\``,
      price.input.toFixed(2),
      price.cached.toFixed(2),
      price.output.toFixed(2),
    ]),
  );
  return [
    "# Extraction eval — design 318 (#1420)",
    "",
    `Generated by \`tsx eval/arms/report.ts\` from the raw log in \`eval/pages/318-runs/\` (gitignored). ${String(CORPUS.length)} pages × ${String(reps)} runs per arm; every arm is shown the same \`pageTextFor\` text. Gold labels: \`eval/gold.json\`, rubric \`eval/gold.md\`. Timeout 120 s; failures score wrong on every field.`,
    "",
    "Prices (per million tokens). Luna: OpenAI pricing page, Standard, short context. Decisions: the Decisions guide ($0.10/M input, output not charged). Clairic: the owner's figure on #1420 ($0.24/M from 2026-12-01; Cloudflare's model page still read $0.10/M on 2026-12-01). Clef: Cloudflare's model page.",
    "",
    prices,
  ].join("\n");
}

function pagesTable(gold: ReadonlyMap<string, GoldEntry>): string {
  return [
    "## Pages",
    "",
    table(
      ["#", "brand", "gold name"],
      CORPUS.map((entry, index) => [
        `p${String(index).padStart(2, "0")}`,
        entry.brand,
        gold.get(entry.url)?.name[0] ?? "(not on the page)",
      ]),
    ),
  ].join("\n");
}

function accuracyTable(scored: ReadonlyMap<string, Scored[]>): string {
  const rows = [...scored].map(([arm, list]) => {
    const reps = new Set(list.map((s) => s.record.rep)).size;
    const per = (pick: (s: AnswerScores) => FieldScore, isLenient = false) =>
      list.filter((s) =>
        isLenient ? pick(s.scores).isLenient : pick(s.scores).isCorrect,
      ).length / reps;
    const cells = SCORED_FIELDS.map((field) => {
      const strict = fixed(per((s) => s[field]));
      return field === "windResistant" || field === "waterResistant"
        ? `${strict} (${fixed(per((s) => s[field], true))})`
        : strict;
    });
    const fibres = fixed(per((s) => s.compositionDetail.fibres));
    const parts = fixed(per((s) => s.compositionDetail.parts));
    let nullRight = 0;
    let nullAll = 0;
    for (const s of list) {
      for (const field of SCORED_FIELDS) {
        if (!s.scores[field].isGoldNull) continue;
        nullAll += 1;
        if (s.scores[field].isCorrect) nullRight += 1;
      }
    }
    const choice = shareCorrect(list, CHOICE_SCORED);
    const all = shareCorrect(list, SCORED_FIELDS);
    return [
      `\`${arm}\``,
      ...cells,
      fibres,
      parts,
      `${String(nullRight)}/${String(nullAll)}`,
      `${fixed(choice * 100, 0)}%`,
      `${fixed(all * 100, 0)}%`,
    ];
  });
  return [
    "## Accuracy per field",
    "",
    `Correct answers out of ${String(CORPUS.length)}, averaged over the runs. Wind and water show the lenient score in brackets (\`false\` where the page says nothing counted right). **comp** is strict (every gold fibre and percentage in the verbatim, and the verbatim copied from the page); **fibres** drops the copy check; **parts** scores the parsed parts. **gold-null** counts abstentions on fields whose gold is "not stated" (all runs, all fields). **choice** is the seven choice fields together; **all** is the ten scored fields.`,
    "",
    table(
      [
        "arm",
        ...SCORED_FIELDS.map((field) => HEADINGS[field]),
        "fibres",
        "parts",
        "gold-null",
        "choice",
        "all",
      ],
      rows,
    ),
  ].join("\n");
}

function speedTable(scored: ReadonlyMap<string, Scored[]>): string {
  const rows = [...scored].map(([arm, list]) => {
    const latencies = list
      .map((s) => s.record.latencyMs / 1000)
      .toSorted((a, b) => a - b);
    const ok = list.filter((s) => s.record.outcome === "ok");
    const count = (outcome: string) =>
      String(list.filter((s) => s.record.outcome === outcome).length);
    const mean = (pick: (u: Usage) => number) =>
      ok.reduce(
        (sum, s) => sum + s.record.usage.reduce((t, u) => t + pick(u), 0),
        0,
      ) / Math.max(ok.length, 1);
    const cost =
      ok.reduce((sum, s) => sum + costOf(s.record.usage), 0) /
      Math.max(ok.length, 1);
    return [
      `\`${arm}\``,
      String(list.length),
      ...outcomes.map((outcome) => count(outcome)),
      fixed(percentile(latencies, 50)),
      fixed(percentile(latencies, 90)),
      fixed(latencies.at(-1) ?? NaN),
      fixed(
        mean((u) => u.input),
        0,
      ),
      `${fixed(
        mean((u) => u.output),
        0,
      )} (${fixed(
        mean((u) => u.reasoning),
        0,
      )})`,
      `$${cost.toFixed(5)}`,
      `$${(cost * 1000).toFixed(2)}`,
    ];
  });
  return [
    "## Latency, tokens and cost",
    "",
    "Latency is wall time per read across every call, failures included (arm 3: the two calls sent together). Tokens and cost are means over answered calls; output tokens include reasoning (in brackets).",
    "",
    table(
      [
        "arm",
        "calls",
        ...outcomes,
        "p50 s",
        "p90 s",
        "max s",
        "in tokens",
        "out tokens (reasoning)",
        "cost / read",
        "cost / 1000 reads",
      ],
      rows,
    ),
  ].join("\n");
}

const BUCKETS = [
  { label: "< 0.5", low: 0, high: 0.5 },
  { label: "0.5–0.8", low: 0.5, high: 0.8 },
  { label: "0.8–0.95", low: 0.8, high: 0.95 },
  { label: "≥ 0.95", low: 0.95, high: Infinity },
];

interface Judged {
  field: ScoredField;
  confidence: number;
  pNull: number | undefined;
  isCorrect: boolean;
}

function judged(list: readonly Scored[]): Judged[] {
  const out: Judged[] = [];
  for (const s of list) {
    if (s.record.outcome !== "ok") continue;
    for (const field of SCORED_FIELDS) {
      const signal = s.record.signals[field];
      if (signal?.confidence === undefined) continue;
      out.push({
        field,
        confidence: signal.confidence,
        pNull: signal.pNull,
        isCorrect: s.scores[field].isCorrect,
      });
    }
  }
  return out;
}

function calibrationTables(scored: ReadonlyMap<string, Scored[]>): string {
  const withSignals = [...scored].filter(([, list]) => judged(list).length > 0);
  const overall = withSignals.map(([arm, list]) => {
    const all = judged(list);
    const buckets = BUCKETS.map((bucket) => {
      const inside = all.filter(
        (j) => j.confidence >= bucket.low && j.confidence < bucket.high,
      );
      const right = inside.filter((j) => j.isCorrect).length;
      return inside.length === 0
        ? "–"
        : `${fixed((100 * right) / inside.length, 0)}% (${String(inside.length)})`;
    });
    const wrong = all.filter((j) => !j.isCorrect).length;
    const pNulls = all.filter(
      (j): j is Judged & { pNull: number } => j.pNull !== undefined,
    );
    return [
      `\`${arm}\``,
      String(all.length),
      String(wrong),
      ...buckets,
      fixed(
        auroc(all.map((j) => ({ score: j.confidence, positive: j.isCorrect }))),
        2,
      ),
      fixed(
        auroc(pNulls.map((j) => ({ score: j.pNull, positive: !j.isCorrect }))),
        2,
      ),
    ];
  });
  const perField = withSignals.map(([arm, list]) => {
    const all = judged(list);
    return [
      `\`${arm}\``,
      ...SCORED_FIELDS.map((field) => {
        const mine = all.filter((j) => j.field === field);
        if (mine.length === 0) return "–";
        const wrong = mine.filter((j) => !j.isCorrect).length;
        const auc = auroc(
          mine.map((j) => ({ score: j.confidence, positive: j.isCorrect })),
        );
        return `${fixed(auc, 2)} (${String(wrong)}✗)`;
      }),
    ];
  });
  return [
    "## Calibration",
    "",
    "Field answers that came with a confidence, from answered calls. Accuracy by confidence bucket (answers in brackets); **AUROC conf** is how well confidence ranks right answers above wrong ones (0.5 = no signal, 1 = perfect); **AUROC p_null** is how well `p_null` (Decisions and Clef: the probability of the abstain option) ranks wrong answers above right ones.",
    "",
    table(
      [
        "arm",
        "answers",
        "wrong",
        ...BUCKETS.map((bucket) => bucket.label),
        "AUROC conf",
        "AUROC p_null",
      ],
      overall,
    ),
    "",
    "Per field: AUROC of confidence vs correct, with the number of wrong answers (✗). A field with few wrong answers has an AUROC too noisy to lean on.",
    "",
    table(["arm", ...SCORED_FIELDS.map((field) => HEADINGS[field])], perField),
  ].join("\n");
}

function shown(value: unknown): string {
  if (value === undefined) return "–";
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  const text = raw.replaceAll("\n", " ⏎ ");
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

function answerFor(record: CallRecord, field: ScoredField): unknown {
  return field === "composition"
    ? record.answer.compositionVerbatim
    : record.answer[field];
}

function goldFor(entry: GoldEntry, field: ScoredField): string {
  if (field === "composition") {
    return entry.composition === undefined
      ? "–"
      : entry.composition.materials
          .map((m) => `${String(m.pct)}% ${m.material}`)
          .join(", ");
  }
  if (field === "name") return shown(entry.name[0]);
  return entry[field].map((value) => shown(value)).join(" / ");
}

/**
The pages where most of an arm's answered runs got this field wrong.
*/
function missesFor(
  list: readonly Scored[],
  field: ScoredField,
  gold: ReadonlyMap<string, GoldEntry>,
): string[] {
  const reps = new Set(list.map((s) => s.record.rep)).size;
  const misses: string[] = [];
  for (const [index, entry] of CORPUS.entries()) {
    const wrong = list.filter(
      (s) =>
        s.record.url === entry.url &&
        s.record.outcome === "ok" &&
        !s.scores[field].isCorrect,
    );
    const goldEntry = gold.get(entry.url);
    const [first] = wrong;
    if (
      first === undefined ||
      goldEntry === undefined ||
      wrong.length * 2 <= reps
    )
      continue;
    const page = `p${String(index).padStart(2, "0")}`;
    const said = shown(answerFor(first.record, field));
    misses.push(`${page}: ${said} (${goldFor(goldEntry, field)})`);
  }
  return misses;
}

function missesSection(
  scored: ReadonlyMap<string, Scored[]>,
  gold: ReadonlyMap<string, GoldEntry>,
): string {
  const lines = [
    "## Misses",
    "",
    'Fields an arm got wrong on a majority of its runs of a page: `page: answer (gold)`, – for "not stated". Failed calls are left out here; they are counted above.',
  ];
  for (const [arm, list] of scored) {
    const byField = SCORED_FIELDS.flatMap((field) => {
      const misses = missesFor(list, field, gold);
      return misses.length === 0
        ? []
        : `- **${HEADINGS[field]}** — ${misses.join("; ")}`;
    });
    const body = byField.length > 0 ? byField : ["- none"];
    lines.push("", `### \`${arm}\``, "", ...body);
  }
  return lines.join("\n");
}

main();
