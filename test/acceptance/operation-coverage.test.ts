import { describe, expect, it } from "vitest";

import { runAt } from "../../acceptance/drivers/api";
import type { HttpCaller } from "../../acceptance/drivers/http";
import {
  inProcess,
  type Transport,
} from "../../acceptance/drivers/http/transport";
import { registryOf, specsFor } from "../../acceptance/dsl";
import {
  HTTP_CALLERS,
  httpDriverAs,
} from "../../acceptance/hosts/http/callers";
import {
  type NotCovered,
  operationsNotCovered,
} from "../../acceptance/operations-not-covered";
import { matchOperation } from "../../src/modules/api/match";
import { operations } from "../../src/modules/api/operation-table";

/**
 * Every `/v1` operation is asked by an acceptance spec over HTTP, or is
 * named with a reason (design 395, API-06b). The specs are run here as
 * their hosts run them, on a transport that notes each operation that
 * answered one: what a spec says it covers is never taken on trust. A
 * refusal covers nothing, and neither does the sign-in a new runner is
 * set up with.
 */
const specDefaults = import.meta.glob("../../acceptance/specs/**/*.accept.ts", {
  eager: true,
  import: "default",
});
const hostPaths = Object.keys(
  import.meta.glob("../../acceptance/hosts/http/*.host.ts", { query: "?raw" }),
);

const REASON_MIN = 20;

/**
Notes in `asked` each operation that answers a request with a success.
*/
function noting(transport: Transport, asked: Set<string>): Transport {
  return async (request) => {
    const { pathname } = new URL(request.url);
    const match = matchOperation(pathname, request.method, operations());
    const response = await transport(request);
    if (match.found === "row" && response.ok) asked.add(match.operation.id);
    return response;
  };
}

function reasonOf(why: NotCovered): string {
  return "fixed" in why ? why.fixed : why.waits;
}

/**
What is wrong between the operations there are, those asked, and those named with a reason.
*/
function problemsOf(
  ids: readonly string[],
  asked: ReadonlySet<string>,
  notCovered: Readonly<Record<string, NotCovered>>,
): readonly string[] {
  const named = new Set(Object.keys(notCovered));
  return [
    ...ids
      .filter((id) => !asked.has(id) && !named.has(id))
      .map((id) => `${id}: no spec asks it, and no row says why`),
    ...[...named]
      .filter((id) => !ids.includes(id))
      .map((id) => `${id}: a row names no operation`),
    ...[...named]
      .filter((id) => asked.has(id))
      .map((id) => `${id}: a spec asks it, so its row goes`),
    ...Object.entries(notCovered)
      .filter(([, why]) => reasonOf(why).length < REASON_MIN)
      .map(([id]) => `${id}: its row gives no reason`),
  ];
}

function specsOf(feature: string) {
  const inFeature = Object.entries(specDefaults).filter(([path]) =>
    path.includes(`/specs/${feature}/`),
  );
  return specsFor(registryOf(Object.fromEntries(inFeature)), "api");
}

const runs = Object.entries(HTTP_CALLERS).flatMap(([feature, callers]) =>
  callers.flatMap((caller: HttpCaller) =>
    specsOf(feature).map((each) => ({ each, caller })),
  ),
);

describe("the operations the HTTP driver's specs ask", () => {
  // The specs run inside the test, never in a hook. What runs outside a test
  // is in no test's coverage, so Stryker reruns the whole suite for each
  // mutant in all the code they reach (#2217).
  it("are every operation but those named with a reason", async () => {
    const asked = new Set<string>();
    const transport = noting(inProcess, asked);
    for (const [index, { each, caller }] of runs.entries()) {
      await runAt(each, index, httpDriverAs(caller, transport));
    }

    expect(
      problemsOf(
        operations().map(({ id }) => id),
        asked,
        operationsNotCovered,
      ),
    ).toStrictEqual([]);
  });

  it("are asked by the features with a host, and no others", () => {
    const hosted = hostPaths.map((path) =>
      path.slice(path.lastIndexOf("/") + 1, -".host.ts".length),
    );

    expect(hosted.toSorted((a, b) => a.localeCompare(b))).toStrictEqual(
      Object.keys(HTTP_CALLERS).toSorted((a, b) => a.localeCompare(b)),
    );
  });
});

describe("the coverage check", () => {
  const WHY: NotCovered = { waits: "a step the DSL does not have", issue: 1 };

  it("passes an operation asked, and one named with a reason", () => {
    expect(
      problemsOf(["meta", "runs"], new Set(["runs"]), { meta: WHY }),
    ).toStrictEqual([]);
  });

  it("fails an operation no spec asks and no row names", () => {
    expect(problemsOf(["meta", "runs"], new Set(["runs"]), {})).toStrictEqual([
      "meta: no spec asks it, and no row says why",
    ]);
  });

  it("fails a row for an operation there is not, or one a spec asks", () => {
    expect(
      problemsOf(["runs"], new Set(["runs"]), { runs: WHY, gone: WHY }),
    ).toStrictEqual([
      "gone: a row names no operation",
      "runs: a spec asks it, so its row goes",
    ]);
  });

  it("fails a row with no reason to speak of", () => {
    expect(
      problemsOf(["meta", "call"], new Set(), {
        meta: { fixed: "always" },
        call: { waits: "later", issue: 1 },
      }),
    ).toStrictEqual([
      "meta: its row gives no reason",
      "call: its row gives no reason",
    ]);
  });
});

describe("the noting transport", () => {
  it("notes an operation that answered, and not a refusal or an unknown path", async () => {
    const asked = new Set<string>();
    const transport = noting(inProcess, asked);
    const ask = (path: string) =>
      transport(new Request(`https://api.dialed.run${path}`));

    const statuses = [
      await ask("/v1/meta"),
      await ask("/v1/session"),
      await ask("/v1/nowhere"),
    ].map(({ status }) => status);

    expect(statuses).toStrictEqual([200, 401, 404]);
    expect([...asked]).toStrictEqual(["meta"]);
  });
});
