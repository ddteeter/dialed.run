/**
 * Enrichment's operation surface (design 378, as `closet/ops`): what the
 * web's server functions and the app's `/v1` rows both call. Each hands in
 * safety's denylist, which this module may not import (`ReadLinkDeps`).
 */
export { readProductLink, startingValuesFor } from "../link-reads";
export type { LinkRead } from "../link-reads";
