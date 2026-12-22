/**
How many digits a made-up handle ends in: what `spec_` leaves of the 20
characters a handle may have.
*/
export const HANDLE_DIGITS = 15;

/**
 * A handle for one spec's runner, `spec_` and random digits.
 *
 * Digits alone, because the claim reads them back as letters and refuses a
 * handle that holds a listed word (`lib/contracts/profanity.ts`). Random
 * letters and digits spell one about once in 1,100 handles, and the claim
 * then answers `taken` (#1887). No listed word can be read from these.
 *
 * Not `runner_`, which with digits is a moderator's placeholder and is
 * refused as well (`isPlaceholderHandle`).
 */
export function madeUpHandle(): string {
  const digits = Array.from(
    crypto.getRandomValues(new Uint8Array(HANDLE_DIGITS)),
    (byte) => String(byte % 10),
  );
  return `spec_${digits.join("")}`;
}
