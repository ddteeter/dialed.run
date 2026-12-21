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
 * What removing a draft hands the list it returns to: "Draft removed."
 * (392). **History state, never the URL**, as a deleted garment's name
 * is (`GarmentDetail`): only the app's own navigation writes it, and a
 * reload does not say it again.
 */
declare module "@tanstack/react-router" {
  interface HistoryState {
    draftRemoved?: boolean;
  }
}

/**
"Remove draft": the quiet text control, at the 44px target.
*/
function removeClass() {
  const classes = `target ${QUIET_CANCEL}`;
  return classes;
}

/**
 * A draft's way back from F: to the drafts, as `BackToCloset` is back to
 * the closet. Handed to F as its `back`, so the form needs no router of
 * its own.
 */
export function DraftBack(): JSX.Element {
  return (
    <Link
      to="/closet/drafts"
      className="target inline-flex items-center gap-2 self-start text-body text-quiet no-underline"
    >
      <Icon name="back" />
      Drafts
    </Link>
  );
}

/**
 * "Remove draft" (Design 392, #1437, Round 67): the quiet underlined
 * text button under F's submit, on a draft in every state, with no
 * confirm, since a draft holds only a link. A dead link would otherwise
 * hold one of the runner's 100 drafts for good. Handed to F as its
 * `afterSubmit`; the route returns to the list, which says "Draft
 * removed."
 */
export function RemoveDraft({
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
      <button
        type="button"
        className={removeClass()}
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
      <ControlFailureBand
        failure={removing.failure}
        onRetry={removing.retry}
        retryRef={removing.retryRef}
      />
    </div>
  );
}
