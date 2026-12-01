import { describe, expect, it } from "vitest";

import { EMAIL_LINK_LANDINGS } from "../../src/modules/account/route-decisions";
import { withoutComments } from "./source-text";

/**
 * **Every link the app builds on its own origin is on the email-link
 * landings, or exempt with a reason** (#1335, after #1287).
 *
 * The handle and terms gates redirect a signed-in runner from any page
 * not on their open lists, and drop a link's token on the way. The links
 * we email are built as `${origin}/<path>` in `email/content.ts`, the
 * `*Url()` helpers, `deletion-link.ts`, `access.ts` and the reset mail;
 * this scans all of `src/` for the shape rather than that list of files,
 * so a builder in a new file is held to it too. A path is read up to its
 * query or its first `${…}`, so `/kit/${id}` is `/kit/`.
 */
const production: Record<string, string> = import.meta.glob(
  ["../../src/**/*.{ts,tsx}", "!../../src/routeTree.gen.ts"],
  { query: "?raw", import: "default", eager: true },
);

/**
 * The paths built on the origin that stay behind the gates, or that no
 * gate sees, each with why.
 */
const EXEMPT: Readonly<Record<string, string>> = {
  "/auth/login":
    "the auth pages are open past every gate, by their `/auth/` prefix",
  "/kit/":
    "the open web: the root never asks who is looking there (`isOpenWebPath`)",
  "/@": "the open web, as `/kit/`: a profile's report location, not emailed",
  "/": "a public photo's URL (`lib/public-photos`), a file the router never sees",
  "/account/export/":
    "a download its own server handler answers; no page gate sees the request",
  "/runs/strava-callback": "Strava's OAuth return, not an emailed link",
  "/join":
    "behind both gates on purpose, and no ruling needed: the gates act only on a signed-in runner, and one sent on to sign-up goes to the feed (#1386), where the gates meet them anyway; gated is the same end, one hop shorter",
  "/runs/strava":
    "an app page the runner opens to do something in the app; the gates come first there as on any page",
  "/runs/new": "an app page, as `/runs/strava`",
  "/desk": "an app page, as `/runs/strava` (the Desk's own)",
  "/desk/review": "an app page, as `/desk`",
  "/account/notifications":
    "Email settings: an app page, as `/runs/strava`; the one-press way out of an email is the unsubscribe link, which is a landing",
};

/**
 * The sites that build on the origin from a value rather than a literal
 * path, by file, with what each builds. A new one fails until it is read
 * and listed.
 */
const DYNAMIC: Readonly<Record<string, number>> = {
  // COMMUNITY_RULES_PATH: `/terms#the-rules`, a landing.
  "src/modules/email/content.ts": 1,
  // Garmin's API on its own origin, not ours.
  "src/modules/runs/garmin/api.ts": 1,
  // The OG card's own request, and the card's URL: the open web.
  "src/modules/ops/public-web/og/render.ts": 1,
  "src/modules/feed/public-web/public-kit-shape.ts": 1,
  // Strava's OAuth return to settings, not emailed.
  "src/modules/runs/strava/oauth.ts": 1,
};

const LITERAL = /\$\{[\w.]*\b[oO]rigin\}(\/[^`?#$\s"']*)/gu;
const FROM_VALUE = /\$\{[\w.]*\b[oO]rigin\}\$\{/gu;

function fileOf(key: string): string {
  return key.replace(/^(?:\.\.\/)+/u, "");
}

const built = new Map<string, Set<string>>();
const dynamic = new Map<string, number>();
for (const [key, source] of Object.entries(production)) {
  const code = withoutComments(source);
  for (const match of code.matchAll(LITERAL)) {
    const path = match[1] ?? "";
    const files = built.get(path) ?? new Set<string>();
    files.add(fileOf(key));
    built.set(path, files);
  }
  const count = (code.match(FROM_VALUE) ?? []).length;
  if (count > 0) dynamic.set(fileOf(key), count);
}

describe("emailed links and the gates (#1335)", () => {
  it("found the builders it is meant to read", () => {
    // An empty scan would pass everything below.
    expect(built.get("/account/verify")).toContain(
      "src/modules/account/verification/verification.ts",
    );
    expect(built.get("/account/deletion")).toContain(
      "src/modules/account/data/deletion-link.ts",
    );
  });

  it("holds every path built on the origin to the landings or an exemption", () => {
    const landings = new Set(EMAIL_LINK_LANDINGS);
    const unplaced = [...built]
      .map(([path]) => path)
      .filter((path) => !landings.has(path) && !Object.hasOwn(EXEMPT, path))
      .map((path) => `${path} (${[...(built.get(path) ?? [])].join(", ")})`);
    expect(unplaced).toStrictEqual([]);
  });

  it("names no landing or exemption that nothing builds", () => {
    const stale = [...EMAIL_LINK_LANDINGS, ...Object.keys(EXEMPT)].filter(
      (path) => !built.has(path),
    );
    expect(stale).toStrictEqual([]);
  });

  it("exempts no landing", () => {
    expect(
      EMAIL_LINK_LANDINGS.filter((path) => Object.hasOwn(EXEMPT, path)),
    ).toStrictEqual([]);
  });

  it("knows every site that builds on the origin from a value", () => {
    expect(Object.fromEntries(dynamic)).toStrictEqual(DYNAMIC);
  });
});
