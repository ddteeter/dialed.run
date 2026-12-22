import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { API_ORIGIN } from "../../src/lib/api-origin";
import {
  apiCallSchema,
  callQueryShape,
} from "../../src/lib/contracts/api-v1/call";
import {
  GARMENT_BRAND_MAX,
  GARMENT_NAME_MAX,
} from "../../src/lib/contracts/garments";
import { apiDeps, serveApi } from "../../src/modules/api";
import { callOf } from "../../src/modules/api/call";
import { CALL_DAYS, callAskSchema } from "../../src/modules/call/ask";
import type { CallTabView } from "../../src/modules/call/screen";
import { signedIn } from "../auth/app-sessions";

/**
 * `GET /v1/call` (design 378 §C): the Call tab's two states on the wire,
 * and what it may be asked.
 */
const line = (text: string) => ({ shown: `[${text}]`, said: text });

const pieceId = "01KD0000000000000000000000";
const coverage = [
  { bandFloorC: 5, label: "41-50°", said: "41 to 50 degrees", verdicts: 3 },
];

function countTab(): Extract<CallTabView, { state: "count" }> {
  return {
    state: "count",
    view: {
      header: { kind: "count", title: "Soon", remaining: 12, noun: "verdicts" },
      pieces: [],
      whyNot: [],
    },
    facts: { whyNots: [] },
    coverage,
    hasVerdicts: true,
  };
}

function callTab(): Extract<CallTabView, { state: "call" }> {
  return {
    state: "call",
    view: {
      header: {
        kind: "call",
        title: line("15 runs in band"),
        body: line("borrowed"),
        verb: "Wear this",
      },
      pieces: [{ pieceId, name: "Tee", line: line("dialed twice") }],
      paragraph: "It is dark.",
      whyNot: [pieceId],
    },
    facts: {
      noForecast: line("over 15 runs"),
      whyNots: [{ pieceId, question: "Why not the vest?", answer: "Warm." }],
    },
    coverage,
    day: "tomorrow",
    at: "06:15",
    usual: "06:00",
    isUtc: true,
    effort: "easy",
    unit: "c",
    reading: { feels: line("Feels 2°"), air: line("Air 5°") },
    runners: { runners: 9, dialed: 7, windowDays: 3 },
  };
}

async function ask(query: string) {
  const { bearer } = await signedIn();
  const response = await serveApi(
    new Request(`${API_ORIGIN}/v1/call${query}`, {
      headers: { authorization: `Bearer ${bearer}` },
    }),
    { ...apiDeps(), keepAlive: vi.fn() },
  );
  const body: unknown = await response.json();
  return { status: response.status, body };
}

describe("the Call on the wire", () => {
  it("is the count below the threshold", () => {
    const wire = {
      data: {
        state: "count",
        title: "Soon",
        remaining: 12,
        noun: "verdicts",
        hasVerdicts: true,
        coverage,
      },
    };
    expect(callOf(countTab())).toStrictEqual(wire);
    expect(apiCallSchema().parse(wire)).toStrictEqual(wire);
  });

  it("is the Call above it, every line the engine's own", () => {
    const wire = callOf(callTab());
    expect(wire).toStrictEqual({
      data: {
        state: "call",
        title: line("15 runs in band"),
        body: line("borrowed"),
        noForecast: line("over 15 runs"),
        verb: "Wear this",
        pieces: [{ pieceId, name: "Tee", line: line("dialed twice") }],
        paragraph: "It is dark.",
        whyNots: [{ pieceId, question: "Why not the vest?", answer: "Warm." }],
        day: "tomorrow",
        at: "06:15",
        usual: "06:00",
        inUtc: true,
        effort: "easy",
        temperatureUnit: "c",
        reading: { feels: line("Feels 2°"), air: line("Air 5°") },
        runners: { matched: 9, dialed: 7, windowDays: 3 },
        coverage,
      },
    });
    expect(apiCallSchema().parse(wire)).toStrictEqual(wire);
  });

  it("names a piece by its brand and name, each at its longest", () => {
    const tab = callTab();
    const name = `${"b".repeat(GARMENT_BRAND_MAX)} ${"n".repeat(GARMENT_NAME_MAX)}`;
    const isNamed = (label: string) =>
      apiCallSchema().safeParse(
        callOf({
          ...tab,
          view: {
            ...tab.view,
            pieces: [{ pieceId, name: label, line: line("dialed twice") }],
          },
        }),
      ).success;
    expect(isNamed(name)).toBe(true);
    expect(isNamed(`${name}n`)).toBe(false);
  });

  it("leaves out the runners when none matched", () => {
    const { data } = callOf({ ...callTab(), runners: undefined });
    expect(data).toMatchObject({ state: "call", runners: undefined });
  });

  it("throws on a header that is the other state's", () => {
    const wrong = new Error("the Call's header is not its state's");
    expect(() => callOf({ ...countTab(), view: callTab().view })).toThrow(
      wrong,
    );
    expect(() => callOf({ ...callTab(), view: countTab().view })).toThrow(
      wrong,
    );
  });
});

describe("GET /v1/call", () => {
  it("answers a new runner the count, with no coverage", async () => {
    expect(await ask("")).toMatchObject({
      status: 200,
      body: {
        data: {
          state: "count",
          remaining: 15,
          hasVerdicts: false,
          coverage: [],
        },
      },
    });
  });

  it("refuses a query it cannot read, where the web drops it", async () => {
    for (const query of ["?day=friday", "?at=06:10", "?effort=hard"]) {
      expect(await ask(query), query).toMatchObject({
        status: 400,
        body: { code: "INVALID_REQUEST" },
      });
    }
  });

  it("takes exactly what the web's Call is asked", () => {
    const query = z.strictObject(callQueryShape());
    expect(query.shape.day.unwrap().options).toStrictEqual([...CALL_DAYS]);
    const times = new Set(["now", "00:00", "06:15", "19:30", "23:45"]);
    for (const at of [...times, "24:00", "06:10", "6:15", "nows", "later"]) {
      expect(query.safeParse({ at }).success, at).toBe(times.has(at));
      expect(callAskSchema.parse({ at }).at === at, at).toBe(times.has(at));
    }
  });
});
