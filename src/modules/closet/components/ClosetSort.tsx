import type { ChangeEvent, ComponentProps, JSX } from "react";
import { useId } from "react";

import { Mono, Select } from "../../../ui";
import { useIsHydrated } from "../../../ui/use-is-hydrated";
import { closetSorts, type ClosetSearch, type ClosetSort } from "../inputs";
import { HiddenSearch } from "./HiddenSearch";

/**
 * Each order's words. The empty value is the grid's own order, and the
 * search holds no `sort` for it.
 *
 * Design 408 (#1650, round 70, as design 342 guessed): the boards draw
 * `SORT: MOST DIALED ▾` and nothing else in the list. The other choice is
 * the order the grid already has, named for what it follows.
 */
const SORT_WORDS = {
  "": "Group",
  dialed: "Most dialed",
} as const satisfies Record<ClosetSort | "", string>;

function sortOf(value: string): ClosetSort | undefined {
  return closetSorts.find((sort) => sort === value);
}

/**
 * Board C's `SORT: MOST DIALED ▾` (R-185), over the grid at the nudge's
 * right. A GET form, so it works before hydration: Apply sends it, with
 * the rest of the search riding along. Hydrated, choosing is enough, and
 * Apply goes, as WORKS AT's does.
 */
export function ClosetSortControl({
  search,
  onSearch,
}: Readonly<{
  search: ClosetSearch;
  /**
  The hydrated navigation, as the rail's; none, and Apply sends the form.
  */
  onSearch: ((next: ClosetSearch) => void) | undefined;
}>): JSX.Element {
  const id = useId();
  const isHydrated = useIsHydrated();
  const live = isHydrated ? onSearch : undefined;
  const value = search.sort ?? "";
  // Without navigation the select is the browser's, so a choice stands
  // until Apply sends it; a controlled one would snap back to the search.
  const choice: Pick<
    ComponentProps<"select">,
    "value" | "defaultValue" | "onChange"
  > = live === undefined
    ? { defaultValue: value }
    : {
        value,
        onChange: (event: ChangeEvent<HTMLSelectElement>) => {
          live({ ...search, sort: sortOf(event.target.value) });
        },
      };
  return (
    <form
      method="get"
      data-part="sort"
      className="flex shrink-0 items-center gap-2 text-label"
    >
      <label htmlFor={id}>
        <Mono step="xs">Sort:</Mono>
      </label>
      <span className="inline-flex">
        <Select id={id} name="sort" {...choice}>
          {Object.entries(SORT_WORDS).map(([value, words]) => (
            <option key={value} value={value}>
              {words}
            </option>
          ))}
        </Select>
      </span>
      {live === undefined ? (
        <button
          type="submit"
          className="target text-small font-semibold text-ink underline"
        >
          Apply
        </button>
      ) : undefined}
      <HiddenSearch search={search} omit={["sort"]} />
    </form>
  );
}
