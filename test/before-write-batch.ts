import { vi } from "vitest";

import { env } from "../src/env";
import { isWriteStatement } from "../src/lib/sql/d1-session";

/**
 * Runs `act` just before the next batch that writes reaches D1, then lets
 * that batch run (design 278): the gap between a read that decides a batch
 * and the batch itself, which is where a guard read before the batch goes
 * stale. A batch of reads alone passes untouched, so the code under test
 * can read what it likes first. `act`'s own writes are single statements,
 * never a batch, and so never trigger it. Fires once; the spies stay
 * until the test's `vi.restoreAllMocks()`.
 */
export function beforeNextWriteBatch(
  act: () => Promise<unknown>,
  binding: D1Database = env.DIALED_CORE,
): { fired: () => boolean } {
  let isFired = false;
  beforeEachWriteBatch(async () => {
    if (isFired) return;
    isFired = true;
    await act();
  }, binding);
  return { fired: () => isFired };
}

/**
 * Runs `act` just before every batch that writes reaches D1, as
 * `beforeNextWriteBatch` does once: for a race that a job meets again on
 * each try (#1408).
 *
 * D1 hands back a new statement from `bind`, so the query text is
 * recorded on both the prepared statement and every one bound from it:
 * the batch only ever sees bound ones.
 */
export function beforeEachWriteBatch(
  act: () => Promise<unknown>,
  binding: D1Database = env.DIALED_CORE,
): void {
  const queryOf = new WeakMap<D1PreparedStatement, string>();
  const prepare = binding.prepare.bind(binding);
  const batch = binding.batch.bind(binding);
  vi.spyOn(binding, "prepare").mockImplementation((query) => {
    const statement = prepare(query);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values) => {
      const bound = bind(...values);
      queryOf.set(bound, query);
      return bound;
    };
    queryOf.set(statement, query);
    return statement;
  });
  vi.spyOn(binding, "batch").mockImplementation(async (statements) => {
    const isWrites = statements.some((statement) =>
      isWriteStatement(queryOf.get(statement) ?? ""),
    );
    if (isWrites) await act();
    return batch(statements);
  });
}

/**
What runs a prepared statement: D1's four ways to send one.
*/
const SENDS = new Set<string | symbol>(["all", "raw", "run", "first"]);

/**
 * `statement`, and every one bound from it, sending only after `gate`.
 * A proxy, since D1's statements are the runtime's own objects: each
 * method runs on the real statement.
 */
function sentAfter(
  statement: D1PreparedStatement,
  gate: () => Promise<unknown>,
): D1PreparedStatement {
  return new Proxy(statement, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      if (key === "bind") {
        return (...values: unknown[]) =>
          sentAfter(target.bind(...values), gate);
      }
      if (SENDS.has(key)) {
        return async (...args: unknown[]) => {
          await gate();
          const sent: unknown = await Reflect.apply(value, target, args);
          return sent;
        };
      }
      return (...args: unknown[]): unknown => {
        const answer: unknown = Reflect.apply(value, target, args);
        return answer;
      };
    },
  });
}

/**
 * Runs `act` just before the next single statement that writes reaches
 * D1, then lets it run: `beforeNextWriteBatch` for a write that is not
 * batched, such as a claim (#1379). `act`'s own writes are prepared
 * before it is spied on again, so they never trigger it. Fires once.
 */
export function beforeNextWrite(
  act: () => Promise<unknown>,
  binding: D1Database = env.DIALED_CORE,
): { fired: () => boolean } {
  const prepare = binding.prepare.bind(binding);
  let isFired = false;
  vi.spyOn(binding, "prepare").mockImplementation((query) => {
    const statement = prepare(query);
    if (isFired || !isWriteStatement(query)) return statement;
    isFired = true;
    return sentAfter(statement, act);
  });
  return { fired: () => isFired };
}
