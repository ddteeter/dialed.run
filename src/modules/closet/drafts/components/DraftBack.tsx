import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import {
  ControlFailureBand,
  FormStatus,
  Icon,
  PendingLabel,
  QUIET_CANCEL,
  inFlight,
  useControlAction,
} from "../../../../ui";

/**
"Remove draft": the quiet text control, at the 44px target.
*/
const REMOVE_CLASS = `target ${QUIET_CANCEL}`;

/**
 * A draft's way out of F (Design 392, #1437, a guess until Round 67):
 * back to the drafts, as `BackToCloset` is back to the closet, and a
 * quiet "Remove draft" for a link that will never be a piece, so a dead
 * one does not hold one of the runner's 100 drafts for good.
 *
 * Handed to F as its `back`, so the form needs no router of its own.
 */
export function DraftBack({
  remove,
  onRemoved,
}: Readonly<{
  remove: () => Promise<void>;
  onRemoved: () => Promise<void>;
}>): JSX.Element {
  const removing = useControlAction({
    kicker: "Not removed",
    action: remove,
    onSuccess: onRemoved,
  });
  return (
    <div className="flex flex-col gap-2">
      <FormStatus>{removing.status}</FormStatus>
      <div className="flex items-center justify-between gap-4">
        <Link
          to="/closet/drafts"
          className="target inline-flex items-center gap-2 self-start text-body text-quiet no-underline"
        >
          <Icon name="back" />
          Drafts
        </Link>
        <button
          type="button"
          className={REMOVE_CLASS}
          {...inFlight(removing.pending)}
          onClick={() => {
            void removing.run();
          }}
        >
          <PendingLabel
            label="Remove draft"
            pendingLabel="Removing"
            pending={removing.pending}
          />
        </button>
      </div>
      <ControlFailureBand
        failure={removing.failure}
        onRetry={removing.retry}
        retryRef={removing.retryRef}
      />
    </div>
  );
}
