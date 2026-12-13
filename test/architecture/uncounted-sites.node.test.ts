import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Where a call goes uncounted as an operator's own press, or as the
 * owner's own (`Uncounted`'s "operator" and "owner only"): a counted sink
 * takes either in place of a count, so a queue path or a runner's request
 * that started passing one would spend nothing. Each place the app builds
 * one is listed here, with the press it stands for; a new one fails until
 * it is. "owner only" is built nowhere in the app: the owner's eval
 * (`eval/`) is its one maker.
 *
 * Read as text, by declaration: the top-level function or constant each
 * one is built in.
 */
const SITES: Readonly<Record<string, string>> = {
  "src/modules/account/access/invites.ts inviteFromRequest operator":
    "the Desk's invite from an access request",
  "src/modules/account/data/deletion-link.ts ageClosure operator":
    "the Desk's age closure",
  "src/modules/account/data/deletion-link.ts sendDeletionLink operator":
    "the Desk's deletion link",
  "src/modules/account/handles/username.ts forceRename operator":
    "the Desk's rename, its purge's default",
  "src/modules/enrichment/consume.ts operatorTurn operator":
    "the Desk's re-run of an extraction (reextract), owner 2026-11-21",
  "src/modules/feed/moderation/garment-moderation.ts removalWrites operator":
    "the Desk's removal of a garment photo",
  "src/modules/feed/moderation/moderation.ts authorNotice operator":
    "the Desk's notice to a removed entry's author",
  "src/modules/feed/moderation/moderation.ts moderateContent operator":
    "the Desk's Remove, takedown and quarantine, its purge's default",
  "src/modules/feed/moderation/removal-requests.ts decideRemovalRequest operator":
    "the Desk's decision on a removal request",
  "src/modules/safety/functions.ts banUserAction operator":
    "the Desk's ban, behind requireAdmin",
  "src/modules/safety/runners/bans.ts banEmail operator":
    "the Desk's closure notice",
  "src/modules/safety/runners/bans.ts reopenEmail operator":
    "the Desk's reopen notice",
};

const ROOT = path.resolve(import.meta.dirname, "../..");
const BUILT = /new Uncounted\("(?<reason>operator|owner only)"\)/gu;
const DECLARED =
  /^(?:export )?(?:async )?(?:function\*? |const |let )(?<name>[\w$]+)/u;

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((file) => /\.tsx?$/u.test(file))
    .map((file) => path.join(dir, file));
}

/**
Each `file declaration reason` that builds one, once per build.
*/
function sites(): string[] {
  return sourceFiles("src").flatMap((file) => {
    let declaration = "(module scope)";
    return readFileSync(path.join(ROOT, file), "utf8")
      .split("\n")
      .flatMap((line) => {
        declaration = DECLARED.exec(line)?.groups?.name ?? declaration;
        return Array.from(
          line.matchAll(BUILT),
          (built) => `${file} ${declaration} ${built.groups?.reason ?? ""}`,
        );
      });
  });
}

describe("an operator's or the owner's uncounted call", () => {
  it("is built only where a row here says whose press it is", () => {
    expect(sites().toSorted(byName)).toStrictEqual(
      Object.keys(SITES).toSorted(byName),
    );
  });

  it("finds a site it is told of", () => {
    // A scan that found nothing would pass the pin above for an empty list.
    expect(sites()).toContain(
      "src/modules/enrichment/consume.ts operatorTurn operator",
    );
  });
});
