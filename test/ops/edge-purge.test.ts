import { describe, expect, it, vi } from "vitest";

import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { rateLimits } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { profileCacheTags } from "../../src/lib/cache-tags";
import { newUlid } from "../../src/lib/ids";
import { Uncounted } from "../../src/modules/ops/limits";
import {
  PURGES_PER_RUNNER_PER_MINUTE,
  purgeAndSync,
  purgeAndSyncWithin,
  purgePublicPages,
  purgePublicPagesFor,
  purgeTags,
  type EdgeCache,
  type PurgeDeps,
} from "../../src/modules/ops/public-web/edge-purge";
import { countedFor } from "../email-receipts";

/**
 * The edge purge (design 163): one call per retraction, in the
 * background, never failing the write, and a refusal reported.
 */
function harness(edge: EdgeCache) {
  const kept: Promise<unknown>[] = [];
  const report = vi.fn<PurgeDeps["report"]>();
  const deps: PurgeDeps = {
    edge,
    keepAlive: (promise) => {
      kept.push(promise);
    },
    report,
  };
  return { deps, kept, report, settled: () => Promise.all(kept) };
}

const purged = (): CachePurgeResult => ({ success: true, errors: [] });

/**
An error whose name is its own to choose, as a platform's may be.
*/
class NamedItself extends Error {
  override readonly name = "handle:maya";
}

/**
An operator's receipt, built on each use (design 283: never at module scope).
*/
function operator(): Uncounted<"operator"> {
  return new Uncounted("operator");
}

describe("purgeTags", () => {
  it("purges every tag once, in one call, kept alive past the response", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const { deps, kept, report, settled } = harness({ purge });

    purgeTags(operator(), deps, ["entry:e1", "runner:u1", "entry:e1"]);
    await settled();

    expect(purge.mock.calls).toStrictEqual([
      [{ tags: ["entry:e1", "runner:u1"] }],
    ]);
    expect(kept).toHaveLength(1);
    expect(report).not.toHaveBeenCalled();
  });

  it("calls the cache's own purge, on the cache", async () => {
    const edge = {
      calls: [] as string[][],
      purge(this: { calls: string[][] }, options: CachePurgeOptions) {
        this.calls.push(options.tags ?? []);
        return Promise.resolve(purged());
      },
    };
    const { deps, settled } = harness(edge);

    purgeTags(operator(), deps, ["runner:u1"]);
    await settled();

    expect(edge.calls).toStrictEqual([["runner:u1"]]);
  });

  it("names nothing when there is nothing to purge", () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const { deps, kept } = harness({ purge });

    purgeTags(operator(), deps, []);

    expect(purge).not.toHaveBeenCalled();
    expect(kept).toHaveLength(0);
  });

  it("does nothing where the runtime has no Workers Caching", () => {
    const { deps, kept, report } = harness({});

    expect(() => {
      purgeTags(operator(), deps, ["runner:u1"]);
    }).not.toThrow();
    expect(kept).toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
  });

  it("reports a refusal with the tags, its codes and their count, never failing", async () => {
    const { deps, report, settled } = harness({
      purge: () =>
        Promise.resolve({
          success: false,
          errors: [
            { code: 1134, message: "rate limited" },
            { code: 7, message: "busy" },
          ],
        }),
    });

    purgeTags(operator(), deps, ["entry:e1", "runner:u1"]);
    await settled();

    expect(report.mock.calls).toStrictEqual([
      [
        new Error("edge purge refused"),
        {
          tags: "entry:e1,runner:u1",
          codes: "1134,7",
          count: "2",
        },
      ],
    ]);
  });

  it("reports a purge that rejects, with the tags and what was thrown by name", async () => {
    const { deps, report, settled } = harness({
      purge: () => Promise.reject(new Error("network")),
    });

    purgeTags(operator(), deps, ["runner:u1"]);
    await settled();

    expect(report.mock.calls).toStrictEqual([
      [new Error("edge purge failed"), { tags: "runner:u1", thrown: "Error" }],
    ]);
  });

  it("reports a purge that throws before it returns, and never throws itself", async () => {
    const { deps, report, settled } = harness({
      purge: () => {
        throw new TypeError("sync");
      },
    });

    expect(() => {
      purgeTags(operator(), deps, ["runner:u1"]);
    }).not.toThrow();
    await settled();

    expect(report.mock.calls).toStrictEqual([
      [
        new Error("edge purge failed"),
        { tags: "runner:u1", thrown: "TypeError" },
      ],
    ]);
  });

  it.each([
    ["an abort", new DOMException("aborted", "AbortError"), "AbortError"],
    ["a timeout", new DOMException("too slow", "TimeoutError"), "TimeoutError"],
    ["a type error", new TypeError("bad tag"), "TypeError"],
    ["a plain error", new Error("network"), "Error"],
    ["an error under another name", new RangeError("far"), "other"],
    ["an error that names itself", new NamedItself("named"), "other"],
    ["a thrown string", "TypeError", "other"],
    ["a thrown object with a name", { name: "TypeError" }, "other"],
  ])("names %s as what was thrown", async (_label, thrown, name) => {
    const { deps, report, settled } = harness({
      purge: vi.fn<NonNullable<EdgeCache["purge"]>>().mockRejectedValue(thrown),
    });

    purgeTags(operator(), deps, ["runner:u1"]);
    await settled();

    expect(report.mock.calls).toStrictEqual([
      [new Error("edge purge failed"), { tags: "runner:u1", thrown: name }],
    ]);
  });

  it("spends the count it is handed, so one count purges once", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const { deps, settled } = harness({ purge });
    const receipt = await countedFor("purge-runner");

    purgeTags(receipt, deps, ["runner:u1"]);
    expect(() => {
      purgeTags(receipt, deps, ["runner:u1"]);
    }).toThrow(new TypeError("A purge-runner count spent twice"));
    await settled();

    expect(purge).toHaveBeenCalledOnce();
  });
});

describe("what a failed purge reports", () => {
  it("names a refused profile purge by the runner's id, never the handle", async () => {
    const { deps, report, settled } = harness({
      purge: () =>
        Promise.resolve({
          success: false,
          errors: [{ code: 1134, message: "rate limited" }],
        }),
    });

    purgeTags(operator(), deps, profileCacheTags("u1", "maya"));
    await settled();

    expect(report.mock.calls).toStrictEqual([
      [
        new Error("edge purge refused"),
        { tags: "runner:u1,handle:", codes: "1134", count: "1" },
      ],
    ]);
  });

  it("names a profile purge that rejects by the runner's id, never the handle", async () => {
    const { deps, report, settled } = harness({
      purge: () => Promise.reject(new Error("network")),
    });

    purgeTags(operator(), deps, [
      ...profileCacheTags("u1", "maya"),
      "entry:e1",
    ]);
    await settled();

    expect(report.mock.calls).toStrictEqual([
      [
        new Error("edge purge failed"),
        { tags: "runner:u1,handle:,entry:e1", thrown: "Error" },
      ],
    ]);
  });

  it("still purges the handle's page itself", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const { deps, settled } = harness({ purge });

    purgeTags(operator(), deps, profileCacheTags("u1", "maya"));
    await settled();

    expect(purge.mock.calls).toStrictEqual([
      [{ tags: ["runner:u1", "handle:maya"] }],
    ]);
  });
});

describe("purgeAndSync", () => {
  it("purges the tags and syncs the public photos of the kits and runners they name", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const { deps, settled } = harness({ purge });
    const sync = vi.fn();

    purgeAndSync(deps, sync, operator(), [
      "entry:e1",
      "runner:u1",
      "handle:maya",
    ]);
    await settled();

    expect(purge.mock.calls).toStrictEqual([
      [{ tags: ["entry:e1", "runner:u1", "handle:maya"] }],
    ]);
    expect(sync.mock.calls).toStrictEqual([
      [{ entryIds: ["e1"], runnerIds: ["u1"] }],
    ]);
  });
});

describe("purgePublicPages", () => {
  it("holds the reason its caller named", () => {
    expect(purgePublicPages(new Uncounted("cron")).receipt).toStrictEqual(
      new Uncounted("cron"),
    );
  });

  it("degrades to nothing in a runtime without Workers Caching, as vitest's is", () => {
    // workerd under vitest exports `cache` with no `purge` (checked
    // 2026-10-28, even with `cache.enabled` in the test config): the
    // writer's purge must neither throw nor wait.
    expect(() => {
      purgePublicPages(new Uncounted("cron"))(["runner:u1"]);
    }).not.toThrow();
  });
});

/**
Everything a purge kept alive has settled, including what it kept alive in turn.
*/
async function allSettled(kept: Promise<unknown>[]): Promise<void> {
  let seen = 0;
  while (seen < kept.length) {
    seen = kept.length;
    await Promise.all(kept);
  }
}

describe("purgeAndSyncWithin (SA-L15)", () => {
  it("purges and syncs while the runner's share allows", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const sync = vi.fn();
    const { deps, kept, report } = harness({ purge });
    const receipt = await countedFor("purge-runner");

    purgeAndSyncWithin(deps, sync, () => Promise.resolve(receipt), [
      "entry:e1",
    ]);
    await allSettled(kept);

    expect(purge.mock.calls).toStrictEqual([[{ tags: ["entry:e1"] }]]);
    expect(sync).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
    // The purge spent it.
    expect(() => {
      receipt.spend("purge-runner");
    }).toThrow(new TypeError("A purge-runner count spent twice"));
  });

  it("past the share, syncs the photos and leaves the page to its lifetime", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const sync = vi.fn();
    const { deps, kept, report } = harness({ purge });

    purgeAndSyncWithin(deps, sync, () => Promise.resolve(undefined), [
      "entry:e1",
    ]);
    await allSettled(kept);

    expect(purge).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(sync.mock.calls).toStrictEqual([
      [{ entryIds: ["e1"], runnerIds: [] }],
    ]);
  });

  it("purges once, uncounted, when the count cannot answer, and reports it once under the purge's kind", async () => {
    const purge = vi.fn(() => Promise.resolve(purged()));
    const { deps, kept, report } = harness({ purge });
    const failure = new Error("d1");

    purgeAndSyncWithin(deps, vi.fn(), () => Promise.reject(failure), [
      "entry:e1",
    ]);
    await allSettled(kept);

    expect(purge.mock.calls).toStrictEqual([[{ tags: ["entry:e1"] }]]);
    expect(report.mock.calls).toStrictEqual([
      [failure, { kind: "purge-runner" }],
    ]);
  });
});

describe("purgePublicPagesFor (SA-L15)", () => {
  it("counts each of the runner's purges, a minute at a time", async () => {
    const userId = newUlid();
    const db = drizzle(env.DIALED_CORE);

    purgePublicPagesFor(userId)([`runner:${userId}`]);

    await vi.waitFor(async () => {
      const [row] = await db
        .select()
        .from(rateLimits)
        .where(eq(rateLimits.subject, userId));
      expect(row).toMatchObject({ kind: "purge-runner", count: 1 });
    });
    expect(PURGES_PER_RUNNER_PER_MINUTE).toBe(2);
  });
});
