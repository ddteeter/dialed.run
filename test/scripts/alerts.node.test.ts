import { validRange } from "semver";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  ageDays,
  dependabotWhere,
  draftFor,
  formatReport,
  parseCodeScanningAlerts,
  parseDependabotAlerts,
  parseDraftsPage,
  planRun,
  semverRange,
  triageCodeScanning,
  triageDependabot,
  windowDays,
  zoneOf,
} from "../../scripts/alerts/core";
import type {
  CodeScanningAlert,
  DependabotAlert,
  Draft,
  Triage,
} from "../../scripts/alerts/core";
import {
  copiesOf,
  dependentsOf,
  doesAdmit,
  nameAt,
  parseLockfile,
  resolveFrom,
} from "../../scripts/alerts/lockfile";

// GitHub answers with JSON null; this is one, made the way JSON makes it.
const NOTHING = z.null().parse(JSON.parse("null"));

// Every package, rule, path and number below is invented (design 317): a
// fixture copied from a real open alert would publish it.

const lock = parseLockfile({
  packages: {
    "": { dependencies: { "app-lib": "^2.0.0", "loose-dep": "^1.0.0" } },
    "node_modules/app-lib": {
      version: "2.1.0",
      dependencies: { "tiny-net": "1.4.0" },
    },
    "node_modules/loose-dep": {
      version: "1.2.0",
      dependencies: { "tiny-net": "^1.4.0" },
    },
    "node_modules/tiny-net": { version: "1.4.0" },
    "node_modules/@scope/tool": {
      version: "3.0.0",
      optionalDependencies: { "tiny-net": "~1.3.0" },
    },
    "node_modules/@scope/tool/node_modules/tiny-net": { version: "1.3.2" },
    "node_modules/peer-user": {
      version: "0.1.0",
      peerDependencies: { "absent-peer": "*" },
    },
  },
});

describe("the lockfile reader", () => {
  it("names the package at an install path", () => {
    expect(nameAt("")).toBe("");
    expect(nameAt("node_modules/tiny-net")).toBe("tiny-net");
    expect(nameAt("node_modules/@scope/tool/node_modules/tiny-net")).toBe(
      "tiny-net",
    );
    expect(nameAt("node_modules/@scope/tool")).toBe("@scope/tool");
  });

  it("resolves a package's own nested copy before the hoisted one", () => {
    expect(resolveFrom(lock, "node_modules/@scope/tool", "tiny-net")).toBe(
      "node_modules/@scope/tool/node_modules/tiny-net",
    );
    expect(resolveFrom(lock, "node_modules/app-lib", "tiny-net")).toBe(
      "node_modules/tiny-net",
    );
    expect(resolveFrom(lock, "", "app-lib")).toBe("node_modules/app-lib");
    expect(
      resolveFrom(lock, "node_modules/peer-user", "absent-peer"),
    ).toBeUndefined();
  });

  it("walks out through each enclosing node_modules", () => {
    const deep = parseLockfile({
      packages: {
        "node_modules/a": { version: "1.0.0" },
        "node_modules/a/node_modules/b": { version: "1.0.0" },
        "node_modules/a/node_modules/b/node_modules/c": { version: "1.0.0" },
        "node_modules/x": { version: "1.0.0" },
      },
    });
    expect(
      resolveFrom(deep, "node_modules/a/node_modules/b/node_modules/c", "b"),
    ).toBe("node_modules/a/node_modules/b");
    expect(
      resolveFrom(deep, "node_modules/a/node_modules/b/node_modules/c", "x"),
    ).toBe("node_modules/x");
  });

  it("finds every copy of a package", () => {
    expect(copiesOf(lock, "tiny-net")).toEqual([
      "node_modules/tiny-net",
      "node_modules/@scope/tool/node_modules/tiny-net",
    ]);
  });

  it("finds the dependents that resolve to a copy, with their ranges", () => {
    expect(dependentsOf(lock, "node_modules/tiny-net")).toEqual([
      {
        path: "node_modules/app-lib",
        name: "app-lib",
        version: "2.1.0",
        range: "1.4.0",
      },
      {
        path: "node_modules/loose-dep",
        name: "loose-dep",
        version: "1.2.0",
        range: "^1.4.0",
      },
    ]);
    expect(
      dependentsOf(lock, "node_modules/@scope/tool/node_modules/tiny-net"),
    ).toEqual([
      {
        path: "node_modules/@scope/tool",
        name: "@scope/tool",
        version: "3.0.0",
        range: "~1.3.0",
      },
    ]);
  });

  it("names the root project package.json, with no version", () => {
    expect(dependentsOf(lock, "node_modules/app-lib")).toEqual([
      { path: "", name: "package.json", version: "", range: "^2.0.0" },
    ]);
  });

  it("reads a peer dependency's range", () => {
    const peers = parseLockfile({
      packages: {
        "node_modules/host": {
          version: "1.0.0",
          peerDependencies: { plugin: "^5.0.0" },
        },
        "node_modules/plugin": { version: "5.1.0" },
      },
    });
    expect(dependentsOf(peers, "node_modules/plugin")).toEqual([
      {
        path: "node_modules/host",
        name: "host",
        version: "1.0.0",
        range: "^5.0.0",
      },
    ]);
  });

  it("compares a version with a range, and an unreadable range takes nothing", () => {
    expect(doesAdmit("1.4.0", "1.4.0")).toBe(true);
    expect(doesAdmit("1.4.0", "1.4.1")).toBe(false);
    expect(doesAdmit("^1.4.0", "1.9.0")).toBe(true);
    expect(doesAdmit("npm:other@^1.0.0", "1.0.0")).toBe(false);
  });

  it("refuses a lockfile without packages", () => {
    expect(() => parseLockfile({ lockfileVersion: 3 })).toThrow();
  });
});

function dependabot(
  overrides: {
    number?: number;
    name?: string;
    scope?: "development" | "runtime" | null;
    severity?: string;
    range?: string;
    patched?: string | null;
    createdAt?: string;
  } = {},
): DependabotAlert {
  const patched = overrides.patched === undefined ? "1.4.1" : overrides.patched;
  return {
    number: overrides.number ?? 7,
    html_url: `https://example.test/dependabot/${String(overrides.number ?? 7)}`,
    created_at: overrides.createdAt ?? "2026-11-01T12:00:00Z",
    dependency: {
      package: { name: overrides.name ?? "tiny-net" },
      scope: overrides.scope === undefined ? "development" : overrides.scope,
    },
    security_advisory: {
      severity: overrides.severity ?? "high",
      summary: "an invented advisory",
    },
    security_vulnerability: {
      vulnerable_version_range: overrides.range ?? ">= 1.0.0, < 1.4.1",
      first_patched_version:
        patched === NOTHING ? NOTHING : { identifier: patched },
    },
  };
}

function codeScanning(
  overrides: {
    number?: number;
    path?: string;
    level?: string | null;
    severity?: string | null;
  } = {},
): CodeScanningAlert {
  return {
    number: overrides.number ?? 3,
    html_url: `https://example.test/codeql/${String(overrides.number ?? 3)}`,
    created_at: "2026-11-01T12:00:00Z",
    rule: {
      id: "js/invented-rule",
      severity:
        overrides.severity === undefined ? "warning" : overrides.severity,
      security_severity_level:
        overrides.level === undefined ? "high" : overrides.level,
    },
    most_recent_instance: {
      location: { path: overrides.path ?? "src/a/b.ts", start_line: 12 },
    },
  };
}

describe("parsing the alert lists", () => {
  it("reads GitHub's range with semver", () => {
    expect(semverRange(">= 7.0.0, < 7.30.1")).toBe(">= 7.0.0 < 7.30.1");
    expect(semverRange("<= 0.24.2")).toBe("<= 0.24.2");
  });

  it("writes a range semver itself accepts", () => {
    expect(validRange(semverRange(">= 7.0.0, < 7.30.1"))).toBe(
      ">=7.0.0 <7.30.1",
    );
  });

  it("flattens --slurp's pages", () => {
    const pages = [[dependabot({ number: 1 })], [dependabot({ number: 2 })]];
    expect(parseDependabotAlerts(pages).map((alert) => alert.number)).toEqual([
      1, 2,
    ]);
    expect(
      parseCodeScanningAlerts([[codeScanning({ number: 4 })], []]).map(
        (alert) => alert.number,
      ),
    ).toEqual([4]);
  });

  it("refuses an alert missing what the classifier reads", () => {
    const broken = { ...dependabot(), security_vulnerability: undefined };
    expect(() => parseDependabotAlerts([[broken]])).toThrow();
    const bare = { ...codeScanning(), most_recent_instance: undefined };
    expect(() => parseCodeScanningAlerts([[bare]])).toThrow();
  });

  it("refuses a single page that was not slurped", () => {
    expect(() => parseDependabotAlerts([dependabot()])).toThrow();
  });
});

describe("why a Dependabot alert is open", () => {
  it("names each dependent whose range refuses the fix, and only those", () => {
    expect(dependabotWhere(dependabot(), lock)).toBe(
      "pinned: app-lib@2.1.0 wants 1.4.0; @scope/tool@3.0.0 wants ~1.3.0 (fixed in 1.4.1)",
    );
  });

  it("is awaiting an update when every dependent already takes the fix", () => {
    const alert = dependabot({ range: ">= 1.4.0, < 1.4.1" });
    const relaxed = parseLockfile({
      packages: {
        "node_modules/loose-dep": {
          version: "1.2.0",
          dependencies: { "tiny-net": "^1.4.0" },
        },
        "node_modules/tiny-net": { version: "1.4.0" },
      },
    });
    expect(dependabotWhere(alert, relaxed)).toBe(
      "awaiting-update: every dependent takes 1.4.1",
    );
  });

  it("looks only at the copies in the vulnerable range", () => {
    const alert = dependabot({ range: ">= 1.4.0, < 1.4.1" });
    expect(dependabotWhere(alert, lock)).toBe(
      "pinned: app-lib@2.1.0 wants 1.4.0 (fixed in 1.4.1)",
    );
  });

  it("says when no installed copy is vulnerable", () => {
    expect(dependabotWhere(dependabot({ range: "< 1.0.0" }), lock)).toBe(
      "not in the lockfile: closes on next scan",
    );
    expect(dependabotWhere(dependabot({ name: "not-here" }), lock)).toBe(
      "not in the lockfile: closes on next scan",
    );
  });

  it("says when there is no patched version", () => {
    expect(dependabotWhere(dependabot({ patched: NOTHING }), lock)).toBe(
      "no patched version yet",
    );
  });
});

describe("triage", () => {
  it("keys, describes and exposes a Dependabot alert by its scope", () => {
    const runtime = triageDependabot(
      "app",
      dependabot({ number: 9, scope: "runtime" }),
      lock,
    );
    expect(runtime).toMatchObject({
      key: "app/dependabot/9",
      url: "https://example.test/dependabot/9",
      openedAt: "2026-11-01T12:00:00Z",
      severity: "high",
      what: "tiny-net (runtime): an invented advisory",
      exposed: true,
    });
    expect(triageDependabot("app", dependabot(), lock).exposed).toBe(false);
    expect(
      triageDependabot("app", dependabot({ scope: NOTHING }), lock).what,
    ).toBe("tiny-net (unknown scope): an invented advisory");
  });

  it("groups alerts held by the same pins, whatever their fix", () => {
    const first = triageDependabot("app", dependabot({ number: 1 }), lock);
    const later = triageDependabot(
      "app",
      dependabot({ number: 2, range: ">= 1.0.0, < 1.4.2", patched: "1.4.2" }),
      lock,
    );
    expect(later.where).toContain("(fixed in 1.4.2)");
    expect(later.group).toBe(first.group);
    const narrower = triageDependabot(
      "app",
      dependabot({ number: 3, range: ">= 1.4.0, < 1.4.1" }),
      lock,
    );
    expect(narrower.group).not.toBe(first.group);
    const otherRepo = triageDependabot("site", dependabot({ number: 1 }), lock);
    expect(otherRepo.group).not.toBe(first.group);
  });

  it("puts a path in its zone", () => {
    expect(zoneOf("src/x.ts")).toBe("shipped");
    expect(zoneOf("test/x.ts")).toBe("test");
    expect(zoneOf("e2e/x.ts")).toBe("test");
    expect(zoneOf("design/x.js")).toBe("archive");
    expect(zoneOf("plan/x.md")).toBe("archive");
    expect(zoneOf("scripts/x.ts")).toBe("tooling");
    expect(zoneOf("playwright.config.ts")).toBe("tooling");
    expect(zoneOf("docs/src/x.ts")).toBe("tooling");
  });

  it("keys, places and exposes a code-scanning alert by its zone", () => {
    expect(triageCodeScanning("app", codeScanning())).toEqual({
      key: "app/codeql/3",
      group: "app/codeql/3",
      url: "https://example.test/codeql/3",
      openedAt: "2026-11-01T12:00:00Z",
      severity: "high",
      what: "js/invented-rule",
      where: "shipped: src/a/b.ts:12",
      exposed: true,
    });
    expect(
      triageCodeScanning("app", codeScanning({ path: "scripts/x.ts" })).exposed,
    ).toBe(false);
  });

  it("falls back from the security level to the rule's severity", () => {
    expect(
      triageCodeScanning("app", codeScanning({ level: NOTHING })).severity,
    ).toBe("warning");
    expect(
      triageCodeScanning(
        "app",
        codeScanning({ level: NOTHING, severity: NOTHING }),
      ).severity,
    ).toBe("unrated");
  });
});

function triage(overrides: Partial<Triage> = {}): Triage {
  return {
    key: "app/dependabot/1",
    url: "https://example.test/1",
    openedAt: "2026-11-01T00:00:00Z",
    severity: "medium",
    what: "tiny-net (development): an invented advisory",
    where: "pinned: app-lib@2.1.0 wants 1.4.0 (fixed in 1.4.1)",
    exposed: false,
    group: "g1",
    ...overrides,
  };
}

describe("windows", () => {
  it("gives an exposed high or critical alert 14 days, any other 30", () => {
    expect(windowDays(triage({ exposed: true, severity: "high" }))).toBe(14);
    expect(windowDays(triage({ exposed: true, severity: "critical" }))).toBe(
      14,
    );
    expect(windowDays(triage({ exposed: true, severity: "medium" }))).toBe(30);
    expect(windowDays(triage({ exposed: false, severity: "high" }))).toBe(30);
    expect(windowDays(triage({ exposed: false, severity: "critical" }))).toBe(
      30,
    );
  });

  it("counts whole days", () => {
    const now = new Date("2026-11-08T00:00:00Z");
    expect(ageDays("2026-11-01T00:00:00Z", now)).toBe(7);
    expect(ageDays("2026-11-01T00:00:01Z", now)).toBe(6);
  });
});

const LAST_PAGE = { hasNextPage: false, endCursor: NOTHING };

function draftsPage(
  nodes: readonly unknown[],
  pageInfo: { hasNextPage: boolean; endCursor: string | null } = LAST_PAGE,
) {
  return { data: { node: { items: { pageInfo, nodes } } } };
}

describe("reading the Project's drafts", () => {
  it("keeps drafts with key lines, with every key and the Done status", () => {
    const page = parseDraftsPage(
      draftsPage([
        {
          status: { name: "Done" },
          content: {
            __typename: "DraftIssue",
            id: "DI_1",
            title: "Alert one",
            body: "alert-key: app/dependabot/1\nalert-key: app/dependabot/2\n\ntext",
          },
        },
        {
          status: NOTHING,
          content: {
            __typename: "DraftIssue",
            id: "DI_2",
            title: "Alert two",
            body: "intro\nalert-key: app/codeql/3",
          },
        },
        {
          status: NOTHING,
          content: {
            __typename: "DraftIssue",
            id: "DI_3",
            title: "unrelated",
            body: "no key; alert-key: inline/not/a-line",
          },
        },
        {
          status: NOTHING,
          content: { __typename: "Issue", body: "alert-key: app/x/1" },
        },
        { status: NOTHING, content: NOTHING },
      ]),
    );
    expect(page.drafts).toEqual([
      {
        id: "DI_1",
        keys: ["app/dependabot/1", "app/dependabot/2"],
        title: "Alert one",
        body: "alert-key: app/dependabot/1\nalert-key: app/dependabot/2\n\ntext",
        done: true,
      },
      {
        id: "DI_2",
        keys: ["app/codeql/3"],
        title: "Alert two",
        body: "intro\nalert-key: app/codeql/3",
        done: false,
      },
    ]);
    expect(page.next).toBeUndefined();
  });

  it("follows the cursor only while there is a next page", () => {
    expect(
      parseDraftsPage(draftsPage([], { hasNextPage: true, endCursor: "c2" }))
        .next,
    ).toBe("c2");
    expect(
      parseDraftsPage(draftsPage([], { hasNextPage: false, endCursor: "c2" }))
        .next,
    ).toBeUndefined();
  });

  it("refuses an answer with no data", () => {
    expect(() => parseDraftsPage({ errors: [{ message: "nope" }] })).toThrow();
  });
});

describe("a draft's text", () => {
  it("carries a key line per alert and the earliest due date", () => {
    const urgent = triage({
      key: "app/dependabot/2",
      exposed: true,
      severity: "high",
      openedAt: "2026-11-10T00:00:00Z",
    });
    const text = draftFor([triage(), urgent]);
    expect(text.title).toBe(
      "Alert app/dependabot/1 and 1 more: tiny-net (development)",
    );
    expect(text.body.split("\n").slice(0, 4)).toEqual([
      "alert-key: app/dependabot/1",
      "alert-key: app/dependabot/2",
      "",
      "Resolve by 2026-11-24.",
    ]);
    expect(text.body).toContain(
      "- medium, opened 2026-11-01: tiny-net (development): an invented advisory\n  pinned: app-lib@2.1.0 wants 1.4.0 (fixed in 1.4.1)\n  https://example.test/1",
    );
    expect(text.body).toContain("Disposition: the coordinator writes it here");
  });

  it("titles a single alert without a count", () => {
    expect(
      draftFor([triage({ key: "app/codeql/3", what: "js/invented-rule" })])
        .title,
    ).toBe("Alert app/codeql/3: js/invented-rule");
  });
});

function draft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: "DI_1",
    keys: ["app/dependabot/1"],
    title: "Alert app/dependabot/1: tiny-net",
    body: "alert-key: app/dependabot/1",
    done: false,
    ...overrides,
  };
}

const NOW = new Date("2026-11-08T00:00:00Z");

describe("what a run writes", () => {
  const fresh = triage({
    key: "app/dependabot/5",
    group: "g5",
    openedAt: "2026-11-02T00:00:00Z",
  });
  const weekOld = triage({ openedAt: "2026-11-01T00:00:00Z" });
  const sameGroup = triage({
    key: "app/dependabot/2",
    openedAt: "2026-11-01T00:00:00Z",
  });

  it("writes nothing in list mode", () => {
    const plan = planRun([fresh, weekOld], [], NOW, "list");
    expect(plan.create).toEqual([]);
    expect(plan.mark).toEqual([]);
    expect(plan.rows.map((row) => row.state)).toEqual([
      "untriaged",
      "untriaged",
    ]);
  });

  it("drafts every untriaged alert at wave start, one draft per group", () => {
    const plan = planRun([fresh, weekOld, sameGroup], [], NOW, "draft");
    expect(plan.create.map((text) => text.title)).toEqual([
      "Alert app/dependabot/5: tiny-net (development)",
      "Alert app/dependabot/1 and 1 more: tiny-net (development)",
    ]);
  });

  it("drafts only alerts open a week in the weekly run", () => {
    const plan = planRun([fresh, weekOld], [], NOW, "sla");
    expect(plan.create.map((text) => text.title)).toEqual([
      "Alert app/dependabot/1: tiny-net (development)",
    ]);
  });

  it("never drafts an alert a draft already names", () => {
    const plan = planRun([weekOld, sameGroup], [draft()], NOW, "draft");
    expect(plan.create.map((text) => text.title)).toEqual([
      "Alert app/dependabot/2: tiny-net (development)",
    ]);
    expect(plan.rows.map((row) => row.state)).toEqual(["triaged", "untriaged"]);
  });

  it("marks a draft once its alert reaches its window, in the weekly run only", () => {
    const due = triage({ openedAt: "2026-10-09T00:00:00Z" });
    const almost = triage({ openedAt: "2026-10-10T00:00:00Z" });
    expect(planRun([almost], [draft()], NOW, "sla").mark).toEqual([]);
    expect(planRun([due], [draft()], NOW, "draft").mark).toEqual([]);
    expect(planRun([due], [draft()], NOW, "sla").mark).toEqual([
      {
        id: "DI_1",
        title: "Alert app/dependabot/1: tiny-net",
        body: "alert-key: app/dependabot/1\n\npast-window: 2026-11-08",
      },
    ]);
    expect(planRun([due], [draft()], NOW, "sla").rows[0]?.state).toBe(
      "past window",
    );
  });

  it("marks a draft once, however many of its alerts are past", () => {
    const both = draft({ keys: ["app/dependabot/1", "app/dependabot/2"] });
    const old = { openedAt: "2026-09-01T00:00:00Z" };
    const plan = planRun(
      [triage(old), triage({ ...old, key: "app/dependabot/2" })],
      [both],
      NOW,
      "sla",
    );
    expect(plan.mark).toHaveLength(1);
    const marked = draft({
      body: "alert-key: app/dependabot/1\n\npast-window: 2026-11-01",
    });
    expect(planRun([triage(old)], [marked], NOW, "sla").mark).toEqual([]);
  });

  it("lists open drafts none of whose alerts is still open", () => {
    const closed = draft({ id: "DI_9", keys: ["app/dependabot/99"] });
    const finished = draft({
      id: "DI_8",
      keys: ["app/dependabot/98"],
      done: true,
    });
    const partly = draft({
      id: "DI_7",
      keys: ["app/dependabot/1", "app/dependabot/97"],
    });
    const plan = planRun([weekOld], [closed, finished, partly], NOW, "list");
    expect(plan.stale.map((stale) => stale.id)).toEqual(["DI_9"]);
  });
});

describe("the report", () => {
  it("prints the worst state first, then the drafts to close", () => {
    const plan = planRun(
      [
        triage({ key: "app/dependabot/3", openedAt: "2026-11-07T00:00:00Z" }),
        triage({ openedAt: "2026-09-01T00:00:00Z" }),
      ],
      [
        draft({
          id: "DI_9",
          keys: ["app/codeql/9"],
          title: "Alert app/codeql/9: rule",
        }),
      ],
      NOW,
      "list",
    );
    expect(formatReport(plan).split("\n")).toEqual([
      "past window (1)",
      "  app/dependabot/1  medium  68/30d  tiny-net (development): an invented advisory",
      "      pinned: app-lib@2.1.0 wants 1.4.0 (fixed in 1.4.1)",
      "untriaged (1)",
      "  app/dependabot/3  medium  1/30d  tiny-net (development): an invented advisory",
      "      pinned: app-lib@2.1.0 wants 1.4.0 (fixed in 1.4.1)",
      "drafts whose alerts closed (1)",
      "  Alert app/codeql/9: rule",
    ]);
  });

  it("says so when nothing is open", () => {
    expect(formatReport(planRun([], [], NOW, "list"))).toBe("no open alerts");
  });
});
