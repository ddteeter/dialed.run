import type { JSX } from "react";

import { PendingLabel } from "./form";
import { Spoken } from "./Spoken";

/**
 * A link's label as X3 draws it while its page is slow: in breathing
 * brackets once `useTappedSlow` says this was the link pressed, and
 * plain otherwise. On a whole-block link it is the date that breathes,
 * not the handle (round 47 #122).
 *
 * The label is text, or a pair drawn one way and said another (`Spoken`):
 * a card's "2h ago" is said "2 hours ago", waiting or not (#1633 A53).
 */
export function SlowLabel({
  label,
  isWaiting,
}: Readonly<{
  label: string | Readonly<{ shown: string; said: string }>;
  isWaiting: boolean;
}>): JSX.Element {
  const words = typeof label === "string" ? label : <Spoken {...label} />;
  return isWaiting ? (
    <PendingLabel label={words} pendingLabel={words} pending />
  ) : (
    <>{words}</>
  );
}
