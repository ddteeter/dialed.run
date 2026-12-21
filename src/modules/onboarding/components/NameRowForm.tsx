import type { JSX } from "react";
import { useId, useState } from "react";

import {
  alsoDescribedBy,
  CHIP,
  FormFailureBand,
  FormStatus,
  Mono,
  SubmitButton,
  TextField,
  useFormSubmit,
} from "../../../ui";
import { whileFresh } from "../../../lib/seen-revision";
import { nameIdentityInput } from "../inputs";
import type { ShownName } from "../../../lib/contracts";
import type { NameIdentity } from "../inputs";
import type { NamedResult } from "../naming";

function labels() {
  return { brand: "Brand", model: "Model" };
}

export type NameRowFormProps = Readonly<{
  itemId: string;
  /**
  The tap-list name, kept when only a brand is given.
  */
  label: string;
  /**
  The brand and name the page shows, which the naming is held to (#1407).
  */
  shown: ShownName;
  nameGarment: (input: {
    data: { itemId: string; shown: ShownName } & NameIdentity;
  }) => Promise<NamedResult>;
  /**
   * Names, not ids, and keyed by name — on purpose. A chip only fills
   * the field with text, and the runner may type a brand that is on no
   * list at all, so what the form sends is the name either way
   * and the server resolves it: `createOrGetBrand` and `resolveProduct`
   * find-or-create the row on the *normalized* name, which is where the
   * system-level ids are minted. The name is a safe React key because the
   * same normalization is a UNIQUE index — two rows cannot share one.
   */
  brandOptions: readonly string[];
  onBrandInput: (value: string) => void;
  /**
  Product names for the typed brand, on the same terms as `brandOptions`.
  */
  modelOptions: readonly string[];
  onNamed: (result: NamedResult) => void;
  /**
  Reads the page again when a naming is refused as out of date (#1407).
  */
  onStale?: (() => void) | undefined;
}>;

/**
 * The two fields P2.5 asks for, expanded in place (design §AC2).
 *
 * **Two fields, one required.** Brand resolves against the curated seed
 * list; model is optional, suggested from that brand's known products and
 * typed only if none fit. **Brand alone is enough** — a runner who knows
 * it is a Smartwool and not which one has told us something true, and the
 * row keeps its own name and stays on offer (rule 04).
 *
 * **No photo field, and that is design's reasoning rather than a cut:**
 * naming is an act of *identity*, and a photo says nothing about which
 * product this is. Photos stay on garment detail, where they are about
 * appearance.
 *
 * **No link field either** (rule Q3, and my recommendation that design
 * agreed with): pasting a URL triggers enrichment, enrichment is lane 107,
 * and `src/modules/enrichment/` does not exist. A field that swallows a
 * URL and shows nothing is a screen making a promise the build cannot
 * keep — on the one screen whose entire job is to be believed.
 *
 * It is not screen F and it does not navigate (rule 03): F builds a
 * garment from nothing, this attaches an identity to one that already has
 * verdicts and a range worth keeping.
 */
export function NameRowForm({
  itemId,
  label,
  shown,
  nameGarment,
  brandOptions,
  onBrandInput,
  modelOptions,
  onNamed,
  onStale,
}: NameRowFormProps): JSX.Element {
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const noteId = useId();

  const form = useFormSubmit({
    carry: "page",
    schema: nameIdentityInput,
    // A refusal means the page showed a name the piece no longer has, so
    // it is read again: the next press holds what the piece reads now.
    action: (values) =>
      whileFresh(
        () => nameGarment({ data: { itemId, shown, ...values } }),
        onStale,
      ),
    onSuccess: onNamed,
    successMessage: `${label} named.`,
    labels: labels(),
  });

  const isNoteShown = form.fieldErrors.brand === undefined;

  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ brand, model: model === "" ? undefined : model });
      }}
    >
      <FormStatus>{form.status}</FormStatus>

      <TextField
        name="brand"
        label={labels().brand}
        value={brand}
        onChange={(value) => {
          setBrand(value);
          onBrandInput(value);
        }}
        field={form.field}
        error={form.fieldErrors.brand}
        autoComplete="off"
      />
      <SuggestionChips
        label="Suggested brands"
        options={brandOptions}
        picked={brand}
        onPick={(option) => {
          setBrand(option);
          onBrandInput(option);
          // A picked brand answers "Which brand?" as typing one would.
          form.markField("brand", undefined);
        }}
      />

      <TextField
        name="model"
        label={labels().model}
        value={model}
        onChange={setModel}
        // The note after Save says Model is optional; read with the field
        // it is about, it is heard before Save rather than after it, and
        // only while it shows (#1638 A59).
        field={(name, id) =>
          alsoDescribedBy(
            form.field(name, id),
            isNoteShown ? noteId : undefined,
          )
        }
        error={form.fieldErrors.model}
        autoComplete="off"
      />
      <SuggestionChips
        label="Suggested models"
        options={modelOptions}
        picked={model}
        onPick={setModel}
      />

      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      {/* Save with the form's note beside it (AC2a, R55·229), at every
          width (R58·295). An empty save's message under Brand says it
          instead, so the note goes. */}
      <div data-part="save-row" className="flex flex-wrap items-center gap-3">
        <SubmitButton
          label="Save"
          pendingLabel="Saving"
          pending={form.pending}
          tone="hugging"
        />
        {isNoteShown ? (
          <span id={noteId} className="text-small text-quiet">
            Brand alone is enough.
          </span>
        ) : undefined}
      </div>
    </form>
  );
}

/**
 * Suggestions as chips under their field (AC2a, R55·229), where a
 * `<datalist>` drew the browser's own ▼ in the field. A tap fills the
 * field; anything else is still typed. None, nothing drawn.
 *
 * Each is a `CHIP` (R61·334.2), ink while the field holds its words (a
 * guess, Design 347: the ruling says "ink when picked" and a suggestion
 * had no picked state).
 */
function SuggestionChips({
  label,
  options,
  picked,
  onPick,
}: Readonly<{
  /**
  The row's name, heard as a reader reaches it (#1128, owner, 2026-12-03).
  */
  label: string;
  options: readonly string[];
  /**
  What the field holds now.
  */
  picked: string;
  onPick: (option: string) => void;
}>): JSX.Element | undefined {
  if (options.length === 0) return undefined;
  return (
    <div
      data-part="suggestions"
      role="group"
      aria-label={label}
      className="flex flex-wrap gap-2"
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === picked}
          onClick={() => {
            onPick(option);
          }}
          className={`target ${CHIP}`}
        >
          <Mono step="xs">{option}</Mono>
        </button>
      ))}
    </div>
  );
}
