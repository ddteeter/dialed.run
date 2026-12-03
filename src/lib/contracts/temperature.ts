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
