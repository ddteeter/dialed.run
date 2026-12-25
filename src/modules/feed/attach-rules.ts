/**
 * A2's refusals, where both the screen and a test can reach them.
 *
 * A sibling that imports nothing server-side, for the reason
 * `route-decisions.ts` gives: the component that uses these ships to the
 * browser, and `entries.ts` and `photos.ts` reach `env`.
 */
import type { AttachContext } from "./attach";
import { changePiecesInput } from "./inputs";
import { redirectTo } from "./redirect";

/**
 * The kit A2 sends: the server's own item-id list, plus round 20's rule
 * that there has to be one. *"A kit is required … tapping it with none
 * chosen marks the closet-picker group with the message band 'Pick at
 * least one piece.'"* Read from `changePiecesInput`, which holds the
 * server to the same rule for a logged kit (#1258), and which reads its
 * id shape and its cap from `attachKitInput`, so none of them can drift;
 * the sentence lives in that schema, because that is where error copy
 * lives.
 */
export const kitChoice = changePiecesInput.shape.itemIds;

/**
 * The row's message when photos did not go up after the kit did, for the
 * number still held (the owner, 2026-11-14, #659).
 *
 * The photos are secondary (CLAUDE.md law 5): the entry exists, so this
 * is never the attach band's "Nothing attached". It says what is true and
 * the two ways on — Next sends them again, Remove goes on without them.
 */
export function photosNotSent(held: number): string {
  return held > 1
    ? `${String(held)} photos didn't upload. Your kit is attached — press Next to try again, or remove them to go on.`
    : "The photo didn't upload. Your kit is attached — press Next to try again, or remove the photo to go on.";
}

/**
 * A refused photo's sentence on A2, with what it leaves out (#1787): the
 * refusal says why the photo did not go up and nothing of the kit, which
 * did. Next is refused again while the photo is held, so the way on is
 * to remove it. The addition is a guess, pending the owner's answer.
 */
export function photoRefused(refusal: string): string {
  return `${refusal} Your kit is attached. To go on, remove any photo still here and press Next.`;
}

/**
 * A2 for a run that already has a kit is A3 for its entry.
 *
 * The owner's backlog ruling keeps a kitted run with no verdict waiting,
 * so a runner can reach A2 for one — and `attachKit` never replaces a
 * kit, so whatever they picked would be dropped while the verdict was
 * saved against the kit already there. The route sends them on instead.
 */
export function orOnToVerdict(context: AttachContext): AttachContext {
  if (context.entryId !== undefined) {
    redirectTo({
      to: "/feed/verdict/$entryId",
      params: { entryId: context.entryId },
    });
  }
  return context;
}
