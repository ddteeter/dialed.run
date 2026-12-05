import type { Conditions } from "./conditions";

/**
 * DS2's verdict backlog, as the table reads it (design 276). The reads
 * that assemble it are `modules/feed/attach/backlog.ts`; the table that
 * renders it is `modules/runs/components/VerdictBacklog`. The shapes live
 * here so the table imports no module to name them.
 */

/**
 * What the outfit cell offers: *"Same as Monday? Use · Pick"*.
 *
 * The names travel with the ids because the cell draws the kit as chips.
 * Reading them in the component would mean a component making a server
 * call, which it may not.
 */
export interface BacklogKit {
  entryId: string;
  itemIds: readonly string[];
  itemNames: readonly string[];
}

/**
 * The kit a row's run already has, with the entry's revision as the table
 * loaded it, which the row's save sends back (design 321, #1404).
 */
export interface BacklogOwnKit extends BacklogKit {
  revision: number;
}

export interface BacklogSuggestion extends BacklogKit {
  /**
  When the run that kit was worn on started, so the cell can say which day
  it is offering rather than "a previous run".
  */
  wornAt: number;
}

export interface BacklogRow {
  runId: string;
  startedAt: number;
  durationS: number;
  distanceM: number;
  /**
  Absent when no observation resolved — an indoor run, or one the hourly
  cron has not caught up with. The row is still judgeable; it just has
  nothing to be near, so it gets no suggestion either.
  */
  conditions: Conditions | undefined;
  /**
   * The kit this run already has, when the runner attached one and never
   * gave a verdict — the owner's ruling puts that run in the backlog too.
   * The row shows it and saves only the verdict: `attachKit` never
   * replaces a kit, so offering another here would save a verdict against
   * a kit the runner never saw.
   */
  kit: BacklogOwnKit | undefined;
  /**
  What the outfit cell offers a run with no kit yet; none for one that has.
  */
  suggestion: BacklogSuggestion | undefined;
}

export interface Backlog {
  rows: readonly BacklogRow[];
  /**
   * The runner's saved zone (`user_profiles.time_zone`), which a row whose
   * run has no observed zone is dated in (`runDayOf`; #925, #1578). One for
   * the table: every row is the same runner's run.
   */
  runnerZone: string | undefined;
}
