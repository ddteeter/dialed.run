import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, expectTypeOf, it } from "vitest";

import { rateLimits } from "../../src/db/schema-core";
import { deploymentPosture } from "../../src/modules/auth/create-auth";
import { env } from "../../src/env";
import { HANDLE_CLAIMS_PER_HOUR } from "../../src/lib/contracts/rate-limits";
import { newUlid } from "../../src/lib/ids";
import {
  Uncounted,
  claimEmailSend,
  claimLimit,
  claimRunnerChange,
  claimSignInTry,
  countWithin,
  isWithinRateLimit,
  spendReceipt,
  countInBatch,
  countInBatchWhere,
  countLimit,
  limitClaimOf,
  LimitsPosture,
  type Receipt,
  type SendClaim,
} from "../../src/modules/ops/limits";
import {
  Counted,
  type CountedClaim,
} from "../../src/modules/ops/limits/rate-limit";
import { countRow, countedKeys } from "../rate-limit-rows";

/**
 * A counted sink takes a receipt that only the rate limiter mints, when a
 * count it just made is within its limit. One receipt is one call.
 */
const db = drizzle(env.DIALED_CORE);

const NOW = 1_800_000_000;

async function handleReceipt(): Promise<Counted<"handle-runner">> {
  const claim = await claimLimit(db, "handle-runner", newUlid(), NOW);
  if (!claim.isAllowed) throw new Error("expected an allowed claim");
  return claim.receipt;
}

describe("a claim's receipt", () => {
  it("comes with an allowed claim, of the claim's kind", async () => {
    const receipt = await handleReceipt();
    expect(receipt).toBeInstanceOf(Counted);
    expect(receipt.kind).toBe("handle-runner");
  });

  it("does not come with a refusal", async () => {
    const userId = newUlid();
    await db
      .insert(rateLimits)
      .values(countRow("handle-runner", userId, HANDLE_CLAIMS_PER_HOUR, NOW));
    expect(await claimLimit(db, "handle-runner", userId, NOW)).toStrictEqual({
      isAllowed: false,
      until: NOW + 60 * 60,
    });
  });

  it("names its kind from every claim", async () => {
    const address = `${newUlid()}@example.com`;
    const kinds = [
      await claimEmailSend(db, "verify", address, NOW),
      await claimRunnerChange(db, newUlid(), NOW),
      await claimSignInTry(db, address, NOW),
    ].map((claim) => (claim.isAllowed ? claim.receipt.kind : "refused"));
    expect(kinds).toStrictEqual(["verify", "change-runner", "sign-in"]);
  });

  it("is not minted from a count made in a batch", async () => {
    const [rows] = await db.batch([
      countLimit(db, "photo-runner", newUlid(), NOW),
    ]);
    const verdict = limitClaimOf("photo-runner", rows);
    expect(verdict).toStrictEqual({ isAllowed: true });
    expectTypeOf(verdict).toEqualTypeOf<SendClaim>();
  });

  it("is spent once, as its own kind", async () => {
    const receipt = await handleReceipt();
    expect(() => {
      receipt.spend("handle-runner");
    }).not.toThrow();
    expect(() => {
      receipt.spend("handle-runner");
    }).toThrow(new TypeError("A handle-runner count spent twice"));
  });

  it("is not spent as another kind", async () => {
    const receipt: Counted<"handle-runner" | "photo-runner"> =
      await handleReceipt();
    expect(() => {
      receipt.spend("photo-runner");
    }).toThrow(new TypeError("A handle-runner count spent as photo-runner"));
    expect(() => {
      receipt.spend("handle-runner");
    }).not.toThrow();
  });

  it("cannot be made outside the rate limiter", () => {
    expect(() => {
      Reflect.construct(Counted, [Symbol("counted"), "handle-runner"]);
    }).toThrow(new TypeError("Only the rate limiter counts"));
  });

  it("cannot be stood in for by an object of the same shape", () => {
    expectTypeOf<{
      readonly kind: "handle-runner";
      spend: (kind: "handle-runner") => void;
    }>().not.toExtend<Counted<"handle-runner">>();
    expectTypeOf<Counted<"photo-runner">>().not.toExtend<
      Receipt<"handle-runner">
    >();
    expectTypeOf(
      claimLimit(db, "photo-runner", "", NOW),
    ).resolves.toEqualTypeOf<CountedClaim<"photo-runner">>();
  });
});

describe("countWithin", () => {
  it("hands back a receipt within the limit, and none past it", async () => {
    const subject = newUlid();
    const first = await countWithin(db, "weather-runner", subject, 1, 60, NOW);
    expect(first?.kind).toBe("weather-runner");
    expect(
      await countWithin(db, "weather-runner", subject, 1, 60, NOW),
    ).toBeUndefined();
  });

  it("is what isWithinRateLimit answers from", async () => {
    const subject = newUlid();
    expect(
      await isWithinRateLimit(db, "weather-runner", subject, 1, 60, NOW),
    ).toBe(true);
    expect(
      await isWithinRateLimit(db, "weather-runner", subject, 1, 60, NOW),
    ).toBe(false);
  });
});

describe("Uncounted", () => {
  it("takes each reason a call may go uncounted", () => {
    const reasons = [
      "cron",
      "operator",
      "owner only",
      "free",
      "claimed",
      "count unavailable",
    ] as const;
    expect(reasons.map((reason) => new Uncounted(reason).reason)).toStrictEqual(
      reasons,
    );
  });

  it("keeps its reason in its type", () => {
    expectTypeOf(new Uncounted("claimed")).toEqualTypeOf<
      Uncounted<"claimed">
    >();
    expectTypeOf<Uncounted<"cron">>().not.toExtend<Uncounted<"claimed">>();
  });

  it("goes uncounted because the limits are off only where they are", () => {
    const posture = deploymentPosture(undefined).limits;
    expect(new Uncounted("limits off", posture).reason).toBe("limits off");
  });

  it("refuses the limits being off on a deployment that limits", () => {
    const posture = deploymentPosture("https://dialed.run").limits;
    expect(() => new Uncounted("limits off", posture)).toThrow(
      new TypeError("This deployment limits: count the call"),
    );
  });

  it("refuses the limits being off with no posture to say so", () => {
    expect(() => {
      Reflect.construct(Uncounted, ["limits off"]);
    }).toThrow(new TypeError("This deployment limits: count the call"));
  });

  it("refuses a posture no origin made", () => {
    expectTypeOf({ isLimited: false }).not.toExtend<LimitsPosture>();
    expect(() => {
      Reflect.construct(Uncounted, ["limits off", { isLimited: false }]);
    }).toThrow(new TypeError("This deployment limits: count the call"));
  });

  it("refuses a posture made from its prototype, with no origin to say", () => {
    const forged: unknown = Object.create(LimitsPosture.prototype);
    expect(forged).toBeInstanceOf(LimitsPosture);
    expect(() => {
      Reflect.construct(Uncounted, ["limits off", forged]);
    }).toThrow(new TypeError("This deployment limits: count the call"));
  });

  it("reads the posture only for the limits being off", () => {
    expect(
      Reflect.construct(Uncounted, ["cron", { isLimited: true }]),
    ).toStrictEqual(new Uncounted("cron"));
  });

  it("refuses any other reason", () => {
    expect(() => {
      Reflect.construct(Uncounted, ["because"]);
    }).toThrow(new TypeError("Not a reason to skip a count: because"));
  });
});

describe("countInBatch", () => {
  it("counts in the batch, and its guard lets a write through within the limit", async () => {
    const subject = newUlid();
    const { count, allowed, receipt } = countInBatch(
      db,
      "deletion-notice",
      subject,
      NOW,
    );
    expect(receipt).toBeInstanceOf(Counted);
    expect(receipt.kind).toBe("deletion-notice");
    const [, within] = await db.batch([
      count,
      db.select({ isAllowed: allowed }).from(rateLimits).limit(1),
    ]);
    expect(within).toStrictEqual([{ isAllowed: 1 }]);
    expect(await countedKeys(db)).toContain(`deletion-notice:${subject}`);
  });

  it("guards the batch's writes shut past the limit", async () => {
    const subject = newUlid();
    await db
      .insert(rateLimits)
      .values(countRow("deletion-notice", subject, 3, NOW));
    const { count, allowed } = countInBatch(
      db,
      "deletion-notice",
      subject,
      NOW,
    );
    const [, past] = await db.batch([
      count,
      db.select({ isAllowed: allowed }).from(rateLimits).limit(1),
    ]);
    expect(past).toStrictEqual([{ isAllowed: 0 }]);
  });

  it("counts at the time it is given", async () => {
    const subject = newUlid();
    const [rows] = await db.batch([
      countInBatch(db, "deletion-notice", subject, NOW).count,
    ]);
    expect(rows).toStrictEqual([{ startedAt: NOW, count: 1 }]);
  });
});

describe("countInBatchWhere", () => {
  it("counts where its condition holds, and its guard reads that count", async () => {
    const subject = newUlid();
    const { count, allowed, receipt } = countInBatchWhere(
      db,
      "takedown-valve",
      subject,
      sql`1`,
      NOW,
    );
    expect(receipt.kind).toBe("takedown-valve");
    const [rows, within] = await db.batch([
      count,
      db.select({ isAllowed: allowed }).from(rateLimits).limit(1),
    ]);
    expect(rows).toStrictEqual([{ startedAt: NOW, count: 1 }]);
    expect(within).toStrictEqual([{ isAllowed: 1 }]);
    const [again] = await db.batch([
      countInBatchWhere(db, "takedown-valve", subject, sql`1`, NOW).count,
    ]);
    expect(again).toStrictEqual([{ startedAt: NOW, count: 2 }]);
  });

  it("counts nothing where its condition does not hold", async () => {
    const subject = newUlid();
    const [rows] = await db.batch([
      countInBatchWhere(db, "takedown-valve", subject, sql`0`, NOW).count,
    ]);
    expect(rows).toStrictEqual([]);
    expect(await countedKeys(db)).not.toContain(`takedown-valve:${subject}`);
  });
});

describe("spendReceipt", () => {
  it("spends a count once", async () => {
    const receipt = await handleReceipt();
    spendReceipt(receipt, "handle-runner");
    expect(() => {
      spendReceipt(receipt, "handle-runner");
    }).toThrow(new TypeError("A handle-runner count spent twice"));
  });

  it("refuses a look-alike of an uncounted call, which its type admits", () => {
    const lookAlike: Receipt<"handle-runner"> = { reason: "cron" };
    expect(() => {
      spendReceipt(lookAlike, "handle-runner");
    }).toThrow(new TypeError("Not a receipt"));
  });

  it("lets an uncounted call through each time", () => {
    const receipt: Receipt<"handle-runner"> = new Uncounted("cron");
    spendReceipt(receipt, "handle-runner");
    expect(() => {
      spendReceipt(receipt, "handle-runner");
    }).not.toThrow();
  });
});
