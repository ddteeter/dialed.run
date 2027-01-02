import { Link, useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { JSX, ReactNode } from "react";

import type {
  DistanceUnit,
  GarmentVisibility,
  Units,
} from "../../../lib/contracts";
import { coverageOfVerdicts } from "../../../lib/contracts";
import { useLeaveChanged } from "../../../lib/browser/use-leave-changed";
import { photoAcceptAttribute } from "../../../lib/photo-constraints";
import { mileageForms, worksAtForms } from "../../../lib/contracts/measures";
import {
  Bracketed,
  COLUMN,
  ControlFailureBand,
  Dot,
  Dotted,
  FileWell,
  FormStatus,
  GarmentWords,
  inFlight,
  Mono,
  PendingLabel,
  PhoneBell,
  PHOTO_STILL_ON,
  SECONDARY_PILL,
  Spoken,
  useControlAction,
  useKeyPerFile,
  usePhotoPick,
} from "../../../ui";
import type { PhotoStep } from "../../../ui";
import { ProductLink } from "../../../ui/ProductLink";
import { garmentLabel } from "../../../lib/garment-label";
import { isPhotoBeingChecked, storedPhotoOf } from "../photo-url";
import { whileFresh } from "../../../lib/seen-revision";
import { runsLabel } from "../../../lib/runs-label";
import { retiredLabel } from "../retired-label";
import { kindLabel, typeOf } from "../type-labels";
import { CompositionBlock, hasComposition } from "./Composition";
import { CorrectionSheet, type CorrectionSheetProps } from "./CorrectionSheet";
import { BackToCloset } from "./BackToCloset";
import { DeleteWithRuns, type BandCount } from "./DeleteWithRuns";
import { GarmentConfirm, type ConfirmKind } from "./GarmentConfirm";
import type { RemoveGarmentPhoto, UploadGarmentPhoto } from "./photo-writes";
import { garmentPhotoCopy } from "./photo-pick";
import type { LinkOutcome } from "../garment-link";
import type { getItemDetailWithPairs } from "../ops/reads";
import type { EffectiveAttributes, WardrobeItemRow } from "../service";

type Detail = Awaited<ReturnType<typeof getItemDetailWithPairs>>;

/**
 * No band count handed in reads as a count that failed: the delete sheet
 * leaves the row out.
 */
async function noBandCount(): Promise<undefined> {
  // Nothing to count.
}

/**
 * The deleted piece's name, for the closet's "{name} deleted." **History
 * state, never the URL**: a search param would let any link put free text on
 * a runner's screen.
 */
declare module "@tanstack/react-router" {
  interface HistoryState {
    deletedGarment?: string;
  }
}

const VISIBILITY_WORDS = {
  reflective: "reflective trim",
  hi_viz: "hi-viz",
} as const satisfies Record<Exclude<GarmentVisibility, "plain">, string>;

/**
 * Not `WEIGHT_LABELS`: beside the composition, "mid" alone says nothing to a
 * reader or a screen reader.
 */
const WEIGHT_WORDS = {
  light: "lightweight",
  mid: "midweight",
  heavy: "heavyweight",
} as const satisfies Record<NonNullable<EffectiveAttributes["weight"]>, string>;

/**
 * One of the words beside §AG's composition, and whether the product lent
 * it: the runner left that field empty and the shop's page filled it
 * (round 43 #94). A lent word is drawn in --quiet, the runner's in ink.
 */
interface AttributeWord {
  readonly word: string;
  readonly isLent: boolean;
}

/**
 * The words beside §AG's composition ("82% merino, 18% nylon · midweight").
 * `plain` is stored but not shown, since it says nothing here, and
 * visibility is never lent by the product.
 */
function attributeWords(
  effective: EffectiveAttributes,
  item: WardrobeItemRow,
): AttributeWord[] {
  const words: AttributeWord[] = [];
  if (effective.weight) {
    words.push({
      word: WEIGHT_WORDS[effective.weight],
      isLent: item.weight === null,
    });
  }
  if (effective.fabric) {
    words.push({ word: effective.fabric, isLent: item.fabric === null });
  }
  if (effective.windResistant) {
    words.push({ word: "wind resistant", isLent: item.windResistant === null });
  }
  if (effective.waterResistant) {
    words.push({
      word: "water resistant",
      isLent: item.waterResistant === null,
    });
  }
  if (item.visibilityLevel && item.visibilityLevel !== "plain") {
    words.push({ word: VISIBILITY_WORDS[item.visibilityLevel], isLent: false });
  }
  return words;
}

/**
 * The site a line names, kept in its own case inside an uppercase line:
 * a domain is data, and `JANJI.COM` is not how it is written. A source
 * that was denied is "the page" (design 163), which is a word and shouts
 * with the rest.
 */
function Site({ domain }: Readonly<{ domain: string | undefined }>) {
  return domain === undefined ? (
    "the page"
  ) : (
    <span className="normal-case">{domain}</span>
  );
}

/**
 * Where lent values are heard as coming from: the site, or the maker's page
 * when there is none to name.
 */
function sourceSaid(source = "the maker's page"): string {
  return source;
}

/**
 * Round 43 #94's one line under the link: what enrichment made of it, as
 * a bracketed statement and, where the round gives one, a clause after.
 * `hasLentWords` keeps "gray details are from the page" to when there are
 * grey values to speak of.
 */
function outcomeParts(
  outcome: LinkOutcome,
  hasLentWords: boolean,
): { statement: ReactNode; clause: ReactNode } {
  switch (outcome.kind) {
    case "found": {
      return {
        statement: (
          <>
            Specs from <Site domain={outcome.source} />
          </>
        ),
        // Drawn naming the grey, said without it: a listener cannot see grey.
        clause: hasLentWords ? (
          <Spoken
            shown="Gray details are from the page"
            said={`Some details are from ${sourceSaid(outcome.source)}`}
          />
        ) : undefined,
      };
    }
    case "nothing": {
      return {
        statement: (
          <>
            No specs on <Site domain={outcome.source} />
          </>
        ),
        clause: undefined,
      };
    }
    case "unread": {
      return {
        statement: (
          <>
            Couldn&apos;t read <Site domain={outcome.source} />
          </>
        ),
        clause: outcome.isRetrying ? "Trying again today" : undefined,
      };
    }
    case "mismatch": {
      return {
        statement: "Page doesn't match this piece",
        clause: "Check the link",
      };
    }
    case "reading": {
      return {
        statement: "Reading the page",
        clause: "Usually under a minute",
      };
    }
    case "noIdentity": {
      return { statement: "Not read", clause: "Add a brand and model" };
    }
    case "unconfirmed": {
      return {
        statement: "Not read yet",
        clause: "Confirm your email to read it",
      };
    }
    case "noProduct": {
      return { statement: "Not read", clause: undefined };
    }
  }
}

/**
 * Round 43 #95: under the name, the shop's page as `ProductLink`, "Shop
 * page" with its domain beside it, and #94's outcome line beneath. A link
 * closet's one read will not show — denied, or not https — is no link
 * and no line here. Changed or removed through Edit only.
 */
function ShopPage({
  detail,
}: Readonly<{ detail: Detail }>): JSX.Element | undefined {
  const { link, outcome } = detail.linkDetail;
  if (link === undefined) return undefined;
  const hasLentWords = attributeWords(detail.effective, detail.item).some(
    (word) => word.isLent,
  );
  const parts =
    outcome === undefined ? undefined : outcomeParts(outcome, hasLentWords);
  return (
    <div data-part="shop-page" className="flex flex-col gap-1">
      <ProductLink url={link} garmentId={detail.item.id} label="Shop page" />
      {parts === undefined ? undefined : (
        <p className="m-0 text-quiet">
          <Bracketed step="xs">{parts.statement}</Bracketed>
          {parts.clause === undefined ? undefined : (
            <Mono step="xs">
              {/* The dot is drawn, the comma said (#1639 A10). */}
              <Dot />
              {parts.clause}
            </Mono>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Z2a's identity kicker: `TOP · HALF-ZIP · M`, and the two tags a piece can
 * wear, both in ink: `[RETIRED SEP 12]`, dated in the runner's home zone
 * (`retiredLabel`), and `[GENERIC]`, a piece with no product linked.
 */
function IdentityKicker({
  item,
  isGeneric,
  homeZone,
  now,
}: Readonly<{
  item: WardrobeItemRow;
  isGeneric: boolean;
  homeZone: string | undefined;
  now: number;
}>): JSX.Element {
  const words = [
    kindLabel(item.category, typeOf(item.category, item.type)),
    item.size,
  ]
    .filter((word) => word !== null && word !== "")
    .join(" · ");
  return (
    <p className="m-0 text-muted">
      <Mono step="xs">
        <GarmentWords drawn={words} />
      </Mono>
      {isGeneric ? (
        <>
          <Mono step="xs">
            <Dot />
          </Mono>
          <Bracketed step="xs" className="font-semibold text-ink">
            Generic
          </Bracketed>
        </>
      ) : undefined}
      {item.retired ? (
        <>
          <Mono step="xs">
            <Dot />
          </Mono>
          <Bracketed step="xs" className="font-semibold text-ink">
            {retiredLabel(item.retiredAt, homeZone, now)}
          </Bracketed>
        </>
      ) : undefined}
    </p>
  );
}

/**
 * The colourway line under the name. The square is the exact shade the
 * runner chose, data and not a control, so it is absent, never guessed, when
 * there is none.
 */
function Colorway({
  item,
}: Readonly<{ item: WardrobeItemRow }>): JSX.Element | undefined {
  const words = [item.colorName, item.color].filter(
    (word): word is string => word !== null && word !== "",
  );
  if (words.length === 0) return undefined;
  return (
    <p className="m-0 flex items-center gap-2 text-quiet">
      {item.colorHex === null ? undefined : (
        <span
          data-content=""
          aria-hidden="true"
          // Round 55 · 191c: a --hairline-2 edge in both themes, because
          // --hairline doesn't separate navy from ink.
          className="size-3 shrink-0 border border-hairline-2"
          style={{ backgroundColor: item.colorHex }}
        />
      )}
      <Mono step="xs">
        <Dotted parts={words} />
      </Mono>
    </p>
  );
}

/**
A piece never worn has no performance row; it reads as nothing yet.
*/
const NEVER_WORN = {
  runCount: 0,
  verdictCount: 0,
  dialedCount: 0,
  mileageM: 0,
};

function summaryOf(detail: Detail): typeof NEVER_WORN {
  return detail.performance?.summary ?? NEVER_WORN;
}

/**
 * The stats' record (C-17, N1-06): the mileage in the runner's own unit,
 * to the whole unit and only once that is not 0, as the closet's tile
 * prints it, then how often the piece was dialed. A piece with
 * neither says so as the tile does: "No runs yet", or "No verdict yet"
 * once it has run.
 */
function RecordLine({
  summary,
  distanceUnit,
}: Readonly<{
  summary: typeof NEVER_WORN;
  distanceUnit: DistanceUnit;
}>): JSX.Element {
  const verdicts = summary.verdictCount;
  const dialed = String(summary.dialedCount);
  // "412 mi logged" drawn, "412 miles logged" said (#1581).
  const logged = mileageForms(summary.mileageM, distanceUnit);
  if (logged === undefined && verdicts === 0) {
    return <>{summary.runCount === 0 ? "No runs yet" : "No verdict yet"}</>;
  }
  return (
    <>
      {logged === undefined ? undefined : (
        <Spoken
          shown={`${logged.shown} logged`}
          said={`${logged.said} logged`}
        />
      )}
      {/* "3/5" is spoken "three slash five": the eye gets the ratio,
          a screen reader the sentence. */}
      {verdicts > 0 ? (
        <>
          {/* The dot is drawn, the comma said (#1639 A10). */}
          {logged === undefined ? undefined : <Dot />}
          <span aria-hidden="true">{`${dialed}/${String(verdicts)} dialed`}</span>
          <span className="sr-only">{`${dialed} of ${runsLabel(verdicts)} dialed`}</span>
        </>
      ) : undefined}
    </>
  );
}

/**
 * Stats, then the works-at band, in the past tense once retired. They share
 * a row at width.
 */
function Stats({
  detail,
  units,
}: Readonly<{ detail: Detail; units: Units }>): JSX.Element {
  const { item, tempRange } = detail;
  const range =
    tempRange === undefined ? undefined : worksAtForms(tempRange, units.temp);
  const summary = summaryOf(detail);
  return (
    <div
      data-part="stats"
      className="flex flex-col gap-1 border-y border-hairline py-3 wide:flex-row wide:items-baseline wide:gap-6"
    >
      <Mono step="md">
        <RecordLine summary={summary} distanceUnit={units.distance} />
      </Mono>
      {range ? (
        <p className="m-0 text-dialed-text">
          <Mono>{item.retired ? "Worked at " : "Works at "}</Mono>
          <Bracketed>
            <Spoken {...range} />
          </Bracketed>
        </p>
      ) : (
        <UntestedTag verdictCount={summary.verdictCount} />
      )}
    </div>
  );
}

/**
 * `[UNTESTED]` keeps only the rail's meaning, no verdicts (R55·189): a
 * shoe judged seventeen times with no range is not untested (N1-04).
 */
function UntestedTag({
  verdictCount,
}: Readonly<{ verdictCount: number }>): JSX.Element | undefined {
  if (coverageOfVerdicts(verdictCount) !== "unknown") return;
  return (
    <p className="m-0 text-muted">
      <Bracketed>Untested</Bracketed>
    </p>
  );
}

/**
 * Round 22: *"Pairs with lists up to three, by co-dialed count, and is
 * absent under 3 runs"* — the service decides which; this draws them.
 * A retired piece has none: *"Pairs with goes (it's a suggestion)."*
 */
function PairsWith({
  detail,
}: Readonly<{ detail: Detail }>): JSX.Element | undefined {
  if (detail.item.retired || detail.pairedItems.length === 0) return undefined;
  return (
    <section data-part="pairs-with" className="flex flex-col gap-2">
      <h2 className="m-0 text-muted">
        <Mono step="xs">
          <Dotted parts={["Pairs with", "when dialed"]} />
        </Mono>
      </h2>
      <ul role="list" className="m-0 flex list-none flex-wrap gap-2 p-0">
        {detail.pairedItems.map((pair) => (
          <li
            key={pair.item.id}
            className="rounded-pill border border-ink px-3 py-1"
          >
            {/* The count bare: the heading says what it counts. */}
            <Mono step="xs">
              <GarmentWords drawn={pair.item.name} />
              <Dot />
              {String(pair.count)}
            </Mono>
          </li>
        ))}
      </ul>
    </section>
  );
}

type GarmentDetailProps = Readonly<{
  detail: Detail;
  /**
  The runner's units: temperature for the works-at range, distance for the
  mileage, as the closet's tile has them.
  */
  units: Units;
  /**
  The loader's clock: a date retired in another year shows its year.
  */
  now: number;
  retire: (input: { data: { itemId: string } }) => Promise<unknown>;
  unretire: (input: { data: { itemId: string } }) => Promise<unknown>;
  remove: (input: { data: { itemId: string } }) => Promise<unknown>;
  uploadPhoto: UploadGarmentPhoto;
  removePhoto: RemoveGarmentPhoto;
  /**
   * W3's blur, composed by the route: a garment photo can hold a face too.
   */
  renderPhotoStep: PhotoStep;
  /**
   * R-69's "being checked" band (round 27 #21), composed by the route
   * because its copy is safety's and this module may not import it. Shown
   * under the photo while `isPhotoBeingChecked` says so.
   */
  photoChecking?: ReactNode;
  /**
   * Feed's count of the 5 °C bands the piece has a verdicted run in, for
   * round 26's "Its record in {b} bands" — handed over by the route and
   * asked only when the delete sheet opens, so the page never waits on
   * it or fails with it.
   */
  bandCount?: BandCount | undefined;
  /**
   * §AG's WRONG? sheet (D-163, R48·129): its two server functions, handed
   * in by the route. Absent, the piece offers no correction.
   */
  correction?: CorrectionActions | undefined;
}>;

/**
 * The photo well's actions: Replace (through W3's step) and Remove, with
 * the field failure a refused file leaves and the status sentences the
 * three of them say.
 */
function usePhotoActions({
  itemId,
  uploadPhoto,
  removePhoto,
  renderPhotoStep,
}: Pick<GarmentDetailProps, "uploadPhoto" | "removePhoto" | "renderPhotoStep"> &
  Readonly<{ itemId: string }>) {
  const router = useRouter();
  const keyFor = useKeyPerFile();
  const [photoError, setPhotoError] = useState<string | undefined>();
  const [status, setStatus] = useState("");

  /**
   * A replacement photo, once the bytes are the ones to send. A wrong type
   * or size comes back as a field failure on the well (the fix is another
   * file); a dropped connection throws, and lands on the band under it.
   */
  const upload = useControlAction({
    action: async (file: File) => {
      setPhotoError(undefined);
      const formData = new FormData();
      formData.set("itemId", itemId);
      // One key a file (#1407): Try again resends it.
      formData.set("idempotencyKey", keyFor(file));
      formData.set("photo", file);
      const result = await uploadPhoto({ data: formData });
      if (!result.ok) {
        setPhotoError(result.error);
        return;
      }
      await router.invalidate();
    },
    kicker: "Nothing saved",
  });

  const removal = useControlAction({
    // Held to the photo shown (#1407): one replaced since is refused, and
    // the page is read again so the next Remove holds what it shows.
    action: async (photoKey: string) => {
      await whileFresh(
        () => removePhoto({ data: { itemId, photoKey } }),
        () => void router.invalidate(),
      );
      await router.invalidate();
    },
    kicker: PHOTO_STILL_ON,
  });

  const photo = usePhotoPick({
    renderPhotoStep,
    onReady: (file) => {
      void upload.run(file);
    },
  });

  return {
    upload,
    removal,
    photo,
    photoError,
    status: status || upload.status || removal.status,
    step: photo.step(setStatus),
  };
}

/**
 * Retire, Unretire and Delete, and which of the confirm sheets is open.
 */
function useGarmentLifecycle({
  itemId,
  name,
  retire,
  unretire,
  remove,
}: Pick<GarmentDetailProps, "retire" | "unretire" | "remove"> &
  Readonly<{ itemId: string; name: string }>) {
  const leaveChanged = useLeaveChanged();
  const router = useRouter();
  const [confirming, setConfirming] = useState<ConfirmKind | undefined>();

  const bringBack = useControlAction({
    action: async () => {
      await unretire({ data: { itemId } });
      await router.invalidate();
    },
    kicker: "Still retired",
  });

  /**
   * Land on the closet with retired pieces shown: the grid hides them by
   * default, so the piece would look deleted.
   */
  async function toClosetWithRetired(): Promise<void> {
    await leaveChanged({ to: "/closet", search: { retired: true } });
  }

  /**
   * One action per sheet, never one shared: a failed Retire would show in the
   * delete sheet, and its Try again would retire.
   */
  const retiring = useControlAction({
    action: async () => {
      await retire({ data: { itemId } });
      await toClosetWithRetired();
    },
    kicker: "Not retired",
  });

  const deleting = useControlAction({
    action: async () => {
      await remove({ data: { itemId } });
      await leaveChanged({ to: "/closet", state: { deletedGarment: name } });
    },
    kicker: "Not deleted",
  });

  return {
    confirming,
    setConfirming,
    bringBack,
    retiring,
    deleting,
    status: bringBack.status || retiring.status || deleting.status,
  };
}

/**
 * The photo, when there is one: the well is the photo, Replace and Remove
 * act on it, and their failures sit under it.
 */
function GarmentPhoto({
  item,
  label,
  photo,
  photoChecking,
}: Readonly<{
  item: WardrobeItemRow;
  label: string;
  photo: ReturnType<typeof usePhotoActions>;
  photoChecking: ReactNode;
}>): JSX.Element | undefined {
  const stored = storedPhotoOf(item);
  const { upload, removal } = photo;
  if (stored === undefined) return undefined;
  return (
    <div className="flex flex-col gap-2">
      <FileWell
        part="photo-well"
        copy={garmentPhotoCopy()}
        pending={upload.pending || photo.photo.stepping}
        inputRef={photo.photo.wellRef}
        accept={photoAcceptAttribute()}
        error={photo.photoError}
        preview={{ src: stored.url, alt: label }}
        onRemove={() => {
          void removal.run(stored.photoKey);
        }}
        onFiles={(files) => {
          // Equivalent mutant on the optional index: a `change` from a
          // file input always carries a `FileList`, empty when the
          // picker was dismissed. The `?.` is the compiler's, because
          // the DOM types the property as nullable for inputs that are
          // not files at all.
          // Stryker disable next-line OptionalChaining
          const file = files?.[0];
          if (file) photo.photo.pick(file);
        }}
      />
      <ControlFailureBand
        failure={upload.failure}
        onRetry={upload.retry}
        retryRef={upload.retryRef}
      />
      <ControlFailureBand
        failure={removal.failure}
        onRetry={removal.retry}
        retryRef={removal.retryRef}
      />
      {photo.step}
      {isPhotoBeingChecked(item) ? photoChecking : undefined}
    </div>
  );
}

export type CorrectionActions = Pick<
  CorrectionSheetProps,
  "loadContext" | "fileCorrection"
>;

/**
 * §AG's composition and the words beside it; empty, the block hides
 * unless the piece is a shared product, which keeps WRONG? › (R-74).
 */
function CompositionSection({
  detail,
  correction,
  labelId,
}: Readonly<{
  detail: Detail;
  correction: CorrectionActions | undefined;
  /**
  The page's h1, the piece's name, which describes WRONG? (#1125).
  */
  labelId: string;
}>): JSX.Element | undefined {
  const { item, composition } = detail;
  const words = attributeWords(detail.effective, item);
  const lentFrom = `, from ${sourceSaid(detail.linkDetail.specSource)}`;
  const wrong =
    correction === undefined || item.productId === null ? undefined : (
      <WrongLink
        labelId={labelId}
        subject={{
          productId: item.productId,
          garmentId: item.id,
          category: item.category,
        }}
        actions={correction}
      />
    );
  const block =
    composition === undefined || !hasComposition(composition) ? undefined : (
      <CompositionBlock
        composition={{
          verbatim: composition.verbatim,
          parts: composition.parts,
          brand: item.brand ?? undefined,
        }}
        source={detail.linkDetail.specSource}
        wrong={wrong}
      />
    );
  // Nothing to show is no section at all, so the actions' rule can tell
  // it follows the stats' directly (C-06).
  if (block === undefined && wrong === undefined && words.length === 0) return;
  return (
    <div data-part="composition" className="flex flex-col gap-2">
      {/* `brand` is the garment's, what the runner sees on the label in hand;
          with none there is no "as labelled by" line. */}
      {block ?? (
        // Alone, WRONG? sits at the left like everything else on the page,
        // not stretched across the column with its text centred (C-05).
        <div data-part="wrong-alone" className="flex">
          {wrong}
        </div>
      )}
      {/* A step further from the credit than the credit is from what it
          credits, so the credit reads as the composition's, not as this
          line's heading (N1-10). */}
      {words.length > 0 ? (
        <p data-part="words" className="m-0 mt-2 text-body">
          {words.map(({ word, isLent }, index) => (
            <span key={word}>
              {/* The dot is drawn, the comma said (#1639 A10). */}
              {index > 0 ? <Dot /> : undefined}
              <span className={isLent ? "text-quiet" : "text-ink"}>
                {word}
                {/* Grey is not the only channel (#1118): a lent word is
                    heard with where it came from (owner, 2026-12-03). */}
                {isLent ? (
                  <span className="sr-only">{lentFrom}</span>
                ) : undefined}
              </span>
            </span>
          ))}
        </p>
      ) : undefined}
    </div>
  );
}

/**
 * `WRONG? ›` and the sheet it opens. A fresh sheet each time it opens, so
 * a sent one's receipt is not what the next press finds.
 */
function WrongLink({
  labelId,
  subject,
  actions,
}: Readonly<{
  labelId: string;
  subject: CorrectionSheetProps["subject"];
  actions: CorrectionActions;
}>): JSX.Element {
  const [opened, setOpened] = useState(0);
  const isOpen = opened > 0;
  return (
    <>
      <button
        type="button"
        data-part="wrong"
        // Described by the piece, as Edit, Retire and Delete are (#1125):
        // alone after Works at, the bare word sounded like a challenge to
        // the range.
        aria-describedby={labelId}
        // Named for what it does, "Wrong?" still first (#1635 A14, owner,
        // 2026-12-08), and heard as opening a sheet.
        aria-label="Wrong? Suggest a correction"
        aria-haspopup="dialog"
        onClick={() => {
          setOpened((count) => count + 1);
        }}
        // A full 44 target, pulled back so the "As labeled by" line stays
        // tight under the composition.
        className="target -my-3.5 cursor-pointer border-none bg-transparent p-0 text-ink"
      >
        <Mono step="xs">
          Wrong? <span aria-hidden="true">›</span>
        </Mono>
      </button>
      {isOpen ? (
        <CorrectionSheet
          key={opened}
          open
          onClose={() => {
            setOpened(0);
          }}
          subject={subject}
          {...actions}
        />
      ) : undefined}
    </>
  );
}

/**
 * The confirm sheets. Round 26 #3: a piece with runs is asked whether to
 * retire it instead, in its own sheet; round 22's plain confirm stays for
 * one with none.
 */
function ConfirmSheets({
  item,
  runCount,
  bandCount,
  lifecycle,
}: Readonly<{
  item: WardrobeItemRow;
  runCount: number;
  bandCount: BandCount;
  lifecycle: ReturnType<typeof useGarmentLifecycle>;
}>): JSX.Element {
  const { confirming, setConfirming, retiring, deleting } = lifecycle;
  const isDeletingWorn = confirming === "delete" && runCount > 0;
  return (
    <>
      <GarmentConfirm
        kind={isDeletingWorn ? undefined : confirming}
        name={item.name}
        runCount={runCount}
        action={confirming === "delete" ? deleting : retiring}
        onClose={() => {
          setConfirming(undefined);
        }}
      />
      {runCount > 0 ? (
        <DeleteWithRuns
          open={isDeletingWorn}
          itemId={item.id}
          name={item.name}
          runCount={runCount}
          countBands={bandCount}
          retire={item.retired ? undefined : retiring}
          remove={deleting}
          onClose={() => {
            setConfirming(undefined);
          }}
        />
      ) : undefined}
    </>
  );
}

/**
 * One garment, in full. The order is fixed and an empty section is absent.
 * Every action is secondary, because nothing here is the day's task.
 *
 * No photo means no well: adding one is Edit's job. Unretire needs no
 * confirm, because the tag going is the whole confirmation.
 */
export function GarmentDetail({
  detail,
  retire,
  unretire,
  remove,
  uploadPhoto,
  removePhoto,
  renderPhotoStep,
  photoChecking,
  bandCount = noBandCount,
  units,
  now,
  correction,
}: GarmentDetailProps) {
  const { item, isGeneric } = detail;
  const itemId = item.id;
  const { runCount } = summaryOf(detail);
  // Same name for the heading and the photo's accessible name.
  const label = garmentLabel({ name: item.name, brand: item.brand, isGeneric });
  // Every action is described by the h1, the piece it acts on, for a
  // screen reader that lands on it alone; its name stays its visible word
  // (D-187).
  const labelId = useId();
  const photo = usePhotoActions({
    itemId,
    uploadPhoto,
    removePhoto,
    renderPhotoStep,
  });
  const lifecycle = useGarmentLifecycle({
    itemId,
    name: item.name,
    retire,
    unretire,
    remove,
  });
  const { bringBack, setConfirming } = lifecycle;

  return (
    <div className={`${COLUMN} flex flex-col gap-5 px-4 py-8 wide:px-0`}>
      <FormStatus>{photo.status || lifecycle.status}</FormStatus>

      <div data-part="identity" className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <BackToCloset />
          <PhoneBell />
        </div>
        <IdentityKicker
          item={item}
          isGeneric={isGeneric}
          homeZone={detail.homeZone}
          now={now}
        />
        <h1 id={labelId} className="m-0 font-display text-title">
          {label}
        </h1>
        <ShopPage detail={detail} />
        <Colorway item={item} />
      </div>

      <GarmentPhoto
        item={item}
        label={label}
        photo={photo}
        photoChecking={photoChecking}
      />

      <Stats detail={detail} units={units} />

      <CompositionSection
        detail={detail}
        correction={correction}
        labelId={labelId}
      />

      <PairsWith detail={detail} />

      <div
        data-part="actions"
        // Below wide the actions start with a rule, unless they follow the
        // stats directly, whose own rule is already there: two hairlines
        // 20px apart read as a double border (C-06, N1-08).
        className="flex items-center gap-2 border-t border-hairline pt-4 wide:border-t-0 wide:pt-0 [[data-part=stats]+&]:border-t-0 [[data-part=stats]+&]:pt-0"
      >
        {/* Retired, Edit goes — *"you don't edit a retired piece;
            unretire first"* — and Unretire takes Retire's place. */}
        {item.retired ? (
          <button
            type="button"
            {...inFlight(bringBack.pending)}
            aria-describedby={labelId}
            onClick={() => {
              void bringBack.run();
            }}
            className={`target ${SECONDARY_PILL} no-underline`}
          >
            <PendingLabel
              label="Unretire"
              pendingLabel="Unretiring"
              pending={bringBack.pending}
            />
          </button>
        ) : (
          <>
            <Link
              to="/closet/edit/$itemId"
              params={{ itemId }}
              aria-describedby={labelId}
              className={`target ${SECONDARY_PILL} no-underline`}
            >
              Edit
            </Link>
            <button
              type="button"
              aria-describedby={labelId}
              onClick={() => {
                setConfirming("retire");
              }}
              className={`target ${SECONDARY_PILL} no-underline`}
            >
              Retire
            </button>
          </>
        )}
        {/* Always offered, and a text link beside the pills: Retire is the
            recommended action. */}
        <button
          type="button"
          aria-describedby={labelId}
          onClick={() => {
            setConfirming("delete");
          }}
          className="target ml-auto shrink-0 cursor-pointer border-none bg-transparent px-1 text-body text-quiet underline underline-offset-4"
        >
          Delete
        </button>
      </div>
      <ControlFailureBand
        failure={bringBack.failure}
        onRetry={bringBack.retry}
        retryRef={bringBack.retryRef}
      />

      <ConfirmSheets
        item={item}
        runCount={runCount}
        bandCount={bandCount}
        lifecycle={lifecycle}
      />
    </div>
  );
}
