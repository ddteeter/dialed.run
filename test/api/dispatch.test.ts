import { describe, expect, it } from "vitest";

import { API_ORIGIN } from "../../src/lib/api-origin";
import { PUBLIC_ORIGIN } from "../../src/lib/public-origin";
import { dispatchOf, type Side } from "../../src/modules/api/dispatch";

/**
 * Which side of the Worker a request reaches, and what it may see there
 * (design 346 §Host and dispatch): a token is read on the API's host
 * alone and a session cookie on the app's alone, and no other host
 * reaches either.
 */
const LOCAL = "http://localhost:3000";

const CREDENTIALS = {
  cookie: "__Host-better-auth.session_token=a.b",
  authorization: "Bearer drn_x",
};

function requestTo(url: string, init: RequestInit = {}): Request {
  return new Request(url, { headers: CREDENTIALS, ...init });
}

function sideOf(found: Side): Side["side"] {
  return found.side;
}

/**
The side a request to `url`, with both credentials, reaches.
*/
function sideAt(url: string, origin: string | undefined): Side["side"] {
  return dispatchOf(requestTo(url), origin).side;
}

function headersOf(found: Side): Headers {
  if (found.side === "refuse") throw new Error("refused");
  return found.request.headers;
}

describe("dispatchOf", () => {
  it("sends the API's host to the API, on any port, without its cookies", () => {
    for (const url of [
      `${API_ORIGIN}/v1/meta`,
      "https://api.dialed.run:8443/v1/meta",
      `${API_ORIGIN}/anything`,
    ]) {
      const found = dispatchOf(requestTo(url), PUBLIC_ORIGIN);
      expect(sideOf(found)).toBe("api");
      expect(headersOf(found).get("cookie")).toBeNull();
      expect(headersOf(found).get("authorization")).toBe("Bearer drn_x");
    }
  });

  it("sends the configured host to the app, on any port, without its Authorization", () => {
    for (const url of [
      `${PUBLIC_ORIGIN}/closet`,
      "https://app.dialed.run:8443/closet",
      // The mount is local only: `/v1/` on a deployed app host is the app.
      `${PUBLIC_ORIGIN}/v1/meta`,
    ]) {
      const found = dispatchOf(requestTo(url), PUBLIC_ORIGIN);
      expect(sideOf(found)).toBe("app");
      expect(headersOf(found).get("authorization")).toBeNull();
      expect(headersOf(found).get("cookie")).toBe(CREDENTIALS.cookie);
    }
  });

  it("refuses any other host, never the app", () => {
    for (const url of [
      "https://dialed.run/closet",
      "https://evil.example/v1/meta",
      "https://api.dialed.run.evil.example/v1/meta",
      "http://localhost:3000/v1/meta",
    ]) {
      expect(sideAt(url, PUBLIC_ORIGIN)).toBe("refuse");
    }
  });

  it("mounts the API under /v1/ on a local http origin", () => {
    for (const origin of [LOCAL, "http://127.0.0.1:3000"]) {
      const host = new URL(origin).host;
      const api = dispatchOf(requestTo(`http://${host}/v1/meta`), origin);
      expect(sideOf(api)).toBe("api");
      expect(headersOf(api).get("cookie")).toBeNull();
      expect(headersOf(api).get("authorization")).toBe("Bearer drn_x");
      for (const path of ["/closet", "/v1", "/v10/meta", "/x/v1/meta"]) {
        const app = dispatchOf(requestTo(`http://${host}${path}`), origin);
        expect(sideOf(app)).toBe("app");
        expect(headersOf(app).get("authorization")).toBeNull();
      }
    }
  });

  it("mounts nothing on an https origin, or a plain http one that is not local", () => {
    for (const origin of ["https://localhost:3000", "https://app.dialed.run"]) {
      const host = new URL(origin).host;
      const found = dispatchOf(requestTo(`http://${host}/v1/meta`), origin);
      expect(sideOf(found)).toBe("app");
    }
  });

  it("sends every host but the API's to the app when no origin is configured", () => {
    expect(sideAt("https://anything.example/v1/meta", undefined)).toBe("app");
    expect(sideAt(`${API_ORIGIN}/v1/meta`, undefined)).toBe("api");
  });

  it("hands on a request that carries nothing to strip as it is", () => {
    const bare = new Request(`${API_ORIGIN}/v1/meta`);
    const api = dispatchOf(bare, PUBLIC_ORIGIN);
    expect(api.side === "api" && api.request).toBe(bare);
    const page = new Request(`${PUBLIC_ORIGIN}/closet`);
    const app = dispatchOf(page, PUBLIC_ORIGIN);
    expect(app.side === "app" && app.request).toBe(page);
  });

  it("keeps the app's body, method and other headers when it strips one", async () => {
    const found = dispatchOf(
      requestTo(`${PUBLIC_ORIGIN}/_serverFn/x`, {
        method: "POST",
        body: "the body",
        headers: { ...CREDENTIALS, "x-other": "kept" },
      }),
      PUBLIC_ORIGIN,
    );
    if (found.side !== "app") throw new Error(found.side);
    expect(found.request.method).toBe("POST");
    expect(found.request.headers.get("x-other")).toBe("kept");
    expect(found.request.headers.get("cookie")).toBe(CREDENTIALS.cookie);
    await expect(found.request.text()).resolves.toBe("the body");
  });
});
