/**
 * Garmin Connect's Personal API, as phase 1 of plan 160 calls it: an
 * access token from the key, the runner's recent runs, and one run's
 * original `.FIT` (shapes from Garmin's published OpenAPI spec and the
 * 2026-10-24 spike; see plan 160's open questions).
 *
 * One attempt per call, ten seconds each, and every answer parsed (laws 3
 * and 4). Every way a call can fail is one `GarminUnavailable`: the runner
 * sees one sentence ("Garmin didn't answer.") and taps again, and the
 * `reason` is for Sentry. Neither a token nor a response body ever goes in
 * it (law 7).
 *
 * The token is fetched per call, not cached: it lives 24 hours, but rate
 * limits are undocumented and nothing here polls, so two requests per tap
 * is cheaper than the state a cache would need.
 */
import { z } from "zod";

import { RUN_METERS_MAX, RUN_SECONDS_MAX } from "../../../lib/contracts";
import { readCappedBytes, readCappedText } from "../../../lib/read-capped";
import { PROVIDER_ID_MAX, listUpTo, textUpTo } from "../../../lib/sized";
import { MAX_IMPORT_BYTES } from "../upload-limits";
import { onlyFileIn } from "./unzip";

export const GARMIN_PERSONAL_ORIGIN = "https://personal.connectapi.garmin.com";

/**
The three calls, shared with the e2e stub and `npm run garmin:check`.
*/
export const GARMIN_PATHS = {
  token: "/personalapitoken-service/personal-api/personal-api-key/token",
  list: "/activitylist-service/activities/search/activities",
  download: "/download-service/files/activity/",
} as const;
const TIMEOUT_MS = 10_000;

/**
 * The most of a download that is read (SA-L17): a zip holding one file of
 * at most `MAX_IMPORT_BYTES`, with room for its headers and a stored
 * (uncompressed) entry. Past it the read stops.
 */
export const MAX_DOWNLOAD_BYTES = MAX_IMPORT_BYTES + 1024 * 1024;

export class GarminUnavailable extends Error {
  readonly reason: string;

  constructor(reason: string, options?: { cause?: unknown }) {
    super("Garmin didn't answer.", options);
    this.name = "GarminUnavailable";
    this.reason = reason;
  }
}

/**
One run as the picker lists it.
*/
export interface GarminActivity {
  activityId: string;
  /**
  Epoch seconds.
  */
  startedAt: number;
  distanceM: number;
  /**
  Elapsed, as the run's own `duration_s` is (D-111).
  */
  durationS: number;
}

/**
 * The most of the token's answer that is read, and the longest token
 * taken from it: eight times a long signed token.
 */
export const TOKEN_MAX_BYTES = 8192;

/**
 * The most runs a list may hold, twenty times what the picker asks for,
 * and the most of the list that is read: ten kilobytes a run, several
 * times a summary's 95 fields.
 */
export const ACTIVITIES_MAX = 200;
export const LIST_MAX_BYTES = 2_097_152;

/**
The length of a start time as Garmin writes it.
*/
const START_TIME_LENGTH = 19;

// The summary has 95 fields; these are the ones the picker reads. Heart
// rate, power and training effect are among the rest and are never read.
// A run is held to what any run of ours may be, and its id to what a
// number holds exactly.
const activitySchema = z.object({
  activityId: z.number().int().positive().lte(PROVIDER_ID_MAX),
  // "yyyy-MM-dd HH:mm:ss", in UTC, with no offset written. No anchors:
  // the pattern is START_TIME_LENGTH characters, all the text may hold.
  startTimeGMT: textUpTo(START_TIME_LENGTH).regex(
    /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/u,
  ),
  distance: z.number().nonnegative().lte(RUN_METERS_MAX),
  duration: z.number().positive().lte(RUN_SECONDS_MAX),
});
// Each summary on its own: one that is not a run of ours is left out of
// the list (undefined here), and the rest are still listed.
const activityListSchema = listUpTo(
  activitySchema.optional().catch(undefined),
  ACTIVITIES_MAX,
);

// Opaque to us. It is checked only against what can follow "Bearer " in
// a header (RFC 6750's b64token), so an HTML error page or a sentence
// answered with a 200 fails here, named, not as the next call's 401.
const tokenSchema = textUpTo(TOKEN_MAX_BYTES)
  .trim()
  .regex(/^[\w.~+/-]+=*$/u);

function activityFrom(summary: z.infer<typeof activitySchema>): GarminActivity {
  return {
    activityId: String(summary.activityId),
    startedAt: Date.parse(`${summary.startTimeGMT.replace(" ", "T")}Z`) / 1000,
    distanceM: summary.distance,
    durationS: Math.round(summary.duration),
  };
}

/**
The runs a list held, and how many of its summaries were left out.
*/
export interface RecentRuns {
  runs: GarminActivity[];
  dropped: number;
}

export interface GarminApi {
  /**
  The runner's most recent runs, newest first. A summary that is not a
  run of ours is left out and counted; a list of nothing but those is
  unavailable.
  */
  recentRuns(limit: number): Promise<RecentRuns>;
  /**
  One run's original `.FIT`, out of the zip it comes in.
  */
  fitFile(activityId: string): Promise<ArrayBuffer>;
}

export function createGarminApi(
  apiKey: string,
  origin: string = GARMIN_PERSONAL_ORIGIN,
  fetchImpl: typeof fetch = fetch,
): GarminApi {
  async function call(
    step: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetchImpl(`${origin}${path}`, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new GarminUnavailable(`${step}: unreachable`, { cause: error });
    }
    if (!response.ok) {
      throw new GarminUnavailable(`${step}: HTTP ${String(response.status)}`);
    }
    return response;
  }

  async function bearer(): Promise<string> {
    const response = await call("token", GARMIN_PATHS.token, {
      method: "POST",
      headers: { Authorization: `ApiKey ${apiKey}` },
    });
    // Plain text, not JSON (the spike).
    const answer = await readCappedText(
      response,
      TOKEN_MAX_BYTES,
      (detail) => new GarminUnavailable(`token: ${detail}`),
    );
    const token = tokenSchema.safeParse(answer);
    if (!token.success) throw new GarminUnavailable("token: not a token");
    return `Bearer ${token.data}`;
  }

  return {
    async recentRuns(limit) {
      const query = new URLSearchParams({
        start: "0",
        limit: String(limit),
        // Includes trail and treadmill running (the spike).
        activityType: "running",
      });
      const response = await call("list", `${GARMIN_PATHS.list}?${query}`, {
        headers: { Authorization: await bearer() },
      });
      const answer = await readCappedText(
        response,
        LIST_MAX_BYTES,
        (detail) => new GarminUnavailable(`list: ${detail}`),
      );
      let body: unknown;
      try {
        body = JSON.parse(answer);
      } catch (error) {
        throw new GarminUnavailable("list: not JSON", { cause: error });
      }
      const parsed = activityListSchema.safeParse(body);
      if (!parsed.success) {
        throw new GarminUnavailable("list: unexpected shape", {
          cause: parsed.error,
        });
      }
      const summaries = parsed.data.filter((summary) => summary !== undefined);
      if (summaries.length === 0 && parsed.data.length > 0) {
        throw new GarminUnavailable("list: unexpected shape");
      }
      return {
        runs: summaries.map((summary) => activityFrom(summary)),
        dropped: parsed.data.length - summaries.length,
      };
    },

    async fitFile(activityId) {
      const response = await call(
        "download",
        `${GARMIN_PATHS.download}${encodeURIComponent(activityId)}`,
        { headers: { Authorization: await bearer() } },
      );
      try {
        const zip = await readCappedBytes(
          response,
          MAX_DOWNLOAD_BYTES,
          (detail) => new Error(`download ${detail}`),
        );
        return await onlyFileIn(zip.buffer);
      } catch (error) {
        throw new GarminUnavailable("download: not one file", {
          cause: error,
        });
      }
    },
  };
}
