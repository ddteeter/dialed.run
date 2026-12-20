import { afterEach, describe, expect, it, vi } from "vitest";

import { env } from "../../src/env";
import {
  ANSWER_MAX_BYTES,
  handleScreenFromEnv,
  screenHandle,
} from "../../src/modules/account/handles/handle-screen";
import { MODERATION_MODEL } from "../../src/modules/safety/screening";
import { drizzle } from "drizzle-orm/d1";
import { newUlid } from "../../src/lib/ids";
import { Uncounted, claimLimit } from "../../src/modules/ops/limits";

/**
A receipt for a screen the test asks outside any count.
Built on each use, never at module scope, where Stryker would count the
receipt's own code as static (design 283).
*/
function uncounted(): Uncounted<"free"> {
  return new Uncounted("free");
}

/**
 * OpenAI's moderation of a handle at claim time (task 126; owner,
 * 2026-09-27): asked once, and open to the list whenever it cannot answer.
 */
function answering(body: unknown, status = 200) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(Response.json(body, { status })),
  );
}

function reporter() {
  const reports: { error: unknown; context: Record<string, string> }[] = [];
  return {
    reports,
    report: (error: unknown, context: Record<string, string>) => {
      reports.push({ error, context });
    },
  };
}

describe("screenHandle", () => {
  it("spends its receipt: one claim is one call", async () => {
    const fetchImpl = answering({ results: [{ flagged: false }] });
    const claim = await claimLimit(
      drizzle(env.DIALED_CORE),
      "handle-runner",
      newUlid(),
    );
    if (!claim.isAllowed) throw new Error("expected an allowed claim");
    const options = { apiKey: "k", fetchImpl, report: vi.fn() };

    expect(await screenHandle(claim.receipt, "first", options)).toBe("clear");
    await expect(
      screenHandle(claim.receipt, "second", options),
    ).rejects.toThrow("A handle-runner count spent twice");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("asks about the handle as words, with the key, on safety's model", async () => {
    const fetchImpl = answering({ results: [{ flagged: false }] });
    const { report, reports } = reporter();
    expect(
      await screenHandle(uncounted(), "quiet_mile", {
        apiKey: "sk-test",
        fetchImpl,
        report,
      }),
    ).toBe("clear");
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://api.openai.com/v1/moderations");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toStrictEqual({
      authorization: "Bearer sk-test",
      "content-type": "application/json",
    });
    const body = init?.body;
    if (typeof body !== "string")
      throw new TypeError("expected a JSON string body");
    expect(JSON.parse(body)).toStrictEqual({
      model: MODERATION_MODEL,
      input: "quiet mile",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(reports).toStrictEqual([]);
  });

  it("is flagged when any result is", async () => {
    const fetchImpl = answering({
      results: [{ flagged: false }, { flagged: true }],
    });
    expect(
      await screenHandle(uncounted(), "x", {
        apiKey: "k",
        fetchImpl,
        report: vi.fn(),
      }),
    ).toBe("flagged");
  });

  it("is unknown, without a call or a report, when there is no key", async () => {
    const fetchImpl = answering({ results: [{ flagged: true }] });
    const report = vi.fn();
    for (const apiKey of [undefined, ""]) {
      expect(
        await screenHandle(uncounted(), "x", { apiKey, fetchImpl, report }),
      ).toBe("unknown");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it.each([
    ["an error status", answering({ results: [{ flagged: true }] }, 500)],
    ["an answer that does not parse", answering({ results: [{}] })],
    ["an answer with no results", answering({ results: [] })],
    [
      "a call that throws",
      vi.fn<typeof fetch>(() => Promise.reject(new Error("timeout"))),
    ],
  ])(
    "fails open to the list on %s, and reports it without the handle",
    async (_, fetchImpl) => {
      const { report, reports } = reporter();
      expect(
        await screenHandle(uncounted(), "secret_handle", {
          apiKey: "k",
          fetchImpl,
          report,
        }),
      ).toBe("unknown");
      expect(reports).toHaveLength(1);
      expect(reports[0]?.context).toStrictEqual({ surface: "handle-screen" });
      expect(JSON.stringify(reports)).not.toContain("secret_handle");
    },
  );

  it("names the status it was refused with", async () => {
    const { report, reports } = reporter();
    await screenHandle(uncounted(), "x", {
      apiKey: "k",
      fetchImpl: answering({}, 503),
      report,
    });
    expect(reports[0]?.error).toMatchObject({ message: "moderation 503" });
  });
});

describe("handleScreenFromEnv", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("screens against the deployment's key", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ results: [{ flagged: true }] }));
    const report = vi.fn();
    expect(await handleScreenFromEnv(report)(uncounted(), "anything")).toBe(
      "flagged",
    );
    const init = fetchSpy.mock.calls[0]?.[1];
    expect(init?.headers).toMatchObject({
      authorization: `Bearer ${String(env.OPENAI_API_KEY)}`,
    });
    expect(report).not.toHaveBeenCalled();
  });

  it("reports through the reporter it was given", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
    const report = vi.fn();
    expect(await handleScreenFromEnv(report)(uncounted(), "anything")).toBe(
      "unknown",
    );
    expect(report).toHaveBeenCalledTimes(1);
  });
});

describe("the answer's size", () => {
  it("reads 64 verdicts, and an answer with more is no answer", async () => {
    const clear = Array.from({ length: 63 }, () => ({ flagged: false }));
    const most = { results: [...clear, { flagged: true }] };
    expect(
      await screenHandle(uncounted(), "x", {
        apiKey: "k",
        fetchImpl: answering(most),
        report: vi.fn(),
      }),
    ).toBe("flagged");
    const more = { results: [{ flagged: false }, ...most.results] };
    expect(
      await screenHandle(uncounted(), "x", {
        apiKey: "k",
        fetchImpl: answering(more),
        report: vi.fn(),
      }),
    ).toBe("unknown");
  });
});

/**
A flagged answer, padded with spaces to this many bytes.
*/
function answerOf(bytes: number) {
  const body = JSON.stringify({ results: [{ flagged: true }] });
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(body.padEnd(bytes, " "))),
  );
}

/**
A fetch whose answer's body never ends.
*/
function answeringWithoutEnd() {
  const spaces = new TextEncoder().encode(" ".repeat(65_536));
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(spaces);
    },
  });
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(endless)));
}

describe("the answer's body", () => {
  it("is not read past its limit: a body that never ends fails open", async () => {
    const { report, reports } = reporter();
    expect(
      await screenHandle(uncounted(), "x", {
        apiKey: "k",
        fetchImpl: answeringWithoutEnd(),
        report,
      }),
    ).toBe("unknown");
    expect(reports).toHaveLength(1);
  });

  it("is read up to its limit, and no further", async () => {
    const { report, reports } = reporter();
    expect(
      await screenHandle(uncounted(), "x", {
        apiKey: "k",
        fetchImpl: answerOf(ANSWER_MAX_BYTES),
        report,
      }),
    ).toBe("flagged");
    expect(reports).toStrictEqual([]);

    expect(
      await screenHandle(uncounted(), "x", {
        apiKey: "k",
        fetchImpl: answerOf(ANSWER_MAX_BYTES + 1),
        report,
      }),
    ).toBe("unknown");
    expect(reports.map(({ error }) => String(error))).toStrictEqual([
      `Error: moderation answer exceeded ${String(ANSWER_MAX_BYTES)} bytes`,
    ]);
  });
});
