import { useId } from "react";
import type { JSX } from "react";

import {
  inFlight,
  MONO_CLASS,
  PendingLabel,
  useControlAction,
} from "../../../ui";
import { ControlFailureBand } from "../../../ui";
import { signedInAs } from "../signed-in-as";

/**
 * The row's two lines, for each of the two sign-outs (R55·182.2): Account's
 * "Every device", the last SIGN-IN row, and Settings' own, the index's last
 * row, alone in its group.
 */
function rowLines(
  isEverywhere: boolean,
  username: string | undefined,
): RowLines {
  if (isEverywhere) {
    return {
      title: "Every device",
      subtitle: "Signs out your phone and other browsers",
      scope: "every device",
    };
  }
  return {
    title: signedInAs(username),
    subtitle: "On this device",
    scope: "on this device",
  };
}

/**
 * A row's two drawn lines, and what its verb signs out, said after the
 * drawn "Sign out" so the button's name tells the two apart in a buttons
 * list, where a description is skipped (#1637 A8, owner, 2026-12-06 and
 * 2026-12-08): "Sign out every device", "Sign out on this device".
 */
interface RowLines {
  title: string;
  subtitle: string;
  scope: string;
}

/**
A settings row: Account's Every device, or Settings' own.
*/
interface SettingsRowProps {
  /**
   * ACC-7's "Sign out everywhere", on Settings › Account: every session
   * this account has, this device's included.
   */
  isEverywhere?: boolean | undefined;
  /**
  Settings' row names who is signed in, by handle once there is one.
  */
  username?: string | undefined;
  isDeskBar?: false | undefined;
}

/**
 * The Desk bar's Sign out (R55·194): mono capitals, underlined, at the
 * bar's right edge, rather than a settings row. It signs out this device
 * only, and names nobody.
 */
interface DeskBarProps {
  isDeskBar: true;
  isEverywhere?: undefined;
  username?: undefined;
}

/**
 * A sign-out row (R55·182): what it signs out, and one bold `--cold-text`
 * verb at its end, "Sign out", with no chevron, as every row that does
 * something ends. The caller puts it in its list.
 *
 * It lived on `/` until round 21 gave the landing page its own bar with
 * one action and nothing else; settings is where U1 draws it. A control
 * outside a form, so it is `useControlAction`'s: `[ Signing out ]` while
 * it waits, and a band saying the runner is still signed in if it fails —
 * the one outcome that must never be silent, since a runner who walks
 * away believing they are signed out on a shared machine is not.
 */
export function SignOutButton({
  signOut,
  isEverywhere = false,
  username,
  isDeskBar = false,
}: Readonly<
  { signOut: () => Promise<unknown> } & (SettingsRowProps | DeskBarProps)
>): JSX.Element {
  const control = useControlAction<[]>({
    action: signOut,
    kicker: "Still signed in",
  });

  return (
    <div
      data-part={isDeskBar ? "desk-sign-out" : "sign-out-row"}
      // At the Desk bar the failure band hangs under the bar's right edge.
      className={isDeskBar ? "flex flex-col items-end" : "flex flex-col gap-3"}
    >
      {isDeskBar ? (
        <DeskBarSignOut control={control} />
      ) : (
        <SignOutRow
          control={control}
          lines={rowLines(isEverywhere, username)}
        />
      )}
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </div>
  );
}

type SignOutControl = ReturnType<typeof useControlAction<[]>>;

/**
 * The settings row: its two lines, and the verb as the button. The row's
 * lines describe it, so "Sign out" is heard with what it signs out.
 */
function SignOutRow({
  control,
  lines,
}: Readonly<{
  control: SignOutControl;
  lines: RowLines;
}>): JSX.Element {
  const linesId = useId();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-hairline py-3">
      {/* Heard once, as the button's description, as Delete account's
          row is (round 52 #160): read as text too, they were said twice. */}
      <span
        id={linesId}
        aria-hidden="true"
        className="flex min-w-0 flex-col gap-1"
      >
        <span className="text-body font-semibold">{lines.title}</span>
        <span className="text-small text-muted">{lines.subtitle}</span>
      </span>
      <button
        type="button"
        {...inFlight(control.pending)}
        aria-describedby={linesId}
        onClick={() => {
          void control.run();
        }}
        className="target shrink-0 cursor-pointer border-none bg-transparent p-0 text-body font-bold text-cold-text"
      >
        <PendingLabel
          label="Sign out"
          pendingLabel="Signing out"
          pending={control.pending}
          // Flush right, the row's edge, as the export row's verb.
          align="end"
        />
        {/* Heard only: the drawn verb stays "Sign out" (R55·182). */}
        <span className="sr-only">{` ${lines.scope}`}</span>
      </button>
    </div>
  );
}

/**
The Desk bar's: mono capitals, underlined, flush with the bar's right edge.
*/
function DeskBarSignOut({
  control,
}: Readonly<{ control: SignOutControl }>): JSX.Element {
  return (
    <button
      type="button"
      {...inFlight(control.pending)}
      onClick={() => {
        void control.run();
      }}
      className={`target cursor-pointer border-none bg-transparent p-0 ${MONO_CLASS.xs} text-ink underline underline-offset-4`}
    >
      {/* Not reserved, and no side padding: SIGN OUT ends on the bar's
          right edge (R55·194, #1137 DESK-05) and sits right after
          OPERATOR · (R2-DESK-12a). Held room for "Signing out" had to go
          on one side of the word or the other, 46px short of the edge.
          In flight it grows leftward, the bar's edge holding it, and the
          page leaves at once. */}
      <PendingLabel
        label="Sign out"
        pendingLabel="Signing out"
        pending={control.pending}
        isReserved={false}
      />
    </button>
  );
}
