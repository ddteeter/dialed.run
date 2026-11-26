/**
 * The acceptance DSL (#1039): what specs and drivers share. It imports
 * nothing from `src/`, a driver or a test runner but vitest's types, so a
 * spec over it runs unchanged on every surface.
 */
export type {
  ClosetPort,
  Driver,
  FeedCard,
  FeedPort,
  PieceView,
  Runner,
  RunsPort,
  RunView,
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
  type RefusalReason,
  type Result,
} from "./result";
export {
  registryOf,
  runSpec,
  spec,
  Spec,
  type SpecContext,
  specsFor,
  type Surface,
} from "./spec";
export { pieceIn, ranIn } from "./steps";
export type { Audience, PieceCategory, Verdict } from "./vocabulary";
