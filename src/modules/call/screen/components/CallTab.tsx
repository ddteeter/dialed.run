import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import { ACTION_PRIMARY, PhoneBell, Spoken } from "../../../../ui";
import type { CallTabAsk } from "../../ask";
import type { CallTabView } from "../view";
import { SCREEN_WORDS, whenWords } from "../words";
import { CallConditions } from "./CallConditions";
import { CallHeader } from "./CallHeader";
import { CallScreen } from "./CallScreen";
import { CoverageRungs } from "./CoverageRungs";

/**
 * The Call tab (design 361), in its two states, under one plain title.
 *
 * "The Call" is the tab's title and not a heading (Round 69, 371.1): the
 * verb with its tag, or C0b's count, is the screen's one `h1`. The title
 * row ends in the phone's bell, as K's did (Design 169.1).
 *
 * - **Below the threshold** (363.5): C0b's card, YOUR COVERAGE, then
 *   "Log a run". MEANWHILE and K's "The Call arrives in the next
 *   release." are gone.
 * - **Over it**: C0's header (366.4), then the Call for the hour asked
 *   with B2's runners block in its slot (367.4), then YOUR COVERAGE.
 */
export function CallTab({
  tab,
  onAsk,
}: Readonly<{
  tab: CallTabView;
  onAsk: (ask: CallTabAsk) => void;
}>): JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-3">
        <p
          data-part="title"
          className="m-0 font-display text-heading text-quiet"
        >
          {SCREEN_WORDS.title}
        </p>
        <PhoneBell />
      </div>
      {tab.state === "count" ? (
        <BelowThreshold tab={tab} />
      ) : (
        <TheCall tab={tab} onAsk={onAsk} />
      )}
    </div>
  );
}

function BelowThreshold({
  tab,
}: Readonly<{ tab: Extract<CallTabView, { state: "count" }> }>) {
  return (
    <>
      <CallScreen
        view={tab.view}
        facts={tab.facts}
        hasVerdicts={tab.hasVerdicts}
      />
      <CoverageRungs rungs={tab.coverage} />
      <Link to="/runs/new" className={`target ${ACTION_PRIMARY} no-underline`}>
        {SCREEN_WORDS.logRun}
      </Link>
    </>
  );
}

function TheCall({
  tab,
  onAsk,
}: Readonly<{
  tab: Extract<CallTabView, { state: "call" }>;
  onAsk: (ask: CallTabAsk) => void;
}>) {
  return (
    <>
      <CallHeader
        key={`${tab.day} ${tab.at} ${tab.effort}`}
        day={tab.day}
        at={tab.at}
        usual={tab.usual}
        isUtc={tab.isUtc}
        effort={tab.effort}
        unit={tab.unit}
        onAsk={onAsk}
      />
      <div className="border-t border-hairline pt-4">
        <CallScreen
          view={tab.view}
          facts={tab.facts}
          reading={tab.reading}
          slots={{
            when: (
              <Spoken {...whenWords(tab.day, tab.at, tab.isUtc, tab.effort)} />
            ),
            sameConditions: <CallConditions runners={tab.runners} />,
          }}
        />
      </div>
      <CoverageRungs rungs={tab.coverage} />
    </>
  );
}
