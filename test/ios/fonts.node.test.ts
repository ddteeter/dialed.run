/**
 * The app's font files are the upstream ones `SOURCES.md` names, byte for
 * byte, each with its licence (DES-06, #1946; design 382).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

import { expect, it } from "vitest";

const FOLDER = "ios/App/Resources/Fonts";

/**
 * Each file `SOURCES.md` lists, with its SHA-256.
 */
function listedFiles(): Readonly<Record<string, string>> {
  const rows = readFileSync(`${FOLDER}/SOURCES.md`, "utf8").matchAll(
    /^\| ([\w-]+\.\w+) +\| \S+ +\| ([\da-f]{64}) +\| <https:\/\//gmu,
  );
  return Object.fromEntries(
    [...rows].map(([, file, hash]) => [String(file), String(hash)]),
  );
}

it("holds each font to its recorded source", () => {
  const files = readdirSync(FOLDER).filter((file) => file !== "SOURCES.md");
  const hashes = files.map((file) => {
    const bytes = readFileSync(`${FOLDER}/${file}`);
    return [file, createHash("sha256").update(bytes).digest("hex")];
  });
  expect(files.filter((file) => file.endsWith(".ttf"))).toHaveLength(7);
  expect(Object.fromEntries(hashes)).toStrictEqual(listedFiles());
});

it("ships each family's licence beside it", () => {
  for (const family of ["Archivo", "ArchivoBlack", "IBMPlexMono"])
    expect(readFileSync(`${FOLDER}/${family}-OFL.txt`, "utf8")).toMatch(
      /Copyright[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/iu,
    );
});
