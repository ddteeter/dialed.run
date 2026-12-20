import { describe, expect, it } from "vitest";

import type { ParseTally, RunDraft } from "../../src/lib/contracts";
import {
  PAUSE_GAP_S,
  STOPPED_SPEED_MPS,
  gpxSource,
} from "../../src/modules/runs/parsers/gpx";
import {
  ELEVATION_HYSTERESIS_M,
  NO_TRACK_MESSAGE,
  PARSE_FAILURE_MESSAGE,
  RunParseError,
} from "../../src/modules/runs/parsers/shared";
import { MAX_XML_NODES } from "../../src/modules/runs/parsers/xml-events";
import pausedClimbGpx from "./fixtures/paused-climb.gpx?raw";
import { nodesIn } from "./xml-nodes";

/**
 * Every way a GPX file can be wrong.
 *
 * `parsers.test.ts` walks one good file and one malformed one, which
 * leaves fifty mutants alive: every narrowing guard inside the trackpoint
 * walk could be widened, and each of the six failure reasons could be
 * blanked. The reasons are the maintainer-facing half — the user always
 * reads the same sentence — and blanking them puts the app back where it
 * was, with one message recorded nineteen ways.
 */

function bytesOf(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

/**
A GPX document wrapping the given `<trkseg>` body.
*/
function gpxWith(segments: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test"><trk><name>Test</name>${segments}</trk></gpx>`;
}

function point(lat: number, time: string): string {
  return `<trkpt lat="${String(lat)}" lon="-93.27"><time>${time}</time></trkpt>`;
}

const START = "2026-01-15T07:00:00Z";
const LATER = "2026-01-15T07:30:00Z";

/**
The parse failure's maintainer-facing reason.
*/
function parse(text: string): Promise<RunDraft> {
  return gpxSource.parse(bytesOf(text));
}

async function failureFrom(
  attempt: () => Promise<unknown>,
): Promise<RunParseError> {
  try {
    await attempt();
  } catch (error) {
    if (error instanceof RunParseError) return error;
    throw error;
  }
  throw new Error("expected the parse to fail");
}

/**
 * The runner's sentence a failure earns (round 22): a file that read and
 * held no track says so; anything else could not be read.
 */
function sentenceFor(reason: string): string {
  return /fewer than 2 track points|non-positive duration/u.test(reason)
    ? NO_TRACK_MESSAGE
    : PARSE_FAILURE_MESSAGE;
}

async function reasonFor(text: string): Promise<string> {
  const failure = await failureFrom(() => parse(text));
  expect(failure.message).toBe(sentenceFor(failure.reason));
  return failure.reason;
}

describe("gpx: a well-formed track", () => {
  it("reads the start, the duration and the distance off the points", async () => {
    const draft = await parse(
      gpxWith(`<trkseg>${point(44.98, START)}${point(45, LATER)}</trkseg>`),
    );

    expect(draft.startedAt).toBe(Math.floor(Date.parse(START) / 1000));
    expect(draft.durationS).toBe(1800);
    expect(draft.distanceM).toBeCloseTo(2224, -2);
    expect(draft.lat).toBeCloseTo(44.98, 6);
    expect(draft.lng).toBeCloseTo(-93.27, 6);
    expect(draft.indoor).toBe(false);
  });

  it("sums every segment of every track", async () => {
    // One `<trk>` with two `<trkseg>`s is a paused run; two `<trk>`s is a
    // multi-sport export. Both are one run's worth of points.
    const oneSegment = await parse(
      gpxWith(`<trkseg>${point(44.98, START)}${point(45, LATER)}</trkseg>`),
    );
    const twoSegments = await parse(
      gpxWith(
        `<trkseg>${point(44.98, START)}${point(44.99, "2026-01-15T07:15:00Z")}</trkseg>` +
          `<trkseg>${point(44.99, "2026-01-15T07:16:00Z")}${point(45, LATER)}</trkseg>`,
      ),
    );

    expect(twoSegments.distanceM).toBeCloseTo(oneSegment.distanceM, 0);
    expect(twoSegments.durationS).toBe(1800);
  });

  it("skips a trackpoint missing any of its three fields", async () => {
    // A point with no time cannot be ordered, and one with no position
    // cannot be measured. Both are dropped rather than read as zero.
    const withGaps = await parse(
      gpxWith(
        `<trkseg>${point(44.98, START)}` +
          `<trkpt lat="45" lon="-93.27"></trkpt>` +
          `<trkpt lon="-93.27"><time>${LATER}</time></trkpt>` +
          `<trkpt lat="45"><time>${LATER}</time></trkpt>` +
          `${point(45, LATER)}</trkseg>`,
      ),
    );

    expect(withGaps.durationS).toBe(1800);
    expect(withGaps.distanceM).toBeCloseTo(2224, -2);
  });

  it("ignores a trackpoint that is not an element", async () => {
    const withText = await parse(
      gpxWith(
        `<trkseg>${point(44.98, START)}<trkpt>stray text</trkpt>${point(45, LATER)}</trkseg>`,
      ),
    );
    expect(withText.durationS).toBe(1800);
  });
});

describe("gpx: every way it refuses", () => {
  it("says when the bytes are not valid text", async () => {
    const notText = new Uint8Array([0xff, 0xfe, 0x00, 0x00]).buffer;
    await expect(gpxSource.parse(notText)).rejects.toThrow(
      PARSE_FAILURE_MESSAGE,
    );
    const failure = await failureFrom(() => gpxSource.parse(notText));
    expect(failure.reason).toContain("not valid");
    expect(failure.cause).toBeDefined();
  });

  it("says when there are fewer than two usable points", async () => {
    const single = await reasonFor(
      gpxWith(`<trkseg>${point(44.98, START)}</trkseg>`),
    );
    expect(single).toContain("fewer than 2 track points");
    expect(await reasonFor(gpxWith("<trkseg></trkseg>"))).toContain(
      "fewer than 2 track points",
    );
  });

  it("says when there is no track at all", async () => {
    expect(await reasonFor('<?xml version="1.0"?><gpx></gpx>')).toContain(
      "fewer than 2 track points",
    );
    expect(await reasonFor('<?xml version="1.0"?><other/>')).toContain(
      "fewer than 2 track points",
    );
  });

  it("says when the track has no duration or no distance", async () => {
    // Two points at the same instant, and two at the same place. Either
    // one produces a run that is not a run.
    const noTime = await reasonFor(
      gpxWith(`<trkseg>${point(44.98, START)}${point(45, START)}</trkseg>`),
    );
    const noDistance = await reasonFor(
      gpxWith(`<trkseg>${point(44.98, START)}${point(44.98, LATER)}</trkseg>`),
    );
    expect(noTime).toContain("non-positive duration or distance");
    expect(noDistance).toContain("non-positive duration or distance");
  });

  it("says when time runs backwards", async () => {
    const backwards = await reasonFor(
      gpxWith(`<trkseg>${point(44.98, LATER)}${point(45, START)}</trkseg>`),
    );
    expect(backwards).toContain("non-positive duration or distance");
  });

  it("says when the assembled run is not one the contract accepts", async () => {
    // A latitude past the pole reaches the schema, not a guard here — and
    // that is the last thing between a corrupt file and a stored run.
    const outOfRange = await reasonFor(
      gpxWith(`<trkseg>${point(91, START)}${point(92, LATER)}</trkseg>`),
    );
    expect(outOfRange).toContain("runDraftSchema");
  });

  it("refuses a file that declares entities, before any is used", async () => {
    // An *internal* entity is how to see it: with expansion, `&later;`
    // becomes a valid timestamp and this file parses. The DOCTYPE that
    // declares it is refused, so the point's time is never read at all.
    const withEntity = `<?xml version="1.0"?>
<!DOCTYPE gpx [<!ENTITY later "${LATER}">]>
<gpx><trk><trkseg>${point(44.98, START)}<trkpt lat="45" lon="-93.27"><time>&later;</time></trkpt></trkseg></trk></gpx>`;

    expect(await reasonFor(withEntity)).toBe("gpx: a DOCTYPE");
  });

  it("keeps the underlying failure as the cause", async () => {
    // The reason says which of the ways this was; the cause is what the
    // library actually complained about.
    // An attribute value that outgrows the reader's buffer.
    const rejected = gpxWith(
      `<trkseg><trkpt lat="${"4".repeat(200_000)}" lon="-93.27"/></trkseg>`,
    );
    const xmlFailure = await failureFrom(() => parse(rejected));
    expect(xmlFailure.reason).toContain("XML parser threw");
    expect(xmlFailure.cause).toBeDefined();

    const outOfRange = gpxWith(
      `<trkseg>${point(91, START)}${point(92, LATER)}</trkseg>`,
    );
    const schemaFailure = await failureFrom(() => parse(outOfRange));
    expect(schemaFailure.cause).toBeDefined();
  });

  it("names the format in the reason, not just the failure", async () => {
    // GPX and TCX share the decode step; the reason is how a maintainer
    // tells which file class is failing.
    const failure = await failureFrom(() =>
      parse('<?xml version="1.0"?><other/>'),
    );
    expect(failure.reason.startsWith("gpx:")).toBe(true);

    // Including the shared decode step, which takes the format as an
    // argument — the one place the two parsers could report each other's.
    const rejected = `<?xml version="1.0"?>
<!DOCTYPE gpx [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<gpx/>`;
    const shared = await failureFrom(() => parse(rejected));
    expect(shared.reason.startsWith("gpx:")).toBe(true);
  });

  it("ignores a track or segment that is not an element", async () => {
    const textTrack = await reasonFor(
      '<?xml version="1.0"?><gpx><trk>plain text</trk></gpx>',
    );
    const textSegment = await reasonFor(gpxWith("<trkseg>plain text</trkseg>"));
    expect(textTrack).toContain("fewer than 2 track points");
    expect(textSegment).toContain("fewer than 2 track points");
  });
});

// Metres per degree of latitude, as the haversine reads a step due north.
const METRES_PER_DEGREE = (6_371_000 * Math.PI) / 180;
const BASE_MS = Date.parse(START);

/**
A point `metres` north of the start, `seconds` into the run.
*/
function at(metres: number, seconds: number, ele?: number): string {
  const lat = 44.98 + metres / METRES_PER_DEGREE;
  const time = new Date(BASE_MS + seconds * 1000).toISOString();
  const elevation = ele === undefined ? "" : `<ele>${String(ele)}</ele>`;
  return `<trkpt lat="${String(lat)}" lon="-93.27">${elevation}<time>${time}</time></trkpt>`;
}

/**
Parses a track of the given segments, each a list of points.
*/
function parseSegments(...segments: string[][]): Promise<RunDraft> {
  const body = segments
    .map((points) => `<trkseg>${points.join("")}</trkseg>`)
    .join("");
  return parse(gpxWith(body));
}

/**
One segment, a point every 5 s and 15 m apart, at each of these altitudes.
*/
function parseAltitudes(altitudes: readonly number[]): Promise<RunDraft> {
  return parseSegments(
    altitudes.map((ele, index) => at(index * 15, index * 5, ele)),
  );
}

describe("gpx: moving time, pauses left out (D-111)", () => {
  it("leaves out a stand-still and a segment break, and counts a gap run through", async () => {
    const draft = await parse(pausedClimbGpx);

    expect(draft.durationS).toBe(340);
    expect(draft.movingS).toBe(70);
  });

  it("counts a gap of exactly the pause threshold as recording, however still", async () => {
    // Ten seconds stood still, then five moving: a watch recording every
    // ten seconds is not paused between its points.
    expect(PAUSE_GAP_S).toBe(10);
    const draft = await parseSegments([at(0, 0), at(0, 10), at(15, 15)]);
    expect(draft.movingS).toBe(15);
  });

  it("leaves out a still gap one second longer", async () => {
    const draft = await parseSegments([at(0, 0), at(0, 11), at(15, 16)]);
    expect(draft.movingS).toBe(5);
  });

  it("counts a long gap covered at the stopped speed, and leaves out a slower one", async () => {
    // 40 s at 0.5 m/s is 20 m. Covering exactly that is moving; a metre
    // less is stood still. Distance is read in whole metres.
    expect(STOPPED_SPEED_MPS).toBe(0.5);
    const atSpeed = await parseSegments([at(0, 0), at(20, 40), at(35, 45)]);
    const slower = await parseSegments([at(0, 0), at(19.4, 40), at(34.4, 45)]);

    expect(atSpeed.movingS).toBe(45);
    expect(slower.movingS).toBe(5);
  });

  it("leaves out the time across a segment break, however short", async () => {
    const draft = await parseSegments(
      [at(0, 0), at(15, 5)],
      [at(24, 8), at(39, 13)],
    );

    expect(draft.durationS).toBe(13);
    expect(draft.movingS).toBe(10);
  });

  it("stores no moving time when every gap was a pause", async () => {
    // A sparse file walked slowly reads as all pause. Nothing measured is
    // not zero: the read API falls back to the duration.
    const draft = await parseSegments([at(0, 0), at(60, 300)]);

    expect(draft.durationS).toBe(300);
    expect(draft.movingS).toBeUndefined();
  });
});

/**
A climb sampled every 20 s for `minutes`: 9 metres north and `rise`
metres up between each point, or no altitude at all when `rise` is omitted.
*/
function sparseClimb(minutes: number, rise?: number): Promise<RunDraft> {
  const count = (minutes * 60) / 20 + 1;
  return parseSegments(
    Array.from({ length: count }, (_, index) =>
      at(
        index * 9,
        index * 20,
        rise === undefined ? undefined : 100 + index * rise,
      ),
    ),
  );
}

describe("gpx: a slow climb is not a pause", () => {
  it("measures the move through the climb where both points have an altitude", async () => {
    // 9 m over the ground in 20 s is 0.45 m/s, under the stopped speed;
    // with 5 m of climb it is 10.3 m, which is not.
    const steep = await sparseClimb(5, 5);
    const groundOnly = await sparseClimb(5);

    expect(steep.movingS).toBe(300);
    expect(groundOnly.movingS).toBeUndefined();
  });

  it("measures the ground alone when either point has no altitude", async () => {
    const draft = await parseSegments([
      at(0, 0, 100),
      at(9, 20),
      at(18, 40, 110),
    ]);
    expect(draft.movingS).toBeUndefined();
  });

  it("still reads a 0.45 m/s climb as all pause (the threshold under review)", async () => {
    // The review's case: twenty minutes at 0.45 m/s, a point every 20 s, on
    // a 30% grade. Through the climb that is 9.4 m a gap, under the
    // 10 m the stopped speed asks of 20 s, so every gap is a pause and no
    // moving time is stored. Whether STOPPED_SPEED_MPS should come down is
    // the owner's call; if it does, this is the test that flips.
    expect(STOPPED_SPEED_MPS).toBe(0.5);
    const draft = await sparseClimb(20, 2.7);

    expect(draft.durationS).toBe(1200);
    expect(draft.movingS).toBeUndefined();
  });
});

describe("gpx: the climb (D-111)", () => {
  it("reads a jittery flat track as no climb", async () => {
    // GPS altitude on a flat loop: every rise is under the threshold.
    expect(ELEVATION_HYSTERESIS_M).toBe(10);
    const jitter = [100, 103, 98.5, 102, 99, 103.4, 98.6, 101, 100.2, 103];
    const draft = await parseAltitudes(jitter);

    expect(draft.elevationGainM).toBe(0);
  });

  it("reads a real climb in full, through the noise on it", async () => {
    const climb = [100, 104, 103, 109, 112, 111, 118, 124, 123, 131, 150];
    const draft = await parseAltitudes(climb);

    expect(draft.elevationGainM).toBe(50);
  });

  it("reads the climb in the fixture, across its segment break", async () => {
    const draft = await parse(pausedClimbGpx);
    expect(draft.elevationGainM).toBe(30);
  });

  it("skips points with no altitude, and says nothing without two", async () => {
    const partial = await parseSegments([
      at(0, 0, 100),
      at(15, 5),
      at(30, 10, 112),
    ]);
    const one = await parseSegments([at(0, 0, 100), at(15, 5)]);
    const none = await parseSegments([at(0, 0), at(15, 5)]);

    expect(partial.elevationGainM).toBe(12);
    expect(one.elevationGainM).toBeUndefined();
    expect(none.elevationGainM).toBeUndefined();
  });

  it("keeps a run whose altitudes say more climb than any run has, without the climb", async () => {
    // Altitudes a broken sensor wrote: the track and its time still stand.
    const broken = [100, 100, 100, 2_000_100, 2_000_100, 2_000_100];
    const draft = await parseAltitudes(broken);

    expect(draft.elevationGainM).toBeUndefined();
    expect(draft.durationS).toBe(25);
    expect(draft.distanceM).toBeGreaterThan(0);
  });
});

const EMPTY_TRACK = gpxWith("<trkseg></trkseg>");
const OVER_THE_BUDGET = `gpx: more than ${String(MAX_XML_NODES)} tags and attributes`;

/**
 * A file of exactly `nodes` tags and attributes: the wrapper's, then as
 * many of `each` as fit, then empty elements for what is left.
 */
function fileOfNodes(nodes: number, each = "<a/>"): string {
  const rest = nodes - nodesIn(EMPTY_TRACK);
  const whole = Math.floor(rest / nodesIn(each));
  const left = rest - whole * nodesIn(each);
  return gpxWith(
    `<trkseg>${each.repeat(whole)}${"<a/>".repeat(left)}</trkseg>`,
  );
}

describe("gpx: the tag and attribute budget (SA-M29, SA-L23)", () => {
  it("builds a file of the tags and attributes it is asked for", () => {
    expect(nodesIn(fileOfNodes(20))).toBe(20);
    expect(nodesIn(fileOfNodes(26, '<a b="1"/>'))).toBe(26);
  });

  it("tells the tally every tag and attribute it read", async () => {
    const text = gpxWith(
      `<trkseg>${point(44.98, START)}${point(45, LATER)}</trkseg>`,
    );
    const tally: ParseTally = {};
    await gpxSource.parse(bytesOf(text), tally);
    // gpx and its two attributes, trk, name and trkseg; then two points,
    // each a trkpt, its two attributes and a time.
    expect(tally.nodes).toBe(nodesIn(text));
    expect(tally.nodes).toBe(14);
  });

  it("tells the tally how far it read when the file is refused", async () => {
    const tally: ParseTally = {};
    const over = bytesOf(fileOfNodes(MAX_XML_NODES + 1));
    await expect(gpxSource.parse(over, tally)).rejects.toThrow(RunParseError);
    expect(tally.nodes).toBe(MAX_XML_NODES + 1);
  });

  it("refuses a file of tags over the budget", async () => {
    expect(await reasonFor(fileOfNodes(MAX_XML_NODES + 1))).toBe(
      OVER_THE_BUDGET,
    );
  });

  it("parses a file at the budget", async () => {
    // At the budget the file is parsed and fails on its content instead.
    expect(await reasonFor(fileOfNodes(MAX_XML_NODES))).not.toBe(
      OVER_THE_BUDGET,
    );
  });

  it("counts an attribute as it counts a tag", async () => {
    // Half the budget in tags, and an attribute on each: at the budget
    // with the two counted together, and over it by one more.
    const each = '<a b="1"/>';
    expect(await reasonFor(fileOfNodes(MAX_XML_NODES, each))).not.toBe(
      OVER_THE_BUDGET,
    );
    expect(await reasonFor(fileOfNodes(MAX_XML_NODES + 1, each))).toBe(
      OVER_THE_BUDGET,
    );
  });

  it("reads a ten-hour run, a point a second, with time and elevation", async () => {
    const start = Date.parse(START);
    const points = Array.from(
      { length: 36_000 },
      (_, second) =>
        `<trkpt lat="${String(44.98 + second * 1e-6)}" lon="-93.27"><ele>250</ele><time>${new Date(start + second * 1000).toISOString()}</time></trkpt>`,
    );
    const draft = await parse(gpxWith(`<trkseg>${points.join("")}</trkseg>`));
    expect(draft.durationS).toBe(35_999);
  });

  it("never reads an external entity a file declares", async () => {
    // Declared and used as a point's time: the declaration is refused,
    // so nothing is fetched and nothing is put in its place.
    const external = `<?xml version="1.0"?>
<!DOCTYPE gpx [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<gpx><trk><trkseg>${point(44.98, START)}<trkpt lat="45" lon="-93.27"><time>&xxe;</time></trkpt></trkseg></trk></gpx>`;

    expect(await reasonFor(external)).toBe("gpx: a DOCTYPE");
  });

  it("is two million", () => {
    expect(MAX_XML_NODES).toBe(2_000_000);
  });
});
