import type { JSX, Ref } from "react";
import { useId, useState } from "react";

import { CHIP, Dotted, Mono } from "../../../ui";
import type { NameableItem, NamedResult, NamingOffer } from "../naming";
import type { ShownName } from "../../../lib/contracts";
import type { NameIdentity } from "../inputs";
import { MoreDisclosure } from "./MoreDisclosure";
import { NameRowForm, type NameRowFormProps } from "./NameRowForm";

/**
 * Screen P2.5 — "make them real" (design §AC).
 *
 * **The argument, in design's words: a category can't remember.** "Merino
 * base layer" cannot hold a temperature range, because no two of them are
 * the same garment — every verdict given to it averages against strangers'
 * different pieces. A named product is one object, and naming is how a
 * runner's piece joins a population.
 *
 * **Every generic row is offered, and the order carries the suggestion**
 * (rule 01) — the same doctrine as §AA's one list: rank, never filter. No
 * badge claims to know a stranger's favourites.
 *
 * **In v1 the order is closet order, and that is rule 02, not a shortcut.**
 * Design sorts rows worn on an O4-tagged run into their own heading first;
 * O4 is bulk history import and is out of this packet's scope (D-13), so
 * there are no tagged runs and rule 02 applies: *"the first heading is
 * absent — not empty. One flat list, closet order."*
 *
 * **Never a gate** (rule 04). The counter is a fraction, not a quota;
 * the step's Skip and Next (`PasteFirst`) are live at zero named. O3 can say "enough to start" because six
 * taps is a real threshold for a first call — naming changes nothing about
 * whether the app works today.
 */
const FOLD = 5;

export function NamePieces({
  offer,
  nameGarment,
  brandOptions,
  onBrandInput,
  modelOptions,
  firstRef,
  onStale,
}: Readonly<{
  offer: NamingOffer;
  nameGarment: (input: {
    data: { itemId: string; shown: ShownName } & NameIdentity;
  }) => Promise<NamedResult>;
  /**
  Brand suggestions for the row being named, from the curated seed list.
  */
  brandOptions: readonly string[];
  onBrandInput: (value: string) => void;
  /**
  This brand's known products — design's chips, "typed only if none fit".
  */
  modelOptions: readonly string[];
  /**
  The first row's "Name it", for P2.5 to move focus to as the list opens (393).
  */
  firstRef?: Ref<HTMLButtonElement> | undefined;
  onStale?: NameRowFormProps["onStale"];
}>): JSX.Element {
  const [naming, setNaming] = useState<string>();
  const [named, setNamed] = useState<ReadonlyMap<string, NamedResult>>(
    new Map(),
  );
  const [expanded, setExpanded] = useState(false);

  // Only a linked product counts. A brand-only row has told us something
  // true and is not finished (rule 04), so counting it would inflate the
  // fraction against the runner's own sense of what they have done.
  //
  // The count is read, not announced: each row's own form owns the live
  // region and says what it named. Two regions on one screen is the case
  // §Forms & failure names outright — "two live regions firing at once
  // means one of them is lost" — and the screen-level one said less.
  let namedCount = 0;
  for (const [, row] of named) if (row.isNamed) namedCount += 1;

  const hidden = offer.items.slice(FOLD);
  const shown = expanded ? offer.items : offer.items.slice(0, FOLD);

  return (
    <div className="flex flex-col gap-5">
      <p className="m-0 text-body text-quiet">
        Name those. A category can&rsquo;t remember &mdash; a product can.
      </p>

      <ul role="list" className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((item, index) => (
          <li key={item.itemId}>
            <PieceRow
              item={item}
              startRef={index === 0 ? firstRef : undefined}
              result={named.get(item.itemId)}
              isNaming={naming === item.itemId}
              onStartNaming={() => {
                setNaming(item.itemId);
              }}
              nameGarment={nameGarment}
              brandOptions={brandOptions}
              onBrandInput={onBrandInput}
              modelOptions={modelOptions}
              onStale={onStale}
              onNamed={(result) => {
                setNamed((previous) =>
                  new Map(previous).set(item.itemId, result),
                );
                setNaming(undefined);
              }}
            />
          </li>
        ))}
      </ul>

      <MoreDisclosure
        remaining={hidden.length}
        expanded={expanded}
        onToggle={() => {
          setExpanded((previous) => !previous);
        }}
      />

      <div className="border-t border-hairline pt-3">
        {/* A fraction, never a goal — and the same sentence shape the
            closet nudge already uses, so a runner meets one idea twice
            rather than two ideas once. */}
        <Mono className="text-muted">
          {namedCount} of {offer.totalCount} named
        </Mono>
      </div>
    </div>
  );
}

/**
 * A row's edge for its state (AC2a and AC3a, R55·229): the open row a 2px
 * ink edge, so it reads as the one being named; a named row a teal edge,
 * as its teal "… · MATCHED" says it is done; any other row a hairline.
 */
function rowEdge(isNaming: boolean, isFinished: boolean): string {
  if (isNaming) return openRow();
  return isFinished ? namedRow() : restingRow();
}

function openRow() {
  return "flex flex-col gap-3 rounded-field border-2 border-ink bg-ground px-4 py-3";
}
function namedRow() {
  return "flex flex-col gap-3 rounded-field border border-teal bg-ground px-4 py-3";
}
function restingRow() {
  return "flex flex-col gap-3 rounded-field border border-hairline bg-ground px-4 py-3";
}

/**
 * One offer: what it is now, and the form that gives it a name.
 *
 * Collapsed it states the Z language — `categoryLabel · GENERIC` — because
 * that is what the closet says about it everywhere else. Named, it states
 * the identity it gained.
 */
function PieceRow({
  item,
  startRef,
  result,
  isNaming,
  onStartNaming,
  nameGarment,
  brandOptions,
  onBrandInput,
  modelOptions,
  onNamed,
  onStale,
}: Readonly<{
  item: NameableItem;
  startRef: Ref<HTMLButtonElement> | undefined;
  result: NamedResult | undefined;
  isNaming: boolean;
  onStartNaming: () => void;
}> &
  Pick<
    NameRowFormProps,
    | "nameGarment"
    | "brandOptions"
    | "onBrandInput"
    | "modelOptions"
    | "onNamed"
    | "onStale"
  >): JSX.Element {
  // A named row shows what it gained; a brand-only one shows what it now
  // knows and keeps its offer (rule 04).
  const label = result?.label ?? item.label;
  const subtitle = result?.subtitle ?? item.subtitle;
  const isFinished = result?.isNamed === true;
  const labelId = useId();

  return (
    <div data-part="piece-row" className={rowEdge(isNaming, isFinished)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span id={labelId} className="text-body font-semibold">
            {label}
          </span>
          <Mono
            step="xs"
            className={isFinished ? "text-dialed-text" : "text-muted"}
          >
            <Dotted parts={subtitle} />
          </Mono>
        </div>
        {isNaming || isFinished ? undefined : (
          <button
            ref={startRef}
            type="button"
            onClick={onStartNaming}
            // Which piece, for a reader that hears the button alone: one
            // per row would otherwise all say "Name it" (#582). Described
            // by the row's own name, as garment detail's Edit and Retire
            // are; the name stays the visible words (D-187).
            aria-describedby={labelId}
            className={`target shrink-0 ${CHIP}`}
          >
            <Mono step="xs">Name it</Mono>
          </button>
        )}
      </div>
      {isNaming ? (
        <NameRowForm
          itemId={item.itemId}
          label={item.label}
          // What the page shows now: the answer of a naming that landed,
          // whose piece stays on offer when it gave a brand alone.
          shown={result?.shown ?? item.shown}
          nameGarment={nameGarment}
          brandOptions={brandOptions}
          onBrandInput={onBrandInput}
          modelOptions={modelOptions}
          onNamed={onNamed}
          onStale={onStale}
        />
      ) : undefined}
    </div>
  );
}
