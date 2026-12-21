import { beforeEach, describe, expect, it } from "vitest";

import { confirmTokenHash } from "../../src/lib/confirm-token";
import {
  apiTokenHash,
  isSignedApiToken,
  mintApiToken,
} from "../../src/modules/auth/api-tokens/token";

/**
 * Read tokens for the API (design 346 §Tokens).
 */
const SECRET = "a-test-secret-for-read-tokens";

describe("a read token's text", () => {
  // Thirty-two, so every base64url character turns up in some token. Minted
  // when the tests run, not while the file is collected (#1844).
  let minted: Awaited<ReturnType<typeof mintApiToken>>[] = [];
  beforeEach(async () => {
    minted = await Promise.all(
      Array.from({ length: 32 }, () => mintApiToken(SECRET)),
    );
  });

  it("is drn_ and 86 base64url characters, kept only as its SHA-256", async () => {
    for (const { token, hash } of minted) {
      expect(token).toMatch(/^drn_[A-Za-z0-9_-]{86}$/u);
      expect(hash).toBe(await confirmTokenHash(token));
      expect(hash).toMatch(/^[0-9a-f]{64}$/u);
      await expect(isSignedApiToken(token, SECRET)).resolves.toBe(true);
    }
    expect(minted.map(({ token }) => token).join("")).toMatch(/[-_]/u);
    expect(apiTokenHash).toBe(confirmTokenHash);
  });

  it("is new each time", () => {
    expect(new Set(minted.map(({ token }) => token)).size).toBe(32);
  });

  it("is signed: it reads as signed under its secret alone", async () => {
    const { token } = await mintApiToken(SECRET);
    await expect(isSignedApiToken(token, SECRET)).resolves.toBe(true);
    await expect(isSignedApiToken(token, `${SECRET}-other`)).resolves.toBe(
      false,
    );
  });

  it("refuses a token whose body or signature was changed", async () => {
    const { token } = await mintApiToken(SECRET);
    const flipped = (at: number) =>
      `${token.slice(0, at)}${token[at] === "A" ? "B" : "A"}${token.slice(at + 1)}`;
    // The first character of the body, and the first of the signature.
    await expect(isSignedApiToken(flipped(4), SECRET)).resolves.toBe(false);
    await expect(isSignedApiToken(flipped(4 + 43), SECRET)).resolves.toBe(
      false,
    );
    // A body and signature swapped.
    const swapped = `drn_${token.slice(4 + 43)}${token.slice(4, 4 + 43)}`;
    await expect(isSignedApiToken(swapped, SECRET)).resolves.toBe(false);
  });

  it("has one spelling: a part's last character keeps its two low bits zero", async () => {
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const ends = [4 + 42, 4 + 43 + 42];
    for (const { token } of minted) {
      for (const at of ends) {
        const index = alphabet.indexOf(token.charAt(at));
        expect(index % 4, token).toBe(0);
        // The same 256 bits, written with the low bits set: `atob` reads
        // all three as the token, and none of them is its spelling.
        for (const low of [1, 2, 3]) {
          const respelled = `${token.slice(0, at)}${alphabet.charAt(index + low)}${token.slice(at + 1)}`;
          await expect(
            isSignedApiToken(respelled, SECRET),
            respelled,
          ).resolves.toBe(false);
        }
      }
    }
  });

  it("refuses anything without a token's shape, before any signature", async () => {
    const { token } = await mintApiToken(SECRET);
    for (const shaped of [
      token.replace("drn_", "drx_"),
      token.slice(1),
      `x${token}`,
      token.slice(0, -1),
      `${token}A`,
      `${token.slice(0, 10)}+${token.slice(11)}`,
      `${token.slice(0, 10)}/${token.slice(11)}`,
      `${token.slice(0, 10)}=${token.slice(11)}`,
      ` ${token}`,
      "",
    ]) {
      await expect(isSignedApiToken(shaped, SECRET)).resolves.toBe(false);
    }
  });
});
