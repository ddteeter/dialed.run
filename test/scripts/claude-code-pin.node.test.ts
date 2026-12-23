import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import a11yReview from "../../.github/workflows/a11y-review.yml?raw";
import dependabotPr from "../../.github/workflows/dependabot-pr.yml?raw";
import {
  ACTION_KEYS,
  agree,
  bunVersionFromActionYml,
  checksumFromManifest,
  claudeCodeVersionFromSdkEntry,
  differences,
  digestFromRelease,
  fileFromTgz,
  readActionTag,
  readPins,
  resolveActionPins,
  resolveTargets,
  SDK_KEYS,
  sdkVersionFromBunLock,
  sdkVersionFromPackage,
  sha256Hex,
  sumFromShasums,
  tarballUrlFromVersion,
  writePins,
  type Pins,
} from "../../scripts/claude-code-pin";

const SUM_A = "a".repeat(64);
const SUM_B = "b".repeat(64);

const WORKFLOW = `jobs:
  review:
    steps:
      - name: Fetch
        env:
          BUN_VERSION: 1.0.0
          BUN_SHA256: ${SUM_A}
          CLAUDE_CODE_VERSION: 2.0.0
          CLAUDE_CODE_SHA256: ${SUM_A}
        run: echo "$BUN_VERSION"
      - uses: anthropics/claude-code-action@v1.0.1
`;

const NEW: Pins = new Map([
  ["BUN_VERSION", "1.2.3"],
  ["BUN_SHA256", SUM_B],
  ["CLAUDE_CODE_VERSION", "2.3.4"],
  ["CLAUDE_CODE_SHA256", SUM_B],
]);

const SDK = "@anthropic-ai/claude-agent-sdk";

/**
The Dependabot review's two package files, holding an SDK version each.
*/
function sdkPackage(version: string, locked = version) {
  return {
    manifest: JSON.stringify({ dependencies: { [SDK]: version } }),
    lock: JSON.stringify({
      packages: { "": {}, [`node_modules/${SDK}`]: { version: locked } },
    }),
  };
}

function tar(files: Record<string, string>): Uint8Array {
  const blocks: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    blocks.push(header);
    const data = Buffer.alloc(Math.ceil(body.length / 512) * 512);
    data.write(body);
    blocks.push(data);
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

describe("the workflow text", () => {
  it("reads the action tag, and refuses none or two", () => {
    expect(readActionTag(WORKFLOW)).toBe("v1.0.1");
    expect(() => readActionTag("jobs: {}")).toThrow(/found 0/);
    expect(() =>
      readActionTag(
        `${WORKFLOW}      - uses: anthropics/claude-code-action@v1.0.2\n`,
      ),
    ).toThrow(/found 2/);
  });

  it("reads the pins, and refuses a missing or disagreeing one", () => {
    expect(readPins(WORKFLOW, ACTION_KEYS)).toEqual(
      new Map([
        ["BUN_VERSION", "1.0.0"],
        ["BUN_SHA256", SUM_A],
        ["CLAUDE_CODE_VERSION", "2.0.0"],
        ["CLAUDE_CODE_SHA256", SUM_A],
      ]),
    );
    expect(readPins(WORKFLOW, SDK_KEYS)).toEqual(
      new Map([
        ["CLAUDE_CODE_VERSION", "2.0.0"],
        ["CLAUDE_CODE_SHA256", SUM_A],
      ]),
    );
    expect(() => readPins("jobs: {}", ACTION_KEYS)).toThrow(/BUN_VERSION/);
    expect(() =>
      readPins(`${WORKFLOW}          BUN_VERSION: 1.0.9\n`, ACTION_KEYS),
    ).toThrow(/found 2/);
  });

  it("rewrites the values it is given, and nothing else", () => {
    const out = writePins(WORKFLOW, NEW);
    expect(readPins(out, ACTION_KEYS)).toEqual(NEW);
    expect(
      out
        .replaceAll("1.2.3", "1.0.0")
        .replaceAll("2.3.4", "2.0.0")
        .split(SUM_B)
        .join(SUM_A),
    ).toBe(WORKFLOW);
    const claudeOnly = writePins(
      WORKFLOW,
      new Map([["CLAUDE_CODE_VERSION", "2.3.4"]]),
    );
    expect(claudeOnly.replace("2.3.4", "2.0.0")).toBe(WORKFLOW);
  });

  it("describes what differs", () => {
    const held = readPins(WORKFLOW, ACTION_KEYS);
    expect(differences("f.yml", held, held)).toEqual([]);
    expect(differences("f.yml", held, NEW)).toEqual([
      "f.yml: BUN_VERSION is 1.0.0, expected 1.2.3",
      `f.yml: BUN_SHA256 is ${SUM_A}, expected ${SUM_B}`,
      "f.yml: CLAUDE_CODE_VERSION is 2.0.0, expected 2.3.4",
      `f.yml: CLAUDE_CODE_SHA256 is ${SUM_A}, expected ${SUM_B}`,
    ]);
  });

  it("holds each real workflow to its own source and its own pins", () => {
    expect(readActionTag(a11yReview)).toMatch(/^v\d+\.\d+\.\d+$/);
    expect([...readPins(a11yReview, ACTION_KEYS)]).toHaveLength(4);
    expect([...readPins(dependabotPr, SDK_KEYS)]).toHaveLength(2);
    expect(dependabotPr).not.toMatch(/claude-code-action@|BUN_/);
  });
});

describe("what the sources say", () => {
  it("reads the SDK from bun.lock", () => {
    const lock = `"@anthropic-ai/claude-agent-sdk": ["@anthropic-ai/claude-agent-sdk@0.3.330", "", {}],
    "@anthropic-ai/claude-agent-sdk-linux-x64": ["@anthropic-ai/claude-agent-sdk-linux-x64@0.3.331", ""],`;
    expect(sdkVersionFromBunLock(lock)).toBe("0.3.330");
    expect(() => sdkVersionFromBunLock("{}")).toThrow(/does not resolve/);
  });

  it("reads the SDK from the review's package, exact and as locked", () => {
    const { manifest, lock } = sdkPackage("0.3.334");
    expect(sdkVersionFromPackage(manifest, lock)).toBe("0.3.334");
    const range = sdkPackage("^0.3.334", "0.3.334");
    expect(() => sdkVersionFromPackage(range.manifest, range.lock)).toThrow();
    const stale = sdkPackage("0.3.335", "0.3.334");
    expect(() => sdkVersionFromPackage(stale.manifest, stale.lock)).toThrow(
      /package.json says 0.3.335 but package-lock.json says 0.3.334/,
    );
  });

  it("reads Bun from action.yml", () => {
    expect(
      bunVersionFromActionYml("      with:\n        bun-version: 1.4.4\n"),
    ).toBe("1.4.4");
    expect(bunVersionFromActionYml("  bun-version: '1.4.4'\n")).toBe("1.4.4");
    expect(() => bunVersionFromActionYml("name: x")).toThrow(/found 0/);
    expect(() =>
      bunVersionFromActionYml("  bun-version: 1.4.4\n  bun-version: 1.4.5\n"),
    ).toThrow(/found 2/);
  });

  it("parses the registry, manifest and release records", () => {
    expect(
      claudeCodeVersionFromSdkEntry({ claudeCodeVersion: "2.1.330" }),
    ).toBe("2.1.330");
    expect(() =>
      claudeCodeVersionFromSdkEntry({ claudeCodeVersion: "latest" }),
    ).toThrow();
    expect(() => claudeCodeVersionFromSdkEntry({})).toThrow();
    expect(
      checksumFromManifest({ platforms: { "linux-x64": { checksum: SUM_A } } }),
    ).toBe(SUM_A);
    expect(() =>
      checksumFromManifest({ platforms: { "linux-x64": { checksum: "x" } } }),
    ).toThrow();
    expect(
      tarballUrlFromVersion({ dist: { tarball: "https://r.example/x.tgz" } }),
    ).toBe("https://r.example/x.tgz");
    expect(() =>
      tarballUrlFromVersion({ dist: { tarball: "nope" } }),
    ).toThrow();
    const release = {
      assets: [
        { name: "other.zip", digest: `sha256:${SUM_B}` },
        { name: "bun-linux-x64.zip", digest: `sha256:${SUM_A}` },
      ],
    };
    expect(digestFromRelease(release, "bun-linux-x64.zip")).toBe(SUM_A);
    expect(() => digestFromRelease(release, "missing.zip")).toThrow(
      /no sha256/,
    );
    // The registry sends a JSON null for an asset with no digest.
    const nullDigest: unknown = JSON.parse(
      '{"assets":[{"name":"a","digest":null}]}',
    );
    expect(() => digestFromRelease(nullDigest, "a")).toThrow(/no sha256/);
  });

  it("finds a file's sum in SHASUMS256.txt", () => {
    const text = `${SUM_B}  bun-darwin-x64.zip\n${SUM_A}  bun-linux-x64.zip\n`;
    expect(sumFromShasums(text, "bun-linux-x64.zip")).toBe(SUM_A);
    expect(() => sumFromShasums(text, "bun-linux-arm.zip")).toThrow(/no sum/);
  });

  it("reads a file out of a tarball and hashes it", () => {
    const body = "x".repeat(700);
    const tgz = tar({ "package/other": "no", "package/claude": body });
    const bytes = fileFromTgz(tgz, "package/claude");
    expect(new TextDecoder().decode(bytes)).toBe(body);
    expect(sha256Hex(bytes)).toBe(
      createHash("sha256").update(body).digest("hex"),
    );
    expect(() => fileFromTgz(tgz, "package/missing")).toThrow(
      /no package\/missing/,
    );
  });

  it("makes disagreement an error", () => {
    expect(agree("sum", ["a", "1"], ["b", "1"])).toBe("1");
    expect(() => agree("sum", ["a", "1"], ["b", "2"])).toThrow(
      /a says 1 but b says 2/,
    );
  });
});

describe("resolving the pins", () => {
  const body = "claude-binary";
  const claudeSum = sha256Hex(new TextEncoder().encode(body));
  const tgz = tar({ "package/claude": body });

  function routes(overrides: Record<string, () => Response> = {}) {
    const table: Record<string, () => Response> = {
      "https://raw.githubusercontent.com/anthropics/claude-code-action/v9/bun.lock":
        () =>
          new Response(
            '"@anthropic-ai/claude-agent-sdk": ["@anthropic-ai/claude-agent-sdk@0.9.0", ""],',
          ),
      "https://raw.githubusercontent.com/anthropics/claude-code-action/v9/action.yml":
        () => new Response("        bun-version: 1.9.9\n"),
      "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.9.0": () =>
        Response.json({ claudeCodeVersion: "2.9.9" }),
      "https://downloads.claude.ai/claude-code-releases/2.9.9/manifest.json":
        () =>
          Response.json({
            platforms: { "linux-x64": { checksum: claudeSum } },
          }),
      "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/2.9.9":
        () =>
          Response.json({
            dist: { tarball: "https://registry.npmjs.org/t.tgz" },
          }),
      "https://registry.npmjs.org/t.tgz": () => new Response(Buffer.from(tgz)),
      "https://github.com/oven-sh/bun/releases/download/bun-v1.9.9/SHASUMS256.txt":
        () => new Response(`${SUM_A}  bun-linux-x64.zip\n`),
      "https://api.github.com/repos/oven-sh/bun/releases/tags/bun-v1.9.9": () =>
        Response.json({
          assets: [{ name: "bun-linux-x64.zip", digest: `sha256:${SUM_A}` }],
        }),
      ...overrides,
    };
    return (url: string, init?: RequestInit): Promise<Response> => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      const route = table[url];
      return Promise.resolve(
        route ? route() : new Response("", { status: 404 }),
      );
    };
  }

  it("resolves every pin from the action's tag", async () => {
    await expect(resolveActionPins("v9", routes())).resolves.toEqual({
      BUN_VERSION: "1.9.9",
      BUN_SHA256: SUM_A,
      CLAUDE_CODE_VERSION: "2.9.9",
      CLAUDE_CODE_SHA256: claudeSum,
    });
  });

  it("fails when the manifest and the tarball disagree", async () => {
    const fetcher = routes({
      "https://downloads.claude.ai/claude-code-releases/2.9.9/manifest.json":
        () =>
          Response.json({ platforms: { "linux-x64": { checksum: SUM_B } } }),
    });
    await expect(resolveActionPins("v9", fetcher)).rejects.toThrow(
      /manifest.json says/,
    );
  });

  it("fails when the Bun sources disagree", async () => {
    const fetcher = routes({
      "https://api.github.com/repos/oven-sh/bun/releases/tags/bun-v1.9.9": () =>
        Response.json({
          assets: [{ name: "bun-linux-x64.zip", digest: `sha256:${SUM_B}` }],
        }),
    });
    await expect(resolveActionPins("v9", fetcher)).rejects.toThrow(
      /SHASUMS256.txt says/,
    );
  });

  it("fails on an HTTP error", async () => {
    const fetcher = routes({
      "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.9.0": () =>
        new Response("", { status: 500 }),
    });
    await expect(resolveActionPins("v9", fetcher)).rejects.toThrow(/HTTP 500/);
  });

  it("gives each workflow the pins of its own source, which may differ", async () => {
    const older = "older-binary";
    const olderSum = sha256Hex(new TextEncoder().encode(older));
    const olderTgz = tar({ "package/claude": older });
    const { manifest, lock } = sdkPackage("0.8.0");
    const files: Record<string, string> = {
      "scripts/dependabot-review/package.json": manifest,
      "scripts/dependabot-review/package-lock.json": lock,
      ".github/workflows/dependabot-pr.yml": "the SDK's workflow",
      ".github/workflows/a11y-review.yml":
        "      - uses: anthropics/claude-code-action@v9\n",
    };
    const fetcher = routes({
      "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.8.0": () =>
        Response.json({ claudeCodeVersion: "2.8.8" }),
      "https://downloads.claude.ai/claude-code-releases/2.8.8/manifest.json":
        () =>
          Response.json({ platforms: { "linux-x64": { checksum: olderSum } } }),
      "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/2.8.8":
        () =>
          Response.json({
            dist: { tarball: "https://registry.npmjs.org/older.tgz" },
          }),
      "https://registry.npmjs.org/older.tgz": () =>
        new Response(Buffer.from(olderTgz)),
    });
    await expect(
      resolveTargets((file) => files[file] ?? "", fetcher),
    ).resolves.toEqual([
      {
        file: ".github/workflows/dependabot-pr.yml",
        source: "claude-agent-sdk 0.8.0",
        text: "the SDK's workflow",
        expected: new Map([
          ["CLAUDE_CODE_VERSION", "2.8.8"],
          ["CLAUDE_CODE_SHA256", olderSum],
        ]),
      },
      {
        file: ".github/workflows/a11y-review.yml",
        source: "claude-code-action v9",
        text: files[".github/workflows/a11y-review.yml"],
        expected: new Map([
          ["BUN_VERSION", "1.9.9"],
          ["BUN_SHA256", SUM_A],
          ["CLAUDE_CODE_VERSION", "2.9.9"],
          ["CLAUDE_CODE_SHA256", claudeSum],
        ]),
      },
    ]);
  });
});
