/**
 * The door of `call/request`: the Call's request, read from the app's own
 * data (design 303). A route's loader builds the request here and
 * hands it to `call/scorer`.
 */
export { callRequestFrom, runnerHalfOf } from "./build";
export {
  conditionsAtHome,
  type ForecastFetch,
  NO_FORECAST,
} from "./conditions";
export { placeFrom } from "./runner";
export { hasAnyVerdict } from "./history";
