import { counted } from "../../../../lib/counted";
import type { JSX, ReactNode } from "react";
import { useId, useRef, useState } from "react";

import type { Units } from "../../../../lib/contracts";
import { measuredLine } from "../../../../lib/contracts/measures";
import { precipClassOf } from "../../../../lib/contracts/temperature";
import {
  Bracketed,
  dotted,
  Dotted,
  FieldMessage,
  FormStatus,
  Icon,
  Mono,
  Sheet,
  Spoken,
  INK_HOVER_CLASS,
} from "../../../../ui";
import type { Conditions } from "../../../../lib/contracts";
import { kitChoice } from "../../attach-rules";
import { uiGroupLabels } from "../../groups";
import type { UiGroup } from "../../groups";
import { isAtDesk, useIsAtDesk } from "../../kit-push";
import type { AttachContext } from "../attach-context";
import type { PickerGroup } from "../picker";
import { PushDone, PushPage, PushTitle } from "./PushPage";

/**
 * The groups A2 draws as a row of tiles; the rest are "+ CATEGORY" chips.
 *
 * Product Screens A2 draws TOP and BOTTOM as rows and HANDS, HEAD, SHOES
 * and EXTRAS as chips — the pieces a kit is built around, and the pieces
 * added to it. Outer layers are part of the first answer, so they get a
 * row of their own where the closet has any.
 */
function rowGroups(): ReadonlySet<UiGroup> {
  return new Set(["tops", "outer", "bottoms"]);
}

type PickerItem = PickerGroup["items"][number];

/**
 * What a group shows, given the filter: a function the component builds
 * once from its own state, rather than a flag passed to a helper — the
 * choice is the component's, and the helper would only be asked it.
 */
type Shown = (group: PickerGroup) => readonly PickerItem[];

function matchingOnly(group: PickerGroup): readonly PickerItem[] {
  return group.items.filter((item) => item.matches);
}

function everything(group: PickerGroup): readonly PickerItem[] {
  return group.items;
}

/**
 * What A2 shows with the filter on: the matches, and **every piece in the
 * kit**, whether or not it matches (#1257; the owner, 2026-11-28: a piece
 * picked under ALL › gave no sign on A2, "That seems confusing"). A piece
 * pressed on A2 stays too after it leaves the kit, until the page is left,
 * so a tile never vanishes under the finger that unpicked it.
 *
 * A row draws the ones the filter would hide in a row of their own, after
 * the matches, under one label (Round 65 · 376, #1305): `PieceRow`.
 */
function useMatchingOrKept(selected: ReadonlySet<string>): {
  matchingOrKept: Shown;
  keep: (itemId: string) => void;
} {
  const [pressedHere, setPressedHere] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  return {
    matchingOrKept: (group) =>
      group.items.filter(
        (item) =>
          item.matches || selected.has(item.id) || pressedHere.has(item.id),
      ),
    keep: (itemId) => {
      setPressedHere((before) => new Set(before).add(itemId));
    },
  };
}

/**
 * "Tops · 4 of 14 match" with the filter on; "Tops · 14" with it off or
 * with nothing to match against — the count is the sentence, and it says
 * how much the filter is hiding. The dot is drawn and said as a comma,
 * "Tops, 4 of 14 match" (#1639 A9).
 */
interface CountLine {
  readonly shown: string;
  readonly said: string;
}

function matchLine(group: PickerGroup): CountLine {
  return dotted(
    uiGroupLabels()[group.group],
    `${String(group.matchCount)} of ${String(group.items.length)} match`,
  );
}

function totalLine(group: PickerGroup): CountLine {
  return dotted(uiGroupLabels()[group.group], String(group.items.length));
}

/**
 * The conditions as the filter chip names them — "feels 37° damp".
 * Feels-like, because it is the number the filter matches on (#1256; the
 * owner's words, 2026-11-29), in `measuredLine`'s own feels-like form, as
 * the This run card draws it. Drawn and said, as the header's reading is,
 * so one measure is not heard two ways on one screen (#1634 A45): "feels
 * like 37 degrees, damp", set inside a sentence (`midSentence`).
 */
export function conditionsWords(
  conditions: Conditions,
  units: Units,
): { shown: string; said: string } {
  return midSentence(
    measuredLine(
      [
        [
          { kind: "temp", tempC: conditions.feelsLikeC, feels: "feels" },
          { kind: "word", word: precipClassOf(conditions.precipMm) },
        ],
      ],
      units,
    ),
  );
}

/**
 * A measured line's said half, inside a sentence: `measuredLine` says a
 * line as one that starts a sentence, "Feels like 37 degrees", and here it
 * follows "at" or "from".
 */
export function midSentence(line: Readonly<{ shown: string; said: string }>): {
  shown: string;
  said: string;
} {
  return {
    shown: line.shown,
    said: `${line.said.charAt(0).toLowerCase()}${line.said.slice(1)}`,
  };
}

/**
 * "Showing 4 of 14": how many pieces a list shows, A2's chip's words, and
 * what A2b's own region says when its filter or search changes (#1634 A44).
 */
function showingWords(count: number, total: number): string {
  return `Showing ${String(count)} of ${String(total)}`;
}

/**
 * The conditions filter chip, A2's ("41° damp") and A2b's ("Matches
 * conditions"), in one class string per state, keyed off `aria-pressed`
 * (D2-04, N1-17). On, it takes the board's teal fill and the `close`
 * glyph — the filter is applied, and this is what removes it; off, it is
 * the outline every other chip wears.
 *
 * **Drawn at 32, hit at 44**, as A3's chips are (round 21, ask 4): `h-8`
 * is the pill, sized to its words, and `target-seam` the target, six
 * pixels proud above and below. `target` grew the box itself to 44 next to
 * 10px mono, which read as a large empty button. Both rows it sits in
 * leave at least SPACE[3] above and below it, so the seam never overlaps a
 * neighbour's target.
 */
function filterOnClass() {
  const classes =
    "target-seam flex h-8 items-center gap-1 self-start rounded-pill border border-teal bg-teal px-3 text-accent-ink";
  return classes;
}

function filterOffClass() {
  const classes =
    "target-seam flex h-8 items-center gap-1 self-start rounded-pill border border-hairline px-3 text-quiet";
  return classes;
}

function FilterChip({
  isOn,
  onToggle,
  children,
}: Readonly<{
  isOn: boolean;
  onToggle: () => void;
  children: ReactNode;
}>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={isOn}
      onClick={onToggle}
      className={isOn ? filterOnClass() : filterOffClass()}
    >
      <Mono step="xs">{children}</Mono>
      {isOn ? <Icon name="close" size={12} /> : undefined}
    </button>
  );
}

/**
 * The tile's well (Round 55 · 239): a 72 square holding the piece's photo,
 * cropped to fill it as the closet's tile crops it, or — with no photo —
 * the hatch that means "no photo" with the piece's type word in it.
 * Pressed is a 2px pink ring outside a 2px `--ground` gap, never an ink
 * fill. Decorative: the name under it is the button's name. The word is
 * centred and inset by SPACE[2], so a type word longer than the board's
 * samples ("L/S crew", "sports bra") neither touches the edges nor wraps
 * flush left (#1135 RUNS-06).
 */
const TILE_WELL_CLASS = {
  hatch: {
    pressed:
      "photo-hatch flex size-18 items-center justify-center rounded-field px-2 text-center font-display text-small uppercase text-muted ring-2 ring-action ring-offset-2 ring-offset-ground",
    resting:
      "photo-hatch flex size-18 items-center justify-center rounded-field px-2 text-center font-display text-small uppercase text-muted",
  },
  photo: {
    pressed:
      "relative size-18 overflow-hidden rounded-field bg-photo ring-2 ring-action ring-offset-2 ring-offset-ground",
    resting: "relative size-18 overflow-hidden rounded-field bg-photo",
  },
} as const;

function tilePhotoClass() {
  const classes = "absolute inset-0 size-full object-cover";
  return classes;
}

/**
 * One piece, as a tile: pressed when it is in the kit. The full name —
 * brand and name, as A2b's rows read it — sits under the well in
 * TYPE.small, clamped to two lines, so a long name is never cut inside
 * the tile (Round 55 · 239).
 */
function PieceTile({
  item,
  pressed,
  onToggle,
}: Readonly<{
  item: PickerItem;
  pressed: boolean;
  onToggle: () => void;
}>): JSX.Element {
  const well =
    item.photo === undefined ? TILE_WELL_CLASS.hatch : TILE_WELL_CLASS.photo;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className="target flex w-18 shrink-0 cursor-pointer flex-col gap-2 border-none bg-transparent p-0 text-left text-ink"
    >
      <span
        data-part="tile-well"
        aria-hidden="true"
        className={pressed ? well.pressed : well.resting}
      >
        {item.photo === undefined ? (
          item.typeWord
        ) : (
          <img src={item.photo} alt="" className={tilePhotoClass()} />
        )}
      </span>
      {/* A word wider than the tile breaks inside it rather than being
          sliced at its edge (R2-RUNS-03): never cut inside the tile. */}
      <span className="line-clamp-2 text-small wrap-break-word">
        {fullName(item)}
      </span>
      {/* A retired piece on the kit, at its group's end (R66·387). */}
      {item.retired ? (
        <Mono step="xs" className="text-muted">
          Retired
        </Mono>
      ) : undefined}
    </button>
  );
}

/**
"Janji Rover Half-zip": the brand, when there is one, then the name.
*/
export function fullName(item: PickerItem): string {
  return item.brand === null ? item.name : `${item.brand} ${item.name}`;
}

/**
 * A2's closet picker: live from the first frame (round 22, "A2 Waiting":
 * *"Picker is live and unfiltered while waiting"*), a row of tiles for the
 * pieces a kit is built around, and a chip for each of the rest. Every
 * "ALL ›" and "+ CATEGORY" opens A2b for that group: a sheet below the
 * desk, as round 20 drew it, and a push into the column at the desk
 * (Round 54 · 164.3, which supersedes round 20's *"never a route"* there).
 */
// fallow-ignore-next-line code-duplication -- a ten-prop signature that matches closet/components/GarmentForm.tsx only by destructuring one prop per line; one picks a kit, the other edits a garment, and they share nothing to extract
export function KitList({
  groups,
  conditions,
  units,
  isFiltered,
  onFilter,
  isOr,
  selected,
  onToggle,
  onOpen,
  error,
  onStatus,
}: Readonly<{
  groups: readonly PickerGroup[];
  conditions: Conditions | undefined;
  units: Units;
  isFiltered: boolean;
  onFilter: (isOn: boolean) => void;
  /**
   * "Or pick from the closet" beside a suggestion; "From the closet" when
   * there is none — *"'OR PICK' loses its OR"* (round 22, A2 No
   * suggestion).
   */
  isOr: boolean;
  selected: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
  onOpen: (group: UiGroup) => void;
  error: string | undefined;
  /**
   * The screen's one status region (rule 08): the filter says there how
   * many pieces it now shows, which otherwise changes in silence.
   */
  onStatus: (sentence: string) => void;
}>): JSX.Element {
  const rows = groups.filter((group) => rowGroups().has(group.group));
  const chips = groups.filter((group) => !rowGroups().has(group.group));
  const { matchingOrKept, keep } = useMatchingOrKept(selected);
  const shown: Shown = isFiltered ? matchingOrKept : everything;
  // What a press does at this width, said before it is pressed: a sheet
  // below the desk, a push at it (Round 54 · 164.3).
  const opens = useIsAtDesk() ? undefined : "dialog";
  const countLine = isFiltered ? matchLine : totalLine;
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const showingLine = (isOn: boolean): string => {
    const showOf = isOn ? matchingOrKept : everything;
    const count = groups.reduce((sum, group) => sum + showOf(group).length, 0);
    return showingWords(count, total);
  };

  return (
    <section
      data-slot="closet-picker"
      aria-labelledby="closet-picker-heading"
      className="flex flex-col gap-3"
    >
      {/* The heading has its row, and the chip and its count the row
          under it (D2-05): side by side, the longer "Or pick" heading
          wrapped the chip to the left while the shorter one left it at
          the right, so one control sat in two places. */}
      <h2 id="closet-picker-heading" className="m-0 text-muted">
        <Mono step="xs">
          {isOr ? "Or pick from the closet" : "From the closet"}
        </Mono>
      </h2>
      {conditions === undefined ? undefined : (
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip
            isOn={isFiltered}
            onToggle={() => {
              onFilter(!isFiltered);
              onStatus(showingLine(!isFiltered));
            }}
          >
            {/* The drawn conditions, said in words, then what the chip
                does, in the words the sheet's own chip uses. Named by
                its content, so the name starts as the chip reads
                (WCAG 2.5.3). */}
            <Spoken
              shown={conditionsWords(conditions, units).shown}
              said={`${conditionsWords(conditions, units).said}, matches conditions`}
            />
          </FilterChip>
          <Mono step="xs" className="text-muted">
            {showingLine(isFiltered)}
          </Mono>
        </div>
      )}
      <div data-slot="kit-list" className="flex flex-col gap-3">
        {rows.map((group) => (
          <PieceRow
            key={group.group}
            group={group}
            tiles={shown(group)}
            outside={outsideWords(isFiltered ? conditions : undefined, units)}
            countLine={countLine(group)}
            opens={opens}
            picks={{
              selected,
              onToggle: (itemId) => {
                keep(itemId);
                onToggle(itemId);
              },
            }}
            onOpen={onOpen}
          />
        ))}
        {chips.length === 0 ? undefined : (
          <div className="flex flex-wrap gap-2">
            {chips.map((group) => (
              <CategoryChip
                key={group.group}
                group={group}
                shown={shown(group).length}
                picked={
                  group.items.filter((item) => selected.has(item.id)).length
                }
                opens={opens}
                onOpen={onOpen}
              />
            ))}
          </div>
        )}
      </div>
      <FieldMessage name="kit" error={error} />
    </section>
  );
}

/**
 * The label over a row's pieces the filter would hide (Round 65 · 376):
 * "Picked · outside feels 36°", in the feels-like the filter matches on
 * (D-212). Nothing to say with the filter off, or without conditions to
 * filter by, where nothing is hidden. Said "Picked, outside feels like 36
 * degrees": the dot as a comma (#1639 A9), the reading in words (#1634
 * A45).
 */
function outsideWords(
  conditions: Conditions | undefined,
  units: Units,
): { shown: string; said: string } | undefined {
  if (conditions === undefined) return undefined;
  const feels = midSentence(
    measuredLine(
      [[{ kind: "temp", tempC: conditions.feelsLikeC, feels: "feels" }]],
      units,
    ),
  );
  return {
    shown: `Picked · outside ${feels.shown}`,
    said: `Picked, outside ${feels.said}`,
  };
}

/**
 * One row of tiles (TOPS, OUTER, BOTTOMS): its count and ALL ›, then its
 * pieces. With the filter on, a piece it would hide — in the kit, or
 * pressed on this page — sits in its own row after the matches, under
 * `outside`'s one MONO.xs label in ink-2 (`--quiet`). The tile itself is a
 * normal pressed tile, with no mark (Round 65 · 376, #1305). Unpicked, it
 * stays until the runner leaves, and the row and its label go with it.
 */
interface PieceRowProps {
  group: PickerGroup;
  tiles: readonly PickerItem[];
  /**
  The outside row's label, while the filter is on; nothing while it is off.
  */
  outside: { shown: string; said: string } | undefined;
  countLine: CountLine;
  opens: "dialog" | undefined;
  /**
  The kit so far, and what a tile's press does to it.
  */
  picks: {
    selected: ReadonlySet<string>;
    onToggle: (itemId: string) => void;
  };
  onOpen: (group: UiGroup) => void;
}

function PieceRow(props: Readonly<PieceRowProps>): JSX.Element {
  const { group, tiles, outside } = props;
  const { selected, onToggle } = props.picks;
  // The pieces the filter would hide, under their label, while it is on.
  const apart =
    outside === undefined
      ? undefined
      : { label: outside, items: tiles.filter((item) => !item.matches) };
  const inside =
    apart === undefined ? tiles : tiles.filter((item) => item.matches);
  const tileRow = (items: readonly PickerItem[]) => (
    // `-m-1 p-1`: the pressed ring sits 4px outside the well, and a
    // scrolling row clips what overflows it.
    <div className="-m-1 flex gap-2 overflow-x-auto p-1">
      {items.map((item) => (
        <PieceTile
          key={item.id}
          item={item}
          pressed={selected.has(item.id)}
          onToggle={() => {
            onToggle(item.id);
          }}
        />
      ))}
    </div>
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {/* A heading under "From the closet", so a reader moves from one
            category to the next by heading rather than through every
            tile (#1127, the owner's call: no visual change). */}
        <h3 className="m-0 font-normal">
          <Mono step="xs" className="text-muted">
            <Spoken {...props.countLine} />
          </Mono>
        </h3>
        <button
          type="button"
          aria-haspopup={props.opens}
          aria-label={`All ${uiGroupLabels()[group.group]}`}
          onClick={() => {
            props.onOpen(group.group);
          }}
          className="target flex items-center font-semibold text-cold-text"
        >
          {/* The › is drawn, not said: the button's name already says
              where it goes, and its content is read as "All ›". */}
          <Mono step="xs">
            All <span aria-hidden="true">&rsaquo;</span>
          </Mono>
        </button>
      </div>
      {tileRow(inside)}
      {apart === undefined || apart.items.length === 0 ? undefined : (
        <div data-part="outside-row" className="flex flex-col gap-2">
          <Mono step="xs" className="text-quiet">
            <Spoken {...apart.label} />
          </Mono>
          {tileRow(apart.items)}
        </div>
      )}
    </div>
  );
}

/**
 * The chip's two looks: the outline every chip wears, and pressed — chalk,
 * the ground's ink filled — while it holds picks (Round 65 · 377).
 */
export const CATEGORY_CHIP_CLASS = {
  resting:
    "flex items-center gap-1 rounded-pill border border-hairline px-3 text-quiet",
  picked: `flex items-center gap-1 rounded-pill border border-ink bg-ink px-3 text-ground ${INK_HOVER_CLASS}`,
} as const;

/**
 * A "+ CATEGORY" chip: a group A2 draws no tiles for, which opens A2b.
 * Holding picks, the count alone could not say so, so the chip is pressed
 * and its count becomes the picks — "+ Gloves · 1 picked" — and its name
 * says both, "Gloves, 3 pieces, 1 picked" (Round 65 · 377, #1306). It
 * names no picked piece, and it is not a toggle, so it has no
 * `aria-pressed`: opening it is unchanged.
 */
function CategoryChip({
  group,
  shown,
  picked,
  opens,
  onOpen,
}: Readonly<{
  group: PickerGroup;
  shown: number;
  picked: number;
  opens: "dialog" | undefined;
  onOpen: (group: UiGroup) => void;
}>): JSX.Element {
  const label = uiGroupLabels()[group.group];
  const isHolding = picked > 0;
  return (
    <button
      type="button"
      aria-haspopup={opens}
      aria-label={
        isHolding
          ? `${label}, ${counted(shown, "piece", "pieces")}, ${String(picked)} picked`
          : undefined
      }
      onClick={() => {
        onOpen(group.group);
      }}
      className={`target ${
        isHolding ? CATEGORY_CHIP_CLASS.picked : CATEGORY_CHIP_CLASS.resting
      }`}
    >
      <Mono step="xs">
        {isHolding
          ? `+ ${label} · ${String(picked)} picked`
          : `+ ${label} ${String(shown)}`}
      </Mono>
    </button>
  );
}

/**
 * Round 20's rule for a kit, on the picker: there has to be a piece. `send`
 * gets the kit once it parses; otherwise the schema's own sentence is the
 * picker's `error` until the next pick (`clear`) or the next send. A2's
 * Next and Change pieces' Save are both this.
 */
export function useKitChoice(send: (itemIds: string[]) => void): {
  error: string | undefined;
  clear: () => void;
  send: (itemIds: readonly string[]) => void;
} {
  const [error, setError] = useState<string | undefined>();
  return {
    error,
    clear: () => {
      setError(undefined);
    },
    send: (itemIds) => {
      const parsed = kitChoice.safeParse(itemIds);
      if (!parsed.success) {
        // The schema's own sentence. An empty kit breaks one rule, so
        // there is one issue; the list is written out whole rather than
        // indexed, so no guard stands in for an issue a failed parse
        // always has.
        setError(String(parsed.error.issues.map((issue) => issue.message)));
        return;
      }
      setError(undefined);
      send(parsed.data);
    },
  };
}

/**
 * The picker and the sheet a group opens into, with the filter and the
 * open group they share. What is picked is the screen's, so it comes in.
 */
export function KitChooser({
  context,
  picks,
  units,
  isOr,
  onStatus,
  onPush,
}: Readonly<{
  /**
  The run's conditions and the closet, from A2's read or Change pieces'.
  */
  context: Pick<AttachContext, "conditions" | "groups">;
  picks: {
    selected: ReadonlySet<string>;
    onToggle: (itemId: string) => void;
    error: string | undefined;
  };
  units: Units;
  isOr: boolean;
  onStatus: (sentence: string) => void;
  onPush: (group: UiGroup) => void;
}>): JSX.Element {
  const { conditions } = context;
  const [isFiltered, setIsFiltered] = useState(conditions !== undefined);
  const [sheetGroup, setSheetGroup] = useState<UiGroup | undefined>();
  const openGroup = context.groups.find((group) => group.group === sheetGroup);

  return (
    <>
      <KitList
        groups={context.groups}
        conditions={conditions}
        units={units}
        isFiltered={isFiltered}
        onFilter={setIsFiltered}
        isOr={isOr}
        selected={picks.selected}
        onToggle={picks.onToggle}
        // A list that can grow pushes at the desk (Round 54 · 164.3);
        // below it the sheet stays as it is.
        onOpen={(group) => {
          if (isAtDesk()) onPush(group);
          else setSheetGroup(group);
        }}
        error={picks.error}
        onStatus={onStatus}
      />
      <KitSheet
        group={openGroup}
        conditions={conditions}
        units={units}
        selected={picks.selected}
        onToggle={picks.onToggle}
        onClose={() => {
          setSheetGroup(undefined);
        }}
      />
    </>
  );
}

/**
 * A2b — one category, as a sheet (round 20): *"Filters, search, and
 * multi-select live here — never in the main flow. A 200-piece closet uses
 * the same screen."*
 *
 * It edits the same kit the main screen does, as A3b edits A3's answer:
 * a piece ticked here is a pressed tile there when the sheet closes.
 *
 * **The filter starts on, unless it would hide everything** — *"a
 * category with zero matches opens with the filter off"* — and never
 * without conditions to filter by.
 */
export function KitSheet({
  group,
  conditions,
  units,
  selected,
  onToggle,
  onClose,
}: Readonly<{
  group: PickerGroup | undefined;
  conditions: Conditions | undefined;
  units: Units;
  selected: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
  onClose: () => void;
}>): JSX.Element {
  return (
    <Sheet
      open={group !== undefined}
      onClose={onClose}
      label={group === undefined ? "Pick" : uiGroupLabels()[group.group]}
    >
      {group === undefined ? undefined : (
        // Keyed by the group, so opening a second category starts its own
        // search and its own filter rather than inheriting the last one's.
        <PickBody
          key={group.group}
          layout="sheet"
          group={group}
          conditions={conditions}
          units={units}
          selected={selected}
          onToggle={onToggle}
          onDone={onClose}
        />
      )}
    </Sheet>
  );
}

/**
 * A2b at the desk (Round 54 · 164.3): not a sheet but a push into the 620
 * column — *"A list that can grow pushes."* The back link to A2, the title,
 * the meta, search, one card of checkboxes, then Done as the flow's pink
 * caps button at content width. Both ways out keep the picks: they are
 * A2's, and A2 is still there behind this page.
 */
export function KitPage({
  group,
  conditions,
  units,
  selected,
  onToggle,
  back,
  onDone,
}: Readonly<{
  group: PickerGroup;
  conditions: Conditions | undefined;
  units: Units;
  selected: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
  back: ReactNode;
  onDone: () => void;
}>): JSX.Element {
  return (
    <PushPage slot="kit-page" back={back}>
      <PickBody
        key={group.group}
        layout="push"
        group={group}
        conditions={conditions}
        units={units}
        selected={selected}
        onToggle={onToggle}
        onDone={onDone}
      />
    </PushPage>
  );
}

function pickListClass() {
  const classes: Readonly<Record<PickLayout, string>> = {
    sheet: "m-0 flex list-none flex-col gap-1 p-0",
    push: "m-0 flex list-none flex-col gap-1 rounded-card border border-hairline bg-panel px-4 py-2",
  };
  return classes;
}

/**
 * The sheet and the push are one body; what differs is the frame. In the
 * push the title is the page's heading, the checkboxes sit in one card,
 * and Done is the flow's forward action (Round 54 · 167).
 */
type PickLayout = "sheet" | "push";

/**
 * The pieces A2b lists: the filter's, then those whose brand and name, as
 * the row reads them, hold the search, so a piece with no brand is found
 * by its name alone.
 */
function foundIn(
  group: PickerGroup,
  isFiltered: boolean,
  query: string,
): readonly PickerItem[] {
  const needle = query.toLowerCase();
  const shownHere: Shown = isFiltered ? matchingOnly : everything;
  return shownHere(group).filter((item) =>
    fullName(item).toLowerCase().includes(needle),
  );
}

/**
 * How long A2b waits after the last keystroke before it says what the
 * search shows: once a word is typed, not once per letter.
 */
const SEARCH_SAID_AFTER_MS = 600;

/**
 * What A2b's own status region says: "Showing 4 of 14" when the filter
 * toggles, and once the typing stops, when the search changes (#1634 A44).
 *
 * **A second region, by the owner's exception to design 112 rule 7**
 * (2026-12-08): the screen's region is inert behind the modal sheet, and
 * at the desk it is hidden with the screen the push covers, so A2b says
 * its own count. A toggle says it at once and drops a search's pending
 * count, which was counted under the filter it replaces.
 */
function useShowingSaid(group: PickerGroup): {
  said: string;
  onFilter: (isFiltered: boolean, query: string) => void;
  onSearch: (isFiltered: boolean, query: string) => void;
} {
  const [said, setSaid] = useState("");
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = (isFiltered: boolean, query: string): void => {
    setSaid(
      showingWords(
        foundIn(group, isFiltered, query).length,
        group.items.length,
      ),
    );
  };
  return {
    said,
    onFilter: (isFiltered, query) => {
      clearTimeout(pending.current);
      say(isFiltered, query);
    },
    onSearch: (isFiltered, query) => {
      clearTimeout(pending.current);
      pending.current = setTimeout(() => {
        say(isFiltered, query);
      }, SEARCH_SAID_AFTER_MS);
    },
  };
}

function PickBody({
  layout,
  group,
  conditions,
  units,
  selected,
  onToggle,
  onDone,
}: Readonly<{
  layout: PickLayout;
  group: PickerGroup;
  conditions: Conditions | undefined;
  units: Units;
  selected: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
  onDone: () => void;
}>): JSX.Element {
  const [query, setQuery] = useState("");
  const [isFiltered, setIsFiltered] = useState(
    conditions !== undefined && group.matchCount > 0,
  );
  const showing = useShowingSaid(group);
  const label = uiGroupLabels()[group.group];
  const found = foundIn(group, isFiltered, query);
  const chosen = group.items.filter((item) => selected.has(item.id)).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        {/* The pushed page's heading. In the sheet, the sheet's own label
            is the title (#643). */}
        {layout === "push" ? <PushTitle>{label}</PushTitle> : undefined}
        <Mono step="xs" className="text-muted">
          {conditions === undefined ? (
            counted(group.items.length, "piece", "pieces")
          ) : (
            <MatchCount group={group} conditions={conditions} units={units} />
          )}
        </Mono>
        <Mono step="xs">{chosen} selected</Mono>
      </div>
      <label className="target flex flex-col gap-1">
        <Mono step="xs" className="text-label">
          Search
        </Mono>
        <input
          type="search"
          value={query}
          placeholder={`Search ${label.toLowerCase()}…`}
          onChange={(event) => {
            setQuery(event.target.value);
            showing.onSearch(isFiltered, event.target.value);
          }}
          className="rounded-field border border-hairline bg-panel px-3 py-2 text-body"
        />
      </label>
      {conditions === undefined ? undefined : (
        <FilterChip
          isOn={isFiltered}
          onToggle={() => {
            setIsFiltered(!isFiltered);
            showing.onFilter(!isFiltered, query);
          }}
        >
          Matches conditions
        </FilterChip>
      )}
      <FormStatus>{showing.said}</FormStatus>
      <ul role="list" className={pickListClass()[layout]}>
        {found.map((item) => (
          <PickRow
            key={item.id}
            item={item}
            isChecked={selected.has(item.id)}
            onToggle={() => {
              onToggle(item.id);
            }}
          />
        ))}
      </ul>
      {isFiltered && group.hiddenByFilterCount > 0 ? (
        <Mono step="xs" className="text-muted">
          {/* The dot is drawn, the comma said (#1639 A9). */}
          <Dotted
            parts={["Hidden by the filter", String(group.hiddenByFilterCount)]}
          />
        </Mono>
      ) : undefined}
      {/* The hairline pill in the sheet and on the pushed page alike. */}
      <PushDone onDone={onDone} />
    </div>
  );
}

/**
 * "4 of 14 match feels 37° damp", its reading said in words, as the
 * header's is (#1634 A45).
 */
function MatchCount({
  group,
  conditions,
  units,
}: Readonly<{
  group: PickerGroup;
  conditions: Conditions;
  units: Units;
}>): JSX.Element {
  const count = `${String(group.matchCount)} of ${String(group.items.length)} match`;
  const reading = conditionsWords(conditions, units);
  return (
    <Spoken
      shown={`${count} ${reading.shown}`}
      said={`${count} ${reading.said}`}
    />
  );
}

/**
 * One of A2b's pieces, as a checkbox. R54·166.3: A2b's picks are
 * checkboxes, drawn from the shared set; the label is a choice, so 400.
 *
 * Its [UNTESTED] mark is drawn, and said as the checkbox's description,
 * "no runs yet", which is what it means: heard inside the name, it was
 * part of the piece's (#1634 A46, the owner, 2026-12-08).
 */
function PickRow({
  item,
  isChecked,
  onToggle,
}: Readonly<{
  item: PickerItem;
  isChecked: boolean;
  onToggle: () => void;
}>): JSX.Element {
  const untestedId = useId();
  return (
    <li>
      <label className="target flex cursor-pointer items-center gap-3 text-body font-normal">
        <input
          type="checkbox"
          className="control-check"
          checked={isChecked}
          aria-describedby={item.untested ? untestedId : undefined}
          onChange={onToggle}
        />
        <span>{fullName(item)}</span>
        {item.untested ? (
          <>
            <span aria-hidden="true">
              <Bracketed className="text-muted">untested</Bracketed>
            </span>
            {/* Hidden, so not in the name; a description reaches it. */}
            <span id={untestedId} hidden>
              no runs yet
            </span>
          </>
        ) : undefined}
        {item.retired ? (
          <Mono step="xs" className="text-muted">
            Retired
          </Mono>
        ) : undefined}
      </label>
    </li>
  );
}
