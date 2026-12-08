import type { JSX } from "react";

import { Mono } from "../../../../ui";

/**
 * The MONO.xs caption over one of the Call's lists, WHY NOT (365) and
 * YOUR COVERAGE (363.5), as an `h2` so a reader can move to it by
 * heading.
 */
export function ListCaption({
  children,
}: Readonly<{ children: string }>): JSX.Element {
  return (
    <h2 className="m-0 pb-2 font-normal">
      <Mono step="xs" className="text-label">
        {children}
      </Mono>
    </h2>
  );
}
