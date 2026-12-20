/**
 * What a report may name, and how many one runner may file (design 232,
 * SA-M10).
 *
 * A report names a subject the reporter can see and is not theirs: a kit
 * or kit photo of another runner's that is shared with runners, a runner
 * in standing who is in no block with them, or a product that exists. A
 * runner's own kit or kit photo is answered `not_found` (owner,
 * 2026-11-23): they delete it instead.
 * The read has no moderation clause and no reported-by clause on purpose:
 * a kit already hidden for one reason may still be reported for another
 * (an intimate image's 48 hours start at its own report), and a repeat of
 * the reporter's own report is answered by `fileReport`, not refused here.
 *
 * Read from whatever `coreDb()` is in scope: the report's server function
 * gates on `verifiedUserId`, which pins the primary.
 *
 * The rule is written once, as the row that must be there
 * (`reportableRows`), and asked twice: by the read that answers the
 * reporter (`reportRefusalOf`), and by the filing itself as it lands
 * (`stillReportable`), so a subject that stopped being one in between is
 * not reported.
 */
import { and, eq, exists, inArray, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import {
  entryPhotos,
  outfitEntries,
  products,
  sharedAudience,
  userProfiles,
} from "../../../db/schema-core";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import {
  countWithin,
  isWithinRateLimit,
  type ReceiptFor,
} from "../../ops/limits";
import {
  AT_ONCE_HIDES_PER_DAY,
  REPORTS_PER_DAY,
  type ReportSubjectType,
  notBlockedEitherWay,
  runnerInStanding,
} from "../rules";

type Db = ReturnType<typeof drizzle>;

const DAY_S = 24 * 60 * 60;

/**
The kit is another runner's, shared with runners.
*/
function seenBy(reporterId: string): SQL | undefined {
  return and(
    ne(outfitEntries.userId, reporterId),
    sharedAudience(outfitEntries.audience),
  );
}

/**
 * The row whose being there makes a subject one the reporter may report:
 * its table, the column an index answers from, and the rule.
 */
interface Reportable {
  readonly table: SQLiteTable;
  readonly column: SQLiteColumn;
  readonly where: SQL | undefined;
}

/**
The kit `kitIs` names is another runner's, shared with runners.
*/
function seenKit(reporterId: string, kitIs: SQL): Reportable {
  return {
    table: outfitEntries,
    column: outfitEntries.id,
    where: and(kitIs, seenBy(reporterId)),
  };
}

/**
The kit a photo is on, as a subquery.
*/
function kitOf(db: Db, photoId: string) {
  return db
    .select({ entryId: entryPhotos.entryId })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId));
}

/**
 * Keyed by subject type, so a new type is a compile error here rather
 * than a subject nobody checks.
 */
const reportableRows: Record<
  ReportSubjectType,
  (db: Db, reporterId: string, subjectId: string) => Reportable
> = {
  entry: (_db, reporterId, entryId) =>
    seenKit(reporterId, eq(outfitEntries.id, entryId)),
  // A kit photo is seen where its kit is: one read, the photo's kit.
  photo: (db, reporterId, photoId) =>
    seenKit(reporterId, inArray(outfitEntries.id, kitOf(db, photoId))),
  // A profile the reporter could see: a runner in standing (not closed,
  // leaving or unconfirmed) and in no block with the reporter either way.
  profile: (_db, reporterId, subjectId) => ({
    table: userProfiles,
    column: userProfiles.userId,
    where: and(
      eq(userProfiles.userId, subjectId),
      runnerInStanding(),
      notBlockedEitherWay(reporterId, userProfiles.userId),
    ),
  }),
  product: (_db, _reporterId, subjectId) => ({
    table: products,
    column: products.id,
    where: eq(products.id, subjectId),
  }),
};

type Named = Readonly<{
  reporterId: string;
  subjectType: ReportSubjectType;
  subjectId: string;
}>;

function reportableRow(db: Db, report: Named): Reportable {
  return reportableRows[report.subjectType](
    db,
    report.reporterId,
    report.subjectId,
  );
}

/**
 * The rule as a clause, for the filing's own WHERE: the subject is one
 * the reporter may report as the statement runs.
 */
export function stillReportable(db: Db, report: Named): SQL {
  const { table, where } = reportableRow(db, report);
  return exists(
    db
      .select({ one: sql`1` })
      .from(table)
      .where(where),
  );
}

/**
 * Why a report may not be filed: `not_found` for a subject that does not
 * exist or that the reporter cannot see, `limited` past today's reports;
 * when it may, the count's receipt, which
 * the operators' alert is built with. Counts the report only once the
 * subject is found, so an invented id is not counted against anyone.
 */
export async function reportRefusalOf(
  db: Db,
  report: Named,
  now: number,
): Promise<"not_found" | "limited" | ReceiptFor<"report-runner">> {
  const { table, column, where } = reportableRow(db, report);
  const isSeen = await hasRowWhere(db, table, column, where);
  if (!isSeen) return "not_found";
  const receipt = await countReport(db, report.reporterId, now);
  return receipt ?? "limited";
}

/**
 * Count one report, and hand back its receipt when it is within today's.
 * A filing that loses the race to `stillReportable` has spent its count.
 */
export async function countReport(
  db: Db,
  reporterId: string,
  now: number,
): Promise<ReceiptFor<"report-runner"> | undefined> {
  return countWithin(
    db,
    "report-runner",
    reporterId,
    REPORTS_PER_DAY,
    DAY_S,
    now,
  );
}

/**
Count one hide at once, and say whether the reporter is within today's.
*/
export async function isWithinAtOnceLimit(
  db: Db,
  reporterId: string,
  now: number,
): Promise<boolean> {
  return isWithinRateLimit(
    db,
    "report-at-once",
    reporterId,
    AT_ONCE_HIDES_PER_DAY,
    DAY_S,
    now,
  );
}
