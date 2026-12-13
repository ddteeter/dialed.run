/**
 * A brand no other test shares: "Brand" and a run of digits (#1875).
 *
 * A ULID's letters, read between its digits, could be a listed word, and a
 * listed name makes no shared product and takes no page's name (design
 * 232), so about one run in 500 of a test that saved or renamed under a
 * "Brand <ULID>" went the listed way. A run of digits is read back whole,
 * and no listed word is 39 letters long.
 */
export function uniqueBrandName(): string {
  const digits = BigInt(`0x${crypto.randomUUID().replaceAll("-", "")}`);
  return `Brand ${digits.toString().padStart(39, "0")}`;
}
