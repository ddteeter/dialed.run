/**
 * The Claude Code and Bun pins that the two Claude review workflows hold
 * by hand, each a version and its SHA-256:
 *
 * - `.github/workflows/dependabot-pr.yml` holds CLAUDE_CODE_VERSION and
 *   CLAUDE_CODE_SHA256. They follow the `@anthropic-ai/claude-agent-sdk`
 *   version in `scripts/dependabot-review/package.json`.
 * - `.github/workflows/a11y-review.yml` holds those and BUN_VERSION and
 *   BUN_SHA256. They follow its `anthropics/claude-code-action` tag.
 *
 * So the two Claude Code pins can differ. Each sum is taken from one
 * source and checked against a second.
 *
 *   npm run pins:claude-code:check   exits 1 and prints the expected values
 *                                    when a workflow's pins differ
 *   npm run pins:claude-code         rewrites the pins in both workflows
 *
 * Where each value comes from:
 *
 * - An SDK version's npm entry has `claudeCodeVersion`. The action's
 *   `bun.lock` at its tag names its exact SDK, and its `action.yml` has
 *   `bun-version`.
 * - Claude Code's sum is the `linux-x64` checksum in its release
 *   `manifest.json`, checked against the sha256 of `package/claude` in the
 *   npm tarball of `@anthropic-ai/claude-code-linux-x64`.
 * - Bun's sum is its release's `SHASUMS256.txt` line for
 *   `bun-linux-x64.zip`, checked against the release asset's digest.
 *
 * Two sources that disagree are an error, never a pick. Everything fetched
 * is parsed with zod and every fetch has a timeout.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { gunzipSync } from "node:zlib";

import { z } from "zod";

const SDK_WORKFLOW = ".github/workflows/dependabot-pr.yml";
const ACTION_WORKFLOW = ".github/workflows/a11y-review.yml";
const SDK_FOLDER = "scripts/dependabot-review";
const SDK_NAME = "@anthropic-ai/claude-agent-sdk";

const CLAUDE_KEYS = ["CLAUDE_CODE_VERSION", "CLAUDE_CODE_SHA256"] as const;
const BUN_KEYS = ["BUN_VERSION", "BUN_SHA256"] as const;

/**
The pins each workflow holds, by what they follow.
*/
export const SDK_KEYS = CLAUDE_KEYS;
export const ACTION_KEYS = [...BUN_KEYS, ...CLAUDE_KEYS] as const;

type Key = (typeof ACTION_KEYS)[number];
type ClaudePins = Readonly<Record<(typeof CLAUDE_KEYS)[number], string>>;
type BunPins = Readonly<Record<(typeof BUN_KEYS)[number], string>>;

/**
A workflow's pins, in the order it lists them.
*/
export type Pins = ReadonlyMap<Key, string>;

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const ACTION_USES =
  /^[ \t]*(?:-[ \t]+)?uses:[ \t]*anthropics\/claude-code-action@(\S+)/gm;
const SHA256 = /^[0-9a-f]{64}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;

/**
The one distinct value among matches, or an error naming what was expected.
*/
function exactlyOne(
  values: Iterable<string | undefined>,
  what: string,
): string {
  const distinct = new Set(values);
  const [only, ...rest] = [...distinct];
  if (only === undefined || rest.length > 0) {
    throw new Error(`expected one ${what}, found ${String(distinct.size)}`);
  }
  return only;
}

/**
The one `claude-code-action` tag a workflow uses. More than one, or none,
is an error: the pins follow a single tag.
*/
export function readActionTag(workflow: string): string {
  return exactlyOne(
    Array.from(workflow.matchAll(ACTION_USES), (match) => match[1]),
    "anthropics/claude-code-action tag",
  );
}

function pinValues(workflow: string, key: string): (string | undefined)[] {
  return Array.from(workflow.matchAll(pinPattern(key)), (match) => match[2]);
}

function pinPattern(key: string): RegExp {
  return new RegExp(String.raw`^(\s+${key}: )(\S+)$`, "gm");
}

/**
The pins a workflow holds under `keys`. Each must appear, and be the same
wherever it repeats.
*/
export function readPins(workflow: string, keys: readonly Key[]): Pins {
  const pins = new Map<Key, string>();
  for (const key of keys) {
    pins.set(key, exactlyOne(pinValues(workflow, key), key));
  }
  return pins;
}

/**
A workflow with `pins` set. No other line changes.
*/
export function writePins(workflow: string, pins: Pins): string {
  let text = workflow;
  for (const [key, value] of pins) {
    text = text.replace(
      pinPattern(key),
      (_line, head: string) => `${head}${value}`,
    );
  }
  return text;
}

const exactSchema = z.string().regex(SEMVER);
const sdkManifestSchema = z.object({
  dependencies: z.object({ [SDK_NAME]: exactSchema }),
});
const lockedSchema = z.object({ version: z.string() });
const sdkLockSchema = z.object({
  packages: z.object({ [`node_modules/${SDK_NAME}`]: lockedSchema }),
});

/**
The exact SDK version the Dependabot review's package names, which its
lockfile must hold too.
*/
export function sdkVersionFromPackage(manifest: string, lock: string): string {
  const { dependencies } = sdkManifestSchema.parse(JSON.parse(manifest));
  const { packages } = sdkLockSchema.parse(JSON.parse(lock));
  return agree(
    `${SDK_FOLDER}'s ${SDK_NAME}`,
    ["package.json", dependencies[SDK_NAME]],
    ["package-lock.json", packages[`node_modules/${SDK_NAME}`].version],
  );
}

/**
The exact version of `@anthropic-ai/claude-agent-sdk` a `bun.lock` resolves.
*/
export function sdkVersionFromBunLock(lock: string): string {
  const match =
    /"@anthropic-ai\/claude-agent-sdk":\s*\["@anthropic-ai\/claude-agent-sdk@(\d+\.\d+\.\d+)"/.exec(
      lock,
    );
  if (match?.[1] === undefined) {
    throw new Error("bun.lock does not resolve @anthropic-ai/claude-agent-sdk");
  }
  return match[1];
}

/**
The Bun the action installs: the `bun-version` of its setup-bun step.
*/
export function bunVersionFromActionYml(actionYml: string): string {
  const matches = actionYml.matchAll(
    /^[ \t]+bun-version:[ \t]*['"]?(\d+\.\d+\.\d+)['"]?[ \t\r]*$/gm,
  );
  return exactlyOne(
    Array.from(matches, (match) => match[1]),
    "bun-version in action.yml",
  );
}

const sdkEntrySchema = z.object({
  claudeCodeVersion: z.string().regex(SEMVER),
});

export function claudeCodeVersionFromSdkEntry(json: unknown): string {
  return sdkEntrySchema.parse(json).claudeCodeVersion;
}

const checksumSchema = z.string().regex(SHA256);
const platformSchema = z.object({ checksum: checksumSchema });
const manifestSchema = z.object({
  platforms: z.object({ "linux-x64": platformSchema }),
});

export function checksumFromManifest(json: unknown): string {
  return manifestSchema.parse(json).platforms["linux-x64"].checksum;
}

/**
The sum `SHASUMS256.txt` gives a file (`<sum>  <name>` lines).
*/
export function sumFromShasums(text: string, file: string): string {
  for (const line of text.split("\n")) {
    const match = /^([0-9a-f]{64}) [ *](\S+)$/.exec(line.trim());
    if (match?.[2] === file && match[1] !== undefined) {
      return match[1];
    }
  }
  throw new Error(`SHASUMS256.txt has no sum for ${file}`);
}

const digestSchema = z.string().nullable().optional();
const assetSchema = z.object({ name: z.string(), digest: digestSchema });
const releaseSchema = z.object({ assets: z.array(assetSchema) });

export function digestFromRelease(json: unknown, file: string): string {
  const asset = releaseSchema.parse(json).assets.find((a) => a.name === file);
  const match = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? "");
  if (match?.[1] === undefined) {
    throw new Error(`the release has no sha256 digest for ${file}`);
  }
  return match[1];
}

const versionSchema = z.object({
  dist: z.object({ tarball: z.url() }),
});

export function tarballUrlFromVersion(json: unknown): string {
  return versionSchema.parse(json).dist.tarball;
}

/**
The bytes of one file in a gzipped tar, read by its 512-byte headers.
*/
export function fileFromTgz(tgz: Uint8Array, wanted: string): Uint8Array {
  const tar = gunzipSync(tgz);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }
    const field = (from: number, to: number): string => {
      const text = new TextDecoder().decode(header.subarray(from, to));
      const end = text.indexOf("\0");
      return end === -1 ? text : text.slice(0, end);
    };
    const name = field(0, 100);
    const size = Number.parseInt(field(124, 136).trim(), 8);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error("the tarball has a header with no size");
    }
    const start = offset + 512;
    if (name === wanted) {
      return tar.subarray(start, start + size);
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  throw new Error(`the tarball has no ${wanted}`);
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
Two sources for one fact must agree.
*/
export function agree(
  what: string,
  a: [string, string],
  b: [string, string],
): string {
  if (a[1] !== b[1]) {
    throw new Error(`${what}: ${a[0]} says ${a[1]} but ${b[0]} says ${b[1]}`);
  }
  return a[1];
}

async function get(
  fetcher: Fetcher,
  url: string,
  timeoutMs = 30_000,
): Promise<Response> {
  const headers: Record<string, string> = {};
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (token !== undefined && new URL(url).hostname === "api.github.com") {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetcher(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${String(response.status)}`);
  }
  return response;
}

async function getJson(fetcher: Fetcher, url: string): Promise<unknown> {
  const response = await get(fetcher, url);
  return response.json();
}

// fallow-ignore-next-line code-duplication -- a four-line fetch helper; it rhymes with the conformance suite's wordsOf, a Playwright read of a page's text, only in the shape of a small async function
async function getText(fetcher: Fetcher, url: string): Promise<string> {
  const response = await get(fetcher, url);
  return response.text();
}

/**
The Claude Code an SDK version is built for, and its cross-checked sum.
*/
export async function resolveClaudePins(
  sdk: string,
  fetcher: Fetcher,
): Promise<ClaudePins> {
  const version = claudeCodeVersionFromSdkEntry(
    await getJson(fetcher, `https://registry.npmjs.org/${SDK_NAME}/${sdk}`),
  );
  const manifestSum = checksumFromManifest(
    await getJson(
      fetcher,
      `https://downloads.claude.ai/claude-code-releases/${version}/manifest.json`,
    ),
  );
  const tarballUrl = tarballUrlFromVersion(
    await getJson(
      fetcher,
      `https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/${version}`,
    ),
  );
  const tarballResponse = await get(fetcher, tarballUrl, 300_000);
  const tgz = new Uint8Array(await tarballResponse.arrayBuffer());
  const sum = agree(
    `Claude Code ${version} sum`,
    ["manifest.json", manifestSum],
    ["the npm tarball", sha256Hex(fileFromTgz(tgz, "package/claude"))],
  );
  return { CLAUDE_CODE_VERSION: version, CLAUDE_CODE_SHA256: sum };
}

async function resolveBunPins(
  version: string,
  fetcher: Fetcher,
): Promise<BunPins> {
  const release = `bun-v${version}`;
  const bunZip = "bun-linux-x64.zip";
  const shasums = sumFromShasums(
    await getText(
      fetcher,
      `https://github.com/oven-sh/bun/releases/download/${release}/SHASUMS256.txt`,
    ),
    bunZip,
  );
  const digest = digestFromRelease(
    await getJson(
      fetcher,
      `https://api.github.com/repos/oven-sh/bun/releases/tags/${release}`,
    ),
    bunZip,
  );
  const sum = agree(
    `Bun ${version} sum`,
    ["SHASUMS256.txt", shasums],
    ["the release asset digest", digest],
  );
  return { BUN_VERSION: version, BUN_SHA256: sum };
}

/**
Everything the action's `tag` names: its Bun, and its SDK's Claude Code.
*/
export async function resolveActionPins(
  tag: string,
  fetcher: Fetcher,
): Promise<BunPins & ClaudePins> {
  const raw = `https://raw.githubusercontent.com/anthropics/claude-code-action/${tag}`;
  const sdk = sdkVersionFromBunLock(await getText(fetcher, `${raw}/bun.lock`));
  const bun = bunVersionFromActionYml(
    await getText(fetcher, `${raw}/action.yml`),
  );
  return {
    ...(await resolveBunPins(bun, fetcher)),
    ...(await resolveClaudePins(sdk, fetcher)),
  };
}

/**
What differs between a workflow's pins and the expected ones, as lines.
*/
export function differences(
  file: string,
  held: Pins,
  expected: Pins,
): string[] {
  return [...expected]
    .filter(([key, value]) => held.get(key) !== value)
    .map(
      ([key, value]) =>
        `${file}: ${key} is ${String(held.get(key))}, expected ${value}`,
    );
}

/**
One workflow, the pins it must hold, and what names them.
*/
export interface Target {
  readonly file: string;
  readonly source: string;
  readonly text: string;
  readonly expected: Pins;
}

/**
Both workflows with their expected pins. `read` gives a file's text.
*/
export async function resolveTargets(
  read: (file: string) => string,
  fetcher: Fetcher,
): Promise<Target[]> {
  const sdk = sdkVersionFromPackage(
    read(`${SDK_FOLDER}/package.json`),
    read(`${SDK_FOLDER}/package-lock.json`),
  );
  const sdkPins = await resolveClaudePins(sdk, fetcher);
  const action = read(ACTION_WORKFLOW);
  const tag = readActionTag(action);
  const actionPins = await resolveActionPins(tag, fetcher);
  return [
    {
      file: SDK_WORKFLOW,
      source: `claude-agent-sdk ${sdk}`,
      text: read(SDK_WORKFLOW),
      expected: new Map(SDK_KEYS.map((key) => [key, sdkPins[key]])),
    },
    {
      file: ACTION_WORKFLOW,
      source: `claude-code-action ${tag}`,
      text: action,
      expected: new Map(ACTION_KEYS.map((key) => [key, actionPins[key]])),
    },
  ];
}

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (mode !== "--check" && mode !== "--write") {
    throw new Error("usage: claude-code-pin.ts --check | --write");
  }
  const targets = await resolveTargets(
    (file) => readFileSync(file, "utf8"),
    fetch,
  );
  const wrong: string[] = [];
  for (const { file, source, text, expected } of targets) {
    const named = `${file} follows ${source}: ${Array.from(expected, ([, pin]) => pin).join(" ")}\n`;
    if (mode === "--write") {
      writeFileSync(file, writePins(text, expected));
      process.stdout.write(named);
      continue;
    }
    const lines = differences(
      file,
      readPins(
        text,
        Array.from(expected, ([key]) => key),
      ),
      expected,
    );
    if (lines.length === 0) process.stdout.write(named);
    wrong.push(...lines.map((line) => `${line} (${source})`));
  }
  if (wrong.length === 0) return;
  process.stdout.write(
    `Pins that differ from their source:\n  ${wrong.join("\n  ")}\n` +
      "Run `npm run pins:claude-code` and push.\n",
  );
  process.exitCode = 1;
}

if (import.meta.main) await main();
