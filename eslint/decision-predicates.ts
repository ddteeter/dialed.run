/**
 * The predicates that decide who may see whom and what: the clauses a
 * read asks before a write, which the write then has to ask itself
 * (`dialed/batch-primary-reads`, `unheld`).
 *
 * A fixed list, by name and declaring file, because "any helper that
 * decides" is not something syntax can tell. A predicate joins it when it
 * is written; `test/eslint/decision-predicates.node.test.ts` holds every
 * export of the two rule files to being here or in `NOT_DECISIONS`.
 */

export interface DecisionPredicate {
  readonly name: string;
  /**
  The file that declares it, from the repo's root.
  */
  readonly file: string;
  /**
   * For SQL written out by hand that asks what a listed predicate asks:
   * that predicate's name, so a read through one and a write through the
   * other agree.
   */
  readonly standsFor?: string;
}

const VISIBILITY = "src/modules/safety/rules/visibility.ts";
const STANDING = "src/modules/safety/rules/runner-standing.ts";

export const DECISION_PREDICATES: readonly DecisionPredicate[] = [
  { name: "entryVisibleTo", file: VISIBILITY },
  { name: "publiclyVisibleEntry", file: VISIBILITY },
  { name: "worldVisibleEntry", file: VISIBILITY },
  { name: "notBlockedEitherWay", file: VISIBILITY },
  { name: "runnerVisibleToViewer", file: VISIBILITY },
  { name: "runnerInStanding", file: STANDING },
  { name: "runnerNotLeaving", file: STANDING },
  {
    name: "eitherBlocked",
    file: "src/modules/feed/following/follow-notices.ts",
    standsFor: "notBlockedEitherWay",
  },
];

/**
 * The exports of the two rule files that are not on the list, and why:
 * each is here so the pin can tell a predicate nobody listed from one
 * that was looked at.
 */
export const NOT_DECISIONS: Readonly<Record<string, string>> = {
  isUnderReviewForAuthor:
    "answers about a row already read, for its own author; it is no clause of a WHERE",
};

/**
The two files whose every exported function the pin accounts for.
*/
export const RULE_FILES: readonly string[] = [VISIBILITY, STANDING];
