/**
 * Builds the SQL that loads GeoNames' cities into the weather database
 * (#967, design 343), for Find.
 *
 * `npx tsx scripts/load-cities.ts <work-dir>` downloads GeoNames'
 * `cities1000` (places of 1,000 people or more, CC BY 4.0), its
 * first-level divisions and its countries, and writes
 * `<work-dir>/cities-sql/NNN.sql`: every city and each of its names
 * (`load-cities/rows.ts`) as `INSERT OR REPLACE`, stamped with this load's
 * time, then a last file that deletes every row an earlier load left,
 * and `counts.json`, how many cities and names a whole load holds.
 *
 * CI builds it when the production `cities` table is empty, and the deploy
 * runs each file, in order, before the new version takes traffic (the
 * cities jobs in `.github/workflows/ci.yml`). Re-running a file, or the
 * whole load, is harmless (law 1), and a load cut off part way is
 * finished by running it again: nothing is swept until the last file.
 *
 * Needs `unzip` at one of the paths below.
 */
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

import { type Table } from "drizzle-orm";
import { z } from "zod";

import {
  insertStatements,
  readCityLine,
  readCountries,
  readRegions,
  sweepStatements,
  type SqlValue,
} from "./load-cities/rows";
import { downloadOnce } from "./download-once";
import { cities, cityNames } from "../src/db/schema-weather";
import { nowSeconds } from "../src/lib/now";

const [workArgument] = z
  .tuple([z.string().min(1)])
  .parse(process.argv.slice(2));
const work = path.resolve(workArgument);
mkdirSync(work, { recursive: true });
const into = path.join(work, "cities-sql");

const GEONAMES = "https://download.geonames.org/export/dump";

/**
 * The most rows in one statement: a city row is about 150 bytes, so 400
 * keep a statement well under D1's 100 kB.
 */
const ROWS_PER_STATEMENT = 400;

/**
The most rows in one file, so a failed upload is retried a file at a time.
*/
const ROWS_PER_FILE = 50_000;

async function download(name: string): Promise<string> {
  const to = path.join(work, name);
  await downloadOnce(`${GEONAMES}/${name}`, to, 300_000);
  return to;
}

/**
 * `unzip`'s absolute path: the first of its usual places that holds it,
 * so nothing runs from whatever `PATH` says.
 */
function unzipTool(): string {
  const places = [
    "/usr/bin/unzip",
    "/opt/homebrew/bin/unzip",
    "/usr/local/bin/unzip",
  ];
  const found = places.find((place) => existsSync(place));
  if (found === undefined) {
    throw new Error(`unzip not found at ${places.join(" or ")}`);
  }
  return found;
}

/**
Rows, split into files of `ROWS_PER_FILE`, written from `next` onward.
*/
function writeFiles(
  next: number,
  table: Table,
  rows: readonly Readonly<Record<string, SqlValue>>[],
): number {
  let file = next;
  for (let start = 0; start < rows.length; start += ROWS_PER_FILE) {
    const statements = insertStatements(
      table,
      rows.slice(start, start + ROWS_PER_FILE),
      ROWS_PER_STATEMENT,
    );
    writeFileSync(
      path.join(into, `${String(file).padStart(3, "0")}.sql`),
      `${statements.join("\n")}\n`,
    );
    file += 1;
  }
  return file;
}

const zip = await download("cities1000.zip");
const regions = readRegions(
  readFileSync(await download("admin1CodesASCII.txt"), "utf8"),
);
const countries = readCountries(
  readFileSync(await download("countryInfo.txt"), "utf8"),
);
const table = path.join(work, "cities1000.txt");
if (!existsSync(table)) {
  execFileSync(unzipTool(), ["-o", zip, "-d", work], { stdio: "inherit" });
}

const loadedAt = nowSeconds();
const cityRows: (typeof cities.$inferInsert)[] = [];
const nameRows: (typeof cityNames.$inferInsert)[] = [];
const lines = createInterface({ input: createReadStream(table, "utf8") });
for await (const line of lines) {
  const read = readCityLine(line, regions, countries);
  if (read === undefined) continue;
  cityRows.push({ ...read.city, loadedAt });
  for (const [key, isMain] of read.keys) {
    nameRows.push({ key, cityId: read.city.id, isMain, loadedAt });
  }
}

rmSync(into, { recursive: true, force: true });
mkdirSync(into);
const afterCities = writeFiles(1, cities, cityRows);
const last = writeFiles(afterCities, cityNames, nameRows);
const sweep = path.join(into, `${String(last).padStart(3, "0")}.sql`);
writeFileSync(sweep, `${sweepStatements(loadedAt).join("\n")}\n`);
// What a whole load leaves, for the deploy to tell a finished load from
// one cut off part way, which it runs again.
writeFileSync(
  path.join(into, "counts.json"),
  JSON.stringify({ cities: cityRows.length, names: nameRows.length }),
);

console.log(
  `${String(cityRows.length)} cities and ${String(nameRows.length)} names in ${String(last)} files. Run each, in order:\n` +
    `for file in ${into}/*.sql; do npx wrangler d1 execute dialed-weather --remote --yes --file "$file" || break; done`,
);
