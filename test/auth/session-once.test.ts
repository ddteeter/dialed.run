import { describe, expect, it } from "vitest";

import { runInD1Scope } from "../../src/lib/sql/d1-session";
import { sessionReader } from "../../src/modules/auth/session-once";

/**
 * #565, design 334: the session, read once per request by every reader
 * holding the same cookie.
 */

function counted() {
  const asked: (string | undefined)[] = [];
  const read = sessionReader((headers: Headers) => {
    asked.push(headers.get("cookie") ?? undefined);
    return Promise.resolve({ asked: asked.length });
  });
  return { read, asked };
}

const withCookie = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie });

describe("sessionReader", () => {
  it("reads once for every caller with the same cookie in a request", async () => {
    const { read, asked } = counted();
    const sessions = await runInD1Scope(undefined, () =>
      Promise.all([
        read(withCookie("s=1")),
        read(withCookie("s=1")),
        read(withCookie("s=1")),
      ]),
    );
    expect(asked).toEqual(["s=1"]);
    expect(sessions).toEqual([{ asked: 1 }, { asked: 1 }, { asked: 1 }]);
  });

  it("reads again for another cookie, and every time for none", async () => {
    const { read, asked } = counted();
    await runInD1Scope(undefined, async () => {
      await read(withCookie("s=1"));
      await read(withCookie("s=2"));
      await read(withCookie());
      await read(withCookie());
    });
    expect(asked).toEqual(["s=1", "s=2", undefined, undefined]);
  });

  it("hands the read the request's own headers", async () => {
    const seen: Headers[] = [];
    const read = sessionReader((headers: Headers) => {
      seen.push(headers);
      return Promise.resolve({});
    });
    const headers = withCookie("s=1");
    await runInD1Scope(undefined, () => read(headers));
    expect(seen).toEqual([headers]);
    expect(seen[0]).toBe(headers);
  });

  it("reads every time outside a request", async () => {
    const { read, asked } = counted();
    await read(withCookie("s=1"));
    await read(withCookie("s=1"));
    expect(asked).toEqual(["s=1", "s=1"]);
  });
});
