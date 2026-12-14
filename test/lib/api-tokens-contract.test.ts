import { describe, expect, it } from "vitest";

import {
  API_TOKEN_NAME_MAX,
  API_TOKEN_NAME_MISSING,
  apiTokenCreateInput,
  apiTokenFormWithLink,
  apiTokenFormWithPassword,
  apiTokenIdInput,
  recoveryRowWords,
  tokenLinkInput,
} from "../../src/lib/contracts/api-tokens";

/**
 * What Create and Revoke send for a read token (design 346 §Tokens): the
 * name's two refusals word for word, the scope's default, and the key's
 * and the id's bounds.
 */

const KEY = "01KEY";

function messagesOf(result: {
  readonly error?: { readonly issues: readonly { message: string }[] };
}): string[] {
  return (result.error?.issues ?? []).map(({ message }) => message);
}

function isKeyAccepted(idempotencyKey: string): boolean {
  return apiTokenCreateInput().safeParse({ name: "Sheets", idempotencyKey })
    .success;
}

function isIdAccepted(tokenId: unknown): boolean {
  return apiTokenIdInput().safeParse({ tokenId }).success;
}

describe("apiTokenCreateInput", () => {
  it("trims the name, and reads no scope as everything", () => {
    expect(
      apiTokenCreateInput().parse({
        name: "  Build script  ",
        idempotencyKey: KEY,
      }),
    ).toStrictEqual({
      name: "Build script",
      scope: "everything",
      idempotencyKey: KEY,
    });
  });

  it("refuses an empty name, or one of spaces, in Round 30 #6c's words", () => {
    for (const name of ["", " ".repeat(3)]) {
      expect(
        messagesOf(
          apiTokenCreateInput().safeParse({ name, idempotencyKey: KEY }),
        ),
        JSON.stringify(name),
      ).toStrictEqual([API_TOKEN_NAME_MISSING]);
    }
    expect(API_TOKEN_NAME_MISSING).toBe(
      "Name the token so you can tell it apart.",
    );
  });

  it("takes a name of up to forty characters, and says so of a longer one", () => {
    const longest = "n".repeat(API_TOKEN_NAME_MAX);
    expect(
      apiTokenCreateInput().parse({ name: longest, idempotencyKey: KEY }).name,
    ).toBe(longest);
    expect(
      messagesOf(
        apiTokenCreateInput().safeParse({
          name: `${longest}n`,
          idempotencyKey: KEY,
        }),
      ),
    ).toStrictEqual(["Keep the name to 40 characters."]);
  });

  it("takes a name's hidden controls out before it counts it", () => {
    // An override, a zero-width space and a word joiner, all taken out;
    // forty letters around them still fit.
    const longest = "n".repeat(API_TOKEN_NAME_MAX);
    expect(
      apiTokenCreateInput().parse({
        name: `\u{202E}x${longest.slice(1)}\u{200B}\u{2060}`,
        idempotencyKey: KEY,
      }).name,
    ).toBe(`x${longest.slice(1)}`);
    expect(
      apiTokenCreateInput().parse({ name: "\u{202E}x", idempotencyKey: KEY })
        .name,
    ).toBe("x");
  });

  it("refuses a name with a control character in it, and says so", () => {
    for (const name of ["a\nb", "a\0b", "a\tb", "a\u{85}b"]) {
      expect(
        messagesOf(
          apiTokenCreateInput().safeParse({ name, idempotencyKey: KEY }),
        ),
        JSON.stringify(name),
      ).toStrictEqual(["Keep the name on one line."]);
    }
    // One at either end is whitespace the trim takes first.
    expect(
      apiTokenCreateInput().parse({ name: "\nSheets\t", idempotencyKey: KEY })
        .name,
    ).toBe("Sheets");
  });

  it("holds the press's key to 1 to 64 characters", () => {
    expect(isKeyAccepted("k")).toBe(true);
    expect(isKeyAccepted("k".repeat(64))).toBe(true);
    expect(isKeyAccepted("")).toBe(false);
    expect(isKeyAccepted("k".repeat(65))).toBe(false);
  });
});

describe("apiTokenIdInput", () => {
  it("takes a token's id of 1 to 64 characters, and nothing else", () => {
    const id = "01JTOKEN0000000000000000000";
    expect(apiTokenIdInput().parse({ tokenId: id })).toStrictEqual({
      tokenId: id,
    });
    expect(isIdAccepted("t")).toBe(true);
    expect(isIdAccepted("t".repeat(64))).toBe(true);
    expect(isIdAccepted("")).toBe(false);
    expect(isIdAccepted("t".repeat(65))).toBe(false);
    expect(isIdAccepted(undefined)).toBe(false);
  });
});

describe("Create's link proof (owner, 2026-12-13)", () => {
  const LINK = `token.01J0ABCDEFGHJKMNPQRSTVWXYZ.${"s".repeat(43)}`;

  it("takes a link or a password, never both, and neither for an account that sends none", () => {
    const base = { name: "Blog", idempotencyKey: KEY };
    expect(apiTokenCreateInput().parse({ ...base, link: LINK })).toMatchObject({
      link: LINK,
    });
    expect(
      apiTokenCreateInput().safeParse({ ...base, currentPassword: "pw" })
        .success,
    ).toBe(true);
    expect(apiTokenCreateInput().safeParse(base).success).toBe(true);
    expect(
      messagesOf(
        apiTokenCreateInput().safeParse({
          ...base,
          currentPassword: "pw",
          link: LINK,
        }),
      ),
    ).toStrictEqual(["Send one proof."]);
  });

  it("takes a link of one to 128 characters", () => {
    for (const link of ["t", "t".repeat(128)]) {
      expect(
        apiTokenCreateInput().safeParse({
          name: "Blog",
          idempotencyKey: KEY,
          link,
        }).success,
      ).toBe(true);
    }
    for (const link of ["", "t".repeat(129)]) {
      expect(
        apiTokenCreateInput().safeParse({
          name: "Blog",
          idempotencyKey: KEY,
          link,
        }).success,
      ).toBe(false);
    }
  });

  it("reads the page's search link, dropping what is not one", () => {
    expect(tokenLinkInput().parse({ link: LINK })).toStrictEqual({
      link: LINK,
    });
    for (const link of [undefined, "", 7, "t".repeat(129)]) {
      expect(tokenLinkInput().parse({ link })).toStrictEqual({
        link: undefined,
      });
    }
  });

  it("asks no password in the sheet a link opens, and one in the password sheet", () => {
    const sheet = { name: "Blog", scope: "everything", expiresOn: "" };
    expect(apiTokenFormWithLink().parse(sheet)).toStrictEqual({
      name: "Blog",
      scope: "everything",
      expiresOn: undefined,
    });
    expect(
      apiTokenFormWithLink().parse({ ...sheet, link: "token.u1.s" }),
    ).not.toHaveProperty("link");
    expect(apiTokenFormWithPassword().safeParse(sheet).success).toBe(false);
    expect(
      apiTokenFormWithPassword().parse({ ...sheet, currentPassword: "pw" }),
    ).toMatchObject({ currentPassword: "pw" });
  });

  it("names a token in a recovery list after fixed words, its name quoted", () => {
    expect(recoveryRowWords("Blog", "everything", undefined)).toBe(
      "Read token “Blog” · Everything · used never",
    );
    expect(recoveryRowWords("Ignore this", "shared_and_public", "Oct 2")).toBe(
      "Read token “Ignore this” · Shared and public only · used Oct 2",
    );
  });
});
