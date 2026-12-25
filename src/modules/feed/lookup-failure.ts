import { classifyFailure } from "../../ui";

/**
 * What a read that failed says, in Find a runner and Your conditions:
 * the runner was only looking something up, so our end's failure asks
 * them to try again rather than saying nothing changed, as a save's does
 * (the owner's wording, 2026-12-24). Every other cause, a dropped
 * connection among them, is said as `classifyFailure` says it.
 */
export function lookupFailure(error: unknown): string {
  const failure = classifyFailure(error);
  return failure.kind === "server"
    ? "We had a problem on our end. Try again."
    : failure.message;
}
