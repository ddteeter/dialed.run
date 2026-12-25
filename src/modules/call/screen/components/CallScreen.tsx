import { Link } from "@tanstack/react-router";
import type { JSX, ReactNode } from "react";

import { Mono, Spoken, WeatherAttribution } from "../../../../ui";
import type { B2Header, B2View, CallReading, Line } from "../../evidence";
import type { ScreenFacts } from "../facts";
import { SCREEN_WORDS, tagWords } from "../words";
import { CallCount } from "./CallCount";
import { DrawnLine, WhenLine } from "./DrawnLine";
import { KitParagraph, KitPieces } from "./KitPieces";
import { ScreenHeadline } from "./ScreenHeadline";
import { WhyNots } from "./WhyNots";

/**
 * What the route puts into the screen, since the Call's view model cannot.
 */
export interface CallScreenSlots {
  /**
   * The hour line: "TOMORROW · 6:10 AM · STEADY". See `WhenLine`.
   */
  when: ReactNode;
  /**
   * B2's "RUNNERS IN THESE CONDITIONS" block. It is the feed's component
   * (Round 62, 367), so the route renders it and hands it in; absent, as
   * under five runners, nothing is drawn in its place.
   */
  sameConditions: ReactNode;
}

interface CallScreenProps {
  view: B2View;
  facts: ScreenFacts;
  /**
  Below the threshold the screen draws the count alone, and fills no slot.
  */
  slots?: CallScreenSlots | undefined;
  hasVerdicts?: boolean | undefined;
  reading?: CallReading | undefined;
}

type CallHeader = Extract<B2Header, { kind: "call" }>;

/**
 * Screen B2, the Call's answer, in its four states, over the view model
 * (`b2View`) and the facts the boards need beside it (`screenFacts`):
 *
 * - **the Call**, confident or probable (Round 62, "B2 probable"): the
 *   hour line, the verb, the confidence chip, the kit, the hi-viz
 *   paragraph, the feed's block, the why-nots;
 * - **a borrowed Call at home** (C1b, 363.3 and Round 63, 371): BORROWED
 *   CALL in the heading over the verb, the field's sentence under it, and
 *   no chip;
 * - **no forecast** (C0a, 371): NO FORECAST in the heading over the verb,
 *   and under it the sentence and the chip with no "IN BAND";
 * - **below the threshold** (C0b): the count alone.
 *
 * It formats nothing and decides no wording: every string is the view's
 * or a Round 62 or 63 ruling's (`SCREEN_WORDS`). Each part is absent when the
 * view has nothing for it; none is hidden by state. So C1b and C0a carry
 * no paragraph because the engine has no sentence there, and why-nots show
 * wherever the view offers one.
 *
 * A Call with a forecast reads its hour under the heading (R65·378):
 * `reading` is `callReading` over the request's conditions, which the
 * result does not carry, so the route passes it.
 *
 * Pure: no server function, loader, clock or binding; `/call` mounts it
 * (design 361). The feed's block sits between the paragraph and the why-nots, as
 * the Call Epic's B2 orders them (the owner's call: design 302, Q9).
 */
export function CallScreen({
  view,
  facts,
  slots,
  hasVerdicts,
  reading,
}: Readonly<CallScreenProps>): JSX.Element {
  const { header } = view;
  if (header.kind === "count") {
    return <CallCount header={header} hasVerdicts={hasVerdicts} />;
  }
  return (
    <div data-part="call" className="flex flex-col gap-6">
      <CallTop
        header={header}
        noForecast={facts.noForecast}
        hasPlace={facts.hasPlace}
        when={slots?.when}
        reading={reading}
      />
      <KitPieces pieces={view.pieces} />
      <KitParagraph text={view.paragraph} />
      {slots?.sameConditions}
      <WhyNots rows={facts.whyNots} />
    </div>
  );
}

/**
 * What a Call's heading says before its verb (Round 63, 371): the
 * qualifier, inside the screen's one `h1` as a MONO.xs tag over the verb,
 * so a runner moving by heading hears it. BORROWED CALL is hi-viz on ink
 * and NO FORECAST an ink outline. A Call with neither has no tag.
 */
interface Qualifier {
  text: string;
  isBorrowed: boolean;
}

/**
 * The heading, then what stands under it, by state. The hour line is
 * over the `h1` in every state: it says when, not what the Call is.
 *
 * - **No forecast** (C0a): NO FORECAST in the heading, and under it the
 *   sentence with the chip over all the runner's runs.
 * - **A header with a body** (C1b's borrowed Call): its title in the
 *   heading and its body in the field under it, so no chip repeats the
 *   title.
 * - **Otherwise**: the confidence chip under the verb.
 *
 * With a forecast, the hour's reading closes the heading's block (R65·378).
 * With none there is no reading to draw.
 */
function CallTop({
  header,
  noForecast,
  hasPlace,
  when,
  reading,
}: Readonly<{
  header: CallHeader;
  noForecast: Line | undefined;
  /**
  `ScreenFacts`' `hasPlace`: none, and the no-forecast note says why.
  */
  hasPlace: boolean | undefined;
  when: ReactNode;
  reading: CallReading | undefined;
}>): JSX.Element {
  if (noForecast !== undefined) {
    return (
      <CallHeading
        verb={header.verb}
        qualifier={{ text: SCREEN_WORDS.noForecast, isBorrowed: false }}
        when={when}
      >
        <NoForecastNote chip={noForecast} isPlaceless={hasPlace === false} />
      </CallHeading>
    );
  }
  if (header.body !== undefined) {
    return (
      <CallHeading
        verb={header.verb}
        qualifier={{ text: header.title.shown, isBorrowed: true }}
        when={when}
      >
        <BorrowedField body={header.body} />
        <HourReading reading={reading} />
      </CallHeading>
    );
  }
  return (
    <CallHeading verb={header.verb} when={when}>
      <ConfidenceChip line={header.title} />
      <HourReading reading={reading} />
    </CallHeading>
  );
}

/**
 * The verb the kit is introduced with, as the screen's one `h1`
 * (`ScreenHeadline`; Accessibility Contract 04: the Archivo Black
 * headline), under the hour line, with its qualifier's tag over the verb
 * inside it and what the state draws under it.
 *
 * The words are typed in their own case and drawn in capitals, so the
 * heading is heard as its visible words, "Borrowed call, Probably wear",
 * and adds none. The tag's said form carries the comma: it voices the
 * break between the tag and the verb, which the page draws as a line.
 */
function CallHeading({
  verb,
  qualifier,
  when,
  children,
}: Readonly<{
  verb: string;
  qualifier?: Qualifier | undefined;
  when: ReactNode;
  children: ReactNode;
}>): JSX.Element {
  return (
    <div data-part="heading" className="flex flex-col gap-2">
      <WhenLine when={when} />
      <ScreenHeadline className="m-0 flex flex-col gap-2 font-display text-display uppercase">
        <QualifierTag qualifier={qualifier} />
        <span>{verb}</span>
      </ScreenHeadline>
      {children}
    </div>
  );
}

/**
 * The tag's words, drawn in MONO.xs and said with a comma (`tagWords`).
 */
function QualifierWords({ text }: Readonly<{ text: string }>): JSX.Element {
  return (
    <Mono step="xs">
      <Spoken {...tagWords(text)} />
    </Mono>
  );
}

function QualifierTag({
  qualifier,
}: Readonly<{ qualifier: Qualifier | undefined }>): JSX.Element | undefined {
  if (qualifier === undefined) return undefined;
  return qualifier.isBorrowed ? (
    <span
      data-ground="ink"
      className="self-start bg-ground px-2 py-1 text-hiviz-text"
    >
      <QualifierWords text={qualifier.text} />
    </span>
  ) : (
    <span className="self-start border border-ink px-2 py-1">
      <QualifierWords text={qualifier.text} />
    </span>
  );
}

/**
 * The chip is ink on paper for PROBABLE as for CONFIDENT (Round 62,
 * 363.1): a MONO.xs line in a hairline-weight ink box that hugs it.
 */
function ConfidenceChip({ line }: Readonly<{ line: Line }>): JSX.Element {
  return (
    <Mono step="xs" className="self-start border border-ink px-2 py-1">
      <DrawnLine line={line} />
    </Mono>
  );
}

/**
 * C1b's field under the heading (Round 62, 363.1 and 363.3; Round 63,
 * 371): the one block that is hi-viz on ink, because it is the app saying
 * whose runs the Call leans on. Its title is the heading's tag now, so it
 * carries the body's sentence alone; the body names a band, so it is
 * drawn one way and said another. No place, altitude or UV: the Call is
 * at home.
 */
function BorrowedField({ body }: Readonly<{ body: Line }>): JSX.Element {
  return (
    <p
      data-ground="ink"
      data-part="borrowed"
      className="m-0 bg-ground p-4 text-body text-hiviz-text"
    >
      <Spoken shown={body.shown} said={body.said} />
    </p>
  );
}

/**
 * C0a with no forecast (Round 63, 371, superseding Round 62's card): the
 * sentence saying so under the heading, then the chip over all the
 * runner's runs, PROBABLE · [N RUNS]. It holds no forecast and no
 * reading, so it carries no weather credit.
 *
 * With no place to ask a forecast for, there is none until one is added:
 * the sentence says so (the owner's wording, 2026-12-24), and "Add where
 * you run" goes under it, to How you run, as a run with no place offers
 * it (Round 62 · 354).
 */
function NoForecastNote({
  chip,
  isPlaceless,
}: Readonly<{ chip: Line; isPlaceless: boolean }>): JSX.Element {
  return (
    <div data-part="no-forecast" className="flex flex-col gap-2">
      <p className="m-0 text-body text-quiet">
        {isPlaceless ? SCREEN_WORDS.noPlaceBody : SCREEN_WORDS.noForecastBody}
      </p>
      {isPlaceless ? <AddPlace /> : undefined}
      <ConfidenceChip line={chip} />
    </div>
  );
}

/**
 * "Add where you run", to How you run, where a place is added: the text
 * link a run with no place offers (Round 62 · 354), in its look.
 */
function AddPlace(): JSX.Element {
  return (
    <Link
      to="/onboarding/settings/$section"
      params={{ section: "calibration" }}
      className="target flex items-center self-start text-small font-semibold text-ink underline underline-offset-4"
    >
      Add where you run
    </Link>
  );
}

/**
 * The hour's reading (R65·378): feels-like leads, "Feels 36° damp" at
 * TYPE.lead, then "AIR 41°" in MONO.xs at ink-2 (`--quiet`), on one
 * baseline, wrapping as the board's row does. Each part is drawn one way
 * and said another. The numbers are Visual Crossing's forecast, so the
 * row ends with its credit, as a card's conditions strip does (D-144).
 */
function HourReading({
  reading,
}: Readonly<{ reading: CallReading | undefined }>): JSX.Element | undefined {
  if (reading === undefined) return undefined;
  return (
    <p
      data-part="reading"
      className="m-0 flex flex-wrap items-baseline gap-x-2"
    >
      <span className="text-lead font-bold">
        <Spoken {...reading.feels} />
      </span>
      <Mono step="xs" className="text-quiet">
        <Spoken {...reading.air} />
      </Mono>
      <WeatherAttribution isCompact />
    </p>
  );
}
