import { monthDayLabelWithYear } from "../../lib/dates";

/**
 * The words inside a retired piece's tag, in normal case so the accessible
 * name is "Retired Sep 12", or "Retired Sep 12, 2025" from another year
 * (Round 74 #442).
 *
 * Dated in the runner's home zone (#1618), or in UTC when that is missing or
 * invalid. **Undated when the date is unknown**: a guessed date would not be
 * true.
 */
export function retiredLabel(
  retiredAt: number | null,
  timeZone: string | undefined,
  now: number,
): string {
  return retiredAt === null
    ? "Retired"
    : `Retired ${monthDayLabelWithYear(retiredAt, timeZone, now)}`;
}
