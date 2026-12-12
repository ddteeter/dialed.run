/**
 * The list `dialed/batch-primary-reads` holds writes to
 * (`eslint/decision-predicates.ts`), pinned against the files it names.
 * The rule matches a predicate by its name and its file, so a rename or a
 * move would leave a row that matches nothing and a rule that holds
 * nothing, without a word. And a predicate added to the two rule files
 * joins the list, or the short list of what is not one, before it merges.
 *
 * In the `node` project because it reads source from disk.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DECISION_PREDICATES,
  NOT_DECISIONS,
  RULE_FILES,
} from "../../eslint/decision-predicates.ts";

function functionsIn(file: string, declared: RegExp): string[] {
  const text = readFileSync(file, "utf8");
  return Array.from(text.matchAll(declared), (match) => match[1] ?? "");
}

const EXPORTED = /^export (?:async )?function (\w+)/gmu;
const DECLARED = /^(?:export )?(?:async )?function (\w+)/gmu;

const listed = DECISION_PREDICATES.filter(
  (predicate) => predicate.standsFor === undefined,
);
const standIns = DECISION_PREDICATES.filter(
  (predicate) => predicate.standsFor !== undefined,
);

describe("the decision predicates", () => {
  it("are each exported by the file the list names", () => {
    expect(
      listed.filter(
        ({ name, file }) => !functionsIn(file, EXPORTED).includes(name),
      ),
    ).toStrictEqual([]);
    expect(listed.length).toBeGreaterThan(0);
  });

  it("have stand-ins declared where the list says, each for a listed predicate", () => {
    const names = new Set(listed.map(({ name }) => name));
    expect(
      standIns.filter(
        ({ name, file, standsFor = "" }) =>
          !functionsIn(file, DECLARED).includes(name) || !names.has(standsFor),
      ),
    ).toStrictEqual([]);
    expect(standIns.length).toBeGreaterThan(0);
  });

  it("account for every function the two rule files export", () => {
    const known = new Set([
      ...listed.map(({ name }) => name),
      ...Object.keys(NOT_DECISIONS),
    ]);
    const exported = RULE_FILES.flatMap((file) => functionsIn(file, EXPORTED));
    expect(exported.filter((name) => !known.has(name))).toStrictEqual([]);
    // A row for an export that is gone, or one that is also listed, is stale.
    const listedNames = new Set(listed.map(({ name }) => name));
    expect(
      Object.keys(NOT_DECISIONS).filter(
        (name) => !exported.includes(name) || listedNames.has(name),
      ),
    ).toStrictEqual([]);
  });

  it("are listed once each", () => {
    const keys = DECISION_PREDICATES.map(({ name, file }) => `${file} ${name}`);
    expect(keys).toStrictEqual([...new Set(keys)]);
  });
});
