/**
 * Writes `ios/DesignContract/contract.json` from `design/` (DES-05, #1945;
 * design 382). Run through `ios/scripts/design-gen`:
 *
 *   design-gen                        writes it
 *   design-gen --check                exits 1 and names each value that is
 *                                     not what `design/` says now
 *   design-gen --report-provisional   lists the guesses Design has not ruled
 *
 * What the file holds is decided in `ios-contract.ts`; only the reading and
 * the writing are here and in `ios-contract-files.ts`.
 */
import { writeFileSync } from "node:fs";

import { contractDifferences, provisionalReport } from "./ios-contract";
import {
  CONTRACT,
  contractText,
  readJson,
  readContract,
  PROVISIONAL,
} from "./ios-contract-files";

if (process.argv.includes("--report-provisional")) {
  const guesses = provisionalReport(readJson(PROVISIONAL));
  for (const guess of guesses) console.log(guess);
} else {
  const generated = await readContract(".");
  if (process.argv.includes("--check")) {
    const differences = contractDifferences(readJson(CONTRACT), generated);
    for (const difference of differences)
      console.error(`${CONTRACT}: ${difference}`);
    if (differences.length > 0) process.exitCode = 1;
  } else {
    writeFileSync(CONTRACT, contractText(generated));
    console.log(`wrote ${CONTRACT}`);
  }
}
