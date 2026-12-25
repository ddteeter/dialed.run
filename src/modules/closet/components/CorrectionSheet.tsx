import type { JSX } from "react";
import { useEffect, useId, useState } from "react";

import {
  correctionFieldsFor,
  CORRECTION_NOTE_COUNTER_FROM,
  CORRECTION_NOTE_MAX,
  fileCorrectionSchema,
  yesNoSchema,
} from "../../../lib/contracts/product-corrections";
import { fabricSchema, weightSchema } from "../../../lib/contracts";
import type { CorrectionField } from "../../../lib/contracts/product-corrections";
import { productGenderSchema } from "../../../lib/contracts/product-genders";
import type { GarmentCategory } from "../../../lib/contracts/garment-fields";
import { monthDayLabel } from "../../../lib/dates";
import {
  alsoDescribedBy,
  ChoiceField,
  ChoiceList,
  Dotted,
  FormErrorSummary,
  FormFailureBand,
  FormStatus,
  Mono,
  NO_CHOICE,
  Sheet,
  SheetReceipt,
  SubmitButton,
  TextField,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../ui";
import type { FieldProps } from "../../../ui";
import { valueWords } from "../../../lib/correction-words";
import {
  FABRIC_LABELS,
  GENDER_LABELS,
  WEIGHT_LABELS,
  YES_NO_LABELS,
} from "../../../lib/garment-words";
import { useRunnerZone } from "./use-runner-zone";

/**
 * What the sheet is correcting: the shared product, and the runner's own
 * garment it was opened from, which the outcome's bell row opens. The
 * garment's category says which fields the sheet offers.
 */
export interface CorrectionSubject {
  productId: string;
  garmentId: string;
  category: GarmentCategory;
}

/**
 * What the sheet reads when it opens, as the server answers it: the
 * product, what it says now per field, and the runner's own waiting
 * corrections on it.
 */
export interface CorrectionContextRow {
  brandName: string;
  productName: string;
  current: Partial<Record<CorrectionField, string>>;
  waiting: readonly WaitingCorrectionRow[];
}

export interface WaitingCorrectionRow {
  field: CorrectionField;
  value: string;
  createdAt: number;
}

/**
 * The field choice's words, in the sheet's order (R48·129a).
 */
export const CORRECTION_FIELD_LABELS: Readonly<
  Record<CorrectionField, string>
> = {
  name: "Name",
  gender: "Gender",
  weight: "Weight",
  fabric: "Fabric",
  wind: "Wind",
  water: "Water",
  composition: "Composition",
  link: "Link",
};

/**
 * The value input's label, which quotes what the product says now
 * (R48·129a: "IT SAYS MID. IT SHOULD SAY").
 */
export function valueLabel(
  field: CorrectionField,
  current: string | undefined,
): string {
  return current === undefined
    ? "It should say"
    : `It says ${valueWords(field, current)}. It should say`;
}

export interface CorrectionSheetProps {
  open: boolean;
  onClose: () => void;
  subject: CorrectionSubject;
  /**
  Asked for when the sheet opens, never with the page.
  */
  loadContext: (input: {
    data: { productId: string };
  }) => Promise<CorrectionContextRow>;
  fileCorrection: (input: {
    data: {
      productId: string;
      garmentId: string;
      field: CorrectionField;
      value: string;
      note?: string | undefined;
      idempotencyKey: string;
    };
  }) => Promise<unknown>;
}

/**
 * §AG's WRONG? sheet (D-163, R48·129). Like Report: pick one of the
 * fields the piece's category has, then an input of its type, an optional "How do you know?", and
 * the receipt swaps in place. A field with a correction already waiting
 * opens prefilled with it and says so; sending again replaces it
 * (R48·129c). It needs a confirmed address, which the server says and the
 * root answers.
 */
export function CorrectionSheet(
  props: Readonly<CorrectionSheetProps>,
): JSX.Element {
  const { open, onClose } = props;
  const [isReceipt, setIsReceipt] = useState(false);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      label={isReceipt ? "Thanks. We'll check it." : "Suggest a correction"}
      kicker={isReceipt ? "Correction sent" : undefined}
    >
      {isReceipt ? (
        <CorrectionReceipt onDone={onClose} />
      ) : (
        <CorrectionForm
          {...props}
          onSent={() => {
            setIsReceipt(true);
          }}
        />
      )}
    </Sheet>
  );
}

/**
 * What the sheet goes on before it has read the product, or when the read
 * fails: no quote, no waiting line, and no kicker.
 */
const NO_FACTS: Pick<CorrectionContextRow, "current" | "waiting"> = {
  current: {},
  waiting: [],
};

function useCorrectionContext(
  isOpen: boolean,
  productId: string,
  load: CorrectionSheetProps["loadContext"],
): CorrectionContextRow | undefined {
  const [context, setContext] = useState<CorrectionContextRow>();
  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    async function read(): Promise<void> {
      try {
        const answer = await load({ data: { productId } });
        if (isCurrent) setContext(answer);
      } catch {
        // Law 5: the kicker, the quote and the waiting line are courtesies,
        // so a failed read leaves the sheet without them, still sendable.
      }
    }
    void read();
    return () => {
      isCurrent = false;
    };
  }, [isOpen, productId, load]);
  return context;
}

function CorrectionForm({
  open,
  subject,
  loadContext,
  fileCorrection,
  onSent,
}: Readonly<CorrectionSheetProps & { onSent: () => void }>): JSX.Element {
  const [field, setField] = useState<CorrectionField | undefined>();
  // What the runner typed or picked for this field; nothing until they do.
  const [typed, setTyped] = useState<string>();
  const [note, setNote] = useState("");
  const { idempotencyKey } = useIdempotencyKey();
  const context = useCorrectionContext(open, subject.productId, loadContext);
  const facts = context ?? NO_FACTS;
  const form = useFormSubmit({
    carry: "page",
    schema: fileCorrectionSchema,
    action: (values) => fileCorrection({ data: values }),
    onSuccess: onSent,
    successMessage: "Correction sent.",
    labels: {
      field: "What's wrong?",
      value: "It should say",
      note: "How do you know?",
    },
    confirmTrigger: "correct",
  });
  const sent = facts.waiting.find((row) => row.field === field);
  // A field with one waiting opens with what was sent (R48·129c). Read
  // here, not when the field is picked: a pick can beat the sheet's read
  // of the product, and the field would stay empty beside "You sent…".
  const value = typed ?? sent?.value ?? NO_CHOICE;
  const sentId = useId();
  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({
          productId: subject.productId,
          garmentId: subject.garmentId,
          field,
          value,
          note: note === "" ? undefined : note,
          idempotencyKey,
        });
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormErrorSummary
        rows={form.summaryRows}
        summaryRef={form.summaryRef}
        onFocusField={form.focusField}
      />
      <ProductKicker context={context} />
      <p className="m-0 text-small text-quiet">
        If we agree, we&apos;ll fix it for every runner. Your own piece keeps
        what you entered.
      </p>
      <ChoiceList<CorrectionField>
        name="field"
        // The question it asks, not a database word (round 71 #416).
        legend="What's wrong?"
        options={correctionFieldsFor(subject.category)}
        optionLabels={CORRECTION_FIELD_LABELS}
        value={field}
        onChange={(picked) => {
          setField(picked);
          setTyped(undefined);
        }}
        field={form.field}
        error={form.fieldErrors.field}
      />
      {field === undefined ? undefined : (
        <ValueInput
          field={field}
          label={valueLabel(field, facts.current[field])}
          value={value}
          onChange={setTyped}
          // The field that opened filled is described by why (#1128):
          // "You sent … Sending again replaces it."
          formField={(name) =>
            alsoDescribedBy(
              form.field(name),
              sent === undefined ? undefined : sentId,
            )
          }
          error={form.fieldErrors.value}
        />
      )}
      <TextField
        name="note"
        // The dot is drawn, the comma said (#1639 A9).
        label={<Dotted parts={["How do you know?", "optional"]} />}
        value={note}
        onChange={setNote}
        field={form.field}
        error={form.fieldErrors.note}
        hint={<NoteCounter length={note.length} />}
        autoComplete="off"
      />
      {sent === undefined ? undefined : <SentLine id={sentId} row={sent} />}
      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        label="Send correction"
        pendingLabel="Sending"
        pending={form.pending}
      />
    </form>
  );
}

/**
 * `JANJI · AFO MIDDLE LAYER` (R48·129a), once the sheet has read it.
 */
function ProductKicker({
  context,
}: Readonly<{
  context: CorrectionContextRow | undefined;
}>): JSX.Element | undefined {
  if (context === undefined) return;
  return (
    <Mono step="xs" className="text-muted">
      {context.brandName} <span aria-hidden="true">·</span>{" "}
      {context.productName}
    </Mono>
  );
}

/**
 * The input of the picked field's type (R48·129c): gender, weight and
 * fabric are the closet form's selects, wind and water Yes / No, the rest text.
 */
function ValueInput({
  field,
  label,
  value,
  onChange,
  formField,
  error,
}: Readonly<{
  field: CorrectionField;
  label: string;
  value: string;
  onChange: (value: string) => void;
  formField: (name: string) => FieldProps;
  error: string | undefined;
}>): JSX.Element {
  const shared = { name: "value", field: formField, error };
  if (field === "gender") {
    return (
      <ChoiceField
        {...shared}
        label={label}
        options={productGenderSchema.options}
        optionLabels={GENDER_LABELS}
        value={productGenderSchema.safeParse(value).data ?? NO_CHOICE}
        onChange={onChange}
      />
    );
  }
  if (field === "weight") {
    return (
      <ChoiceField
        {...shared}
        label={label}
        options={weightSchema.options}
        optionLabels={WEIGHT_LABELS}
        value={weightSchema.safeParse(value).data ?? NO_CHOICE}
        onChange={onChange}
      />
    );
  }
  if (field === "fabric") {
    return (
      <ChoiceField
        {...shared}
        label={label}
        options={fabricSchema.options}
        optionLabels={FABRIC_LABELS}
        value={fabricSchema.safeParse(value).data ?? NO_CHOICE}
        onChange={onChange}
      />
    );
  }
  if (field === "wind" || field === "water") {
    return (
      <ChoiceList
        {...shared}
        legend={label}
        options={yesNoSchema.options}
        optionLabels={YES_NO_LABELS}
        value={yesNoSchema.safeParse(value).data}
        onChange={onChange}
      />
    );
  }
  return (
    <TextField
      {...shared}
      label={label}
      type={field === "link" ? "url" : "text"}
      value={value}
      onChange={onChange}
      autoComplete="off"
    />
  );
}

/**
 * R48·129e: "You sent "{value}" for {field} on {date}. Sending again
 * replaces it."
 */
function SentLine({
  id,
  row,
}: Readonly<{ id: string; row: WaitingCorrectionRow }>): JSX.Element {
  const words = valueWords(row.field, row.value);
  const field = CORRECTION_FIELD_LABELS[row.field].toLowerCase();
  // The runner's day, not UTC's (#2292): sent at 8 PM in Chicago, it was
  // dated the day after.
  const zone = useRunnerZone();
  return (
    <p
      id={id}
      data-part="correction-waiting"
      className="m-0 text-small text-quiet"
    >
      You sent &ldquo;{words}&rdquo; for {field} on{" "}
      {monthDayLabel(row.createdAt, zone)}. Sending again replaces it.
    </p>
  );
}

/**
 * The count from 240 of 280 (R48·129c); nothing before that.
 */
export function NoteCounter({
  length,
}: Readonly<{ length: number }>): JSX.Element | undefined {
  if (length < CORRECTION_NOTE_COUNTER_FROM) return;
  return (
    <Mono step="xs">
      {length}/{CORRECTION_NOTE_MAX}
    </Mono>
  );
}

/**
 * R48·129d's receipt, swapped in place; its heading takes focus so the
 * swap is read out.
 */
function CorrectionReceipt({
  onDone,
}: Readonly<{ onDone: () => void }>): JSX.Element {
  return (
    <SheetReceipt part="correction-receipt" onDone={onDone}>
      <p className="m-0 text-body">
        We&apos;ll let you know here when it&apos;s fixed or if we keep it as it
        is.
      </p>
    </SheetReceipt>
  );
}
