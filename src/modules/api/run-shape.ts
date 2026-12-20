/**
 * A run as the read API answers it (design 346 §Endpoints), from what
 * the page's reads found: the run and its kit's row, the kit's pieces,
 * the weather's two readings and the runner's own zone. Pure: no read
 * happens here.
 *
 * - **`band`** is the run screens' reading (`runs/service.ts`): the band
 *   the runner set wins over the observation at the run's place, and is
 *   `manual`; an observation is `observed`, the band its feels-like
 *   falls in. No temperature, feels-like, wind or sky is answered.
 * - **`timeZone`** is `runZoneOf`'s: that reading's zone, else the
 *   runner's, else none, and `startedAt` is then UTC.
 * - **`entryUrl`** is the kit's page on the open web, for a `public` run
 *   alone.
 * - **`title`**, **`effort`** and each piece's **`flag`** are answered
 *   under `everything` alone: `shared_and_public` is what another
 *   signed-in runner sees of a shared kit (D-197; owner, 2026-12-18).
 */
import { verdictScale, type WeatherObservation } from "../../lib/contracts";
import type { ApiTokenScope } from "../../lib/contracts/api-tokens";
import { bandIdAt } from "../../lib/contracts/api-v1/bands";
import { apiNull } from "../../lib/contracts/api-v1/reads";
import {
  apiStart,
  verdictWords,
  type ApiRun,
  type ApiSharedRun,
} from "../../lib/contracts/api-v1/runs";
import { gainNumber, metresPer } from "../../lib/contracts/measures";
import { distanceUnitSchema } from "../../lib/contracts/profile";
import { bandFloorOf } from "../../lib/contracts/temperature";
import { runZoneOf } from "../../lib/dates";
import { PUBLIC_ORIGIN } from "../../lib/public-origin";

/**
A run and its kit's row, as the page's statement reads them.
*/
export interface RunRow {
  readonly id: string;
  readonly startedAt: number;
  readonly durationS: number;
  readonly distanceM: number;
  readonly indoor: boolean;
  readonly effort: ApiRun["effort"];
  readonly title: string;
  readonly movingS: number | null;
  readonly elevationGainM: number | null;
  readonly source: ApiRun["source"];
  readonly deviceName: string | null;
  /**
  The run's kit, when it has one.
  */
  readonly entryId: string | null;
  readonly verdict: number | null;
  readonly visibility: ApiRun["visibility"];
}

/**
The kits a page's runs have, in the page's order: a run with none names none.
*/
export function kitIdsOf(page: readonly Pick<RunRow, "entryId">[]): string[] {
  return page
    .map(({ entryId }) => entryId)
    .filter((entryId) => entryId !== null);
}

/**
A piece on a kit, and the kit it is on.
*/
export interface KitRow {
  readonly entryId: string;
  readonly id: string;
  readonly name: string;
  readonly flag: ApiRun["kit"][number]["flag"];
}

/**
 * What the page's other reads found, for every run on it: each kit's
 * pieces in the order they were put on, the observation at each run's
 * place, the band each run's runner set, and the runner's own zone.
 */
export interface PageFacts {
  readonly kit: readonly KitRow[];
  readonly observations: ReadonlyMap<string, WeatherObservation>;
  readonly bands: ReadonlyMap<string, WeatherObservation>;
  readonly homeZone: string | undefined;
}

/**
A run as the API builds it, under either scope.
*/
export type ShapedRun = ApiRun | ApiSharedRun;

/**
A distance to two places: `6.21`.
*/
function toHundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The run's band: the one its runner set, else the one the weather at
 * the run falls in, else none. A reading outside `/v1/bands`' list has
 * none either.
 */
function bandOf(run: RunRow, facts: PageFacts): ApiRun["band"] {
  const set = facts.bands.get(run.id);
  const id = bandIdAt(
    set === undefined
      ? Number(facts.observations.get(run.id)?.feelsLikeC)
      : bandFloorOf(set.tempC),
  );
  if (id === undefined) return apiNull();
  return { id, source: set === undefined ? "observed" : "manual" };
}

/**
 * The zone of the reading the run screens show for it: a band the runner
 * set carries none, and wins.
 */
function zoneOf(run: RunRow, facts: PageFacts): string | undefined {
  const reading = facts.bands.has(run.id)
    ? undefined
    : facts.observations.get(run.id);
  return runZoneOf(reading?.timeZone, facts.homeZone);
}

function verdictOf(stored: number | null): ApiRun["verdict"] {
  const found = verdictScale.find(({ value }) => value === stored);
  return found === undefined ? apiNull() : verdictWords()[found.value];
}

function elevationOf(gainM: number | null): ApiRun["elevation"] {
  if (gainM === null) return gainM;
  return {
    m: Number(gainNumber(gainM, distanceUnitSchema.enum.km).value),
    ft: Number(gainNumber(gainM, distanceUnitSchema.enum.mi).value),
  };
}

export function runOf(
  run: RunRow,
  facts: PageFacts,
  scope: ApiTokenScope,
): ShapedRun {
  const timeZone = zoneOf(run, facts);
  const pieces = facts.kit.filter(({ entryId }) => entryId === run.entryId);
  const shared = {
    id: run.id,
    startedAt: apiStart(run.startedAt, timeZone),
    timeZone: timeZone ?? apiNull(),
    distance: {
      // measures-door -- the API's two numeric fields, not a measure on a page
      mi: toHundredths(run.distanceM / metresPer(distanceUnitSchema.enum.mi)),
      // measures-door -- the API's two numeric fields, not a measure on a page
      km: toHundredths(run.distanceM / metresPer(distanceUnitSchema.enum.km)),
    },
    durationS: run.durationS,
    movingS: run.movingS,
    elevation: elevationOf(run.elevationGainM),
    indoor: run.indoor,
    band: bandOf(run, facts),
    verdict: verdictOf(run.verdict),
    visibility: run.visibility,
    ...(run.visibility === "public" && {
      entryUrl: `${PUBLIC_ORIGIN}/kit/${String(run.entryId)}`,
    }),
    source: run.source,
    device: run.deviceName,
  };
  if (scope !== "everything") {
    return { ...shared, kit: pieces.map(({ id, name }) => ({ id, name })) };
  }
  return {
    ...shared,
    title: run.title,
    effort: run.effort,
    kit: pieces.map(({ id, name, flag }) => ({ id, name, flag })),
  };
}
