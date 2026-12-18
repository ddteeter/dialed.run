import { describe, expect, it } from "vitest";
import { z } from "zod";

import { conditional, isEtagMatch } from "../../src/modules/api/etag";

/**
 * A token row's conditional answer (design 346 §Endpoints): the `ETag`
 * of a 200's body, and the 304 for a caller that already holds it.
 */
const BODY = '{"data":[],"scope":"everything"}';

// The SHA-256 of each body, worked out apart from the code with
// `printf '%s' "$BODY" | openssl dgst -sha256 -binary | base64`, then put
// in the URL alphabet by hand. BODY's has base64's `/` three times and
// the second's its `+` three times; each ended in one `=`.
const BODY_TAG = '"csMeSWmaS_fZSi6TDOIClFEwKKPk7_hlFZ39faCk_fE"';
const PLUS_BODY = '{"n":4}';
const PLUS_TAG = '"8-B5LhBeK_6I57O6tQl7k6WajFsjn-PG-HqND3KrkDI"';

const NULL = z.null().parse(JSON.parse("null"));

function sent(body = BODY): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": "private, no-store",
    },
  });
}

async function tagOf(body = BODY): Promise<string> {
  const response = await conditional(sent(body), NULL);
  return String(response.headers.get("etag"));
}

describe("an answer's ETag", () => {
  it("is its body's SHA-256 in base64url, quoted, on the 200 itself", async () => {
    const answered = sent();
    const response = await conditional(answered, NULL);
    expect(response).toBe(answered);
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe(BODY_TAG);
    await expect(response.text()).resolves.toBe(BODY);
    expect(response.headers.get("content-type")).toBe("application/json");
  });

  it("is the same for the same body, and another for another", async () => {
    expect(await tagOf()).toBe(await tagOf());
    expect(await tagOf(PLUS_BODY)).toBe(PLUS_TAG);
  });

  it.each([201, 304, 400, 401, 404, 429, 500, 503])(
    "is not put on a %s, which is sent as it is",
    async (status) => {
      const body = status === 304 ? undefined : BODY;
      const answered = new Response(body, { status });
      const response = await conditional(answered, await tagOf());
      expect(response).toBe(answered);
      expect(response.status).toBe(status);
      expect(response.headers.get("etag")).toBeNull();
    },
  );
});

describe("If-None-Match", () => {
  it("answers 304 with no body and no content type, keeping the ETag and the cache rule", async () => {
    const etag = await tagOf();
    const response = await conditional(sent(), etag);
    expect(response.status).toBe(304);
    await expect(response.text()).resolves.toBe("");
    expect(response.body).toBeNull();
    expect(response.headers.get("etag")).toBe(etag);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBeNull();
  });

  it("answers the body again when the tag is another body's", async () => {
    const stale = await tagOf(PLUS_BODY);
    const response = await conditional(sent(), stale);
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe(BODY);
    expect(response.headers.get("etag")).toBe(await tagOf());
  });

  it.each([
    ["the tag itself", (etag: string) => etag, true],
    ["its weak form", (etag: string) => `W/${etag}`, true],
    ["a list that holds it", (etag: string) => `"other", ${etag}`, true],
    ["a list that holds it first", (etag: string) => `${etag},"other"`, true],
    ["a list with its weak form", (etag: string) => `"a" , W/${etag} `, true],
    ["any tag", () => "*", true],
    ["any tag, spaced", () => " * ", true],
    ["no header", () => NULL, false],
    ["an empty header", () => "", false],
    ["another tag", () => '"other"', false],
    ["the tag unquoted", (etag: string) => etag.slice(1, -1), false],
    ["the tag with more after it", (etag: string) => `${etag}x`, false],
    ["the tag with more before it", (etag: string) => `x${etag}`, false],
    ["a W/ that is not at its start", (etag: string) => `xW/${etag}`, false],
    ["the word null", () => "null", false],
  ])("reads %s", async (_, headerFor, matches) => {
    const etag = await tagOf();
    expect(isEtagMatch(headerFor(etag), etag)).toBe(matches);
  });

  it("strips one weak mark, from the start alone", () => {
    expect(isEtagMatch('W/"a"', '"a"')).toBe(true);
    expect(isEtagMatch('W/W/"a"', '"a"')).toBe(false);
    expect(isEtagMatch('"W/a"', '"a"')).toBe(false);
    expect(isEtagMatch('"a"', 'W/"a"')).toBe(false);
  });
});
