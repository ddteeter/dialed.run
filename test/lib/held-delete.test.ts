import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { beforeEach, describe, expect, it } from "vitest";

import { env } from "../../src/env";
import { heldDelete, didTakeAsShown } from "../../src/lib/sql/held-delete";

/**
 * Designs 321 and 324: an undo held to what the screen saw. A table of
 * the test's own, so nothing here depends on the schema: a row is a
 * thing shown by its key and the time it was made.
 */
const rows = sqliteTable("held_delete_rows", {
  id: text("id").primaryKey(),
  createdAt: integer("created_at").notNull(),
});

function db() {
  return drizzle(env.DIALED_CORE);
}

/**
Row a as a page that read it at time 100 showed it.
*/
const SHOWN = {
  asShown: sql`${rows.id} = 'a' AND ${rows.createdAt} = 100`,
  stands: eq(rows.id, "a"),
};

beforeEach(async () => {
  await db().run(
    sql`CREATE TABLE IF NOT EXISTS held_delete_rows (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL)`,
  );
  await db().delete(rows);
  await db().insert(rows).values({ id: "a", createdAt: 100 });
});

describe("heldDelete", () => {
  it("deletes the row as the screen showed it", async () => {
    expect(await heldDelete(db(), rows, SHOWN)).toBe("deleted");
    expect(await db().select().from(rows)).toStrictEqual([]);
  });

  it("answers gone when an earlier press took the row", async () => {
    await heldDelete(db(), rows, SHOWN);

    expect(await heldDelete(db(), rows, SHOWN)).toBe("gone");
  });

  it("answers changed, and deletes nothing, when the row was made again since", async () => {
    await db().delete(rows);
    await db().insert(rows).values({ id: "a", createdAt: 200 });

    expect(await heldDelete(db(), rows, SHOWN)).toBe("changed");
    expect(await db().select().from(rows)).toStrictEqual([
      { id: "a", createdAt: 200 },
    ]);
  });
});

describe("didTakeAsShown", () => {
  it("says a delete that took the row did", () => {
    expect(didTakeAsShown("deleted")).toBe(true);
  });

  it("says a row an earlier press took was not taken by this one", () => {
    expect(didTakeAsShown("gone")).toBe(false);
  });

  it("refuses a row that changed since the page loaded", () => {
    expect(() => didTakeAsShown("changed")).toThrow(
      "This changed since the page loaded.",
    );
  });
});
