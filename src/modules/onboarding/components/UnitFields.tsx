import type { JSX } from "react";

import { distanceUnitSchema, tempUnitSchema } from "../../../lib/contracts";
import type { DistanceUnit, TempUnit } from "../../../lib/contracts";
import { UNIT_NAMES } from "../../../lib/contracts/measures";
import { ChoiceList } from "../../../ui";
import type { FieldProps } from "../../../ui";

/**
 * The words each unit goes by on screen.
 *
 * Exported so a form can put them in its `labels` map for the error
 * summary without writing them a second time — the summary says "Units —
 * pick one", and a form that spelled that differently from its own field
 * label would be pointing at a control the user cannot find.
 */
export function unitLabels() {
  return {
    tempUnit: "Temperature",
    distanceUnit: "Distance",
  };
}

/**
 * The segments' own words: N draws `°F °C` and `MI KM`. Short because a
 * segmented pair is read at a glance, and the legend already says which
 * quantity each pair is. Drawn only: each is said by its word,
 * "Fahrenheit" or "miles", where a reader spells the symbol out (Round 71
 * · 425, `UNIT_NAMES`).
 */
function tempLabels(): Readonly<Record<TempUnit, string>> {
  return {
    f: "°F",
    c: "°C",
  };
}
function distanceLabels(): Readonly<Record<DistanceUnit, string>> {
  return {
    mi: "mi",
    km: "km",
  };
}

/**
 * The two unit pairs, which O1 and the units sub-page ask identically.
 *
 * **Two segmented pairs** (round 22, item 19: *"Units: two segmented
 * pairs, °F/°C and mi/km, defaulted from locale"*) — both answers visible
 * at once, which is a radio group's job and not a select's, so each pair
 * is `ChoiceList` laid out as chips. The enums come from the schema
 * (`tempUnitSchema.options`), so the only thing written here is the part a
 * person reads.
 */
export function UnitFields({
  tempUnit,
  distanceUnit,
  onTempUnit,
  onDistanceUnit,
  field,
  errors,
}: Readonly<{
  tempUnit: TempUnit | "";
  distanceUnit: DistanceUnit | "";
  onTempUnit: (value: TempUnit) => void;
  onDistanceUnit: (value: DistanceUnit) => void;
  field: (name: string) => FieldProps;
  /**
   * The two messages, if either field has one. Taken as a pair rather than
   * the whole `fieldErrors` map, so this cannot silently start reading a
   * field that is not its own.
   */
  errors: Readonly<{
    tempUnit?: string | undefined;
    distanceUnit?: string | undefined;
  }>;
}>): JSX.Element {
  return (
    <div data-part="units" className="flex flex-wrap gap-6">
      <ChoiceList
        name="tempUnit"
        legend={unitLabels().tempUnit}
        // One joined track with an ink thumb, mono capitals (N; R54·166.5;
        // #703 R2-ONB-04), as the Theme row is.
        layout="segmented"
        optionStep="sm"
        field={field}
        value={tempUnit}
        options={tempUnitSchema.options}
        optionLabels={tempLabels()}
        optionSaid={UNIT_NAMES.temp}
        onChange={onTempUnit}
        error={errors.tempUnit}
      />
      <ChoiceList
        name="distanceUnit"
        legend={unitLabels().distanceUnit}
        // One joined track with an ink thumb, mono capitals (N; R54·166.5;
        // #703 R2-ONB-04), as the Theme row is.
        layout="segmented"
        optionStep="sm"
        field={field}
        value={distanceUnit}
        options={distanceUnitSchema.options}
        optionLabels={distanceLabels()}
        optionSaid={UNIT_NAMES.distance}
        onChange={onDistanceUnit}
        error={errors.distanceUnit}
      />
    </div>
  );
}
