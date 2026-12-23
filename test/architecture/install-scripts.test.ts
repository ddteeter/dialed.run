import { describe, expect, it } from "vitest";
import { z } from "zod";

import npmrc from "../../.npmrc?raw";
import lockSource from "../../package-lock.json?raw";
import manifestSource from "../../package.json?raw";

/**
 * SA-L10: a dependency's install script runs only when `allowScripts`
 * names the package, and any other fails the install. Both settings are
 * npm 11.19's; `engine-strict` with the `engines` floor stops an older
 * npm, which would ignore them, from installing at all.
 *
 * Entries are bare names, so any version of a named package may run its
 * script: pinning a version would fail CI on every esbuild or workerd
 * bump until someone re-approved it.
 */

const workflows: Record<string, string> = import.meta.glob(
  "../../.github/workflows/*.yml",
  { query: "?raw", import: "default", eager: true },
);

const manifest = z
  .looseObject({
    allowScripts: z.record(z.string(), z.boolean()),
    engines: z.looseObject({ node: z.string(), npm: z.string() }),
  })
  .parse(JSON.parse(manifestSource));

const lockEntry = z.looseObject({ hasInstallScript: z.boolean().optional() });

const lock = z
  .looseObject({ packages: z.record(z.string(), lockEntry) })
  .parse(JSON.parse(lockSource));

const byName = (left: string, right: string): number =>
  left.localeCompare(right);

const settings = npmrc
  .split("\n")
  .filter((line) => line.trim() !== "" && !line.startsWith("#"));

const isLatest24 = (block: string): boolean =>
  /node-version: "?24"?\n/u.test(block) && block.includes("check-latest: true");

describe("install scripts", () => {
  it("fail the install unless allowed, on an npm that knows the rule", () => {
    expect(settings.toSorted(byName)).toStrictEqual([
      "engine-strict=true",
      "strict-allow-scripts=true",
    ]);
    expect(manifest.engines.npm).toBe(">=11.19.0");
    // 24.20.0 is the first Node 24 that ships npm 11.19.
    expect(manifest.engines.node).toBe("^24.20.0 || >=26");
  });

  it("are named by bare name for exactly the locked packages that have one", () => {
    const scripted = Object.entries(lock.packages)
      .filter(([, entry]) => entry.hasInstallScript === true)
      .map(([path]) => path.slice(path.lastIndexOf("node_modules/") + 13));
    expect(Object.keys(manifest.allowScripts).toSorted(byName)).toStrictEqual(
      [...new Set(scripted)].toSorted(byName),
    );
    // `false` refuses a package's script without failing the install.
    // @sentry/cli's binary comes through its platform package, so its own
    // script is refused (owner, 2026-11-30, #1244). @scarf/scarf comes
    // with Spectral, and its script only reports the install (owner,
    // 2026-12-12, design 371).
    const refused = Object.entries(manifest.allowScripts)
      .filter(([, isAllowed]) => !isAllowed)
      .map(([name]) => name);
    expect(refused).toStrictEqual(["@scarf/scarf", "@sentry/cli"]);
  });

  it("name no other package manager's allowlist", () => {
    expect(JSON.parse(manifestSource)).not.toHaveProperty("pnpm");
  });

  it("run on a Node that meets the floor in every workflow", () => {
    // On a bare `24` without check-latest, setup-node takes a cached Node
    // 24 that may predate 24.20, and engine-strict then fails the install.
    // The floor itself as the version needs no check-latest: a cached Node
    // below it does not match (owner, 2026-12-22, for `mutation.yml`).
    const floor = manifest.engines.node.replace(/ \|\| .+$/u, "");
    const setups = Object.values(workflows).flatMap((source) =>
      Array.from(
        source.matchAll(/uses: actions\/setup-node@.+\n(?: {8}.+\n){1,5}/gu),
        (match) => match[0],
      ),
    );
    expect(setups.length).toBeGreaterThanOrEqual(7);
    const loose = setups.filter(
      (block) =>
        !isLatest24(block) && !block.includes(`node-version: "${floor}"\n`),
    );
    expect(loose).toStrictEqual([]);
  });
});
