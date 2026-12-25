/**
 * Notifications — the module's public API.
 *
 * Lived inside modules/runs until the PR #4 review, because a run import
 * was the first thing that needed to tell a user something. That made the
 * `kind` union a runs concept by accident: it is already a general
 * notification system, and lane 104's follows and "someone found your kit
 * useful" are not runs. Left where it was, the next lane either imports
 * across into modules/runs or writes a second implementation.
 *
 * Moved before those kinds exist, which is the cheap moment to do it.
 */
export {
  bellState,
  notificationInsert,
  notificationInsertWhere,
  notificationRaise,
  notificationRaiseWhere,
} from "./service";
export type { BellState } from "./bell-state";
// The follow rows naming a runner, for the writes that take a handle away.
export { followRowsNaming, followRowsOpeningWith } from "./follow-rows";
// The viewer's own clock, for account and this module (design 173), and
// the place's alone, for a time the Desk writes about a runner (#1110).
export { homeZoneOnly, viewerZone } from "./viewer-zone";
// The request's device zone, which the Worker entry scopes (#1110).
export { inDeviceZone, requestDeviceZone } from "./device-zone";
