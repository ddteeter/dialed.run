/**
 * Writes the iOS design contract from `design/` (DES-05, #1945; design 382):
 * `ios/DesignContract/contract.json`, and from it the Swift in
 * `DialedDesignCore`'s `Generated/` and the app's colour and
 * icon assets. Run through `ios/scripts/design-gen`:
 *
 *   design-gen                        writes them
 *   design-gen --check                exits 1 and names each value, and each
 *                                     file, that is not what `design/` gives
 *   design-gen --report-provisional   lists the guesses Design has not ruled
 *
 * What they hold is decided in `ios-contract.ts` and `ios-swift.ts`; only
 * the reading and the writing are here and in `ios-contract-files.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { contractDifferences, provisionalReport } from "./ios-contract";
import {
  CONTRACT,
  COLOR_ASSETS,
  contractText,
  GENERATED,
  generatedDifferences,
  ICON_ASSETS,
  readJson,
  readContract,
  PROVISIONAL,
} from "./ios-contract-files";
import { colorAssets, iconAssets, swiftFiles } from "./ios-swift";

if (process.argv.includes("--report-provisional")) {
  const guesses = provisionalReport(readJson(PROVISIONAL));
  for (const guess of guesses) console.log(guess);
} else {
  const contract = await readContract(".");
  const generated = [
    [GENERATED, swiftFiles(contract)],
    [COLOR_ASSETS, colorAssets(contract)],
    [ICON_ASSETS, iconAssets(contract)],
  ] as const;
  if (process.argv.includes("--check")) {
    const differences = contractDifferences(readJson(CONTRACT), contract).map(
      (difference) => `${CONTRACT}: ${difference}`,
    );
    for (const [folder, files] of generated)
      for (const difference of generatedDifferences(".", folder, files))
        differences.push(`${folder}: ${difference}`);
    for (const difference of differences) console.error(difference);
    if (differences.length > 0) process.exitCode = 1;
  } else {
    writeFileSync(CONTRACT, contractText(contract));
    for (const [folder, files] of generated)
      for (const [name, text] of files) {
        const file = path.join(folder, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    console.log(`wrote ${CONTRACT}, ${GENERATED}, ${COLOR_ASSETS} and ${ICON_ASSETS}`);
  }
}
