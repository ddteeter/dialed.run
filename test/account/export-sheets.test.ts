import { describe, expect, it } from "vitest";

import { buildSheets } from "../../src/modules/account/export-build/export-sheets";

/**
 * The export ZIP's eight column tables (task 126, ACC-10; round 27 #13),
 * unit-tested directly against `buildSheets` rather than through
 * `exportFiles`: the "about" sentences and the id columns are static, so
 * they need no seeded data. Every value a column reads is decided on
 * `exportFiles`' row-building step, and tested there
 * (`export.test.ts`).
 */

const NO_ROWS = {
  profile: {
    account: undefined,
    profile: undefined,
    defaultAudience: undefined,
    countInTotals: undefined,
  },
  runs: [],
  entries: [],
  kit: [],
  garments: [],
  drafts: [],
  terms: [],
  tokens: [],
};

/**
Each column of a sheet, by its file and name, with what it says it holds.
*/
function aboutsOf(sheet: {
  readonly file: string;
  readonly columns: readonly {
    readonly name: string;
    readonly about: string;
  }[];
}): { column: string; about: string }[] {
  return sheet.columns.map(({ name, about }) => ({
    column: `${sheet.file} ${name}`,
    about,
  }));
}

describe("buildSheets", () => {
  it("names what each sheet holds, and what its id column is for", () => {
    const sheets = buildSheets(NO_ROWS);

    expect(sheets.profileSheet.about).toBe(
      "your account and settings, one row.",
    );
    expect(sheets.runsSheet.about).toBe("every run, oldest first.");
    expect(sheets.runsSheet.columns[0]?.about).toBe(
      "the run's id; entries.csv names it.",
    );
    expect(sheets.entriesSheet.about).toBe(
      "every kit you logged, with its verdict.",
    );
    expect(sheets.entriesSheet.columns[0]?.about).toBe(
      "the entry's id; kit.csv names it.",
    );
    expect(sheets.kitSheet.about).toBe(
      "each garment in each kit, one row a garment.",
    );
    expect(sheets.garmentsSheet.about).toBe(
      "your closet, retired garments included.",
    );
    expect(sheets.garmentsSheet.columns[0]?.about).toBe(
      "the garment's id; kit.csv names it.",
    );
    expect(sheets.draftsSheet.about).toBe(
      "links you pasted that are not in your closet yet.",
    );
    expect(sheets.termsSheet.about).toBe(
      "every version of the terms you accepted, oldest first.",
    );
  });

  it("says what every column of every sheet holds, in a sentence", () => {
    const sheets = buildSheets(NO_ROWS);
    const described = [
      sheets.profileSheet,
      sheets.runsSheet,
      sheets.entriesSheet,
      sheets.kitSheet,
      sheets.garmentsSheet,
      sheets.draftsSheet,
      sheets.termsSheet,
      sheets.tokensSheet,
    ].flatMap((sheet) => aboutsOf(sheet));
    for (const { column, about } of described) {
      expect(about, column).toMatch(/\.$/u);
    }
  });

  it("writes terms.csv from the acceptances it is handed (D-95)", () => {
    const terms = [
      { version: 1, acceptedAt: "2026-10-01T00:00:00.000Z", how: undefined },
      { version: 2, acceptedAt: "2026-10-02T00:00:00.000Z", how: "page" },
    ];
    const { termsSheet } = buildSheets({ ...NO_ROWS, terms });
    expect(termsSheet.file).toBe("terms.csv");
    expect(termsSheet.rows).toStrictEqual(terms);
    expect(
      termsSheet.columns.map((column) => ({
        name: column.name,
        about: column.about,
        values: terms.map((row) => column.value(row)),
      })),
    ).toStrictEqual([
      { name: "version", about: "the version of the terms.", values: [1, 2] },
      {
        name: "accepted_at",
        about: "when you accepted it (UTC).",
        values: ["2026-10-01T00:00:00.000Z", "2026-10-02T00:00:00.000Z"],
      },
      {
        name: "how",
        about:
          "how you accepted it: sign-up when you made your account, page when you pressed Accept on the terms page. Empty for an acceptance recorded before we kept this.",
        values: [undefined, "page"],
      },
    ]);
  });

  it("writes tokens.csv from the tokens it is handed (design 346)", () => {
    const tokens = [
      {
        name: "Old script",
        scope: "everything",
        createdAt: "2026-10-01T00:00:00.000Z",
        lastUsedAt: undefined,
        expiresAt: undefined,
        revokedAt: "2026-10-03T00:00:00.000Z",
      },
      {
        name: "Sheets",
        scope: "shared_and_public",
        createdAt: "2026-10-02T00:00:00.000Z",
        lastUsedAt: "2026-10-04T00:00:00.000Z",
        expiresAt: "2027-01-01T00:00:00.000Z",
        revokedAt: undefined,
      },
    ];
    const { tokensSheet } = buildSheets({ ...NO_ROWS, tokens });
    expect(tokensSheet.file).toBe("tokens.csv");
    expect(tokensSheet.about).toBe(
      "your read tokens: name, scope, created_at, last_used_at, expires_at, revoked_at. The tokens themselves are never kept, so they aren’t here.",
    );
    expect(tokensSheet.rows).toStrictEqual(tokens);
    expect(
      tokensSheet.columns.map((column) => ({
        name: column.name,
        about: column.about,
        values: tokens.map((row) => column.value(row)),
      })),
    ).toStrictEqual([
      {
        name: "name",
        about: "the name you gave it.",
        values: ["Old script", "Sheets"],
      },
      {
        name: "scope",
        about:
          "what it can read: everything, or shared_and_public for only what you share.",
        values: ["everything", "shared_and_public"],
      },
      {
        name: "created_at",
        about: "when you created it (UTC).",
        values: ["2026-10-01T00:00:00.000Z", "2026-10-02T00:00:00.000Z"],
      },
      {
        name: "last_used_at",
        about:
          "when it last read your account (UTC), to the hour. Empty if never.",
        values: [undefined, "2026-10-04T00:00:00.000Z"],
      },
      {
        name: "expires_at",
        about: "when it stops working (UTC). Empty if it never expires.",
        values: [undefined, "2027-01-01T00:00:00.000Z"],
      },
      {
        name: "revoked_at",
        about: "when you revoked it (UTC). Empty if it still works.",
        values: ["2026-10-03T00:00:00.000Z", undefined],
      },
    ]);
  });

  it("writes drafts.csv from the drafts it is handed (#1442)", () => {
    const drafts = [
      {
        url: "https://example.test/a",
        pastedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        url: "https://example.test/b",
        pastedAt: "2026-12-02T00:00:00.000Z",
      },
    ];
    const { draftsSheet } = buildSheets({ ...NO_ROWS, drafts });
    expect(draftsSheet.file).toBe("drafts.csv");
    expect(draftsSheet.rows).toStrictEqual(drafts);
    expect(
      draftsSheet.columns.map((column) => ({
        name: column.name,
        about: column.about,
        values: drafts.map((row) => column.value(row)),
      })),
    ).toStrictEqual([
      {
        name: "url",
        about: "the product page you pasted.",
        values: ["https://example.test/a", "https://example.test/b"],
      },
      {
        name: "pasted_at",
        about: "when you pasted it (UTC).",
        values: ["2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z"],
      },
    ]);
  });

  it("puts the one profile row it is handed in profile.csv", () => {
    const profile = {
      account: undefined,
      profile: undefined,
      defaultAudience: undefined,
      countInTotals: undefined,
    };
    expect(
      buildSheets({ ...NO_ROWS, profile }).profileSheet.rows,
    ).toStrictEqual([profile]);
  });
});
