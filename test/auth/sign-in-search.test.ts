import { describe, expect, it } from "vitest";

import {
  didGoogleFail,
  googleReturn,
  joinSearch,
  onToSignUp,
  parseSignInSearch,
} from "../../src/modules/auth/sign-in-search";
import { MAX_RETURN_PATH } from "../../src/lib/return-path";

/**
 * Au7's arrival, as the log-in page's search params. A bad value is
 * dropped, never an error: an edited URL is still the ordinary page.
 */
/**
Where a log-in would return to, for one redirect value.
*/
function back(redirect: string): string | undefined {
  return parseSignInSearch({ redirect }).redirect;
}

describe("parseSignInSearch", () => {
  it("carries a form and its return path", () => {
    expect(
      parseSignInSearch({ redirect: "/runs/new", carried: "run" }),
    ).toEqual({ redirect: "/runs/new", carried: "run" });
  });

  it("never carries an email in the URL, whatever is sent", () => {
    // Session storage carries it: a URL lands in the Workers log and the
    // browser's history.
    expect(parseSignInSearch({ email: "dana.k@hey.com" })).toStrictEqual({
      redirect: undefined,
      carried: undefined,
      error: undefined,
      code: undefined,
      prefill: undefined,
    });
  });

  it("keeps prefill only as true (Design 381)", () => {
    expect(parseSignInSearch({ prefill: true }).prefill).toBe(true);
    for (const prefill of [false, "true", 1, "1"]) {
      expect(parseSignInSearch({ prefill }).prefill).toBeUndefined();
    }
  });

  it("carries an invite link's code, if it is short enough to be one (ACC-5)", () => {
    expect(parseSignInSearch({ code: "DIAL-7K3P-2QXM" }).code).toBe(
      "DIAL-7K3P-2QXM",
    );
    expect(parseSignInSearch({ code: "x".repeat(20) }).code).toBe(
      "x".repeat(20),
    );
    expect(parseSignInSearch({ code: "x".repeat(21) }).code).toBeUndefined();
    expect(
      joinSearch({ code: "DIAL-7K3P-2QXM", redirect: "/x" }),
    ).toStrictEqual({
      code: "DIAL-7K3P-2QXM",
    });
    expect(joinSearch({ code: 7 })).toStrictEqual({ code: undefined });
  });

  it("is plain Au2 with nothing in the URL", () => {
    expect(parseSignInSearch({})).toEqual({});
  });

  it("accepts each form the notice has a noun for, the page, and nothing else", () => {
    // `page` is every other signed-in form (D-155).
    for (const carried of ["run", "garment", "settings", "page"]) {
      expect(parseSignInSearch({ carried }).carried).toBe(carried);
    }
    expect(parseSignInSearch({ carried: "closet" }).carried).toBeUndefined();
  });

  it("returns only to a path on this site", () => {
    expect(back("/closet/abc")).toBe("/closet/abc");
    // Kept as the path a router lands on: path and search, normalised, and
    // never the hash, which no server sees.
    expect(back("/call?from=tab#top")).toBe("/call?from=tab");
    // Another host, however it is spelled.
    expect(back("https://evil.example/")).toBeUndefined();
    expect(back("//evil.example/")).toBeUndefined();
    expect(back(String.raw`/\evil.example/`)).toBeUndefined();
    expect(back("closet")).toBeUndefined();
    expect(back("")).toBeUndefined();
    // Never back into the auth pages.
    expect(back("/auth/login")).toBeUndefined();
    // The auth segment, not its letters: `/authority` is somewhere else.
    expect(back("/authority")).toBe("/authority");
  });

  it("refuses what a URL parser would quietly rewrite into another host", () => {
    // The parser strips the tab, leaving `//evil.example`.
    expect(back("/\t/evil.example")).toBeUndefined();
    expect(back("/\n/evil.example")).toBeUndefined();
    // A slash or backslash spelled as an escape.
    expect(back("/%2Fevil.example")).toBeUndefined();
    expect(back("/%2fevil.example")).toBeUndefined();
    expect(back("/%5Cevil.example")).toBeUndefined();
    expect(back("/%5cevil.example")).toBeUndefined();
    // Every control character — C0, DEL and C1 — not only the ones a parser
    // strips.
    expect(back("/closet\u{0}")).toBeUndefined();
    expect(back("/closet\u{1F}")).toBeUndefined();
    expect(back("/closet\u{7F}")).toBeUndefined();
    // The edges of the range, from the inside out.
    expect(back("/closet x")).toBe("/closet%20x");
    expect(back("/closet~")).toBe("/closet~");
    expect(back("/closet\u{9F}")).toBeUndefined();
    expect(back("/closet\u{A0}")).toBe("/closet%C2%A0");
    // An ordinary escape is still a path on this site.
    expect(back("/feed/search?q=a%20b")).toBe("/feed/search?q=a%20b");
  });

  it("keeps the code a failed Google round trip comes back with", () => {
    expect(parseSignInSearch({ error: "invalid_code" }).error).toBe(
      "invalid_code",
    );
    expect(parseSignInSearch({ error: "x".repeat(101) }).error).toBeUndefined();
    expect(parseSignInSearch({ error: 3 }).error).toBeUndefined();
  });
});

describe("didGoogleFail", () => {
  it("is quiet for no code and for the runner's own cancel, and fails otherwise", () => {
    expect(didGoogleFail(undefined)).toBe(false);
    expect(didGoogleFail("access_denied")).toBe(false);
    expect(didGoogleFail("invalid_code")).toBe(true);
    expect(didGoogleFail("")).toBe(true);
  });
});

describe("onToSignUp (/join)", () => {
  it("goes on to Au2 with the code in its search", () => {
    let thrown: unknown;
    try {
      onToSignUp({ code: "DIAL-7K3P-2QXM" });
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      options: { to: "/auth/signup", search: { code: "DIAL-7K3P-2QXM" } },
    });
  });
});

/**
 * A way back whose failure return from log-in is `encodedLength` long:
 * `/auth/login?redirect=` and the encoded leading slash are 24 characters.
 */
function wayBackOf(encodedLength: number): string {
  return `/${"a".repeat(encodedLength - 24)}`;
}

describe("googleReturn", () => {
  it(`keeps the way back in the failure's return up to ${String(MAX_RETURN_PATH)} characters encoded`, () => {
    const redirect = wayBackOf(MAX_RETURN_PATH);
    const { callbackURL, errorCallbackURL } = googleReturn("/auth/login", {
      redirect,
      carried: undefined,
    });
    expect(errorCallbackURL).toBe(
      `/auth/login?redirect=%2F${redirect.slice(1)}`,
    );
    expect(errorCallbackURL).toHaveLength(MAX_RETURN_PATH);
    expect(callbackURL).toBe(redirect);
  });

  it("brings a refused attempt back without a way back too long to carry, and still lands success on it", () => {
    const redirect = wayBackOf(MAX_RETURN_PATH + 1);
    expect(
      googleReturn("/auth/signup", { redirect, carried: "run", code: "DIAL" }),
    ).toEqual({
      callbackURL: redirect,
      errorCallbackURL: "/auth/signup?carried=run&code=DIAL",
    });
  });

  it("keeps the longest way back the page accepts within what a press may name", () => {
    const search = parseSignInSearch({ redirect: "/a".repeat(1024) });
    expect(search.redirect).toHaveLength(MAX_RETURN_PATH);
    const { callbackURL, errorCallbackURL } = googleReturn(
      "/auth/login",
      search,
    );
    expect(callbackURL).toBe(search.redirect);
    expect(errorCallbackURL).toBe("/auth/login");
  });

  it("brings Au2's code back with a refused attempt", () => {
    expect(googleReturn("/auth/signup", { code: "DIAL-7K3P-2QXM" })).toEqual({
      callbackURL: "/",
      errorCallbackURL: "/auth/signup?code=DIAL-7K3P-2QXM",
    });
  });

  it("sends success home and failure back to the page, when nothing was carried", () => {
    expect(googleReturn("/auth/signup", {})).toEqual({
      callbackURL: "/",
      errorCallbackURL: "/auth/signup",
    });
  });

  it("sends a hostile way back home, however it reached the page", () => {
    // Validated where it is used, not only where the URL was parsed.
    expect(
      googleReturn("/auth/login", { redirect: "//evil.example/" }).callbackURL,
    ).toBe("/");
    expect(
      googleReturn("/auth/login", { redirect: "/auth/login" }).callbackURL,
    ).toBe("/");
  });

  it("carries Au7's way back and its notice through the round trip", () => {
    expect(
      googleReturn("/auth/login", { redirect: "/runs/new", carried: "run" }),
    ).toEqual({
      callbackURL: "/runs/new",
      errorCallbackURL: "/auth/login?redirect=%2Fruns%2Fnew&carried=run",
    });
    expect(googleReturn("/auth/login", { carried: "garment" })).toEqual({
      callbackURL: "/",
      errorCallbackURL: "/auth/login?carried=garment",
    });
  });
});
