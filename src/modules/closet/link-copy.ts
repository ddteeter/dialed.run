/**
 * The words a refused product link is told in (round 43 #93), shared by
 * the save that refuses it and Edit, which shows it again on open when the
 * stored link was denied since it was saved. Isomorphic: the form is in
 * the client bundle and the refusal is on the server.
 *
 * The runner's words, not the operator's. It says the link was not
 * accepted and stops there — naming why, or which list, would turn a
 * moderation tool into a probe anyone can query. It says what to do
 * instead (round 71 #415): remove the link to save the rest.
 */
export const DENIED_LINK =
  "That link isn't allowed here. Remove it to save the rest.";

/**
 * The same refusal on the add's first step (Design 390.1), where the link
 * is all there is so far: nothing else to save, so it says what to do
 * instead, another link or the piece by hand (the owner's wording,
 * 2026-12-24).
 */
export const DENIED_FIRST_LINK =
  "That link isn't allowed here. Try a different one, or add the piece by hand.";
