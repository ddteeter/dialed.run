import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import { QUIET_CANCEL } from "../../../../ui";

/**
"Paste several links": the quiet text control's look, at the 44px target.
*/
const SEVERAL_CLASS = `target ${QUIET_CANCEL}`;

/**
 * The closet's way into bulk paste (Design 390.1): the text link under
 * "Add by hand" on the add's first step, which `AddPiece` takes as its
 * `several`.
 */
export function PasteSeveral(): JSX.Element {
  return (
    <Link to="/closet/drafts" className={SEVERAL_CLASS}>
      Paste several links
    </Link>
  );
}
