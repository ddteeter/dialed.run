/**
 * The acceptance DSL (#1039): what specs and drivers share. It imports
 * nothing from `src/`, a driver or a test runner but vitest's types, so a
 * spec over it runs unchanged on every surface.
 */
export type {
  CallPort,
  ClosetPort,
  Driver,
  FeedCard,
  FeedPort,
  KitView,
  LaunchPort,
  LinkRead,
  PieceView,
  RecordPort,
  Runner,
  RunsPort,
  RunView,
  SessionPort,
  WorldPort,
} from "./ports";
export {
  accepted,
  attempt,
  type Classify,
  fieldOf,
  ok,
  refused,
  RefusedError,
  type Refusal,
  type Result,
} from "./result";
export { registryOf, runSpec, spec, Spec, specsFor } from "./spec";
export {
  judgedAt,
  judgedRuns,
  pieceIn,
  ranIn,
  runnersWhoJudged,
  topsJudged,
  trainersWornOnce,
} from "./steps";
export {
  type Audience,
  CALL_THRESHOLD,
  type Confidence,
  type ItemFlag,
  type PieceCategory,
  type Precip,
  type Verdict,
} from "./vocabulary";
