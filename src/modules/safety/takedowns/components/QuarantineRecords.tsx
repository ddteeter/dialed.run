import { useState } from "react";
import type { JSX } from "react";

import { monthDayLabel } from "../../../../lib/dates";
import {
  Bracketed,
  FormStatus,
  ListSection,
  Mono,
  TextField,
  useFormSubmit,
  DeskForm,
  RECORD_BAR,
  RECORD_PANEL,
  RecordHead,
  Spoken,
} from "../../../../ui";
import { useFocusWhen } from "../../components/use-focus-when";
import { ncmecReportInput } from "../../inputs";
import type { QuarantineSummary, recordNcmecReport } from "../quarantine";

type RecordReport = (input: {
  data: {
    recordId: string;
    reportId?: string | undefined;
    seenReportedAt: number | null;
    seenReportId: string | null;
  };
}) => ReturnType<typeof recordNcmecReport>;

/**
 * The day and its year, "Sep 10 2026": the quarantine's dates sit a year
 * either side of today. No comma, as a mono label is a row of cells.
 *
 * Built here rather than in `lib/dates.ts` on purpose. That file is
 * imported across the suite, so any edit to it puts all 87 of its mutants
 * on the push gate: measured at 9.4 GB peak and 16 minutes for this one
 * helper, which OOMs the CI runner. Both halves are UTC, which is `monthDayLabel`'s default with no
 * zone and what the Desk shows.
 */
function yearDayLabel(epochSeconds: number): string {
  const year = new Date(epochSeconds * 1000).getUTCFullYear();
  return `${monthDayLabel(epochSeconds)} ${String(year)}`;
}

/**
 * The section's head counts how many are shown, and of how many when the
 * page holds only some (owner, 2026-11-24). Its dot is drawn, never read
 * aloud (#1126).
 */
function quarantineCount(shown: number, total: number): string {
  return shown < total ? `${String(shown)} of ${String(total)}` : String(shown);
}

/**
 * Review's quarantine (C12): what is held for NCMEC, those still owed a
 * report first, and
 * whether each has been reported. Recording the report starts the year
 * the law asks it be kept from the report (18 U.S.C. §2258A(h)(1)), so
 * the row says when it may go. Round 39 (#68) confirmed the words; at
 * zero the section stays, under QUARANTINE · 0, and says so — an
 * operator should not have to wonder whether the list failed to load.
 */
export function QuarantineRecords({
  records,
  total,
  recordReport,
}: Readonly<{
  records: readonly QuarantineSummary[];
  /**
  How many records there are, of which `records` is the page shown.
  */
  total: number;
  recordReport: RecordReport;
}>): JSX.Element | undefined {
  return (
    <ListSection
      title={`Quarantine · ${quarantineCount(records.length, total)}`}
      said={`Quarantine, ${quarantineCount(records.length, total)}`}
      items={records}
      hasCards
      whenEmpty={
        <p className="m-0 text-small text-quiet">Nothing is in quarantine.</p>
      }
    >
      {(record) => (
        <QuarantineRow
          key={record.id}
          record={record}
          recordReport={recordReport}
        />
      )}
    </ListSection>
  );
}

function QuarantineRow({
  record,
  recordReport,
}: Readonly<{
  record: QuarantineSummary;
  recordReport: RecordReport;
}>): JSX.Element {
  // The row as the last recording left it, so a report shows at once.
  const [held, setHeld] = useState(record);
  const [isGone, setIsGone] = useState(false);
  const [reportId, setReportId] = useState(record.ncmecReportId ?? "");
  // A recording takes the form, and the button that had focus, out of the
  // row, so focus goes to the line that now says it was reported (#1636
  // A41). Only after a recording here: a row reported before the page
  // loaded leaves focus where the page put it.
  const [isRecorded, setIsRecorded] = useState(false);
  const focusReported = useFocusWhen(isRecorded);
  const form = useFormSubmit({
    carry: "page",
    schema: ncmecReportInput(),
    action: (values) => recordReport({ data: values }),
    successMessage: "Report recorded.",
    refusal: {
      matches: (result) => result.outcome === "gone",
      answer: () => {
        setIsGone(true);
      },
    },
    // Only a recording reaches here: `gone` is answered above.
    onSuccess: (result) => {
      setHeld({ ...held, ...result });
      setIsRecorded(true);
    },
  });
  return (
    <li data-part="quarantine-record" className={RECORD_PANEL}>
      <RecordHead
        naming={{
          subjectType: held.subjectType,
          subjectId: held.subjectId,
          tag: "Quarantine",
        }}
        date={{
          part: "quarantined-at",
          label: `Held ${yearDayLabel(held.quarantinedAt)}`,
        }}
      />
      <span className="flex flex-col gap-1">
        <span className="text-micro text-quiet">
          <Mono step="xs">Uploader {held.uploaderId}</Mono>
        </span>
        <span data-part="retain-until" className="text-micro text-ink">
          <Mono step="xs">Kept until {yearDayLabel(held.retainUntil)}</Mono>
        </span>
        <span
          ref={focusReported}
          data-part="ncmec"
          tabIndex={-1}
          className="text-micro text-ink"
        >
          <Bracketed>
            {held.ncmecReportedAt === null
              ? "not reported to NCMEC"
              : `reported to NCMEC ${yearDayLabel(held.ncmecReportedAt)}`}
          </Bracketed>
          {/* Round 71 #419: the number is named, "· report E…", and
              heard as "report number E…", the dot drawn only. */}
          {held.ncmecReportId === null ? undefined : (
            <Mono step="xs">
              {" "}
              <Spoken
                shown={`· report ${held.ncmecReportId}`}
                said={`report number ${held.ncmecReportId}`}
              />
            </Mono>
          )}
        </span>
      </span>
      {/* Round 68: once the report is recorded, the form leaves the row;
          the line above says when, and the status says it happened
          (P3-03). */}
      {isGone ? (
        <span className="text-body">This record is gone: its year was up.</span>
      ) : undefined}
      {isGone || held.ncmecReportedAt === null ? undefined : (
        <FormStatus>{form.status}</FormStatus>
      )}
      {isGone || held.ncmecReportedAt !== null ? undefined : (
        // A hairline above the card's form, as above a queue card's bar:
        // on a wrapper, since the form keeps to the column and its own
        // rule stopped there (#1137 DESK-02).
        <div data-part="record-bar" className={RECORD_BAR}>
          <DeskForm
            form={form}
            className="flex flex-col gap-4"
            onSubmit={() => {
              void form.submit({
                recordId: held.id,
                reportId,
                seenReportedAt: held.ncmecReportedAt,
                seenReportId: held.ncmecReportId,
              });
            }}
            submit={{
              label: "Record the NCMEC report",
              pendingLabel: "Recording",
            }}
          >
            <TextField
              name="reportId"
              label="CyberTipline report number"
              hint="Optional. Record it once the report is filed; it is then kept a year from now."
              value={reportId}
              onChange={setReportId}
              field={form.field}
              error={form.fieldErrors.reportId}
            />
          </DeskForm>
        </div>
      )}
    </li>
  );
}
