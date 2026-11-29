/**
 * The Claude Code and Bun pins that `.github/workflows/dependabot-pr.yml`
 * and `.github/workflows/a11y-review.yml` hold by hand: BUN_VERSION,
 * BUN_SHA256, CLAUDE_CODE_VERSION and CLAUDE_CODE_SHA256. They are the
 * versions the `anthropics/claude-code-action` tag in those workflows
 * names, with each sum taken from one source and checked against a second.
 *
 *   npm run pins:claude-code:check   exits 1 and prints the expected values
 *                                    when a workflow's pins differ
 *   npm run pins:claude-code         rewrites the pins in both workflows
 *
 * Where each value comes from:
 *
 * - The action's `bun.lock` at its tag names the exact
 *   `@anthropic-ai/claude-agent-sdk`; that version's npm entry has
 *   `claudeCodeVersion`. The action's `action.yml` has `bun-version`.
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

export const WORKFLOWS = [
  ".github/workflows/dependabot-pr.yml",
  ".github/workflows/a11y-review.yml",
] as const;

export interface Pins {
  readonly BUN_VERSION: string;
  readonly BUN_SHA256: string;
  readonly CLAUDE_CODE_VERSION: string;
  readonly CLAUDE_CODE_SHA256: string;
}

const PIN_KEYS = [
  "BUN_VERSION",
  "BUN_SHA256",
  "CLAUDE_CODE_VERSION",
  "CLAUDE_CODE_SHA256",
] as const;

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
The four pins a workflow holds. Each must appear on exactly the lines the
workflow keeps them, and the same wherever it repeats.
*/
export function readPins(workflow: string): Pins {
  const found = new Map<string, string>();
  for (const key of PIN_KEYS) {
    found.set(key, exactlyOne(pinValues(workflow, key), key));
  }
  const get = (key: (typeof PIN_KEYS)[number]): string => found.get(key) ?? "";
  return {
    BUN_VERSION: get("BUN_VERSION"),
    BUN_SHA256: get("BUN_SHA256"),
    CLAUDE_CODE_VERSION: get("CLAUDE_CODE_VERSION"),
    CLAUDE_CODE_SHA256: get("CLAUDE_CODE_SHA256"),
  };
}

/**
A workflow with its four pins set, and the "claude-code-action vX names"
comment (where there is one) naming `tag`. No other line changes.
*/
export function writePins(workflow: string, pins: Pins, tag: string): string {
  let text = workflow;
  for (const key of PIN_KEYS) {
    text = text.replace(
      pinPattern(key),
      (_line, head: string) => `${head}${pins[key]}`,
    );
  }
  return text.replaceAll(
    /(claude-code-action )v[^\s,.]+(?:\.[^\s,.]+)*( names)/g,
    (_text, head: string, tail: string) => `${head}${tag}${tail}`,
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

/**
Everything `tag` names, from the sources above. Both pairs of sums are
cross-checked.
*/
export async function resolvePins(
  tag: string,
  fetcher: Fetcher,
): Promise<Pins> {
  const getJson = async (url: string): Promise<unknown> => {
    const response = await get(fetcher, url);
    return response.json();
  };
  const getText = async (url: string): Promise<string> => {
    const response = await get(fetcher, url);
    return response.text();
  };
  const raw = `https://raw.githubusercontent.com/anthropics/claude-code-action/${tag}`;
  const sdk = sdkVersionFromBunLock(await getText(`${raw}/bun.lock`));
  const claudeVersion = claudeCodeVersionFromSdkEntry(
    await getJson(
      `https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/${sdk}`,
    ),
  );
  const bunVersion = bunVersionFromActionYml(
    await getText(`${raw}/action.yml`),
  );

  const manifestSum = checksumFromManifest(
    await getJson(
      `https://downloads.claude.ai/claude-code-releases/${claudeVersion}/manifest.json`,
    ),
  );
  const tarballUrl = tarballUrlFromVersion(
    await getJson(
      `https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/${claudeVersion}`,
    ),
  );
  const tarballResponse = await get(fetcher, tarballUrl, 300_000);
  const tgz = new Uint8Array(await tarballResponse.arrayBuffer());
  const claudeSum = agree(
    `Claude Code ${claudeVersion} sum`,
    ["manifest.json", manifestSum],
    ["the npm tarball", sha256Hex(fileFromTgz(tgz, "package/claude"))],
  );

  const release = `bun-v${bunVersion}`;
  const bunZip = "bun-linux-x64.zip";
  const shasums = sumFromShasums(
    await getText(
      `https://github.com/oven-sh/bun/releases/download/${release}/SHASUMS256.txt`,
    ),
    bunZip,
  );
  const bunSum = agree(
    `Bun ${bunVersion} sum`,
    ["SHASUMS256.txt", shasums],
    [
      "the release asset digest",
      digestFromRelease(
        await getJson(
          `https://api.github.com/repos/oven-sh/bun/releases/tags/${release}`,
        ),
        bunZip,
      ),
    ],
  );

  return {
    BUN_VERSION: bunVersion,
    BUN_SHA256: bunSum,
    CLAUDE_CODE_VERSION: claudeVersion,
    CLAUDE_CODE_SHA256: claudeSum,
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
  return PIN_KEYS.filter((key) => held[key] !== expected[key]).map(
    (key) => `${file}: ${key} is ${held[key]}, expected ${expected[key]}`,
  );
}

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (mode !== "--check" && mode !== "--write") {
    throw new Error("usage: claude-code-pin.ts --check | --write");
  }
  const texts = WORKFLOWS.map((file) => ({
    file,
    text: readFileSync(file, "utf8"),
  }));
  const tags = new Set(texts.map(({ text }) => readActionTag(text)));
  const [tag, ...others] = [...tags];
  if (tag === undefined || others.length > 0) {
    throw new Error(
      `the workflows name different claude-code-action tags: ${[...tags].join(", ")}`,
    );
  }
  const expected = await resolvePins(tag, fetch);
  if (mode === "--write") {
    for (const { file, text } of texts) {
      writeFileSync(file, writePins(text, expected, tag));
    }
    process.stdout.write(
      `Pins now follow claude-code-action ${tag}: Claude Code ${expected.CLAUDE_CODE_VERSION}, Bun ${expected.BUN_VERSION}.\n`,
    );
    return;
  }
  const wrong = texts.flatMap(({ file, text }) =>
    differences(file, readPins(text), expected),
  );
  if (wrong.length > 0) {
    const lines = wrong.map((l) => `  ${l}`).join("\n");
    process.stdout.write(
      `The pins differ from what claude-code-action ${tag} names:\n${lines}\n` +
        "Run `npm run pins:claude-code` and push.\n",
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Pins match claude-code-action ${tag}.\n`);
}

if (import.meta.main) await main();
