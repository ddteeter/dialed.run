import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import a11yReview from "../../.github/workflows/a11y-review.yml?raw";
import dependabotPr from "../../.github/workflows/dependabot-pr.yml?raw";
import {
  agree,
  bunVersionFromActionYml,
  checksumFromManifest,
  claudeCodeVersionFromSdkEntry,
  differences,
  digestFromRelease,
  fileFromTgz,
  readActionTag,
  readPins,
  resolvePins,
  sdkVersionFromBunLock,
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
      # the ones claude-code-action v1.0.1 names. A bump
      - name: Fetch
        env:
          BUN_VERSION: 1.0.0
          BUN_SHA256: ${SUM_A}
          CLAUDE_CODE_VERSION: 2.0.0
          CLAUDE_CODE_SHA256: ${SUM_A}
        run: echo "$BUN_VERSION"
      - uses: anthropics/claude-code-action@v1.0.1
`;

const NEW: Pins = {
  BUN_VERSION: "1.2.3",
  BUN_SHA256: SUM_B,
  CLAUDE_CODE_VERSION: "2.3.4",
  CLAUDE_CODE_SHA256: SUM_B,
};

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
    expect(readPins(WORKFLOW)).toEqual({
      BUN_VERSION: "1.0.0",
      BUN_SHA256: SUM_A,
      CLAUDE_CODE_VERSION: "2.0.0",
      CLAUDE_CODE_SHA256: SUM_A,
    });
    expect(() => readPins("jobs: {}")).toThrow(/BUN_VERSION/);
    expect(() => readPins(`${WORKFLOW}          BUN_VERSION: 1.0.9\n`)).toThrow(
      /found 2/,
    );
  });

  it("rewrites the four values and the comment, and nothing else", () => {
    const out = writePins(WORKFLOW, NEW, "v1.0.2");
    expect(readPins(out)).toEqual(NEW);
    expect(out).toContain("claude-code-action v1.0.2 names.");
    expect(out).toContain("uses: anthropics/claude-code-action@v1.0.1");
    expect(
      out
        .replaceAll("1.2.3", "1.0.0")
        .replaceAll("2.3.4", "2.0.0")
        .split(SUM_B)
        .join(SUM_A)
        .replace("v1.0.2", "v1.0.1"),
    ).toBe(WORKFLOW);
  });

  it("describes what differs", () => {
    expect(
      differences("f.yml", readPins(WORKFLOW), readPins(WORKFLOW)),
    ).toEqual([]);
    expect(differences("f.yml", readPins(WORKFLOW), NEW)).toEqual([
      "f.yml: BUN_VERSION is 1.0.0, expected 1.2.3",
      `f.yml: BUN_SHA256 is ${SUM_A}, expected ${SUM_B}`,
      "f.yml: CLAUDE_CODE_VERSION is 2.0.0, expected 2.3.4",
      `f.yml: CLAUDE_CODE_SHA256 is ${SUM_A}, expected ${SUM_B}`,
    ]);
  });

  it("holds the two real workflows to one tag and one set of pins", () => {
    expect(readActionTag(dependabotPr)).toBe(readActionTag(a11yReview));
    expect(readPins(dependabotPr)).toEqual(readPins(a11yReview));
    expect(dependabotPr).toContain(
      `claude-code-action ${readActionTag(dependabotPr)} names`,
    );
  });
});

describe("what the sources say", () => {
  it("reads the SDK from bun.lock", () => {
    const lock = `"@anthropic-ai/claude-agent-sdk": ["@anthropic-ai/claude-agent-sdk@0.3.330", "", {}],
    "@anthropic-ai/claude-agent-sdk-linux-x64": ["@anthropic-ai/claude-agent-sdk-linux-x64@0.3.331", ""],`;
    expect(sdkVersionFromBunLock(lock)).toBe("0.3.330");
    expect(() => sdkVersionFromBunLock("{}")).toThrow(/does not resolve/);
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

describe("resolvePins", () => {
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
    await expect(resolvePins("v9", routes())).resolves.toEqual({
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
    await expect(resolvePins("v9", fetcher)).rejects.toThrow(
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
    await expect(resolvePins("v9", fetcher)).rejects.toThrow(
      /SHASUMS256.txt says/,
    );
  });

  it("fails on an HTTP error", async () => {
    const fetcher = routes({
      "https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/0.9.0": () =>
        new Response("", { status: 500 }),
    });
    await expect(resolvePins("v9", fetcher)).rejects.toThrow(/HTTP 500/);
  });
});
