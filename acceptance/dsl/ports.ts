import type { Result } from "./result";
import type {
  Audience,
  Confidence,
  ItemFlag,
  PieceCategory,
  Precip,
  Verdict,
} from "./vocabulary";

/**
 * What a runner can do and see, in the product's nouns (#1039 §The DSL).
 * A port grows only with the spec that needs it (#1039 §Risks).
 */

export interface PieceView {
  readonly pieceId: string;
  readonly name: string;
  readonly category: PieceCategory;
  readonly retired: boolean;
  /**
  Runs the piece was worn on, verdict or not.
  */
  readonly runCount: number;
  readonly distanceKm: number;
}

export interface ClosetPort {
  addPiece(
    input: Readonly<{ name: string; category: PieceCategory }>,
  ): Promise<Result<{ readonly pieceId: string }>>;
  retirePiece(pieceId: string): Promise<Result<void>>;
  /**
  Every piece, retired ones too, each saying whether it is.
  */
  pieces(): Promise<readonly PieceView[]>;
}

export interface RunView {
  readonly runId: string;
  readonly distanceKm: number;
  readonly minutes: number;
  readonly verdict: Verdict | undefined;
}

export interface PieceFlag {
  readonly pieceId: string;
  readonly flag: ItemFlag;
}

export interface RunsPort {
  /**
  A run entered by hand. `startedAt` is an ISO instant.
  */
  logRun(
    input: Readonly<{ distanceKm: number; minutes: number; startedAt: string }>,
  ): Promise<Result<{ readonly runId: string }>>;
  /**
  Attach a kit to a run (A2).
  */
  wear(
    runId: string,
    pieceIds: readonly string[],
  ): Promise<Result<{ readonly kitId: string }>>;
  /**
  The verdict on the run a kit was worn on (A3), who sees it, and any piece flagged (A3b).
  */
  giveVerdict(
    kitId: string,
    verdict: Verdict,
    audience: Audience,
    flags?: readonly PieceFlag[],
  ): Promise<Result<void>>;
  /**
  The runner's own runs.
  */
  history(): Promise<readonly RunView[]>;
}

export interface FeedCard {
  readonly handle: string | undefined;
  readonly kitId: string;
  readonly verdict: Verdict | undefined;
}

export interface FeedPort {
  follow(handle: string): Promise<Result<void>>;
  /**
  The following feed (E1), newest first.
  */
  following(): Promise<readonly FeedCard[]>;
}

interface CallView {
  readonly confidence: Confidence;
  /**
  Every verdict the runner has given, the count the threshold is held against.
  */
  readonly verdictsSoFar: number;
  /**
  The pieces the Call picks, at most one a group. None below the threshold.
  */
  readonly kit: readonly string[];
  /**
  How many runners each cohort line it shows counts.
  */
  readonly cohortRunners: readonly number[];
}

export interface CallPort {
  /**
  The Call for the hour starting at `startsAt`, an ISO instant.
  */
  forHour(startsAt: string): Promise<CallView>;
}

/**
 * What no runner types (CLAUDE.md: weather is never typed by a human):
 * the weather, and the night's work. A driver arranges both.
 */
export interface WorldPort {
  /**
  The weather where the runners are, observed and forecast, every hour until it changes.
  */
  weatherHolds(
    conditions: Readonly<{ feelsLikeC: number; precip: Precip }>,
  ): Promise<void>;
  /**
  The night's work runs, so the cohort's cells count the day (design 194: the cohort may lag a day).
  */
  nightPasses(): Promise<void>;
}

export interface Runner {
  /**
  How other runners find this one.
  */
  readonly handle: string;
  readonly closet: ClosetPort;
  readonly runs: RunsPort;
  readonly feed: FeedPort;
  readonly call: CallPort;
}

export interface Driver {
  readonly surface: "api" | "web" | "ios";
  /**
  A fresh account, made through the surface's real sign-up.
  */
  newRunner(spec: string): Promise<Runner>;
  readonly world: WorldPort;
}
