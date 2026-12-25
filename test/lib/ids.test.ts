import { ulid } from "ulidx";
import { describe, expect, it } from "vitest";

import {
  isMintedAfter,
  newUlid,
  ROW_ID_MAX,
  rowIdSchema,
  ulidSchema,
} from "../../src/lib/ids";

/**
 * `ulidSchema` is the gate every entity id crosses — every server function
 * validates one, and a client-generated idempotency key is checked against
 * it before it is trusted as a UNIQUE key.
 *
 * Junk on either end of an id is refused: the text is held to 26
 * characters, and all 26 must be ULID characters.
 */

describe("ulidSchema", () => {
  it("accepts a real ULID", () => {
    const id = newUlid();
    expect(ulidSchema.parse(id)).toBe(id);
    expect(id).toHaveLength(26);
  });

  it("refuses junk at either end", () => {
    // The schema guards ids that are interpolated into R2 keys and compared
    // against UNIQUE columns.
    const id = newUlid();
    expect(ulidSchema.safeParse(`x${id}`).success).toBe(false);
    expect(ulidSchema.safeParse(`${id}x`).success).toBe(false);
    expect(ulidSchema.safeParse(` ${id} `).success).toBe(false);
  });

  it("rejects the letters Crockford base32 leaves out", () => {
    // I, L, O and U are excluded on purpose — they are the characters
    // people misread as 1, 1, 0 and V.
    const body = "0123456789ABCDEFGHJKMNPQRS";
    expect(ulidSchema.safeParse(body).success).toBe(true);
    for (const bad of ["I", "L", "O", "U"]) {
      expect(
        ulidSchema.safeParse(bad + body.slice(1)).success,
        `${bad} should not be a ULID character`,
      ).toBe(false);
      expect(
        ulidSchema.safeParse(body.slice(0, -1) + bad).success,
        `${bad} should not end a ULID`,
      ).toBe(false);
    }
  });

  it("rejects the wrong length, either way", () => {
    const id = newUlid();
    expect(ulidSchema.safeParse(id.slice(0, 25)).success).toBe(false);
    expect(ulidSchema.safeParse(`${id}Z`).success).toBe(false);
    expect(ulidSchema.safeParse("").success).toBe(false);
  });

  it("says what was wrong", () => {
    // The message is the one a form shows: copy rules mean it has to be
    // the schema's, not a component's.
    const result = ulidSchema.safeParse("nope");
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("not a ULID");
  });

  it("mints ids whose timestamp prefix advances with time", async () => {
    // The reason for ULIDs over UUIDs: the first 10 characters are a
    // millisecond timestamp, so ids sort roughly by creation.
    //
    // "Roughly" is exact: `ulid()` is not monotonic *within* a
    // millisecond — the remaining 16 characters are random, so two ids
    // minted in the same tick sort arbitrarily. Nothing here depends on
    // that (feeds order by `created_at`), but it is worth knowing before
    // someone reaches for id order as a tiebreak. `monotonicFactory` is
    // what to use if that day comes.
    const first = newUlid();
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = newUlid();
    expect(first.slice(0, 10) < second.slice(0, 10)).toBe(true);
  });
});

describe("rowIdSchema", () => {
  it("takes an id of one character up to ROW_ID_MAX", () => {
    expect(rowIdSchema.parse("a")).toBe("a");
    const longest = "a".repeat(ROW_ID_MAX);
    expect(rowIdSchema.parse(longest)).toBe(longest);
  });

  it("refuses an empty id and one longer than ROW_ID_MAX", () => {
    expect(rowIdSchema.safeParse("").success).toBe(false);
    expect(rowIdSchema.safeParse("a".repeat(ROW_ID_MAX + 1)).success).toBe(
      false,
    );
  });
});

describe("isMintedAfter", () => {
  it("reads the time an id says it was made", () => {
    const id = ulidSchema.parse(ulid(1_757_000_000_000));
    expect(isMintedAfter(id, 1_756_999_999)).toBe(true);
    expect(isMintedAfter(id, 1_757_000_000)).toBe(false);
    expect(isMintedAfter(id, 1_757_000_001)).toBe(false);
  });

  it("reads a time past any an id is made with", () => {
    expect(isMintedAfter("Z".repeat(26), 1_757_000_000)).toBe(true);
  });
});
