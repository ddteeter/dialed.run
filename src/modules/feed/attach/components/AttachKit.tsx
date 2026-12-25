import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { JSX } from "react";
import { useEffect, useId, useRef, useState } from "react";

import type { Units } from "../../../../lib/contracts";
import { runDayOf } from "../../../../lib/dates";
import { newUlid } from "../../../../lib/ids";
import { nowSeconds } from "../../../../lib/now";
import { measuredLine } from "../../../../lib/contracts/measures";
import {
  maxPhotosPerEntry,
  photoAcceptAttribute,
  photoProblem,
} from "../../../../lib/photo-constraints";
import {
  bandFloorC,
  precipClassOf,
} from "../../../../lib/contracts/temperature";
import { toggledIn } from "../../../../lib/toggled-in";
import {
  INK_HOVER_CLASS,
  ACTION_PRIMARY,
  ControlFailureBand,
  DeskSplit,
  Drawn,
  FlowStep,
  FormStatus,
  GarminAttribution,
  inFlight,
  LOG_FLOW,
  Mono,
  PendingLabel,
  PhoneBell,
  PhotoRow,
  ScopedQueries,
  Spoken,
  useControlAction,
  usePhotoPick,
  WeatherAttribution,
} from "../../../../ui";
import type { PhotoStep } from "../../../../ui";
import type { AttachContext } from "../attach-context";
import { weatherPollMs } from "../weather-wait";
import type { BandRun } from "../../entries/band-runs";
import { BackToRun } from "./BackToRun";
import { EmptyCloset } from "./EmptyCloset";
import type { RenderAddPiece } from "./EmptyCloset";
import { BandRunsCard } from "../../entries/components/BandRunsCard";
import { photoRefused, photosNotSent } from "../../attach-rules";
import type { UiGroup } from "../../groups";
import type { PrefillCandidate } from "../prefill";
import { isProvidersReading } from "../../conditions/strip";
import {
  KitChooser,
  KitPage,
  conditionsWords,
  midSentence,
  useKitChoice,
} from "./KitPicker";
import { PushBack, PushFrame } from "./PushPage";
import { ThisRunCard } from "./ThisRunCard";

/**
 * Attach the kit (screen A2), built to round 22's two frames and round
 * 20's rules.
 *
 * **Only most-likely waits.** *"The picker, the photo row and the button
 * are A2 at rest, from the first frame"* — the closet comes with the route,
 * and the suggestion is the one thing fetched after it, because it is the
 * one read that scans the runner's history. It used to hide the whole
 * screen behind a skeleton until the browser had been asked for a position
 * and answered, and a denied prompt meant nothing at all.
 *
 * **A kit is required.** The header counts it ("· 0 PIECES" is how "nothing
 * yet" is said), the button never changes its label, and pressing it with
 * nothing chosen marks the picker "Pick at least one piece." — the round-13
 * "Attach 0 items" is superseded.
 *
 * **The photos are here now** (round 20 moved them from A3): the photo row
 * (Round 56 · 249), each photo through W3's blur, held until the attach
 * has made the entry they belong to. They go up only after the attach
 * has landed, and a failed upload is the row's, not the attach's: the
 * entry exists, so the band never says "Nothing attached" about it, and
 * the runner can go on without the photo (law 5 — the secondary thing
 * never fails the primary one).
 *
 * **A failed attach is a control failure** (round 23, item 9): no
 * optimistic step forward, the in-flight label while it waits, and the band
 * under the button saying what is still true — nothing attached.
 */

type Suggestion = PrefillCandidate | "none" | undefined;

/**
 * A picked photo, the key its upload is retried under (law 8b), and the
 * object URL its preview is drawn from — minted with the photo, so there
 * is never a photo without its preview or a preview without its photo.
 */
interface HeldPhoto {
  file: File;
  key: string;
  url: string;
}

/**
"1 piece", "3 pieces" — and "0 pieces", which is the point.
*/
function piecesWords(count: number): string {
  return `${String(count)} ${count === 1 ? "piece" : "pieces"}`;
}

/**
 * The header's sub-line: "6.2 MI · 41°F DAMP · 0 PIECES". With no
 * conditions *"the header sub-line loses its temperature cell"*. A line
 * of measures (round 52 #158): drawn, and said in words.
 */
function subLine(
  context: AttachContext,
  units: Units,
  pieces: number,
): { shown: string; said: string } {
  const { conditions } = context;
  return measuredLine(
    [
      [{ kind: "distance", distanceM: context.distanceM, spaced: true }],
      ...(conditions === undefined ? [] : [readingOf(conditions)]),
      [{ kind: "word", word: piecesWords(pieces) }],
    ],
    units,
  );
}

/**
The run's reading as A2 draws it: "41°F damp".
*/
function readingOf(conditions: NonNullable<AttachContext["conditions"]>) {
  return [
    { kind: "temp", tempC: conditions.tempC, withLetter: true },
    { kind: "word", word: precipClassOf(conditions.precipMm) },
  ] as const;
}

/**
 * The server functions, handed in rather than imported, in their own
 * shapes — a component never reaches `../functions` (CLAUDE.md). Named
 * rather than inline, `UploadFormProps`' convention.
 */
interface AttachKitProps {
  runId: string;
  /**
  The viewer's own units — every number on this screen is theirs.
  */
  units: Units;
  /**
  The run, its conditions and the closet, from the route's loader.
  */
  context: AttachContext;
  /**
   * What the run's summary adds for the rail's This run card (Round 55 ·
   * 242) and the Garmin credit (D2-12): when it started, how long it
   * took, and who to credit for its data.
   */
  run: {
    startedAt: number;
    durationS: number;
    deviceName: string | undefined;
    /**
     * The clock the run reads on (P2a-02): its own zone, else its
     * runner's home zone, as the run summary resolves it.
     */
    clockZone: string | undefined;
  };
  /**
   * The category A2b has pushed to at the desk (Round 54 · 164.3), from
   * A2's URL, or none: A2 itself.
   */
  pushed: UiGroup | undefined;
  /**
  Push to a category's page — the route's, since it owns the URL.
  */
  onPush: (group: UiGroup) => void;
  /**
  Come back from it to A2, with the picks it made.
  */
  onPushDone: () => void;
  /**
   * The context again, for a run whose weather is still on its way
   * (`../weather-wait`): the same read as the loader's.
   */
  contextFor: (input: {
    data: { runId: string };
  }) => Promise<AttachContext | undefined>;
  prefillFor: (input: {
    data: { runId: string };
  }) => Promise<PrefillCandidate | undefined>;
  /**
  The desk rail's band history (round 25), fetched after the screen is drawn
  as the suggestion is: it is a second read over the runner's history.
  */
  bandRunsFor: (input: {
    data: { bandFloorC: number };
  }) => Promise<readonly BandRun[]>;
  attachKit: (input: {
    data: { runId: string; itemIds: string[]; idempotencyKey: string };
  }) => Promise<{ entryId: string }>;
  /**
   * The entry's revision as it stands, for pieces changed once the kit is
   * attached (#2274): Change pieces' own read, and its save below.
   */
  piecesFor: (input: {
    data: { entryId: string };
  }) => Promise<{ revision: number } | undefined>;
  changePieces: (input: {
    data: { entryId: string; itemIds: string[]; seenRevision: number };
  }) => Promise<unknown>;
  uploadPhoto: (input: {
    data: FormData;
  }) => Promise<{ key: string } | { refusal: string }>;
  /**
   * W3's step between picking a photo and keeping it — a render slot,
   * because this module may not reach `modules/safety`.
   */
  renderPhotoStep: PhotoStep;
  /**
   * F in a sheet, for a runner whose closet is empty (Round 22 Coverage,
   * #1106): the route's, because this module may not reach the closet's.
   */
  renderAddPiece: RenderAddPiece;
}

/**
The most-likely read, fetched after the route has drawn the screen.
*/
function useSuggestion(
  prefillFor: AttachKitProps["prefillFor"],
  runId: string,
  isWeatherPending: boolean,
): Suggestion {
  const [suggestion, setSuggestion] = useState<Suggestion>();

  // The one read the screen waits on. A failure is no suggestion: the
  // picker is already there, and a suggestion is never the only way on.
  // Not asked while the weather is on its way: with no conditions it can
  // only say none. It is asked once they land (Round 62 · 351).
  useEffect(() => {
    if (isWeatherPending) return;
    async function load(): Promise<void> {
      try {
        setSuggestion((await prefillFor({ data: { runId } })) ?? "none");
      } catch {
        setSuggestion("none");
      }
    }
    void load();
  }, [prefillFor, runId, isWeatherPending]);

  return suggestion;
}

/**
 * The run's context, asked for again while its weather is on its way
 * (Round 62 · 351, `../weather-wait`), so the conditions swap in where
 * they land. TanStack Query, scoped to this screen, as BulkPaste's: a
 * route loader cannot serve a read that finishes after the page renders.
 */
function useLandingContext(
  initial: AttachContext,
  contextFor: AttachKitProps["contextFor"],
  runId: string,
): AttachContext {
  const [since] = useState(nowSeconds);
  // Wrapped, because a query's data cannot be undefined: a run gone since
  // is an answer, and it ends the asking.
  const { data } = useQuery({
    // One query in this screen's own client: the run is the whole key.
    queryKey: [runId],
    queryFn: async () => ({ context: await contextFor({ data: { runId } }) }),
    initialData: { context: initial },
    enabled: initial.isWeatherPending,
    staleTime: Infinity,
    // Law 3: no retries of its own; the next ask is the retry.
    retry: false,
    refetchInterval: (query) =>
      weatherPollMs(query.state.data, (nowSeconds() - since) * 1000),
  });
  // The loader's context, unless it was waiting and the asking has
  // brought the weather in. While it has not, the loader's is the newer:
  // a piece added from the empty closet reloads it (#1106).
  const landed = data.context;
  return landed?.isWeatherPending === false && initial.isWeatherPending
    ? landed
    : initial;
}

/**
 * The photo well's half of the screen: the held photo and its preview, W3's
 * step between picking and keeping, and the upload once the entry exists.
 */
/**
That the held photos did not go up, as distinct from a wrong file's words.
*/
const NOT_SENT = { notSent: true } as const;

/**
The not-sent message for the photos still held, and none once all are gone.
*/
function unsentWords(held: number): string | undefined {
  return held === 0 ? undefined : photosNotSent(held);
}

function useHeldPhoto({
  renderPhotoStep,
  uploadPhoto,
}: Pick<AttachKitProps, "renderPhotoStep" | "uploadPhoto">) {
  // Design 252 (#668): up to `maxPhotosPerEntry`, in the order picked.
  const [photos, setPhotos] = useState<readonly HeldPhoto[]>([]);
  // A wrong file's message, or that the held photos did not go up: that
  // one is worded from the count still held, so it follows a Remove.
  const [photoError, setPhotoError] = useState<
    string | typeof NOT_SENT | undefined
  >();
  const [isSendingPhoto, setIsSendingPhoto] = useState(false);
  // W3, in the sheet the closet's photo uses too (round 28 #5). It closes
  // back onto the add box it opened from: Use this photo, Cancel and Esc
  // all return focus there rather than dropping it on the page.
  const pick = usePhotoPick({ renderPhotoStep, onReady: keep });
  useReleasedPreviews(photos);

  /**
   * The held photos, sent in order to the entry the attach made. Answers
   * the row's sentence when one did not go up, for the screen to say
   * (#1787), and the screen then goes nowhere.
   *
   * Each photo leaves the row once it is sent, so a failure leaves only
   * the unsent ones held: the runner either presses Next again, which
   * sends each under its own key (law 8b — one photo, however many
   * tries), or removes them and goes on without them.
   */
  async function sendHeld(entryId: string): Promise<string | undefined> {
    setIsSendingPhoto(true);
    setPhotoError(undefined);
    let left = photos.length;
    try {
      for (const photo of photos) {
        const upload = new FormData();
        upload.append("entryId", entryId);
        upload.append("photo", photo.file);
        upload.append("idempotencyKey", photo.key);
        const answer = await uploadPhoto({ data: upload });
        // The day's photos are used up (SA-M14): the row says so, and the
        // photos still held stay for tomorrow or a Remove.
        if ("refusal" in answer) {
          const refused = photoRefused(answer.refusal);
          setPhotoError(refused);
          return refused;
        }
        setPhotos((held) => held.filter((each) => each !== photo));
        left -= 1;
      }
      return undefined;
    } catch {
      setPhotoError(NOT_SENT);
      return photosNotSent(left);
    } finally {
      setIsSendingPhoto(false);
    }
  }

  function keep(ready: File): void {
    const photo = {
      file: ready,
      key: newUlid(),
      url: URL.createObjectURL(ready),
    };
    setPhotos((held) => [...held, photo]);
  }

  function onPhotoFiles(files: FileList | null): void {
    // No list, or an empty one — the picker was dismissed: nothing to keep.
    const file = files?.[0];
    if (file === undefined) return;
    const problem = photoProblem(file);
    setPhotoError(problem);
    if (problem !== undefined) return;
    pick.pick(file);
  }

  return {
    pick,
    photoError:
      typeof photoError === "object" ? unsentWords(photos.length) : photoError,
    isSendingPhoto,
    isBusy: pick.stepping || isSendingPhoto,
    photos: photos.map((photo) => ({ src: photo.url, alt: "Your kit" })),
    remove: (index: number) => {
      setPhotos((held) => held.filter((_, at) => at !== index));
    },
    sendHeld,
    onPhotoFiles,
  };
}

/**
 * Each preview is its held file's own bytes, released once that photo
 * leaves the row, whether removed or sent, and all of them on unmount.
 */
function useReleasedPreviews(photos: readonly HeldPhoto[]): void {
  const shown = useRef<readonly string[]>([]);
  useEffect(() => {
    const now = photos.map((photo) => photo.url);
    for (const url of shown.current) {
      if (!now.includes(url)) URL.revokeObjectURL(url);
    }
    shown.current = now;
  }, [photos]);
  useEffect(
    () => () => {
      for (const url of shown.current) URL.revokeObjectURL(url);
    },
    // Equivalent: stryker's replacement for an empty dependency array is
    // a constant array, exactly as stable as `[]`, so the release still
    // runs on unmount only and no render can tell (the owner, 2026-11-14).
    // Stryker disable next-line ArrayDeclaration
    [],
  );
}

export function AttachKit(props: Readonly<AttachKitProps>): JSX.Element {
  return (
    <ScopedQueries>
      <LandingWeather {...props} />
    </ScopedQueries>
  );
}

function LandingWeather(props: Readonly<AttachKitProps>): JSX.Element {
  const context = useLandingContext(
    props.context,
    props.contextFor,
    props.runId,
  );
  return <AttachKitScreen {...props} context={context} />;
}

/**
 * Whether the picks are the kit the entry may hold, in whatever order
 * they were pressed. Neither list names a piece twice.
 */
function isKept(
  kept: readonly string[] | undefined,
  picked: readonly string[],
): boolean {
  const held = new Set(kept);
  return (
    held.size === picked.length && picked.every((itemId) => held.has(itemId))
  );
}

/**
 * The attach, and the pieces changed after it (#2274).
 *
 * The runner can still be on A2 once the entry exists: a photo did not
 * go up, or the attach landed and its answer was lost. Attaching again
 * is answered with that entry and the kit it already has (law 8b), so
 * pieces picked since are a change to it, saved as Change pieces saves
 * one, held to the entry's revision as it stands (design 321). Its
 * failure is its own: the kit is attached, so the band says "Not saved".
 */
function useKitSave(
  {
    runId,
    attachKit,
    piecesFor,
    changePieces,
  }: Pick<AttachKitProps, "runId" | "attachKit" | "piecesFor" | "changePieces">,
  onward: (entryId: string) => Promise<void>,
) {
  // The entry the attach made, once it has.
  const [attached, setAttached] = useState<string | undefined>();
  // Law 8b's key for the attach, minted as A2 mounts and resent on every
  // retry (design 321, #1404): its row outlives the entry, so a late
  // duplicate after a Retract makes nothing.
  const [attachKey] = useState(newUlid);
  // The pieces the entry may hold: the first press's, since that one may
  // have landed whatever came back, and then the ones last saved.
  const kept = useRef<readonly string[] | undefined>(undefined);

  const change = useControlAction({
    kicker: "Not saved",
    action: async (entryId: string, itemIds: string[]) => {
      const kit = await piecesFor({ data: { entryId } });
      // Gone since (a Retract in another tab): nothing to change, and
      // the entry's own page says so.
      if (kit !== undefined) {
        await changePieces({
          data: { entryId, itemIds, seenRevision: kit.revision },
        });
      }
      kept.current = itemIds;
    },
    onSuccess: (entryId) => onward(entryId),
  });

  /**
  The kit as picked, onto the entry if it is not that already, then on.
  */
  async function settle(entryId: string, itemIds: string[]): Promise<void> {
    if (isKept(kept.current, itemIds)) {
      await onward(entryId);
      return;
    }
    await change.run(entryId, itemIds);
  }

  const attach = useControlAction({
    kicker: "Nothing attached",
    // The picks are what a terms refusal loses (D-102).
    isSave: true,
    action: async (itemIds: string[]) => {
      kept.current ??= itemIds;
      // The entry, and only the entry: this is what "Nothing attached" is
      // about. The photo belongs to an entry and there is none until this
      // returns, so it goes after, and its failure is its own.
      const { entryId } = await attachKit({
        data: { runId, itemIds, idempotencyKey: attachKey },
      });
      setAttached(entryId);
      await settle(entryId, itemIds);
    },
  });

  // One of the two has failed, never both: the change runs only once the
  // attach has landed.
  const failed = attach.failure === undefined ? change : attach;
  return {
    pending: attach.pending || change.pending,
    pendingLabel: change.pending ? "Saving" : "Attaching",
    status: failed.status,
    band: {
      failure: failed.failure,
      onRetry: failed.retry,
      retryRef: failed.retryRef,
    },
    send: (itemIds: string[]): void => {
      void (attached === undefined
        ? attach.run(itemIds)
        : settle(attached, itemIds));
    },
  };
}

function AttachKitScreen(props: Readonly<AttachKitProps>): JSX.Element {
  const { runId, units, context, run } = props;
  const navigate = useNavigate();
  const suggestion = useSuggestion(
    props.prefillFor,
    runId,
    context.isWeatherPending,
  );
  const [isCardOpen, setIsCardOpen] = useState(true);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState("");
  const held = useHeldPhoto(props);
  const names = new Map(
    context.groups.flatMap((group) =>
      group.items.map((item) => [item.id, item.name] as const),
    ),
  );
  useSuggestionSaid(
    suggestion,
    (found) =>
      suggestionSaid(found, { conditions: context.conditions, units, names }),
    setSaid,
  );
  /**
   * The held photo, sent to the entry the attach made — then on to A3.
   * A failed upload goes nowhere; see `useHeldPhoto`'s `sendHeld`.
   *
   * **What did not go up is said** (#1787): the save itself succeeded and
   * says nothing, the focus is still on Next, and the row's message was
   * drawn only, so a listener heard nothing and could press again. The
   * region is emptied first, so a second failure is said again.
   */
  async function sendPhotoThenGo(entryId: string): Promise<void> {
    setSaid("");
    const unsent = await held.sendHeld(entryId);
    if (unsent !== undefined) {
      setSaid(unsent);
      return;
    }
    await navigate({ to: "/feed/verdict/$entryId", params: { entryId } });
  }

  const saves = useKitSave(props, sendPhotoThenGo);
  const kit = useKitChoice(saves.send);

  /**
   * Send this kit, or say why not. The rule is the schema's; the sentence
   * lands on the picker, where the fix is. Nothing while a save or a
   * photo is on its way: the press that started it is still the answer.
   */
  function next(itemIds: readonly string[]): void {
    if (saves.pending || held.isSendingPhoto) return;
    kit.send(itemIds);
  }

  function toggle(itemId: string): void {
    setSelected((previous) => toggledIn(previous, itemId));
    kit.clear();
  }

  const conditions = context.conditions;
  // A2b pushed at the desk, when the URL names a category the closet has.
  const pushedGroup = context.groups.find(
    (group) => group.group === props.pushed,
  );
  const status = saves.status === "" ? said : saves.status;

  return (
    <FlowStep step={LOG_FLOW.attach}>
      <DeskSplit
        rail={
          <AttachRail
            context={context}
            run={run}
            units={units}
            bandRunsFor={props.bandRunsFor}
          />
        }
      >
        {/* From 720 the column is 620 of content: gutters are the page's
            (R57·263), so the group's column starts at x=168 at 1280 as
            R58·307 draws it, not 20 inside it. */}
        <div className="mx-auto flex w-full max-w-panel flex-col gap-6 px-5 pt-6 pb-8 wide:max-w-column wide:px-0">
          <PushFrame
            pushed={
              pushedGroup === undefined ? undefined : (
                <KitPage
                  group={pushedGroup}
                  conditions={conditions}
                  units={units}
                  selected={selected}
                  onToggle={toggle}
                  back={<PushBack>What did you wear?</PushBack>}
                  onDone={props.onPushDone}
                />
              )
            }
          >
            <AttachHeader
              run={{ runId, deviceName: run.deviceName }}
              context={context}
              units={units}
              count={selected.size}
            />
            <FormStatus>{status}</FormStatus>

            <MostLikely
              suggestion={suggestion}
              status={status}
              isWeatherPending={context.isWeatherPending}
              isOpen={isCardOpen}
              conditions={conditions}
              units={units}
              names={names}
              onAccept={(itemIds) => {
                // The picker shows the kit that was sent, so pieces
                // changed after it are a change to that kit (#2274).
                setSelected(new Set(itemIds));
                next(itemIds);
              }}
              onChange={(itemIds) => {
                setSelected(new Set(itemIds));
                setIsCardOpen(false);
              }}
            />

            {context.groups.length === 0 ? (
              <EmptyCloset
                renderAddPiece={props.renderAddPiece}
                onAdded={toggle}
              />
            ) : (
              <KitChooser
                context={context}
                units={units}
                isOr={suggestion !== "none"}
                picks={{ selected, onToggle: toggle, error: kit.error }}
                onStatus={setSaid}
                onPush={props.onPush}
              />
            )}

            {/* Design 252 (#668): up to the cap, each sent in order, the
                kicker counting against it. Design 253 (#669): no dashed
                well, only the add box, and the well's hint is the row's
                line until a photo is held. */}
            <PhotoRow
              kicker="Photos"
              photos={held.photos}
              add={{
                max: maxPhotosPerEntry,
                hint: "Flat on the floor works best.",
                accept: photoAcceptAttribute,
                pending: held.isBusy,
                error: held.photoError,
                // Heard once, from the status region (D-221).
                isErrorHeard: status === held.photoError,
                onFiles: held.onPhotoFiles,
                inputRef: held.pick.wellRef,
              }}
              onRemove={held.remove}
            />
            {held.pick.step(setSaid)}

            <div className="flex flex-col gap-3">
              <button
                type="button"
                data-slot="primary-action"
                {...inFlight(saves.pending)}
                onClick={() => {
                  next([...selected]);
                }}
                className={`target ${ACTION_PRIMARY}`}
              >
                <PendingLabel
                  label="Next — did it work?"
                  pendingLabel={saves.pendingLabel}
                  pending={saves.pending}
                />
              </button>
              <ControlFailureBand {...saves.band} />
              {/* Under a full-width NEXT on a phone it is centred, as drawn;
                  from 720 NEXT hugs the column's left and this sits under
                  it (R58·293; GUESS, design 241: the phone keeps its
                  centre). */}
              <p className="m-0 text-center text-small text-muted wide:text-left">
                Not now —{" "}
                <Link
                  to="/runs"
                  data-target="inline"
                  className="font-semibold text-cold-text"
                >
                  leave it for later
                </Link>
                .
              </p>
            </div>
          </PushFrame>
        </div>
      </DeskSplit>
    </FlowStep>
  );
}

/**
 * A2's header: the question, and the sub-line counting the kit so far.
 */
function AttachHeader({
  run,
  context,
  units,
  count,
}: Readonly<{
  /**
  The run's id for the way back, and who to credit for its data.
  */
  run: { runId: string; deviceName: string | undefined };
  context: AttachContext;
  units: Units;
  count: number;
}>): JSX.Element {
  return (
    <header
      data-slot="header"
      // Ink on the phone, the title line from `wide` (DS0 bend 4) —
      // see `ground-ink` in ui/tokens.css. `--dialed-text` rather
      // than `teal`: it is teal on ink and the paper teal on paper,
      // where the surface teal would not clear as text.
      data-ground="ink-until-wide"
      className="-mx-5 -mt-6 flex flex-col gap-1 bg-ground px-5 py-5 text-ink wide:mx-0 wide:mt-0 wide:px-0 wide:py-0"
    >
      {/* "← Back" above the title at both widths, sharing its row with
          the phone's bell (Round 55 · 242; Design 169.1). */}
      <div className="flex items-center justify-between gap-3">
        <BackToRun runId={run.runId} />
        <PhoneBell />
      </div>
      <h1 className="m-0 font-display text-heading wide:text-title">
        What did you wear?
      </h1>
      {/* The run came through Garmin's API: its credit is the first line
          under the title (G1; D2-12), once on the screen. */}
      <GarminAttribution deviceName={run.deviceName} />
      <Mono step="xs" className="text-dialed-text">
        <Spoken {...subLine(context, units, count)} />
      </Mono>
      {/* The sub-line carries the provider's reading, and the
          picker's filter and MOST LIKELY repeat it below: one credit
          under the first place it shows (D-144). */}
      {isProvidersReading(context.conditions) ? (
        <WeatherAttribution />
      ) : undefined}
    </header>
  );
}

/**
 * A2's rail at the desk (round 25): the run the kit is for, and beneath it
 * the runner's last runs in the band, with their kit and verdict — *"the
 * evidence behind MOST LIKELY"*. Read-only: *"Tapping a row does nothing,
 * so 'That's it' stays the one way to take a suggestion."*
 *
 * The history is the second read over the runner's history, so it is
 * fetched once the screen is drawn, as the suggestion is. Until it lands,
 * and if it fails (law 5), the rail is the run alone. A run with no
 * conditions has no band, and nothing to fetch.
 */
function AttachRail({
  context,
  run,
  units,
  bandRunsFor,
}: Readonly<{
  context: AttachContext;
  run: AttachKitProps["run"];
  units: Units;
  bandRunsFor: AttachKitProps["bandRunsFor"];
}>): JSX.Element {
  const { conditions } = context;
  const history = useBandRuns(bandRunsFor, conditions);
  return (
    <>
      <ThisRunCard
        run={{ ...run, distanceM: context.distanceM, conditions }}
        units={units}
      />
      {history === undefined ? undefined : (
        <BandRunsCard
          lead={lastRunsLead}
          bandFloor={history.band.floor}
          precipMm={history.band.precipMm}
          runs={history.runs}
          units={units}
        />
      )}
    </>
  );
}

/**
`LAST 3 IN 38–46° DAMP`, as many as there are; with none, `IN 38–46° DAMP`.
*/
function lastRunsLead(count: number): string {
  return count === 0 ? "In" : `Last ${String(count)} in`;
}

interface RailBand {
  floor: number;
  precipMm: number;
}

/**
The band history for the rail, with the band it is for, once it has come;
nothing before, on failure, or for a run with no conditions and so no band.
*/
function useBandRuns(
  bandRunsFor: AttachKitProps["bandRunsFor"],
  conditions: AttachContext["conditions"],
): { band: RailBand; runs: readonly BandRun[] } | undefined {
  const [history, setHistory] = useState<
    { band: RailBand; runs: readonly BandRun[] } | undefined
  >();
  const feelsLikeC = conditions?.feelsLikeC;
  const precipMm = conditions?.precipMm ?? 0;
  useEffect(() => {
    if (feelsLikeC === undefined) return;
    async function load(band: RailBand): Promise<void> {
      try {
        const runs = await bandRunsFor({ data: { bandFloorC: band.floor } });
        setHistory({ band, runs });
      } catch {
        // Law 5: the evidence is a courtesy; the rail keeps the run.
      }
    }
    void load({ floor: bandFloorC(feelsLikeC), precipMm });
  }, [bandRunsFor, feelsLikeC, precipMm]);
  return history;
}

/**
 * MOST LIKELY while the run's weather is on its way (Round 62 · 351): the
 * waiting card's frame, so the line it swaps for when the weather lands
 * takes the same place (Design 405, #1568, a guess). Busy, as the waiting
 * card is: the region will change.
 */
function WeatherOnItsWay(): JSX.Element {
  return (
    <div
      data-slot="most-likely"
      data-state="weather-pending"
      aria-busy="true"
      className="flex flex-col gap-2 rounded-card border border-hairline p-4"
    >
      <Mono step="xs" className="text-muted">
        Most likely
      </Mono>
      <span className="text-body font-semibold">
        The suggestion comes with the weather. That can take a couple of hours
        after a run ends. Pick from the closet for now.
      </span>
    </div>
  );
}

/**
 * The most-likely region, in its three states (round 22, "A2 Waiting" and
 * "A2 No suggestion"), and a fourth while the weather is on its way
 * (`WeatherOnItsWay`), each named on `data-state` for the harness:
 *
 * - **waiting** — a hairline card whose line is the breathing brackets:
 *   "[ Checking what you wore at 41° ]".
 * - **suggestion** — the hi-viz card: where it is from, the pieces, "That's
 *   it" to send them and "Change" to take them into the picker.
 * - **none** — *"One line, no card: an empty card is a promise we're not
 *   keeping."* With no conditions the line says why and the sub-line drops.
 */
function MostLikely(props: Readonly<MostLikelyProps>): JSX.Element | undefined {
  const { suggestion, isWeatherPending, isOpen, conditions, units } = props;
  // No suggestion is asked for while the weather is on its way.
  if (isWeatherPending) return <WeatherOnItsWay />;
  const temp = feelsOf(conditions, units);

  if (suggestion === undefined) return <WaitingCard temp={temp} />;
  if (suggestion === "none") {
    const line = noUsualKitLine(temp);
    return (
      <NoUsualKit
        line={line}
        isTempKnown={temp !== undefined}
        isHeard={props.status === line.said}
      />
    );
  }
  const said = suggestionSaid(suggestion, {
    conditions,
    units,
    names: props.names,
  });
  return isOpen ? (
    <SuggestionCard
      {...props}
      suggestion={suggestion}
      isHeard={props.status === said}
    />
  ) : undefined;
}

/**
 * Feels-like, the number the suggestion is matched on (#1256; the owner's
 * words, 2026-11-29): "No usual kit at feels 37° yet.", drawn, and said in
 * words, as the header's reading is (#1634 A45).
 */
function feelsOf(
  conditions: AttachContext["conditions"],
  units: Units,
): MeasureForms | undefined {
  return conditions === undefined
    ? undefined
    : midSentence(
        measuredLine(
          [[{ kind: "temp", tempC: conditions.feelsLikeC, feels: "feels" }]],
          units,
        ),
      );
}

interface MeasureForms {
  shown: string;
  said: string;
}

/**
 * The none state's line, drawn and said: the screen's status region says
 * it too when it comes (#1634 A7).
 */
function noUsualKitLine(temp: MeasureForms | undefined): MeasureForms {
  const noWeather = "No weather on this run, so no suggestion.";
  return temp === undefined
    ? { shown: noWeather, said: noWeather }
    : {
        shown: `No usual kit at ${temp.shown} yet.`,
        said: `No usual kit at ${temp.said} yet.`,
      };
}

/**
 * The pieces a suggestion's card shows: a piece the picker no longer has
 * — retired since, or gone — is not drawn, so it is not sent either. The
 * server refuses a retired one regardless.
 */
function piecesShown(
  suggestion: PrefillCandidate,
  names: ReadonlyMap<string, string>,
): string[] {
  return suggestion.itemIds.filter((itemId) => names.has(itemId));
}

/**
The card's day: the day its run was run, on that run's clock.
*/
function suggestionDay(suggestion: PrefillCandidate): string {
  return runDayOf(
    suggestion.startedAt,
    suggestion.conditions.timeZone,
    suggestion.runnerZone,
  );
}

/**
 * What the screen's status region says when the suggestion comes (#1634
 * A7, the owner, 2026-12-08): the card is outside the region, and a
 * runner already in the picker was never told a one-tap kit was waiting.
 * "Most likely: Houdini, Tights, from feels like 39 degrees, damp, Fri
 * Aug 14.", or with none, the none state's own line.
 */
function suggestionSaid(
  suggestion: Exclude<Suggestion, undefined>,
  {
    conditions,
    units,
    names,
  }: Readonly<{
    conditions: AttachContext["conditions"];
    units: Units;
    names: ReadonlyMap<string, string>;
  }>,
): string {
  if (suggestion === "none") {
    return noUsualKitLine(feelsOf(conditions, units)).said;
  }
  const pieces = piecesShown(suggestion, names).map((itemId) =>
    String(names.get(itemId)),
  );
  const from = conditionsWords(suggestion.conditions, units).said;
  return `Most likely: ${pieces.join(", ")}, from ${from}, ${suggestionDay(suggestion)}.`;
}

/**
 * Says the suggestion once, when it comes: the one read the screen waits
 * on lands outside the region, so the region says it (#1634 A7). Set
 * while rendering, React's way of following a value that changed, so it
 * is said in the render that draws the card.
 */
function useSuggestionSaid(
  suggestion: Suggestion,
  sentenceOf: (found: Exclude<Suggestion, undefined>) => string,
  say: (sentence: string) => void,
): void {
  const [isSaid, setIsSaid] = useState(false);
  if (isSaid || suggestion === undefined) return;
  setIsSaid(true);
  say(sentenceOf(suggestion));
}

type MostLikelyProps = Readonly<{
  suggestion: Suggestion;
  /**
  What the screen's status region says now, so a line it says is drawn only.
  */
  status: string;
  isWeatherPending: boolean;
  isOpen: boolean;
  conditions: AttachContext["conditions"];
  units: Units;
  names: ReadonlyMap<string, string>;
  onAccept: (itemIds: readonly string[]) => void;
  onChange: (itemIds: readonly string[]) => void;
}>;

function WaitingCard({
  temp,
}: Readonly<{ temp: MeasureForms | undefined }>): JSX.Element {
  const checking = "Checking what you wore";
  return (
    <div
      data-slot="most-likely"
      data-state="waiting"
      aria-busy="true"
      className="flex flex-col gap-2 rounded-card border border-hairline p-4"
    >
      <Mono step="xs" className="text-muted">
        Most likely
      </Mono>
      {/* Left-aligned, with the board's pink brackets (Round 55 · 240).
          Its reading drawn, and said in words (#1634 A45). */}
      <span className="text-body font-semibold [&_.breathe]:text-action">
        {temp === undefined ? (
          <Checking words={checking} />
        ) : (
          <>
            <span aria-hidden="true">
              <Checking words={`${checking} at ${temp.shown}`} />
            </span>
            <span className="sr-only">{`${checking} at ${temp.said}`}</span>
          </>
        )}
      </span>
    </div>
  );
}

/**
The waiting line's words, between the breathing brackets.
*/
function Checking({ words }: Readonly<{ words: string }>): JSX.Element {
  return <PendingLabel align="start" label="" pendingLabel={words} pending />;
}

/**
 * The none state's line is drawn only while the screen's status region
 * says it (#1123): heard once, where it came (#1634 A7).
 */
function NoUsualKit({
  line,
  isTempKnown,
  isHeard,
}: Readonly<{
  line: MeasureForms;
  isTempKnown: boolean;
  isHeard: boolean;
}>): JSX.Element {
  return (
    <div
      data-slot="most-likely"
      data-state="none"
      className="flex flex-col gap-1 border-b border-hairline pb-4"
    >
      <Drawn isHeard={isHeard} className="text-body font-semibold">
        {line.shown === line.said ? line.shown : <Spoken {...line} />}
      </Drawn>
      {isTempKnown ? (
        <span className="text-small text-label">
          Pick what you wore. We&rsquo;ll suggest a kit next time the weather is
          like this.
        </span>
      ) : undefined}
    </div>
  );
}

/**
 * The card's line and pieces are drawn only while the screen's status
 * region says them (#1123), so the suggestion is heard once, where it
 * came (#1634 A7). That's it and Change keep the line as their
 * description: a description reaches hidden text.
 */
function SuggestionCard({
  suggestion,
  units,
  names,
  onAccept,
  onChange,
  isHeard,
}: Readonly<
  Omit<MostLikelyProps, "suggestion"> & {
    suggestion: Exclude<Suggestion, undefined | "none">;
    isHeard: boolean;
  }
>): JSX.Element {
  const fromId = useId();
  const shown = piecesShown(suggestion, names);
  const from = conditionsWords(suggestion.conditions, units);

  return (
    <div
      data-slot="most-likely"
      data-state="suggestion"
      // Its own ground in both themes (R58·305, #750): the hi-viz card
      // does not flip, so That's it stays the ink pill on a dark page.
      data-ground="paper"
      className="flex flex-col gap-3 rounded-card bg-hi-viz p-4 text-accent-ink"
    >
      <Drawn isHeard={isHeard} id={fromId}>
        <Mono step="xs">
          {/* The dot is drawn, the comma said: That's it and Change are
              described "Most likely, from …" (#1639 A9). */}
          <Spoken shown="Most likely · from" said="Most likely, from" />{" "}
          {/* The reading in words, as the header's is (#1634 A45), with
              its comma, so no reader puts a space before it. */}
          <Spoken shown={`${from.shown},`} said={`${from.said},`} />{" "}
          {suggestionDay(suggestion)}
        </Mono>
      </Drawn>
      {/* The pieces as outlined mono pills, and Change as the outlined
          pill beside That's it (Round 55 · 240). */}
      <ul
        role="list"
        aria-hidden={isHeard ? true : undefined}
        className="m-0 flex list-none flex-wrap gap-2 p-0"
      >
        {shown.map((itemId) => (
          <li
            key={itemId}
            className="rounded-pill border border-accent-ink px-2 py-1"
          >
            <Mono step="sm">{names.get(itemId)}</Mono>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onAccept(shown);
          }}
          // Described by the same line as Change (#1125): heard alone,
          // "That's it" did not say what it takes.
          aria-describedby={fromId}
          className={`target flex-1 rounded-pill bg-ink px-5 py-3 font-semibold text-ground ${INK_HOVER_CLASS}`}
        >
          That&rsquo;s it
        </button>
        <button
          type="button"
          onClick={() => {
            onChange(shown);
          }}
          // Round 52 #159: heard alone, "Change" did not say what. D-187:
          // the name is the visible word, and the card's own "Most likely
          // · from …" line is its description.
          aria-describedby={fromId}
          className="target rounded-pill border border-accent-ink bg-transparent px-4 py-3 font-semibold text-accent-ink"
        >
          Change
        </button>
      </div>
    </div>
  );
}
