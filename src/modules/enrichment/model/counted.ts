import type { ExtractedProduct } from "../../../lib/contracts";
import type { ReceiptFor } from "../../ops/limits";

/**
 * What one model call is paid with: one of the hour's model calls, the
 * operator's own press (the Desk's re-run, owner, 2026-11-21), or the
 * owner's eval on their own machine and key (`eval/`).
 */
export type ModelReceipt = ReceiptFor<"model-call" | "operator" | "owner only">;

/**
 * The extraction model as enrichment asks it: each call takes the receipt
 * it spends before it reaches the provider. The contract's
 * `ExtractionModel` lives in lib, which cannot name a receipt, so the
 * counted door sits here, as weather's does.
 */
export interface CountedExtractionModel {
  extract(
    receipt: ModelReceipt,
    pageText: string,
    hint: { url: string },
  ): Promise<ExtractedProduct>;
}

/**
 * The model with the receipt its one call on a page spends: what the
 * model's turn after the ladder takes, so the model is never asked
 * without one. Kept in memory for one consume, never in a message or a
 * row: a retry claims afresh.
 */
export interface ModelTurn {
  readonly model: CountedExtractionModel;
  readonly receipt: ModelReceipt;
}
