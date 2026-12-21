import { Link } from "@tanstack/react-router";
import type { JSX, ReactNode } from "react";
import { useId, useState } from "react";

import {
  uiGroupLabels,
  uiGroups,
  verdictCoverages,
  type TempUnit,
  type UiGroup,
  type VerdictCoverage,
} from "../../../lib/contracts";
import {
  CoverageMark,
  dotted,
  Mono,
  Spoken,
  PRESSED_INK_HOVER_CLASS,
} from "../../../ui";
import type { GarmentType } from "../../../lib/contracts/garment-fields";
import type { RailCounts } from "../filters";
import type { ClosetSearch } from "../inputs";
import { garmentTypeLabels } from "../type-labels";
import { useIsHydrated } from "../../../ui/use-is-hydrated";
import { WorksAt, worksAtLabel } from "./WorksAt";

/**
 * Closet C's three filter groups (R-94, design 174): GROUP with counts,
 * WORKS AT, COVERAGE — the desk's rail, or below 1040 the phone's chip
 * row (round 46 #109b).
 *
 * **Every filter works before hydration.** GROUP and COVERAGE are links
 * to the closet with the search changed, and WORKS AT is a GET form that
 * names its unit. Hydrated, COVERAGE's levels are toggle buttons and
 * WORKS AT is its bar (#109f, #109h).
 *
 * **Monochrome** (§AB; round 16: *"nothing in the rail carries a hue"*):
 * ink swatches and an ink span (owner, 2026-11-05; #109c).
 */

/**
The screen's word for each level. The ladder's "unknown" is a garment's "untested".
*/
export function coverageWords(): Readonly<Record<VerdictCoverage, string>> {
  return {
    covered: "Covered",
    partial: "Partial",
    unknown: "Untested",
  };
}

export type FiltersVariant = "rail" | "chips";

export interface ClosetFiltersProps {
  variant: FiltersVariant;
  search: ClosetSearch;
  counts: RailCounts;
  /**
  TYPE's counts under the chosen group (`typeCounts`); none while no group is.
  */
  types?: ReadonlyMap<GarmentType, number> | undefined;
  /**
  WORKS AT's bounds, from the closet's own pieces; none when no piece states a range.
  */
  span: { lowC: number; highC: number } | undefined;
  tempUnit: TempUnit;
  /**
  The hydrated controls' navigation: the whole next search. Without one
  every control works as it does before hydration.
  */
  onSearch?: ((next: ClosetSearch) => void) | undefined;
  /**
  What ends the chip row below 720: the closet's Retired switch (R58·272).
  */
  chipRowEnd?: ReactNode;
}

/**
 * The look of one choice. A rail row is text, bold when chosen (board C);
 * a chip is a pill, ink when chosen, as every chosen chip in the app is.
 * The chosen state is `aria-current` on a link and `aria-pressed` on a
 * toggle, so both are styled — by the attribute's presence, because a
 * link to exactly this page is `aria-current="page"` (the router's) and
 * the chosen COVERAGE link, which leads away to clear it, is `"true"`.
 * What the two share is its own constant, `target` in it, so a reader —
 * and the 44px check, which resolves string constants only — sees it.
 */
function choiceBase() {
  return "group target flex items-center gap-2 text-ink no-underline";
}

function choiceClass() {
  const classes: Readonly<Record<FiltersVariant, string>> = {
    rail: "w-full justify-between text-body [&[aria-current]]:font-bold aria-pressed:font-bold",
    chips: `rounded-pill border border-hairline px-3 py-1 text-small [&[aria-current]]:border-ink [&[aria-current]]:bg-ink [&[aria-current]]:text-ground [&[aria-current]]:hover:bg-ink-hover [&[aria-current]]:active:bg-ink-hover aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-ground ${PRESSED_INK_HOVER_CLASS}`,
  };
  return classes;
}

/**
 * A choice's count. On a chosen chip it takes the chip's ground-coloured
 * text, as the label does: `--label` on an ink chip was 3.8:1 in light and
 * 3.0:1 in dark for 10px mono (R2-CLOSET-08). A chosen rail row only goes
 * bold, so its count stays `--label`.
 */
function countClass() {
  const classes: Readonly<Record<FiltersVariant, string>> = {
    rail: "text-label",
    chips:
      "text-label group-aria-pressed:text-ground group-[[aria-current]]:text-ground",
  };
  return classes;
}

/**
 * A rail label's two copies, the seen one and the unseen bold one that
 * holds the cell's width (C-11). Each lays its swatch and word out with
 * the row's own gap, and starts at the cell's left, so a lighter label is
 * not centred in the bold width and pressing a row moves nothing
 * (R2-CLOSET-04).
 */
function labelCopyClass() {
  const classes = "col-start-1 row-start-1 inline-flex items-center gap-2";
  return classes;
}
function labelHoldClass() {
  const classes =
    "invisible col-start-1 row-start-1 inline-flex items-center gap-2 font-bold";
  return classes;
}

function groupClass() {
  const classes: Readonly<Record<FiltersVariant, string>> = {
    rail: "m-0 flex list-none flex-col gap-2 p-0",
    chips: "m-0 flex list-none flex-wrap gap-2 p-0",
  };
  return classes;
}

/**
One choice in a group: what it reads, its count, and where it leads.
*/
interface FilterOption {
  label: ReactNode;
  count: number;
  isCurrent: boolean;
  search: ClosetSearch;
}

function GroupHeading({ children }: Readonly<{ children: string }>) {
  return (
    <h2 className="m-0">
      <Mono step="xs" className="text-label">
        {children}
      </Mono>
    </h2>
  );
}

/**
 * What a choice reads, and its count. On the rail the count sits at the
 * right (Round 55 · 191b), and the label keeps the width it has in bold
 * (C-11): an unseen bold copy holds the cell open, so choosing a filter
 * never widens the rail and moves the grid it filters.
 */
function OptionBody({
  option,
  variant,
}: Readonly<{ option: FilterOption; variant: FiltersVariant }>) {
  return (
    <>
      {variant === "rail" ? (
        <span
          data-part="option-label"
          className="inline-grid justify-items-start text-left"
        >
          <span className={labelCopyClass()}>{option.label}</span>
          <span aria-hidden="true" className={labelHoldClass()}>
            {option.label}
          </span>
        </span>
      ) : (
        option.label
      )}{" "}
      <Mono step="xs" className={countClass()[variant]}>
        {option.count}
      </Mono>
    </>
  );
}

/**
 * A group of choices. As links — the closet with the search changed — each
 * works before hydration, the chosen one `aria-current`. Given `onPick`,
 * as toggle buttons instead: `aria-pressed`, at most one pressed, because
 * pressing the pressed one lets it go (#109f: *"a radio can't be unset"*).
 */
function FilterGroup({
  title,
  variant,
  options,
  onPick,
}: Readonly<{
  title: string;
  variant: FiltersVariant;
  options: readonly FilterOption[];
  onPick?: ((next: ClosetSearch) => void) | undefined;
}>): JSX.Element {
  return (
    <section className="flex flex-col gap-2">
      <GroupHeading>{title}</GroupHeading>
      <ul role="list" className={groupClass()[variant]}>
        {/* A group's options are a fixed list in a fixed order, so where
            one sits is what it is. */}
        {options.map((option, index) => (
          <li key={index}>
            {onPick === undefined ? (
              <Link
                to="/closet"
                search={option.search}
                // Exact, or a link whose search is a part of this one's —
                // All while Tops is set — would be called current too.
                activeOptions={{ exact: true }}
                aria-current={option.isCurrent ? "true" : undefined}
                className={`${choiceBase()} ${choiceClass()[variant]}`}
              >
                <OptionBody option={option} variant={variant} />
              </Link>
            ) : (
              <button
                type="button"
                aria-pressed={option.isCurrent}
                onClick={() => {
                  onPick(option.search);
                }}
                className={`${choiceBase()} ${choiceClass()[variant]}`}
              >
                <OptionBody option={option} variant={variant} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * GROUP: All, then the groups in screen C's order, each with its count.
 * A group the closet holds nothing in is left out, of the rail and of the
 * chip's control alike, and All always shows (round 47 #112b, which
 * changed #349's 0 rows). The counts ignore the other filters, so a group
 * goes only when the runner owns nothing in it.
 */
function groupOptions(
  search: ClosetSearch,
  counts: RailCounts,
): FilterOption[] {
  // A type belongs to its group, so a new group starts with every type.
  const unset = { ...search, group: undefined, type: undefined };
  return [
    {
      label: "All",
      count: counts.all,
      isCurrent: search.group === undefined,
      search: unset,
    },
    ...uiGroups
      .map((group: UiGroup) => ({
        label: uiGroupLabels()[group],
        count: counts.groups.get(group) ?? 0,
        isCurrent: search.group === group,
        search: { ...unset, group },
      }))
      .filter((option) => option.count > 0),
  ];
}

/**
 * TYPE under the chosen group (R-33): All, then each type its pieces have,
 * with its count. Design 409 (#1651, round 70): it sits directly under
 * GROUP, before WORKS AT, and only once a group is chosen, since a type is
 * a kind within a group; a group with no typed piece has no TYPE at all.
 */
function typeOptions(
  search: ClosetSearch,
  types: ReadonlyMap<GarmentType, number>,
  /**
  The group's pieces, typed or not: what All shows.
  */
  all: number,
): FilterOption[] {
  const unset = { ...search, type: undefined };
  return [
    {
      label: "All",
      count: all,
      isCurrent: search.type === undefined,
      search: unset,
    },
    ...Array.from(types, ([type, count]) => ({
      label: garmentTypeLabels[type],
      count,
      isCurrent: search.type === type,
      search: { ...unset, type },
    })),
  ];
}

/**
GROUP, and TYPE under it once a group with typed pieces is chosen.
*/
function GroupControl({
  variant,
  search,
  counts,
  types,
}: Readonly<
  Pick<ClosetFiltersProps, "variant" | "search" | "counts" | "types">
>): JSX.Element {
  return (
    <>
      <FilterGroup
        title="Group"
        variant={variant}
        options={groupOptions(search, counts)}
      />
      {types === undefined ||
      search.group === undefined ||
      types.size === 0 ? undefined : (
        <FilterGroup
          title="Type"
          variant={variant}
          options={typeOptions(
            search,
            types,
            counts.groups.get(search.group) ?? 0,
          )}
        />
      )}
    </>
  );
}

/**
 * COVERAGE: covered, partial, untested, each with an ink swatch and a
 * count. Choosing the chosen level again clears it (owner, 2026-11-05;
 * #109f): there is no "All" here, and none is added.
 */
function coverageOptions(
  search: ClosetSearch,
  counts: RailCounts,
): FilterOption[] {
  const unset = { ...search, coverage: undefined };
  return verdictCoverages.map((level) => ({
    label: (
      <>
        <CoverageMark level={level} />
        {coverageWords()[level]}
      </>
    ),
    count: counts.coverage.get(level) ?? 0,
    isCurrent: search.coverage === level,
    search: search.coverage === level ? unset : { ...unset, coverage: level },
  }));
}

type GroupKey = "group" | "worksAt" | "coverage";

/**
The three controls, keyed, so the rail and the chip row draw the same ones.
*/
function useControls(
  props: Readonly<ClosetFiltersProps>,
): Readonly<Record<GroupKey, JSX.Element>> {
  const { variant, search, counts, onSearch } = props;
  const isHydrated = useIsHydrated();
  return {
    group: <GroupControl {...props} />,
    worksAt: <WorksAt {...props} />,
    coverage: (
      <FilterGroup
        title="Coverage"
        variant={variant}
        options={coverageOptions(search, counts)}
        onPick={isHydrated ? onSearch : undefined}
      />
    ),
  };
}

/**
GROUP's chip value: ALL, the group, or the group and its type, their dot
said as a comma (owner, 2026-12-10, #1639).
*/
function groupWords(search: ClosetSearch): { shown: string; said: string } {
  if (search.group === undefined) return word("All");
  const group = uiGroupLabels()[search.group];
  return search.type === undefined
    ? word(group)
    : dotted(group, garmentTypeLabels[search.type]);
}

/**
A chip value already in words: said as drawn.
*/
function word(value: string): { shown: string; said: string } {
  return { shown: value, said: value };
}

/**
 * Each chip's `GROUP · VALUE` (#109b): unset reads ALL, and WORKS AT's
 * unset reads ANY. A span is drawn one way and said another (round 53 ·
 * 162.3); every other value is a word, said as drawn.
 */
export function chipValues(
  search: ClosetSearch,
  tempUnit: TempUnit,
): Readonly<Record<GroupKey, { shown: string; said: string }>> {
  return {
    group: groupWords(search),
    worksAt: worksAtLabel(search, tempUnit) ?? word("Any"),
    coverage: word(
      search.coverage === undefined ? "All" : coverageWords()[search.coverage],
    ),
  };
}

function chipTitles(): Readonly<Record<GroupKey, string>> {
  return {
    group: "Group",
    worksAt: "Works at",
    coverage: "Coverage",
  };
}

function chipOrder(): readonly GroupKey[] {
  return ["group", "worksAt", "coverage"];
}

/**
 * Below 1040 (#109b): one chip per group, always shown, in the rail's
 * order, each reading `GROUP · VALUE`. A tap opens that group's control
 * inline under the row, one open at a time, `aria-expanded`; the open
 * chip is ink, the rest outlined.
 *
 * **Before hydration a chip can open nothing**, so every control is shown
 * open under the row and every one of them works — links and a GET form —
 * until the script that makes the row a row arrives.
 */
function ChipRow(props: Readonly<ClosetFiltersProps>): JSX.Element {
  const controls = useControls(props);
  const isHydrated = useIsHydrated();
  const [open, setOpen] = useState<GroupKey | undefined>();
  const id = useId();
  const values = chipValues(props.search, props.tempUnit);
  const isShown = (key: GroupKey): boolean => !isHydrated || open === key;
  return (
    <nav
      aria-label="Filter the closet"
      data-part="chips"
      className="flex flex-col gap-3"
    >
      {/* R58·272: below 720 the row ends on the Retired switch and the
          chips scroll beside it; from 720 they wrap, as before. `relative`
          holds the chips' absolute sr-only words inside the scroll, or
          they widen the page at 320 (WCAG 1.4.10). */}
      <div data-part="chip-row" className="flex items-center gap-3">
        <ul
          role="list"
          className="relative m-0 flex min-w-0 flex-1 list-none gap-2 overflow-x-auto p-0 wide:flex-wrap wide:overflow-visible"
        >
          {chipOrder().map((key) => (
            <li key={key}>
              <button
                type="button"
                aria-expanded={isShown(key)}
                aria-controls={`${id}-${key}`}
                onClick={() => {
                  setOpen(open === key ? undefined : key);
                }}
                className="target flex shrink-0 items-center whitespace-nowrap rounded-pill border border-hairline px-3 py-1 text-ink aria-expanded:border-ink aria-expanded:bg-ink aria-expanded:text-ground aria-expanded:hover:bg-ink-hover aria-expanded:active:bg-ink-hover"
              >
                <Mono step="xs">
                  {/* The dot drawn, a comma said (owner, 2026-12-10,
                      #1639). */}
                  <Spoken
                    shown={`${chipTitles()[key]} · ${values[key].shown}`}
                    said={`${chipTitles()[key]}, ${values[key].said}`}
                  />
                </Mono>
              </button>
            </li>
          ))}
        </ul>
        {props.chipRowEnd}
      </div>
      {chipOrder().map((key) => (
        <div key={key} id={`${id}-${key}`} hidden={!isShown(key)}>
          {controls[key]}
        </div>
      ))}
    </nav>
  );
}

function Rail(props: Readonly<ClosetFiltersProps>): JSX.Element {
  const controls = useControls(props);
  return (
    <nav
      aria-label="Filter the closet"
      data-part="rail"
      className="flex flex-col gap-6"
    >
      {controls.group}
      {controls.worksAt}
      {controls.coverage}
    </nav>
  );
}

export function ClosetFilters(
  props: Readonly<ClosetFiltersProps>,
): JSX.Element {
  return props.variant === "rail" ? (
    <Rail {...props} />
  ) : (
    <ChipRow {...props} />
  );
}
