/**
 * The static-mutant budget's pins (#1341, design 363), and its RuntimeError
 * pins (#1850), name what is there.
 *
 * A pin is a file or a shard that held more static mutants than the
 * default when the budget was set, and it may only fall. One that names
 * a file no shard mutates, or a shard `stryker.conf.json` no longer has,
 * holds nothing, and a budget nobody reads stops being one. One at or
 * under the default says nothing the default does not, so it goes.
 */
import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { budgetSchema } from "../../scripts/mutation-shards/budget";
import staticBudget from "../../scripts/mutation-shards/static-budget.json";
import { isInScope, shardsOf } from "../../scripts/mutation-shards/select";
import strykerConfig from "../../stryker.conf.json";

const budget = budgetSchema.parse(staticBudget);
const shards = shardsOf(strykerConfig.mutate);

describe("the static-mutant budget's pins", () => {
  it("name a shard stryker.conf.json runs", () => {
    const names = new Set(shards.map((shard) => shard.name));
    expect(
      Object.keys(budget.shards).filter((name) => !names.has(name)),
    ).toStrictEqual([]);
  });

  it("name a file on disk that a shard mutates", () => {
    expect(
      [
        ...Object.keys(budget.files),
        ...Object.keys(budget.runtimeErrors),
      ].filter(
        (file) =>
          !existsSync(file) || shards.every((shard) => !isInScope(shard, file)),
      ),
    ).toStrictEqual([]);
  });

  it("sit above the default, which already holds the rest", () => {
    expect(
      Object.entries(budget.files).filter(
        ([, pin]) => pin <= budget.defaults.file,
      ),
    ).toStrictEqual([]);
    expect(
      Object.entries(budget.shards).filter(
        ([, pin]) => pin <= budget.defaults.shard,
      ),
    ).toStrictEqual([]);
    // A RuntimeError pin's default is 0 (#1850).
    expect(
      Object.entries(budget.runtimeErrors).filter(([, pin]) => pin <= 0),
    ).toStrictEqual([]);
  });

  it("are pinned at all: the budget is read, not empty", () => {
    expect(Object.keys(budget.files).length).toBeGreaterThan(0);
    expect(Object.keys(budget.shards).length).toBeGreaterThan(0);
  });
});
