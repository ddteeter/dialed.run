/**
 * The door of `call/screen`: screen B2 as pure components over the Call's
 * view model, and the facts its boards need beside the view (design
 * 302). Nothing here reaches a server: a route may import it at
 * module scope.
 */
export { screenFacts } from "./facts";
export {
  callAskSchema,
  type CallTabAsk,
  type CallDay,
  type CallTime,
} from "./ask";
export type { CallTabView, CoverageRung, RunnersMatched } from "./view";
