import { Link } from "@tanstack/react-router";
import type { JSX } from "react";
import { useState } from "react";

import type { Units } from "../../../../lib/contracts";
import { isStrangerAudience } from "../../../../lib/contracts";
import { toggledIn } from "../../../../lib/toggled-in";
import {
  Bracketed,
  CHALK_PILL,
  COLUMN,
  ControlFailureBand,
  FormStatus,
  Icon,
  inFlight,
  PendingLabel,
  PhoneBell,
  QUIET_CANCEL,
  useControlAction,
} from "../../../../ui";
import { ITEM_FLAG_LABELS } from "../../entries/chips";
import type { UiGroup } from "../../groups";
import type { PiecesContext } from "../pieces";
import { fullName, KitChooser, KitPage, useKitChoice } from "./KitPicker";
import { PushBack, PushFrame } from "./PushPage";

/**
 * Change pieces (Round 65 · 380, #1258): A2 as built, opened from a
 * logged kit, filtered by the run's feels-like, with the entry's pieces
 * pressed. Its foot is the save bar, which names what a save loses before
 * it is pressed: each removed piece that carries a flag, and on a shared
 * entry, that runners see the change. With neither it is `Save pieces`
 * alone.
 *
 * The flag goes with its piece; added pieces come with none; the verdict,
 * tags and effort stay. A saved kit goes back to the entry, which says
 * "Pieces saved." (the route's `onSaved`).
 */
interface ChangePiecesProps {
  context: PiecesContext;
  /**
  The viewer's own units — every number on this screen is theirs.
  */
  units: Units;
  /**
  The category A2b has pushed to at the desk, or none: the page itself.
  */
  pushed: UiGroup | undefined;
  onPush: (group: UiGroup) => void;
  onPushDone: () => void;
  changePieces: (input: {
    data: { entryId: string; itemIds: string[] };
  }) => Promise<unknown>;
  /**
  Back to the entry, once the kit holds what was picked.
  */
  onSaved: () => Promise<void>;
}

export function ChangePieces(props: Readonly<ChangePiecesProps>): JSX.Element {
  const { context, units, changePieces } = props;
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(context.pieces.map((piece) => piece.itemId)),
  );
  const [said, setSaid] = useState("");
  const save = useControlAction({
    kicker: "Not saved",
    action: async (itemIds: string[]) => {
      await changePieces({ data: { entryId: context.entryId, itemIds } });
    },
    onSuccess: props.onSaved,
  });

  const kit = useKitChoice((itemIds) => {
    void save.run(itemIds);
  });

  function toggle(itemId: string): void {
    setSelected((previous) => toggledIn(previous, itemId));
    kit.clear();
  }

  const pushedGroup = context.groups.find(
    (group) => group.group === props.pushed,
  );

  return (
    <div className={`${COLUMN} flex flex-col gap-6 px-5 pt-6 pb-8 wide:px-0`}>
      <PushFrame
        pushed={
          pushedGroup === undefined ? undefined : (
            <KitPage
              group={pushedGroup}
              conditions={context.conditions}
              units={units}
              selected={selected}
              onToggle={toggle}
              back={<PushBack>Change pieces</PushBack>}
              onDone={props.onPushDone}
            />
          )
        }
      >
        <header className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <BackToEntry entryId={context.entryId} />
            <PhoneBell />
          </div>
          <h1 className="m-0 font-display text-heading wide:text-title">
            Change pieces
          </h1>
        </header>
        <FormStatus>{save.status === "" ? said : save.status}</FormStatus>

        <KitChooser
          context={context}
          units={units}
          isOr={false}
          picks={{ selected, onToggle: toggle, error: kit.error }}
          onStatus={setSaid}
          onPush={props.onPush}
        />

        <div data-slot="save-bar" className="flex flex-col gap-3">
          <SaveWords context={context} selected={selected} />
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              {...inFlight(save.pending)}
              onClick={() => {
                kit.send([...selected]);
              }}
              className={`target ${CHALK_PILL}`}
            >
              <PendingLabel
                label="Save pieces"
                pendingLabel="Saving"
                pending={save.pending}
              />
            </button>
            <Link
              to="/feed/entry/$entryId"
              params={{ entryId: context.entryId }}
              className={`target ${QUIET_CANCEL}`}
            >
              Cancel
            </Link>
          </div>
          <ControlFailureBand
            failure={save.failure}
            onRetry={save.retry}
            retryRef={save.retryRef}
          />
        </div>
      </PushFrame>
    </div>
  );
}

/**
A piece on the kit that carries a flag.
*/
interface Flagged {
  itemId: string;
  flag: NonNullable<PiecesContext["pieces"][number]["flag"]>;
}

/**
 * What a save loses, said before it is pressed (Round 65 · 380): each
 * piece coming off with a flag on it, by the name its tile shows, and on
 * a shared entry that runners see the new pieces. Nothing when neither.
 */
function SaveWords({
  context,
  selected,
}: Readonly<{
  context: PiecesContext;
  selected: ReadonlySet<string>;
}>): JSX.Element | undefined {
  const names = new Map(
    context.groups.flatMap((group) =>
      group.items.map((item) => [item.id, fullName(item)] as const),
    ),
  );
  const losing = context.pieces.filter(
    (piece): piece is Flagged =>
      piece.flag !== undefined && !selected.has(piece.itemId),
  );
  const isShared = isStrangerAudience(context.audience);
  if (!isShared && losing.length === 0) return undefined;
  return (
    <p data-part="save-words" className="m-0 text-body">
      {losing.map((piece) => (
        <span key={piece.itemId}>
          {names.get(piece.itemId)} comes off, and its{" "}
          {/* D's own mark for a flag, `[TOO MUCH]` (a marked guess,
              Design 389, #1401). */}
          <Bracketed step="xs" className="font-semibold">
            {ITEM_FLAG_LABELS[piece.flag]}
          </Bracketed>{" "}
          flag with it.{" "}
        </span>
      ))}
      {isShared
        ? "This run is on the feed, so runners see the new pieces."
        : undefined}
    </p>
  );
}

/**
 * "← Back" above the title, to the entry the pieces are for — as A2's
 * goes back to its run (Round 55 · 242).
 */
function BackToEntry({ entryId }: Readonly<{ entryId: string }>): JSX.Element {
  return (
    <Link
      to="/feed/entry/$entryId"
      params={{ entryId }}
      className="target inline-flex items-center gap-2 self-start text-body text-ink no-underline"
    >
      <Icon name="back" size={20} />
      Back
    </Link>
  );
}
