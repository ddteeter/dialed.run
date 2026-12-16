/**
 * What filing a removal request decided about its subject (design 137),
 * as `takedown_requests.hold_state` stores them: hid it (`held`), waits
 * for the requester's confirm (`confirm`), the site-wide valve was shut
 * (`valve`), or the requester is blocked (`blocked`). Here rather than
 * beside the table, because Review's decision sends back the one it
 * showed, and its input is parsed where a component may import it.
 */
export const HOLD_STATES = ["held", "confirm", "valve", "blocked"] as const;

export type HoldState = (typeof HOLD_STATES)[number];
