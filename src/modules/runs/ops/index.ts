/**
 * Runs' operation surface (design 379, as `closet/ops`): what the web's
 * server functions and the app's `/v1` rows both call, and the Health
 * intake, which only the app has.
 */
export { saveHealthRun } from "../health-run";
export { getRunSummary, type RunSummary } from "../service";
