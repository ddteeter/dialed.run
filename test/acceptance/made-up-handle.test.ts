/**
 * A spec's runner can always claim the handle made up for it (#1887).
 *
 * The first test is the proof: no listed word has the shape of anything the
 * word check reads from such a handle. The second is that shape, and the
 * third asks the claim's own checks.
 */
import { describe, expect, it } from "vitest";

import {
  HANDLE_DIGITS,
  madeUpHandle,
} from "../../acceptance/drivers/api/handle";
import { usernameInput } from "../../src/lib/contracts";
import {
  PROFANE_WORDS,
  readBackDigits,
} from "../../src/lib/contracts/profanity";
import { isReservedHandle } from "../../src/modules/account/handles/username";
import { isPlaceholderHandle } from "../../src/modules/safety/runners";

const HANDLES = Array.from({ length: 500 }, madeUpHandle);

describe("a made-up handle", () => {
  it("can never be read as a listed word", () => {
    const readAs = [...new Set(readBackDigits("0123456789").join(""))].join("");
    const spelled = new RegExp(
      `^(?:spec)?[0-9${readAs}]{${String(HANDLE_DIGITS)}}$`,
      "u",
    );

    expect(PROFANE_WORDS.length).toBeGreaterThan(100);
    expect(PROFANE_WORDS).not.toContain("spec");
    expect(PROFANE_WORDS.filter((word) => spelled.test(word))).toStrictEqual(
      [],
    );
  });

  it("is a word, an underscore and digits, and a handle the app accepts", () => {
    for (const handle of HANDLES) {
      expect(handle).toMatch(/^spec_\d{15}$/u);
      expect(usernameInput().parse({ username: handle }).username).toBe(handle);
    }
    expect(new Set(HANDLES).size).toBe(HANDLES.length);
  });

  it("is not a listed word, a reserved name or a moderator's placeholder", () => {
    const refused = HANDLES.filter(
      (handle) => isReservedHandle(handle) || isPlaceholderHandle(handle),
    );

    expect(refused).toStrictEqual([]);
  });
});
