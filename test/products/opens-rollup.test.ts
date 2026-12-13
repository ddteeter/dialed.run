import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { productLinkClicks, wardrobeItems } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { eq } from "drizzle-orm";
import {
  dayOpensQuery,
  MAX_OPENS_ROWS,
  rollupLinkOpens,
} from "../../src/modules/products/links/opens-rollup";
import { newUlid } from "../../src/lib/ids";
import { makeItem, makeUser, resetTables } from "../feed/helpers";

/**
 * The daily rollup of product link opens (design 364, #1680): each day's
 * points, read back over a faked SQL API, into `product_link_clicks` by the
 * runner whose garment it still is.
 */
function core() {
  return drizzle(env.DIALED_CORE);
}

/**
 * The firing's day, so the days rolled up are the 12th, 11th and 10th.
 */
const TODAY = "2026-12-13";
const DAY_12 = "2026-12-12";
const DAY_11 = "2026-12-11";
const DAY_10 = "2026-12-10";
const PRODUCT = "01PRODUCT0000000000000000A";

type Row = Readonly<{ garmentId: string; productId: string; opens: unknown }>;

/**
 * A SQL API that answers each day's query with that day's rows, and every
 * other query with none.
 */
function sqlApi(byDay: ReadonlyMap<string, readonly Row[]>) {
  return vi.fn((query: string) => {
    for (const [day, rows] of byDay) {
      if (query === dayOpensQuery(day)) {
        return Promise.resolve({ meta: [], data: rows, rows: rows.length });
      }
    }
    return Promise.resolve({ meta: [], data: [], rows: 0 });
  });
}

async function counts() {
  return core()
    .select()
    .from(productLinkClicks)
    .orderBy(productLinkClicks.day, productLinkClicks.ownerId);
}

async function rollup(query: ((sql: string) => Promise<unknown>) | undefined) {
  const anomalies: string[] = [];
  await rollupLinkOpens(TODAY, anomalies, { query, db: core() });
  return anomalies;
}

beforeEach(async () => {
  await resetTables();
  await core().delete(productLinkClicks);
});

describe("rollupLinkOpens", () => {
  it("counts a day's opens for the runner whose garment it is", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    const query = sqlApi(
      new Map([
        [DAY_12, [{ garmentId: garment, productId: PRODUCT, opens: 3 }]],
      ]),
    );

    expect(await rollup(query)).toStrictEqual([]);

    expect(await counts()).toStrictEqual([
      { ownerId: owner, productId: PRODUCT, day: "2026-12-12", count: 3 },
    ]);
  });

  it("asks for each of the days before today's, newest first", async () => {
    const query = sqlApi(new Map());

    await rollup(query);

    expect(query.mock.calls.map(([sql]) => sql)).toStrictEqual(
      [DAY_12, DAY_11, DAY_10].map((day) => dayOpensQuery(day)),
    );
  });

  it("adds one runner's garments of one product into one count", async () => {
    const owner = await makeUser();
    const first = await makeItem({ userId: owner });
    const second = await makeItem({ userId: owner });
    const query = sqlApi(
      new Map([
        [
          DAY_11,
          [
            { garmentId: first, productId: PRODUCT, opens: 2 },
            { garmentId: second, productId: PRODUCT, opens: "5" },
          ],
        ],
      ]),
    );

    await rollup(query);

    expect(await counts()).toStrictEqual([
      { ownerId: owner, productId: PRODUCT, day: "2026-12-11", count: 7 },
    ]);
  });

  it("sets a day's counts, so a second run of the same day changes nothing", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    const query = sqlApi(
      new Map([
        [DAY_12, [{ garmentId: garment, productId: PRODUCT, opens: 4 }]],
      ]),
    );

    await rollup(query);
    await rollup(query);

    expect(await counts()).toStrictEqual([
      { ownerId: owner, productId: PRODUCT, day: "2026-12-12", count: 4 },
    ]);
  });

  it("replaces a day's rows whole, and leaves the days it does not roll up", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    await core()
      .insert(productLinkClicks)
      .values([
        { ownerId: owner, productId: "01OLD", day: "2026-12-12", count: 9 },
        { ownerId: owner, productId: PRODUCT, day: "2026-12-09", count: 1 },
      ]);
    const query = sqlApi(
      new Map([
        [DAY_12, [{ garmentId: garment, productId: PRODUCT, opens: 2 }]],
      ]),
    );

    await rollup(query);

    expect(await counts()).toStrictEqual([
      { ownerId: owner, productId: PRODUCT, day: "2026-12-09", count: 1 },
      { ownerId: owner, productId: PRODUCT, day: "2026-12-12", count: 2 },
    ]);
  });

  it("counts nothing for a garment that is gone", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    await core().delete(wardrobeItems).where(eq(wardrobeItems.id, garment));
    const query = sqlApi(
      new Map([
        [DAY_12, [{ garmentId: garment, productId: PRODUCT, opens: 2 }]],
      ]),
    );

    expect(await rollup(query)).toStrictEqual([]);

    expect(await counts()).toStrictEqual([]);
  });

  it("says in the digest that it is not set, and reads nothing", async () => {
    expect(await rollup(undefined)).toStrictEqual([
      "link opens rollup: CF_ACCOUNT_ID or ANALYTICS_SQL_TOKEN is not set, so no day was rolled up",
    ]);
  });

  it("names a day the SQL API failed, and rolls up the others", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    const answer = sqlApi(
      new Map([
        [DAY_11, [{ garmentId: garment, productId: PRODUCT, opens: 1 }]],
      ]),
    );
    const query = vi.fn((sql: string) =>
      sql === dayOpensQuery(DAY_12)
        ? Promise.reject(new Error("Analytics Engine SQL API answered 500"))
        : answer(sql),
    );

    expect(await rollup(query)).toStrictEqual([
      "link opens rollup for 2026-12-12 failed: Analytics Engine SQL API answered 500",
    ]);
    expect(await counts()).toStrictEqual([
      { ownerId: owner, productId: PRODUCT, day: "2026-12-11", count: 1 },
    ]);
  });

  it.each<[string, Row]>([
    [
      "a garment id that is not one",
      { garmentId: "x", productId: PRODUCT, opens: 1 },
    ],
    [
      "no product",
      { garmentId: "01GARMENT0000000000000000A", productId: "", opens: 1 },
    ],
    [
      "a count that is not whole",
      {
        garmentId: "01GARMENT0000000000000000A",
        productId: PRODUCT,
        opens: "1.5",
      },
    ],
    [
      "a count of none",
      { garmentId: "01GARMENT0000000000000000A", productId: PRODUCT, opens: 0 },
    ],
  ])("names, without quoting, an answer with %s", async (_case, row) => {
    const query = sqlApi(new Map([[DAY_10, [row]]]));

    expect(await rollup(query)).toStrictEqual([
      "link opens rollup for 2026-12-10 failed: the SQL API's answer did not parse",
    ]);
  });
});

describe("rollupLinkOpens at the cut", () => {
  it("says in the digest when a day reached the most garments it reads, and keeps them", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    const others = Array.from({ length: MAX_OPENS_ROWS - 1 }, () => ({
      garmentId: newUlid(),
      productId: PRODUCT,
      opens: 1,
    }));
    const query = sqlApi(
      new Map([
        [
          DAY_12,
          [{ garmentId: garment, productId: PRODUCT, opens: 9 }, ...others],
        ],
      ]),
    );

    expect(await rollup(query)).toStrictEqual([
      `link opens rollup for 2026-12-12 kept only the ${String(MAX_OPENS_ROWS)} most opened garments`,
    ]);
    expect(await counts()).toStrictEqual([
      { ownerId: owner, productId: PRODUCT, day: "2026-12-12", count: 9 },
    ]);
  });

  it("says nothing one garment short of it", async () => {
    const owner = await makeUser();
    const garment = await makeItem({ userId: owner });
    const others = Array.from({ length: MAX_OPENS_ROWS - 2 }, () => ({
      garmentId: newUlid(),
      productId: PRODUCT,
      opens: 1,
    }));
    const query = sqlApi(
      new Map([
        [
          DAY_12,
          [{ garmentId: garment, productId: PRODUCT, opens: 9 }, ...others],
        ],
      ]),
    );

    expect(await rollup(query)).toStrictEqual([]);
  });
});

describe("dayOpensQuery", () => {
  it("reads one UTC day's opens per garment and product, the most opened first", () => {
    expect(dayOpensQuery(DAY_12)).toBe(
      [
        "SELECT blob1 AS garmentId, blob2 AS productId,",
        "sum(_sample_interval) AS opens",
        "FROM dialed_link_opens",
        "WHERE timestamp >= toDateTime('2026-12-12 00:00:00', 'Etc/UTC')",
        "AND timestamp < toDateTime('2026-12-13 00:00:00', 'Etc/UTC')",
        "GROUP BY blob1, blob2",
        "ORDER BY opens DESC",
        `LIMIT ${String(MAX_OPENS_ROWS)}`,
        "FORMAT JSON",
      ].join("\n"),
    );
  });
});
