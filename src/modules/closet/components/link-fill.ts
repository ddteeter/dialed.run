import { QueryClient, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

import { READ_DEADLINE_S } from "../../../lib/contracts";
import { garmentTypesFor } from "../../../lib/contracts/garment-fields";
import type { LinkFill, ReadState } from "../../enrichment/link-reads";
import type { GarmentFormValues } from "../form-schema";
import { DENIED_LINK } from "../link-copy";

/**
 * A pasted link's read, as F takes it (Design 390.2): what it filled when
 * F opened, its state, and how to ask again while it runs. The route
 * hands in the poll, typed as the server function's own shape, so this
 * file reaches no server code.
 */
export interface GarmentLink {
  readId?: string | undefined;
  values: LinkFill;
  /**
   * `unread` is a link that was not read and will not be (over the day's
   * count, or a failure): F opens with it kept and the miss band.
   */
  state: ReadState | "unread";
  /**
   * Over the runner's count: when their reads come back, on their clock
   * ("8:00 PM tomorrow"). F's band says it in place of the miss's.
   */
  readsBackAt?: string | undefined;
  /**
   * The link is not allowed here (round 43 #93). F opens with the save's
   * own refusal on the link's field and without the miss band, whose
   * sentence says the link stays on the piece (#2292).
   */
  isDenied?: boolean | undefined;
  poll?:
    | ((input: {
        data: { readId: string };
      }) => Promise<{ state: ReadState; values: LinkFill }>)
    | undefined;
}

/**
 * The errors F opens with from its link: a link that is not allowed is
 * told on its field in the save's words, as Edit tells a stored one
 * (`storedLinkErrors`), and not left for the save to refuse (#2292).
 */
export function linkErrors(
  link: GarmentLink | undefined,
): { productUrl: string } | undefined {
  return link?.isDenied === true ? { productUrl: DENIED_LINK } : undefined;
}

type FillKey = keyof LinkFill;
type ValueKey = keyof GarmentFormValues;

/**
 * The fields a link fills besides the category and its type, which go
 * first (`withFill`), each naming itself, which is how `withFill` reads
 * the fill. Held to `LinkFill` by the annotation: a field added there and
 * not here stops this compiling.
 */
type PlainFill = Exclude<FillKey, "category" | "type">;
const PLAIN_FILLS: Record<PlainFill, PlainFill> = {
  name: "name",
  brand: "brand",
  layer: "layer",
  weight: "weight",
  fabric: "fabric",
  windResistant: "windResistant",
  waterResistant: "waterResistant",
};

/**
 * The form's values and what the link has to do with each: which the
 * runner has changed (never filled again), which carry FROM LINK, and
 * whether the link has filled anything at all (a partial read shows no
 * band, 390.3).
 */
interface HeldValues {
  values: GarmentFormValues;
  edited: ReadonlySet<ValueKey>;
  tagged: ReadonlySet<ValueKey>;
  hasFilled: boolean;
}

/**
 * Whether the runner has changed the link F opened with: the read is then
 * some other page's, so it fills nothing more and is no longer waited on.
 */
function isRelinked(held: HeldValues): boolean {
  return held.edited.has("productUrl");
}

/**
 * Whether a field still waits for the link: the runner has not changed
 * it, the link has not filled it, and it is empty. The category always
 * holds a value, so it is empty until either has answered it, and a type
 * the runner picked answers it too: a type is one category's.
 */
function isOpen(held: HeldValues, key: FillKey): boolean {
  if (held.edited.has(key) || held.tagged.has(key)) return false;
  if (key === "category") return !held.edited.has("type");
  const value = held.values[key];
  return value === "" || value === false;
}

/**
One field from the link, if it is still open.
*/
function withField<K extends FillKey>(
  held: HeldValues,
  key: K,
  value: NonNullable<LinkFill[K]>,
): HeldValues {
  if (!isOpen(held, key)) return held;
  return {
    ...held,
    values: { ...held.values, [key]: value },
    tagged: new Set([...held.tagged, key]),
    hasFilled: true,
  };
}

/**
 * What the link fills, into the fields that wait for it and no others.
 * The category goes first, because a type must be one of its category's.
 */
function withFill(held: HeldValues, fill: LinkFill): HeldValues {
  if (isRelinked(held)) return held;
  const { category, type } = fill;
  let next =
    category === undefined ? held : withField(held, "category", category);
  // A type goes in only where it is one of the category's as it now stands.
  const fitting = garmentTypesFor(next.values.category).find(
    (option) => option === type,
  );
  if (fitting !== undefined) next = withField(next, "type", fitting);
  for (const key of Object.values(PLAIN_FILLS)) {
    const value = fill[key];
    if (value !== undefined) next = withField(next, key, value);
  }
  return next;
}

/**
 * The runner's change to one field: it is theirs from now on, and loses
 * its FROM LINK. A new category clears the type, which belongs to one
 * category, and the type's tag with it.
 */
function withEdit<K extends ValueKey>(
  held: HeldValues,
  key: K,
  value: GarmentFormValues[K],
): HeldValues {
  const isCategory = key === "category";
  const tagged = new Set(held.tagged);
  tagged.delete(key);
  if (isCategory) tagged.delete("type");
  return {
    ...held,
    values: {
      ...held.values,
      [key]: value,
      ...(isCategory && { type: "" }),
    },
    edited: new Set([...held.edited, key]),
    tagged,
  };
}

/**
How often F asks after a read that is still running.
*/
// Two seconds, as A1 asks after an upload: a read lands in a few seconds
// to a minute (the fetch ladder, then the model), so a field fills within
// two seconds of its answer, and the two-minute deadline is sixty asks at
// most, each one indexed row.
const POLL_EVERY_MS = 2000;

/**
 * Asks after a running read until it is filled or missed, or until
 * `READ_DEADLINE_S` from when F opened, which is then a miss. Each answer
 * fills what still waits for it; the state is returned.
 *
 * TanStack Query on a client of its own (the polling case CLAUDE.md
 * allows), handed to `useQuery` rather than through a provider, since
 * nothing else on F shares it. `gcTime: Infinity` leaves no collection
 * timer behind on unmount (`UploadForm`'s reason).
 */
function useLinkRead(
  link: GarmentLink | undefined,
  setHeld: Dispatch<SetStateAction<HeldValues>>,
  isRelinkedNow: boolean,
): GarmentLink["state"] | undefined {
  const [state, setState] = useState(link?.state);
  const [client] = useState(
    () =>
      new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }),
  );
  const isPending = state === "pending";
  useEffect(() => {
    if (!isPending) return;
    const deadline = globalThis.setTimeout(() => {
      setState("missed");
    }, READ_DEADLINE_S * 1000);
    return () => {
      globalThis.clearTimeout(deadline);
    };
  }, [isPending]);
  const readId = link?.readId;
  const poll = link?.poll;
  const isAsking =
    isPending && !isRelinkedNow && readId !== undefined && poll !== undefined;
  const { data } = useQuery(
    {
      queryKey: [readId],
      queryFn: isAsking ? () => poll({ data: { readId } }) : skipToken,
      // `skipToken` alone does not stop the interval: `enabled` does.
      enabled: isAsking,
      refetchInterval: POLL_EVERY_MS,
      // A poll that fails is one ask: the next is two seconds away.
      retry: false,
    },
    client,
  );
  useEffect(() => {
    if (data === undefined) return;
    setHeld((held) => withFill(held, data.values));
    if (data.state !== "pending") setState(data.state);
  }, [data, setHeld]);
  return state;
}

/**
The switches a read can answer, which F holds as off until it does.
*/
const SWITCHES = ["windResistant", "waterResistant"] as const;

function withSwitchesUnstated(held: HeldValues): GarmentFormValues {
  const values = { ...held.values };
  for (const key of SWITCHES) {
    if (isOpen(held, key)) values[key] = undefined;
  }
  return values;
}

/**
What an empty field says while the link is still being read (390.2).
*/
export const WAITING_FOR_PAGE = "Waiting for the page";

/**
 * F's values, and the link's part in them (Design 390.2): the read's
 * fields filled into the ones still empty, a poll while it runs, and the
 * runner's own changes kept and never filled over. Without a link, the
 * values alone.
 */
export function useGarmentValues(
  initial: GarmentFormValues,
  link: GarmentLink | undefined,
) {
  const [held, setHeld] = useState<HeldValues>(() =>
    withFill(
      {
        values: initial,
        edited: new Set(),
        tagged: new Set(),
        hasFilled: false,
      },
      link === undefined ? {} : link.values,
    ),
  );
  const isRelinkedNow = isRelinked(held);
  const state = useLinkRead(link, setHeld, isRelinkedNow);
  const isReading = state === "pending" && !isRelinkedNow;
  const isDenied = link?.isDenied === true;
  return {
    values: held.values,
    /**
     * What a save sends: the values, with a switch the read may still
     * answer left unstated rather than off, so the product's answer shows
     * through on the piece once it lands (390.2: saved mid-read, the piece
     * keeps filling its empty fields).
     */
    toSave: isReading ? withSwitchesUnstated(held) : held.values,
    update: <K extends ValueKey>(key: K, value: GarmentFormValues[K]) => {
      setHeld((current) => withEdit(current, key, value));
    },
    link: {
      /**
      Whether F was opened from a link at all.
      */
      isActive: link !== undefined,
      isReading,
      /**
      390.3's band: the read missed, or never ran, and filled nothing.
      */
      isMissed:
        (state === "missed" || state === "unread") &&
        !held.hasFilled &&
        !isRelinkedNow &&
        !isDenied,
      /**
      When the runner's reads come back, if they are out of them.
      */
      readsBackAt: link?.readsBackAt,
      isTagged: (key: ValueKey) => held.tagged.has(key),
      /**
      An empty field's words while it waits for the page, or nothing.
      */
      waiting: (key: FillKey) =>
        isReading && isOpen(held, key) ? WAITING_FOR_PAGE : undefined,
    },
  };
}

export type LinkView = ReturnType<typeof useGarmentValues>["link"];
