import { useRouter } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import type { JSX } from "react";

import { monthDayLabel } from "../../../lib/dates";
import { typedSite } from "../../../lib/domain";
import { whileFresh } from "../../../lib/seen-revision";
import {
  ControlFailureBand,
  DeskForm,
  dotted,
  inFlight,
  Mono,
  PendingLabel,
  SECONDARY_PILL,
  Spoken,
  TextField,
  useControlAction,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../ui";
import { useFocusWhen } from "./use-focus-when";
import { denyDomainInput } from "../inputs";
import type { DeniedDomain } from "../rules";

/**
 * The form's labels, which the error summary names each field by. The
 * reason's dot is drawn and said as a comma (#1639 A9).
 */
function labels() {
  return {
    domain: "Domain",
    reason: dotted("Why", "for you only"),
  } as const;
}

type Deny = (input: {
  data: { domain: string; reason: string; idempotencyKey: string };
}) => Promise<unknown>;

type Undeny = (input: {
  data: { domain: string; createdAt: number };
}) => Promise<unknown>;

/**
 * The site the form would deny, as `denyDomain` will store it from what
 * was typed, or `undefined` while what is typed would be refused.
 */
function siteToDeny(values: {
  domain: string;
  reason: string;
}): string | undefined {
  const parsed = denyDomainInput().safeParse(values);
  return parsed.success ? typedSite(parsed.data.domain) : undefined;
}

/**
 * Deny domain, with its confirm (#1166; owner, 2026-11-29). The first
 * press checks the fields and, once they pass, asks about the site the
 * schema will store, so the operator confirms the row and not their
 * keystrokes. The second sends it. Editing a field drops the question,
 * and Cancel, where focus lands, drops it too.
 */
function DenyDomainForm({
  deny,
  onDenied,
  said,
  undenied,
}: Readonly<{
  deny: Deny;
  onDenied: (site: string) => Promise<void>;
  /**
  The page's line of what last changed, drawn under the form.
  */
  said: string;
  /**
   * The last Undeny's sentence, which borrows this form's region, so the
   * page has one status and it holds the latest outcome (#1636 A29). A new
   * object each Undeny, so the same sentence twice is said twice.
   */
  undenied: Readonly<{ sentence: string }> | undefined;
}>) {
  const [domain, setDomain] = useState("");
  const [reason, setReason] = useState("");
  const [asked, setAsked] = useState<string | undefined>();
  const focusCancel = useFocusWhen(true);
  // One key for every try of a denial, and a fresh one once the form is
  // edited (law 8b, #1405): an edited form is another press, which the
  // first press's key would answer as done. A denial that lands clears
  // both fields, so the next press is an edit, with a key of its own.
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const form = useFormSubmit({
    carry: "page",
    schema: denyDomainInput(),
    action: async (values) => {
      await deny({ data: { ...values, idempotencyKey } });
      return typedSite(values.domain);
    },
    successMessage: (site) => `${site} denied.`,
    labels: labels(),
    onSuccess: async (site) => {
      setDomain("");
      setReason("");
      setAsked(undefined);
      await onDenied(site);
    },
  });
  const { announce } = form;
  useEffect(() => {
    if (undenied !== undefined) announce(undenied.sentence);
  }, [announce, undenied]);
  const values = { domain, reason };
  // Only the site asked about is sent, and a site not yet asked about is
  // asked about first. Refused fields are sent too, so the form says why:
  // they have no site, and nor has `asked` then, since it only ever holds
  // a site and every edit clears it.
  const askOrSend = () => {
    const site = siteToDeny(values);
    if (site === asked) void form.submit(values);
    else setAsked(site);
  };
  const deskForm = (
    <DeskForm
      // Try again goes the same way: after a Cancel or an edit it asks
      // again, rather than resend what the failed submit held.
      form={{ ...form, retry: askOrSend }}
      className="flex flex-col gap-3"
      onSubmit={askOrSend}
      submit={{
        label: asked === undefined ? "Deny domain" : `Deny ${asked}`,
        pendingLabel: "Denying",
      }}
      also={
        asked === undefined ? undefined : (
          <button
            type="button"
            ref={focusCancel}
            onClick={() => {
              setAsked(undefined);
            }}
            className={`target ${SECONDARY_PILL}`}
          >
            Cancel
          </button>
        )
      }
    >
      <TextField
        name="domain"
        label={labels().domain}
        value={domain}
        onChange={(value) => {
          setDomain(value);
          setAsked(undefined);
          rotate();
        }}
        field={form.field}
        error={form.fieldErrors.domain}
        hint="A link or a host. Every host under it is denied too."
        autoComplete="off"
      />
      <TextField
        name="reason"
        label={<Spoken {...labels().reason} />}
        value={reason}
        onChange={(value) => {
          setReason(value);
          setAsked(undefined);
          rotate();
        }}
        field={form.field}
        error={form.fieldErrors.reason}
        autoComplete="off"
      />
      {asked === undefined ? undefined : (
        <p data-part="deny-confirm" className="m-0">
          {`Deny ${asked}? New links to it are refused, and saved ones stop showing.`}
        </p>
      )}
    </DeskForm>
  );
  return (
    <>
      {deskForm}
      <p data-part="status-line" className="m-0">
        {/* Drawn, and heard from the form's region while it says the same
            (#1123), so the outcome is heard once (#1636 A29). */}
        <Mono step="xs" isUnheard={form.status === said}>
          {said}
        </Mono>
      </p>
    </>
  );
}

/**
 * A row's foot (Design 379, #1310): "DENIED {date} · @operator", the day
 * it was denied and who denied it, when known. The dot is drawn and said
 * as a comma (#1639 A10).
 */
export function addedLine(row: DeniedDomain): { shown: string; said: string } {
  const denied = `Denied ${monthDayLabel(row.createdAt)}`;
  return row.who === undefined ? dotted(denied) : dotted(denied, row.who);
}

/**
 * The list's heading (Design 379): "DENIED · 3", said "Denied, 3", which
 * names the list too (#1639 A9).
 */
export function deniedHeading(count: number): { shown: string; said: string } {
  return dotted("Denied", String(count));
}

/**
 * One denied domain, with Undeny: no confirm, since it is the safe
 * direction (owner, 2026-11-29). A failed Undeny says so on its row.
 */
function DomainRow({
  row,
  undeny,
  onUndenied,
}: Readonly<{
  row: DeniedDomain;
  undeny: Undeny;
  onUndenied: (domain: string) => Promise<void>;
}>): JSX.Element {
  const control = useControlAction<[]>({
    kicker: "Still denied",
    action: () =>
      undeny({ data: { domain: row.domain, createdAt: row.createdAt } }),
    onSuccess: () => onUndenied(row.domain),
  });
  const foot = addedLine(row);
  // Each Undeny is heard with the domain it frees (#1636 A28), as
  // GarmentDetail's Edit and Retire are with their garment (#1125).
  const domainId = useId();
  return (
    <li
      data-part="denied-domain"
      className="flex flex-col gap-1 border-b border-hairline py-3"
    >
      <span className="flex flex-wrap items-baseline justify-between gap-3">
        <Mono id={domainId} step="sm" className="wrap-anywhere">
          {row.domain}
        </Mono>
        <button
          type="button"
          aria-describedby={domainId}
          {...inFlight(control.pending)}
          onClick={() => {
            void control.run();
          }}
          className="target text-quiet underline"
        >
          <PendingLabel
            label="Undeny"
            pendingLabel="Undenying"
            pending={control.pending}
          />
        </button>
      </span>
      {row.reason === undefined ? undefined : (
        <span className="wrap-anywhere">{row.reason}</span>
      )}
      <Mono step="xs" className="text-muted">
        {foot.shown === foot.said ? foot.shown : <Spoken {...foot} />}
      </Mono>
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </li>
  );
}

/**
 * Desk · Denied domains (#1166; Design 379, #1310): its own rail entry
 * after Codes, Deny domain at the top, then DENIED · N and every denied
 * domain under it, newest first, each with Undeny. The page's line under the form shows
 * what last changed; after an Undeny, whose row is gone, focus goes to
 * the heading.
 */
export function DeskDomains({
  domains,
  actions: { deny, undeny },
}: Readonly<{
  domains: readonly DeniedDomain[];
  actions: Readonly<{ deny: Deny; undeny: Undeny }>;
}>): JSX.Element {
  const router = useRouter();
  const [said, setSaid] = useState("");
  // Nothing undenied yet, so nothing for the region to say on arrival.
  const [undenied, setUndenied] = useState<
    Readonly<{ sentence: string }> | undefined
  >();
  // Each Undeny's row leaves, so focus goes to the heading: a new key
  // mounts it again, and the ref focuses it as it mounts.
  const [undenies, setUndenies] = useState(0);
  const focusHeading = useFocusWhen(undenies > 0);
  // A refused Undeny reads the list again, so the row shows the denial
  // that stands now, and the next press is held to it.
  const press: Undeny = (input) =>
    whileFresh(
      () => undeny(input),
      () => {
        void router.invalidate();
      },
    );
  return (
    <section aria-labelledby="desk-domains" className="flex flex-col gap-4">
      <h1
        key={undenies}
        id="desk-domains"
        ref={focusHeading}
        tabIndex={-1}
        className="m-0 font-display text-title uppercase"
      >
        Denied domains
      </h1>
      <DenyDomainForm
        deny={deny}
        onDenied={async (site) => {
          await router.invalidate();
          setSaid(`${site} denied.`);
        }}
        said={said}
        undenied={undenied}
      />
      {/* Design 379: DENIED · N over the list, newest first. Muted, as
          Access's "Requests · N" is. */}
      <h2 id="desk-denied" className="m-0">
        <Mono step="xs" className="text-muted">
          <Spoken {...deniedHeading(domains.length)} />
        </Mono>
      </h2>
      <ul
        role="list"
        aria-labelledby="desk-denied"
        className="m-0 flex list-none flex-col p-0"
      >
        {domains.map((row) => (
          <DomainRow
            key={row.domain}
            row={row}
            undeny={press}
            onUndenied={async (domain) => {
              await router.invalidate();
              const sentence = `${domain} undenied.`;
              setSaid(sentence);
              setUndenied({ sentence });
              setUndenies((count) => count + 1);
            }}
          />
        ))}
      </ul>
    </section>
  );
}
