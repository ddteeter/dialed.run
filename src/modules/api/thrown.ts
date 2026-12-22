/**
 * The refusals a module throws, as the catalog's codes (design 378). An
 * error with no line here is a reported 500, so a new class says nothing
 * to a caller until someone decides what it says:
 * `test/architecture/api-thrown.test.ts` fails on a class it does not list.
 */
import { ControlRefusal } from "../../lib/control-refusal";
import { DeniedLinkError } from "../closet/ops";
import { UnusablePieceError } from "../feed/ops";
import type { RowRefusal } from "./answers";

/**
What a row answers for `error`; nothing for one that is no refusal.
*/
export function refusalOf(error: unknown): RowRefusal | undefined {
  if (error instanceof DeniedLinkError) return "LINK_DENIED";
  // A press its fact has moved on from: a save repeated after its piece
  // was deleted, or a kit from a picker its closet has moved on from.
  if (error instanceof ControlRefusal || error instanceof UnusablePieceError) {
    return "CONFLICT";
  }
  return undefined;
}
