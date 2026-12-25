import type { ComponentProps } from "react";

import { photoFormatWords } from "../../../lib/photo-constraints";
import { dotted, type FileWell } from "../../../ui";

/**
 * The garment photo well's six lines (round 22, item 8), for both places
 * a garment photo is taken: F and Edit, where the well is a field, and
 * garment detail, where it is Replace and Remove under the photo.
 *
 * One function because the two are one well, and a second copy of the
 * words is how one of them would stop saying what the other says.
 */
export function garmentPhotoCopy() {
  return {
    // The dot drawn, a comma said (owner, 2026-12-10, #1639).
    kicker: dotted("Photo", "optional"),
    label: "Add a photo",
    wideLabel: "Drop a photo, or browse",
    overLabel: "Let go to add it",
    pendingLabel: "Adding",
    hint: `Flat on the floor works best. ${photoFormatWords()}.`,
  } satisfies ComponentProps<typeof FileWell>["copy"];
}
