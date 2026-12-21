import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import { QUIET_CANCEL } from "../../../../ui";

/**
"Paste several links": the quiet text control's look, at the 44px target.
*/
function severalClass() {
  const classes = `target ${QUIET_CANCEL}`;
  return classes;
}

/**
 * The closet's way into bulk paste (Design 390.1): the text link under
 * "Add by hand" on the add's first step, which `AddPiece` takes as its
 * `several`.
 */
export function PasteSeveral(): JSX.Element {
  return (
    <Link to="/closet/drafts" className={severalClass()}>
      Paste several links
    </Link>
  );
}
