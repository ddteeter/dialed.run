import { describe, expect, it } from "vitest";

import { RUN_METERS_MAX, RUN_SECONDS_MAX } from "../../src/lib/contracts";
import { PROVIDER_ID_MAX } from "../../src/lib/sized";
import { MAX_IMPORT_BYTES } from "../../src/modules/runs/upload-limits";
import {
  ACTIVITIES_MAX,
  GARMIN_PERSONAL_ORIGIN,
  GarminUnavailable,
  LIST_MAX_BYTES,
  MAX_DOWNLOAD_BYTES,
  TOKEN_MAX_BYTES,
  createGarminApi,
} from "../../src/modules/runs/garmin/api";
import { urlOf } from "./request-url";
import { zipOf } from "./zip-file";

/**
 * The Personal API client against a stubbed `fetch`. Every payload here is
 * synthetic, shaped like the spike's answers (plan 160); nothing recorded
 * from a real account is committed.
 */

const ORIGIN = "https://garmin.test";
const TOKEN = "aaa.bbb.ccc";

interface Call {
  url: string;
  method: string;
  authorization: string | null;
  signal: AbortSignal | null | undefined;
}

function stubFetch(
  answers: Record<string, () => Response | Promise<Response>>,
): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = urlOf(input).href;
    calls.push({
      url,
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("Authorization"),
      signal: init?.signal,
    });
    const path = new URL(url).pathname;
    const answer = Object.entries(answers).find(([prefix]) =>
      path.startsWith(prefix),
    );
    return answer === undefined
      ? new Response("no stub", { status: 599 })
      : answer[1]();
  };
  return { fetchImpl, calls };
}

const tokenAnswer = () => new Response(`${TOKEN}\n`);

const summary = (overrides: Record<string, unknown> = {}) => ({
  activityId: 20_123_456_789,
  activityName: "Synthetic Run",
  startTimeGMT: "2026-10-23 12:34:56",
  distance: 7012.5,
  duration: 2400.4,
  averageHR: 140,
  ...overrides,
});

async function unavailable(
  promise: Promise<unknown>,
): Promise<GarminUnavailable> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GarminUnavailable) return error;
    throw error;
  }
  throw new Error("expected GarminUnavailable");
}

describe("recentRuns", () => {
  it("asks for running with the key's token and reads what the picker needs", async () => {
    const { fetchImpl, calls } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/activitylist-service": () => Response.json([summary()]),
    });
    const api = createGarminApi("the-key", ORIGIN, fetchImpl);

    expect(await api.recentRuns(10)).toEqual({
      runs: [
        {
          activityId: "20123456789",
          startedAt: Date.UTC(2026, 9, 23, 12, 34, 56) / 1000,
          distanceM: 7012.5,
          durationS: 2400,
        },
      ],
      dropped: 0,
    });

    expect(calls[0]).toMatchObject({
      url: `${ORIGIN}/personalapitoken-service/personal-api/personal-api-key/token`,
      method: "POST",
      authorization: "ApiKey the-key",
    });
    const list = new URL(calls[1]?.url ?? "");
    expect(list.pathname).toBe(
      "/activitylist-service/activities/search/activities",
    );
    expect(Object.fromEntries(list.searchParams)).toEqual({
      start: "0",
      limit: "10",
      activityType: "running",
    });
    expect(calls[1]?.authorization).toBe(`Bearer ${TOKEN}`);
    for (const call of calls) expect(call.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(["Op4que_~+/-.token==", "x"])(
    "sends the token %s as it came: its form is Garmin's business",
    async (token) => {
      const { fetchImpl, calls } = stubFetch({
        "/personalapitoken-service": () => new Response(token),
        "/activitylist-service": () => Response.json([]),
      });
      await createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10);
      expect(calls[1]?.authorization).toBe(`Bearer ${token}`);
    },
  );

  it("calls Garmin's own origin by default", async () => {
    const { fetchImpl, calls } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/activitylist-service": () => Response.json([]),
    });
    await createGarminApi("key", undefined, fetchImpl).recentRuns(10);
    expect(calls[0]?.url.startsWith(`${GARMIN_PERSONAL_ORIGIN}/`)).toBe(true);
  });

  it.each([
    [
      "the token is refused",
      { "/personalapitoken-service": () => new Response("", { status: 401 }) },
      "token: HTTP 401",
    ],
    [
      "the token is not a token",
      { "/personalapitoken-service": () => new Response("<html>") },
      "token: not a token",
    ],
    [
      "the token has something before it",
      { "/personalapitoken-service": () => new Response("x aaa.bbb.ccc") },
      "token: not a token",
    ],
    [
      "the token has something after it",
      { "/personalapitoken-service": () => new Response("aaa.bbb.ccc <p>") },
      "token: not a token",
    ],
    [
      "the token has padding mid-way",
      { "/personalapitoken-service": () => new Response("aaa=bbb") },
      "token: not a token",
    ],
    [
      "a start time has something before it",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () =>
          Response.json([summary({ startTimeGMT: "x2026-10-23 12:34:56" })]),
      },
      "list: unexpected shape",
    ],
    [
      "a start time has something after it",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () =>
          Response.json([summary({ startTimeGMT: "2026-10-23 12:34:56Z" })]),
      },
      "list: unexpected shape",
    ],
    [
      "a start time's year is short",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () =>
          Response.json([summary({ startTimeGMT: "26-10-23 12:34:56" })]),
      },
      "list: unexpected shape",
    ],
    [
      "a start time's seconds are short",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () =>
          Response.json([summary({ startTimeGMT: "2026-10-23 12:34:5" })]),
      },
      "list: unexpected shape",
    ],
    [
      "the list fails",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () => new Response("", { status: 503 }),
      },
      "list: HTTP 503",
    ],
    [
      "the list is not JSON",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () => new Response("nope"),
      },
      "list: not JSON",
    ],
    [
      "the list has another shape",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () => Response.json({ activities: [] }),
      },
      "list: unexpected shape",
    ],
    [
      "a summary has no start time",
      {
        "/personalapitoken-service": tokenAnswer,
        "/activitylist-service": () =>
          Response.json([summary({ startTimeGMT: "2026-10-23T12:34:56Z" })]),
      },
      "list: unexpected shape",
    ],
  ] as const)("is unavailable when %s", async (_, answers, reason) => {
    const { fetchImpl } = stubFetch(answers);
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10),
    );
    expect(failure.reason).toBe(reason);
    expect(failure.message).toBe("Garmin didn't answer.");
    expect(failure.name).toBe("GarminUnavailable");
  });

  it("is unavailable when Garmin cannot be reached, and keeps no token in the reason", async () => {
    const fetchImpl: typeof fetch = () =>
      Promise.reject(new TypeError("network"));
    const failure = await unavailable(
      createGarminApi("secret-key", ORIGIN, fetchImpl).recentRuns(10),
    );
    expect(failure.reason).toBe("token: unreachable");
    expect(failure.cause).toBeInstanceOf(TypeError);
    expect(failure.reason).not.toContain("secret-key");
  });
});

/**
A body that never ends, and how many chunks of it were asked for.
*/
function endless(chunk: Uint8Array): {
  answer: () => Response;
  pulls: { count: number };
} {
  const pulls = { count: 0 };
  const answer = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull: (controller) => {
          pulls.count += 1;
          controller.enqueue(chunk);
        },
      }),
    );
  return { answer, pulls };
}

const listOf = (answer: () => Response) => ({
  "/personalapitoken-service": tokenAnswer,
  "/activitylist-service": answer,
});

const padded = (bytes: number) => () =>
  new Response(`[]${" ".repeat(bytes - 2)}`);

const read = async (summaries: readonly unknown[]) => {
  const { fetchImpl } = stubFetch(listOf(() => Response.json(summaries)));
  return createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10);
};

const runs = (count: number) => Array.from({ length: count }, () => summary());

describe("how much of an answer is read", () => {
  it("takes a token as long as its limit, and reads no further", async () => {
    const longest = "a".repeat(TOKEN_MAX_BYTES);
    const { fetchImpl, calls } = stubFetch({
      "/personalapitoken-service": () => new Response(longest),
      "/activitylist-service": () => Response.json([]),
    });
    await createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10);
    expect(calls[1]?.authorization).toBe(`Bearer ${longest}`);

    const over = stubFetch({
      "/personalapitoken-service": () => new Response(`${longest}a`),
    });
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, over.fetchImpl).recentRuns(10),
    );
    expect(failure.reason).toBe(
      `token: exceeded ${String(TOKEN_MAX_BYTES)} bytes`,
    );
  });

  it("stops reading a token that never ends", async () => {
    const kilobyte = new TextEncoder().encode("a".repeat(1024));
    const { answer, pulls } = endless(kilobyte);
    const { fetchImpl } = stubFetch({ "/personalapitoken-service": answer });

    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10),
    );

    expect(failure.reason).toBe(
      `token: exceeded ${String(TOKEN_MAX_BYTES)} bytes`,
    );
    const over = TOKEN_MAX_BYTES / kilobyte.byteLength + 1;
    expect(pulls.count).toBeGreaterThanOrEqual(over);
    expect(pulls.count).toBeLessThanOrEqual(over + 2);
  });

  it("takes a list as long as its limit, and reads no further", async () => {
    const { fetchImpl } = stubFetch(listOf(padded(LIST_MAX_BYTES)));
    expect(
      await createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10),
    ).toStrictEqual({ runs: [], dropped: 0 });

    const over = stubFetch(listOf(padded(LIST_MAX_BYTES + 1)));
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, over.fetchImpl).recentRuns(10),
    );
    expect(failure.reason).toBe(
      `list: exceeded ${String(LIST_MAX_BYTES)} bytes`,
    );
  });

  it("stops reading a list that never ends", async () => {
    const megabyte = new Uint8Array(1024 * 1024).fill(32);
    const { answer, pulls } = endless(megabyte);
    const { fetchImpl } = stubFetch(listOf(answer));

    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10),
    );

    expect(failure.reason).toBe(
      `list: exceeded ${String(LIST_MAX_BYTES)} bytes`,
    );
    const over = LIST_MAX_BYTES / megabyte.byteLength + 1;
    expect(pulls.count).toBeGreaterThanOrEqual(over);
    expect(pulls.count).toBeLessThanOrEqual(over + 2);
  });
});

describe("what a run in the list may be", () => {
  it("takes the largest id, the longest and the farthest run", async () => {
    expect(
      await read([
        summary({
          activityId: PROVIDER_ID_MAX,
          distance: RUN_METERS_MAX,
          duration: RUN_SECONDS_MAX,
        }),
      ]),
    ).toMatchObject({
      runs: [
        {
          activityId: String(PROVIDER_ID_MAX),
          distanceM: RUN_METERS_MAX,
          durationS: RUN_SECONDS_MAX,
        },
      ],
      dropped: 0,
    });
  });

  it.each([
    ["an id", { activityId: PROVIDER_ID_MAX + 1 }],
    ["a distance", { distance: RUN_METERS_MAX + 0.5 }],
    ["a duration", { duration: RUN_SECONDS_MAX + 0.5 }],
  ])("is unavailable when %s is past its limit", async (_, overrides) => {
    const failure = await unavailable(read([summary(overrides)]));
    expect(failure.reason).toBe("list: unexpected shape");
  });

  it.each([
    ["an id", { activityId: PROVIDER_ID_MAX + 1 }],
    ["a distance", { distance: RUN_METERS_MAX + 0.5 }],
    ["a duration", { duration: RUN_SECONDS_MAX + 0.5 }],
    ["a start time", { startTimeGMT: "2026-10-23T12:34:56Z" }],
  ])(
    "leaves out a run whose %s is not one of ours, lists the rest and counts it",
    async (_, overrides) => {
      const listed = await read([
        summary({ activityId: 1 }),
        summary(overrides),
        summary({ activityId: 2 }),
      ]);
      expect(listed.runs.map((run) => run.activityId)).toStrictEqual([
        "1",
        "2",
      ]);
      expect(listed.dropped).toBe(1);
    },
  );

  it("takes as many runs as its limit, and no more", async () => {
    const longest = await read(runs(ACTIVITIES_MAX));
    expect(longest.runs).toHaveLength(ACTIVITIES_MAX);
    const failure = await unavailable(read(runs(ACTIVITIES_MAX + 1)));
    expect(failure.reason).toBe("list: unexpected shape");
  });
});

describe("what a refusal keeps for Sentry", () => {
  it.each([
    ["the list is not JSON", () => new Response("nope"), SyntaxError],
    ["the list has another shape", () => Response.json({}), Error],
  ] as const)("keeps the cause when %s", async (_, list, kind) => {
    const { fetchImpl } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/activitylist-service": list,
    });
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).recentRuns(10),
    );
    expect(failure.cause).toBeInstanceOf(kind);
  });

  it("keeps the cause when the download is not one file", async () => {
    const { fetchImpl } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": () => new Response("not a zip"),
    });
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).fitFile("1"),
    );
    expect(failure.cause).toHaveProperty("name", "UnzipError");
  });
});

describe("fitFile", () => {
  it("stops reading a download past its cap (SA-L17)", async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const pulls = { count: 0 };
    const endless = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (controller) => {
            pulls.count += 1;
            controller.enqueue(megabyte);
          },
        }),
      );
    const { fetchImpl } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": endless,
    });

    const error = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).fitFile("1"),
    );

    expect(error.reason).toBe("download: not one file");
    expect(error.cause).toStrictEqual(
      new Error(`download exceeded ${String(MAX_DOWNLOAD_BYTES)} bytes`),
    );
    // The chunk that went over is the last one read (allowing the stream's
    // own read-ahead of one).
    const over = Math.floor(MAX_DOWNLOAD_BYTES / megabyte.byteLength) + 1;
    expect(pulls.count).toBeGreaterThanOrEqual(over);
    expect(pulls.count).toBeLessThanOrEqual(over + 2);
  });

  it("refuses a download that declares more than its cap, unread", async () => {
    const { fetchImpl } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": () =>
        new Response("x", {
          headers: { "content-length": String(MAX_DOWNLOAD_BYTES + 1) },
        }),
    });

    const error = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).fitFile("1"),
    );

    expect(error.cause).toStrictEqual(
      new Error(`download declares ${String(MAX_DOWNLOAD_BYTES + 1)} bytes`),
    );
  });

  it("reads a zip of the largest file the upload takes", () => {
    expect(MAX_DOWNLOAD_BYTES).toBe(MAX_IMPORT_BYTES + 1024 * 1024);
  });

  const FIT = new TextEncoder().encode(
    "synthetic fit bytes ".repeat(10),
  ).buffer;

  it("downloads the activity and returns the file inside the zip", async () => {
    const zip = await zipOf(FIT);
    const { fetchImpl, calls } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": () => new Response(zip),
    });

    const bytes = await createGarminApi("key", ORIGIN, fetchImpl).fitFile(
      "20123456789",
    );

    expect([...new Uint8Array(bytes)]).toEqual([...new Uint8Array(FIT)]);
    expect(calls[1]?.url).toBe(
      `${ORIGIN}/download-service/files/activity/20123456789`,
    );
    expect(calls[1]?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("keeps the activity id inside its path segment", async () => {
    const { fetchImpl, calls } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": async () => new Response(await zipOf(FIT)),
    });
    await createGarminApi("key", ORIGIN, fetchImpl).fitFile("1/../x");
    expect(calls[1]?.url).toBe(
      `${ORIGIN}/download-service/files/activity/1%2F..%2Fx`,
    );
  });

  it("is unavailable when the download is not one file", async () => {
    const { fetchImpl } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": () => new Response("not a zip"),
    });
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).fitFile("1"),
    );
    expect(failure.reason).toBe("download: not one file");
  });

  it("is unavailable when the download fails", async () => {
    const { fetchImpl } = stubFetch({
      "/personalapitoken-service": tokenAnswer,
      "/download-service": () => new Response("", { status: 404 }),
    });
    const failure = await unavailable(
      createGarminApi("key", ORIGIN, fetchImpl).fitFile("1"),
    );
    expect(failure.reason).toBe("download: HTTP 404");
  });
});
