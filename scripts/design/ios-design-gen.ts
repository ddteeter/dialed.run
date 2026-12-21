/**
 * Writes the iOS design contract from `design/` (DES-05, #1945; design 382):
 * `ios/DesignContract/contract.json`, and from it the Swift in
 * `DialedDesignCore`'s `Generated/`. Run through `ios/scripts/design-gen`:
 *
 *   design-gen                        writes them
 *   design-gen --check                exits 1 and names each value, and each
 *                                     file, that is not what `design/` gives
 *   design-gen --report-provisional   lists the guesses Design has not ruled
 *
 * What they hold is decided in `ios-contract.ts` and `ios-swift.ts`; only
 * the reading and the writing are here and in `ios-contract-files.ts`.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { contractDifferences, provisionalReport } from "./ios-contract";
import {
  CONTRACT,
  contractText,
  GENERATED,
  readJson,
  readContract,
  PROVISIONAL,
  swiftDifferences,
} from "./ios-contract-files";
import { swiftFiles } from "./ios-swift";

if (process.argv.includes("--report-provisional")) {
  const guesses = provisionalReport(readJson(PROVISIONAL));
  for (const guess of guesses) console.log(guess);
} else {
  const contract = await readContract(".");
  const swift = swiftFiles(contract);
  if (process.argv.includes("--check")) {
    const differences = [
      ...contractDifferences(readJson(CONTRACT), contract).map(
        (difference) => `${CONTRACT}: ${difference}`,
      ),
      ...swiftDifferences(".", swift).map(
        (difference) => `${GENERATED}: ${difference}`,
      ),
    ];
    for (const difference of differences) console.error(difference);
    if (differences.length > 0) process.exitCode = 1;
  } else {
    writeFileSync(CONTRACT, contractText(contract));
    for (const [name, text] of swift)
      writeFileSync(path.join(GENERATED, name), text);
    console.log(`wrote ${CONTRACT} and ${String(swift.size)} files in ${GENERATED}`);
  }
}
