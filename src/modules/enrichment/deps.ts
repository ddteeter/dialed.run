import type { PrimaryCoreDb } from "../../env";
import type { runLadder } from "./ladder";
import type { CountedExtractionModel } from "./model/counted";

/**
 * What a consumer of the enrichment queue is handed: the product job's
 * (`consume.ts`) and a link's read (`link-reads/`), which read a page the
 * same way.
 */
export interface EnrichmentDeps {
  db: PrimaryCoreDb;
  captureException: (error: unknown, context: Record<string, string>) => void;
  /**
  Injected so the workers pool can hand the consumer a page without a
  network; production passes nothing and gets `fetch`.
  */
  fetchImpl?: typeof fetch | undefined;
  /**
  `FIRECRAWL_API_KEY`, read from `env` by the caller. Absent means a refused
  page is a failed fetch.
  */
  proxyApiKey?: string | undefined;
  /**
  The LLM rung, built by the caller from `OPENAI_API_KEY` and the owner's
  model choice (D-32). Absent means the declared rungs are the answer.
  */
  model?: CountedExtractionModel | undefined;
  /**
   * Safety's `isDeniedOnLanding`: records where a link landed and answers
   * whether it is denied, by its own domain or the landing's (R-176,
   * design 171). Passed in because enrichment importing safety would close
   * a cycle through ops, and required because a consumer without it would
   * read denied pages again.
   */
  isLandingDenied: (link: string, landedUrl: string) => Promise<boolean>;
  /**
  The ladder a fetched page is read by, so a test can stand in one that
  fails part-way; production passes nothing and gets `runLadder`.
  */
  ladder?: typeof runLadder | undefined;
}
