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

export interface LinkRead {
  readonly readId: string;
  readonly state: "pending" | "filled" | "missed";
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
  /**
  One piece, opened by its id: none for an id that is not the runner's.
  */
  openPiece(pieceId: string): Promise<PieceView | undefined>;
  /**
  A shop's link pasted to add a piece by: its read, found or started.
  */
  pasteLink(url: string): Promise<Result<LinkRead>>;
  /**
  How a pasted link's read stands now.
  */
  linkRead(readId: string): Promise<LinkRead>;
  /**
  How many bands the piece has a record in: none for a piece never judged.
  */
  bandsWorn(pieceId: string): Promise<number | undefined>;
}

/**
What the app needs to know as it opens.
*/
interface LaunchView {
  readonly isConfirmed: boolean;
  /**
  What stands between the runner and the app: `has-handle` is nothing.
  */
  readonly gate:
    "leaving" | "needs-terms" | "renamed" | "needs-handle" | "has-handle";
  readonly temperature: "f" | "c";
  readonly distance: "mi" | "km";
  readonly isOnboarding: boolean;
}

export interface LaunchPort {
  open(): Promise<LaunchView>;
}

/**
 * A session the runner makes for themself. The other ports act as the
 * runner whether or not they are signed in here.
 */
export interface SessionPort {
  signIn(password: "own" | "wrong"): Promise<Result<void>>;
  /**
  Ends the session sign-in made, and keeps what it held: `signedInAs` then asks with a session that is over.
  */
  signOut(): Promise<Result<void>>;
  /**
  Whose session it is, by handle: none when signed out.
  */
  signedInAs(): Promise<string | undefined>;
}

export interface RunView {
  readonly runId: string;
  readonly distanceKm: number;
  readonly minutes: number;
  readonly verdict: Verdict | undefined;
}

/**
A run, opened by its runner.
*/
interface OpenedRun extends RunView {
  readonly indoor: boolean;
  /**
  Whether it came from Apple Health.
  */
  readonly fromHealth: boolean;
}

/**
A workout as the runner's phone has it. `workoutId` is Health's own, a UUID.
*/
interface Workout {
  readonly workoutId: string;
  readonly distanceKm: number;
  readonly minutes: number;
  readonly startedAt: string;
  readonly indoor: boolean;
}

export interface PieceFlag {
  readonly pieceId: string;
  readonly flag: ItemFlag;
}

/**
What the picker shows for a run (A2).
*/
interface PickerView {
  readonly pieceIds: readonly string[];
  /**
  The kit the run already has: none until one is attached.
  */
  readonly kitId: string | undefined;
}

/**
A kit, opened by someone who may see it (D).
*/
export interface KitView {
  readonly kitId: string;
  readonly runId: string;
  readonly handle: string | undefined;
  readonly audience: Audience;
  readonly verdict: Verdict | undefined;
  readonly pieceIds: readonly string[];
}

export interface RunsPort {
  /**
  A run entered by hand. `startedAt` is an ISO instant.
  */
  logRun(
    input: Readonly<{ distanceKm: number; minutes: number; startedAt: string }>,
  ): Promise<Result<{ readonly runId: string }>>;
  /**
  A workout sent from Apple Health: the run it made, or the run it already is.
  */
  sendWorkout(
    workout: Workout,
  ): Promise<Result<{ readonly runId: string; readonly wasThere: boolean }>>;
  /**
  One run, opened by its id: none for a run that is not the runner's.
  */
  openRun(runId: string): Promise<OpenedRun | undefined>;
  /**
  What can be worn on a run: none for a run that is not the runner's.
  */
  picker(runId: string): Promise<PickerView | undefined>;
  /**
  The pieces of the runner's own kit worn nearest the run's weather: none with nothing near.
  */
  suggested(runId: string): Promise<readonly string[] | undefined>;
  /**
  One kit, opened by its id: none for a kit that is not this runner's to see.
  */
  openKit(kitId: string): Promise<KitView | undefined>;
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

/**
The runner's judged kits in one band.
*/
interface BandView {
  /**
  Each verdict given there with how often, coldest first.
  */
  readonly verdicts: readonly {
    readonly verdict: Verdict;
    readonly count: number;
  }[];
  /**
  The latest kits judged there, newest first.
  */
  readonly kitIds: readonly string[];
}

/**
How one piece of a kit did in a band, on the runner's other kits there.
*/
interface PieceRecord {
  readonly pieceId: string;
  readonly total: number;
  readonly dialed: number;
  readonly colder: number;
  readonly warmer: number;
}

/**
The runner's own record in the band a feel is in.
*/
export interface RecordPort {
  inBand(feelsLikeC: number): Promise<BandView>;
  /**
  Each piece of a kit, by its other kits in the band: what A3 asks about.
  */
  ofKit(kitId: string, feelsLikeC: number): Promise<readonly PieceRecord[]>;
  /**
  The runner's kits in the band, and how many wore the piece.
  */
  wearOf(
    pieceId: string,
    feelsLikeC: number,
  ): Promise<{ readonly worn: number; readonly total: number }>;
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
  /**
  The verdicts still to give before the first Call: none once there is one.
  */
  verdictsToGo(): Promise<number | undefined>;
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
  readonly session: SessionPort;
  readonly launch: LaunchPort;
  readonly closet: ClosetPort;
  readonly runs: RunsPort;
  readonly record: RecordPort;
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
