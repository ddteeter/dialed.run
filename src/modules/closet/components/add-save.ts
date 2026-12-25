import { useRef } from "react";

import type { GarmentFormProps } from "./GarmentForm";

type Save = GarmentFormProps["save"];

export interface FollowedAdd {
  /**
  The Add, under the key its caller holds for it.
  */
  add: Save;
  /**
  The edit of a piece an Add answered with, as a route wires `updateItemFn`.
  */
  change: (itemId: string, garment: Parameters<Save>[0]) => Promise<unknown>;
}

/**
 * An Add's save, followed by an edit when the Add may have answered with
 * a piece made from other fields (#2280).
 *
 * **A press that got no answer may have made the piece.** The key then
 * answers every later press with that piece and writes nothing (law 8b),
 * so fields changed before pressing again were dropped while the form
 * said the piece was added. Once any press has failed, a save whose
 * fields are not the ones every failed press sent is followed by an edit
 * of the piece the key answered. When the failed press never arrived, the
 * Add itself wrote these fields and the edit writes them again.
 *
 * The server's rule for a repeat is unchanged: this is the form's.
 */
export function useFollowedAdd({ add, change }: FollowedAdd): Save {
  const unanswered = useRef(new Set<string>());
  return async (garment) => {
    const sent = JSON.stringify(garment);
    let created: Awaited<ReturnType<Save>>;
    try {
      created = await add(garment);
    } catch (error) {
      unanswered.current.add(sent);
      throw error;
    }
    const hasOthers = [...unanswered.current].some((other) => other !== sent);
    if (hasOthers) await change(created.id, garment);
    return created;
  };
}
