/**
 * A2b: the condition-filtered item picker shown when there is no
 * confident prefill. Groups the user's non-retired items by UI group with
 * a per-group match count; "match" means the item's own estimated temp
 * range (`est_temp_low_c`/`est_temp_high_c`) contains the run's feels-like
 * temperature, never its air (#1256; the owner, 2026-11-28: "Everyone is
 * going to be perceiving everything through perceived temp"), so a piece's
 * range reads as feels-like, as the runner enters it. Items with no range
 * recorded are `[UNTESTED]` — shown, not hidden, per the packet.
 */
import { and, eq } from "drizzle-orm";

import { wardrobeItems } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { photoUrlFor, typeWordOf } from "../../closet";
import type { Conditions } from "../conditions";
import type { UiGroup } from "../groups";
import { uiGroupFor } from "../groups";

interface PickerItem {
  id: string;
  name: string;
  brand: string | null;
  category: string;
  layer: string | null;
  matches: boolean;
  untested: boolean;
  /**
   * Where the tile's photo is served from, read as the closet's own tile
   * reads it (`photoUrlFor`), or nothing when the piece has none — the
   * tile then draws the hatch and the type word (Round 55 · 239).
   */
  photo: string | undefined;
  /**
   * The word the hatch carries: the piece's type ("Half-zip", "Jacket")
   * when it has one, else its category's, read as the closet and the open
   * web read it (`typeWordOf`), so a shell worn as an outer layer never
   * says TOP under OUTER (R2-RUNS-03).
   */
  typeWord: string;
}

export interface PickerGroup {
  group: UiGroup;
  items: PickerItem[];
  matchCount: number;
  hiddenByFilterCount: number;
}

export async function pickerGroups(
  userId: string,
  conditions: Conditions | undefined,
): Promise<PickerGroup[]> {
  const database = coreDb();
  const items = await database
    .select()
    .from(wardrobeItems)
    .where(
      and(eq(wardrobeItems.userId, userId), eq(wardrobeItems.retired, false)),
    );

  const byGroup = new Map<UiGroup, PickerItem[]>();
  for (const item of items) {
    const group = uiGroupFor(item.category, item.layer);
    const { estTempLowC, estTempHighC } = item;
    const hasRange = estTempLowC !== null && estTempHighC !== null;
    const isMatches =
      conditions === undefined ||
      estTempLowC === null ||
      estTempHighC === null ||
      (estTempLowC <= conditions.feelsLikeC &&
        conditions.feelsLikeC <= estTempHighC);
    const list = byGroup.get(group) ?? [];
    list.push({
      id: item.id,
      name: item.name,
      brand: item.brand,
      category: item.category,
      layer: item.layer,
      matches: isMatches,
      untested: !hasRange,
      photo: photoUrlFor(item),
      typeWord: typeWordOf(item.category, item.type),
    });
    byGroup.set(group, list);
  }

  return [...byGroup].map(([group, groupItems]) => {
    const matching = groupItems.filter((i) => i.matches);
    const nonMatching = groupItems.filter((i) => !i.matches);
    return {
      group,
      items: [...matching, ...nonMatching],
      matchCount: matching.length,
      hiddenByFilterCount: nonMatching.length,
    };
  });
}
