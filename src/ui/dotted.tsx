import type { JSX } from "react";

import { Spoken } from "./Spoken";

/**
 * Facts drawn with a middle dot between them and said with a comma:
 * "Strava · connected" on screen, "Strava, connected" to a screen
 * reader. The dot is drawn, never read aloud (#1126): a reader that
 * speaks punctuation says "middle dot" inside a name, and one that does
 * not runs the facts together (#1639 A9, A10). Render the pair with
 * `Spoken`, or the facts with `Dotted`.
 */
export function dotted(...parts: readonly string[]): {
  shown: string;
  said: string;
} {
  return { shown: parts.join(" · "), said: parts.join(", ") };
}

/**
 * `dotted`'s facts, rendered: two or more as `Spoken`'s drawn and said
 * halves, and one alone as plain text, since it has no dot to hide and
 * would otherwise be in the page twice.
 */
export function Dotted({
  parts,
}: Readonly<{ parts: readonly string[] }>): JSX.Element {
  return parts.length > 1 ? <Spoken {...dotted(...parts)} /> : <>{parts[0]}</>;
}

/**
 * A middle dot between two facts in running text, drawn and said as a
 * comma (#1639 A10). Alone, a drawn dot is its own stop or "middle dot";
 * hidden with nothing said, the facts run together. `shown` is the dot
 * as the line spaces it.
 */
export function Dot({
  shown = " · ",
}: Readonly<{ shown?: string | undefined }>): JSX.Element {
  return <Spoken shown={shown} said=", " />;
}
