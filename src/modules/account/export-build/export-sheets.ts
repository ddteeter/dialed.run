/**
 * The export ZIP's eight sheets themselves — one column table each (task
 * 126, ACC-10; round 27 #13), kept apart from the behaviour that resolves
 * photos, formats times and builds each sheet's rows (`./export-files`),
 * and from the CSV/README rendering (`./export-format`).
 *
 * Split out for the same reason `db/schema-*.ts` and
 * `modules/closet/tap-list-data.ts` are (CLAUDE.md, `.fallowrc.jsonc`): a
 * table's rows all share the shape `{ name, about, value }`, so a semantic
 * clone detector reads a run of one sheet's columns as a duplicate of
 * another sheet's run regardless of which fields each actually names.
 * Moving the table here lets `.fallowrc.jsonc` ignore this file without
 * also blinding itself to `export-files.ts`'s real behaviour.
 *
 * **So every column here is a plain field read** of a row `export-files`
 * built — no lookup, no conversion, no branch. Anything that decides a
 * value belongs on the row-building step, where the clone check still
 * reads it.
 *
 * **Every column is written once**, as a name, a sentence and a value, and
 * both the CSV and the README are read from that one table — so a column
 * the CSV gains is a column the README names.
 */
import type { AudienceWord } from "../../../lib/contracts";
import type { ExportData } from "./export";
import type { Sheet } from "./export-format";

type Garment = ExportData["garments"][number];
type Run = ExportData["runs"][number];
type Entry = ExportData["entries"][number];
type KitRow = Entry["kit"][number];

/**
 * `profile.csv`'s one row: the account's address and the day it was made
 * (UTC, already written out), the profile as stored, and its default
 * audience in the UI's word. Each is absent for an account that is gone
 * or never finished onboarding.
 */
export interface ProfileRow {
  readonly account:
    { readonly email: string; readonly joinedAt: string } | undefined;
  readonly profile: ExportData["profile"];
  readonly defaultAudience: AudienceWord | undefined;
  /**
  The effective totals setting: counted when no profile row exists yet.
  */
  readonly countInTotals: boolean | undefined;
}

/**
A run, its start written out (UTC), and the file it was imported from.
*/
export type RunRow = Omit<Run, "startedAt"> & {
  readonly startedAt: string;
  readonly runFile: string | undefined;
};

/**
 * An entry, with its tags and photo names as cells, its time written out
 * and its audience in the UI's word.
 */
export type EntryRow = Omit<
  Entry,
  "tags" | "photos" | "createdAt" | "audience"
> & {
  readonly tags: string;
  readonly photos: string;
  readonly createdAt: string;
  readonly audience: AudienceWord;
};

/**
A garment, its time written out, and its photo's name inside the ZIP.
*/
export type GarmentRow = Omit<Garment, "createdAt"> & {
  readonly createdAt: string;
  readonly photo: string | undefined;
};

/**
A link pasted and not yet added, its time written out.
*/
export interface DraftRow {
  readonly url: string;
  readonly pastedAt: string;
}

/**
One acceptance of the terms, its time written out.
*/
export interface TermsRow {
  readonly version: number;
  readonly acceptedAt: string;
  /**
   * How it was accepted: `page` or `sign-up` (round 29 #17), or nothing
   * for an acceptance recorded before the column existed.
   */
  readonly how: string | undefined;
}

/**
 * One read token, its times written out (UTC) and empty where it has none.
 */
export interface TokenRow {
  readonly name: string;
  readonly scope: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | undefined;
  readonly expiresAt: string | undefined;
  readonly revokedAt: string | undefined;
}

/**
Every sheet's rows, as `export-files` builds them.
*/
export interface ExportRows {
  readonly profile: ProfileRow;
  readonly runs: readonly RunRow[];
  readonly entries: readonly EntryRow[];
  readonly kit: readonly KitRow[];
  readonly garments: readonly GarmentRow[];
  readonly drafts: readonly DraftRow[];
  readonly terms: readonly TermsRow[];
  readonly tokens: readonly TokenRow[];
}

interface ExportSheets {
  readonly profileSheet: Sheet<ProfileRow>;
  readonly runsSheet: Sheet<RunRow>;
  readonly entriesSheet: Sheet<EntryRow>;
  readonly kitSheet: Sheet<KitRow>;
  readonly garmentsSheet: Sheet<GarmentRow>;
  readonly draftsSheet: Sheet<DraftRow>;
  readonly termsSheet: Sheet<TermsRow>;
  readonly tokensSheet: Sheet<TokenRow>;
}

export function buildSheets(rows: ExportRows): ExportSheets {
  const profileSheet: Sheet<ProfileRow> = {
    file: "profile.csv",
    about: "your account and settings, one row.",
    rows: [rows.profile],
    columns: [
      {
        name: "email",
        about: "the address you log in with.",
        value: (row) => row.account?.email,
      },
      {
        name: "joined_at",
        about: "when you made the account (UTC).",
        value: (row) => row.account?.joinedAt,
      },
      {
        name: "username",
        about: "your username, without the @.",
        value: (row) => row.profile?.username,
      },
      {
        name: "place",
        about: "the place your conditions are read for.",
        value: (row) => row.profile?.cityLabel,
      },
      {
        name: "time_zone",
        about:
          "the time zone your place is in, looked up from the place, never typed. We use it to time your emails and to tell when your day starts.",
        value: (row) => row.profile?.timeZone,
      },
      {
        name: "thermal_level",
        about: "your calibration: how warm or cold you run, from -2 to +2.",
        value: (row) => row.profile?.thermalLevel,
      },
      {
        name: "temp_unit",
        about: "f or c.",
        value: (row) => row.profile?.tempUnit,
      },
      {
        name: "distance_unit",
        // measures-door -- names the column's two stored values, not a measure
        about: "mi or km.",
        value: (row) => row.profile?.distanceUnit,
      },
      {
        name: "default_audience",
        about:
          "what a new run starts as when you log it: public, shared or private. You can change any run afterwards.",
        value: (row) => row.defaultAudience,
      },
      {
        name: "count_in_totals",
        about:
          "true if your runs count, without your name, in anonymous totals like the guides.",
        value: (row) => row.countInTotals,
      },
      {
        name: "public_profile",
        about:
          "true if anyone, logged in or not, can see your public runs on your profile.",
        value: (row) => row.profile?.publicProfile,
      },
      {
        name: "public_closet",
        about:
          "true if your public profile shows your closet: pieces in use, shoe mileage and retired pieces. Kept while the profile is off.",
        value: (row) => row.profile?.publicCloset,
      },
    ],
  };

  const runsSheet: Sheet<RunRow> = {
    file: "runs.csv",
    about: "every run, oldest first.",
    rows: rows.runs,
    columns: [
      {
        name: "id",
        about: "the run's id; entries.csv names it.",
        value: (run) => run.id,
      },
      { name: "title", about: "the run's title.", value: (run) => run.title },
      {
        name: "started_at",
        about: "when it started (UTC).",
        value: (run) => run.startedAt,
      },
      {
        name: "duration_seconds",
        about: "how long it took.",
        value: (run) => run.durationS,
      },
      {
        name: "distance_meters",
        about: "how far.",
        value: (run) => run.distanceM,
      },
      {
        name: "moving_seconds",
        about: "how long you were moving, from the file.",
        value: (run) => run.movingS,
      },
      {
        name: "elevation_gain_meters",
        about: "how much you climbed, from the file.",
        value: (run) => run.elevationGainM,
      },
      {
        name: "indoor",
        about: "true for a treadmill or track run.",
        value: (run) => run.indoor,
      },
      {
        name: "effort",
        about: "easy, steady, workout or race.",
        value: (run) => run.effort,
      },
      {
        name: "added_from",
        about:
          "file for an uploaded run, manual for one you typed, health for a run from Apple Health.",
        value: (run) => run.source,
      },
      {
        name: "conditions_from",
        about:
          "visualcrossing, or manual for the temps and sky you set yourself.",
        value: (run) => run.conditions?.source,
      },
      {
        name: "temp_c",
        // measures-door -- the export writes stored Celsius and says so
        about: "temperature, in °C.",
        value: (run) => run.conditions?.tempC,
      },
      {
        name: "feels_like_c",
        // measures-door -- the export writes stored Celsius and says so
        about: "feels-like temperature, in °C.",
        value: (run) => run.conditions?.feelsLikeC,
      },
      {
        name: "humidity",
        about: "relative humidity, in %.",
        value: (run) => run.conditions?.humidity,
      },
      {
        name: "wind_kph",
        // measures-door -- the export writes stored km/h and says so
        about: "wind speed, in km/h.",
        value: (run) => run.conditions?.windKph,
      },
      {
        name: "precip_mm",
        about: "precipitation, in mm.",
        value: (run) => run.conditions?.precipMm,
      },
      {
        name: "condition",
        about: "the sky, in the weather provider's words.",
        value: (run) => run.conditions?.condition,
      },
      {
        name: "sky",
        about: "the sky you picked, if you set the conditions yourself.",
        value: (run) => run.conditions?.sky,
      },
      {
        name: "run_file",
        about: "the file this run was imported from, in run-files/.",
        value: (run) => run.runFile,
      },
    ],
  };

  const entriesSheet: Sheet<EntryRow> = {
    file: "entries.csv",
    about: "every kit you logged, with its verdict.",
    rows: rows.entries,
    columns: [
      {
        name: "id",
        about: "the entry's id; kit.csv names it.",
        value: (entry) => entry.id,
      },
      {
        name: "run_id",
        about: "the run it was worn on, in runs.csv.",
        value: (entry) => entry.runId,
      },
      {
        name: "verdict",
        about: "-2 (too cold) to +2 (too warm); 0 is dialed.",
        value: (entry) => entry.verdict,
      },
      {
        name: "audience",
        about:
          "who can see this run's kit and verdict: public means anyone with the link, logged in or not, shared means any runner on dialed.run, private means other runners don't see it.",
        value: (entry) => entry.audience,
      },
      {
        name: "caption",
        about: "what you wrote.",
        value: (entry) => entry.caption,
      },
      {
        name: "tags",
        about: "its tags, separated by semicolons.",
        value: (entry) => entry.tags,
      },
      {
        name: "photos",
        about: "its photos, in photos/entries/, separated by semicolons.",
        value: (entry) => entry.photos,
      },
      {
        name: "created_at",
        about: "when you logged it (UTC).",
        value: (entry) => entry.createdAt,
      },
    ],
  };

  const kitSheet: Sheet<KitRow> = {
    file: "kit.csv",
    about: "each garment in each kit, one row a garment.",
    rows: rows.kit,
    columns: [
      {
        name: "entry_id",
        about: "the entry, in entries.csv.",
        value: (item) => item.entryId,
      },
      {
        name: "garment_id",
        about: "the garment, in garments.csv.",
        value: (item) => item.itemId,
      },
      {
        name: "flag",
        about: "too_much or not_enough, if you marked it.",
        value: (item) => item.flag,
      },
    ],
  };

  const garmentsSheet: Sheet<GarmentRow> = {
    file: "garments.csv",
    about: "your closet, retired garments included.",
    rows: rows.garments,
    columns: [
      {
        name: "id",
        about: "the garment's id; kit.csv names it.",
        value: (garment) => garment.id,
      },
      {
        name: "category",
        about: "top, bottom, and so on.",
        value: (garment) => garment.category,
      },
      {
        name: "type",
        about: "what kind within the category.",
        value: (garment) => garment.type,
      },
      { name: "brand", about: "the brand.", value: (garment) => garment.brand },
      { name: "name", about: "its name.", value: (garment) => garment.name },
      { name: "size", about: "its size.", value: (garment) => garment.size },
      {
        name: "color",
        about: "the color family.",
        value: (garment) => garment.color,
      },
      {
        name: "color_name",
        about: "the color's name.",
        value: (garment) => garment.colorName,
      },
      {
        name: "color_hex",
        about: "the color, as a hex code.",
        value: (garment) => garment.colorHex,
      },
      {
        name: "layer",
        about: "where it sits in a kit.",
        value: (garment) => garment.layer,
      },
      {
        name: "weight",
        about: "how heavy the fabric is.",
        value: (garment) => garment.weight,
      },
      {
        name: "fabric",
        about: "what it is made of.",
        value: (garment) => garment.fabric,
      },
      {
        name: "wind_resistant",
        about: "true if it blocks wind.",
        value: (garment) => garment.windResistant,
      },
      {
        name: "water_resistant",
        about: "true if it keeps rain out.",
        value: (garment) => garment.waterResistant,
      },
      {
        name: "visibility",
        about: "reflective or hi_viz, if it is built to be seen.",
        value: (garment) => garment.visibilityLevel,
      },
      {
        name: "product_url",
        about: "the product page you pasted.",
        value: (garment) => garment.productUrl,
      },
      {
        name: "retired",
        about: "true once you retired it.",
        value: (garment) => garment.retired,
      },
      {
        name: "added_at",
        about: "when you added it (UTC).",
        value: (garment) => garment.createdAt,
      },
      {
        name: "photo",
        about: "its photo, in photos/closet/.",
        value: (garment) => garment.photo,
      },
    ],
  };

  // Owner, 2026-12-02 (#1442): the words.
  const draftsSheet: Sheet<DraftRow> = {
    file: "drafts.csv",
    about: "links you pasted that are not in your closet yet.",
    rows: rows.drafts,
    columns: [
      {
        name: "url",
        about: "the product page you pasted.",
        value: (draft) => draft.url,
      },
      {
        name: "pasted_at",
        about: "when you pasted it (UTC).",
        value: (draft) => draft.pastedAt,
      },
    ],
  };

  const termsSheet: Sheet<TermsRow> = {
    file: "terms.csv",
    about: "every version of the terms you accepted, oldest first.",
    rows: rows.terms,
    columns: [
      {
        name: "version",
        about: "the version of the terms.",
        value: (acceptance) => acceptance.version,
      },
      {
        name: "accepted_at",
        about: "when you accepted it (UTC).",
        value: (acceptance) => acceptance.acceptedAt,
      },
      {
        name: "how",
        about:
          "how you accepted it: sign-up when you made your account, page when you pressed Accept on the terms page. Empty for an acceptance recorded before we kept this.",
        value: (acceptance) => acceptance.how,
      },
    ],
  };

  // Round 70 #411.11 (owner, 2026-12-06) for the sheet; the columns' words
  // are placeholders (design 346).
  const tokensSheet: Sheet<TokenRow> = {
    file: "tokens.csv",
    about:
      "your read tokens: name, scope, created_at, last_used_at, expires_at, revoked_at. The tokens themselves are never kept, so they aren’t here.",
    rows: rows.tokens,
    columns: [
      {
        name: "name",
        about: "the name you gave it.",
        value: (token) => token.name,
      },
      {
        name: "scope",
        about:
          "what it can read: everything, or shared_and_public for only what you share.",
        value: (token) => token.scope,
      },
      {
        name: "created_at",
        about: "when you created it (UTC).",
        value: (token) => token.createdAt,
      },
      {
        name: "last_used_at",
        about:
          "when it last read your account (UTC), to the hour. Empty if never.",
        value: (token) => token.lastUsedAt,
      },
      {
        name: "expires_at",
        about: "when it stops working (UTC). Empty if it never expires.",
        value: (token) => token.expiresAt,
      },
      {
        name: "revoked_at",
        about: "when you revoked it (UTC). Empty if it still works.",
        value: (token) => token.revokedAt,
      },
    ],
  };

  return {
    profileSheet,
    runsSheet,
    entriesSheet,
    kitSheet,
    garmentsSheet,
    draftsSheet,
    termsSheet,
    tokensSheet,
  };
}
