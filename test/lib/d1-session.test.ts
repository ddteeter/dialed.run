import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { env } from "../../src/env";
import {
  coreDbOver,
  DEVICE_BOOKMARK_COOKIE,
  deviceBookmarkCookie,
  deviceBookmarkFrom,
  isWriteStatement,
  newerBookmark,
  offerRunnerBookmark,
  parseBookmark,
  pinPrimary,
  primaryDb,
  runInD1Scope,
  scopedDb,
  scopeOutcome,
  weatherDbOver,
} from "../../src/lib/sql/d1-session";
import { spiedBinding } from "../d1-spy";

async function selectOne(binding: D1Database): Promise<void> {
  await scopedDb(binding, "core").all(sql`select 1`);
}

const known = { earlier: "", later: "" };

beforeAll(async () => {
  for (const db of [env.DIALED_CORE, env.DIALED_WEATHER]) {
    await db.exec("create table if not exists d1_session_probe (x integer)");
  }
  const session = env.DIALED_CORE.withSession("first-primary");
  await session.prepare("select 1").all();
  known.earlier = session.getBookmark() ?? "";
  await session.prepare("select 1").all();
  known.later = session.getBookmark() ?? "";
});

describe("parseBookmark", () => {
  it("keeps a bookmark in the observed format", () => {
    const value = "00000000-0000003d-00000000-" + "0".repeat(32);
    expect(parseBookmark(value)).toBe(value);
  });

  it("refuses anything D1 would throw on", () => {
    expect(parseBookmark(undefined)).toBeUndefined();
    expect(parseBookmark(42)).toBeUndefined();
    expect(parseBookmark("")).toBeUndefined();
    expect(parseBookmark("first-primary")).toBeUndefined();
    expect(parseBookmark("0a-")).toBeUndefined();
    expect(parseBookmark("-0a")).toBeUndefined();
    expect(parseBookmark("0a--0b")).toBeUndefined();
    expect(parseBookmark("0a;0b")).toBeUndefined();
    expect(parseBookmark("x0a")).toBeUndefined();
    expect(parseBookmark("0a x")).toBeUndefined();
  });

  it("caps the length at 128", () => {
    expect(parseBookmark("a".repeat(128))).toBe("a".repeat(128));
    expect(parseBookmark("a".repeat(129))).toBeUndefined();
  });

  it("accepts either case of hex", () => {
    expect(parseBookmark("0A-0b")).toBe("0A-0b");
  });
});

describe("newerBookmark", () => {
  it("takes whichever exists", () => {
    expect(newerBookmark(undefined, undefined)).toBeUndefined();
    expect(newerBookmark("01", undefined)).toBe("01");
    expect(newerBookmark(undefined, "02")).toBe("02");
  });

  it("takes the later one, by string order", () => {
    expect(newerBookmark("01", "02")).toBe("02");
    expect(newerBookmark("02", "01")).toBe("02");
    expect(newerBookmark("02", "02")).toBe("02");
  });

  it("orders real bookmarks the way D1 issued them", () => {
    expect(newerBookmark(known.earlier, known.later)).toBe(known.later);
    expect(newerBookmark(known.later, known.earlier)).toBe(known.later);
  });
});

describe("isWriteStatement", () => {
  it("passes a statement that starts with SELECT as a read, in any case", () => {
    expect(isWriteStatement("select * from t")).toBe(false);
    expect(isWriteStatement("  SELECT 1 -- insert")).toBe(false);
    expect(isWriteStatement("\n\tSelect x from t")).toBe(false);
  });

  it("counts every other statement as a write", () => {
    expect(isWriteStatement("insert into t values (1)")).toBe(true);
    expect(isWriteStatement("update t set x = 1 returning x")).toBe(true);
    expect(isWriteStatement("delete from t")).toBe(true);
    expect(isWriteStatement("replace into t values (1)")).toBe(true);
    expect(
      isWriteStatement("with x as (select 1) insert into t select * from x"),
    ).toBe(true);
    expect(isWriteStatement("/* a */ select 1")).toBe(true);
    expect(isWriteStatement("pragma table_info(t)")).toBe(true);
  });

  it("does not take a word that only starts like select for one", () => {
    expect(isWriteStatement("selected")).toBe(true);
  });
});

describe("scopedDb outside a request", () => {
  it("is the bare binding, so the primary", async () => {
    const spy = spiedBinding();
    await selectOne(spy.binding);
    expect(spy.bare).toEqual(["select 1"]);
    expect(spy.opened).toEqual([]);
  });

  it("leaves nothing behind", () => {
    expect(scopeOutcome()).toStrictEqual({
      bookmark: undefined,
      writerId: undefined,
      backwards: undefined,
      queries: undefined,
    });
  });

  it("ignores a pin and a runner, which only mean something in a request", async () => {
    const spy = spiedBinding();
    pinPrimary("core");
    offerRunnerBookmark("runner-1", known.earlier);
    await selectOne(spy.binding);
    expect(spy.opened).toEqual([]);
  });
});

describe("scopedDb in a request", () => {
  it("opens one unconstrained session, lazily, for every caller", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, async () => {
      scopedDb(spy.binding, "core");
      expect(spy.opened).toEqual([]);
      await selectOne(spy.binding);
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual(["first-unconstrained"]);
    expect(spy.bare).toEqual([]);
  });

  it("starts core from the device's bookmark", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.earlier, () => selectOne(spy.binding));
    expect(spy.opened).toEqual([known.earlier]);
  });

  it("treats a malformed cookie as none", async () => {
    const spy = spiedBinding();
    await runInD1Scope("not;a bookmark", () => selectOne(spy.binding));
    expect(spy.opened).toEqual(["first-unconstrained"]);
  });

  it("never starts weather from the device's bookmark", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.earlier, () =>
      scopedDb(spy.binding, "weather").all(sql`select 1`),
    );
    expect(spy.opened).toEqual(["first-unconstrained"]);
  });

  it("keeps the two databases' sessions apart", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, async () => {
      await selectOne(spy.binding);
      await scopedDb(spy.binding, "weather").all(sql`select 1`);
    });
    expect(spy.opened).toEqual(["first-unconstrained", "first-unconstrained"]);
  });

  it("runs a batch on the session", async () => {
    const spy = spiedBinding();
    const counts = await runInD1Scope(undefined, () => {
      const db = scopedDb(spy.binding, "core");
      return db.batch([db.all(sql`select 1 as n`), db.all(sql`select 2 as n`)]);
    });
    expect(counts).toEqual([[{ n: 1 }], [{ n: 2 }]]);
    expect(spy.bare).toEqual([]);
  });

  it("refuses what a session cannot do", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, () => {
      const client = scopedDb(spy.binding, "core").$client;
      expect(() => client.exec("select 1")).toThrow(
        "a D1 session offers only prepare and batch",
      );
      expect(() => client.withSession()).toThrow(
        "a D1 session offers only prepare and batch",
      );
      return Promise.resolve();
    });
    expect(spy.opened).toEqual([]);
  });

  it("passes exec and withSession to the binding outside a request", async () => {
    const spy = spiedBinding();
    const client = scopedDb(spy.binding, "core").$client;
    await client.exec("select 1");
    client.withSession("first-primary");
    expect(spy.opened).toEqual(["first-primary"]);
  });

  it("decides per query, so a handle made outside a request joins it", async () => {
    const spy = spiedBinding();
    const db = scopedDb(spy.binding, "core");
    await runInD1Scope(undefined, () => db.all(sql`select 1`));
    await db.all(sql`select 1`);
    expect(spy.opened).toEqual(["first-unconstrained"]);
    expect(spy.bare).toEqual(["select 1"]);
  });
});

describe("pinPrimary", () => {
  it("opens first-primary when nothing has been read", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.earlier, async () => {
      pinPrimary("core");
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual(["first-primary"]);
  });

  it("replaces a session already reading a replica, once", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, async () => {
      await selectOne(spy.binding);
      pinPrimary("core");
      pinPrimary("core");
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual(["first-unconstrained", "first-primary"]);
  });

  it("pins only the database it names", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, async () => {
      pinPrimary("weather");
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual(["first-unconstrained"]);
  });
});

describe("offerRunnerBookmark", () => {
  it("starts core from the runner's stored bookmark when it is newer", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.earlier, async () => {
      offerRunnerBookmark("runner-1", known.later);
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual([known.later]);
  });

  it("keeps the device's bookmark when it is the newer one", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.later, async () => {
      offerRunnerBookmark("runner-1", known.earlier);
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual([known.later]);
  });

  it("moves an open session forward to a newer stored bookmark", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, async () => {
      await selectOne(spy.binding);
      offerRunnerBookmark("runner-1", known.later);
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual(["first-unconstrained", known.later]);
  });

  it("does not reopen for nothing new", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.later, async () => {
      await selectOne(spy.binding);
      offerRunnerBookmark("runner-1", undefined);
      offerRunnerBookmark("runner-1", "garbage!");
      offerRunnerBookmark("runner-1", known.earlier);
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual([known.later]);
  });

  it("never unpins a pinned session", async () => {
    const spy = spiedBinding();
    await runInD1Scope(undefined, async () => {
      pinPrimary("core");
      await selectOne(spy.binding);
      offerRunnerBookmark("runner-1", known.later);
      await selectOne(spy.binding);
    });
    expect(spy.opened).toEqual(["first-primary"]);
  });
});

describe("scopeOutcome", () => {
  it("returns the core session's bookmark and no writer for a read", async () => {
    const spy = spiedBinding();
    const outcome = await runInD1Scope(undefined, async () => {
      offerRunnerBookmark("runner-1", undefined);
      await selectOne(spy.binding);
      return scopeOutcome();
    });
    expect(parseBookmark(outcome.bookmark)).toBe(outcome.bookmark);
    expect(outcome.writerId).toBeUndefined();
  });

  it("names the runner when core was written", async () => {
    const spy = spiedBinding();
    const outcome = await runInD1Scope(undefined, async () => {
      offerRunnerBookmark("runner-1", undefined);
      await scopedDb(spy.binding, "core").run(
        sql`insert into d1_session_probe values (1)`,
      );
      return scopeOutcome();
    });
    expect(outcome.writerId).toBe("runner-1");
  });

  it("names no one for a write nobody signed in made", async () => {
    const spy = spiedBinding();
    const outcome = await runInD1Scope(undefined, async () => {
      await scopedDb(spy.binding, "core").run(
        sql`insert into d1_session_probe values (2)`,
      );
      return scopeOutcome();
    });
    expect(outcome.writerId).toBeUndefined();
  });

  it("ignores a weather write", async () => {
    const outcome = await runInD1Scope(undefined, async () => {
      offerRunnerBookmark("runner-1", undefined);
      await scopedDb(env.DIALED_WEATHER, "weather").run(
        sql`insert into d1_session_probe values (3)`,
      );
      return scopeOutcome();
    });
    expect(outcome.writerId).toBeUndefined();
  });

  it("falls back to the bookmark it was given when nothing was read", async () => {
    const outcome = await runInD1Scope(known.earlier, () =>
      Promise.resolve(scopeOutcome()),
    );
    expect(outcome).toEqual({
      bookmark: known.earlier,
      writerId: undefined,
      backwards: undefined,
    });
  });
});

function reporting(reached: string): D1Database {
  return spiedBinding(env.DIALED_CORE, reached).binding;
}

/**
 * A binding whose sessions hand out the statements they prepare, as
 * themselves, so a test can see whether the routed handle wrapped one.
 */
function recordingBinding() {
  const prepared: D1PreparedStatement[] = [];
  const real = env.DIALED_CORE;
  const binding = spiedBinding(real).binding;
  const withSession = binding.withSession.bind(binding);
  binding.withSession = (constraint) => {
    const session = withSession(constraint);
    return {
      prepare: (query) => {
        const statement = session.prepare(query);
        prepared.push(statement);
        return statement;
      },
      batch: (statements) => session.batch(statements),
      getBookmark: () => session.getBookmark(),
    };
  };
  return { binding, prepared };
}

describe("a tallied scope", () => {
  it("hands back the session's own statements when untallied", async () => {
    const { binding, prepared } = recordingBinding();
    const statement = await runInD1Scope(undefined, () =>
      Promise.resolve(coreDbOver(binding).$client.prepare("select 1")),
    );
    expect(prepared).toHaveLength(1);
    expect(statement).toBe(prepared[0]);
  });

  it("hands back a counting wrapper only when tallied", async () => {
    const { binding, prepared } = recordingBinding();
    const statement = await runInD1Scope(
      undefined,
      () => Promise.resolve(coreDbOver(binding).$client.prepare("select 1")),
      { tallyAs: "/closet/" },
    );
    expect(prepared).toHaveLength(1);
    expect(statement).not.toBe(prepared[0]);
  });

  it("counts nothing unless asked", async () => {
    const outcome = await runInD1Scope(undefined, async () => {
      await selectOne(env.DIALED_CORE);
      return scopeOutcome();
    });
    expect(outcome.queries).toBeUndefined();
  });

  it("starts at nothing, under the name it was given", async () => {
    const outcome = await runInD1Scope(
      undefined,
      () => Promise.resolve(scopeOutcome()),
      { tallyAs: "/closet/" },
    );
    expect(outcome.queries).toEqual({
      route: "/closet/",
      statements: 0,
      roundTrips: 0,
      rowsRead: 0,
    });
  });

  it("counts every slot's statements, a batch's one each, its trip once, and their rows", async () => {
    await env.DIALED_CORE.exec("delete from d1_session_probe");
    await env.DIALED_CORE.exec(
      "insert into d1_session_probe values (1), (2), (3)",
    );
    const outcome = await runInD1Scope(
      undefined,
      async () => {
        const core = scopedDb(env.DIALED_CORE, "core");
        await core.all(sql`select * from d1_session_probe`);
        await core.batch([
          core.run(sql`select * from d1_session_probe where x = 1`),
          core.run(sql`select 1`),
          core.run(sql`select 2`),
        ]);
        await primaryDb(env.DIALED_CORE).get(sql`select 1`);
        await scopedDb(env.DIALED_WEATHER, "weather").all(sql`select 1`);
        return scopeOutcome();
      },
      { tallyAs: "serverFn:abc" },
    );
    expect(outcome.queries).toEqual({
      route: "serverFn:abc",
      statements: 6,
      // The batch's three statements went on one trip.
      roundTrips: 4,
      // 3 for the table, 3 for the batch's first read of it, and none for
      // the selects that read no table.
      rowsRead: 6,
    });
  });

  it("writes once, and counts a write read through raw() as no rows", async () => {
    await env.DIALED_CORE.exec("delete from d1_session_probe");
    const outcome = await runInD1Scope(
      undefined,
      async () => {
        await env.DIALED_CORE.exec("insert into d1_session_probe values (9)");
        await scopedDb(env.DIALED_CORE, "core").values(
          sql`insert into d1_session_probe values (7) returning x`,
        );
        return scopeOutcome();
      },
      { tallyAs: "/runs/" },
    );
    const rows = await env.DIALED_CORE.prepare(
      "select count(*) as c from d1_session_probe",
    ).first<{ c: number }>();
    expect(rows?.c).toBe(2);
    expect(outcome.queries).toEqual({
      route: "/runs/",
      statements: 1,
      roundTrips: 1,
      rowsRead: 0,
    });
  });

  it("meters a select read through raw()", async () => {
    await env.DIALED_CORE.exec("delete from d1_session_probe");
    await env.DIALED_CORE.exec("insert into d1_session_probe values (1), (2)");
    const outcome = await runInD1Scope(
      undefined,
      async () => {
        await scopedDb(env.DIALED_CORE, "core").values(
          sql`select x from d1_session_probe`,
        );
        return scopeOutcome();
      },
      { tallyAs: "/feed/" },
    );
    expect(outcome.queries).toEqual({
      route: "/feed/",
      statements: 1,
      roundTrips: 1,
      rowsRead: 2,
    });
  });
});

describe("scopeOutcome's ordering alarm", () => {
  it("is quiet when the session moved forward", async () => {
    const outcome = await runInD1Scope(known.earlier, async () => {
      await selectOne(reporting(known.later));
      return scopeOutcome();
    });
    expect(outcome.backwards).toBeUndefined();
  });

  it("is quiet when the session stayed where it started", async () => {
    const outcome = await runInD1Scope(known.later, async () => {
      await selectOne(reporting(known.later));
      return scopeOutcome();
    });
    expect(outcome.backwards).toBeUndefined();
  });

  it("names both bookmarks when the session ended before it started", async () => {
    const outcome = await runInD1Scope(known.later, async () => {
      await selectOne(reporting(known.earlier));
      return scopeOutcome();
    });
    expect(outcome.backwards).toEqual({
      from: known.later,
      reached: known.earlier,
    });
  });

  it("checks against the bookmark a reopened session started from", async () => {
    const outcome = await runInD1Scope(undefined, async () => {
      await selectOne(reporting(known.earlier));
      offerRunnerBookmark("runner-1", known.later);
      return scopeOutcome();
    });
    expect(outcome.backwards).toEqual({
      from: known.later,
      reached: known.earlier,
    });
  });

  it("has nothing to check for a session opened from no bookmark", async () => {
    const outcome = await runInD1Scope(undefined, async () => {
      await selectOne(reporting(known.earlier));
      return scopeOutcome();
    });
    expect(outcome.backwards).toBeUndefined();
  });

  it("has nothing to check when the session reports no usable bookmark", async () => {
    const outcome = await runInD1Scope(known.later, async () => {
      await selectOne(reporting("not a bookmark"));
      return scopeOutcome();
    });
    expect(outcome.backwards).toBeUndefined();
  });

  it("has nothing to check for a session pinned to the primary", async () => {
    const outcome = await runInD1Scope(known.later, async () => {
      pinPrimary("core");
      await selectOne(reporting(known.earlier));
      return scopeOutcome();
    });
    expect(outcome.backwards).toBeUndefined();
  });
});

describe("primaryDb", () => {
  it("marks its handle as reading the primary, and no other handle is", () => {
    // The mark is what `PrimaryCoreDb` is (design 277 §1b): the lint rule
    // `dialed/batch-primary-reads` reads it from the handle's type.
    const spy = spiedBinding();
    expect(primaryDb(spy.binding).readsPrimary).toBe(true);
    expect(coreDbOver(spy.binding)).not.toHaveProperty("readsPrimary");
  });

  it("is the bare binding outside a request", async () => {
    const spy = spiedBinding();
    await primaryDb(spy.binding).all(sql`select 1`);
    expect(spy.bare).toEqual(["select 1"]);
  });

  it("is a first-primary session of its own in a request", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.later, async () => {
      await primaryDb(spy.binding).all(sql`select 1`);
      await primaryDb(spy.binding).all(sql`select 1`);
    });
    expect(spy.opened).toEqual(["first-primary"]);
  });

  it("starts the replica session from what the primary one reached", async () => {
    const spy = spiedBinding();
    const reached = await runInD1Scope(undefined, async () => {
      const primary = primaryDb(spy.binding);
      await primary.all(sql`select 1`);
      await selectOne(spy.binding);
      return scopeOutcome().bookmark;
    });
    expect(spy.opened).toHaveLength(2);
    expect(spy.opened[0]).toBe("first-primary");
    expect(parseBookmark(spy.opened[1])).toBe(spy.opened[1]);
    expect(newerBookmark(spy.opened[1], reached)).toBe(reached);
  });

  it("makes its writes the request's: a writer and the newest bookmark", async () => {
    const spy = spiedBinding();
    const outcome = await runInD1Scope(known.earlier, async () => {
      offerRunnerBookmark("runner-1", undefined);
      await primaryDb(spy.binding).run(
        sql`insert into d1_session_probe values (4)`,
      );
      return scopeOutcome();
    });
    expect(outcome.writerId).toBe("runner-1");
    expect(newerBookmark(known.later, outcome.bookmark)).toBe(outcome.bookmark);
    expect(outcome.bookmark).not.toBe(known.later);
  });
});

describe("the device bookmark cookie", () => {
  const value = "00000000-0000003d-00000000-" + "0".repeat(32);

  it("is called __Host-d1b, which only this host can set", () => {
    expect(DEVICE_BOOKMARK_COOKIE).toBe("__Host-d1b");
  });

  it("finds it among other cookies", () => {
    expect(deviceBookmarkFrom(`a=1; __Host-d1b=${value}; b=2`)).toBe(value);
    expect(deviceBookmarkFrom(`__Host-d1b=${value}`)).toBe(value);
  });

  it("is nothing when absent or malformed", () => {
    expect(deviceBookmarkFrom(new Headers().get("cookie"))).toBeUndefined();
    expect(deviceBookmarkFrom("")).toBeUndefined();
    expect(deviceBookmarkFrom("a=1")).toBeUndefined();
    expect(deviceBookmarkFrom("x__Host-d1b=00")).toBeUndefined();
    expect(deviceBookmarkFrom("__Host-d1b=not a bookmark")).toBeUndefined();
    expect(deviceBookmarkFrom("__Host-d1b")).toBeUndefined();
  });

  it("ignores the unprefixed name another host could set (SA-M35)", () => {
    expect(deviceBookmarkFrom(`d1b=${value}`)).toBeUndefined();
  });

  it("round-trips through the header it sets", () => {
    const header = deviceBookmarkCookie(value);
    expect(header).toBe(
      `__Host-d1b=${value}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax`,
    );
    expect(deviceBookmarkFrom(header.split(";", 1)[0] ?? "")).toBe(value);
  });
});

describe("the handles src/env hands out", () => {
  it("core carries the device's bookmark", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.earlier, () =>
      coreDbOver(spy.binding).all(sql`select 1`),
    );
    expect(spy.opened).toEqual([known.earlier]);
  });

  it("weather never does", async () => {
    const spy = spiedBinding();
    await runInD1Scope(known.earlier, () =>
      weatherDbOver(spy.binding).all(sql`select 1`),
    );
    expect(spy.opened).toEqual(["first-unconstrained"]);
  });
});

describe("weather and the primary session", () => {
  it("never starts from core's primary bookmark: another database", async () => {
    const core = spiedBinding();
    const weather = spiedBinding(env.DIALED_WEATHER);
    await runInD1Scope(undefined, async () => {
      await primaryDb(core.binding).all(sql`select 1`);
      await scopedDb(weather.binding, "weather").all(sql`select 1`);
    });
    expect(weather.opened).toEqual(["first-unconstrained"]);
  });
});
