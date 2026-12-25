import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX } from "react";

import { entryPhotoIdOf } from "../../../../lib/entry-photo-key";
import {
  COLUMN,
  PHOTO_STILL_ON,
  ConfirmLink,
  ConfirmSheet,
  FormStatus,
  Icon,
  ICON_BUTTON,
  Mono,
  useControlAction,
} from "../../../../ui";

/**
 * An entry's owner taking it back (task 128 · SAF-3), as round 27 #26
 * draws D's foot: a `YOURS` kicker over "Delete this entry", owner only,
 * with no overflow menu. The photos' deletes are not here: each is an
 * icon button on its own photo (`DeletePhoto`).
 *
 * Nothing renders for anyone but the owner — the same decision
 * `ReportAffordance` makes the other way round, and made here rather than
 * in the route because a route may not branch. The board's "Edit this
 * entry" above the delete has nothing to open yet, so it is absent.
 */
export function RetractEntry({
  entry,
  viewerId,
  retract,
  onRetracted,
}: Readonly<{
  entry: { id: string; userId: string };
  viewerId: string;
  retract: (input: { data: { entryId: string } }) => Promise<unknown>;
  /**
  Where the runner lands once the entry is gone — it has no page any more.
  */
  onRetracted: () => Promise<void>;
}>): JSX.Element | undefined {
  if (entry.userId !== viewerId) return undefined;

  return (
    <div
      data-part="retract"
      className={`${COLUMN} flex flex-col items-start px-5 pt-4 pb-8 wide:px-0`}
    >
      <div className="flex w-full flex-col items-start gap-1 border-t border-hairline pt-4">
        {/* Drawn, not heard: alone between two controls it was a
            one-word fragment, and the button already says "this entry"
            (#1633 A16). */}
        <Mono step="xs" className="text-muted" isUnheard>
          Yours
        </Mono>
        <ConfirmLink
          label="Delete this kit"
          tone="owner"
          heading="Delete this kit?"
          body="This deletes your verdict, kit and any photos for this run, for everyone. The Call stops using them. The run stays. This can't be undone."
          verb="Delete kit"
          pendingVerb="Deleting"
          kicker="Not deleted"
          state="confirm-delete-entry"
          act={async () => {
            await retract({ data: { entryId: entry.id } });
            await onRetracted();
          }}
        />
      </div>
    </div>
  );
}

/**
What a photo's delete is handed: which photo, and the server function.
*/
export interface DeletePhotoProps {
  photoKey: string;
  /**
  Its place on the entry, from 0 — the name says "Delete photo 2".
  */
  index: number;
  deletePhoto: (input: { data: { photoId: string } }) => Promise<unknown>;
  /**
   * Once the photo is gone, before the page reloads without it: the host
   * says "Photo deleted." in the screen's own region and moves focus, since
   * the sheet's region leaves with its photo (#1633 A3).
   */
  onDeleted: () => void;
}

/**
 * One photo's delete, on the photo (round 27 #26; round 28 #14): the
 * round icon button (`ICON_BUTTON`, R61·334.4), top right, drawing the
 * pack's `remove` and named "Delete photo 2". It opens round 27's photo sheet; a failure keeps the sheet
 * open over `PHOTO STILL ON` (round 28 #13).
 *
 * The host decides who sees it — D shows it on the owner's photos only.
 */
export function DeletePhoto(props: Readonly<DeletePhotoProps>): JSX.Element {
  const [isAsking, setIsAsking] = useState(false);
  const name = `Delete photo ${String(props.index + 1)}`;
  return (
    <>
      <button
        type="button"
        aria-label={name}
        onClick={() => {
          setIsAsking(true);
        }}
        className={`target absolute top-2 right-2 ${ICON_BUTTON}`}
      >
        <Icon name="remove" size={20} />
      </button>
      {isAsking ? (
        <AskToDeletePhoto
          {...props}
          heading={`${name}?`}
          onDone={() => {
            setIsAsking(false);
          }}
        />
      ) : undefined}
    </>
  );
}

/**
 * The open sheet and its action, mounted only while asking: a fresh
 * action each time, so a failure from a sheet already closed is never on
 * the next one, and its status region is on the page only while there is
 * something to say (rule 08). It says a failure only: the success leaves
 * with the photo, so the host says it (`onDeleted`).
 */
function AskToDeletePhoto({
  photoKey,
  deletePhoto,
  onDeleted,
  heading,
  onDone,
}: Readonly<DeletePhotoProps & { heading: string; onDone: () => void }>) {
  const router = useRouter();
  const deleting = useControlAction({
    kicker: PHOTO_STILL_ON,
    action: async () => {
      await deletePhoto({ data: { photoId: entryPhotoIdOf(photoKey) } });
      onDeleted();
      await router.invalidate();
      onDone();
    },
  });
  return (
    <>
      <FormStatus>{deleting.status}</FormStatus>
      <ConfirmSheet
        open
        heading={heading}
        body="This deletes the photo for everyone. Everything else on this run stays. This can't be undone."
        verb="Delete photo"
        pendingVerb="Deleting"
        state="confirm-delete-photo"
        action={deleting}
        onClose={onDone}
      />
    </>
  );
}
