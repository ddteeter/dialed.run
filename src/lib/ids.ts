import { decodeTime, encodeTime, ulid } from "ulidx";
import { z } from "zod";

import { textUpTo } from "./sized";

const NOT_A_ULID = "not a ULID";

// No anchors: the text is at most 26 characters, so 26 of them is all of
// it, and an anchor would change nothing.
export const ulidSchema = textUpTo(26, NOT_A_ULID)
  .regex(/[0-9A-HJKMNP-TV-Z]{26}/, NOT_A_ULID)
  .brand<"Ulid">();

/**
 * ULID string (sortable). All entity ids are Ulids (docs/contracts.md).
 * Branded by `ulidSchema`, so the only way to one is a parse.
 */
export type Ulid = z.infer<typeof ulidSchema>;

export function newUlid(): Ulid {
  return ulidSchema.parse(ulid());
}

/**
 * When a ULID was minted, in unix seconds (the unit every timestamp column
 * stores), or nothing for a string that is not one. A ULID's first ten
 * characters are its time, so a row named by one already says when it was
 * made — an entry photo's id, a garment photo's version (D-157).
 */
export function ulidSeconds(id: string): number | undefined {
  return ulidSchema.safeParse(id).success
    ? Math.floor(decodeTime(id) / 1000)
    : undefined;
}

/**
 * Whether a ULID says it was minted after `seconds`. A ULID's first ten
 * characters are its time and sort as it does, so they are compared as
 * text: an id sent to us can hold a time past any `decodeTime` reads.
 */
export function isMintedAfter(id: string, seconds: number): boolean {
  return id.slice(0, 10) > encodeTime(seconds * 1000, 10);
}

/**
 * An id this app did not mint, so not a ULID: Better Auth's user ids, and
 * rows named by one — a report's subject, a Desk row. Bounded instead,
 * since all downstream does with it is match a row.
 */
export const ROW_ID_MAX = 64;
export const rowIdSchema = z.string().min(1).max(ROW_ID_MAX);
