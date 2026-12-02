import type { ExtractionModel } from "../../lib/contracts";
import { PageFetchError } from "./bounds";
import type { LadderResult } from "./ladder";
import { UnreadableAnswerError } from "./model/chat-completions";
import { modelPass } from "./model/rung";

/**
 * The model's turn after the ladder, and what it does to the recorded
 * rung: shared by a product's enrichment (`consume.ts`) and a link's read
 * (`link-reads/`), which read a page the same way.
 *
 * `llm` only when the model actually filled a blank — the column's job is
 * to say whether re-running would help, and a model that answered nothing
 * new leaves the deterministic rung as the honest deepest contributor.
 * Unconfigured, the model does not run and the ladder's answer is the
 * answer (law 5).
 */
export async function rungAfterModel(
  model: ExtractionModel | undefined,
  result: LadderResult,
  page: { html: string; url: string },
): Promise<LadderResult["rung"]> {
  if (model === undefined) return result.rung;
  const pass = await modelPass({ model }, result.extracted, page);
  return pass.didContribute ? "llm" : result.rung;
}

/**
 * A failure no retry changes: a page that refused, or a model with no
 * answer to read. Either fails the try and is acked; anything else is
 * thrown for the queue's own retries (law 3).
 */
export function isTerminalFailure(
  error: unknown,
): error is PageFetchError | UnreadableAnswerError {
  return (
    error instanceof PageFetchError || error instanceof UnreadableAnswerError
  );
}
