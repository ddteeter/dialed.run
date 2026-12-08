import type { JSX } from "react";

import { verdictScale } from "../lib/contracts/verdicts";
import { Mono } from "./Mono";
import { verdictHue } from "./verdict-hue";

/**
 * A run's verdict in a row or a card: E1's author row, D's run strip,
 * E2's runs, `/@handle`'s rows and `/kit`'s head. Round 62 · 361.5 made
 * these one look, the T2 chip `/@handle` and `/kit` drew in Round 41
 * (`verdictHue`), and retired E1 and D's outlined pill (round 22). As the
 * headline (G, H) a verdict is the T2 word instead (`verdictTextHue`).
 *
 * Mono, because a verdict is a measurement a runner took, and uppercase by
 * the mono step's CSS so the accessible text stays in normal case. No
 * verdict and one off the scale are the same answer: nothing to show.
 *
 * `part` names the chip's place where a screen already calls it something
 * else (E1 and D's `verdict-badge`).
 */
export function VerdictChip({
  verdict,
  part = "verdict-chip",
}: Readonly<{
  verdict: number | undefined;
  part?: "verdict-chip" | "verdict-badge" | undefined;
}>): JSX.Element | undefined {
  const step = verdictScale.find((each) => each.value === verdict);
  if (step === undefined) return;
  return (
    <span
      data-part={part}
      className={`shrink-0 rounded-pill border px-2 py-1 ${verdictHue(step.value)}`}
    >
      <VerdictLead />
      <Mono step="xs">{step.label}</Mono>
    </span>
  );
}

/**
 * Said before a verdict's word, never drawn: the chip's pill and hue are
 * what mark "A bit warm" as the runner's verdict on their kit, and heard
 * beside the temperature it sounded like the weather (#1639 A1, owner
 * 2026-12-08). RunRow's bare word takes it too.
 */
export function VerdictLead(): JSX.Element {
  return <span className="sr-only">Verdict: </span>;
}
