import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import type { JSX } from "react";

import type {
  ColorName,
  Garment,
  GarmentVisibility,
} from "../../../lib/contracts";
import {
  colorNameSchema,
  fabricSchema,
  garmentCategories,
  garmentCategoryLabels,
  garmentCategorySchema,
  garmentVisibilitySchema,
  layerSchema,
  uiGroupFor,
  weightSchema,
} from "../../../lib/contracts";
import {
  garmentCategoriesInOrder,
  garmentTypesFor,
  hasGarmentAttribute,
  type GarmentAttributeKey,
  type GarmentType,
} from "../../../lib/contracts/garment-fields";
import { worksAtForms } from "../../../lib/contracts/measures";
import { estimateTempRange } from "../../../lib/contracts/thermal";
import {
  Bracketed,
  causeLine,
  ChoiceField,
  ChoiceList,
  classifyFailure,
  ControlFailureBand,
  dotted,
  Dotted,
  FileWell,
  FormErrorSummary,
  FormFailureBand,
  FormField,
  FormStatus,
  GarmentWords,
  INK_PILL,
  Mono,
  PhoneBell,
  PHOTO_STILL_ON,
  Select,
  Spoken,
  SubmitButton,
  TextField,
  ToggleField,
  useControlAction,
  useFormSubmit,
  useKeyPerFile,
  usePhotoPick,
} from "../../../ui";
import { photoAcceptAttribute } from "../../../lib/photo-constraints";
import type { FieldErrors, PhotoStep } from "../../../ui";
import { productLinkProblem, type TempUnit } from "../../../lib/contracts";
import type { ProductPlaceholders } from "../form-mapping";
import {
  chosenGender,
  garmentFormSchema,
  withScheme,
  type GarmentFormValues,
} from "../form-schema";
import {
  PRODUCT_GENDERS,
  type ProductGender,
} from "../../../lib/contracts/product-genders";
import { garmentLabel } from "../../../lib/garment-label";
import type { ClosetNearby } from "../nearby";
import type { StoredPhoto } from "../photo-url";
import type { RemoveGarmentPhoto, UploadGarmentPhoto } from "./photo-writes";
import { AlreadyInCloset } from "./AlreadyInCloset";
import { GARMENT_PHOTO_COPY } from "./photo-pick";
import { photoNotSaved, PhotoRefused, type PhotoRefusal } from "./PhotoRefused";
import { ShadeSheet } from "./ShadeSheet";
import {
  FromLink,
  noReadsLeft,
  READ_MISSED,
  ReadingMark,
  ReadMissBand,
} from "./FromLink";
import { useGarmentValues, type GarmentLink, type LinkView } from "./link-fill";
import {
  garmentTypeLabels,
  garmentTypeSaid,
  kindLabel,
  typeOf,
} from "../type-labels";
import { FABRIC_LABELS, WEIGHT_LABELS } from "../../../lib/garment-words";

type Category = (typeof garmentCategories)[number];

/**
 * Display names only. The *values* come from the schema's own enums below,
 * so an option can never exist that the contract would reject — a
 * hand-written `<option value="…">` list is a second statement of a set
 * zod already holds (CLAUDE.md, "Derive, don't mirror").
 */
function layerLabels(): Record<(typeof layerSchema.options)[number], string> {
  return {
    base: "Base",
    mid: "Mid",
    outer: "Outer",
  };
}
/**
Field name -> human label, for the summary rows the contract requires once
two or more fields fail at once.
*/
function labels() {
  return {
    brand: "Brand",
    name: "Model / name",
    category: "Category",
    type: "Type",
    layer: "Layer",
    weight: "Weight",
    fabric: "Fabric",
    size: "Size",
    // The free text the runner types — a brand's own name for a shade, like
    // "Obsidian". §AH keeps it exactly as it was and calls it the colourway;
    // `colorName` below is the structured reading beside it. Two fields
    // labelled "Color" on one form is the collision that rename avoids.
    color: "Colorway",
    colorName: "Color",
    colorHex: "Hex",
    visibilityLevel: "Visibility",
    // The dot drawn, a comma said (owner, 2026-12-10, #1639).
    productUrl: dotted("Product link", "optional"),
    gender: "Gender",
  };
}

/**
 * Each gender as the choice names it (design 369 §4). A placeholder until
 * Design answers the choice's ask (#1868): a select of the form's own
 * primitives, "None" first.
 */
function genderLabels(): Readonly<Record<ProductGender, string>> {
  return {
    men: "Men's",
    women: "Women's",
    unisex: "Unisex",
    kids: "Kids'",
  };
}

/**
 * The thirteen, sentence-cased for the chip.
 *
 * **Not a re-hash of the database.** The *keys* are the contract's thirteen
 * names and `satisfies` is what holds them to it — add a fourteenth to
 * `colorNames`, or remove one, and this stops compiling. The *values* are
 * display copy that exists nowhere else: the column stores `hi_viz`, the
 * chip says "Hi-viz", and nothing in D1 knows the difference.
 *
 * **And the labels do not belong in the database**, for three reasons that
 * all point the same way. They are user-facing copy, which `docs/product.md`
 * §UI lexicon owns and which changes on a design round rather than on a
 * migration. The set is locked at thirteen and not user-extensible, so a
 * lookup table would be a join for a constant. And this renders in the
 * client bundle, so sourcing it from D1 means a query to draw a form.
 *
 * Written out rather than derived by capitalising `colorNames`, because
 * `Object.fromEntries` comes back as `Record<string, string>` and needs a
 * cast to narrow — and a cast cannot fail, so it would answer `undefined`
 * for a name nobody labelled. `garmentCategoryLabels` in `lib/contracts.ts`
 * made the same trade for the same reason.
 */
const COLOR_LABELS = {
  black: "Black",
  white: "White",
  grey: "Grey",
  navy: "Navy",
  brown: "Brown",
  beige: "Beige",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
} as const satisfies Record<ColorName, string>;

/**
 * Same split as `COLOR_LABELS`: the keys are `garmentVisibilities`, held
 * there by the annotation; the words are this screen's, and `hi_viz` is a
 * column value that no runner should ever read.
 */
function visibilityLabels(): Record<GarmentVisibility, string> {
  return {
    plain: "Plain",
    reflective: "Reflective trim",
    hi_viz: "Hi-viz",
  };
}

/**
 * Which attribute inputs a category admits. Derived from `garmentSchema`
 * via lib/contracts/garment-fields — this used to be a hand-written switch mirroring
 * the union, which meant adding an attribute to a category required
 * editing the schema, this file, and form-mapping.ts, with no type error
 * if you missed one.
 */
function fieldsForCategory(
  category: Category,
): Record<GarmentAttributeKey, boolean> {
  return {
    layer: hasGarmentAttribute(category, "layer"),
    weight: hasGarmentAttribute(category, "weight"),
    fabric: hasGarmentAttribute(category, "fabric"),
    windResistant: hasGarmentAttribute(category, "windResistant"),
    waterResistant: hasGarmentAttribute(category, "waterResistant"),
  };
}

/**
A product's value, in the words its select would show it in. A `Map`
because its `get` takes `undefined` and answers it: a product that lends
nothing needs no branch of its own (a guard here was one no test could
tell from `labels[undefined]`).
*/
function placeholderOf<TOption extends string>(
  value: TOption | undefined,
  labels: Readonly<Record<TOption, string>>,
): string | undefined {
  return new Map<string | undefined, string>(Object.entries(labels)).get(value);
}

function emptyValues(): GarmentFormValues {
  return {
    brand: "",
    name: "",
    category: "top",
    type: "",
    size: "",
    color: "",
    colorName: "",
    colorHex: "",
    visibilityLevel: "",
    productUrl: "",
    gender: "",
    layer: "",
    weight: "",
    fabric: "",
    windResistant: false,
    waterResistant: false,
  };
}

export interface GarmentFormProps {
  /**
  The page's heading — "Add a garment", "Edit Harrier".
  */
  heading: string;
  /**
   * The way back to C (round 26 #9), handed in as the route's
   * `BackToCloset` so this form needs no router of its own.
   */
  back?: ReactNode;
  /**
   * F laid in a sheet over A2 (Round 22 Coverage, #1106): the sheet's
   * title is its heading, so it draws no heading, back link, bell or rail
   * of its own.
   */
  isInSheet?: boolean | undefined;
  /**
   * What sits under the submit: a draft's "Remove draft" (Design 392),
   * handed in by the route that can remove it.
   */
  afterSubmit?: ReactNode;
  initial?: Partial<GarmentFormValues> | undefined;
  /**
   * Edit's reading of the stored piece (round 43 #93–94): the link error
   * it opens on, and the product's values shown as weight and fabric's
   * placeholders. The add form has neither.
   */
  stored?: StoredGarment | undefined;
  brandOptions?: readonly string[] | undefined;
  onBrandInput?: ((value: string) => void) | undefined;
  /**
   * The save, handed in rather than imported.
   *
   * `../functions` pulls TanStack Start's virtual server entry, so a file
   * that reaches it cannot be imported by any test. The route wires it and
   * closes over whatever differs between adding and editing — the
   * idempotency key, the item id — so this component does not branch on
   * which one it is.
   */
  save: (garment: Garment) => Promise<{ id: string }>;
  onSaved: (result: { id: string }) => Promise<void>;
  submitLabel: string;
  pendingLabel: string;
  successMessage: string;
  /**
   * Everything about the well, as one prop because it is one field: what
   * is stored, the two writes, and the step a picked photo goes through.
   */
  photo: GarmentPhoto;
  /**
   * F at the desk's rail card (round 26 #10). The add form passes it;
   * given it, the form is DS1's split.
   */
  rail?: GarmentRail | undefined;
  /**
  The runner's unit, for the estimated range and the rail's records.
  */
  tempUnit: TempUnit;
  /**
   * The pasted link's read, when F opens from one (Design 390.2): what it
   * filled, its state, and the poll while it runs. Its fields fill only
   * what the runner has not changed and is still empty, each tagged FROM
   * LINK until changed; the save never waits on it.
   */
  link?: GarmentLink | undefined;
}

interface StoredGarment {
  readonly errors: FieldErrors;
  readonly placeholders: ProductPlaceholders;
}

interface GarmentRail {
  /**
  The runner's closet by category and by type, as the loader read it.
  */
  nearby: ClosetNearby;
  /**
   * Reads `nearby` again. Called when a save has made the piece but F
   * stays, because its photo was refused (round 26 #4): "the rail stays,
   * because the saved piece is now one of the rows" (round 26 #10, R-114).
   * The route hands in the server function its loader calls.
   */
  reread: () => Promise<ClosetNearby>;
  /**
   * The piece being edited as stored, which `nearby` leaves out: the
   * card's See all counts it where C would show it (CLOSET-01).
   */
  edited?: ComponentProps<typeof AlreadyInCloset>["edited"];
}

interface GarmentPhoto {
  /**
   * The garment's stored photo, when it has one: the well's preview, and
   * what §AH's shade sampler reads a pixel out of.
   *
   * Handed in rather than derived, because the add form has no photo yet
   * and the edit form may. §AH: no photo, no sampler — the hex field
   * stands alone. Its key is what Remove sends back, so the removal is
   * held to the photo shown (#1407).
   */
  stored?: StoredPhoto | undefined;
  /**
   * The photo's two writes, run after the save once the row exists — the
   * add form has no id to attach a photo to until then. Handed in for the
   * same reason as `save`.
   */
  upload: UploadGarmentPhoto;
  remove: RemoveGarmentPhoto;
  /**
  W3's blur, composed by the route — see `usePhotoPick`.
  */
  renderStep: PhotoStep;
  /**
   * Edit's band for a replacement photo that did not go up (round 28 #13,
   * r13f: #20's band, not round 26 #4's saved page, which is Add's; round
   * 70, Design 407: `PHOTO NOT CHANGED`, the server's reason, "Your old
   * photo stays."). Given it, the fields stay and the band sits under the
   * well; without it, the screen becomes the saved garment's. Handed in by
   * the route because the band is safety's `NoticeBand`.
   */
  refusedBand?: ((refusal: PhotoRefusal) => ReactNode) | undefined;
}

/**
 * F's column (Round 54 · 168.2): MEASURE.column, centred until the rail
 * has room beside it; at ≥1040 the 620 form sits at the page's left, with
 * "Already in your closet" as a rail in the rest of MEASURE.page. Alone,
 * with no closet handed in, the same column.
 */
export function primaryColumn() {
  return "mx-auto flex w-full max-w-column flex-col gap-6 px-4 py-8 wide:px-6 desk:mx-0";
}

/**
 * F in a sheet (#1106): the sheet pads it and has no room for a rail.
 */
export function sheetColumn() {
  return "flex flex-col gap-6";
}

/**
 * The back link's row, ending in the phone's bell (Design 169.1). None in
 * a sheet, whose ✕ is the way back and which sits over a page with its
 * own bell.
 */
export function PageTop({
  back,
  isInSheet,
}: Readonly<{ back: ReactNode; isInSheet: boolean }>): JSX.Element | undefined {
  if (isInSheet) return undefined;
  return (
    <div className="flex items-center justify-between">
      {back}
      <PhoneBell />
    </div>
  );
}

/**
 * F's page: the column and its rail on MEASURE.page, centred. Below 1040
 * the rail drops under the form, in the form's column.
 */
function pageSplit() {
  return "mx-auto flex w-full max-w-page flex-col desk:grid desk:grid-cols-[minmax(0,var(--container-column))_minmax(0,1fr)] desk:items-start desk:gap-x-6";
}
function railClass() {
  const classes =
    "mx-auto flex w-full max-w-column flex-col gap-3 px-4 pb-8 wide:px-6 desk:mx-0 desk:px-0 desk:py-8";
  return classes;
}

/**
 * A blob URL for the held photo, revoked when it is replaced or dropped.
 */
function useObjectUrl(file: File | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>();
  useEffect(() => {
    if (file === undefined) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => {
      URL.revokeObjectURL(next);
    };
  }, [file]);
  return url;
}

/**
 * The well's half of F: the held or removed photo and its preview, W3's
 * step, Edit's Remove, and what happens to the photo once the row exists —
 * including round 26 #4's saved state when it did not go up.
 *
 * `announce` is the form's live region; the form is made after this, so the
 * caller hands in a sentence-forwarder rather than the form itself.
 */
function useGarmentPhoto({
  photo,
  rail,
  onSaved,
  announce,
}: Readonly<{
  photo: GarmentPhoto;
  rail: GarmentRail | undefined;
  onSaved: GarmentFormProps["onSaved"];
  announce: (sentence: string) => void;
}>) {
  /**
   * The photo is part of the form, so nothing about it is written until
   * the save: a picked photo is held (after W3's blur) and previewed from
   * the device, and Remove marks the stored one to go.
   */
  const [held, setHeld] = useState<File | undefined>();
  /**
   * The stored photo Remove took away: the one shown when it was pressed,
   * and none when it only let go of a held one, so a stored photo the
   * page reads after that press is shown and kept. Kept from the press
   * rather than read at the save, so a page read again since (another
   * tab's Replace) is refused rather than removing a photo never seen
   * (#1407).
   */
  const [removed, setRemoved] = useState<{ photoKey: string } | undefined>();
  /**
   * The saved garment whose photo did not go up, and why, when that is the
   * state (round 26 #4). The form has done its job — the row exists — so
   * its fields go and the screen becomes the saved garment's: what the
   * band's Try again and Pick another write against. Holding the id
   * rather than a flag means neither can be offered without one.
   */
  const [refused, setRefused] = useState<
    (PhotoRefusal & { itemId: string }) | undefined
  >();
  const [photoPending, setPhotoPending] = useState(false);
  /**
  The rail's rows as read after a save F kept (R-114), once they arrive.
  */
  const [reread, setReread] = useState<ClosetNearby | undefined>();
  const photoInFlight = useRef(false);
  const keyFor = useKeyPerFile();
  const heldUrl = useObjectUrl(held);
  const kept = useKeptRefusal(announce);
  const pick = usePhotoPick({
    renderPhotoStep: photo.renderStep,
    onReady: (file) => {
      setHeld(file);
      kept.clear();
      // Once saved, a new photo has no form to wait for: it goes to the
      // saved garment as soon as it is ready.
      if (refused !== undefined) void finishWithPhoto(refused.itemId, file);
    },
  });

  /**
   * Edit's Remove, once the row is saved. A removal that fails is not
   * round 26 #4's state — there is no photo to add and nothing to pick —
   * so it is the control failure band under the well, in the words Y's
   * own Remove uses (`PHOTO STILL ON`, round 28 #13), with the fields left
   * as they are.
   * Try again removes it and moves on; so does saving again.
   */
  const photoRemoval = useControlAction({
    action: async (itemId: string, photoKey: string) => {
      await photo.remove({ data: { itemId, photoKey } });
    },
    onSuccess: async (itemId) => {
      await onSaved({ id: itemId });
    },
    kicker: PHOTO_STILL_ON,
  });

  /**
   * The upload, after the row it belongs to exists — the add form has no
   * id before then. Any failure turns the screen into round 26 #4's saved
   * state, because the garment is saved and only the photo is owed: a
   * refusal carries the server's reason and offers another file, a throw
   * carries its cause and, if it was the connection, Try again. The cause
   * is the control's (`causeLine`), not the form's: the form's server line
   * ends "Nothing changed.", and the garment did change.
   * Returns whether the photo is now as the runner left it.
   */
  async function didUploadPhoto(itemId: string, file: File): Promise<boolean> {
    setPhotoPending(true);
    kept.clear();
    try {
      const data = new FormData();
      data.set("itemId", itemId);
      data.set("idempotencyKey", keyFor(file));
      data.set("photo", file);
      const result = await photo.upload({ data });
      if (result.ok) return true;
      refuse({ itemId, reason: result.error, canRetry: false });
      return false;
    } catch (error) {
      refuse({
        itemId,
        reason: causeLine(error),
        canRetry: classifyFailure(error).kind === "network",
      });
      return false;
    } finally {
      setPhotoPending(false);
    }
  }

  /**
   * A photo that did not go up: Add becomes the saved garment's page, and
   * Edit, given its band, keeps the fields.
   */
  function refuse(refusal: PhotoRefusal & { itemId: string }): void {
    const { refusedBand } = photo;
    if (refusedBand === undefined) keepSaved(refusal);
    else keepEditing(refusal, refusedBand(refusal));
  }

  /**
   * Edit stays Edit (round 28 #13): its changes are saved, and the band
   * under the well says why the photo is not. A file refused for what it
   * is would be refused again, so it is let go and the well shows the
   * stored photo; one the connection lost is kept, and Save sends it again.
   */
  function keepEditing(refusal: PhotoRefusal, band: ReactNode): void {
    kept.keep(band);
    if (!refusal.canRetry) setHeld(undefined);
  }

  /**
   * F becomes the saved garment's page (round 26 #4), and the rail is read
   * again so it lists the piece the save made (R-114). The re-read is the
   * rail's alone: one that fails leaves the old rows, and nothing else.
   */
  function keepSaved(refusal: PhotoRefusal & { itemId: string }): void {
    setRefused(refusal);
    announce(photoNotSaved());
    void rail?.reread().then(setReread, () => {
      // The rows F loaded with stay: the rail is secondary to the save
      // beside it, and must not fail it (law 5).
    });
  }

  /**
   * Write the photo, and move on only if it landed. One at a time: the
   * guard is a ref because two presses inside one render would both read
   * `photoPending` as false. A removal is its own control, with its own
   * guard.
   */
  async function finishWithPhoto(
    itemId: string,
    file: File | undefined,
  ): Promise<void> {
    if (file === undefined) {
      if (removed === undefined) await onSaved({ id: itemId });
      else await photoRemoval.run(itemId, removed.photoKey);
      return;
    }
    if (photoInFlight.current) return;
    photoInFlight.current = true;
    try {
      if (await didUploadPhoto(itemId, file)) await onSaved({ id: itemId });
    } finally {
      photoInFlight.current = false;
    }
  }

  /**
   * A file from the well, or from Pick another, into W3's step. Once
   * saved, what the step hands back goes straight to the garment.
   */
  function pickFrom(files: FileList | null): void {
    if (files === null) return;
    const file = files[0];
    if (file === undefined) return;
    pick.pick(file);
  }

  return {
    preview: heldUrl ?? (removed === undefined ? photo.stored?.url : undefined),
    pending: pick.stepping || photoPending,
    wellRef: pick.wellRef,
    nearby: reread ?? rail?.nearby,
    refused,
    keptBand: kept.band,
    removal: photoRemoval,
    step: pick.step,
    onFiles: pickFrom,
    /**
    The photo's half of a save, against the row it made.
    */
    finish: (itemId: string) => finishWithPhoto(itemId, held),
    remove: () => {
      // Before the held photo goes, as the press reads the photo shown.
      setRemoved(
        photo.stored === undefined
          ? undefined
          : { photoKey: photo.stored.photoKey },
      );
      setHeld(undefined);
    },
  };
}

/**
 * Edit's refusal (`refusedBand`, round 28 #13): the band under the well,
 * once a replacement did not go up, until another is tried.
 */
function useKeptRefusal(announce: (sentence: string) => void) {
  const [band, setBand] = useState<ReactNode>();
  return {
    band,
    keep: (next: ReactNode) => {
      setBand(next);
      announce(photoNotSaved());
    },
    clear: () => {
      setBand(undefined);
    },
  };
}

type HeldGarmentPhoto = ReturnType<typeof useGarmentPhoto>;
type GarmentFormSubmit = ReturnType<
  typeof useFormSubmit<typeof garmentFormSchema, { id: string }>
>;
type FieldsForm = Pick<
  GarmentFormSubmit,
  "field" | "fieldErrors" | "markField"
>;
type LeadForm = FieldsForm & Pick<GarmentFormSubmit, "announce">;
type UpdateValue = <K extends keyof GarmentFormValues>(
  key: K,
  value: GarmentFormValues[K],
) => void;

/**
 * Screen F: category and type lead, then brand + model (round 35 #52b,
 * which reverses D-27's identity-first order for F: the type picks the
 * glyph and the defaults); attribute fields collapsed below, shown only
 * where the category admits them. A generic entry (category + name only) is still one submit away —
 * never blocked on brand/model.
 *
 * **This form had no failure path before R-17.** It was presentational,
 * and the route called `garmentFromFormValues` — which ended in
 * `garmentSchema.parse` — inside a `void`-ed async handler. An invalid
 * garment threw into an unhandled rejection: no message, no mark, the
 * button simply did nothing. An `http://` product link and any over-long
 * value both reached it, since `type="url"` accepts the scheme and no
 * input carried a `maxLength`.
 *
 * The form is `noValidate` on purpose now. The browser's own checks are
 * not the contract's — they cannot produce the summary, the live-region
 * sentence or the failure band — so the schema is the single gate and
 * `useFormSubmit` renders what it says.
 */
// fallow-ignore-next-line code-duplication -- a ten-prop signature that matches feed/attach/components/KitPicker.tsx KitList only by destructuring one prop per line; one edits a garment, the other picks a kit, and they share nothing to extract
export function GarmentForm({
  heading,
  back,
  stored,
  brandOptions,
  onBrandInput,
  save,
  onSaved,
  submitLabel,
  pendingLabel,
  successMessage,
  photo,
  rail,
  tempUnit,
  ...opening
}: Readonly<GarmentFormProps>) {
  // What F opens with: the route's values, and the link's read over them.
  const held = useGarmentValues(
    { ...emptyValues(), ...opening.initial },
    opening.link,
  );
  const { values, update } = held;
  const pickedType = typeOf(values.category, values.type);
  const well = useGarmentPhoto({
    photo,
    rail,
    onSaved,
    announce: (sentence) => {
      form.announce(sentence);
    },
  });

  const form = useFormSubmit({
    carry: "garment",
    schema: garmentFormSchema,
    action: save,
    successMessage,
    labels: labels(),
    initialErrors: stored?.errors,
    onSuccess: async (saved) => {
      await well.finish(saved.id);
    },
  });

  const fieldsView = (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit(held.toSave);
      }}
    >
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />

      <LinkLead link={held.link} values={values} update={update} form={form} />

      <IdentityFields
        values={values}
        update={update}
        form={form}
        link={held.link}
        brand={{ options: brandOptions, onInput: onBrandInput }}
      />

      <AttributeFields
        values={values}
        update={update}
        form={form}
        link={held.link}
        preview={well.preview}
        placeholders={stored?.placeholders ?? {}}
      />

      <EstimatedRange values={values} tempUnit={tempUnit} />

      <TextField
        name="size"
        label={labels().size}
        value={values.size}
        onChange={(value) => {
          update("size", value);
        }}
        field={form.field}
        error={form.fieldErrors.size}
      />
      <TextField
        name="color"
        label={labels().color}
        value={values.color}
        onChange={(value) => {
          update("color", value);
        }}
        field={form.field}
        error={form.fieldErrors.color}
      />
      <PhotoField well={well} name={values.name} />

      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        label={submitLabel}
        pendingLabel={pendingLabel}
        pending={form.pending}
      />
      {opening.afterSubmit}
    </form>
  );

  const status = well.removal.status || form.status;
  const primary = (
    <>
      {/* The one status region, outside both views: the sentence that
          says the photo did not go up is written as the fields leave. */}
      <FormStatus>{status}</FormStatus>
      <PageTop back={back} isInSheet={opening.isInSheet === true} />
      <HeadingAndView
        heading={heading}
        isInSheet={opening.isInSheet === true}
        values={values}
        type={pickedType}
        well={well}
        onSaved={onSaved}
        fieldsView={fieldsView}
        status={status}
      />
      {/* W3, as a sheet over whichever view picked the photo (round 28
          #5: "the closet form and AttachKit use the same sheet"). */}
      {well.step(form.announce)}
    </>
  );

  return (
    <FormFrame
      isInSheet={opening.isInSheet === true}
      nearby={well.nearby}
      edited={rail?.edited}
      values={values}
      type={pickedType}
      tempUnit={tempUnit}
    >
      {primary}
    </FormFrame>
  );
}

/**
 * The heading and the view under it: the fields, or — once the row is saved
 * and only its photo is owed — round 26 #4's saved garment.
 */
interface HeadingAndViewProps {
  heading: string;
  isInSheet: boolean;
  values: GarmentFormValues;
  type: GarmentType | undefined;
  well: HeldGarmentPhoto;
  onSaved: GarmentFormProps["onSaved"];
  fieldsView: JSX.Element;
  /**
  What the screen's status region is saying now.
  */
  status: string;
}

function HeadingAndView(props: Readonly<HeadingAndViewProps>): JSX.Element {
  const { refused } = props.well;
  return (
    <>
      <FormHeading
        heading={props.heading}
        isInSheet={props.isInSheet}
        saved={refused === undefined ? undefined : props.values}
        savedType={props.type}
      />
      {refused === undefined ? (
        props.fieldsView
      ) : (
        <RefusedPhotoView
          well={props.well}
          refused={refused}
          onSaved={props.onSaved}
          isHeard={props.status === photoNotSaved()}
        />
      )}
    </>
  );
}

/**
 * Round 26 #4's saved garment: the row exists and only its photo is owed.
 */
function RefusedPhotoView({
  well,
  refused,
  onSaved,
  isHeard,
}: Readonly<{
  well: HeldGarmentPhoto;
  refused: NonNullable<HeldGarmentPhoto["refused"]>;
  onSaved: GarmentFormProps["onSaved"];
  /**
  Whether the status region is saying the band's sentence now (#1123).
  */
  isHeard: boolean;
}>): JSX.Element {
  return (
    <SavedPhotoRefused
      onDone={() => {
        void onSaved({ id: refused.itemId });
      }}
    >
      <FileWell
        part="photo-well"
        copy={GARMENT_PHOTO_COPY}
        pending={well.pending}
        inputRef={well.wellRef}
        accept={photoAcceptAttribute}
        onFiles={well.onFiles}
      />
      <PhotoRefused
        refusal={refused}
        isHeard={isHeard}
        onRetry={() => {
          void well.finish(refused.itemId);
        }}
        onFiles={well.onFiles}
      />
    </SavedPhotoRefused>
  );
}

/**
 * Category and type, then brand and name: what the piece is.
 */
function IdentityFields({
  values,
  update,
  form,
  link,
  brand,
}: Readonly<{
  values: GarmentFormValues;
  update: UpdateValue;
  form: FieldsForm;
  link: LinkView;
  brand: Readonly<{
    options: readonly string[] | undefined;
    onInput: ((value: string) => void) | undefined;
  }>;
}>): JSX.Element {
  const types = garmentTypesFor(values.category);
  const pickedType = typeOf(values.category, values.type);
  return (
    <>
      <FromLink isActive={link.isActive} isTagged={link.isTagged("category")}>
        <FormField
          name="category"
          label={labels().category}
          error={form.fieldErrors.category}
        >
          {/*
          `field()` carries `readOnly` for §5's "inputs stay focusable while
          in flight, never disabled". A `<select>` has no such attribute and
          React drops it while `pending` is false, so it is inert here
          rather than wrong — which is why this spreads the same helper as
          every text input instead of a filtered copy of it. The filtered
          copy existed briefly and its only effect was four mutants nothing
          could kill.
        */}
          <Select
            {...form.field("category")}
            id="category"
            value={values.category}
            onChange={(event) => {
              // A new category clears the type, which is one category's.
              update(
                "category",
                garmentCategorySchema.parse(event.target.value),
              );
            }}
          >
            {garmentCategoriesInOrder.map((category) => (
              <option key={category} value={category}>
                {garmentCategoryLabels[category]}
              </option>
            ))}
          </Select>
        </FormField>
      </FromLink>
      {/* Round 26's TYPE chips, under the category (D-75, R-112). Only
          where there is a choice: a category with one type (gloves,
          socks, shoes, neckwear) asks nothing. Category and Type lead,
          then Brand and Name, at every width (round 35 #52b): the type
          picks the glyph and the defaults. */}
      {types.length > 1 ? (
        <FromLink isActive={link.isActive} isTagged={link.isTagged("type")}>
          <ChoiceList
            name="type"
            legend={labels().type}
            layout="chips"
            options={types}
            optionLabels={garmentTypeLabels}
            optionSaid={garmentTypeSaid}
            value={pickedType}
            field={form.field}
            error={form.fieldErrors.type}
            onChange={(picked) => {
              update("type", picked);
            }}
          />
        </FromLink>
      ) : undefined}

      {/* Round 55 · 190: the next group's rule — a hairline above, 24
          from it to the legend, 12 from the legend to BRAND. A legend sits
          on its fieldset's own border, so the rule is the wrapper's. */}
      <div data-part="what-is-it" className="border-t border-hairline pt-6">
        <fieldset className="m-0 flex flex-col gap-3 border-none p-0">
          <legend className="mb-3 p-0 font-display text-heading">
            What is it?
          </legend>
          <FromLink isActive={link.isActive} isTagged={link.isTagged("brand")}>
            <FormField
              name="brand"
              label={labels().brand}
              error={form.fieldErrors.brand}
            >
              <input
                {...form.field("brand")}
                id="brand"
                type="text"
                list="garment-brand-options"
                placeholder={link.waiting("brand")}
                value={values.brand}
                onChange={(event) => {
                  update("brand", event.target.value);
                  brand.onInput?.(event.target.value);
                }}
                className="w-full border-none bg-transparent"
              />
            </FormField>
          </FromLink>
          <datalist id="garment-brand-options">
            {(brand.options ?? []).map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
          <FromLink isActive={link.isActive} isTagged={link.isTagged("name")}>
            <TextField
              name="name"
              label={labels().name}
              placeholder={link.waiting("name")}
              value={values.name}
              onChange={(value) => {
                update("name", value);
              }}
              field={form.field}
              error={form.fieldErrors.name}
            />
          </FromLink>
          <GenderField values={values} update={update} form={form} />
          {/* From a link, the link leads the form instead (`LinkLead`). */}
          {link.isActive ? undefined : (
            <LinkField values={values} update={update} form={form} />
          )}
        </fieldset>
      </div>
    </>
  );
}

/**
 * The product's cut (design 369 §4), after the model name: none first,
 * then each gender. Left at none, it shows the gender word of the typed
 * name, which is what the save stores (`chosenGender`). An undesigned
 * surface, built to the placeholder protocol until Design answers #1868.
 */
function GenderField({
  values,
  update,
  form,
}: Readonly<{
  values: GarmentFormValues;
  update: UpdateValue;
  form: FieldsForm;
}>): JSX.Element {
  return (
    <FormField
      name="gender"
      label={labels().gender}
      error={form.fieldErrors.gender}
    >
      <Select
        {...form.field("gender")}
        id="gender"
        value={chosenGender(values) ?? ""}
        onChange={(event) => {
          update("gender", genderChoiceOf(event.target.value));
        }}
      >
        <option value="">None</option>
        {PRODUCT_GENDERS.map((gender) => (
          <option key={gender} value={gender}>
            {genderLabels()[gender]}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

/**
The choice a select's value is: a gender, or none.
*/
function genderChoiceOf(value: string): ProductGender | "" {
  return PRODUCT_GENDERS.find((gender) => gender === value) ?? "";
}

/**
 * F opened from a link (Design 390.1–390.3): the link leads, with
 * [READING] while the page is read, under the one band a miss that filled
 * nothing shows. Nothing, by hand.
 */
function LinkLead({
  link,
  values,
  update,
  form,
}: Readonly<{
  link: LinkView;
  values: GarmentFormValues;
  update: UpdateValue;
  form: LeadForm;
}>): JSX.Element | undefined {
  if (!link.isActive) return undefined;
  return (
    <>
      {link.isMissed ? (
        <ReadMissBand
          words={
            link.readsBackAt === undefined
              ? READ_MISSED
              : noReadsLeft(link.readsBackAt)
          }
          announce={form.announce}
        />
      ) : undefined}
      <LinkField
        values={values}
        update={update}
        form={form}
        lead={{ isReading: link.isReading }}
      />
    </>
  );
}

/**
By hand, the link follows brand and model, which enrichment reads it with.
*/
function byHandLinkHint() {
  return "We'll read the shop's page for what it's made of. Needs a brand and model.";
}

/**
 * Round 43 #93's product link, after brand and model: enrichment reads the
 * shop's page from it, and needs both. Checked when the runner leaves the
 * box and on submit, never while typing, against the value the save will
 * send (`withScheme`); a denied link comes back from the save on the same
 * field. An empty box is no link, so clearing it removes one.
 */
function LinkField({
  values,
  update,
  form,
  lead,
}: Readonly<{
  values: GarmentFormValues;
  update: UpdateValue;
  form: FieldsForm;
  /**
   * F opened from a link (390.2): the link leads the form with no hint
   * (the board draws none, and the read needs no brand or model), and
   * [READING] sits beside the box while the page is read.
   */
  lead?: { isReading: boolean } | undefined;
}>): JSX.Element {
  return (
    <TextField
      name="productUrl"
      action={lead?.isReading === true ? <ReadingMark /> : undefined}
      label={<Spoken {...labels().productUrl} />}
      type="url"
      placeholder="brand.com/product…"
      hint={lead === undefined ? byHandLinkHint() : undefined}
      value={values.productUrl}
      onChange={(value) => {
        update("productUrl", value);
      }}
      onBlur={(value) => {
        const link = withScheme(value);
        form.markField(
          "productUrl",
          link === undefined ? undefined : productLinkProblem(link),
        );
      }}
      field={form.field}
      error={form.fieldErrors.productUrl}
    />
  );
}

type AttributeFieldsProps = Readonly<{
  values: GarmentFormValues;
  update: UpdateValue;
  form: FieldsForm;
  link: LinkView;
  /**
  The well's preview, which the shade sampler reads a pixel out of.
  */
  preview: string | undefined;
  /**
  What the product lends where the runner left a field empty (round 43 #94).
  */
  placeholders: ProductPlaceholders;
}>;

/**
 * The attributes the category admits, then visibility, colour and §AH's
 * exact shade, which every category has.
 */
function AttributeFields({
  values,
  update,
  form,
  link,
  preview,
  placeholders,
}: AttributeFieldsProps): JSX.Element {
  const fields = fieldsForCategory(values.category);
  return (
    <fieldset className="flex flex-col gap-3 border-t border-hairline pt-4">
      <legend className="sr-only">Attributes</legend>
      {
        // fallow-ignore-next-line code-duplication -- three optional attributes rendered explicitly so the form reads as a form; the shared body is already ChoiceField
        fields.layer ? (
          <LinkedChoice
            link={link}
            name="layer"
            label={labels().layer}
            error={form.fieldErrors.layer}
            field={form.field}
            value={values.layer}
            options={layerSchema.options}
            optionLabels={layerLabels()}
            onChange={(picked) => {
              update("layer", picked);
            }}
          />
        ) : undefined
      }
      {fields.weight ? (
        <LinkedChoice
          link={link}
          name="weight"
          label={labels().weight}
          error={form.fieldErrors.weight}
          field={form.field}
          value={values.weight}
          options={weightSchema.options}
          optionLabels={WEIGHT_LABELS}
          placeholder={placeholderOf(placeholders.weight, WEIGHT_LABELS)}
          onChange={(picked) => {
            update("weight", picked);
          }}
        />
      ) : undefined}
      {fields.fabric ? (
        <LinkedChoice
          link={link}
          name="fabric"
          label={labels().fabric}
          error={form.fieldErrors.fabric}
          field={form.field}
          value={values.fabric}
          options={fabricSchema.options}
          optionLabels={FABRIC_LABELS}
          placeholder={placeholderOf(placeholders.fabric, FABRIC_LABELS)}
          onChange={(picked) => {
            update("fabric", picked);
          }}
        />
      ) : undefined}
      {fields.windResistant ? (
        <LinkedToggle
          name="windResistant"
          label="Wind resistant"
          values={values}
          update={update}
          form={form}
          link={link}
        />
      ) : undefined}
      {fields.waterResistant ? (
        <LinkedToggle
          name="waterResistant"
          label="Water resistant"
          values={values}
          update={update}
          form={form}
          link={link}
        />
      ) : undefined}
      {/* §AH: the fourth and fifth attributes, inside the group that is
          already collapsed. The tap count on the happy path does not
          move. Not gated on `fields.*` — every
          category has a colour, including the ones with no layer and no
          fabric. */}
      <ChoiceList
        name="visibilityLevel"
        legend={labels().visibilityLevel}
        layout="chips"
        options={garmentVisibilitySchema.options}
        optionLabels={visibilityLabels()}
        value={values.visibilityLevel}
        field={form.field}
        error={form.fieldErrors.visibilityLevel}
        onChange={(picked) => {
          update("visibilityLevel", picked);
        }}
      />
      <ChoiceList
        name="colorName"
        legend={labels().colorName}
        hint="Pick the nearest. A print is its main color."
        layout="chips"
        options={colorNameSchema.options}
        optionLabels={COLOR_LABELS}
        value={values.colorName}
        field={form.field}
        error={form.fieldErrors.colorName}
        onChange={(picked) => {
          update("colorName", picked);
        }}
      />
      <ExactShade values={values} update={update} preview={preview} />
    </fieldset>
  );
}

/**
 * A choice the link may fill (390.2): FROM LINK while it holds the link's
 * answer, and "Waiting for the page" in place of its empty words while
 * the page is read.
 */
function LinkedChoice<TOption extends string>({
  link,
  name,
  placeholder,
  ...choice
}: Readonly<
  Omit<ComponentProps<typeof ChoiceField<TOption>>, "name"> & {
    link: LinkView;
    name: "layer" | "weight" | "fabric";
  }
>): JSX.Element {
  return (
    <FromLink isActive={link.isActive} isTagged={link.isTagged(name)}>
      <ChoiceField
        {...choice}
        name={name}
        placeholder={link.waiting(name) ?? placeholder}
      />
    </FromLink>
  );
}

/**
A yes-or-no the link may fill (390.2): FROM LINK while it holds the link's answer.
*/
function LinkedToggle({
  name,
  label,
  values,
  update,
  form,
  link,
}: Readonly<{
  name: "windResistant" | "waterResistant";
  label: string;
  values: GarmentFormValues;
  update: UpdateValue;
  form: FieldsForm;
  link: LinkView;
}>): JSX.Element {
  return (
    <FromLink isActive={link.isActive} isTagged={link.isTagged(name)}>
      <ToggleField
        name={name}
        label={label}
        field={form.field}
        isOn={values[name] === true}
        onChange={(next) => {
          update(name, next);
        }}
      />
    </FromLink>
  );
}

/**
 * §AH's level 2: the exact shade, through the sheet. Mounted whatever the
 * colour, so the sheet's open state outlives a name being changed.
 */
function ExactShade({
  values,
  update,
  preview,
}: Readonly<{
  values: GarmentFormValues;
  update: UpdateValue;
  preview: string | undefined;
}>): JSX.Element | undefined {
  const [shadeOpen, setShadeOpen] = useState(false);
  /* §AH: "Level 2 without level 1 isn't possible — the sheet is
     reached from a chosen name." So the affordance does not exist
     until a name does, rather than existing and refusing. */
  if (values.colorName === "") return undefined;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setShadeOpen(true);
        }}
        className="target cursor-pointer self-start border-none bg-transparent p-0 text-quiet underline underline-offset-4"
      >
        <Mono step="sm">
          {/* The dot said as a comma (#1639's glyph check). */}
          <Dotted
            parts={
              values.colorHex === ""
                ? ["Exact shade"]
                : ["Exact shade", values.colorHex]
            }
          />
        </Mono>
      </button>
      <ShadeSheet
        open={shadeOpen}
        colorName={COLOR_LABELS[values.colorName]}
        value={values.colorHex}
        photoUrl={preview}
        onUse={(picked) => {
          update("colorHex", picked);
          setShadeOpen(false);
        }}
        onClear={() => {
          update("colorHex", "");
          setShadeOpen(false);
        }}
        onClose={() => {
          setShadeOpen(false);
        }}
      />
    </>
  );
}

/**
 * The estimated range, once the answers so far give one.
 */
function EstimatedRange({
  values,
  tempUnit,
}: Readonly<{
  values: GarmentFormValues;
  tempUnit: TempUnit;
}>): JSX.Element | undefined {
  const estimate = useMemo(
    () =>
      estimateTempRange({
        category: values.category,
        // Equivalent mutants on both conversions, and the same class as
        // `estimateTempRange`'s own weight guard: the estimator reads
        // `layer === "outer"` and indexes its tables by weight, so an
        // empty string and an absent value already behave identically
        // there. These exist because `GarmentFormValues` types an
        // unanswered select as `""` and `ThermalInput` types it as
        // absent — the conversion is for the compiler, not the runtime.
        // Stryker disable next-line ConditionalExpression,StringLiteral
        layer: values.layer === "" ? undefined : values.layer,
        // Stryker disable next-line ConditionalExpression,StringLiteral
        weight: values.weight === "" ? undefined : values.weight,
        windResistant: values.windResistant,
      }),
    [values.category, values.layer, values.weight, values.windResistant],
  );
  const range =
    estimate === undefined ? undefined : worksAtForms(estimate, tempUnit);
  if (!range) return undefined;
  return (
    <p className="text-small text-quiet">
      Estimated
      {/* Said what is estimated, in C's name for the range (#1128,
          owner, 2026-12-03); drawn as the board draws it. */}
      <span className="sr-only"> works at,</span>{" "}
      <Bracketed className="text-dialed-text">
        <Spoken {...range} />
      </Bracketed>
    </p>
  );
}

/**
 * The photo's alt before a name is typed (owner, 2026-12-03, #1125): the
 * alt is what Replace and Remove are described by, so it is never empty.
 */
function unnamedPhotoAlt() {
  return "Your photo";
}

/**
 * The well, and the band under it for Edit's Remove.
 *
 * Round 22, item 17: the well is the last thing before the save —
 * identity, Size, Colorway, photo, Add to closet. The product-link field
 * that sat here is gone for v1 (AC2b: a field that can only say "pending"
 * is a promise the build can't keep); F2a/F2b return with enrichment. A
 * stored link still round-trips untouched, because the value rides in the
 * form state the field no longer draws.
 */
function PhotoField({
  well,
  name,
}: Readonly<{ well: HeldGarmentPhoto; name: string }>): JSX.Element {
  const { preview, removal } = well;
  return (
    <>
      <FileWell
        part="photo-well"
        copy={GARMENT_PHOTO_COPY}
        pending={well.pending}
        inputRef={well.wellRef}
        accept={photoAcceptAttribute}
        preview={
          preview === undefined
            ? undefined
            : { src: preview, alt: name.trim() || unnamedPhotoAlt() }
        }
        onRemove={well.remove}
        onFiles={well.onFiles}
      />
      {well.keptBand}
      <ControlFailureBand
        failure={removal.failure}
        onRetry={removal.retry}
        retryRef={removal.retryRef}
      />
    </>
  );
}

/**
 * F's frame: its column alone (Edit), or DS1's split at the desk with the
 * one rail card beside it when the runner's closet is handed in (round 26
 * #10) — which follows the category and the name as they are typed.
 */
function FormFrame({
  isInSheet,
  nearby,
  edited,
  values,
  type,
  tempUnit,
  children,
}: Readonly<{
  isInSheet: boolean;
  nearby: ClosetNearby | undefined;
  edited: GarmentRail["edited"];
  tempUnit: TempUnit;
  values: GarmentFormValues;
  /**
  The picked type, when one is: the card then lists its pieces first.
  */
  type: GarmentType | undefined;
  children: ReactNode;
}>): JSX.Element {
  if (isInSheet) {
    return (
      <div data-part="primary" className={sheetColumn()}>
        {children}
      </div>
    );
  }
  if (nearby === undefined) {
    return (
      <div data-part="primary" className={primaryColumn()}>
        {children}
      </div>
    );
  }
  // Filed as the save will file it (Round 56 · 248): the layer counts
  // only where the category has one, and an unanswered layer is none.
  const group = uiGroupFor(
    values.category,
    hasGarmentAttribute(values.category, "layer")
      ? layerSchema.safeParse(values.layer).data
      : undefined,
  );
  return (
    <div data-part="page" className={pageSplit()}>
      <div data-part="primary" className={primaryColumn()}>
        {children}
      </div>
      <div data-part="rail" className={railClass()}>
        <AlreadyInCloset
          category={values.category}
          type={type}
          group={group}
          pieces={nearby[group]}
          edited={edited}
          typed={{ brand: values.brand, name: values.name }}
          tempUnit={tempUnit}
        />
      </div>
    </div>
  );
}

/**
 * F's one heading, whichever view (Accessibility Contract rule 04): the
 * page's own while there is a form, and on the paste before it (390.1);
 * once the garment is saved, the piece's name in its own case under
 * `SAVED TO CLOSET · {CATEGORY}`, and its type when one was picked
 * (`· TOP · HALF-ZIP`, round 26 #4).
 */
export function FormHeading({
  heading,
  isInSheet,
  saved,
  savedType,
}: Readonly<{
  heading: string;
  /**
  In a sheet, the sheet's title is the heading while there is a form.
  */
  isInSheet: boolean;
  saved?: GarmentFormValues | undefined;
  savedType?: GarmentType | undefined;
}>): JSX.Element | undefined {
  if (isInSheet && saved === undefined) return undefined;
  // One `<h1>` in the source as well as on the screen, which is what the
  // one-heading check reads; the saved name keeps its own case.
  return (
    <div className="flex flex-col gap-1">
      {saved === undefined ? undefined : (
        // Ink, not the dialed hue (round 28 #13): a save is not a verdict.
        <Mono step="xs" className="text-ink">
          <GarmentWords
            drawn={`Saved to closet · ${kindLabel(saved.category, savedType)}`}
          />
        </Mono>
      )}
      <h1
        data-state={saved === undefined ? undefined : "saved"}
        // Round 55 · 190: sentence case at TYPE.title, as the closet, the
        // piece and the saved state are; tokens.js allows capitals only
        // on the display step and MONO.xs/sm.
        className="m-0 font-display text-title"
      >
        {saved === undefined
          ? heading
          : garmentLabel({
              name: saved.name,
              brand: saved.brand,
              // A piece saved with no brand is called by its name alone.
              isGeneric: saved.brand === "",
            })}
      </h1>
    </div>
  );
}

/**
 * Round 26 #4, "F Photo failed": the garment is saved, so the fields have
 * gone — F is the saved garment's page now, not a form to submit twice.
 * Under `SAVED TO CLOSET` and the piece's name (the page's one heading):
 * the empty well, the band under it, and **Done**, to the garment (Y).
 */
function SavedPhotoRefused({
  children,
  onDone,
}: Readonly<{
  /**
  The empty well, W3's step, and the band under them.
  */
  children: ReactNode;
  onDone: () => void;
}>): JSX.Element {
  return (
    <div data-part="saved" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">{children}</div>
      <button type="button" onClick={onDone} className={`target ${INK_PILL}`}>
        Done
      </button>
    </div>
  );
}
