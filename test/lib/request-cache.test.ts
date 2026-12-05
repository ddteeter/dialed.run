import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { env } from "../../src/env";
import {
  primaryDb,
  requestCache,
  runInD1Scope,
  scopedDb,
} from "../../src/lib/sql/d1-session";

/**
 * #565, design 334: what one request reads once. Held by key for the
 * request it was read in, until that request writes to core.
 */

beforeAll(async () => {
  await env.DIALED_CORE.exec(
    "create table if not exists request_cache_probe (x integer)",
  );
  await env.DIALED_WEATHER.exec(
    "create table if not exists request_cache_probe (x integer)",
  );
});

const A = { n: 1 };
const B = { n: 2 };

/**
A cache, and a read that counts its calls and hands back a new object each time.
*/
function counted() {
  const cache = requestCache<{ n: number }>();
  let reads = 0;
  const read = () => {
    reads += 1;
    return { n: reads };
  };
  return { cache, read, reads: () => reads };
}

describe("requestCache", () => {
  it("holds a value for its key, in the request that set it", async () => {
    const cache = requestCache<{ n: number }>();
    await runInD1Scope(undefined, () => {
      expect(cache.get("k")).toBeUndefined();
      cache.set("k", A);
      cache.set("j", B);
      expect(cache.get("k")).toBe(A);
      expect(cache.get("j")).toBe(B);
      expect(cache.get("other")).toBeUndefined();
      return Promise.resolve();
    });
  });

  it("holds nothing outside a request", () => {
    const cache = requestCache<{ n: number }>();
    cache.set("k", A);
    expect(cache.get("k")).toBeUndefined();
  });

  it("keeps two requests apart", async () => {
    const cache = requestCache<{ n: number }>();
    await runInD1Scope(undefined, () => {
      cache.set("k", A);
      return Promise.resolve();
    });
    await runInD1Scope(undefined, () => {
      expect(cache.get("k")).toBeUndefined();
      return Promise.resolve();
    });
  });

  it("keeps two caches apart in one request", async () => {
    const one = requestCache<{ n: number }>();
    const other = requestCache<{ n: number }>();
    await runInD1Scope(undefined, () => {
      one.set("k", A);
      expect(other.get("k")).toBeUndefined();
      return Promise.resolve();
    });
  });

  it("reads once for every caller in a request, and again in the next", async () => {
    const { cache, read, reads } = counted();
    await runInD1Scope(undefined, () => {
      const first = cache.heldOr("k", read);
      expect(cache.heldOr("k", read)).toBe(first);
      expect(cache.heldOr("j", read)).not.toBe(first);
      return Promise.resolve();
    });
    expect(reads()).toBe(2);
    await runInD1Scope(undefined, () => {
      cache.heldOr("k", read);
      return Promise.resolve();
    });
    expect(reads()).toBe(3);
  });

  it("reads every time outside a request", () => {
    const { cache, read, reads } = counted();
    cache.heldOr("k", read);
    cache.heldOr("k", read);
    expect(reads()).toBe(2);
  });

  it("drops what it holds once the request writes to core, either way in", async () => {
    const cache = requestCache<{ n: number }>();
    await runInD1Scope(undefined, async () => {
      cache.set("k", A);
      await scopedDb(env.DIALED_CORE, "core").run(
        sql`insert into request_cache_probe values (1)`,
      );
      expect(cache.get("k")).toBeUndefined();
      cache.set("k", B);
      expect(cache.get("k")).toBe(B);
      await primaryDb(env.DIALED_CORE).run(
        sql`insert into request_cache_probe values (2)`,
      );
      expect(cache.get("k")).toBeUndefined();
    });
  });

  it("keeps what it holds over a read, and over a write to weather", async () => {
    const cache = requestCache<{ n: number }>();
    await runInD1Scope(undefined, async () => {
      cache.set("k", A);
      await scopedDb(env.DIALED_CORE, "core").all(
        sql`select * from request_cache_probe`,
      );
      await primaryDb(env.DIALED_CORE).all(
        sql`select * from request_cache_probe`,
      );
      await scopedDb(env.DIALED_WEATHER, "weather").run(
        sql`insert into request_cache_probe values (1)`,
      );
      expect(cache.get("k")).toBe(A);
    });
  });

  it("reads again after a write, and holds that read", async () => {
    const { cache, read, reads } = counted();
    await runInD1Scope(undefined, async () => {
      cache.heldOr("k", read);
      await scopedDb(env.DIALED_CORE, "core").run(
        sql`insert into request_cache_probe values (3)`,
      );
      const second = cache.heldOr("k", read);
      expect(cache.heldOr("k", read)).toBe(second);
    });
    expect(reads()).toBe(2);
  });
});
