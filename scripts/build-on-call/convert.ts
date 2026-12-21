/**
 * The build-on-call codemod over one program (design 373): the plan, its
 * edits, and each changed file's new text. Pure, so its test runs it on
 * files held in memory; `scripts/build-on-call.ts` is the CLI that reads
 * the tree and writes it back.
 */
import type ts from "typescript";

import { applyEdits, editsFor } from "./edits";
import { planChanges, type Files, type Plan } from "./plan";
import { objectsHandedToReact, schemasBuiltInLoops } from "./review";

export interface Conversion {
  readonly plan: Plan;
  /**
  Each changed file's new text, by file name.
  */
  readonly texts: ReadonlyMap<string, string>;
  /**
  The uses a person should read (`review.ts`), each with its place.
  */
  readonly toReview: readonly string[];
}

/**
`root` is the folder the places in `toReview` are printed from.
*/
export function convert(
  program: ts.Program,
  files: Files,
  root = "",
): Conversion {
  const checker = program.getTypeChecker();
  const sources = program
    .getSourceFiles()
    .filter(
      (file) =>
        !file.isDeclarationFile &&
        !program.isSourceFileFromExternalLibrary(file),
    );
  const plan = planChanges(checker, sources, files);
  const texts = new Map<string, string>();
  for (const [file, edits] of editsFor(checker, plan.changes)) {
    texts.set(file.fileName, applyEdits(file.text, edits));
  }
  const toReview = [
    ...schemasBuiltInLoops(checker, sources, plan.changes, root),
    ...objectsHandedToReact(checker, plan.changes, root),
  ];
  return { plan, texts, toReview };
}
