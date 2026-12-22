import { and, eq } from "drizzle-orm";
import { CountFailedError } from "../../src/modules/enrichment/bounds";
import { withFailingCount } from "../failing-count";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { rateLimits } from "../../src/db/schema-core";
import { env } from "../../src/env";
import {
  GLOBAL_SUBJECT,
  type RateLimitKind,
} from "../../src/lib/contracts/rate-limits";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { sweepRateLimits } from "../../src/modules/ops/limits";
import { countRow } from "../rate-limit-rows";
import {
  canSpendProductProxyCall,
  claimModelCall,
  claimModelTurn,
  claimPageFetch,
  claimProxyCall,
  claimProxyFor,
  canSpendRunnerRequest,
  ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY,
  MODEL_CALLS_PER_HOUR,
  PAGE_FETCHES_PER_HOUR,
  PROXY_CALLS_PER_DAY,
  PROXY_CALLS_PER_PRODUCT_PER_DAY,
} from "../../src/modules/enrichment/spend-limit";

/**
 * Enrichment's spend counts on real D1: each allows its number in
 * its window, refuses the next, and starts over once the window ends.
 */

const db = drizzle(env.DIALED_CORE);
const NOW = 1_800_000_000;
const HOUR = 60 * 60;
const DAY = 24 * HOUR;

// Written out rather than drawn while the file is collected (#1844); each
// test starts from an empty table, so one id serves them all.
const RUNNER = "01M9RH3V578BMRYX2ADMYA03YV";
const PRODUCT = "01M9RH3V59NNCGFN43WPBPG6V4";

beforeEach(async () => {
  await db.delete(rateLimits);
});

async function countOf(
  kind: RateLimitKind,
  subject = GLOBAL_SUBJECT,
): Promise<number | undefined> {
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(and(eq(rateLimits.kind, kind), eq(rateLimits.subject, subject)));
  return row?.count;
}

type CanSpend = (now: number) => Promise<boolean>;

/**
`ask` `times` times at `at`, and every answer.
*/
async function answers(
  canSpend: CanSpend,
  times: number,
  at = NOW,
): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let n = 0; n < times; n += 1) out.push(await canSpend(at));
  return out;
}

function canSpendAsRunner(now: number): Promise<boolean> {
  return canSpendRunnerRequest(db, RUNNER, now);
}

async function canSpendFetch(now: number): Promise<boolean> {
  return (await claimPageFetch(db, now)) !== undefined;
}

async function canSpendProxy(now: number): Promise<boolean> {
  return (await claimProxyCall(db, now)) !== undefined;
}

function canSpendProductProxy(now: number): Promise<boolean> {
  return canSpendProductProxyCall(db, PRODUCT, now);
}

async function canSpendModel(now: number): Promise<boolean> {
  return (await claimModelCall(db, now)) !== undefined;
}

describe("the spend counts", () => {
  it.each([
    {
      name: "a runner's requests",
      canSpend: canSpendAsRunner,
      limit: ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY,
      windowS: DAY,
    },
    {
      name: "page fetches",
      canSpend: canSpendFetch,
      limit: PAGE_FETCHES_PER_HOUR,
      windowS: HOUR,
    },
    {
      name: "proxy calls",
      canSpend: canSpendProxy,
      limit: PROXY_CALLS_PER_DAY,
      windowS: DAY,
    },
    {
      name: "a product's proxy calls",
      canSpend: canSpendProductProxy,
      limit: PROXY_CALLS_PER_PRODUCT_PER_DAY,
      windowS: DAY,
    },
    {
      name: "model calls",
      canSpend: canSpendModel,
      limit: MODEL_CALLS_PER_HOUR,
      windowS: HOUR,
    },
  ])(
    "$name: allows the window's number, refuses the next, and starts over when it ends",
    async ({ canSpend, limit, windowS }) => {
      const first = await answers(canSpend, limit);
      expect(first.every(Boolean)).toBe(true);
      expect(await canSpend(NOW + windowS - 1)).toBe(false);
      expect(await canSpend(NOW + windowS)).toBe(true);
    },
  );

  it("hands back each count's receipt, as its own kind", async () => {
    const page = await claimPageFetch(db, NOW);
    const proxy = await claimProxyCall(db, NOW);
    const model = await claimModelCall(db, NOW);
    expect(page?.kind).toBe("page-fetch");
    expect(proxy?.kind).toBe("proxy-call");
    expect(model?.kind).toBe("model-call");
  });

  it("are the owner's numbers", () => {
    expect(ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY).toBe(50);
    expect(PAGE_FETCHES_PER_HOUR).toBe(200);
    expect(PROXY_CALLS_PER_DAY).toBe(150);
    expect(PROXY_CALLS_PER_PRODUCT_PER_DAY).toBe(1);
    expect(MODEL_CALLS_PER_HOUR).toBe(200);
  });

  it("counts each runner, and each global count, on its own", async () => {
    const runner = newUlid();
    await canSpendRunnerRequest(db, runner, NOW);
    await claimPageFetch(db, NOW);
    await claimProxyCall(db, NOW);
    await canSpendProductProxyCall(db, PRODUCT, NOW);
    await claimModelCall(db, NOW);
    expect(await countOf("enrich-runner", runner)).toBe(1);
    expect(await countOf("proxy-product", PRODUCT)).toBe(1);
    expect(await countOf("model-call")).toBe(1);
    expect(await canSpendProductProxyCall(db, newUlid(), NOW)).toBe(true);
    expect(await countOf("page-fetch")).toBe(1);
    expect(await countOf("proxy-call")).toBe(1);
    expect(await canSpendRunnerRequest(db, newUlid(), NOW)).toBe(true);
  });

  it("counts from the present when no time is given (the production call)", async () => {
    const runner = newUlid();
    await canSpendRunnerRequest(db, runner);
    await claimPageFetch(db);
    await claimProxyCall(db);
    await canSpendProductProxyCall(db, PRODUCT);
    await claimModelCall(db);
    const rows = await db.select().from(rateLimits);
    for (const row of rows) {
      expect(Math.abs(row.windowStartedAt - nowSeconds())).toBeLessThan(60);
    }
    expect(rows).toHaveLength(5);
  });
});

describe("claimProxyFor", () => {
  it("pays the call with the day's count, after the product's", async () => {
    const receipt = await claimProxyFor(db, PRODUCT);
    expect(receipt?.kind).toBe("proxy-call");
    expect(await countOf("proxy-product", PRODUCT)).toBe(1);
    expect(await countOf("proxy-call")).toBe(1);
  });

  it("spends nothing shared on a product that has had its call today", async () => {
    await claimProxyFor(db, PRODUCT);
    expect(await claimProxyFor(db, PRODUCT)).toBeUndefined();
    expect(await countOf("proxy-call")).toBe(1);
  });

  it("gives the product its count back when the day's are spent", async () => {
    await db
      .insert(rateLimits)
      .values(
        countRow(
          "proxy-call",
          GLOBAL_SUBJECT,
          PROXY_CALLS_PER_DAY,
          nowSeconds(),
        ),
      );
    expect(await claimProxyFor(db, PRODUCT)).toBeUndefined();
    expect(await countOf("proxy-product", PRODUCT)).toBeUndefined();
  });
});

/**
What claiming a proxy call threw while the count of `kind` fails.
*/
async function claimFailure(kind: RateLimitKind): Promise<unknown> {
  try {
    await withFailingCount(kind, () => claimProxyFor(db, PRODUCT));
  } catch (error) {
    return error;
  }
  throw new Error("the claim did not fail");
}

describe("claimProxyFor when the database fails (#1883)", () => {
  it("says the count failed, and gives the product its count back", async () => {
    const failure = await claimFailure("proxy-call");
    expect(failure).toBeInstanceOf(CountFailedError);
    expect(String(failure)).toMatch(
      /^CountFailedError: Counting a proxy call failed: Error: failed statement .*overloaded/u,
    );
    expect(String(failure)).not.toContain(PRODUCT);
    expect(await countOf("proxy-product", PRODUCT)).toBeUndefined();
  });

  it("says so when the product's own count is what failed, and counts nothing shared", async () => {
    const failure = await claimFailure("proxy-product");
    expect(failure).toBeInstanceOf(CountFailedError);
    expect(await countOf("proxy-call")).toBeUndefined();
  });
});

describe("claimModelTurn", () => {
  const model = { extract: () => Promise.resolve({}) };

  it("asks nothing when no model is configured", async () => {
    expect(await claimModelTurn(db, undefined)).toBeUndefined();
    expect(await countOf("model-call")).toBeUndefined();
  });

  it("hands the model one of the hour's calls", async () => {
    const turn = await claimModelTurn(db, model);
    expect(turn).toMatchObject({ model, receipt: { kind: "model-call" } });
    expect(await countOf("model-call")).toBe(1);
  });

  it("says the hour's calls are spent", async () => {
    await db
      .insert(rateLimits)
      .values(
        countRow(
          "model-call",
          GLOBAL_SUBJECT,
          MODEL_CALLS_PER_HOUR,
          nowSeconds(),
        ),
      );
    expect(await claimModelTurn(db, model)).toBe("spent");
  });
});

describe("the rate limits' daily sweep, over spend counts", () => {
  it("keeps a day's count while it can still refuse, and takes it once long over", async () => {
    const runner = newUlid();
    for (let n = 0; n <= ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY; n += 1) {
      await canSpendRunnerRequest(db, runner, NOW);
    }
    // Late in its day, the sweep leaves it, and it still refuses.
    await sweepRateLimits(db, NOW + DAY - 60);
    expect(await canSpendRunnerRequest(db, runner, NOW + DAY - 60)).toBe(false);
    // Long after, it goes.
    await sweepRateLimits(db, NOW + 3 * DAY);
    expect(await countOf("enrich-runner", runner)).toBeUndefined();
  });
});
