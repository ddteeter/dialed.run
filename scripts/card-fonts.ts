/**
 * Builds the faces and emoji a share card falls back to (#966, design 343),
 * and writes the table the Worker reads them by.
 *
 * `npx tsx scripts/card-fonts.ts <work-dir>` downloads each Noto face
 * below at a pinned commit, cuts it into slices of its characters
 * (`card-fonts/slices.ts`; fontTools' `pyftsubset`, run with `uvx`, as
 * WOFF: satori reads no WOFF2), copies Noto Emoji's SVGs and flags at a
 * pinned tag, and writes:
 *
 * - `<work-dir>/fonts/…`, every file to upload, under the keys
 *   `og/card-assets.ts` names;
 * - `<work-dir>/upload.json`, the key and file pairs, for a look at what
 *   one run cut;
 * - `src/modules/ops/public-web/og/card-faces.json`, which slice holds
 *   which characters, committed so a card reads nothing to find one.
 *
 * CI runs it and uploads `<work-dir>/fonts/` to `dialed-static` (the
 * card-assets jobs in `.github/workflows/ci.yml`), once per change to the
 * faces: it fails if the table it writes differs from the committed one.
 * Re-running is harmless: a key is the same file each time, and a put
 * replaces it.
 *
 * Needs `uv` (for `uvx`) and `git` at one of the paths below.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { z } from "zod";

import {
  CARD_ASSET_PREFIX,
  sliceKey,
} from "../src/modules/ops/public-web/og/card-assets";
import { sliceCodepoints, type FaceRow } from "./card-fonts/slices";
import { downloadOnce } from "./download-once";

const NOTO_FONTS = "bfc31afe577504bc57290a92d067747a4331e3a3";
const NOTO_CJK = "Sans2.004";
const NOTO_EMOJI = "v2026-09-24-unicode18_0";

/**
 * fontTools at the version that cut the committed slices, so a rebuild in
 * CI reads the same characters and the table it writes is the one
 * committed.
 */
const FONTTOOLS = "fonttools==4.69.1";

function notoFont(family: string): string {
  return `https://raw.githubusercontent.com/notofonts/notofonts.github.io/${NOTO_FONTS}/fonts/${family}/unhinted/ttf/${family}-Regular.ttf`;
}

function notoCjk(region: string): string {
  return `https://raw.githubusercontent.com/notofonts/noto-cjk/${NOTO_CJK}/Sans/SubsetOTF/${region}/NotoSans${region}-Regular.otf`;
}

/**
 * The faces, in the order a card tries them when no face is for the
 * language satori saw (`og/card-assets.ts`): Noto Sans for Latin, Greek
 * and Cyrillic first; each script's face; the CJK faces, which also hold
 * Latin and kana, after those; symbols last. Each is a Noto family's
 * name after `NotoSans`, or a CJK region, with satori's name for the
 * language it is for, when satori has one.
 */
const SCRIPTS = [
  "Arabic ar-AR",
  "Hebrew he-IL",
  "Thai th-TH",
  "Bengali bn-IN",
  "Tamil ta-IN",
  "Malayalam ml-IN",
  "Telugu te-IN",
  "Devanagari devanagari",
  "Kannada kannada",
  "Armenian",
  "Georgian",
  "Ethiopic",
  "Gujarati",
  "Gurmukhi",
  "Sinhala",
  "Khmer",
  "Lao",
  "Myanmar",
];
const CJK = ["JP ja-JP", "KR ko-KR", "SC zh-CN", "TC zh-TW", "HK zh-HK"];
const SYMBOLS = ["Symbols", "Symbols2", "Math"];

interface FaceSource {
  name: string;
  url: string;
  locale?: string;
}

/**
 * A face's name in `STATIC`, from its family's: `Symbols2` is
 * `noto-sans-symbols-2`.
 */
function faceName(family: string): string {
  return `noto-sans-${family.replace(/(\d)/u, "-$1").toLowerCase()}`;
}

function sourceOf(line: string, url: (family: string) => string): FaceSource {
  const [family = "", locale] = line.split(" ", 2);
  return {
    name: faceName(family),
    url: url(family),
    ...(locale !== undefined && { locale }),
  };
}

const FACES: readonly FaceSource[] = [
  { name: "noto-sans", url: notoFont("NotoSans") },
  ...SCRIPTS.map((line) =>
    sourceOf(line, (family) => notoFont(`NotoSans${family}`)),
  ),
  ...CJK.map((line) => sourceOf(line, notoCjk)),
  ...SYMBOLS.map((line) =>
    sourceOf(line, (family) => notoFont(`NotoSans${family}`)),
  ),
];

/**
 * A tool's absolute path: the first of its usual places that holds it,
 * so nothing runs from whatever `PATH` says.
 */
function tool(name: string): string {
  const places = [
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
    path.join(homedir(), ".local/bin", name),
  ];
  const found = places.find((place) => existsSync(place));
  if (found === undefined) {
    throw new Error(`${name} not found at ${places.join(" or ")}`);
  }
  return found;
}

const cmapSchema = z.array(z.number().int().nonnegative());

const CMAP_READER =
  "import json,sys;from fontTools.ttLib import TTFont;print(json.dumps(sorted(TTFont(sys.argv[1]).getBestCmap())))";

function codepointsOf(font: string): number[] {
  const printed = execFileSync(
    tool("uvx"),
    ["--from", FONTTOOLS, "python", "-c", CMAP_READER, font],
    { encoding: "utf8", timeout: 600_000, killSignal: "SIGKILL" },
  );
  return cmapSchema.parse(JSON.parse(printed));
}

function subset(
  font: string,
  span: readonly [number, number],
  output: string,
): void {
  const [first, last] = span;
  execFileSync(
    tool("uvx"),
    [
      "--from",
      FONTTOOLS,
      "pyftsubset",
      font,
      `--unicodes=U+${first.toString(16)}-${last.toString(16)}`,
      "--flavor=woff",
      "--no-hinting",
      "--layout-features=*",
      `--output-file=${output}`,
    ],
    { stdio: "inherit", timeout: 600_000, killSignal: "SIGKILL" },
  );
}

interface Upload {
  key: string;
  file: string;
}

async function buildFace(
  work: string,
  face: FaceSource,
  uploads: Upload[],
): Promise<FaceRow> {
  const sources = path.join(work, "sources");
  mkdirSync(sources, { recursive: true });
  mkdirSync(path.join(work, CARD_ASSET_PREFIX, face.name), { recursive: true });
  const font = path.join(sources, `${face.name}${path.extname(face.url)}`);
  await downloadOnce(face.url, font, 120_000);
  const spans = sliceCodepoints(codepointsOf(font));
  for (const [index, span] of spans.entries()) {
    const key = sliceKey(face.name, index);
    const file = path.join(work, key);
    // A slice cut by an earlier run of the same pin is the same file.
    if (!existsSync(file)) subset(font, span, file);
    uploads.push({ key, file });
  }
  return {
    name: face.name,
    ...(face.locale !== undefined && { locale: face.locale }),
    slices: spans,
  };
}

/**
 * Noto Emoji's SVGs and its flags, at the pinned tag, each under the key
 * `emojiKey` reads, which is the file's own name: Noto names a flag by its
 * two regional indicators, as it names any other sequence.
 */
const EMOJI_FOLDERS = ["2D/svg", "third_party/region-flags/waved-svg"];

function buildEmoji(work: string): Upload[] {
  const clone = path.join(work, "noto-emoji");
  const git = tool("git");
  if (!existsSync(clone)) {
    execFileSync(
      git,
      [
        "clone",
        "--depth=1",
        "--filter=blob:none",
        "--sparse",
        `--branch=${NOTO_EMOJI}`,
        "https://github.com/googlefonts/noto-emoji.git",
        clone,
      ],
      { stdio: "inherit", timeout: 600_000, killSignal: "SIGKILL" },
    );
    execFileSync(
      git,
      ["-C", clone, "sparse-checkout", "set", ...EMOJI_FOLDERS],
      {
        stdio: "inherit",
        timeout: 600_000,
        killSignal: "SIGKILL",
      },
    );
  }
  const into = path.join(work, CARD_ASSET_PREFIX, "emoji");
  mkdirSync(into, { recursive: true });
  const uploads: Upload[] = [];
  for (const folder of EMOJI_FOLDERS) {
    const names = readdirSync(path.join(clone, folder));
    for (const name of names) {
      if (!/^emoji_u[\da-f_]+\.svg$/u.test(name)) continue;
      const file = path.join(into, name);
      copyFileSync(path.join(clone, folder, name), file);
      uploads.push({ key: `${CARD_ASSET_PREFIX}emoji/${name}`, file });
    }
  }
  return uploads;
}

const TABLE_FILE = "src/modules/ops/public-web/og/card-faces.json";

function writeTable(table: readonly FaceRow[]): void {
  writeFileSync(TABLE_FILE, JSON.stringify(table));
  execFileSync(
    process.execPath,
    [
      path.resolve("node_modules/prettier/bin/prettier.cjs"),
      "--write",
      TABLE_FILE,
    ],
    { stdio: "inherit", timeout: 600_000, killSignal: "SIGKILL" },
  );
}

const [workArgument] = z
  .tuple([z.string().min(1)])
  .parse(process.argv.slice(2));
const work = path.resolve(workArgument);
const uploads: Upload[] = [];
const table: FaceRow[] = [];
for (const face of FACES) table.push(await buildFace(work, face, uploads));
const emoji = buildEmoji(work);
writeTable(table);
const list = path.join(work, "upload.json");
writeFileSync(list, JSON.stringify([...uploads, ...emoji]));
console.log(
  `${String(uploads.length)} slices and ${String(emoji.length)} emoji, listed in ${list}.`,
);
