import { describe, expect, it } from "vitest";

import serverSource from "../../src/server.ts?raw";
import { maxPhotoBytes } from "../../src/lib/photo-constraints";
import { isFromBlockedRegion } from "../../src/lib/contracts/access";
import {
  AUTH_BODY_LIMIT,
  MULTIPART_BODY_LIMIT,
  OTHER_BODY_LIMIT,
  apiBodyLimitFor,
  apiRequestBody,
  bodyLimitFor,
  boundedRequest,
} from "../../src/modules/ops/edge/body-cap";
import { MAX_IMPORT_BYTES } from "../../src/modules/runs";
import { withoutComments } from "../architecture/source-text";
import { streamOf } from "../body-streams";

/**
 * SA-L05: the Worker bounds a request body before the framework reads it.
 */

const URL_ = "https://dialed.test/_serverFn/x";

function posting(
  body: BodyInit | null,
  headers: Record<string, string> = {},
): Request {
  return new Request(URL_, { method: "POST", body, headers });
}

function asRequest(answer: Request | Response): Request {
  if (answer instanceof Request) return answer;
  throw new Error(`expected a request, got ${String(answer.status)}`);
}

function limitAt(path: string, type: string): number {
  return bodyLimitFor(
    new Request(`https://dialed.test${path}`, {
      method: "POST",
      body: "",
      headers: { "content-type": type },
    }),
  );
}

function authPosting(bytes: number): Request {
  return new Request("https://dialed.test/api/auth/sign-in/social", {
    method: "POST",
    body: streamOf(bytes),
    headers: { "content-type": "application/json" },
  });
}

describe("the ceilings", () => {
  it("gives a multipart upload room for the largest file, and anything else a megabyte", () => {
    expect(MULTIPART_BODY_LIMIT).toBe(
      Math.max(MAX_IMPORT_BYTES, maxPhotoBytes) + 1024 * 1024,
    );
    expect(MULTIPART_BODY_LIMIT).toBe(26 * 1024 * 1024);
    expect(OTHER_BODY_LIMIT).toBe(1024 * 1024);
    expect(AUTH_BODY_LIMIT).toBe(8 * 1024);
  });

  it("gives every path under /api/auth/ auth's ceiling, whatever it carries", () => {
    expect(limitAt("/api/auth/sign-in/email", "application/json")).toBe(
      AUTH_BODY_LIMIT,
    );
    expect(limitAt("/api/auth/x", "multipart/form-data; boundary=x")).toBe(
      AUTH_BODY_LIMIT,
    );
    expect(limitAt("/api/authx/y", "application/json")).toBe(OTHER_BODY_LIMIT);
    expect(limitAt("/api/auth", "application/json")).toBe(OTHER_BODY_LIMIT);
    expect(limitAt("/x/api/auth/y", "application/json")).toBe(OTHER_BODY_LIMIT);
  });

  it("chooses by content type, in any case", () => {
    const multipart = "multipart/form-data; boundary=x";
    const limitAs = (type: string) =>
      bodyLimitFor(posting("", { "content-type": type }));
    expect(limitAs(multipart)).toBe(MULTIPART_BODY_LIMIT);
    expect(limitAs(multipart.toUpperCase())).toBe(MULTIPART_BODY_LIMIT);
    expect(limitAs("application/json")).toBe(OTHER_BODY_LIMIT);
    expect(bodyLimitFor(new Request(URL_))).toBe(OTHER_BODY_LIMIT);
  });
});

async function answerTo(request: Request): Promise<Request | Response> {
  return boundedRequest(request);
}

async function refusal(request: Request): Promise<Response> {
  const answer = await answerTo(request);
  if (answer instanceof Response) return answer;
  throw new Error("expected a 413");
}

async function passed(request: Request): Promise<Request> {
  return asRequest(await answerTo(request));
}

describe("boundedRequest", () => {
  it("passes a request with no body as it is", async () => {
    const get = new Request(URL_);
    expect(await answerTo(get)).toBe(get);
  });

  it("answers 413 to a body that declares more than its ceiling", async () => {
    const response = await refusal(
      posting("x", { "content-length": String(OTHER_BODY_LIMIT + 1) }),
    );
    expect(response.status).toBe(413);
    expect(await response.text()).toBe("Request body too large");
  });

  it("answers 413 to a body that passes its ceiling as it is read", async () => {
    const response = await refusal(posting(streamOf(OTHER_BODY_LIMIT + 1)));
    expect(response.status).toBe(413);
  });

  it("passes a body at its ceiling in full, as it was sent", async () => {
    const request = await passed(posting(streamOf(OTHER_BODY_LIMIT)));
    expect(request.method).toBe("POST");
    expect(request.url).toBe(URL_);
    const body = await request.arrayBuffer();
    expect(body.byteLength).toBe(OTHER_BODY_LIMIT);

    const json = await passed(
      posting('{"a":1}', { "content-type": "application/json" }),
    );
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(await json.json()).toStrictEqual({ a: 1 });
  });

  it("lets a multipart body run to its own ceiling", async () => {
    const sent = posting(streamOf(OTHER_BODY_LIMIT + 1), {
      "content-type": "multipart/form-data; boundary=x",
    });
    const request = await passed(sent);
    const body = await request.arrayBuffer();
    expect(body.byteLength).toBe(OTHER_BODY_LIMIT + 1);
  });

  it("holds an auth body to auth's ceiling", async () => {
    const refused = await refusal(authPosting(AUTH_BODY_LIMIT + 1));
    expect(refused.status).toBe(413);
    const request = await passed(authPosting(AUTH_BODY_LIMIT));
    const body = await request.arrayBuffer();
    expect(body.byteLength).toBe(AUTH_BODY_LIMIT);
  });

  it("keeps where Cloudflare placed the request", async () => {
    const sent = new Request(URL_, {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
      cf: { country: "US", regionCode: "TN" },
    });
    const request = await passed(sent);
    expect(request).not.toBe(sent);
    expect(isFromBlockedRegion(request)).toBe(true);
  });

  it("does not turn another failure into a 413", async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError("the connection dropped"));
      },
    });
    await expect(answerTo(posting(broken))).rejects.toStrictEqual(
      new TypeError("the connection dropped"),
    );
  });

  it("is what the Worker entry hands the app, before anything reads the body", () => {
    const code = withoutComments(serverSource);
    // The app's side of dispatchOf (design 346): the request without its
    // Authorization header. The API's side reads a body only for a row
    // that takes one, through apiRequestBody (design 370).
    const bounded = code.indexOf(
      "const bounded = await boundedRequest(side.request);",
    );
    expect(bounded).toBeGreaterThan(0);
    expect(code.indexOf("startFetch(bounded")).toBeGreaterThan(bounded);
    expect(code).not.toContain("startFetch(request");
  });

  it("hands the API its own side's request, never the one that came in", () => {
    const code = withoutComments(serverSource);
    // The API's side of dispatchOf (design 346): the request without its
    // Cookie header, so a session cookie never reaches the API.
    // One block: the branch opens, takes its side's request first, and
    // hands that to serveApi before any brace closes, so no other request
    // can be named between them.
    expect(code).toMatch(
      /if \(side\.side === "api"\) \{\s*const api = side\.request;[^{}]*\bserveApi\(api, apiDeps\(\)\)/u,
    );
    expect(code.match(/\bserveApi\(/gu)).toHaveLength(1);
    expect(code.match(/\bconst api = /gu)).toHaveLength(1);
  });
});

/**
 * The API side's ceilings (design 370 §A2): auth's under `/v1/auth/`, the
 * non-multipart one elsewhere, whatever the request says it carries.
 */
function apiPosting(path: string, body: BodyInit, type = "application/json") {
  return new Request(`https://api.dialed.run${path}`, {
    method: "POST",
    body,
    headers: { "content-type": type },
  });
}

/**
How many bytes the API side reads of a streamed body of `bytes`, or `undefined` once it refuses.
*/
async function readOf(
  path: string,
  bytes: number,
  type?: string,
): Promise<number | undefined> {
  const body = await apiRequestBody(apiPosting(path, streamOf(bytes), type));
  return body?.byteLength;
}

describe("the API side's ceilings", () => {
  it("gives every path under /v1/auth/ auth's ceiling, and any other a megabyte", () => {
    expect(apiBodyLimitFor("/v1/auth/sign-in/email")).toBe(AUTH_BODY_LIMIT);
    expect(apiBodyLimitFor("/v1/auth/")).toBe(AUTH_BODY_LIMIT);
    for (const path of ["/v1/auth", "/v1/session", "/api/auth/x", "/v1/x"]) {
      expect(apiBodyLimitFor(path), path).toBe(OTHER_BODY_LIMIT);
    }
  });

  it("reads a body at its ceiling in full, and refuses one past it as it is read", async () => {
    const auth = "/v1/auth/sign-in/email";
    expect(await readOf(auth, AUTH_BODY_LIMIT)).toBe(AUTH_BODY_LIMIT);
    expect(await readOf(auth, AUTH_BODY_LIMIT + 1)).toBeUndefined();
    expect(await readOf("/v1/things", OTHER_BODY_LIMIT)).toBe(OTHER_BODY_LIMIT);
    expect(await readOf("/v1/things", OTHER_BODY_LIMIT + 1)).toBeUndefined();
  });

  it("gives a multipart body no more room than any other", async () => {
    expect(
      await readOf(
        "/v1/things",
        OTHER_BODY_LIMIT + 1,
        "multipart/form-data; boundary=x",
      ),
    ).toBeUndefined();
  });

  it("refuses a body that declares more than its ceiling, and one longer than it declares", async () => {
    const declared = new Request("https://api.dialed.run/v1/things", {
      method: "POST",
      body: "{}",
      headers: { "content-length": String(OTHER_BODY_LIMIT + 1) },
    });
    expect(await apiRequestBody(declared)).toBeUndefined();
    const understated = new Request("https://api.dialed.run/v1/auth/x", {
      method: "POST",
      body: streamOf(AUTH_BODY_LIMIT + 1),
      headers: { "content-length": "2" },
    });
    expect(await apiRequestBody(understated)).toBeUndefined();
  });

  it("reads no body as no bytes, and does not turn another failure into a refusal", async () => {
    const none = await apiRequestBody(
      new Request("https://api.dialed.run/v1/things", { method: "POST" }),
    );
    expect(none?.byteLength).toBe(0);
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new TypeError("the connection dropped"));
      },
    });
    await expect(
      apiRequestBody(apiPosting("/v1/things", broken)),
    ).rejects.toStrictEqual(new TypeError("the connection dropped"));
  });
});
