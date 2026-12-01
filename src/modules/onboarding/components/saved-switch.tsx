import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { JSX, ReactNode } from "react";

import {
  ControlFailureBand,
  FormStatus,
  OutcomeTag,
  ToggleField,
  useControlAction,
} from "../../../ui";
import type { ControlAction, FieldProps } from "../../../ui";

/**
 * What a switch that saves as it changes says once the save lands
 * (D-185; R54·166.3: "a 'Saved' status is announced"). The period is every
 * other status's.
 */
export const SAVED_STATUS = "Saved.";

/**
 * The tags beside a switch (Design 382): SAVED once its save lands, NOT
 * SAVED once it has failed and flipped back.
 */
export const SAVED_TAG = "Saved";
export const NOT_SAVED_TAG = "Not saved";

/**
What the latest press of a switch came to, for its tag.
*/
export type SwitchOutcome = "saved" | "failed";

/**
 * A page's switches' one tag (382: SAVED "until another switch flips or
 * the page is left"). The scope remembers which switch flipped last; only
 * it shows its tag.
 */
const SwitchTags = createContext<
  { latest: string | undefined; claim: (id: string) => void } | undefined
>(undefined);

/**
 * The page whose switches share one tag: Privacy. A switch with no scope
 * around it (Notifications, A3's sheet) is the only one on its surface,
 * so its tag stays until it flips again.
 */
export function SwitchTagScope({
  children,
}: Readonly<{ children: ReactNode }>): JSX.Element {
  const [latest, claim] = useState<string>();
  const tags = useMemo(() => ({ latest, claim }), [latest]);
  return <SwitchTags.Provider value={tags}>{children}</SwitchTags.Provider>;
}

/**
 * A settings switch's save: `useControlAction`, with the kicker every such
 * switch takes (`Not changed`), and a status that says "Saved." on
 * success as well as the cause on failure. The hook itself only speaks on
 * failure, since most controls (Useful, Follow) show their outcome; a
 * switch's outcome is only its own position, so it is said.
 *
 * The status clears as each attempt starts, so a second save that lands
 * is announced again rather than left as the same words.
 *
 * **The switch moves as it is pressed** (Design 382: on a failure "the
 * switch flips back"): `asked` is what the press asked for, which the
 * switch shows while the save is in flight, and the saved state again once
 * it is not. What is written under a switch still follows the saved state.
 * `tag` is the press's outcome while this switch is the page's latest.
 */
export function useSavedSwitch<TArgs extends unknown[]>({
  action,
  onSuccess,
}: Readonly<{
  action: (...args: TArgs) => Promise<unknown>;
  onSuccess?: ((...args: TArgs) => void) | undefined;
}>): SavedSwitch<TArgs> {
  const [isSaved, setIsSaved] = useState(false);
  const [asked, setAsked] = useState<TArgs>();
  const { isLatest, claim } = useSwitchTag();
  const control = useControlAction<TArgs>({
    action,
    kicker: "Not changed",
    onSuccess: (...args) => {
      setIsSaved(true);
      onSuccess?.(...args);
    },
  });
  return {
    ...control,
    run: (...args) => {
      setIsSaved(false);
      setAsked(args);
      claim();
      return control.run(...args);
    },
    retry: () => {
      claim();
      control.retry();
    },
    status: isSaved ? SAVED_STATUS : control.status,
    asked: control.pending ? asked : undefined,
    tag: isLatest
      ? outcomeOf(isSaved, control.failure !== undefined)
      : undefined,
  };
}

/**
A saved switch's control: the press in flight, and its tag.
*/
export interface SavedSwitch<
  TArgs extends unknown[],
> extends ControlAction<TArgs> {
  /**
  What the press in flight asked for, while it is in flight.
  */
  asked: TArgs | undefined;
  tag: SwitchOutcome | undefined;
}

function outcomeOf(
  isSaved: boolean,
  isFailed: boolean,
): SwitchOutcome | undefined {
  if (isSaved) return "saved";
  return isFailed ? "failed" : undefined;
}

/**
 * Whether this switch flipped last on its page, and the claim each press
 * makes. With no scope, it is always the latest.
 */
function useSwitchTag(): { isLatest: boolean; claim: () => void } {
  const id = useId();
  const scope = useContext(SwitchTags);
  return {
    isLatest: scope === undefined || scope.latest === id,
    claim: () => {
      scope?.claim(id);
    },
  };
}

/**
A switch's tag, drawn beside it: SAVED, NOT SAVED, or nothing.
*/
export function switchTag(
  outcome: SwitchOutcome | undefined,
): JSX.Element | undefined {
  if (outcome === undefined) return undefined;
  return outcome === "saved" ? (
    <OutcomeTag>{SAVED_TAG}</OutcomeTag>
  ) : (
    <OutcomeTag isFailed>{NOT_SAVED_TAG}</OutcomeTag>
  );
}

/**
 * Where a switch's status goes. A screen has one status region
 * (Accessibility Contract rule 08): Privacy holds it for its form and its
 * switches together and passes `onAnnounce`, as W3's blur does
 * (`PhotoBlur`'s `onAnnounce`). A switch alone on its surface (A3's sheet,
 * Notifications) has no region above it, so it draws its own.
 */
export function SwitchStatus({
  status,
  onAnnounce,
}: Readonly<{
  status: string;
  onAnnounce: ((status: string) => void) | undefined;
}>): JSX.Element | undefined {
  useAnnounced(status, onAnnounce);
  return onAnnounce === undefined ? (
    <FormStatus>{status}</FormStatus>
  ) : undefined;
}

/**
 * Hands a status up to the screen's one region each time it changes, and
 * never as it mounts. A mount has said nothing yet, and NEW RUNS remounts
 * when the profile switch saves (it is keyed by the profile's state), so
 * forwarding its first, empty status would wipe the switch's "Saved."
 * from the region before it is heard.
 *
 * From an effect, not during render: setting the page's state while a
 * child renders is the one thing React will not have.
 */
function useAnnounced(
  status: string,
  onAnnounce: ((status: string) => void) | undefined,
): void {
  const said = useRef(status);
  useEffect(() => {
    if (status === said.current) return;
    said.current = status;
    onAnnounce?.(status);
  }, [status, onAnnounce]);
}

type SavedSwitchRowProps = Readonly<{
  name: string;
  label: string;
  initial: boolean;
  describedBy: string;
  save: (isOn: boolean) => Promise<unknown>;
  /**
  Tells a caller that shows the setting elsewhere what it now is.
  */
  onSaved?: ((isOn: boolean) => void) | undefined;
  /**
  The screen's one status region, when the screen has one.
  */
  onAnnounce?: ((status: string) => void) | undefined;
  children?: ((isOn: boolean) => ReactNode) | undefined;
}>;

/**
 * One setting that saves as it switches (D-185): its status, the switch
 * at its row's right with its tag, whatever describes it (`children`,
 * given the saved position), and `Not changed` under them when a save
 * fails. The switch moves as it is pressed and flips back if the save
 * fails (Design 382); the words beneath follow the saved state, never one
 * the server has not agreed to.
 *
 * `describedBy` names what describes the switch: the line `children`
 * draws (anonymous totals), or a line the caller draws above it
 * (Notifications' "when").
 */
export function SavedSwitchRow(props: SavedSwitchRowProps): JSX.Element {
  const [isOn, setIsOn] = useState(props.initial);
  // The saved value can arrive after the first render: Back to a settings
  // page draws the route's cached data, then its reload. The switch
  // follows the newer saved value rather than keeping the first one.
  const [savedInitial, setSavedInitial] = useState(props.initial);
  if (props.initial !== savedInitial) {
    setSavedInitial(props.initial);
    setIsOn(props.initial);
  }
  const control = useSavedSwitch<[boolean]>({
    action: props.save,
    onSuccess: (next) => {
      setIsOn(next);
      props.onSaved?.(next);
    },
  });
  const isShownOn = control.asked?.[0] ?? isOn;
  return (
    <>
      <SwitchStatus status={control.status} onAnnounce={props.onAnnounce} />
      <ToggleField
        name={props.name}
        label={props.label}
        isSwitch
        field={toggleFieldProps(props.describedBy, control.pending)}
        isOn={isShownOn}
        tag={switchTag(control.tag)}
        onChange={(next) => {
          void control.run(next);
        }}
      />
      {props.children?.(isOn)}
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </>
  );
}

/**
 * A saved-on-toggle switch's field props: described by its sub-line,
 * read-only while its save is in flight, and never invalid — it has no
 * validation, so its input handler has nothing to clear. Every saved
 * switch shares it: `SavedSwitchRow` and the PUBLIC PROFILE pair.
 */
export function toggleFieldProps(
  hintId: string,
  isPending: boolean,
): (name: string) => FieldProps {
  return (name) => ({
    name,
    readOnly: isPending,
    "aria-invalid": undefined,
    "aria-describedby": hintId,
    onInput: noop,
  });
}

/**
 * The switch has no validation to clear: `FieldProps` asks for an input
 * handler, and a saved-on-toggle box has nothing for it to do.
 */
function noop(): void {
  // Nothing to clear.
}
