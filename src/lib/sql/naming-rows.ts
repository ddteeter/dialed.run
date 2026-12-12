import type { SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

/**
 * The rows that name a set of accounts: the account's id in `userId`, on
 * the rows of `table` that `where` keeps, read through the index that
 * serves it (#1602). D8's filters are these (`safety`'s `runnersAmong`),
 * and `account`'s `listAccounts` and `accountCount` read them, so the
 * shape lives here, where both may import it.
 */
export interface NamingRows {
  readonly table: SQLiteTable;
  readonly userId: SQLiteColumn;
  readonly where: SQL | undefined;
}
