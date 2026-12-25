import { Link } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import { useId } from "react";
import type { JSX, ReactNode } from "react";
import type { z } from "zod";

import { audienceWord, thermalScale } from "../../../lib/contracts";
import {
  thermalOffset,
  thermalOffsetLabel,
} from "../../../lib/contracts/temperature";
import type { TempUnit } from "../../../lib/contracts";
import { thermalOffsetSaid, UNIT_NAMES } from "../../../lib/contracts/measures";
import {
  AUDIENCE_LABELS,
  ChoiceList,
  dotted,
  FormErrorSummary,
  FormFailureBand,
  Icon,
  Mono,
  PICKED_AUDIENCES,
  SlowLabel,
  Spoken,
  SubmitButton,
  useFormSubmit,
  useTappedSlow,
} from "../../../ui";
import { useLoadedState } from "../../../ui/loaded-state";
import {
  PUBLIC_DEFAULT_NEEDS_PROFILE,
  sharingInput,
  unitsInput,
} from "../inputs";
import type { SharingChoice, UnitsChoice } from "../inputs";
import type { CurrentSettings } from "../profile";
import { SavedSwitchRow, SwitchStatus } from "./saved-switch";
import { UNIT_LABELS, UnitFields } from "./UnitFields";

/**
 * Settings, as round 22 rules it (item 20): *"U1/N's tap-through index
 * wins; the one long form is drift. Each sub-page is its own small form
 * with its own Save."*
 *
 * **Every row says its current value** — U1's *"a settings list you can
 * read without opening anything"* — and **a row with nowhere to go is
 * absent**: account, notifications, export and delete have no page yet,
 * and a row that opens nothing is a dead control (round 22's rule for
 * Strava, item 23, applied to its neighbours).
 */

/**
 * U1's Privacy row states both of its settings as they stand, so a runner
 * reads them without opening it (round 38 #61b): "New runs shared ·
 * Counted in totals", with "private" or "public" (round 41 #86a) and "Not
 * counted" when those apply — the audience in the word files write
 * (`audienceWord`), which is the screen's word lowercased. Said with a
 * comma for its dot.
 */
export function privacyRowValue(
  current: Pick<CurrentSettings, "defaultAudience" | "countInTotals">,
): { shown: string; said: string } {
  const share = audienceWord[current.defaultAudience];
  // Both halves say what they are about (owner, 2026-12-03, #1128).
  const totals = current.countInTotals
    ? "Counted in totals"
    : "Not counted in totals";
  return dotted(`New runs ${share}`, totals);
}

/**
 * One tap-through row: the setting, what it is now, and how it ends.
 *
 * R55·182.1's two kinds of row. A row that goes somewhere — every
 * Settings index row — ends in a `--muted` chevron and no verb, its state
 * in the subtitle. A row that does something — every Account row — ends
 * in one bold `--cold-text` verb and no chevron.
 *
 * A slow sub-page keeps this screen up and breathes brackets on the row's
 * label (round 22 X3, in-screen links), as the bar breathes on a tab's.
 */
function SettingsRow({
  to,
  params,
  label,
  value,
  verb,
  tag,
}: Readonly<{
  to: NonNullable<LinkProps["to"]>;
  /**
   * The sub-page a `$section` row opens; `{}` for a row whose route has no
   * params. Always passed, so no row can leave it `undefined` by accident.
   */
  params: NonNullable<LinkProps["params"]>;
  label: string;
  value: ReactNode;
  /**
  An Account row's verb ("Change"), which ends it in place of the chevron.
  */
  verb?: string | undefined;
  /**
  A pink MONO tag before the chevron: Privacy's REVIEW (R55·230).
  */
  tag?: string | undefined;
}>): JSX.Element {
  const { isWaiting, onClick } = useTappedSlow();
  return (
    <li>
      <Link
        to={to}
        params={params}
        onClick={onClick}
        data-part="settings-row"
        data-state={isWaiting ? "navigating" : undefined}
        className="target flex items-center justify-between gap-3 border-b border-hairline py-3 text-ink no-underline"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-body font-semibold">
            <SlowLabel label={label} isWaiting={isWaiting} />
          </span>
          <span className="text-small text-muted">{value}</span>
        </span>
        <RowEnd verb={verb} tag={tag} />
      </Link>
    </li>
  );
}

/**
 * A row's end: the verb alone, or the tag (if any) and the chevron.
 */
function RowEnd({
  verb,
  tag,
}: Readonly<{
  verb: string | undefined;
  tag: string | undefined;
}>): JSX.Element {
  if (verb !== undefined) {
    return (
      <span className="shrink-0 text-body font-bold text-cold-text">
        {verb}
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-2">
      {tag === undefined ? undefined : (
        <Mono step="xs" className="font-semibold text-cold-text">
          {tag}
        </Mono>
      )}
      {/* Drawn, not said: the link is already the way in. */}
      <Icon name="forward" size={16} className="text-muted" />
    </span>
  );
}

/**
 * A settings group's frame: a mono heading over what it holds. U1's index
 * groups and the sub-pages' groups share it and differ only in the gap.
 */
export function GroupSection({
  title,
  className,
  children,
}: Readonly<{
  title: string;
  className: string;
  children: ReactNode;
}>): JSX.Element {
  return (
    <section className={className}>
      <h2 className="m-0 text-muted">
        <Mono step="xs">{title}</Mono>
      </h2>
      {children}
    </section>
  );
}

/**
 * One of U1's groups: a mono heading over its rows.
 */
function SettingsGroup({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>): JSX.Element {
  return (
    <GroupSection title={title} className="flex flex-col gap-1">
      <ul role="list" className="m-0 flex list-none flex-col p-0">
        {children}
      </ul>
    </GroupSection>
  );
}

/**
 * The Connections row states its value, as its neighbours do (R58·296):
 * "Strava · connected", or "Not connected".
 */
function connectionsRowValue(isStravaConnected: boolean): ReactNode {
  return isStravaConnected ? (
    <Spoken {...dotted("Strava", "connected")} />
  ) : (
    "Not connected"
  );
}

/**
 * What U1's index takes.
 */
interface SettingsIndexProps {
  current: CurrentSettings;
  /**
   * Whether a privacy setting has been added or changed since the runner
   * last opened Privacy: its row's REVIEW tag (R55·230).
   */
  isPrivacyReviewDue: boolean;
  /**
  The runner's handle, or nothing for an account that has not reached O0.
  */
  username: string | undefined;
  blockedCount: number;
  /**
  Whether the Strava run reminder comes by email (ACC-11).
  */
  runReminderEmail: boolean;
  /**
  Whether Strava is connected: the Connections row's value (R58·296).
  */
  isStravaConnected: boolean;
  /**
   * DISPLAY's Theme row (R48·133), the route's to wire: it saves through
   * a server function, which a component may not import.
   */
  display: ReactNode;
  /**
  The foot's Sign out row, the route's to wire (it needs the router).
  */
  signOut: ReactNode;
}

/**
 * U1 · the index.
 */
export function SettingsIndex(
  props: Readonly<SettingsIndexProps>,
): JSX.Element {
  const {
    current,
    username,
    blockedCount,
    runReminderEmail,
    isStravaConnected,
    display,
    signOut,
    isPrivacyReviewDue,
  } = props;
  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup title="You">
        {/* U1's first row is Account (the handle, then "· email, password"): the
            handle, the address and the password live behind it (ACC-7/8). */}
        <SettingsRow
          to="/account/$section"
          params={{ section: "sign-in" }}
          label="Account"
          value={
            username === undefined ? (
              "Email, password"
            ) : (
              <Spoken {...dotted(`@${username}`, "email, password")} />
            )
          }
        />

        <CalibrationRow
          thermalLevel={current.thermalLevel}
          tempUnit={current.tempUnit}
        />
        <SettingsRow
          to="/onboarding/settings/$section"
          params={{ section: "units" }}
          label="Units"
          value={`${UNIT_NAMES.temp[current.tempUnit]}, ${UNIT_NAMES.distance[current.distanceUnit]}`}
        />
      </SettingsGroup>
      {/* R55·230: Blocked runners and Notifications sit under WHO SEES
          WHAT, after Privacy. */}
      <SettingsGroup title="Who sees what">
        <SettingsRow
          to="/onboarding/settings/$section"
          params={{ section: "sharing" }}
          label="Privacy"
          value={<Spoken {...privacyRowValue(current)} />}
          tag={isPrivacyReviewDue ? "Review" : undefined}
        />
        <SettingsRow
          to="/safety/blocked"
          params={{}}
          label="Blocked runners"
          value={`${String(blockedCount)} blocked`}
        />
        <SettingsRow
          to="/account/$section"
          params={{ section: "notifications" }}
          label="Notifications"
          value={
            runReminderEmail
              ? "Run reminders by email"
              : "Run reminders in the app only"
          }
        />
      </SettingsGroup>
      {/* R48·133: "A new DISPLAY group after Notifications, before the
          account and data groups." */}
      {/* A control, not a row that opens a page, so no list around it. */}
      <GroupSection title="Display" className="flex flex-col gap-1">
        {/* The kicker over a rule, as the board draws it and as every
            other group's rows are ruled (#630 F-05). */}
        <div data-part="display-rule" className="border-t border-hairline pt-3">
          {display}
        </div>
      </GroupSection>
      <SettingsGroup title="Data">
        <SettingsRow
          to="/runs/strava"
          params={{}}
          label="Connections"
          value={connectionsRowValue(isStravaConnected)}
        />
      </SettingsGroup>
      {/* Settings › About (ACC-13; round 26 #14, round 28 #7, D-52): the
          legal texts, in the footer's order. Each links even while its
          page answers X1 (D-81). */}
      <SettingsGroup title="About">
        <SettingsRow
          to="/privacy"
          params={{}}
          label="Privacy policy"
          value="What we keep, and who sees it"
        />
        <SettingsRow
          to="/terms"
          params={{}}
          label="Terms"
          value="The rules for using dialed.run"
        />
        <SettingsRow
          to="/copyright"
          params={{}}
          label="Copyright"
          value="Report something of yours posted here"
        />
        {/* Round 29 #9: after Copyright (plan C9). */}
        <SettingsRow
          to="/open-source"
          params={{}}
          label="Open source"
          value="What dialed.run is built on"
        />
      </SettingsGroup>
      {/* R55·182.2: Sign out is the index's last row, alone in its
          group, with a rule above it as below. */}
      <ul role="list" className="m-0 list-none border-t border-hairline p-0">
        <li>{signOut}</li>
      </ul>
    </div>
  );
}

/**
 * The How you run sub-page: a settings page with the tab bar and its way
 * back, never onboarding's O1 step (#1134).
 */
const CALIBRATION_SECTION = { section: "calibration" } as const;

/**
 * Unanswered, "How you run" · "Not answered", the state in the subtitle
 * and the row ending in its chevron like every index row (R55·182.1, which
 * dropped "Answer ›"). Answered, it states the answer and its offset, as
 * U1 draws it — a runner is never made to open the sub-page to find out
 * what they picked.
 */
function CalibrationRow({
  thermalLevel,
  tempUnit,
}: Readonly<{
  thermalLevel: number | undefined;
  tempUnit: TempUnit;
}>): JSX.Element {
  const answer = thermalScale.find((entry) => entry.value === thermalLevel);
  if (answer === undefined) {
    return (
      <SettingsRow
        to="/onboarding/settings/$section"
        params={CALIBRATION_SECTION}
        label="How you run"
        value="Not answered"
      />
    );
  }
  return (
    <SettingsRow
      to="/onboarding/settings/$section"
      params={CALIBRATION_SECTION}
      label="How you run"
      value={
        <>
          Currently {answer.short},{" "}
          <OffsetWords level={answer.value} unit={tempUnit} />
        </>
      }
    />
  );
}

/**
 * The answer's offset as U1 draws it, "+8° offset", said as O1 says it
 * (owner, 2026-12-03, #1124): "plus 8 degrees offset", and "no offset"
 * alone for 0°, never "no offset offset".
 */
function OffsetWords({
  level,
  unit,
}: Readonly<{ level: number; unit: TempUnit }>): JSX.Element {
  const said = thermalOffsetSaid(level, unit);
  return (
    <>
      <span aria-hidden="true">
        <Mono>{thermalOffsetLabel(level, unit)}</Mono> offset
      </span>
      <span className="sr-only">
        {thermalOffset(level, unit) === 0 ? said : `${said} offset`}
      </span>
    </>
  );
}

/**
 * What a sub-page's form hands the fields it holds: the value being edited,
 * a way to change it, and the form's `field()` and errors.
 */
interface SectionFields<TValue> {
  value: TValue;
  onChange: (value: TValue) => void;
  form: Pick<ReturnType<typeof useFormSubmit>, "field" | "fieldErrors">;
}

/**
 * One sub-page's small form — round 22, item 20's *"each sub-page is its
 * own small form with its own Save"*: its own state, seeded from what is
 * saved, the contract's status, summary and band, and one Save. What it
 * holds is the caller's, as a render function over `SectionFields`.
 */
function SectionForm<TSchema extends z.ZodType>({
  schema,
  initial,
  save,
  successMessage,
  labels,
  onStatus,
  children,
}: Readonly<{
  schema: TSchema;
  initial: z.output<TSchema>;
  save: (input: { data: z.output<TSchema> }) => Promise<unknown>;
  successMessage: string;
  labels: Record<string, string>;
  /**
  The screen's one status region, when the page holds it rather than the
  form: Privacy's, shared with its switches (rule 08).
  */
  onStatus?: ((status: string) => void) | undefined;
  children: (fields: SectionFields<z.output<TSchema>>) => ReactNode;
}>): JSX.Element {
  const [value, setValue] = useLoadedState(initial);
  const form = useFormSubmit({
    carry: "settings",
    schema,
    action: (values) => save({ data: values }),
    successMessage,
    labels,
  });

  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit(value);
      }}
    >
      <SubPageHead form={form} onStatus={onStatus} />
      {children({ value, onChange: setValue, form })}
      <SaveFoot form={form} />
    </form>
  );
}

/**
 * The units sub-page's fields: the two segmented pairs.
 */
function UnitsFields({
  value,
  onChange,
  form,
}: Readonly<SectionFields<UnitsChoice>>): JSX.Element {
  return (
    <UnitFields
      tempUnit={value.tempUnit}
      distanceUnit={value.distanceUnit}
      onTempUnit={(tempUnit) => {
        onChange({ ...value, tempUnit });
      }}
      onDistanceUnit={(distanceUnit) => {
        onChange({ ...value, distanceUnit });
      }}
      field={form.field}
      errors={form.fieldErrors}
    />
  );
}

/**
 * The units sub-page: two segmented pairs and a Save of its own.
 */
export function UnitsForm({
  current,
  saveUnits,
}: Readonly<{
  current: CurrentSettings;
  saveUnits: (input: { data: UnitsChoice }) => Promise<unknown>;
}>): JSX.Element {
  const initial = {
    tempUnit: current.tempUnit,
    distanceUnit: current.distanceUnit,
  };
  return (
    <SectionForm
      schema={unitsInput}
      initial={initial}
      save={saveUnits}
      successMessage="Units saved."
      labels={UNIT_LABELS}
    >
      {UnitsFields}
    </SectionForm>
  );
}

/**
 * NEW RUNS' group (round 41 #86b): who a new run is for, picked from the
 * same three rows A3 offers, under their labels alone, as the board draws
 * them. The legend is A3's question asked of new runs, so the group is
 * announced with what it decides; on Privacy it is also the group's
 * MONO.xs kicker (round 42 #92), so the form's legend is not printed
 * under it a second time.
 */
export const SHARE_DEFAULT_LEGEND = "Who sees new runs";

/**
 * While the profile is off, NEW RUNS has no PUBLIC row (D-151: `world`
 * can be a default only once the profile is public), and this line takes
 * its place.
 */
export const NO_PUBLIC_DEFAULT_LINE = `${PUBLIC_DEFAULT_NEEDS_PROFILE} You can still make any one run public.`;

/**
The rows NEW RUNS offers while the profile is off: all but PUBLIC.
*/
const NOT_PUBLIC_AUDIENCES = PICKED_AUDIENCES.filter(
  (audience) => audience !== "world",
);

/**
 * The privacy sub-page's one field: PRIVATE / SHARED, and PUBLIC while
 * the runner's profile is public.
 */
function SharingFields({
  value,
  onChange,
  form,
  isProfilePublic,
}: Readonly<
  SectionFields<SharingChoice> & { isProfilePublic: boolean }
>): JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      <ChoiceList
        name="defaultAudience"
        legend={SHARE_DEFAULT_LEGEND}
        isLegendHeading
        options={isProfilePublic ? PICKED_AUDIENCES : NOT_PUBLIC_AUDIENCES}
        optionLabels={AUDIENCE_LABELS}
        // Name labels are MONO.sm capitals at 400, as SYSTEM / LIGHT /
        // DARK are (R54·166.5; #703 R2-ONB-01).
        optionStep="sm"
        value={value.defaultAudience}
        field={form.field}
        error={form.fieldErrors.defaultAudience}
        onChange={(defaultAudience) => {
          onChange({ defaultAudience });
        }}
      />
      {isProfilePublic ? undefined : (
        <p className="m-0 text-small text-muted">{NO_PUBLIC_DEFAULT_LINE}</p>
      )}
    </div>
  );
}

/**
 * The privacy sub-page: the default a new run starts from, and a Save of
 * its own.
 */
export function SharingForm({
  current,
  saveSharing,
  onStatus,
}: Readonly<{
  current: Pick<CurrentSettings, "defaultAudience" | "publicProfile">;
  saveSharing: (input: { data: SharingChoice }) => Promise<unknown>;
  /**
  Privacy's one status region, which its switches share.
  */
  onStatus?: ((status: string) => void) | undefined;
}>): JSX.Element {
  return (
    <SectionForm
      schema={sharingInput}
      initial={{ defaultAudience: current.defaultAudience }}
      save={saveSharing}
      successMessage="Privacy saved."
      onStatus={onStatus}
      // No summary labels: labels name rows in the error summary, which
      // appears only for two or more failing fields, and this form has
      // one. The field carries its own label. Add one here with a second
      // field.
      labels={{}}
    >
      {(fields) => (
        <SharingFields {...fields} isProfilePublic={current.publicProfile} />
      )}
    </SectionForm>
  );
}

/**
 * A sub-page's head: the screen's one status region, and the summary when
 * two or more fields fail.
 */
function SubPageHead({
  form,
  onStatus,
}: Readonly<{
  form: Pick<
    ReturnType<typeof useFormSubmit>,
    "status" | "summaryRows" | "focusField" | "summaryRef"
  >;
  onStatus: ((status: string) => void) | undefined;
}>): JSX.Element {
  return (
    <>
      <SwitchStatus status={form.status} onAnnounce={onStatus} />
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />
    </>
  );
}

/**
 * A sub-page's foot: the band directly above its one Save.
 */
function SaveFoot({
  form,
}: Readonly<{
  form: Pick<
    ReturnType<typeof useFormSubmit>,
    "failure" | "retry" | "retryRef" | "pending"
  >;
}>): JSX.Element {
  return (
    <>
      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        label="Save"
        pendingLabel="Saving"
        pending={form.pending}
        tone="ink"
      />
    </>
  );
}

/**
 * One kind of notification on Settings › Notifications (round 26 #19,
 * "SETTINGS › NOTIFICATIONS · PER KIND"): what it is, when it comes, and
 * how it reaches you by email. No push column — PWA push is out of scope
 * (decision D-44), so the board's Push switches are absent.
 */
function NotificationKind({
  title,
  when,
  whenId,
  children,
}: Readonly<{
  title: string;
  when: string;
  /**
  The `when` line's id, for a switch it describes.
  */
  whenId?: string | undefined;
  children: ReactNode;
}>): JSX.Element {
  return (
    <section className="flex flex-col gap-2 border-b border-hairline pb-4">
      <h2 className="m-0 text-body font-semibold">{title}</h2>
      <p id={whenId} className="m-0 text-small text-quiet">
        {when}
      </p>
      {children}
    </section>
  );
}

/**
A kind whose email is not a switch: "IN THE APP ONLY", "ALWAYS SENT".
*/
function FixedEmail({ text }: Readonly<{ text: string }>): JSX.Element {
  return (
    <p className="m-0 flex items-center justify-between gap-3 text-body">
      Email
      <Mono step="xs" className="text-quiet">
        {text}
      </Mono>
    </p>
  );
}

/**
 * Settings › Notifications (ACC-11): only the Strava run reminder can be
 * emailed in v1, on by default; Useful stays in the app; account and
 * security email always comes.
 *
 * Run reminders · Email saves as it changes, so it is a switch with no
 * Save (D-185; R54·166.3 names notification settings; Design 309 closed
 * as answered by it, #754). It moves as it is pressed, and a failed save
 * flips it back under `Not changed`, with NOT SAVED beside it; SAVED once
 * it saves (Design 382; its reach past Privacy is Design 386, #1398, a
 * guess).
 * The page's one status region is the switch's own, since nothing else on
 * it speaks.
 */
export function NotificationSettings({
  current,
  save,
  onStale,
  changeEmail,
}: Readonly<{
  current: { email: string; runReminder: boolean; runReminderRevision: number };
  /**
   * Saves the switch, held to the revision the page holds (design 321,
   * #1403), and answers the new one.
   */
  save: (input: {
    data: { runReminder: boolean; seenRevision: number };
  }) => Promise<{ revision: number }>;
  /**
  Re-reads the page after a press the switch had moved on from.
  */
  onStale?: (() => void) | undefined;
  /**
  The "Change email" link, the route's to wire.
  */
  changeEmail: ReactNode;
}>): JSX.Element {
  const whenId = useId();
  return (
    <div className="flex flex-col gap-4">
      <NotificationKind
        title="Run reminders"
        when="When a run lands on Strava. Only while Strava is connected."
        whenId={whenId}
      >
        <SavedSwitchRow
          name="runReminder"
          label="Email"
          initial={current.runReminder}
          initialRevision={current.runReminderRevision}
          describedBy={whenId}
          save={(runReminder, seenRevision) =>
            save({ data: { runReminder, seenRevision } })
          }
          onStale={onStale}
        />
      </NotificationKind>
      <NotificationKind
        title="Useful on your runs"
        when="When a runner finds your run useful."
      >
        <FixedEmail text="In the app only" />
      </NotificationKind>
      <NotificationKind
        title="Account and security"
        when="Confirming your email, resetting your password, and changes to your account."
      >
        <FixedEmail text="Always sent" />
      </NotificationKind>
      <p className="m-0 text-small text-quiet">
        Emails go to <strong>{current.email}</strong>. {changeEmail}
      </p>
    </div>
  );
}

/**
 * U1 · Account (ACC-7, ACC-8, ACC-10, ACC-9): the address and whether it
 * is confirmed, the handle, the password, signing out everywhere, the
 * export, and deleting the account (round 27 #13, #14). A row with
 * nowhere to go is absent — an account made with Google has no password
 * to change.
 */
export function AccountIndex({
  account,
  username,
  confirmBand,
  liveTokens,
  signOutEverywhere,
  dataExport,
  deletion,
}: Readonly<{
  account: { email: string; isVerified: boolean; hasPassword: boolean };
  username: string | undefined;
  /**
   * The runner's read tokens that still work, for the API tokens row
   * (Round 70 #411.12): expired and revoked ones are not counted.
   */
  liveTokens: number;
  /**
   * Round 26 #11's nag — "Confirm your email to share runs. Resend link" —
   * which draws nothing once the address is confirmed (route's to wire).
   */
  confirmBand: ReactNode;
  signOutEverywhere: ReactNode;
  /**
  "Export your data" (ACC-10; account's `ExportRow`, the route's to wire).
  */
  dataExport: ReactNode;
  /**
  U1's last row, Delete account, and its sheet (ACC-9; the route's to wire).
  */
  deletion: ReactNode;
}>): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      {/* The nag sits at the top, as it does on Feed and You. */}
      {confirmBand}
      <SettingsGroup title="Sign-in">
        <SettingsRow
          to="/account/$section"
          params={{ section: "email" }}
          label="Email"
          value={
            account.isVerified ? (
              account.email
            ) : (
              <Spoken {...dotted(account.email, "not confirmed yet")} />
            )
          }
          verb="Change"
        />
        <SettingsRow
          to="/account/username"
          params={{}}
          label="Username"
          value={username === undefined ? "Not picked" : `@${username}`}
          verb="Change"
        />
        {account.hasPassword ? (
          <SettingsRow
            to="/account/$section"
            params={{ section: "password" }}
            label="Password"
            // A state, as its neighbours' values are (Round 71 · 426).
            value="Set"
            verb="Change"
          />
        ) : undefined}
        {/* Round 70 #411.12: after Password, before Sign out everywhere,
            its value the live count, and a row that goes somewhere. */}
        <SettingsRow
          to="/account/$section"
          params={{ section: "tokens" }}
          label="API tokens"
          value={
            liveTokens === 0 ? (
              "None"
            ) : (
              <Mono step="xs">{`${String(liveTokens)} live`}</Mono>
            )
          }
        />
        {/* R55·182.2: Sign out everywhere is the last SIGN-IN row,
            "Every device". */}
        <li>{signOutEverywhere}</li>
      </SettingsGroup>
      {/* Round 27 #13: "Export your data" · Get a copy (ACC-10). */}
      <SettingsGroup title="Your data">{dataExport}</SettingsGroup>
      {deletion}
    </div>
  );
}
