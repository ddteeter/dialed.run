import { afterEach, describe, expect, it, vi } from "vitest";

// The deployed configuration's own bytes (#1501): nothing deployed may
// point siteverify anywhere. `?raw`, as `bindings-conformance` reads it,
// because the workers pool has no real filesystem.
import wranglerJsonc from "../../wrangler.jsonc?raw";
import devVarsExample from "../../.dev.vars.example?raw";

import { env } from "../../src/env";
import {
  ACTION_MAX,
  ANSWER_MAX_BYTES,
  CODE_MAX,
  CODES_MAX,
  HOSTNAME_MAX,
  reportIfOurs,
  turnstileSiteKey,
  verifyTurnstile,
  verifyTurnstileToken,
  type TurnstileAttempt,
  type TurnstileVerdict,
} from "../../src/modules/ops/edge/turnstile";
import type { TurnstileAction } from "../../src/lib/turnstile-actions";
import {
  ALWAYS_PASS_SECRET,
  siteverifyUrl,
} from "../../src/modules/ops/edge/siteverify";

/**
Every workflow, which between them write each deployment's vars.
*/
const workflows: Record<string, string> = import.meta.glob(
  "../../.github/workflows/*.yml",
  { query: "?raw", import: "default", eager: true },
);

/**
 * Turnstile's server half (OPS-5). Every way a token can be refused, and
 * the one way it is accepted. It fails closed: nothing here may answer
 * "ok" because something broke.
 */

const SECRET = "0x-test-secret";

const HOST = "dialed.test";

/**
An attempt on this app's own host.
*/
function attempt(
  token: string | undefined,
  remoteIp: string | undefined,
  action?: TurnstileAction,
): TurnstileAttempt {
  return { token, remoteIp, hostname: HOST, action };
}

/**
 * Siteverify answering with this body — naming this app's host, as a real
 * answer for a token solved here does, unless the body names another.
 */
function answering(body: Record<string, unknown>, status = 200) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json({ hostname: HOST, ...body }, { status })),
  );
}

/**
What the fetch was asked to send, as form fields.
*/
function sentFields(fetchImpl: ReturnType<typeof answering>): URLSearchParams {
  const init = fetchImpl.mock.calls[0]?.[1];
  const body = init?.body;
  if (!(body instanceof URLSearchParams)) throw new TypeError("no form body");
  return body;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("verifyTurnstile", () => {
  it("accepts a token Cloudflare says is good", async () => {
    const fetchImpl = answering({ success: true, "error-codes": [] });

    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", "203.0.113.9"),
      fetchImpl,
    );

    expect(verdict).toStrictEqual({ ok: true });
  });

  it("asks siteverify once, by POST, with the secret, the token and the visitor's address", async () => {
    const fetchImpl = answering({ success: true });

    await verifyTurnstile(SECRET, attempt("tok", "203.0.113.9"), fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    expect(init?.method).toBe("POST");
    // Law 4: bounded.
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const fields = sentFields(fetchImpl);
    expect(fields.get("secret")).toBe(SECRET);
    expect(fields.get("response")).toBe("tok");
    expect(fields.get("remoteip")).toBe("203.0.113.9");
  });

  it("sends no address when it has none", async () => {
    const fetchImpl = answering({ success: true });

    await verifyTurnstile(SECRET, attempt("tok", undefined), fetchImpl);

    expect(sentFields(fetchImpl).has("remoteip")).toBe(false);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["longer than any token", "x".repeat(2049)],
  ])("refuses a %s token without asking anyone", async (_label, token) => {
    const fetchImpl = answering({ success: true });

    const verdict = await verifyTurnstile(
      SECRET,
      attempt(token, undefined),
      fetchImpl,
    );

    expect(verdict).toStrictEqual({
      ok: false,
      reason: "missing-token",
      codes: [],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("asks about a token exactly as long as Cloudflare allows", async () => {
    const fetchImpl = answering({ success: true });

    const verdict = await verifyTurnstile(
      SECRET,
      attempt("x".repeat(2048), undefined),
      fetchImpl,
    );

    expect(verdict).toStrictEqual({ ok: true });
  });

  it("refuses an invalid token, carrying Cloudflare's reason", async () => {
    const fetchImpl = answering({
      success: false,
      "error-codes": ["invalid-input-response"],
    });

    const verdict = await verifyTurnstile(
      SECRET,
      attempt("forged", undefined),
      fetchImpl,
    );

    expect(verdict).toStrictEqual({
      ok: false,
      reason: "rejected",
      codes: ["invalid-input-response"],
    });
  });

  it("refuses an expired or already-spent token", async () => {
    const fetchImpl = answering({
      success: false,
      "error-codes": ["timeout-or-duplicate"],
    });

    const verdict = await verifyTurnstile(
      SECRET,
      attempt("stale", undefined),
      fetchImpl,
    );

    expect(verdict).toStrictEqual({
      ok: false,
      reason: "rejected",
      codes: ["timeout-or-duplicate"],
    });
  });

  it("refuses a rejection that names no reason, rather than failing to parse it", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({ success: false }),
    );

    expect(verdict).toStrictEqual({ ok: false, reason: "rejected", codes: [] });
  });

  it("refuses every token when no secret is configured", async () => {
    for (const secret of [undefined, ""]) {
      const fetchImpl = answering({ success: true });

      const verdict = await verifyTurnstile(
        secret,
        attempt("tok", undefined),
        fetchImpl,
      );

      expect(verdict).toStrictEqual({
        ok: false,
        reason: "missing-secret",
        codes: [],
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it("refuses rather than hangs when siteverify times out", async () => {
    // What `AbortSignal.timeout` produces when it fires. The adapter must
    // hand the fetch a signal, and a fetch that honours it rejects.
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          reject(new Error("aborted", { cause: signal.reason }));
        });
      });
    });
    vi.useFakeTimers();
    try {
      const pending = verifyTurnstile(
        SECRET,
        attempt("tok", undefined),
        fetchImpl,
      );
      await vi.advanceTimersByTimeAsync(10_000);

      await expect(pending).resolves.toStrictEqual({
        ok: false,
        reason: "unreachable",
        codes: [],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses when siteverify cannot be reached at all", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      () => Promise.reject(new TypeError("fetch failed")),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "unreachable" });
  });

  it("refuses an answer that is not JSON", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      () => Promise.resolve(new Response("<html>gateway</html>")),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "unreachable" });
  });

  it("refuses on an error status, whatever the body says", async () => {
    // Not read at all: an error page is not an answer, even one that
    // happens to say `success`.
    const failing = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({ success: true }, 500),
    );
    const notJson = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      () => Promise.resolve(new Response("bad gateway", { status: 502 })),
    );

    expect(failing).toMatchObject({ ok: false, reason: "upstream-status" });
    expect(notJson).toMatchObject({ ok: false, reason: "upstream-status" });
  });

  it("refuses a good token solved on another site", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({ success: true, hostname: "phish.example" }),
    );

    expect(verdict).toStrictEqual({
      ok: false,
      reason: "wrong-hostname",
      codes: [],
    });
  });

  it("refuses an answer that names no site at all", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({ success: true, hostname: undefined }),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "wrong-hostname" });
  });

  it("accepts Cloudflare's test key, whose answers always name example.com", async () => {
    // What siteverify answers for the always-pass test secret, verified
    // 2026-09-26. Local dev and CI run on it.
    const verdict = await verifyTurnstile(
      ALWAYS_PASS_SECRET,
      attempt("XXXX.DUMMY.TOKEN.XXXX", undefined),
      answering({
        success: true,
        hostname: "example.com",
        metadata: { result_with_testing_key: true },
      }),
    );

    expect(verdict).toStrictEqual({ ok: true });
  });

  it("does not wave through another site because metadata is present", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({
        success: true,
        hostname: "phish.example",
        metadata: { result_with_testing_key: false },
      }),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "wrong-hostname" });
  });

  it("refuses a token solved for another form's action (SA-L07)", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined, "sign-up"),
      answering({ success: true, action: "takedown" }),
    );

    expect(verdict).toStrictEqual({
      ok: false,
      reason: "wrong-action",
      codes: [],
    });
  });

  it("refuses an answer that names no action when one is expected", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined, "takedown"),
      answering({ success: true }),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "wrong-action" });
  });

  it("accepts a token solved for the form's own action", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined, "request-access"),
      answering({ success: true, action: "request-access" }),
    );

    expect(verdict).toStrictEqual({ ok: true });
  });

  it("checks the site before the action", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined, "sign-up"),
      answering({
        success: true,
        hostname: "phish.example",
        action: "takedown",
      }),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "wrong-hostname" });
  });

  it("accepts any action where none is expected (the marketing form)", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({ success: true, action: "whatever-it-sends" }),
    );

    expect(verdict).toStrictEqual({ ok: true });
  });

  it("accepts the test key's answer, which names no form, for any action", async () => {
    const verdict = await verifyTurnstile(
      ALWAYS_PASS_SECRET,
      attempt("XXXX.DUMMY.TOKEN.XXXX", undefined, "sign-up"),
      answering({
        success: true,
        hostname: "example.com",
        metadata: { result_with_testing_key: true },
      }),
    );

    expect(verdict).toStrictEqual({ ok: true });
  });

  it("refuses an answer of the wrong shape", async () => {
    const verdict = await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      answering({ success: "yes" }),
    );

    expect(verdict).toMatchObject({ ok: false, reason: "malformed-answer" });
  });
});

/**
A good answer as text, then spaces up to `bytes`.
*/
function weighing(bytes: number) {
  const text = JSON.stringify({ success: true, hostname: HOST });
  return () => Promise.resolve(new Response(text.padEnd(bytes, " ")));
}

describe("the size of siteverify's answer", () => {
  it("reads an answer up to its limit, and takes one past it as no answer", async () => {
    await expect(
      verifyTurnstile(
        SECRET,
        attempt("tok", undefined),
        weighing(ANSWER_MAX_BYTES),
      ),
    ).resolves.toStrictEqual({ ok: true });
    await expect(
      verifyTurnstile(
        SECRET,
        attempt("tok", undefined),
        weighing(ANSWER_MAX_BYTES + 1),
      ),
    ).resolves.toStrictEqual({ ok: false, reason: "unreachable", codes: [] });
  });

  it("carries as many codes as it reads, each as long as it reads", async () => {
    const codes = Array.from({ length: CODES_MAX }, () => "c".repeat(CODE_MAX));
    await expect(
      verifyTurnstile(
        SECRET,
        attempt("tok", undefined),
        answering({ success: false, "error-codes": codes }),
      ),
    ).resolves.toStrictEqual({ ok: false, reason: "rejected", codes });
  });

  it.each([
    [
      "one code more",
      {
        success: false,
        "error-codes": Array.from({ length: CODES_MAX + 1 }, () => "c"),
      },
    ],
    [
      "a code one character longer",
      { success: false, "error-codes": ["c".repeat(CODE_MAX + 1)] },
    ],
    [
      "a site named in more than a host's length",
      { success: true, hostname: "h".repeat(HOSTNAME_MAX + 1) },
    ],
    [
      "an action one character longer",
      { success: true, action: "a".repeat(ACTION_MAX + 1) },
    ],
  ])("refuses an answer with %s as malformed", async (_what, body) => {
    await expect(
      verifyTurnstile(
        SECRET,
        {
          ...attempt("tok", undefined),
          hostname: "h".repeat(HOSTNAME_MAX + 1),
        },
        answering(body),
      ),
    ).resolves.toStrictEqual({
      ok: false,
      reason: "malformed-answer",
      codes: [],
    });
  });

  it("takes a site and an action as long as each may be", async () => {
    const hostname = "h".repeat(HOSTNAME_MAX);
    const action = "a".repeat(ACTION_MAX);
    const fetchImpl = answering({ success: true, hostname, action });
    await expect(
      verifyTurnstile(
        SECRET,
        { ...attempt("tok", undefined), hostname },
        fetchImpl,
      ),
    ).resolves.toStrictEqual({ ok: true });
  });
});

const CLOUDFLARE_SITEVERIFY =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

describe("siteverifyUrl (#1501)", () => {
  it.each([
    ["unset", undefined],
    ["blank", "  "],
    ["not a URL", "localhost:3900"],
    ["loopback over https", "https://localhost:3900"],
    ["another host", "http://verify.example:3900"],
    ["a host that only starts like loopback", "http://localhost.example"],
    ["an address that only starts like loopback", "http://127.0.0.10:3900"],
    ["not a string (a JSON binding)", false],
    ["a number", 3900],
    // A JSON binding that stringifies to a loopback URL: the parser would
    // take it, so only the string check refuses it.
    ["an array that reads as a loopback URL", ["http://localhost:3900"]],
  ])("asks Cloudflare when the origin is %s", (_case, origin) => {
    expect(siteverifyUrl(origin, ALWAYS_PASS_SECRET)).toBe(
      CLOUDFLARE_SITEVERIFY,
    );
  });

  it.each([
    ["a real secret", "0x4AAAAAAA-real-secret"],
    [
      "Cloudflare's always-fail test secret",
      "2x0000000000000000000000000000000AA",
    ],
    ["no secret", undefined],
  ])("never sends %s to a stand-in, even on loopback", (_case, secret) => {
    expect(siteverifyUrl("http://localhost:3900", secret)).toBe(
      CLOUDFLARE_SITEVERIFY,
    );
  });

  it.each([
    ["localhost", " http://localhost:3900 ", "http://localhost:3900"],
    ["127.0.0.1", "http://127.0.0.1:3907/", "http://127.0.0.1:3907"],
    [
      "localhost with a path",
      "http://localhost:3900/x/",
      "http://localhost:3900",
    ],
  ])(
    "asks the stand-in on %s, at siteverify's own path",
    (_case, origin, served) => {
      expect(siteverifyUrl(origin, ALWAYS_PASS_SECRET)).toBe(
        `${served}/turnstile/v0/siteverify`,
      );
    },
  );

  it("is where verifyTurnstile asks, when it is handed one", async () => {
    const fetchImpl = answering({ success: true });

    await verifyTurnstile(
      SECRET,
      attempt("tok", undefined),
      fetchImpl,
      siteverifyUrl("http://localhost:3900", ALWAYS_PASS_SECRET),
    );

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "http://localhost:3900/turnstile/v0/siteverify",
    );
  });

  it.each([
    ["wrangler.jsonc", wranglerJsonc],
    [".dev.vars.example", devVarsExample],
    ...Object.entries(workflows),
  ])("is set by no deployed configuration: %s", (_file, text) => {
    expect(text).not.toContain("TURNSTILE_VERIFY_ORIGIN");
  });

  // The stand-in answers only under ALWAYS_PASS_SECRET, so the secret
  // local runs and CI's e2e verify with must be that one: if either moved
  // to another, e2e would ask Cloudflare again, in silence.
  it.each([
    [".dev.vars.example", devVarsExample],
    ["ci.yml", workflows["../../.github/workflows/ci.yml"] ?? ""],
  ])("is the secret %s verifies with", (_file, text) => {
    expect(text).toContain(`TURNSTILE_SECRET_KEY=${ALWAYS_PASS_SECRET}`);
  });
});

describe("reportIfOurs", () => {
  it.each([
    "missing-secret",
    "unreachable",
    "upstream-status",
    "malformed-answer",
  ] as const)("reports %s, which a person has to fix", (reason) => {
    const report = vi.fn();

    reportIfOurs({ ok: false, reason, codes: [] }, report);

    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `turnstile verification failed: ${reason}`,
      }),
      { surface: "turnstile", reason },
    );
  });

  it.each<TurnstileVerdict>([
    { ok: true },
    { ok: false, reason: "missing-token", codes: [] },
    { ok: false, reason: "rejected", codes: ["timeout-or-duplicate"] },
  ])("stays quiet about a visitor's own refusal: %o", (verdict) => {
    const report = vi.fn();

    reportIfOurs(verdict, report);

    expect(report).not.toHaveBeenCalled();
  });
});

describe("against the deployed configuration", () => {
  const ORIGINAL_SECRET: unknown = env.TURNSTILE_SECRET_KEY;
  const ORIGINAL_SITE_KEY: unknown = env.TURNSTILE_SITE_KEY;
  const ORIGINAL_VERIFY_ORIGIN: unknown = env.TURNSTILE_VERIFY_ORIGIN;

  afterEach(() => {
    Reflect.set(env, "TURNSTILE_SECRET_KEY", ORIGINAL_SECRET);
    Reflect.set(env, "TURNSTILE_SITE_KEY", ORIGINAL_SITE_KEY);
    Reflect.set(env, "TURNSTILE_VERIFY_ORIGIN", ORIGINAL_VERIFY_ORIGIN);
  });

  it("asks Cloudflare when no stand-in is configured", async () => {
    Reflect.set(env, "TURNSTILE_SECRET_KEY", ALWAYS_PASS_SECRET);
    Reflect.deleteProperty(env, "TURNSTILE_VERIFY_ORIGIN");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ success: true, hostname: HOST }));

    await verifyTurnstileToken(attempt("tok", undefined));

    expect(fetchSpy.mock.calls[0]?.[0]).toBe(CLOUDFLARE_SITEVERIFY);
  });

  it("asks Cloudflare with a real secret, whatever stand-in is configured", async () => {
    Reflect.set(env, "TURNSTILE_SECRET_KEY", "deployed-secret");
    Reflect.set(env, "TURNSTILE_VERIFY_ORIGIN", "http://localhost:3900");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ success: true, hostname: HOST }));

    await verifyTurnstileToken(attempt("tok", undefined));

    expect(fetchSpy.mock.calls[0]?.[0]).toBe(CLOUDFLARE_SITEVERIFY);
  });

  it("asks the stand-in e2e configures, under the test secret", async () => {
    Reflect.set(env, "TURNSTILE_SECRET_KEY", ALWAYS_PASS_SECRET);
    Reflect.set(env, "TURNSTILE_VERIFY_ORIGIN", "http://localhost:3900");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ success: true, hostname: HOST }));

    await verifyTurnstileToken(attempt("tok", undefined));

    expect(fetchSpy.mock.calls[0]?.[0]).toBe(
      "http://localhost:3900/turnstile/v0/siteverify",
    );
  });

  it("verifies with the deployed secret", async () => {
    Reflect.set(env, "TURNSTILE_SECRET_KEY", "deployed-secret");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ success: true, hostname: HOST }));

    const verdict = await verifyTurnstileToken(attempt("tok", undefined));

    expect(verdict).toStrictEqual({ ok: true });
    const body = fetchSpy.mock.calls[0]?.[1]?.body;
    expect(body instanceof URLSearchParams && body.get("secret")).toBe(
      "deployed-secret",
    );
  });

  it("refuses, and says so where a person will see it, when the secret is unset", async () => {
    Reflect.deleteProperty(env, "TURNSTILE_SECRET_KEY");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {
      /*
       * Silenced: the disabled Sentry path logs here.
       */
    });

    const verdict = await verifyTurnstileToken(attempt("tok", undefined));

    expect(verdict).toMatchObject({ ok: false, reason: "missing-secret" });
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining("sentry-disabled"),
      { surface: "turnstile", reason: "missing-secret" },
      expect.any(Error),
    );
  });

  it("hands the widget the configured site key", () => {
    Reflect.set(env, "TURNSTILE_SITE_KEY", "1x00000000000000000000AA");

    expect(turnstileSiteKey()).toBe("1x00000000000000000000AA");
  });

  it("has no site key when it is unset or empty", () => {
    Reflect.set(env, "TURNSTILE_SITE_KEY", "");
    expect(turnstileSiteKey()).toBeUndefined();

    Reflect.deleteProperty(env, "TURNSTILE_SITE_KEY");
    expect(turnstileSiteKey()).toBeUndefined();
  });
});
