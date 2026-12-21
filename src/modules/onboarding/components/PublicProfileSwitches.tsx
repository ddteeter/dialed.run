import { useId, useState } from "react";
import type { JSX, Ref } from "react";

import { ControlFailureBand, ToggleField } from "../../../ui";
import { whileFresh } from "../../../lib/seen-revision";
import type { PublicProfilePress } from "../inputs";
import type { PublicProfileState } from "../public-profile";
import {
  SwitchStatus,
  switchTag,
  toggleFieldProps,
  useSavedSwitch,
} from "./saved-switch";
import type { SwitchOutcome } from "./saved-switch";

/**
 * Settings › Privacy's PUBLIC PROFILE group (D-151; round 41 #86b), in the
 * board's words. It saves as you switch, like ANONYMOUS TOTALS: a switch
 * moves as it is pressed and flips back if the save fails, under a `Not
 * changed` band (Design 382). Switches at their rows' right, SAVED beside
 * the one that saved, and "Saved." said once a save lands (D-185,
 * R54·166.3).
 */
export function publicProfileLabel() {
  return "Public profile";
}
export function showClosetLabel() {
  return "Show my closet";
}
export function showClosetLine() {
  return "Pieces in use, shoe mileage and retired pieces, on your public profile. Never notes or flags.";
}

/**
 * The status after turning the profile off while PUBLIC was the default:
 * the default moved to SHARED with it (D-151).
 */
export function defaultMovedLine() {
  return "New runs now default to Shared.";
}

/**
 * The "Public profile" switch's sub-line, on or off, naming where the
 * profile is: `app.dialed.run/@{handle}`. There is no switch without a
 * handle (round 42 #92), so there is always an address to name.
 */
export function publicProfileLine(isOn: boolean, handle: string): string {
  const address = `app.dialed.run/@${handle}`;
  return isOn
    ? `Anyone can see your public runs at ${address}. No sign-in.`
    : `Off. Anyone signed out who opens ${address} sees nothing. Public runs still open from their own links.`;
}

/**
 * The two switches. "Show my closet" shows only while the profile is on;
 * its value is kept while it is hidden (the writer leaves it alone).
 *
 * Turning the profile on is seen by anyone, so the server wants a
 * confirmed address, and its refusal opens the root's "Confirm your email
 * first" with the switch as it was.
 *
 * `onSaved` hands the saved state up, because the page shows it in two
 * more places: NEW RUNS' PUBLIC row, and the default it may have moved.
 * The caller says when that happened (`notice`).
 *
 * `isJustShown` is the switch arriving after the runner picked a username
 * in the sheet (round 42 #92): the sheet and its press are gone, so focus
 * lands on the switch they unlocked rather than on the page.
 */
export function PublicProfileSwitches({
  publicProfile,
  publicCloset,
  handle,
  notice,
  isJustShown = false,
  revisions,
  save,
  onSaved,
  onStale,
  onAnnounce,
}: Readonly<{
  publicProfile: boolean;
  publicCloset: boolean;
  /**
   * Each switch's revision as the page holds it, which its press sends
   * (design 321, #1403). The page keeps them from each save's answer.
   */
  revisions: { publicProfile: number; publicCloset: number };
  handle: string;
  notice: string | undefined;
  isJustShown?: boolean | undefined;
  save: (input: { data: PublicProfilePress }) => Promise<PublicProfileState>;
  onSaved: (state: PublicProfileState) => void;
  /**
  Re-reads the page after a press its switch had moved on from.
  */
  onStale?: (() => void) | undefined;
  /**
  The screen's one status region, when the screen has one (`SwitchStatus`).
  */
  onAnnounce?: ((status: string) => void) | undefined;
}>): JSX.Element {
  // One switch's answer, as pressed: its press adds the revision it holds.
  type PublicProfileChoice =
    { publicProfile: boolean } | { publicCloset: boolean };
  // The press carries the revision it was made at, so Try again sends
  // that one, not one a read since has brought (design 321).
  const control = useSavedSwitch<[PublicProfileChoice, number]>({
    action: async (choice, seenRevision) => {
      onSaved(
        await whileFresh(
          () => save({ data: { ...choice, seenRevision } }),
          onStale,
        ),
      );
    },
  });
  // The group's two switches, by the field each press sends. Every key of
  // a union, not only the keys its arms share.
  type KeysOf<T> = T extends unknown ? keyof T : never;
  type SwitchName = KeysOf<PublicProfileChoice>;
  // The press in flight, which its switch shows until the save is back,
  // and the switch whose tag shows: the one the latest press was on.
  const pressed: Partial<Record<SwitchName, boolean>> =
    control.asked?.[0] ?? {};
  const [flipped, setFlipped] = useState<SwitchName>();
  const tagOf = (name: SwitchName): SwitchOutcome | undefined =>
    flipped === name ? control.tag : undefined;
  return (
    <div data-part="public-profile" className="flex flex-col gap-4">
      <SwitchStatus status={control.status} onAnnounce={onAnnounce} />
      <SavedSwitch
        inputRef={isJustShown ? focusSwitch : undefined}
        copy={{
          name: "publicProfile",
          label: publicProfileLabel(),
          line: publicProfileLine(publicProfile, handle),
        }}
        isOn={pressed.publicProfile ?? publicProfile}
        isPending={control.pending}
        tag={tagOf("publicProfile")}
        onToggle={(next) => {
          setFlipped("publicProfile");
          void control.run({ publicProfile: next }, revisions.publicProfile);
        }}
      />
      {publicProfile ? (
        <SavedSwitch
          copy={{
            name: "publicCloset",
            label: showClosetLabel(),
            line: showClosetLine(),
          }}
          isOn={pressed.publicCloset ?? publicCloset}
          isPending={control.pending}
          tag={tagOf("publicCloset")}
          onToggle={(next) => {
            setFlipped("publicCloset");
            void control.run({ publicCloset: next }, revisions.publicCloset);
          }}
        />
      ) : undefined}
      {notice === undefined ? undefined : (
        <p className="m-0 text-small text-ink">{notice}</p>
      )}
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </div>
  );
}

/**
"Public profile" takes focus as it arrives; nothing as it leaves.
*/
function focusSwitch(input: HTMLInputElement | null): void {
  input?.focus();
}

/**
 * One of the group's switches and the line beneath it, which is its
 * description.
 */
function SavedSwitch(
  props: Readonly<{
    copy: SwitchCopy;
    isOn: boolean;
    isPending: boolean;
    tag: SwitchOutcome | undefined;
    onToggle: (isOn: boolean) => void;
    inputRef?: Ref<HTMLInputElement> | undefined;
  }>,
): JSX.Element {
  const hintId = useId();
  return (
    <div className="flex flex-col gap-2">
      <ToggleField
        inputRef={props.inputRef}
        name={props.copy.name}
        label={props.copy.label}
        isSwitch
        field={toggleFieldProps(hintId, props.isPending)}
        isOn={props.isOn}
        tag={switchTag(props.tag)}
        onChange={props.onToggle}
      />
      <p id={hintId} className="m-0 text-small text-muted">
        {props.copy.line}
      </p>
    </div>
  );
}

/**
A switch's field name, label and the line beneath it.
*/
interface SwitchCopy {
  name: string;
  label: string;
  line: string;
}
