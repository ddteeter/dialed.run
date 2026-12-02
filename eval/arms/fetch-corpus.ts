import { setTimeout as delay } from "node:timers/promises";

import { CORPUS } from "../corpus";
import { cachedPage, fetchPage } from "../page-cache";
import { secret } from "../secrets";

/**
 * Fills the page cache (`eval/pages/`, gitignored) for every corpus URL,
 * so the arms and the gold labels read the same bytes. A page already
 * cached costs nothing.
 *
 * One at a time, and patient: Firecrawl's plan allows a handful of
 * requests a minute and answers 429 past it, so a refused page waits a
 * minute and tries again, up to five times.
 */
const ATTEMPTS = 5;
const WAIT_MS = 60_000;

async function fetchPatiently(url: string, apiKey: string): Promise<void> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const html = await fetchPage(url, apiKey);
      console.log(`  ok    ${String(html.length)}  ${url}`);
      return;
    } catch (error: unknown) {
      const why = error instanceof Error ? error.message : String(error);
      console.log(`  FAIL  (try ${String(attempt)}) ${why}`);
      await delay(WAIT_MS);
    }
  }
}

async function main(): Promise<void> {
  const firecrawl = secret("FIRECRAWL_API_KEY");
  for (const entry of CORPUS) {
    if (cachedPage(entry.url) === undefined) {
      await fetchPatiently(entry.url, firecrawl);
    }
  }
}

await main();
