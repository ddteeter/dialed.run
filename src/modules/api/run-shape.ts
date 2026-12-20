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
 * - **`shared_and_public`** is what another signed-in runner sees of a
 *   shared kit in the app (D-197; owner, 2026-12-18 and 2026-12-19). So
 *   `title`, `effort` and each piece's `flag` are answered under
 *   `everything` alone, `movingS` and `elevation` are `null`, and the
 *   reading is the observation's: a band the runner set is not read.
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
 * The band a temperature falls in, and where it came from. A reading
 * outside `/v1/bands`' list has none.
 */
function bandAt<Source extends string>(celsius: number, source: Source) {
  const id = bandIdAt(celsius);
  return id === undefined ? apiNull() : { id, source };
}

/**
 * The band the weather at the run falls in, or none: all another runner
 * sees of a run's conditions.
 */
function observedBandOf(run: RunRow, facts: PageFacts): ApiSharedRun["band"] {
  return bandAt(Number(facts.observations.get(run.id)?.feelsLikeC), "observed");
}

/**
 * The run's band as its own runner reads it: the one they set, else the
 * one the weather at the run falls in, else none.
 */
function bandOf(run: RunRow, facts: PageFacts): ApiRun["band"] {
  const set = facts.bands.get(run.id);
  return set === undefined
    ? observedBandOf(run, facts)
    : bandAt(bandFloorOf(set.tempC), "manual");
}

/**
 * The observation the run screens read for the run: none where its
 * runner set a band, which carries no zone and wins.
 */
function ownReadingOf(
  run: RunRow,
  facts: PageFacts,
): WeatherObservation | undefined {
  return facts.bands.has(run.id) ? undefined : facts.observations.get(run.id);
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

/**
 * What both scopes answer of a run alike, on the clock of `reading`'s
 * zone, else the runner's own.
 */
function membersOf(
  run: RunRow,
  facts: PageFacts,
  reading: WeatherObservation | undefined,
) {
  const timeZone = runZoneOf(reading?.timeZone, facts.homeZone);
  return {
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
    indoor: run.indoor,
    verdict: verdictOf(run.verdict),
    visibility: run.visibility,
    ...(run.visibility === "public" && {
      entryUrl: `${PUBLIC_ORIGIN}/kit/${String(run.entryId)}`,
    }),
    source: run.source,
    device: run.deviceName,
  };
}

export function runOf(
  run: RunRow,
  facts: PageFacts,
  scope: ApiTokenScope,
): ShapedRun {
  const pieces = facts.kit.filter(({ entryId }) => entryId === run.entryId);
  if (scope !== "everything") {
    return {
      ...membersOf(run, facts, facts.observations.get(run.id)),
      movingS: apiNull(),
      elevation: apiNull(),
      band: observedBandOf(run, facts),
      kit: pieces.map(({ id, name }) => ({ id, name })),
    };
  }
  return {
    ...membersOf(run, facts, ownReadingOf(run, facts)),
    title: run.title,
    movingS: run.movingS,
    elevation: elevationOf(run.elevationGainM),
    effort: run.effort,
    band: bandOf(run, facts),
    kit: pieces.map(({ id, name, flag }) => ({ id, name, flag })),
  };
}
