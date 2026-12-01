import type { Verdict } from "../../dsl";
import { verdictScale } from "../../../src/lib/contracts";

/**
 * A stored verdict as the DSL says it: its value on the scale, or none.
 * Read through `verdictScale`, so a value off the scale is no verdict.
 */
export function verdictOf(value: number | undefined): Verdict | undefined {
  return verdictScale.find((entry) => entry.value === value)?.value;
}
