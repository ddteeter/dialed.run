/**
 * Pure temperature/precipitation classification and display helpers —
 * no D1, no env, no bindings. This split exists specifically so route
 * *components* (which ship to the browser) can use these without pulling
 * in modules/feed/conditions/conditions.ts's `env`/drizzle-orm imports into the
 * client bundle: Vite/Rolldown must resolve every static import in a
 * file's module graph before it can tree-shake unused bindings, and
 * `cloudflare:workers` (imported by src/env/index.ts) has no client-side
 * shim, so any client-reachable file that value-imports from a module
 * touching `env` fails the client build outright. `src/lib/` is
 * dependency-cruiser-enforced to never import modules/routes/db/env
 * (docs/architecture.md "foundation-stays-foundation"), so this file is
 * structurally safe to import from a route component.
 */

import { THERMAL_LEVEL_C } from "./profile";
import type { TempUnit } from "./profile";

/**
The three precipitation classes, wettest last. The copy of a run's conditions stores one (`run_conditions.precip_class`).
*/
export const PRECIP_LEVELS = ["dry", "damp", "wet"] as const;
export type PrecipClass = (typeof PRECIP_LEVELS)[number];

export function precipClassOf(precipMm: number): PrecipClass {
  if (precipMm <= 0.1) return "dry";
  if (precipMm <= 2.5) return "damp";
  return "wet";
}

/**
 * A precip class in words, the app's sky words (Round 25: *"dry, damp,
 * rain, snow. All four read naturally after '44° and'"*). The heaviest
 * class reads as rain: nothing tells snow from rain yet. One table for
 * every screen that names a class, so the feed's match and the Call's
 * reading say the same word (owner, 2026-12-01).
 */
export const PRECIP_WORD: Readonly<Record<PrecipClass, string>> = {
  dry: "dry",
  damp: "damp",
  wet: "rain",
};

/**
5 °C coverage bands: floor of the band containing feelsLikeC.
*/
export function bandFloorC(feelsLikeC: number): number {
  return Math.floor(feelsLikeC / 5) * 5;
}

/**
 * The temperature a chosen band is stored as: its middle. Stored with
 * `source='manual'`, so it never reaches a consensus aggregate — it only
 * dates the run into a band.
 */
export function bandMiddleC(floorC: number): number {
  return floorC + BAND_HALF_WIDTH_C;
}

/**
 * The band a stored middle came from — so a set run reads back as the
 * range the runner picked, "41–50°", and never as the midpoint (round 26,
 * item 2: *"Showing 45.5° would claim a precision nobody measured"*). Here
 * beside `bandFloorC` since the read API names a set band too (design
 * 346).
 */
export function bandFloorOf(storedC: number): number {
  return storedC - BAND_HALF_WIDTH_C;
}

const BAND_HALF_WIDTH_C = 2.5;

function cToF(c: number): number {
  return Math.round((c * 9) / 5 + 32);
}

/**
 * A whole number as a measured value draws it: a minus is U+2212, never
 * the hyphen-minus `String` writes. In mono a hyphen sits at the wrong
 * height and width, and beside a band's en dash it read "-20–-15°"
 * (Round 26 R2b, "−4–5"; #1135 RUNS-04). `thermalOffsetLabel` draws its
 * sign the same way. Said forms never come through here: `measures.ts`
 * says "minus".
 */
export function drawnNumber(value: number): string {
  return String(value).replace("-", "\u{2212}");
}

/**
"[38–46°]"-style band text in the user's unit (docs/product.md).
*/
export function bandLabel(bandFloor: number, unit: TempUnit): string {
  return unit === "c"
    ? `${drawnNumber(bandFloor)}–${drawnNumber(bandFloor + 5)}°`
    : `${drawnNumber(cToF(bandFloor))}–${drawnNumber(cToF(bandFloor + 5))}°`;
}

/**
A temperature as the number a reader sees: whole degrees, in their unit.
*/
export function tempInUnit(tempC: number, unit: TempUnit): number {
  return unit === "c" ? Math.round(tempC) : cToF(tempC);
}

/**
 * The way back, for a number a reader set in their own unit (Closet C's
 * WORKS AT). Celsius to one decimal rather than whole: a whole °C is 1.8°F
 * wide, so rounding to it would move a runner's 34° to 33° or 35°. A tenth
 * is 0.18°F, inside the half-degree `tempInUnit` rounds by, so every whole
 * °F comes back as itself.
 */
export function unitToC(value: number, unit: TempUnit): number {
  const tempC = unit === "c" ? value : ((value - 32) * 5) / 9;
  return Math.round(tempC * 10) / 10;
}

export function formatTemp(tempC: number, unit: TempUnit): string {
  return `${drawnNumber(tempInUnit(tempC, unit))}°`;
}

/**
 * The offset a thermal level implies, in the unit asked for.
 *
 * **A temperature *difference*, so Fahrenheit is ×9/5 and never +32.** That
 * is the whole reason this is a function and not two call sites: converting
 * a delta with the absolute formula is a classic bug, and it would be an
 * invisible one here — +8° would read as +40°, which is not obviously
 * absurd on a screen that is talking about how warm someone runs.
 *
 * Rounded to whole degrees, which is what the artboard shows: +8°, +4°, 0°,
 * −4°, −8° in Fahrenheit. The precision is not real — 2.2°C per step is
 * itself a round number — and a runner is being told roughly how much more
 * clothing they need, not a measurement.
 */
export function thermalOffset(level: number, unit: TempUnit): number {
  const celsius = level * THERMAL_LEVEL_C;
  return Math.round(unit === "f" ? celsius * 1.8 : celsius);
}

/**
 * The offset as O1 and settings print it: `+8°`, `0°`, `−8°`.
 *
 * Here rather than in either screen because it was in *both* — O1 draws it
 * beside each answer and settings states the saved one, and the second
 * copy arrived four hours after the first. A formatter for a measured
 * value is exactly the "rival truth" §Derive, don't mirror is about: two
 * copies drift on the sign, the degree symbol, or the minus character, and
 * nothing makes them disagree loudly.
 *
 * **U+2212, not a hyphen.** These render in mono as a measured value, and
 * a hyphen sits at the wrong height and width there. No `+` on zero: `+0°`
 * reads as a direction when the answer is that there is none.
 */
export function thermalOffsetLabel(level: number, unit: TempUnit): string {
  const degrees = thermalOffset(level, unit);
  const sign = degrees > 0 ? "+" : "";
  return `${sign}${drawnNumber(degrees)}°`;
}
