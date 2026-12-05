import { decodeTime, ulid } from "ulidx";
import { z } from "zod";

export const ulidSchema = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "not a ULID")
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
 * An id this app did not mint, so not a ULID: Better Auth's user ids, and
 * rows named by one — a report's subject, a Desk row. Bounded instead,
 * since all downstream does with it is match a row.
 */
export const rowIdSchema = z.string().min(1).max(64);
