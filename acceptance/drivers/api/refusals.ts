import { ZodError } from "zod";

import { fieldOf, refused, type Refusal } from "../../dsl";
import { ForbiddenError, NotFoundError } from "../../../src/lib/errors";

/**
 * What the in-process service layer throws, read as the DSL's refusals:
 * an input its server function's schema refuses, a row the runner does
 * not own, and an act the rules forbid. Anything else is not a refusal,
 * and fails the spec as itself.
 */
export function refusalOf(error: unknown): Refusal | undefined {
  if (error instanceof ZodError)
    return refused("invalid", fieldOf(error.issues));
  if (error instanceof NotFoundError) return refused("not-found");
  if (error instanceof ForbiddenError) return refused("forbidden");
  return undefined;
}
