import { Fragment } from "react";
import type { JSX } from "react";

import { Spoken } from "./Spoken";

/**
The step between two places in a written path: "Settings › Privacy".
*/
const PATH_STEP = " › ";

/**
 * A sentence that may hold a path to follow, "Settings › Privacy › …",
 * drawn as written and said with "then" between the steps: a reader says
 * "›" by its glyph name or not at all, which runs the steps together with
 * nothing to say they are a way to go (#1639 A20, owner 2026-12-08).
 */
export function PathWords({ text }: Readonly<{ text: string }>): JSX.Element {
  return (
    <>
      {text.split(PATH_STEP).map((step, index) => (
        <Fragment key={index}>
          {index === 0 ? undefined : (
            <Spoken shown={PATH_STEP} said=", then " />
          )}
          {step}
        </Fragment>
      ))}
    </>
  );
}
