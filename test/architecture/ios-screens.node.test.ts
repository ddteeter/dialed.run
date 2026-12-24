/**
 * **Every web route has a place in the iOS app** (design 401, FEAT-01;
 * `docs/ios/workplan/08-screens.md`). `ios/parity/screens.json` is the
 * ledger: each screen, whether the app builds it or opens the web page, the
 * package that builds it and the first build that has it. The app's
 * hand-off table is generated from the same file.
 *
 * **Default-deny.** A route file with no row fails until someone classes it,
 * and which class is a product call when the plan's rule does not settle it:
 *
 * - every file under `src/routes/` is a screen's or is left out with a
 *   reason, and every file a row names exists;
 * - a native screen is built by a package that owns a Swift module, and a
 *   friends screen by a package in the friends cut;
 * - the friends screens are pinned below, because D-251 and D-279 set them;
 * - a shipped screen names a Swift type that exists;
 * - the plan's tables say what the ledger says.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { IOS, swift, swiftFiles, walk, type SourceFile } from "./ios-source";
import { codeOnly } from "./source-text";

const ROUTES = "src/routes";
const PLAN = "docs/ios/workplan/08-screens.md";

const routeSchema = z.strictObject({
  file: z.string().min(1),
  /**
  The page's URL, with a `$section` route's section filled in; left out when the file has no page of its own.
  */
  path: z.string().startsWith("/").optional(),
});

const common = {
  id: z.string().regex(/^[a-z][a-z-]*$/u),
  screen: z.string().min(1),
  routes: z.array(routeSchema),
};

/**
The package that builds the screen first, then any that add to it.
*/
const native = {
  ...common,
  class: z.literal("native"),
  note: z.string().min(1).optional(),
  packages: z.array(z.string()).min(1),
  cut: z.enum(["friends", "ios-v1"]),
};

const openSchema = z.strictObject({ ...native, status: z.literal("open") });
const shippedSchema = z.strictObject({
  ...native,
  status: z.literal("shipped"),
  swiftType: z.string().min(1),
});
const webSchema = z.strictObject({
  ...common,
  class: z.literal("web"),
  reason: z.string().min(1),
  cut: z.literal("web"),
});
const screenSchema = z.union([openSchema, shippedSchema, webSchema]);

/**
Route files that are no screen. A name that ends in `/` is a whole folder.
*/
const excludedSchema = z.strictObject({
  files: z.string().min(1),
  reason: z.string().min(1),
});

const ledgerSchema = z.strictObject({
  screens: z.array(screenSchema),
  excluded: z.array(excludedSchema),
});

type Screen = z.infer<typeof screenSchema>;
type Ledger = z.infer<typeof ledgerSchema>;

/**
D-251's core loop and D-279's photos. Changing this list is the owner's call.
*/
const FRIENDS_SCREENS = [
  "log-in",
  "sign-out",
  "health-pre-prompt",
  "runs-ready",
  "first-run-wait",
  "attach-kit",
  "category-sheet",
  "verdict",
  "specifics",
  "photo-blur",
  "closet",
  "piece-detail",
  "piece-photo-edit",
  "add-by-link",
  "piece-photo",
  "following",
  "your-conditions",
  "entry",
  "entry-photo-delete",
  "entry-photo",
  "call",
];

const plan = readFileSync(PLAN, "utf8");

/**
What the plan says about packages: the cut of each, and which own a module.
*/
interface Packages {
  readonly cuts: ReadonlyMap<string, string>;
  readonly owners: ReadonlySet<string>;
}

function doesCover(excluded: string, file: string): boolean {
  return excluded.endsWith("/") ? file.startsWith(excluded) : file === excluded;
}

function routeProblems(
  ledger: Ledger,
  files: readonly string[],
): readonly string[] {
  const claimed = new Set(
    ledger.screens.flatMap((screen) => screen.routes.map(({ file }) => file)),
  );
  const isExcluded = (file: string): boolean =>
    ledger.excluded.some((row) => doesCover(row.files, file));
  return [
    ...files
      .filter((file) => !claimed.has(file) && !isExcluded(file))
      .map((file) => `${file} has no place in the ledger`),
    ...files
      .filter((file) => claimed.has(file) && isExcluded(file))
      .map((file) => `${file} is a screen's and also left out`),
    ...[...claimed]
      .filter((file) => !files.includes(file))
      .map((file) => `${file} is in the ledger and does not exist`),
    ...ledger.excluded
      .filter((row) => files.every((file) => !doesCover(row.files, file)))
      .map((row) => `${row.files} is left out and does not exist`),
  ];
}

/**
The URL a route file answers, as TanStack's file names say it.
*/
function pathOf(file: string): string | undefined {
  if (file === "__root.tsx") return undefined;
  const page = file
    .replace(/\.tsx?$/u, "")
    .replace(/(?:^|[./])index$/u, "")
    .replaceAll(".", "/");
  return `/${page}`;
}

/**
A path fits when it is the file's, or the file's with its section filled in.
*/
function pathProblems(screen: Screen): readonly string[] {
  return screen.routes
    .filter(({ file, path: url }) => {
      const expected = pathOf(file);
      if (!expected?.endsWith("/$section")) return url !== expected;
      const base = expected.slice(0, -"$section".length);
      return (
        !url?.startsWith(base) || !/^[a-z-]+$/u.test(url.slice(base.length))
      );
    })
    .map(
      ({ file, path: url }) => `${screen.id}: ${file} is not ${String(url)}`,
    );
}

function packageProblems(
  screen: Screen,
  { cuts, owners }: Packages,
): readonly string[] {
  if (screen.class === "web") return [];
  const [builder = ""] = screen.packages;
  return [
    ...screen.packages
      .filter((name) => !cuts.has(name))
      .map((name) => `${screen.id}: the plan has no package ${name}`),
    ...(owners.has(builder)
      ? []
      : [`${screen.id}: ${builder} owns no Swift module`]),
    ...(screen.cut === "friends" && cuts.get(builder) !== "friends"
      ? [`${screen.id}: ${builder} is not in the friends cut`]
      : []),
  ];
}

function isDeclared(type: string, files: readonly SourceFile[]): boolean {
  const declaration = new RegExp(
    String.raw`\b(?:struct|class|enum|actor)\s+${type}\b`,
    "u",
  );
  return files.some((file) => declaration.test(codeOnly(file.text)));
}

function shippedProblems(
  screen: Screen,
  files: readonly SourceFile[],
): readonly string[] {
  if (screen.class === "web" || screen.status === "open") return [];
  return isDeclared(screen.swiftType, files)
    ? []
    : [`${screen.id}: no Swift type ${screen.swiftType} under ${IOS}/`];
}

function cellsOf(line: string): readonly string[] {
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

/**
Each table row in a section of the plan, its cells by their column's name.
*/
function rowsUnder(heading: string): readonly ReadonlyMap<string, string>[] {
  const [, after = ""] = plan.split(`\n${heading}\n`);
  const level = heading.slice(0, heading.indexOf(" ") + 1);
  const [section = ""] = after.split(`\n${level}`);
  let columns: readonly string[] = [];
  const rows: ReadonlyMap<string, string>[] = [];
  let previous = "";
  for (const line of section.split("\n")) {
    if (line.startsWith("| -")) {
      columns = cellsOf(previous);
      rows.pop();
    } else if (line.startsWith("| ")) {
      const cells = cellsOf(line);
      rows.push(new Map(columns.map((name, at) => [name, cells[at] ?? ""])));
    }
    previous = line;
  }
  return rows;
}

function packagesIn(text: string): readonly string[] {
  return Array.from(text.matchAll(/FEAT-\d+[a-c]?/gu), ([name]) => name);
}

const packages: Packages = {
  cuts: new Map(
    rowsUnder("## Status").map((row) => [
      row.get("id") ?? "",
      row.get("cut") ?? "",
    ]),
  ),
  owners: new Set(
    rowsUnder("### Module ownership").flatMap((row) =>
      packagesIn(row.get("Package") ?? ""),
    ),
  ),
};

const ledger = ledgerSchema.parse(
  JSON.parse(readFileSync(`${IOS}/parity/screens.json`, "utf8")),
);
const routeFiles = walk(ROUTES)
  .filter((entry) => !entry.directory)
  .map((entry) => path.relative(ROUTES, entry.path));

const planted: Screen = {
  id: "planted",
  screen: "A planted screen",
  routes: [{ file: "planted/index.tsx", path: "/planted" }],
  class: "native",
  packages: ["FEAT-03a"],
  cut: "friends",
  status: "open",
};

describe("the rules themselves", () => {
  it("refuses a route with no row, and a row with no route", () => {
    const rows = { screens: [planted], excluded: [] };
    expect(routeProblems(rows, ["planted/index.tsx"])).toStrictEqual([]);
    expect(
      routeProblems(rows, ["planted/index.tsx", "fake.tsx"]),
    ).toStrictEqual(["fake.tsx has no place in the ledger"]);
    expect(routeProblems(rows, [])).toStrictEqual([
      "planted/index.tsx is in the ledger and does not exist",
    ]);
  });

  it("leaves out a file or a folder, and only what exists and is no screen's", () => {
    const rows = {
      screens: [planted],
      excluded: [
        { files: "desk/", reason: "the Desk" },
        { files: "out.ts", reason: "a link-out" },
      ],
    };
    const files = ["planted/index.tsx", "desk/index.tsx", "out.ts"];
    expect(routeProblems(rows, files)).toStrictEqual([]);
    expect(routeProblems(rows, files.slice(0, 1))).toStrictEqual([
      "desk/ is left out and does not exist",
      "out.ts is left out and does not exist",
    ]);
    const both = { files: "planted/", reason: "no reason" };
    expect(
      routeProblems(
        { screens: [planted], excluded: [both] },
        files.slice(0, 1),
      ),
    ).toStrictEqual(["planted/index.tsx is a screen's and also left out"]);
  });

  it.each([
    ["index.tsx", "/", true],
    ["closet/$itemId.tsx", "/closet/$itemId", true],
    ["closet/drafts.index.tsx", "/closet/drafts", true],
    ["account/$section.tsx", "/account/email", true],
    ["account/$section.tsx", "/account/$section", false],
    ["account/$section.tsx", "/settings/email", false],
    ["account/$section.tsx", undefined, false],
    ["closet/new.tsx", "/closet", false],
    ["__root.tsx", undefined, true],
    ["__root.tsx", "/", false],
  ])("reads %s at %s as %s", (file, url, fits) => {
    const screen = { ...planted, routes: [{ file, path: url }] };
    expect(pathProblems(screen)).toHaveLength(fits ? 0 : 1);
  });

  it("holds a native screen to a package that owns a module, in its cut", () => {
    expect(packageProblems(planted, packages)).toStrictEqual([]);
    expect(
      packageProblems({ ...planted, packages: ["FEAT-03b"] }, packages),
    ).toStrictEqual(["planted: FEAT-03b is not in the friends cut"]);
    expect(
      packageProblems(
        { ...planted, cut: "ios-v1", packages: ["FEAT-11", "FEAT-99"] },
        packages,
      ),
    ).toStrictEqual([
      "planted: the plan has no package FEAT-99",
      "planted: FEAT-11 owns no Swift module",
    ]);
  });

  it("holds a shipped screen to a Swift type that exists", () => {
    const shipped: Screen = {
      ...planted,
      status: "shipped",
      swiftType: "PlantedView",
    };
    expect(
      shippedProblems(shipped, [swift("public struct PlantedView: View {}")]),
    ).toStrictEqual([]);
    for (const text of [
      "struct PlantedViewModel {}",
      "// struct PlantedView",
      "let view = PlantedView()",
    ]) {
      expect(shippedProblems(shipped, [swift(text)])).toStrictEqual([
        "planted: no Swift type PlantedView under ios/",
      ]);
    }
  });

  it("gives a web row no package, and a shipped row its type", () => {
    const web = {
      id: "terms",
      screen: "Terms",
      routes: [],
      class: "web",
      reason: "fixed words",
      cut: "web",
    };
    expect(screenSchema.safeParse(web).success).toBe(true);
    expect(
      screenSchema.safeParse({ ...web, packages: ["FEAT-03a"] }).success,
    ).toBe(false);
    expect(
      screenSchema.safeParse({ ...planted, status: "shipped" }).success,
    ).toBe(false);
  });
});

describe("ios/parity/screens.json", () => {
  it("reads the plan's packages and the routes", () => {
    expect(packages.cuts.get("FEAT-01")).toBe("friends");
    expect(packages.owners).toContain("FEAT-09b");
    expect(routeFiles).toContain("closet/index.tsx");
  });

  it("names each screen once", () => {
    const ids = ledger.screens.map((screen) => screen.id);
    expect(ids).toStrictEqual([...new Set(ids)]);
  });

  it("gives every route file one place", () => {
    expect(routeProblems(ledger, routeFiles)).toStrictEqual([]);
  });

  it("gives each route its URL", () => {
    expect(
      ledger.screens.flatMap((screen) => pathProblems(screen)),
    ).toStrictEqual([]);
  });

  it("has each native screen built by a package that can build it", () => {
    expect(
      ledger.screens.flatMap((screen) => packageProblems(screen, packages)),
    ).toStrictEqual([]);
  });

  it("puts D-251's and D-279's screens in the friends build, and no others", () => {
    expect(
      ledger.screens
        .filter((screen) => screen.cut === "friends")
        .map((screen) => screen.id),
    ).toStrictEqual(FRIENDS_SCREENS);
  });

  it("names a Swift type for each shipped screen", () => {
    const files = swiftFiles(IOS);
    expect(files.length).toBeGreaterThan(0);
    expect(
      ledger.screens.flatMap((screen) => shippedProblems(screen, files)),
    ).toStrictEqual([]);
  });

  it("says what the plan's tables say", () => {
    const planned = rowsUnder("## Screens").map((row) => ({
      id: row.get("Id")?.replaceAll("`", ""),
      screen: row.get("Screen"),
      packages: packagesIn(row.get("Package") ?? ""),
      cut: row.get("Cut"),
    }));
    expect(
      ledger.screens.map((screen) => ({
        id: screen.id,
        screen: screen.screen,
        packages: screen.class === "web" ? [] : screen.packages,
        cut: screen.cut,
      })),
    ).toStrictEqual(planned);
  });
});
