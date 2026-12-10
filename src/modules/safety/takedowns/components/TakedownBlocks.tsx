import { useState } from "react";
import type { JSX } from "react";

import { monthDayLabel } from "../../../../lib/dates";
import {
  Bracketed,
  Dotted,
  ListSection,
  Mono,
  QUIET_PILL,
  useFormSubmit,
  useReturnFocus,
  ACTION_BAR,
  RECORD_PANEL,
} from "../../../../ui";
import { whileFresh } from "../../../../lib/seen-revision";
import { useFocusWhen } from "../../components/use-focus-when";
import { unblockRequesterInput } from "../../inputs";
import type { TakedownBlockListed, UnblockResult } from "../takedown-blocks";
import { QuestionInPlace } from "./RemovalRequests";

/**
 * The press, held to the block as Review listed it, by when it was made
 * (#1405): a key blocked again since is not lifted by a late copy.
 */
type Unblock = (input: {
  data: { key: string; createdAt: number };
}) => Promise<{ outcome: UnblockResult }>;

const KIND_WORD = { email: "address", ip: "network" } as const;

/**
 * Review's Blocked section (design 137): each block Block and decline all
 * made on `/takedown`, newest first, and its Unblock. Undesigned: the
 * Desk's record rows and the removal requests' question in place. Not
 * drawn while nothing is blocked.
 */
export function TakedownBlocks({
  blocks,
  unblock,
  onStale,
}: Readonly<{
  blocks: readonly TakedownBlockListed[];
  unblock: Unblock;
  /**
   * Reads the page again, when an Unblock was refused because the block
   * it held to is not the one there now.
   */
  onStale?: (() => void) | undefined;
}>): JSX.Element {
  // A refused press reads the page again, so the row shows the block
  // that stands now.
  const press: Unblock = (input) => whileFresh(() => unblock(input), onStale);
  return (
    <ListSection title="Blocked" items={blocks} hasCards>
      {(block) => <BlockRow key={block.key} block={block} unblock={press} />}
    </ListSection>
  );
}

/**
 * What a block is known by: an address by itself, a network by the
 * address on the request it was blocked from, when that is still kept.
 * Its facts, drawn with a dot between them and said with a comma (#1639).
 */
function blockNamed(block: TakedownBlockListed): string[] {
  const when = `blocked ${monthDayLabel(block.createdAt)}`;
  if (block.kind === "email") return [block.key, when];
  return block.address === undefined
    ? [when]
    : [`from a request by ${block.address}`, when];
}

function BlockRow({
  block,
  unblock,
}: Readonly<{ block: TakedownBlockListed; unblock: Unblock }>): JSX.Element {
  const [isAsking, setIsAsking] = useState(false);
  const [said, setSaid] = useState<string | undefined>();
  const askedFrom = useReturnFocus();
  // The answered question leaves with the button that had focus, so focus
  // goes to what it answered rather than to the page (#1636 A41). The line
  // mounts only once answered, so it is focused as it mounts.
  const focusSaid = useFocusWhen(true);
  return (
    <li data-part="takedown-block" className={RECORD_PANEL}>
      <span className="text-micro text-ink wrap-anywhere">
        <Bracketed step="xs">{KIND_WORD[block.kind]}</Bracketed>
        <Mono step="xs">
          <Dotted parts={blockNamed(block)} />
        </Mono>
      </span>
      {said !== undefined && (
        <p
          ref={focusSaid}
          role="status"
          tabIndex={-1}
          className="m-0 text-body"
        >
          {said}
        </p>
      )}
      {said === undefined && isAsking && (
        <UnblockQuestion
          block={block}
          unblock={unblock}
          onAnswered={setSaid}
          onCancel={() => {
            setIsAsking(false);
            askedFrom.restore();
          }}
        />
      )}
      {!isAsking && (
        <div className={ACTION_BAR}>
          <button
            ref={askedFrom.ref}
            type="button"
            className={`target ${QUIET_PILL}`}
            onClick={() => {
              setIsAsking(true);
            }}
          >
            Unblock
          </button>
        </div>
      )}
    </li>
  );
}

/**
What Unblock's answer says, in the row's place.
*/
function unblockedSaid(result: { outcome: UnblockResult }): string {
  return result.outcome === "unblocked"
    ? "Unblocked."
    : "That block is already lifted.";
}

function UnblockQuestion({
  block,
  unblock,
  onAnswered,
  onCancel,
}: Readonly<{
  block: TakedownBlockListed;
  unblock: Unblock;
  onAnswered: (said: string) => void;
  onCancel: () => void;
}>): JSX.Element {
  const form = useFormSubmit({
    carry: "page",
    schema: unblockRequesterInput(),
    action: (values) => unblock({ data: values }),
    successMessage: unblockedSaid,
    onSuccess: (result) => {
      onAnswered(unblockedSaid(result));
    },
  });
  return (
    <QuestionInPlace
      form={form}
      dataPart="unblock"
      onSubmit={() => {
        void form.submit({ key: block.key, createdAt: block.createdAt });
      }}
      answer={{
        label: "Unblock",
        pendingLabel: "Unblocking",
        onCancel,
        cancelHasFocus: true,
      }}
    >
      <p className="m-0 text-body">
        {`Unblock this ${KIND_WORD[block.kind]}? What it files next hides and alerts as usual.`}
      </p>
    </QuestionInPlace>
  );
}
