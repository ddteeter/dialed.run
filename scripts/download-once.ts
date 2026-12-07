import { closeSync, openSync, renameSync, writeFileSync } from "node:fs";

import { isMissing } from "./read-if-present";

/**
 * Downloads `url` to `to`, unless an earlier run already did, so a script
 * that failed partway runs again without fetching it again. Whether `to`
 * is there is learned by opening it, not by a check followed by a write:
 * the file can change between the two (#1654). The bytes go to a
 * `.part` file first and are renamed into place, so a run stopped
 * mid-write leaves no short file to be taken for a finished one.
 */
export async function downloadOnce(
  url: string,
  to: string,
  timeoutMs: number,
): Promise<void> {
  if (isPresent(to)) return;
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${url}: ${String(response.status)}`);
  const part = `${to}.part`;
  writeFileSync(part, new Uint8Array(await response.arrayBuffer()));
  renameSync(part, to);
}

function isPresent(file: string): boolean {
  try {
    closeSync(openSync(file, "r"));
    return true;
  } catch (error: unknown) {
    if (isMissing(error)) return false;
    throw error;
  }
}
