import type { JSX } from "react";

import { Spoken } from "../../../ui";
import { saidGarmentWords } from "../../../lib/said-garment-words";

/**
 * Closet words as drawn, said as `saidGarmentWords` says them where that
 * differs (#1124): a type chip, a piece's kicker, the rail's empty line.
 */
export function GarmentWords({
  drawn,
}: Readonly<{ drawn: string }>): JSX.Element {
  const said = saidGarmentWords(drawn);
  return said === undefined ? (
    <>{drawn}</>
  ) : (
    <Spoken shown={drawn} said={said} />
  );
}
