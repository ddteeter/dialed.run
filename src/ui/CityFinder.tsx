import type { JSX, KeyboardEvent, ReactNode } from "react";
import { useId, useState } from "react";

import { cityLookupInput, cityNotFound } from "../lib/contracts/city-lookup";
import type { CityLookup, FoundPlace } from "../lib/contracts/city-lookup";
import { deviceTimeZone } from "../lib/dates";
import { chipPlaceName } from "../lib/place-name";
import { Drawn } from "./heard-once";
import {
  FailureBand,
  INK_HOVER_CLASS,
  PendingLabel,
  TextField,
  inFlight,
} from "./form";
import type { FieldProps } from "./use-form-submit";

/**
 * What Find found: one place at least, read from the answer's own type.
 */
type FoundPlaces = Extract<CityLookup, { kind: "found" }>["places"];

/**
 * The hint under the city field (round 26 #12): it asks for the part that
 * tells one Portland from another, and says nothing is used unseen.
 */
export const CITY_HINT =
  "Add the state or country. We'll show you the place we found before we use it.";

/**
 * The lookup itself failed — the `NOT FOUND YET` band (round 26 #12):
 * *"That band means the service failed. The field message means the city
 * doesn't exist, and that's the difference between them."*
 */
const LOOKUP_FAILED = {
  kicker: "Not found yet",
  message: "Couldn't look that up.",
};

/**
What the status region says when the lookup fails: the band's words.
*/
const LOOKUP_FAILED_SAID = `${LOOKUP_FAILED.kicker}. ${LOOKUP_FAILED.message}`;

/**
What the status region says when Find finds a place.
*/
function weatherFor(place: string): string {
  return `Weather for ${place}.`;
}

/**
 * What the status region says for what Find found: one city is "Weather
 * for {city}."; several, how many and that each has its own Use this;
 * more than Find offers, that there are more and what narrows them
 * (#967, Design 410 #1654; the owner's words, 2026-12-06).
 */
function foundSaid(places: FoundPlaces, hasMore: boolean): string {
  const [first, ...rest] = places;
  if (hasMore) {
    return `More than ${String(places.length)} places match. Pick yours, or add a state or country.`;
  }
  return rest.length === 0
    ? weatherFor(chipPlaceName(first.address))
    : `${String(places.length)} places match. Pick yours.`;
}

type LookUp = (input: {
  data: { label: string; timeZone?: string | undefined };
}) => Promise<CityLookup>;

/**
 * The typed city, found and confirmed before it is used (round 26 #12):
 * the field and **Find** beside it; Find shows each city the typed place
 * could be (#967, up to five) as "Weather for {city}" with **Use this**;
 * nothing is saved until Use this. The same field on O1 and on Your conditions, which is why it
 * lives in `ui/`: what Use this *does* is the caller's (`onUse`) — O1 makes
 * it the chip, Your conditions saves it.
 *
 * **Enter means Find, never the surrounding form's submit.** On O1 the
 * field sits inside the calibration form, whose submit is Next; a runner
 * pressing Enter in the city field is asking where the city is.
 *
 * The field's own messages — nothing typed, a place that does not exist —
 * are field messages, because the fix is in the field. A lookup that
 * failed is the band, because it is not. A message the caller holds
 * (O1's "Press Find, or clear the field to skip.") shows when the field
 * has none of its own.
 *
 * Typing again clears what Find last said: a stale "Weather for" under a
 * name that has since changed would be Use this pointing at the wrong
 * place.
 */
export function CityFinder({
  name,
  label,
  value,
  onChange,
  field,
  error,
  lookUp,
  onUse,
  using = false,
  announce,
  saying,
  footnote,
}: Readonly<{
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /**
  The surrounding form's `field`, so its read-only state applies and
  typing clears its message. Absent where there is no form around the
  field — Your conditions, where Find and Use this are the only actions.
  */
  field?: ((name: string) => FieldProps) | undefined;
  error?: string | undefined;
  lookUp: LookUp;
  onUse: (place: FoundPlace) => void;
  /**
  Use this is in flight — the caller's save, where there is one.
  */
  using?: boolean | undefined;
  /**
  A line under the finder, where the caller has one (R55·216: what Use
  this will do with the place). It gives way while the field has a
  message of its own, or the lookup failed: under "not found" or NOT FOUND
  YET it would be a promise about a place nobody found (R58·287).
  */
  footnote?: ReactNode;
  /**
  The screen's one status region (Accessibility Contract rule 08).
  */
  announce: (status: string) => void;
  /**
   * What that region is saying now, where the caller keeps it: a drawn
   * sentence it is saying is hidden from a reader, so it is heard once
   * (#1123, the owner's rule of 2026-12-03). Without it nothing is hidden.
   */
  saying?: string | undefined;
}>): JSX.Element {
  const [isFinding, setIsFinding] = useState(false);
  const [found, setFound] = useState<Found>();
  const [message, setMessage] = useState<string>();
  const [hasFailed, setHasFailed] = useState(false);

  /**
  A field message, said in the status region too — it is the answer.
  */
  function say(sentence: string): void {
    setMessage(sentence);
    announce(sentence);
  }

  /**
  The lookup failed: the band, and the same words in the status region.
  */
  function fail(): void {
    setHasFailed(true);
    announce(LOOKUP_FAILED_SAID);
  }

  async function find(): Promise<void> {
    if (isFinding) return;
    setFound(undefined);
    setMessage(undefined);
    setHasFailed(false);
    const parsed = cityLookupInput.safeParse({
      label: value,
      // run-zone -- the browser's own zone on purpose, not a run's time:
      // Find offers the cities in it first (Design 410, #1654)
      timeZone: deviceTimeZone(),
    });
    if (!parsed.success) {
      // One field, so one issue: the schema's own sentence for it.
      for (const issue of parsed.error.issues) say(issue.message);
      return;
    }
    setIsFinding(true);
    let answer: CityLookup;
    try {
      answer = await lookUp({ data: parsed.data });
    } catch {
      // A request that never came back is the same fact as a provider
      // that failed: nothing was looked up, and Try again is the way on.
      setIsFinding(false);
      fail();
      return;
    }
    setIsFinding(false);
    if (answer.kind === "found") {
      setFound({ places: answer.places, hasMore: answer.hasMore });
      announce(foundSaid(answer.places, answer.hasMore));
    } else if (answer.kind === "not-found") {
      say(cityNotFound(parsed.data.label));
    } else {
      fail();
    }
  }

  const surrounding = field?.(name);
  const shown = message ?? error;
  // The description is `TextField`'s to build: it is handed `shown` as its
  // error, so it names the message (by its per-instance id, R-165) while
  // one shows and the hint otherwise. A second pointer from here would only
  // ever repeat that id, or name one nothing wears.
  const own = (): FieldProps => ({
    name,
    readOnly: (surrounding?.readOnly ?? false) || isFinding,
    "aria-invalid": shown === undefined ? undefined : true,
    "aria-describedby": undefined,
    onInput: () => {
      surrounding?.onInput();
      setMessage(undefined);
      setFound(undefined);
    },
  });

  return (
    <div data-part="city-finder" className="flex flex-col gap-3">
      {/* Enter anywhere in here is Find. The field and Find are the only
          controls inside, and Enter on Find already meant Find — taking it
          here as well stops it reaching the surrounding form's submit.
          `presentation`: it only catches what bubbles, and is no control
          itself. */}
      <div
        role="presentation"
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          void find();
        }}
      >
        <TextField
          name={name}
          label={label}
          value={value}
          onChange={onChange}
          field={own}
          error={shown}
          // Heard in the region (`say`), so drawn for the eye only while it
          // is said there (#1123). A surrounding form's message is never
          // this finder's to hide.
          isErrorHeard={isSaid(message, saying)}
          hint={CITY_HINT}
          autoComplete="address-level2"
          action={
            // The secondary's hairline edge (R58·308: the ink-edged pill
            // is not a kind), at the field's own height beside it.
            <button
              type="button"
              data-part="find"
              {...inFlight(isFinding)}
              onClick={() => {
                void find();
              }}
              className="target cursor-pointer rounded-pill border border-hairline bg-transparent px-5 py-3 text-body font-semibold text-ink dark:border-hairline-2"
            >
              <PendingLabel
                label="Find"
                pendingLabel="Finding"
                pending={isFinding}
              />
            </button>
          }
        />
      </div>
      {found === undefined ? undefined : (
        <ResolvedCard
          found={found}
          using={using}
          onUse={onUse}
          saying={saying}
        />
      )}
      {hasFailed ? (
        <FailureBand
          kicker={LOOKUP_FAILED.kicker}
          message={LOOKUP_FAILED.message}
          onRetry={() => {
            void find();
          }}
          // Said in the region, so drawn for the eye only while it is
          // (#1123); Try again stays a reader's.
          isHeard={saying === LOOKUP_FAILED_SAID}
        />
      ) : undefined}
      {unlessAnswered(message, hasFailed, footnote)}
    </div>
  );
}

/**
What Find found: the cities it offers, and whether more matched.
*/
interface Found {
  readonly places: FoundPlaces;
  readonly hasMore: boolean;
}

/**
What the cards under Find share: whether a save is in flight, and what
pressing a city's Use this does.
*/
interface Choosing {
  readonly using: boolean;
  readonly onUse: (place: FoundPlace) => void;
}

/**
 * What Find found, with Use this: nothing is saved until it is pressed
 * (round 26 #12). One city is one sentence and its Use this. Several are
 * rows in Find's order, each the city's name and its own Use this, and
 * under them how to narrow the list: when more matched than Find offers,
 * a state or country (Design 410, #1654; the owner accepted the words,
 * 2026-12-06).
 */
function ResolvedCard({
  found,
  using,
  onUse,
  saying,
}: Readonly<
  Choosing & { found: Found; saying: string | undefined }
>): JSX.Element {
  const { places, hasMore } = found;
  const [first, ...rest] = places;
  return (
    <div
      data-part="resolved"
      className="flex flex-col gap-3 rounded-card border border-hairline bg-ground p-4"
    >
      {rest.length === 0 ? (
        <FoundSentence
          found={first}
          using={using}
          onUse={onUse}
          saying={saying}
        />
      ) : (
        <>
          <ul role="list" className="m-0 flex list-none flex-col gap-3 p-0">
            {places.map((place) => (
              <li key={place.stamp}>
                <FoundRow found={place} using={using} onUse={onUse} />
              </li>
            ))}
          </ul>
          <span data-part="narrow" className="text-small text-quiet">
            {hasMore ? MORE_PLACES : NOT_IT}
          </span>
        </>
      )}
    </div>
  );
}

/**
What Find says under what it found, for a place it did not offer.
*/
const NOT_IT = "Not it? Add more to the name.";

/**
 * What Find says under the rows when more matched than it offers (Design
 * 410, #1654; owner, 2026-12-06).
 */
const MORE_PLACES =
  "More places match. Add a state or country, like “Portland, Maine”.";

/**
 * The one city Find found (round 26 #12; R58·294): "Weather for {city}",
 * named as the chip it turns into names it, its Use this, and the hint
 * beside the button. What Use this hands on is still Find's own string.
 */
function FoundSentence({
  found,
  using,
  onUse,
  saying,
}: Readonly<
  Choosing & { found: FoundPlace; saying: string | undefined }
>): JSX.Element {
  const resolvedId = useId();
  const place = chipPlaceName(found.address);
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-body">
        {/* The id is inside the hidden part: a description reads the node
            it points at even when that node is hidden, but skips a hidden
            node inside it. */}
        <Drawn isHeard={saying === weatherFor(place)}>
          <span id={resolvedId}>
            Weather for <strong>{place}</strong>
          </span>
        </Drawn>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <UseThis
          found={found}
          describedBy={resolvedId}
          using={using}
          onUse={onUse}
        />
        <span className="text-small text-quiet">{NOT_IT}</span>
      </div>
    </div>
  );
}

/**
 * One of several cities Find found (Design 410, #1654): the city's name
 * in bold, then "Region · Country", and its own Use this.
 */
function FoundRow({
  found,
  using,
  onUse,
}: Readonly<Choosing & { found: FoundPlace }>): JSX.Element {
  const nameId = useId();
  const { city, region, country } = found.parts;
  const area = region === undefined ? country : `${region} · ${country}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p id={nameId} className="m-0 text-body">
        <strong>{city}</strong>{" "}
        <span className="block text-small text-quiet">{area}</span>
      </p>
      <UseThis found={found} describedBy={nameId} using={using} onUse={onUse} />
    </div>
  );
}

/**
 * Use this, for one city Find found. "Use this" alone does not say what
 * this is; the city's name beside it does, so it is the button's
 * description.
 */
function UseThis({
  found,
  describedBy,
  using,
  onUse,
}: Readonly<
  Choosing & { found: FoundPlace; describedBy: string }
>): JSX.Element {
  return (
    <button
      type="button"
      data-part="use-this"
      aria-describedby={describedBy}
      {...inFlight(using)}
      onClick={() => {
        onUse(found);
      }}
      className={`target cursor-pointer rounded-pill border-none bg-ink px-5 py-3 text-body font-bold text-ground ${INK_HOVER_CLASS}`}
    >
      <PendingLabel label="Use this" pendingLabel="Saving" pending={using} />
    </button>
  );
}

/**
 * Whether the status region is saying this field message now: only a
 * message the finder holds counts, never a surrounding form's.
 */
function isSaid(
  message: string | undefined,
  saying: string | undefined,
): boolean {
  return message !== undefined && saying === message;
}

/**
 * The caller's footnote, unless the field has a message of its own or the
 * lookup failed (R58·287).
 */
function unlessAnswered(
  message: string | undefined,
  hasFailed: boolean,
  footnote: ReactNode,
): ReactNode {
  return message === undefined && !hasFailed ? footnote : undefined;
}
