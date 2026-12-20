/**
 * The feels-like bands the read API names (design 346 §Endpoints):
 * `/v1/bands`' list, and the id a run's `band` carries.
 *
 * The bands are the app's own 5 °C steps, read from `bandFloorC` and
 * labelled by `bandLabel`, so the API cannot draw a band the app does
 * not count in. The list runs wider than the twelve the Set conditions
 * sheet offers (owner, 2026-12-15), because an observed feels-like is not
 * held to those, and a run's `band.id` is always an id the list holds: a
 * reading outside the list has no band.
 *
 * Each schema, and the list, is built on call, not at module load
 * (design 363).
 *
 * A contract between deploys and with every caller: within `/v1/` a
 * band's id is never renamed or repurposed.
 */
import { z } from "zod";

import { type ApiTokenScope } from "../api-tokens";
import { tempUnitSchema } from "../profile";
import { bandFloorC, bandLabel } from "../temperature";
import { apiNull } from "./reads";

/**
The coldest feels-like the list holds, and the first it does not, in °C.
*/
const BANDS_FROM_C = -60;
const BANDS_TO_C = 60;

/**
A band's id at its longest: `-60--55c`.
*/
const BAND_ID_MAX = 8;

/**
A band's label at its longest: `−76–−67°`.
*/
const BAND_LABEL_MAX = 8;

/**
A guide's address at its longest.
*/
const GUIDE_URL_MAX = 200;

/**
A band as `/v1/bands` lists it.
*/
export interface ApiBand {
  readonly id: string;
  readonly floorC: number;
  readonly ceilingC: number;
  readonly labelC: string;
  readonly labelF: string;
  readonly guidePublished: boolean;
  readonly guideUrl: string | null;
}

/**
 * Every band's floor from the list's coldest degree to its last, then
 * the first degree past it: each band's ceiling is the next one's floor.
 * Read from `bandFloorC` degree by degree, so the width is its alone.
 */
function floors(): readonly number[] {
  const found = new Set<number>();
  for (let degree = BANDS_FROM_C; degree <= BANDS_TO_C; degree += 1) {
    found.add(bandFloorC(degree));
  }
  return [...found];
}

/**
`0-5c`, `-5-0c`, `-20--15c`: the band from `floorC` to `ceilingC`.
*/
function idOf(floorC: number, ceilingC: number): string {
  // measures-door -- the band's wire id, in stored Celsius, not a measure on a page
  return `${String(floorC)}-${String(ceilingC)}c`;
}

/**
 * `/v1/bands`' list, coldest first. No guide exists yet, so every band
 * is unpublished and has no address.
 */
export function apiBands(): readonly ApiBand[] {
  const steps = floors();
  return steps.slice(0, -1).map((floorC, index) => {
    const ceilingC = Number(steps[index + 1]);
    return {
      id: idOf(floorC, ceilingC),
      floorC,
      ceilingC,
      // measures-door -- an API field's label, not a measure on a page
      labelC: bandLabel(floorC, tempUnitSchema.enum.c),
      // measures-door -- an API field's label, not a measure on a page
      labelF: bandLabel(floorC, tempUnitSchema.enum.f),
      guidePublished: false,
      guideUrl: apiNull(),
    };
  });
}

/**
 * The id of the band a feels-like falls in, or nothing for one outside
 * the list.
 */
export function bandIdAt(feelsLikeC: number): string | undefined {
  const floorC = bandFloorC(feelsLikeC);
  return apiBands().find((band) => band.floorC === floorC)?.id;
}

/**
A band's id, as a run carries it: one of the list's, and no other.
*/
export function bandIdSchema() {
  return z
    .string()
    .max(BAND_ID_MAX)
    .regex(/^-?\d{1,2}--?\d{1,2}c$/u);
}

function bandShape() {
  return {
    id: bandIdSchema(),
    floorC: z.number().int().min(BANDS_FROM_C).max(BANDS_TO_C),
    ceilingC: z.number().int().min(BANDS_FROM_C).max(BANDS_TO_C),
    labelC: z.string().max(BAND_LABEL_MAX),
    labelF: z.string().max(BAND_LABEL_MAX),
    guidePublished: z.boolean(),
    guideUrl: z.url().max(GUIDE_URL_MAX).nullable(),
  };
}

/**
 * `/v1/bands`: every band, coldest first, by scope. The same list for
 * every token; the scope is the envelope's.
 */
export function bandsSchemas() {
  const list = <S extends ApiTokenScope>(scope: S) => {
    const band = z.strictObject(bandShape());
    return z.strictObject({
      data: z.array(band).max(BANDS_TO_C - BANDS_FROM_C),
      scope: z.literal(scope),
    });
  };
  return {
    everything: list("everything"),
    shared_and_public: list("shared_and_public"),
  } satisfies Record<ApiTokenScope, z.ZodType>;
}
