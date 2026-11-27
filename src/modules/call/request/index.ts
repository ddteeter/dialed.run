/**
 * The door of `call/request`: the Call's request, read from the app's own
 * data (design sprint-a7). A route's loader builds the request here and
 * hands it to `call/scorer`.
 */
export { callRequestFor, type CallAsk } from "./build";
export {
  homeConditions,
  type ForecastDeps,
  type ForecastFetch,
} from "./conditions";
