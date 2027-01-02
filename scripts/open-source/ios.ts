/**
 * What the iOS app bundles, for `/open-source` (#2141, design 414): its
 * fonts, from the licence beside each, and its Swift packages, from the
 * pins of the packages that declare them and the licence text committed
 * beside those. The page adds it once the app is out
 * (`IS_IOS_APP_OUT`, `account/terms/open-source.ts`).
 *
 * It is a file of its own, made from `ios/` and the web's font names
 * alone, so an npm update never changes it, and `oss-list-commit.yml`,
 * which commits the web's list for Dependabot, need not know it.
 *
 * Every pin counts, transitive ones too. `ios/Tools` is not read: it
 * builds the app and is not in it.
 */
import { readdirSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import {
  holdersOf,
  sameWords,
  shippedList,
  type Bundled,
  type ListedPiece,
} from "../../src/modules/account/terms/licence-text";
import { readIfPresent } from "../read-if-present";

const FONTS = path.join("ios", "App", "Resources", "Fonts");
const DEPENDENCIES = path.join("ios", "Packages", "Dependencies");
/**
 * The packages that may declare one from elsewhere
 * (`ios-package-graph.node.test.ts`). Each has a `Licences` folder.
 */
const DECLARING = [
  DEPENDENCIES,
  path.join("ios", "Packages", "DialedCrashReporting"),
];

export interface IosPart {
  readonly type: readonly ListedPiece[];
  readonly packages: readonly ListedPiece[];
  /**
  Each licence's text, once.
  */
  readonly licences: Readonly<Record<string, string>>;
}

const pinSchema = z.object({
  identity: z.string().min(1),
  location: z.string(),
  state: z.object({ version: z.string().min(1) }),
});
const resolvedSchema = z.object({ pins: z.array(pinSchema) });

/**
 * The SPDX id of a licence's text. SwiftPM has no field for it, so it is
 * read from the words, and a licence not known here stops the build: its
 * id and its name on the page are someone's to choose.
 */
function licenceIdOf(name: string, text: string): string {
  const words = sameWords(text);
  if (words.includes("apache license version 2 0")) return "Apache-2.0";
  if (words.includes("permission is hereby granted free of charge")) {
    return "MIT";
  }
  throw new Error(
    `${name}: a licence scripts/open-source/ios.ts does not know. Add its SPDX id there.`,
  );
}

/**
Whether a line of `file`, comments aside, matches; false with no file.
*/
function hasLine(file: string, pattern: RegExp, comment: string): boolean {
  return (readIfPresent(file) ?? "")
    .split("\n")
    .some((line) => pattern.test(line.split(comment, 1)[0] ?? ""));
}

function bundledPins(root: string): readonly Bundled[] {
  const project = path.join("ios", "project.yml");
  if (hasLine(path.join(root, project), /\b(?:url|github):/u, "#")) {
    throw new Error(
      `${project} declares a package from elsewhere. Declare it in ${DEPENDENCIES}, where its pin and its licence are read.`,
    );
  }
  return DECLARING.flatMap((folder) => pinsOf(root, folder));
}

function pinsOf(root: string, folder: string): readonly Bundled[] {
  const licences = path.join(folder, "Licences");
  const resolved = readIfPresent(path.join(root, folder, "Package.resolved"));
  if (resolved === undefined) {
    const manifest = path.join(folder, "Package.swift");
    if (hasLine(path.join(root, manifest), /\.package\(/u, "//")) {
      throw new Error(`${manifest} declares packages with no Package.resolved`);
    }
    return [];
  }
  const { pins } = resolvedSchema.parse(JSON.parse(resolved));
  const missing: string[] = [];
  const bundled: Bundled[] = [];
  for (const { identity, location, state } of pins) {
    const text = readIfPresent(path.join(root, licences, `${identity}.txt`));
    if (text === undefined || text.trim() === "") {
      missing.push(`${identity} ${state.version}`);
      continue;
    }
    bundled.push({
      name: identity,
      version: state.version,
      identifier: licenceIdOf(identity, text),
      text,
      homepage: location.replace(/\.git$/u, ""),
      notice: readIfPresent(
        path.join(root, licences, `${identity}-NOTICE.txt`),
      ),
    });
  }
  if (missing.length > 0) {
    throw new Error(
      `the iOS app bundles these with no licence text: ${missing.join(", ")}. Copy each one's licence, at that version, to ${licences}/<identity>.txt, and its NOTICE file, if it has one, to <identity>-NOTICE.txt.`,
    );
  }
  return bundled;
}

/**
A font's row, and its licence's own words.
*/
interface Font {
  readonly row: ListedPiece;
  readonly body: string;
}

const FONT_TITLE = "SIL OPEN FONT LICENSE";
const FONT_FILE = /\.(?:ttf|otf)$/iu;

/**
 * Each family the app's font files belong to: `Archivo-Bold.ttf` is
 * Archivo's, and `Archivo-OFL.txt` is its licence. Its name as people
 * write it, and its project, are the web's row for the same family.
 */
function bundledFont(
  root: string,
  family: string,
  webFonts: readonly ListedPiece[],
): Font {
  const file = path.join(FONTS, `${family}-OFL.txt`);
  const text = readIfPresent(path.join(root, file));
  const at = text?.indexOf(FONT_TITLE) ?? -1;
  if (text === undefined || at === -1) {
    throw new Error(`the iOS app bundles ${family} with no ${file}`);
  }
  const copyright = holdersOf(text.slice(0, at));
  if (copyright === undefined) {
    throw new Error(`${file} names no copyright holder`);
  }
  const known = webFonts.find(
    (piece) => piece.name.replaceAll(" ", "") === family,
  );
  if (known === undefined) {
    throw new Error(
      `the iOS app bundles ${family}, which the web does not serve: scripts/open-source/ios.ts needs its name and its project's address`,
    );
  }
  return { row: { ...known, copyright }, body: text.slice(at).trim() };
}

function bundledFonts(
  root: string,
  webFonts: readonly ListedPiece[],
): readonly Font[] {
  const files = readdirSync(path.join(root, FONTS)).filter((file) =>
    FONT_FILE.test(file),
  );
  const families = new Set(
    files.map((file) => String(file.split(/[-.]/u, 1)[0])),
  );
  return Array.from(families, (family) => bundledFont(root, family, webFonts));
}

/**
 * What the app bundles, from the files under `root`. `webFonts` are the
 * web list's type rows.
 */
export function iosPart(
  root: string,
  webFonts: readonly ListedPiece[],
): IosPart {
  const fonts = bundledFonts(root, webFonts);
  const [first] = fonts;
  if (first === undefined) throw new Error(`no font in ${FONTS}`);
  const { packages, licences } = shippedList(bundledPins(root));
  return {
    type: fonts
      .map(({ row, body }) =>
        sameWords(body) === sameWords(first.body)
          ? row
          : { ...row, text: body },
      )
      .toSorted((a, b) => a.name.localeCompare(b.name)),
    packages,
    licences: { ...licences, [first.row.licence]: first.body },
  };
}
