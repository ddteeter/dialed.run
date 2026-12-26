import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import { Dotted, QUIET_CANCEL } from "../../../../ui";
import { severalParts } from "../view";

/**
"Paste several links": the quiet text control's look, at the 44px target.
*/
const SEVERAL_CLASS = `target ${QUIET_CANCEL}`;

/**
 * The closet's way into bulk paste (Design 390.1): the text link under
 * "Add by hand" on the add's first step, which `AddPiece` takes as its
 * `several`. With drafts waiting it names them (`severalParts`), drawn
 * with a dot and said with a comma.
 */
export function PasteSeveral({
  drafts,
}: Readonly<{
  /**
  The runner's drafts waiting, as the route reads them (`draftCountFn`).
  */
  drafts: number;
}>): JSX.Element {
  return (
    <Link to="/closet/drafts" className={SEVERAL_CLASS}>
      <Dotted parts={severalParts(drafts)} />
    </Link>
  );
}
