import { asc } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { perfDaily } from "../../src/db/schema-ops";
import { opsDb } from "../../src/env";
import {
  answerSchema,
  BadDayError,
  daysBefore,
  FIGURE_MAX,
  FIGURE_TEXT_MAX,
  nextDay,
} from "../../src/lib/sql/analytics-days";
import {
  dailyRollupQuery,
  knownRouteClause,
  rollupRowSchema,
  versionQuery,
  versionRowSchema,
  windowQuery,
  MAX_ROLLUP_ROWS,
  VITALS_DATASET,
} from "../../src/modules/ops/speed/vitals-queries";
import {
  ANSWER_MAX_BYTES,
  ROLLUP_DAYS,
  rollupDepsFromEnv,
  rollupVitals,
  type RollupDeps,
} from "../../src/modules/ops/speed/vitals-rollup";
import {
  isAnyRoute,
  type RouteKnown,
} from "../../src/modules/ops/speed/timing";

/**
A route check that keeps the names `isKnown` keeps and asks no SQL filter.
*/
function keeping(isKnown: (route: string) => boolean): RouteKnown {
  return Object.assign(isKnown, { sqlFilter: () => [] });
}

const isRoot = keeping((route) => route === "/");

/**
 * The daily speed rollup (design 165, step 6), against the real ops
 * database and a SQL API faked per test.
 */

beforeEach(async () => {
  await opsDb().delete(perfDaily);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function apiRow(route: string, overrides: Record<string, unknown> = {}) {
  return {
    route,
    metric: "LCP",
    device: "narrow",
    p50: 1000,
    p75: 1500,
    p95: 2500,
    n: 40,
    ...overrides,
  };
}

/**
 * A SQL API that answers each day from `byDay`, and records what it was
 * asked.
 */
function fakeApi(byDay: Record<string, unknown>) {
  const asked: string[] = [];
  const query = (sql: string): Promise<unknown> => {
    asked.push(sql);
    const day = /'(\d{4}-\d{2}-\d{2}) 00:00:00'/u.exec(sql)?.[1] ?? "";
    const answer = byDay[day];
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(answer ?? { meta: [], data: [], rows: 0 });
  };
  const deps: RollupDeps = { query, db: opsDb(), known: isAnyRoute };
  return { deps, asked };
}

async function stored() {
  return opsDb()
    .select()
    .from(perfDaily)
    .orderBy(asc(perfDaily.day), asc(perfDaily.route), asc(perfDaily.metric));
}

async function storedColumn(column: "day" | "route"): Promise<string[]> {
  const rows = await stored();
  return rows.map((row) => row[column]);
}

/**
The SQL API answering with no rows, in a body of `bytes` bytes.
*/
function weighing(bytes: number): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"data":[]}'.padEnd(bytes, " "))),
    ),
  );
}

function answering(status: number, body: unknown) {
  const fetchImpl = vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json(body, { status })),
  );
  vi.stubGlobal("fetch", fetchImpl);
  return fetchImpl;
}

describe("knownRouteClause", () => {
  it("keeps unmatched, server functions and the listed routes", () => {
    expect(
      knownRouteClause(["/", "/runs/$runId", "/@{$handle}"]),
    ).toStrictEqual([
      "AND (index1 = 'unmatched' OR startsWith(index1, 'serverFn:') OR index1 IN ('/', '/runs/$runId', '/@{$handle}'))",
    ]);
  });

  it("leaves out an id the SQL text could not hold as it is", () => {
    expect(knownRouteClause(["/a", "/b'c", "/d\\e", ""])).toStrictEqual([
      "AND (index1 = 'unmatched' OR startsWith(index1, 'serverFn:') OR index1 IN ('/a'))",
    ]);
  });

  it("keeps only unmatched and server functions when no id is listed", () => {
    expect(knownRouteClause([])).toStrictEqual([
      "AND (index1 = 'unmatched' OR startsWith(index1, 'serverFn:'))",
    ]);
  });

  it("is in each query, before the cut", () => {
    const clause = knownRouteClause(["/a"])[0] ?? "";
    for (const query of [
      dailyRollupQuery("2026-10-30", knownRouteClause(["/a"])),
      windowQuery(0, 3600, knownRouteClause(["/a"])),
      versionQuery(0, knownRouteClause(["/a"])),
    ]) {
      const lines = query.split("\n");
      expect(lines.indexOf(clause)).toBeGreaterThan(-1);
      expect(lines.indexOf(clause)).toBeLessThan(
        lines.findIndex((line) => line.startsWith("GROUP BY")),
      );
    }
  });
});

describe("dailyRollupQuery", () => {
  it("reads one UTC day's weighted percentiles and count per route, metric and device", () => {
    expect(dailyRollupQuery("2026-10-30", [])).toBe(
      [
        "SELECT index1 AS route, blob1 AS metric, blob3 AS device,",
        "quantileExactWeighted(0.5)(double1, _sample_interval) AS p50,",
        "quantileExactWeighted(0.75)(double1, _sample_interval) AS p75,",
        "quantileExactWeighted(0.95)(double1, _sample_interval) AS p95,",
        "sum(_sample_interval) AS n",
        "FROM dialed_vitals",
        "WHERE timestamp >= toDateTime('2026-10-30 00:00:00', 'Etc/UTC')",
        "AND timestamp < toDateTime('2026-10-31 00:00:00', 'Etc/UTC')",
        "GROUP BY index1, blob1, blob3",
        "ORDER BY n DESC",
        "LIMIT 10000",
        "FORMAT JSON",
      ].join("\n"),
    );
    expect(VITALS_DATASET).toBe("dialed_vitals");
    expect(MAX_ROLLUP_ROWS).toBe(10_000);
  });

  it("refuses anything but a day before it reaches the SQL", () => {
    for (const bad of [
      "2026-10-30' OR 1=1 --",
      "2026-1-3",
      "",
      "x2026-10-30",
    ]) {
      expect(() => dailyRollupQuery(bad, [])).toThrow(BadDayError);
    }
    expect(() => nextDay("2026-10-30\n")).toThrow(
      String.raw`not a UTC day: "2026-10-30\n"`,
    );
    expect(new BadDayError("x").name).toBe("BadDayError");
  });

  it("finds the next day across a month and a year", () => {
    expect(nextDay("2026-10-30")).toBe("2026-10-31");
    expect(nextDay("2026-10-31")).toBe("2026-11-01");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
  });
});

describe("daysBefore", () => {
  it("counts back from the day before, newest first, across a month", () => {
    expect(daysBefore("2026-03-02", 3)).toStrictEqual([
      "2026-03-01",
      "2026-02-28",
      "2026-02-27",
    ]);
    expect(ROLLUP_DAYS).toBe(3);
  });
});

describe("rollupVitals", () => {
  it("rolls up each of the last three days into perf_daily", async () => {
    const { deps, asked } = fakeApi({
      "2026-10-30": {
        data: [
          apiRow("/closet/"),
          apiRow("/feed/", { metric: "server", device: "2xx" }),
        ],
      },
      "2026-10-28": { data: [apiRow("/runs/$runId", { device: "wide" })] },
    });
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, deps);

    expect(anomalies).toStrictEqual([]);
    expect(asked).toStrictEqual([
      dailyRollupQuery("2026-10-30", []),
      dailyRollupQuery("2026-10-29", []),
      dailyRollupQuery("2026-10-28", []),
    ]);
    expect(await stored()).toStrictEqual([
      { day: "2026-10-28", ...apiRow("/runs/$runId", { device: "wide" }) },
      { day: "2026-10-30", ...apiRow("/closet/") },
      {
        day: "2026-10-30",
        ...apiRow("/feed/", { metric: "server", device: "2xx" }),
      },
    ]);
  });

  it("asks for the known routes' rows only", async () => {
    const { deps, asked } = fakeApi({});
    await rollupVitals("2026-10-31", [], {
      ...deps,
      known: Object.assign(() => true, {
        sqlFilter: () => knownRouteClause(["/closet/"]),
      }),
    });
    expect(asked[0]).toBe(
      dailyRollupQuery("2026-10-30", knownRouteClause(["/closet/"])),
    );
  });

  it("stores only the route names `known` keeps (SA-M34)", async () => {
    const { deps } = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/"), apiRow("/x/0001")] },
    });
    await rollupVitals("2026-10-31", [], {
      ...deps,
      known: keeping((route) => route === "/closet/"),
    });
    expect(await storedColumn("route")).toStrictEqual(["/closet/"]);
  });

  it("takes numbers sent as strings", async () => {
    const { deps } = fakeApi({
      "2026-10-30": {
        data: [
          apiRow("/closet/", {
            p50: "999.25",
            p75: "1.5e+3",
            p95: "25e002",
            n: "40",
          }),
        ],
      },
    });

    await rollupVitals("2026-10-31", [], deps);

    expect(await stored()).toStrictEqual([
      {
        day: "2026-10-30",
        ...apiRow("/closet/", { p50: 999.25, p75: 1500 }),
      },
    ]);
  });

  it("refuses a number sent with anything before or after it", async () => {
    const { deps } = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/", { p75: " 1500" })] },
      "2026-10-29": { data: [apiRow("/closet/", { p75: "1500 " })] },
    });
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, deps);

    expect(anomalies).toStrictEqual([
      "speed rollup for 2026-10-30 failed: the SQL API's answer did not parse",
      "speed rollup for 2026-10-29 failed: the SQL API's answer did not parse",
    ]);
    expect(await stored()).toStrictEqual([]);
  });

  it("replaces a day on a re-run, dropping a row the new answer lacks", async () => {
    const first = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/"), apiRow("/feed/")] },
    });
    await rollupVitals("2026-10-31", [], first.deps);
    const again = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/", { p50: 900 })] },
    });

    await rollupVitals("2026-10-31", [], again.deps);
    await rollupVitals("2026-10-31", [], again.deps);

    expect(await stored()).toStrictEqual([
      { day: "2026-10-30", ...apiRow("/closet/", { p50: 900 }) },
    ]);
  });

  it("leaves other days alone when it replaces one", async () => {
    await opsDb()
      .insert(perfDaily)
      .values({ day: "2026-10-01", ...apiRow("/closet/") });
    const { deps } = fakeApi({});

    await rollupVitals("2026-10-31", [], deps);

    expect(await stored()).toStrictEqual([
      { day: "2026-10-01", ...apiRow("/closet/") },
    ]);
  });

  it("writes more rows than one insert may bind", async () => {
    const routes = Array.from(
      { length: 25 },
      (_, index) => `/r${String(index)}`,
    );
    const { deps } = fakeApi({
      "2026-10-30": { data: routes.map((route) => apiRow(route)) },
    });

    await rollupVitals("2026-10-31", [], deps);

    expect(await storedColumn("route")).toStrictEqual(
      routes.toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it("reports a day the API could not answer, and rolls up the others", async () => {
    const { deps } = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/")] },
      "2026-10-29": new Error("Analytics Engine SQL API answered 503"),
      "2026-10-28": { data: [apiRow("/feed/")] },
    });
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, deps);

    expect(anomalies).toStrictEqual([
      "speed rollup for 2026-10-29 failed: Analytics Engine SQL API answered 503",
    ]);
    expect(await storedColumn("day")).toStrictEqual([
      "2026-10-28",
      "2026-10-30",
    ]);
  });

  it("names an answer that does not parse without quoting it, and keeps the day it had", async () => {
    await opsDb()
      .insert(perfDaily)
      .values({ day: "2026-10-30", ...apiRow("/closet/") });
    const { deps } = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/", { p50: "secret-ish" })] },
      "2026-10-29": { rows: 0 },
      "2026-10-28": { data: [apiRow("/feed/", { n: 1.5 })] },
    });
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, deps);

    expect(anomalies).toStrictEqual([
      "speed rollup for 2026-10-30 failed: the SQL API's answer did not parse",
      "speed rollup for 2026-10-29 failed: the SQL API's answer did not parse",
      "speed rollup for 2026-10-28 failed: the SQL API's answer did not parse",
    ]);
    expect(await stored()).toStrictEqual([
      { day: "2026-10-30", ...apiRow("/closet/") },
    ]);
  });

  it("refuses a negative count, an empty route and an over-long one", async () => {
    const { deps } = fakeApi({
      "2026-10-30": { data: [apiRow("/closet/", { n: -1 })] },
      "2026-10-29": { data: [apiRow("")] },
      "2026-10-28": { data: [apiRow(`/${"a".repeat(96)}`)] },
    });
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, deps);

    expect(anomalies).toHaveLength(3);
    expect(await stored()).toStrictEqual([]);
  });

  it("accepts a 96-character route, the index's limit", async () => {
    const route = `/${"a".repeat(95)}`;
    const { deps } = fakeApi({ "2026-10-30": { data: [apiRow(route)] } });
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, deps);

    expect(anomalies).toStrictEqual([]);
    expect(await storedColumn("route")).toStrictEqual([route]);
  });

  it("says so, once, when it is not configured, and touches nothing", async () => {
    const anomalies: string[] = [];

    await rollupVitals("2026-10-31", anomalies, {
      query: undefined,
      db: opsDb(),
      known: isAnyRoute,
    });

    expect(anomalies).toStrictEqual([
      "speed rollup: CF_ACCOUNT_ID or ANALYTICS_SQL_TOKEN is not set, so no day was rolled up",
    ]);
    expect(await stored()).toStrictEqual([]);
  });

  it("names a thrown non-error as unknown", async () => {
    const anomalies: string[] = [];
    await rollupVitals("2026-10-31", anomalies, {
      known: isAnyRoute,
      query: vi
        .fn<(sql: string) => Promise<unknown>>()
        .mockRejectedValue("nope"),
      db: opsDb(),
    });
    expect(anomalies[0]).toBe(
      "speed rollup for 2026-10-30 failed: an unknown error",
    );
  });
});

describe("rollupDepsFromEnv", () => {
  it("judges with the route check it is given", () => {
    expect(rollupDepsFromEnv(isRoot, {}).known).toBe(isRoot);
  });

  it("is unconfigured without an account or a token", () => {
    expect(rollupDepsFromEnv(isAnyRoute, {}).query).toBeUndefined();
    expect(
      rollupDepsFromEnv(isAnyRoute, {
        CF_ACCOUNT_ID: "",
        ANALYTICS_SQL_TOKEN: "t",
      }).query,
    ).toBeUndefined();
    expect(
      rollupDepsFromEnv(isAnyRoute, {
        CF_ACCOUNT_ID: "a",
        ANALYTICS_SQL_TOKEN: "",
      }).query,
    ).toBeUndefined();
    expect(
      rollupDepsFromEnv(isAnyRoute, { CF_ACCOUNT_ID: "a" }).query,
    ).toBeUndefined();
    expect(
      rollupDepsFromEnv(isAnyRoute, { ANALYTICS_SQL_TOKEN: "t" }).query,
    ).toBeUndefined();
  });

  it("posts the SQL to the account's endpoint with the token, bounded", async () => {
    const fetchImpl = answering(200, { data: [] });
    const { query } = rollupDepsFromEnv(isAnyRoute);

    await expect(query?.("SELECT 1")).resolves.toStrictEqual({ data: [] });

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/test-account/analytics_engine/sql",
    );
    expect(init?.method).toBe("POST");
    expect(init?.headers).toStrictEqual({ authorization: "Bearer test-token" });
    expect(init?.body).toBe("SELECT 1");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("escapes the account into the path", async () => {
    const fetchImpl = answering(200, { data: [] });
    await rollupDepsFromEnv(isAnyRoute, {
      CF_ACCOUNT_ID: "a/b",
      ANALYTICS_SQL_TOKEN: "t",
    }).query?.("SELECT 1");
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://api.cloudflare.com/client/v4/accounts/a%2Fb/analytics_engine/sql",
    );
  });

  it("refuses an error status by its number alone", async () => {
    answering(503, { errors: ["SELECT secret"] });
    const query = rollupDepsFromEnv(isAnyRoute).query;
    const attempt = query?.("SELECT 1");
    await expect(attempt).rejects.toBeInstanceOf(Error);
    await expect(attempt).rejects.toHaveProperty(
      "message",
      "Analytics Engine SQL API answered 503",
    );
  });

  it("writes to the ops database", () => {
    expect(rollupDepsFromEnv(isAnyRoute).db).toBeDefined();
  });

  it("reads an answer up to its limit, and no further", async () => {
    weighing(ANSWER_MAX_BYTES);
    await expect(
      rollupDepsFromEnv(isAnyRoute).query?.("SELECT 1"),
    ).resolves.toStrictEqual({ data: [] });

    weighing(ANSWER_MAX_BYTES + 1);
    const refused = rollupDepsFromEnv(isAnyRoute).query?.("SELECT 1");
    await expect(refused).rejects.toBeInstanceOf(Error);
    await expect(refused).rejects.toHaveProperty(
      "message",
      "Analytics Engine SQL API's answer exceeded 8388608 bytes",
    );
  });
});

describe("the size of what the SQL API answers", () => {
  const row = apiRow("/closet/");

  it.each([
    ["a number", FIGURE_MAX, FIGURE_MAX + 1],
    ["text", String(FIGURE_MAX), String(FIGURE_MAX + 1)],
  ])(
    "reads a figure sent as %s up to the largest, and none past it",
    (_as, largest, past) => {
      for (const field of ["p50", "p75", "p95", "n"]) {
        expect(
          rollupRowSchema.parse({ ...row, [field]: largest }),
        ).toStrictEqual({ ...row, [field]: FIGURE_MAX });
        expect(
          rollupRowSchema.safeParse({ ...row, [field]: past }).success,
        ).toBe(false);
      }
      const seen = { ...row, version: "v1", firstSeen: 1, lastSeen: 2 };
      for (const field of ["firstSeen", "lastSeen"]) {
        expect(
          versionRowSchema.parse({ ...seen, [field]: largest }),
        ).toMatchObject({ [field]: FIGURE_MAX });
        expect(
          versionRowSchema.safeParse({ ...seen, [field]: past }).success,
        ).toBe(false);
      }
    },
  );

  it("reads a figure written in as many characters as a number takes, and no more", () => {
    const longest = `1.${"0".repeat(FIGURE_TEXT_MAX - 2)}`;
    expect(rollupRowSchema.parse({ ...row, p75: longest }).p75).toBe(1);
    expect(
      rollupRowSchema.safeParse({ ...row, p75: `${longest}0` }).success,
    ).toBe(false);
  });

  it("reads as many rows as a query asks for, and refuses an answer with more", () => {
    const rows = Array.from({ length: MAX_ROLLUP_ROWS }, () => row);
    expect(
      answerSchema(rollupRowSchema, MAX_ROLLUP_ROWS).parse({ data: rows }).data,
    ).toHaveLength(MAX_ROLLUP_ROWS);
    expect(
      answerSchema(rollupRowSchema, MAX_ROLLUP_ROWS).safeParse({
        data: [...rows, row],
      }).success,
    ).toBe(false);
  });
});
