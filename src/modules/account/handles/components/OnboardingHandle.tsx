import type { JSX } from "react";

import {
  ControlFailureBand,
  PendingLabel,
  inFlight,
  useControlAction,
} from "../../../../ui";
import { whileFresh } from "../../../../lib/seen-revision";
import type { RenameNotice } from "../username";
import { HandleForm, type Claim } from "./HandleForm";
import { HandleStep } from "./HandleStep";

/**
O0's Keep as the server function takes it: the placeholder shown.
*/
type Keep = (input: { data: { shown: string } }) => Promise<unknown>;

/**
 * "Keep @runner_4821 for now" (round 27 #16): the re-pick is dismissed and
 * the placeholder stays; Settings › Username works as usual afterwards. A
 * control outside the form, so `useControlAction`'s pending label and
 * band.
 */
function KeepPlaceholder({
  current,
  keep,
  onKept,
  onStale,
}: Readonly<{
  current: string;
  keep: Keep;
  onKept: () => void | Promise<void>;
  onStale: (() => void) | undefined;
}>): JSX.Element {
  const keeping = useControlAction<[]>({
    kicker: "Not kept",
    // Held to the placeholder shown (#1408): a later rename's is another.
    action: () => whileFresh(() => keep({ data: { shown: current } }), onStale),
    onSuccess: onKept,
  });
  return (
    <div className="flex flex-col gap-4">
      <ControlFailureBand
        failure={keeping.failure}
        onRetry={keeping.retry}
        retryRef={keeping.retryRef}
      />
      <button
        type="button"
        {...inFlight(keeping.pending)}
        onClick={() => {
          void keeping.run();
        }}
        className="target cursor-pointer self-start border-none bg-transparent p-0 text-body font-semibold text-ink underline underline-offset-4"
      >
        <PendingLabel
          label={`Keep @${current} for now`}
          pendingLabel="Keeping"
          pending={keeping.pending}
        />
      </button>
    </div>
  );
}

/**
 * O0 at `/onboarding/handle` (round 26 #7), in one of its two forms: the
 * first pick, which goes on to O1; or, with a `notice`, the re-pick a
 * moderator's rename owes (ACC-12; round 27 #16) — Save username or Keep
 * the placeholder, either of which ends it, then home.
 */
export function OnboardingHandle({
  notice,
  current,
  claim,
  keep,
  onFirstHandle,
  onRepicked,
  onStale,
}: Readonly<{
  notice: RenameNotice | undefined;
  /**
   * The handle held now, if any: a first pick reached again by Back from
   * O1 is held to it (#1408), not to having none.
   */
  current?: string | undefined;
  claim: Claim;
  keep: Keep;
  /**
  Reads the page again when a press was refused because the handle moved.
  */
  onStale?: (() => void) | undefined;
  /**
  After the first pick: on to O1. Each returns its navigation, so the button keeps working until the page has gone (#1254).
  */
  onFirstHandle: () => void | Promise<void>;
  /**
  After Save username or Keep: home.
  */
  onRepicked: () => void | Promise<void>;
}>): JSX.Element {
  return (
    <HandleStep notice={notice}>
      {notice === undefined ? (
        <HandleForm
          carry="page"
          claim={claim}
          shown={current}
          onStale={onStale}
          submitLabel="Next"
          pendingLabel="Checking"
          successMessage="Username saved."
          onClaimed={onFirstHandle}
        />
      ) : (
        <>
          <HandleForm
            carry="page"
            claim={claim}
            shown={notice.current}
            onStale={onStale}
            isRuleOnly
            submitLabel="Save username"
            pendingLabel="Saving"
            successMessage="Username saved."
            onClaimed={onRepicked}
          />
          <KeepPlaceholder
            current={notice.current}
            keep={keep}
            onKept={onRepicked}
            onStale={onStale}
          />
        </>
      )}
    </HandleStep>
  );
}
