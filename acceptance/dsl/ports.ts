import type { Result } from "./result";
import type { Audience, PieceCategory, Verdict } from "./vocabulary";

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
  retirePiece(pieceId: string): Promise<Result<undefined>>;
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
  The verdict on the run a kit was worn on (A3), and who sees it.
  */
  giveVerdict(
    kitId: string,
    verdict: Verdict,
    audience: Audience,
  ): Promise<Result<undefined>>;
  /**
  The runner's own runs.
  */
  history(): Promise<readonly RunView[]>;
}

export interface FeedCard {
  readonly handle: string;
  readonly kitId: string;
  readonly verdict: Verdict | undefined;
}

export interface FeedPort {
  follow(handle: string): Promise<Result<undefined>>;
  /**
  The following feed (E1), newest first.
  */
  following(): Promise<readonly FeedCard[]>;
}

export interface Runner {
  /**
  How other runners find this one.
  */
  readonly handle: string;
  readonly closet: ClosetPort;
  readonly runs: RunsPort;
  readonly feed: FeedPort;
}

export interface Driver {
  readonly surface: "api" | "web" | "ios";
  /**
  A fresh account, made through the surface's real sign-up.
  */
  newRunner(spec: string): Promise<Runner>;
}
