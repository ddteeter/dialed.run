import { and, eq, getTableColumns, is } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { SQLiteTable, getTableConfig } from "drizzle-orm/sqlite-core";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";

import * as authSchema from "../../src/db/schema-auth";
import * as coreSchema from "../../src/db/schema-core";
import * as opsSchema from "../../src/db/schema-ops";
import * as weatherSchema from "../../src/db/schema-weather";
import { env, primaryCoreDb } from "../../src/env";
import {
  GLOBAL_SUBJECT,
  RATE_LIMIT_KINDS,
} from "../../src/lib/contracts/rate-limits";
import type { GaveUpKind } from "../../src/lib/contracts/gave-up";
import { newUlid } from "../../src/lib/ids";
import {
  answeredRequestDeletes,
  forgetAnsweredRequests,
} from "../../src/modules/account/access/answered-requests";
import { purgeAccount } from "../../src/modules/account/purge/purge";
import type { NotificationKind } from "../../src/modules/notifications/service";
import { sweepRateLimits } from "../../src/modules/ops/limits";
import { forgetMaker } from "../../src/modules/products";
import { forgetManualBands } from "../../src/modules/weather";
import {
  actionKeepers,
  moderationRecordDeletes,
  sweepModerationRecords,
} from "../../src/modules/safety/reports/retention";
import { purgeExpiredQuarantine } from "../../src/modules/safety/takedowns/quarantine";
import { countedKeys, groupKeys, groupRows } from "../rate-limit-rows";
import { purgePublicPages } from "../operator-purge";

/**
 * Design 264 (design 261 ruling 7): every column in the schema that holds
 * a runner's id is cleared by the purge, or exempt with a reason. The
 * tables come from the schema files, never a list here, so a table added
 * later is checked the day it lands. `purge.test.ts` proves what the purge
 * does with a real account; this proves nothing is outside its reach.
 *
 * The counts in `rate_limits` are held the same way, from the kinds'
 * own groups (`RATE_LIMIT_KINDS_BY_SUBJECT`): a count kept under a
 * runner's id or an address is forgotten by the purge, and every other
 * count is ended by the sweep.
 *
 * And the sweeps that delete records on a clock are held to the schema
 * the same way: a row a sweep deletes that another row still names is
 * kept by the sweep's own keep-list, or the reference says why the row
 * may go first.
 *
 * A `subject_id` with no `subject_type` beside it is read by the row's
 * `kind` instead (`UNTYPED_SUBJECTS`): a row naming a run, an upload, an
 * entry, a photo or the profile of the runner's goes with it, or says why.
 */

const NOW = 1_757_000_000;

type Db = ReturnType<typeof drizzle>;

/**
Each schema file with the database it lives in.
*/
const SCHEMAS: readonly { readonly db: Db; readonly schema: object }[] = [
  { db: drizzle(env.DIALED_CORE), schema: authSchema },
  { db: drizzle(env.DIALED_CORE), schema: coreSchema },
  { db: drizzle(env.DIALED_OPS), schema: opsSchema },
  { db: drizzle(env.DIALED_WEATHER), schema: weatherSchema },
];

const core = primaryCoreDb();

interface Table {
  readonly db: Db;
  readonly table: SQLiteTable;
  readonly name: string;
  readonly columns: Readonly<Record<string, SQLiteColumn>>;
}

const TABLES: readonly Table[] = SCHEMAS.flatMap(({ db, schema }) =>
  Object.values(schema)
    .filter((value): value is SQLiteTable => is(value, SQLiteTable))
    .map((table) => ({
      db,
      table,
      name: getTableConfig(table).name,
      columns: getTableColumns(table),
    })),
);

/**
What an id column holds, and the table whose row it names when it names one.
*/
interface IdName {
  readonly holds: string;
  readonly table?: SQLiteTable;
}

const RUNNER: IdName = { holds: "runner", table: authSchema.user };
const OPERATOR: IdName = { holds: "operator", table: authSchema.user };
const GARMENT: IdName = { holds: "a garment", table: coreSchema.wardrobeItems };
const ACTION: IdName = {
  holds: "a moderation action",
  table: coreSchema.moderationActions,
};

/**
 * What a column named `*_id` or `*_by` holds, by its name. `runner`: a
 * runner's id. `operator`: the Desk operator who acted, whose account is a
 * runner's too. `subject`: a runner's id where the row's `subject_type`
 * can say `profile`. Otherwise, what it names instead, with the table it
 * points at when that is one table of the schema. Every such name in the
 * schema must be here (the first test), so a new kind of id is classified
 * the day it lands rather than passing as "not a runner".
 */
const ID_NAMES: Readonly<Record<string, IdName>> = {
  user_id: RUNNER,
  follower_id: RUNNER,
  followee_id: RUNNER,
  blocker_id: RUNNER,
  blocked_id: RUNNER,
  reporter_id: RUNNER,
  owner_id: RUNNER,
  uploader_id: RUNNER,
  subject_owner_id: RUNNER,
  // `products.created_by` is the runner who first saved the product; the
  // other two are operators.
  created_by: RUNNER,
  actor_id: OPERATOR,
  added_by: OPERATOR,
  decided_by: OPERATOR,
  resolved_by: OPERATOR,
  counter_notice_by: OPERATOR,
  court_action_by: OPERATOR,
  case_closed_by: OPERATOR,
  subject_id: { holds: "subject" },
  account_id: {
    holds:
      "the provider's account, or the runner's own id with `user_id` beside it",
  },
  action_id: ACTION,
  athlete_id: { holds: "a Strava athlete" },
  brand_id: { holds: "a brand", table: coreSchema.brands },
  city_id: { holds: "a GeoNames city (#967)", table: weatherSchema.cities },
  claim_id: { holds: "an export build's claim" },
  claimed_by: { holds: "the queue message working an import" },
  code_id: { holds: "an invite code", table: coreSchema.inviteCodes },
  entry_id: { holds: "an entry", table: coreSchema.outfitEntries },
  external_id: { holds: "an Apple Health workout (design 379)" },
  garment_id: GARMENT,
  garmin_activity_id: { holds: "a Garmin activity" },
  item_id: GARMENT,
  link_id: {
    holds: "what a bell row opens: a garment, or a follower (see EXEMPT)",
  },
  message_id: { holds: "a queue message" },
  moderation_action_id: ACTION,
  ncmec_report_id: { holds: "an NCMEC report" },
  notification_id: { holds: "a bell row", table: coreSchema.notifications },
  object_id: { holds: "a Strava object" },
  photo_id: { holds: "a photo" },
  product_id: { holds: "a product", table: coreSchema.products },
  provider_id: { holds: "an auth provider" },
  read_id: { holds: "a link read (design 318)", table: coreSchema.linkReads },
  request_id: { holds: "an access request", table: coreSchema.accessRequests },
  review_id: { holds: "a review", table: coreSchema.reviewQueue },
  run_id: { holds: "a run", table: coreSchema.runs },
  target_id: {
    holds:
      "what a create key made: an entry, or a photo's stored key (design 321)",
  },
};

const HOLDS_RUNNER = new Set(["runner", "operator", "subject"]);

/**
 * Columns that hold a runner's id under another name: Better Auth's reset
 * link names the runner in `value`, and a bell row opens its follower.
 */
const NAMED_OTHERWISE = new Set([
  "verification.value",
  "notifications.link_id",
]);

/**
A function that ends a row: a sweep, a purge.
*/
type Ender = (...arguments_: never[]) => unknown;

/**
 * Why a column is left as it is, in a form the last test checks. `cites`
 * is a decision (`D-70`), an issue (`#1055`), or a file and a name its
 * text has (`src/…/purge.ts#forgetRedeemedLabel`). A row that is ended
 * elsewhere names what ends it; where that is a sweep whose deletes are
 * listed (`sweeps()`), it must delete from the column's table.
 */
type Exemption = { readonly cites: string; readonly why: string } & (
  | { readonly class: "not personal" | "kept on purpose" }
  | { readonly class: "ended elsewhere"; readonly endedBy: Ender }
);

/**
A record the 3-year sweep deletes, with its row (D-131).
*/
const SWEPT_AT_3_YEARS = {
  class: "ended elsewhere",
  cites: "D-131",
  endedBy: sweepModerationRecords,
} as const;

const OPERATOR_ACTED =
  "the Desk's record of which operator acted; kept while #1055 is open";

/**
 * What still names the runner after their purge, and why. Exactly these
 * (the second test): a leftover missing here is a column the purge does
 * not reach, and one here the purge cleared is an exemption to delete.
 */
const EXEMPT: Readonly<Record<string, Exemption>> = {
  "username_history.user_id": {
    class: "kept on purpose",
    cites: "D-56",
    why: "the handle is never released (D-56, D-72): given up to a runner who will never exist again",
  },
  "invite_redemptions.user_id": {
    class: "kept on purpose",
    cites: "src/modules/account/purge/purge.ts#forgetRedeemedLabel",
    why: "the invite's use stays spent; its address is replaced (2b-1)",
  },
  "reports.subject_id": {
    ...SWEPT_AT_3_YEARS,
    why: "reports about the runner's profile are kept (SAF-3); the reports they filed are rewritten",
  },
  "review_queue.subject_id": {
    ...SWEPT_AT_3_YEARS,
    why: "a review of their profile is settled as removed by its runner, and kept (SAF-3)",
  },
  "review_audit.subject_id": {
    ...SWEPT_AT_3_YEARS,
    why: "the Desk's record of a review of their profile, kept with it (SAF-3)",
  },
  "moderation_actions.subject_id": {
    ...SWEPT_AT_3_YEARS,
    why: "moderation actions outlive the account as evidence (D-70)",
  },
  "moderation_actions.subject_owner_id": {
    ...SWEPT_AT_3_YEARS,
    why: "moderation actions outlive the account as evidence (D-70)",
  },
  "quarantined_content.uploader_id": {
    class: "ended elsewhere",
    cites: "D-70",
    endedBy: purgeExpiredQuarantine,
    why: "quarantined content is preserved for a year (D-70)",
  },
  // An operator's id on a record the 3-year sweep deletes.
  ...Object.fromEntries(
    [
      "moderation_actions.actor_id",
      "review_audit.actor_id",
      "review_queue.resolved_by",
      "takedown_requests.resolved_by",
      "takedown_blocks.created_by",
      "copyright_holds.counter_notice_by",
      "copyright_holds.court_action_by",
      "copyright_holds.case_closed_by",
    ].map((column) => [column, { ...SWEPT_AT_3_YEARS, why: OPERATOR_ACTED }]),
  ),
  // And on one nothing deletes.
  ...Object.fromEntries(
    [
      "product_corrections.decided_by",
      "domain_denylist.added_by",
      "invite_codes.created_by",
    ].map((column) => [
      column,
      { class: "kept on purpose", cites: "#1055", why: OPERATOR_ACTED },
    ]),
  ),
  "copyright_holds.owner_id": {
    ...SWEPT_AT_3_YEARS,
    why: "a settled hold is the record of a notice and its answer; kept while #1055 is open",
  },
  "brand_domains.added_by": {
    class: "not personal",
    cites: "D-237",
    why: "names the list a brand's domain came from (`seed`), never a runner: the lists grow only by PR, so nothing adds a row at run time",
  },
  "notifications.link_id": {
    class: "ended elsewhere",
    cites: "test/account/purge.test.ts#the follow rows on others' bells",
    endedBy: purgeAccount,
    why: "a follow's row on another bell is found through `follow_notices`, which a row seeded alone has none of",
  },
};

/**
 * The text a row keeps when the purge rewrites it rather than deletes it,
 * and why. Exactly these (the third test): text missing here is text the
 * purge left without anyone deciding it should, and text here the purge
 * cleared is a row to delete.
 */
const REWRITTEN_TEXT: Readonly<Record<string, Exemption>> = {
  ...Object.fromEntries(
    [
      "products.category_hint",
      "products.extracted",
      "products.extraction_error",
      "products.fabric_composition",
      "products.fabric_parts",
      "products.name",
      "products.normalized_name",
      "products.source_url",
      "products.type",
    ].map((column) => [
      column,
      {
        class: "kept on purpose",
        cites: "D-26",
        why: "a product is a shared row other runners' garments link to; it stays, naming another maker",
      },
    ]),
  ),
};

/**
 * Columns whose filler would stop the purge rather than test it. A live
 * hold keeps the runner's runs, and the purge never claims an account
 * under one (purge.test.ts's "a live copyright hold" tests), so the hold
 * seeded here is a settled one: the record `copyright_holds.owner_id`'s
 * exemption describes.
 */
const FILLED_OTHERWISE: Record<string, unknown> = {
  "copyright_holds.status": "restored",
};

/**
 * The value a column takes when it names nobody: its enum's first value,
 * or a fresh one of its type. No table carries a CHECK, so any value of
 * the right type is accepted.
 */
function filler(column: SQLiteColumn): unknown {
  switch (column.columnType) {
    case "SQLiteText": {
      return column.enumValues?.[0] ?? `${column.name}-${newUlid()}`;
    }
    case "SQLiteTextJson": {
      return {};
    }
    case "SQLiteBoolean": {
      return false;
    }
    case "SQLiteTimestamp": {
      return new Date(NOW * 1000);
    }
    default: {
      return 0;
    }
  }
}

function isIdNamed(name: string): boolean {
  return /_(id|by)$/.test(name);
}

/**
Whether this table's `subject_type` can say `profile`; an untyped one can.
*/
function canNameProfile(table: Table): boolean {
  const type = Object.values(table.columns).find(
    (column) => column.name === "subject_type",
  );
  if (type === undefined) return false;
  const values = type.enumValues;
  return values === undefined || values.includes("profile");
}

function doesReferenceUser(table: Table, column: SQLiteColumn): boolean {
  return getTableConfig(table.table).foreignKeys.some((key) => {
    const { columns, foreignTable } = key.reference();
    return (
      foreignTable === authSchema.user &&
      columns.some((own) => own.name === column.name)
    );
  });
}

function doesHoldRunner(table: Table, column: SQLiteColumn): boolean {
  if (table.table === authSchema.user) return column.name === "id";
  if (
    NAMED_OTHERWISE.has(`${table.name}.${column.name}`) ||
    doesReferenceUser(table, column)
  )
    return true;
  const holds = ID_NAMES[column.name]?.holds;
  return holds === "subject"
    ? canNameProfile(table)
    : holds !== undefined && HOLDS_RUNNER.has(holds);
}

/**
The property keys of the table's columns that hold a runner's id.
*/
function runnerKeys(table: Table): string[] {
  return Object.entries(table.columns)
    .filter(([, column]) => doesHoldRunner(table, column))
    .map(([key]) => key);
}

const RUNNER_TABLES = TABLES.filter((table) => runnerKeys(table).length > 0);

/**
 * Whether a column holds text somebody wrote or text about somebody: text
 * with no closed set of values, that is not an id and not the row's key.
 */
function isFreeText(column: SQLiteColumn): boolean {
  return (
    column.columnType === "SQLiteText" &&
    (column.enumValues ?? []).length === 0 &&
    !column.primary &&
    !isIdNamed(column.name)
  );
}

/**
 * One row of `table` naming `runner` in the column at `key` only: every
 * other column that could name a runner names a stranger, so a delete by
 * another column cannot clear this one.
 */
function rowNaming(
  table: Table,
  key: string,
  runner: string,
): Record<string, unknown> {
  const others = new Set(runnerKeys(table));
  const row: Record<string, unknown> = {};
  for (const [own, column] of Object.entries(table.columns)) {
    if (own === key) row[own] = runner;
    else if (others.has(own)) row[own] = newUlid();
    else if (isFreeText(column)) row[own] = `${column.name}-${newUlid()}`;
    else if (column.notNull && !column.hasDefault) {
      row[own] =
        FILLED_OTHERWISE[`${table.name}.${column.name}`] ?? filler(column);
    }
  }
  if (table.columns[key]?.name === "subject_id" && "subjectType" in row) {
    row.subjectType = "profile";
  }
  return row;
}

function label(table: Table, key: string): string {
  return `${table.name}.${table.columns[key]?.name ?? key}`;
}

/**
A row the seed wrote, naming the runner in the column at `key`.
*/
interface Seeded {
  readonly table: Table;
  readonly key: string;
  readonly row: Readonly<Record<string, unknown>>;
}

async function seed(
  runner: string,
): Promise<{ failed: string[]; rows: Seeded[] }> {
  const failed: string[] = [];
  const rows: Seeded[] = [];
  for (const table of RUNNER_TABLES) {
    for (const key of runnerKeys(table)) {
      const row = rowNaming(table, key, runner);
      try {
        await table.db.insert(table.table).values(row);
        rows.push({ table, key, row });
      } catch (error) {
        failed.push(`${label(table, key)}: ${String(error)}`);
      }
    }
  }
  return { failed, rows };
}

/**
 * The free-text columns still holding what the seed wrote, on the rows
 * whose naming of the runner the purge cleared: text left on a row the
 * purge rewrote rather than deleted.
 */
async function textLeftOn(rows: readonly Seeded[]): Promise<string[]> {
  const left = new Set<string>();
  for (const { table, row } of rows) {
    for (const [own, column] of Object.entries(table.columns)) {
      const written = row[own];
      if (typeof written !== "string" || !isFreeText(column)) continue;
      const count = await table.db.$count(table.table, eq(column, written));
      if (count > 0) left.add(`${table.name}.${column.name}`);
    }
  }
  return [...left].toSorted((a, b) => a.localeCompare(b));
}

async function stillNaming(runner: string): Promise<string[]> {
  const left: string[] = [];
  for (const table of RUNNER_TABLES) {
    for (const key of runnerKeys(table)) {
      const column = table.columns[key];
      if (column === undefined) continue;
      const count = await table.db.$count(table.table, eq(column, runner));
      if (count > 0) left.push(label(table, key));
    }
  }
  return left;
}

/**
 * The sweeps that delete records on a clock, each as the function that
 * runs it, the statements it runs, and the columns its own keep-list
 * reads: a row one of those columns names is not deleted while it does.
 * Built on call: a test calls it, so its statements are built inside the
 * test, not while the suite is collected (#1844).
 */
function sweeps() {
  return [
    {
      run: sweepModerationRecords,
      deletes: moderationRecordDeletes(core, 0),
      keepers: actionKeepers(),
    },
    {
      run: forgetAnsweredRequests,
      deletes: answeredRequestDeletes(core, 0),
      keepers: [],
    },
  ] as const;
}

/**
 * What ends a row by steps no list here states: its own suite proves what
 * it deletes.
 */
const ENDERS_PROVED_ELSEWHERE: ReadonlySet<Ender> = new Set<Ender>([
  purgeAccount,
  purgeExpiredQuarantine,
]);

/**
 * Why a row a sweep deletes may go while this column still names it. Exactly
 * these (the fifth test): a reference missing here that no keep-list
 * reads is a row deleted from under its reader.
 */
const UNSWEPT_REFERENCES: Readonly<Record<string, Exemption>> = {
  "removed_fingerprints.moderation_action_id": {
    class: "ended elsewhere",
    cites: "D-147",
    endedBy: sweepModerationRecords,
    why: "a kept fingerprint is on its Remove's clock, and goes in the same batch before the audit row it names",
  },
  "review_audit.review_id": {
    ...SWEPT_AT_3_YEARS,
    why: "the Desk's record of who opened a review's reporters is the record whether or not its review is kept, on its own clock",
  },
  "invite_codes.request_id": {
    class: "kept on purpose",
    cites:
      "src/modules/account/access/answered-requests.ts#invite_codes.request_id",
    why: "an invited request's code keeps the id so a second press still finds it; the Desk shows the code with no address",
  },
};

/**
 * What a `subject_id` names in a table with no `subject_type`, by the
 * row's own `kind`: the column check above reads a subject by its type,
 * and these have none. `names`: a row of one of these tables, whoever's.
 * `own`: a thing of the row's own runner, which goes with the row by its
 * runner. `holds`: what it is instead, when it is no row of theirs. Keyed
 * by each table's kinds, so a new kind is classified the day it lands.
 */
type Subject =
  | { readonly names: readonly SQLiteTable[] }
  | { readonly own: string }
  | { readonly holds: string };

const REPORTED: Subject = {
  names: [
    authSchema.user,
    coreSchema.outfitEntries,
    coreSchema.entryPhotos,
    coreSchema.products,
  ],
};

const UNTYPED_SUBJECTS: Readonly<
  Record<string, Readonly<Record<string, Subject>>>
> = {
  gave_up: {
    enrichment: { names: [coreSchema.products] },
    weather: { names: [coreSchema.runs] },
    import: { names: [coreSchema.imports] },
    reminder: {
      holds:
        "a Strava event, beginning with its athlete; the purge's disconnect clears the athlete's (R-142)",
    },
  } satisfies Record<GaveUpKind, Subject>,
  notifications: {
    kit_reminder: { own: "the run" },
    import_failed: { own: "the upload" },
    strava_reminder: { own: "a Strava activity of theirs" },
    strava_broken: { holds: "the time Strava said the grant ended" },
    content_removed: { own: "their entry or photo" },
    content_hidden: { own: "their entry or photo" },
    content_kept: { own: "their entry or photo" },
    report_removed: REPORTED,
    report_kept: REPORTED,
    photo_missing: { own: "their kit photo or garment" },
    correction_applied: { own: "their correction" },
    correction_declined: { own: "their correction" },
    followed: { holds: "the bell row's own group" },
  } satisfies Record<NotificationKind, Subject>,
};

/**
 * Rows still naming a subject of the runner's that the purge deleted, by
 * `table.kind`, and why. Exactly these: a row here the purge now clears
 * is an exemption to delete.
 */
const NAMING_WHAT_WENT: Readonly<Record<string, Exemption>> =
  Object.fromEntries(
    ["notifications.report_removed", "notifications.report_kept"].map(
      (kind) => [
        kind,
        {
          class: "kept on purpose",
          cites: "D-132",
          why: "a reporter's notice of what came of their report, on their bell: it has no link_id, its body is the fixed REPORT_OUTCOME text, and the bell never returns subject_id (notifications.test.ts pins the list's keys), so the purged runner's id opens nothing and reaches no browser",
        },
      ],
    ),
  );

/**
The decisions' ids, read from the decisions' own table.
*/
const DECISION_IDS = new Set(
  Object.values(
    import.meta.glob<string>("../../docs/decisions.md", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ).flatMap((text) =>
    text.split("\n").map((line) => line.split("|", 2)[1]?.trim() ?? ""),
  ),
);

/**
 * The files a citation may name, as text by their path from the repo's
 * root. A citation of a file outside these fails: widen the globs.
 */
const CITABLE = new Map(
  Object.entries(
    import.meta.glob<string>(
      ["../../src/modules/{account,safety}/**/*.ts", "./purge.test.ts"],
      { query: "?raw", import: "default", eager: true },
    ),
  ).map(([path, text]) => [
    path.startsWith("./")
      ? `test/account/${path.slice(2)}`
      : path.replace("../../", ""),
    text,
  ]),
);

/**
Whether what an exemption cites is there to be read.
*/
function isCited(cites: string): boolean {
  if (/^D-\d+$/.test(cites)) return DECISION_IDS.has(cites);
  if (/^#\d+$/.test(cites)) return true;
  const at = cites.indexOf("#");
  const name = cites.slice(at + 1);
  return (
    at > 0 &&
    name !== "" &&
    (CITABLE.get(cites.slice(0, at))?.includes(name) ?? false)
  );
}

/**
 * Whether `ender` ends rows of the table `column` is in: a listed sweep
 * by one of its deletes, anything else by being proved in its own suite.
 */
function doesEnd(ender: Ender, column: string): boolean {
  const sweep = sweeps().find((candidate) => candidate.run === ender);
  if (sweep === undefined) return ENDERS_PROVED_ELSEWHERE.has(ender);
  const table = column.slice(0, column.indexOf("."));
  return sweep.deletes.some((statement) => deletedFrom(statement) === table);
}

/**
The table a delete statement deletes from, as its SQL names it.
*/
function deletedFrom(statement: { toSQL: () => { sql: string } }): string {
  const { sql } = statement.toSQL();
  return /^delete from "(\w+)"/.exec(sql)?.[1] ?? `unread: ${sql}`;
}

function columnLabel(column: SQLiteColumn): string {
  return `${getTableConfig(column.table).name}.${column.name}`;
}

function purge(runner: string) {
  return purgeAccount(
    {
      core,
      forgetBands: forgetManualBands,
      revokeStrava: () => Promise.resolve(),
      importsBucket: env.IMPORTS,
      report: (error) => {
        throw error;
      },
      now: NOW,
      forgetMaker,
      // The live purge: its photo reconcile is what deletes the runner's
      // `public_photos` rows.
      purgePages: purgePublicPages,
    },
    runner,
  );
}

/**
The schema's table for a drizzle table.
*/
function tableOf(table: SQLiteTable): Table {
  const found = TABLES.find((candidate) => candidate.table === table);
  if (found === undefined) throw new Error("not a table of the schema");
  return found;
}

const DAY_S = 24 * 60 * 60;

/**
The kind of a count read as `kind:subject`.
*/
function kindOf(key: string): string {
  return key.slice(0, key.indexOf(":"));
}

function byText(a: string, b: string): number {
  return a.localeCompare(b);
}

/**
The column of `table` named `name`, by its property key.
*/
function keyNamed(table: Table, name: string): string | undefined {
  return Object.entries(table.columns).find(
    ([, column]) => column.name === name,
  )?.[0];
}

/**
 * The id of a row of `target` that is the runner's: the runner, a row the
 * seed wrote under their id, or, for a table with no runner column, one
 * row written now under a row of theirs (a photo under their entry).
 */
async function idOfTheirs(
  target: SQLiteTable,
  runner: string,
  rows: readonly Seeded[],
): Promise<string | undefined> {
  if (target === authSchema.user) return runner;
  const theirs = rows.find(({ table }) => table.table === target)?.row.id;
  if (typeof theirs === "string") return theirs;
  const table = tableOf(target);
  for (const [key, column] of Object.entries(table.columns)) {
    const parent = rows.find(
      ({ table: own }) => own.table === ID_NAMES[column.name]?.table,
    )?.row.id;
    if (typeof parent !== "string") continue;
    const row = rowNaming(table, key, parent);
    await table.db.insert(table.table).values(row);
    return typeof row.id === "string" ? row.id : undefined;
  }
  return undefined;
}

/**
A kind of an untyped table whose subject is a row of `target`.
*/
interface RowSubject {
  readonly table: Table;
  readonly kind: string;
  readonly target: Table;
}

/**
 * Every kind of every untyped table whose subject is a row, once per
 * table it may name; and the untyped tables the schema does not have.
 */
function rowSubjects(): { subjects: RowSubject[]; missing: string[] } {
  const subjects: RowSubject[] = [];
  const missing: string[] = [];
  for (const [name, kinds] of Object.entries(UNTYPED_SUBJECTS)) {
    const table = TABLES.find((candidate) => candidate.name === name);
    if (table === undefined) {
      missing.push(name);
      continue;
    }
    for (const [kind, subject] of Object.entries(kinds)) {
      if (!("names" in subject)) continue;
      for (const target of subject.names) {
        subjects.push({ table, kind, target: tableOf(target) });
      }
    }
  }
  return { subjects, missing };
}

/**
The column of `table` named `name`, which the check needs it to have.
*/
function columnNamed(table: Table, name: string): SQLiteColumn {
  const key = keyNamed(table, name);
  const column = key === undefined ? undefined : table.columns[key];
  if (key === undefined || column === undefined) {
    throw new Error(`${table.name} has no ${name}`);
  }
  return column;
}

/**
 * One row of each untyped table per kind whose subject is a row, naming
 * the runner's row of each table it may name. Answers, after the purge,
 * the `table.kind` of each row still there whose subject is gone; and
 * each table or target it found nothing of the runner's for.
 */
async function seedUntyped(runner: string, rows: readonly Seeded[]) {
  const { subjects, missing } = rowSubjects();
  const unfound = [...missing];
  const seeded: (RowSubject & { readonly id: string })[] = [];
  for (const subject of subjects) {
    const { table, kind, target } = subject;
    const id = await idOfTheirs(target.table, runner, rows);
    if (id === undefined) {
      unfound.push(`${table.name}.${kind} → ${target.name}`);
      continue;
    }
    const row = rowNaming(table, keyNamed(table, "subject_id") ?? "", id);
    row[keyNamed(table, "kind") ?? ""] = kind;
    await table.db.insert(table.table).values(row);
    seeded.push({ ...subject, id });
  }
  return { unfound, left: () => namingWhatWent(seeded) };
}

/**
The `table.kind` of each seeded row still there whose subject is gone.
*/
async function namingWhatWent(
  seeded: readonly (RowSubject & { readonly id: string })[],
): Promise<string[]> {
  const left = new Set<string>();
  for (const { table, kind, target, id } of seeded) {
    const isGone =
      (await target.db.$count(
        target.table,
        eq(columnNamed(target, "id"), id),
      )) === 0;
    const naming = and(
      eq(columnNamed(table, "subject_id"), id),
      eq(columnNamed(table, "kind"), kind),
    );
    const isThere = (await table.db.$count(table.table, naming)) > 0;
    if (isGone && isThere) left.add(`${table.name}.${kind}`);
  }
  return [...left].toSorted((a, b) => a.localeCompare(b));
}

describe("the purge's coverage", () => {
  it("classifies every id column the schema has", () => {
    const names = TABLES.flatMap((table) =>
      Object.values(table.columns).map((column) => column.name),
    );
    const unclassified = [
      ...new Set(names.filter((name) => isIdNamed(name))),
    ].filter((name) => ID_NAMES[name] === undefined);
    expect(unclassified).toEqual([]);
    // Every name classified is one the schema still has.
    expect(
      Object.keys(ID_NAMES).filter((name) => !names.includes(name)),
    ).toEqual([]);
  });

  it("leaves a runner's id only in the columns exempt with a reason", async () => {
    const runner = newUlid();
    const { failed } = await seed(runner);
    await purge(runner);
    const left = await stillNaming(runner);
    const exempt = Object.keys(EXEMPT);
    expect({
      failed,
      uncovered: left.filter((column) => !exempt.includes(column)),
      cleared: exempt.filter((column) => !left.includes(column)),
    }).toEqual({ failed: [], uncovered: [], cleared: [] });
  });

  it("leaves, on a row it rewrites, only the text listed with a reason", async () => {
    const runner = newUlid();
    const { failed, rows } = await seed(runner);
    await purge(runner);
    // The rows whose naming of the runner is gone: deleted, or rewritten.
    const exempt = Object.keys(EXEMPT);
    const left = await textLeftOn(
      rows.filter(({ table, key }) => !exempt.includes(label(table, key))),
    );
    const listed = Object.keys(REWRITTEN_TEXT);
    expect({
      failed,
      unlisted: left.filter((column) => !listed.includes(column)),
      gone: listed.filter((column) => !left.includes(column)),
    }).toEqual({ failed: [], unlisted: [], gone: [] });
  });

  it("forgets every count kept under the runner's id or address, and the sweep ends the rest", async () => {
    const runner = newUlid();
    const address = `Runner-${newUlid()}@Example.test`;
    const users = tableOf(authSchema.user);
    await users.db.insert(users.table).values({
      ...rowNaming(users, "id", runner),
      email: address,
      // The purge forgets by an address only one the runner proved theirs.
      emailVerified: true,
    });
    // One count of every kind, under a subject of its group: the runner's
    // and a stranger's where the subject is a person.
    const stranger = newUlid();
    const product = newUlid();
    const others = [
      ...groupKeys("runner", stranger),
      ...groupKeys("address", "stranger@example.test"),
      ...groupKeys("visitor", "203.0.113.0/24"),
      ...groupKeys("global", GLOBAL_SUBJECT),
      ...groupKeys("product", product),
    ].toSorted((a, b) => a.localeCompare(b));
    for (const rows of [
      groupRows("runner", runner, NOW),
      groupRows("runner", stranger, NOW),
      groupRows("address", address.toLowerCase(), NOW),
      groupRows("address", "stranger@example.test", NOW),
      groupRows("visitor", "203.0.113.0/24", NOW),
      groupRows("global", GLOBAL_SUBJECT, NOW),
      groupRows("product", product, NOW),
    ]) {
      await core.insert(coreSchema.rateLimits).values(rows);
    }
    // Every kind is counted, so none is outside this test.
    const seeded = await countedKeys(core);
    expect(new Set(seeded.map((key) => kindOf(key)))).toEqual(
      new Set(RATE_LIMIT_KINDS),
    );

    await purge(runner);
    expect(await countedKeys(core)).toEqual(others);

    await sweepRateLimits(core, NOW + 2 * DAY_S);
    expect(await countedKeys(core)).toEqual([]);
  });

  it("keeps every row a sweep deletes while another row names it, or says why not", () => {
    const swept = new Set(
      sweeps().flatMap((sweep) =>
        sweep.deletes.map((statement) => deletedFrom(statement)),
      ),
    );
    // Every column that names a row of a table a sweep deletes from.
    const references = TABLES.flatMap((table) =>
      Object.values(table.columns)
        .filter((column) => {
          const target = ID_NAMES[column.name]?.table;
          return target !== undefined && swept.has(getTableConfig(target).name);
        })
        .map((column) => `${table.name}.${column.name}`),
    );
    const kept = sweeps().flatMap((sweep) =>
      sweep.keepers.map((column) => columnLabel(column)),
    );
    const unswept = Object.keys(UNSWEPT_REFERENCES);
    expect({
      unread: [...swept].filter((table) => table.startsWith("unread")),
      unkept: references.filter(
        (column) => !kept.includes(column) && !unswept.includes(column),
      ),
      notAReference: [...kept, ...unswept].filter(
        (column) => !references.includes(column),
      ),
      both: kept.filter((column) => unswept.includes(column)),
    }).toEqual({ unread: [], unkept: [], notAReference: [], both: [] });
    // The check reads something: a sweep's keep-list is not empty.
    expect(kept).not.toEqual([]);
  });

  it("gives every exemption a citation that is there, and an end that ends its row", () => {
    const rows = [
      ...Object.entries(EXEMPT),
      ...Object.entries(REWRITTEN_TEXT),
      ...Object.entries(UNSWEPT_REFERENCES),
      ...Object.entries(NAMING_WHAT_WENT),
    ];
    expect({
      uncited: rows
        .filter(([, row]) => !isCited(row.cites))
        .map(([column, row]) => `${column}: ${row.cites}`),
      endsNothing: rows
        .filter(
          ([column, row]) =>
            row.class === "ended elsewhere" && !doesEnd(row.endedBy, column),
        )
        .map(([column]) => column),
    }).toEqual({ uncited: [], endsNothing: [] });
    // Both readers read something.
    expect(DECISION_IDS.has("D-131")).toBe(true);
    expect(CITABLE.size).toBeGreaterThan(1);
  });

  it("classifies the subject of every table that has no subject_type, by kind", () => {
    const untyped = TABLES.filter(
      (table) =>
        keyNamed(table, "subject_id") !== undefined &&
        keyNamed(table, "subject_type") === undefined,
    ).map((table) => table.name);
    expect(untyped.toSorted(byText)).toEqual(
      Object.keys(UNTYPED_SUBJECTS).toSorted(byText),
    );
  });

  it("leaves no row naming a subject of the runner's it deleted, but those listed with a reason", async () => {
    const runner = newUlid();
    const { failed, rows } = await seed(runner);
    const { unfound, left } = await seedUntyped(runner, rows);
    await purge(runner);
    const after = await left();
    const listed = Object.keys(NAMING_WHAT_WENT);
    expect({
      failed,
      unfound,
      unlisted: after.filter((label) => !listed.includes(label)),
      gone: listed.filter((label) => !after.includes(label)),
    }).toEqual({ failed: [], unfound: [], unlisted: [], gone: [] });
  });
});
