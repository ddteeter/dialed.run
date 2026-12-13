import { describe, expect, it } from "vitest";

// Inlined by Vite at build time. The workers test pool sandboxes the real
// filesystem (readFileSync resolves inside /bundle), so `?raw` is how the
// config's actual bytes reach an assertion.
import wranglerJsonc from "../wrangler.jsonc?raw";
import testWranglerJsonc from "./wrangler.test.jsonc?raw";

import { PUBLIC_PHOTOS_ORIGIN } from "../src/lib/public-photos";
import { cronSchedules } from "../src/modules/ops/desk/crons";
import { API_ORIGIN } from "../src/lib/api-origin";
import { PUBLIC_ORIGIN } from "../src/lib/public-origin";
import {
  consumedQueueNames,
  queueRegistry,
} from "../src/modules/ops/desk/queues";
import { VITALS_DATASET } from "../src/modules/ops/speed/vitals-queries";
import { LINK_OPENS_DATASET } from "../src/modules/products/links/clicks";

/**
 * wrangler.jsonc is human-managed (CLAUDE.md forbidden zones) and the code
 * that depends on it is not. That split is fine as long as a mismatch is
 * loud, and until this test existed it was silent: an unregistered cron
 * simply never fired, and an unbound queue consumer simply never ran, with
 * the handler code sitting there looking correct.
 */

/**
 * Strips JSONC comments and trailing commas by scanning, not by regex —
 * a regex either backtracks badly on block comments or cheerfully eats the
 * `//` inside a string literal. Neither is worth risking on the file that
 * decides what runs in production.
 *
 * `charAt` rather than indexing: it returns "" past the end, so the scan
 * needs no undefined handling at every step.
 */
function skipString(source: string, start: number): number {
  let index = start + 1;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === "\\") {
      index += 2;
      continue;
    }
    index += 1;
    if (char === '"') break;
  }
  return index;
}

function skipComment(source: string, start: number): number {
  if (source.charAt(start + 1) === "/") {
    let index = start;
    while (index < source.length && source.charAt(index) !== "\n") index += 1;
    return index;
  }
  let index = start + 2;
  while (
    index < source.length &&
    !(source.charAt(index) === "*" && source.charAt(index + 1) === "/")
  ) {
    index += 1;
  }
  return index + 2;
}

/**
A config's R2 bindings, as written.
*/
function r2Buckets(config: unknown): unknown {
  return typeof config === "object" && config !== null && "r2_buckets" in config
    ? config.r2_buckets
    : undefined;
}

function stripJsonc(source: string): string {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '"') {
      const end = skipString(source, index);
      out += source.slice(index, end);
      index = end;
      continue;
    }
    if (char === "/") {
      index = skipComment(source, index);
      continue;
    }
    out += char;
    index += 1;
  }
  // Trailing commas: legal in JSONC, fatal to JSON.parse.
  return out.replaceAll(/,(\s*[\]}])/g, "$1");
}

const configSchemaError = "wrangler.jsonc did not have the expected shape";

function crons(config: unknown): string[] {
  if (typeof config !== "object" || config === null) {
    throw new Error(configSchemaError);
  }
  if (!("triggers" in config)) return [];
  const { triggers } = config;
  if (typeof triggers !== "object" || triggers === null) {
    throw new Error(configSchemaError);
  }
  if (!("crons" in triggers)) return [];
  const { crons: values } = triggers;
  if (!Array.isArray(values)) throw new TypeError(configSchemaError);
  return values.map(String);
}

interface BoundConsumer {
  queue: string;
  dlq: string | undefined;
  maxRetries: number | undefined;
  maxBatchSize: number | undefined;
}

function queueConsumers(config: unknown): BoundConsumer[] {
  if (typeof config !== "object" || config === null) {
    throw new Error(configSchemaError);
  }
  if (!("queues" in config)) return [];
  const { queues } = config;
  if (typeof queues !== "object" || queues === null) {
    throw new Error(configSchemaError);
  }
  if (!("consumers" in queues)) return [];
  const { consumers } = queues;
  if (!Array.isArray(consumers)) throw new TypeError(configSchemaError);
  return consumers.map((consumer: unknown) => {
    if (typeof consumer !== "object" || consumer === null) {
      throw new Error(configSchemaError);
    }
    return {
      queue: "queue" in consumer ? String(consumer.queue) : "",
      dlq:
        "dead_letter_queue" in consumer
          ? String(consumer.dead_letter_queue)
          : undefined,
      maxRetries:
        "max_retries" in consumer ? Number(consumer.max_retries) : undefined,
      maxBatchSize:
        "max_batch_size" in consumer
          ? Number(consumer.max_batch_size)
          : undefined,
    };
  });
}

/**
 * The queue producer bindings a config declares, as it declares them.
 */
function queueProducers(config: unknown): unknown {
  if (typeof config !== "object" || config === null) {
    throw new Error(configSchemaError);
  }
  if (!("queues" in config)) return [];
  const { queues } = config;
  if (typeof queues !== "object" || queues === null) {
    throw new Error(configSchemaError);
  }
  return "producers" in queues ? queues.producers : [];
}

/**
 * Every production source, for the one-sender check below.
 */
const sources: Record<string, string> = import.meta.glob(
  ["../src/**/*.{ts,tsx}", "!../src/routeTree.gen.ts"],
  { query: "?raw", import: "default", eager: true },
);

/**
 * The `DIALED_OPS` entry of a config's `d1_databases`, or `undefined`.
 */
function opsBinding(bound: unknown): unknown {
  const databases: unknown =
    typeof bound === "object" && bound !== null
      ? new Map(Object.entries(bound)).get("d1_databases")
      : undefined;
  return Array.isArray(databases)
    ? databases.find(
        (database: unknown) =>
          typeof database === "object" &&
          database !== null &&
          "binding" in database &&
          database.binding === "DIALED_OPS",
      )
    : undefined;
}

describe("wrangler.jsonc matches the code that depends on it", () => {
  const config: unknown = JSON.parse(stripJsonc(wranglerJsonc));

  it("answers on the app's host and the API's alone (SA-L08, D-99, design 346)", () => {
    // Written out, so nothing is left to Cloudflare's default, and only
    // the two origins the code names: dialed.run is the marketing site's.
    const hosts = [PUBLIC_ORIGIN, API_ORIGIN].map((origin) => ({
      pattern: new URL(origin).host,
      custom_domain: true,
    }));
    expect(hosts.map(({ pattern }) => pattern)).toStrictEqual([
      "app.dialed.run",
      "api.dialed.run",
    ]);
    expect(config).toMatchObject({
      preview_urls: false,
      workers_dev: false,
    });
    expect(
      typeof config === "object" && config !== null && "routes" in config
        ? config.routes
        : undefined,
    ).toStrictEqual(hosts);
  });

  it("keeps request query strings out of the Worker's logs and traces (SA-L21)", () => {
    // The logs stay on, and a request's URL is stored without its query
    // string: a link that carries a token carries it there.
    expect(config).toMatchObject({
      observability: { enabled: true, redact_query_string: true },
    });
  });

  it("registers every cron the scheduled handler knows how to run", () => {
    // Sets, not sorted arrays: order is meaningless here and ES2022 has
    // no toSorted, which the lint config would otherwise demand.
    expect(new Set(crons(config))).toEqual(new Set(cronSchedules));
  });

  it("binds a consumer for every queue the batch handler switches on", () => {
    expect(
      new Set(queueConsumers(config).map((consumer) => consumer.queue)),
    ).toEqual(new Set(consumedQueueNames));
  });

  it("routes each consumer to the dead-letter queue the handler expects", () => {
    const bound = new Map(
      queueConsumers(config).map((consumer) => [consumer.queue, consumer.dlq]),
    );
    for (const entry of queueRegistry) {
      expect(
        bound.get(entry.queue),
        `dead_letter_queue for ${entry.queue}`,
      ).toBe(entry.deadLetterQueue);
    }
  });

  it("retries each queue as often as the Desk's Gave up says it tried", () => {
    // A dead-lettered job's row reads "N TRIES" from the registry, so a
    // max_retries changed in the config alone would make the Desk lie.
    const bound = new Map(
      queueConsumers(config).map((consumer) => [
        consumer.queue,
        consumer.maxRetries,
      ]),
    );
    for (const entry of queueRegistry) {
      expect(bound.get(entry.queue), `max_retries for ${entry.queue}`).toBe(
        entry.maxRetries,
      );
    }
  });

  it("gives each file a consumer invocation of its own (SA-M29, SA-M32)", () => {
    // A run file, a product page and an export are each parsed or built in
    // the invocation's own CPU and memory, so a batch never holds two.
    const bound = new Map(
      queueConsumers(config).map((consumer) => [
        consumer.queue,
        consumer.maxBatchSize,
      ]),
    );
    for (const queue of [
      "dialed-imports",
      "dialed-enrichment",
      "dialed-exports",
    ]) {
      expect(bound.get(queue), `max_batch_size for ${queue}`).toBe(1);
    }
  });

  it("gives the test pool every queue producer the Worker has", () => {
    // test/wrangler.test.jsonc is what the workers pool binds, so a
    // producer missing there is an `env.X_QUEUE` that is undefined in
    // every test and defined in production (dialed-exports, D-86).
    const testConfig: unknown = JSON.parse(stripJsonc(testWranglerJsonc));
    expect(queueProducers(testConfig)).toStrictEqual(queueProducers(config));
    expect(queueProducers(config)).toContainEqual({
      binding: "EXPORTS_QUEUE",
      queue: "dialed-exports",
    });
  });

  it("declares the vars the code reads, with the production origin on https", () => {
    // OPS-4: auth's secure cookies and rate limiting key on this origin's
    // scheme, so an http value here would quietly turn both off in
    // production. Local dev and CI override it in .dev.vars.
    const vars =
      typeof config === "object" && config !== null && "vars" in config
        ? config.vars
        : undefined;
    const origin =
      typeof vars === "object" && vars !== null && "BETTER_AUTH_URL" in vars
        ? vars.BETTER_AUTH_URL
        : undefined;
    expect(String(origin)).toMatch(/^https:\/\//u);
    // The head's og:image is absolute against the same origin, which a
    // route cannot read from the environment.
    expect(origin).toBe(PUBLIC_ORIGIN);
    // Exactly these: a var is configuration the code reads, and anything
    // else here is either a secret in the wrong place or dead config.
    expect(
      typeof vars === "object" && vars !== null
        ? Object.keys(vars).toSorted((a, b) => a.localeCompare(b))
        : [],
    ).toStrictEqual([
      "BETTER_AUTH_URL",
      "CF_ACCOUNT_ID",
      "PUBLIC_PHOTOS_ORIGIN",
      "TURNSTILE_SITE_KEY",
    ]);
    // The public photo switch (design 163 step 8) names the one origin the
    // page's img-src admits; any other would be refused by the policy.
    const photos =
      typeof vars === "object" &&
      vars !== null &&
      "PUBLIC_PHOTOS_ORIGIN" in vars
        ? vars.PUBLIC_PHOTOS_ORIGIN
        : undefined;
    expect(photos).toBe(PUBLIC_PHOTOS_ORIGIN);
  });

  it("binds the buckets, the public one by name, in the Worker and the test pool alike", () => {
    // Law 10 (design 163 step 8, D-153): PUBLIC_PHOTOS is the one bucket
    // anyone can read, so the binding is pinned to that bucket and no
    // other, and the test pool binds the same set.
    const testConfig: unknown = JSON.parse(stripJsonc(testWranglerJsonc));
    expect(r2Buckets(config)).toStrictEqual([
      { binding: "MEDIA", bucket_name: "dialed-media" },
      { binding: "IMPORTS", bucket_name: "dialed-imports" },
      { binding: "PUBLIC_PHOTOS", bucket_name: "dialed-public-photos" },
      // The photo backup (D-172, design 186): a bucket of its own, never
      // `dialed-media`, or the backup would be the thing it backs up.
      { binding: "MEDIA_BACKUP", bucket_name: "dialed-media-backup" },
      // The share cards' faces and emoji (design 343, #966): a bucket of
      // their own, never `dialed-media`, which holds runners' photos.
      // test/architecture/static-bucket.test.ts pins what the Worker does
      // with it.
      { binding: "STATIC", bucket_name: "dialed-static" },
    ]);
    expect(r2Buckets(testConfig)).toStrictEqual(r2Buckets(config));
  });

  it("turns Workers Caching on, partitioned by version, for the purge to reach", () => {
    // Design 163 (D-154; owner, 2026-10-28): the open web's pages are kept
    // at the edge and `ops/public-web/edge-purge.ts` purges them by tag. Exactly
    // `enabled`: `cross_version_cache` would let a new deploy serve the
    // old version's pages.
    const cache =
      typeof config === "object" && config !== null && "cache" in config
        ? config.cache
        : undefined;
    expect(cache).toStrictEqual({ enabled: true });
    // The one reader of the runtime's cache is the purge, through env.
    const readers = Object.entries(sources)
      .filter(([, source]) => /\bcache\.purge\b|\bedge\.purge\b/u.test(source))
      .map(([path]) => path);
    expect(readers).toStrictEqual([
      "../src/modules/ops/public-web/edge-purge.ts",
    ]);
  });

  it("binds the speed beacon's and the link opens' datasets and the deploy version, read only by the beacon, /out and health", () => {
    // Design 165 (owner-approved 2026-10-31): `VITALS` and
    // `CF_VERSION_METADATA`, read by `src/modules/ops/speed/vitals.ts` and, for
    // a deploy's smoke test (design 186), by `/api/health`. Design 364
    // (owner-approved 2026-12-13): `LINK_OPENS`, written by `/out` alone. A
    // dataset renamed here alone would start an empty one, and every
    // dashboard, rollup and check reads the old name.
    const testConfig: unknown = JSON.parse(stripJsonc(testWranglerJsonc));
    for (const [key, expected] of [
      [
        "analytics_engine_datasets",
        [
          { binding: "VITALS", dataset: VITALS_DATASET },
          { binding: "LINK_OPENS", dataset: LINK_OPENS_DATASET },
        ],
      ],
      ["version_metadata", { binding: "CF_VERSION_METADATA" }],
    ] as const) {
      for (const bound of [config, testConfig]) {
        expect(
          typeof bound === "object" && bound !== null
            ? new Map(Object.entries(bound)).get(key)
            : undefined,
          key,
        ).toStrictEqual(expected);
      }
    }
    const readers = Object.entries(sources)
      .filter(([, source]) =>
        /\.(?:VITALS|LINK_OPENS|CF_VERSION_METADATA)\b/u.test(source),
      )
      .map(([path]) => path);
    expect(readers).toStrictEqual([
      "../src/modules/closet/out/out.ts",
      "../src/modules/ops/desk/health.ts",
      "../src/modules/ops/speed/vitals.ts",
    ]);
  });

  it("binds the ops database in both configs, with its own migrations", () => {
    // Design 165 (owner-approved 2026-10-31). Production applies the
    // migrations from `migrations_dir`; the test pool applies the same
    // directory (`vitest.config.ts`), so the two cannot disagree on it.
    const testConfig: unknown = JSON.parse(stripJsonc(testWranglerJsonc));
    // The id is the account's, so only its shape is pinned: the owner's PR
    // that swaps the placeholders for real ids (deployment.md §1) touches
    // wrangler.jsonc alone.
    const ops = opsBinding(config);
    const id =
      typeof ops === "object" && ops !== null && "database_id" in ops
        ? ops.database_id
        : undefined;
    expect(String(id)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    expect(ops).toStrictEqual({
      binding: "DIALED_OPS",
      database_name: "dialed-ops",
      database_id: id,
      migrations_dir: "src/db/migrations/ops",
    });
    expect(opsBinding(testConfig)).toStrictEqual({
      binding: "DIALED_OPS",
      database_name: "dialed-ops",
      database_id: "test-ops",
    });
  });

  it("binds the read API's limiter in both configs, read by its one module (design 346)", () => {
    // Owner-approved for design 346 PR 4 (design 130 §Cost controls): 60
    // requests a minute per token. Its one reader is
    // `src/modules/api/rate-limit.ts`, after the gate, keyed by the token.
    const testConfig: unknown = JSON.parse(stripJsonc(testWranglerJsonc));
    const expected = [
      {
        name: "READ_API_LIMITER",
        namespace_id: "1001",
        simple: { limit: 60, period: 60 },
      },
    ];
    for (const bound of [config, testConfig]) {
      expect(
        typeof bound === "object" && bound !== null
          ? new Map(Object.entries(bound)).get("ratelimits")
          : undefined,
      ).toStrictEqual(expected);
    }
    const readers = Object.entries(sources)
      .filter(([, source]) => /\.READ_API_LIMITER\b/u.test(source))
      .map(([path]) => path);
    expect(readers).toStrictEqual(["../src/modules/api/rate-limit.ts"]);
  });

  it("binds the email sender the email module reads, and nothing else sends", () => {
    // Task 126 (ACC-2; decision D-42, owner-authorised): one binding,
    // `EMAIL`, read only by `src/modules/email/deliver.ts`.
    const bindings =
      typeof config === "object" && config !== null && "send_email" in config
        ? config.send_email
        : undefined;
    expect(bindings).toStrictEqual([{ name: "EMAIL" }]);
    // The test pool's config carries it too, so the two stay in step.
    const testConfig: unknown = JSON.parse(stripJsonc(testWranglerJsonc));
    expect(
      typeof testConfig === "object" &&
        testConfig !== null &&
        "send_email" in testConfig
        ? testConfig.send_email
        : undefined,
    ).toStrictEqual(bindings);
    const readers = Object.entries(sources)
      .filter(([, source]) => /\.EMAIL\b/u.test(source))
      .map(([path]) => path);
    expect(readers).toStrictEqual(["../src/modules/email/deliver.ts"]);
  });
});
