/**
 * The build-on-call codemod (design 373, #2021), on files held in memory:
 * each rewrite it makes, each site it refuses, and a second run that
 * changes nothing.
 *
 * The fixtures sit under `src/probe/` and `test/probe/` of the real tree
 * and are typed with its compiler options, so a name resolves here as it
 * does for the suite.
 *
 * In the `node` project because it builds a TypeScript program.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { renameCites, renamesOf } from "../../scripts/build-on-call/cites";
import { convert } from "../../scripts/build-on-call/convert";
import type { Files } from "../../scripts/build-on-call/plan";

const ROOT = `${process.cwd()}/`;

const CONFIG = ts.getParsedCommandLineOfConfigFile(
  "tsconfig.json",
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
    },
  },
);

// No ambient types: the fixtures use the language and nothing else, and
// the Worker's own declarations are most of a program's load time.
const OPTIONS: ts.CompilerOptions = {
  ...CONFIG?.options,
  noEmit: true,
  types: [],
};

type Tree = Readonly<Record<string, string>>;

/**
 * Files under `src/probe/` are targets, files under `test/probe/` follow
 * them, and `frozen.ts` is never edited.
 */
const FILES: Files = {
  isTarget: (file) => file.fileName.startsWith(`${ROOT}src/probe/`),
  doesFollow: (file) => file.fileName.startsWith(`${ROOT}test/probe/`),
  isFrozen: (file) => file.fileName.endsWith("frozen.ts"),
  holdersOf: () => ({ held: "one instance" }),
};

function programOf(tree: Tree): ts.Program {
  const files = new Map(
    Object.entries(tree).map(([path, text]) => [`${ROOT}${path}`, text]),
  );
  const folders = new Set([`${ROOT}src/probe`, `${ROOT}test/probe`]);
  const host = ts.createCompilerHost(OPTIONS);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  host.fileExists = (name) => files.has(name) || ts.sys.fileExists(name);
  host.directoryExists = (name) =>
    folders.has(name) || ts.sys.directoryExists(name);
  const roots = Object.keys(tree).map((path) => `${ROOT}${path}`);
  return ts.createProgram(roots, OPTIONS, host);
}

/**
One line, single spaces: the codemod leaves layout to the formatter.
*/
function squashed(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

interface Run {
  /**
  Each changed file's new text, squashed, by its path in the tree.
  */
  readonly texts: Readonly<Record<string, string>>;
  /**
  Each refusal, as `name: why`.
  */
  readonly refused: readonly string[];
  /**
  Each line for a person to read, its place under `src/probe/`.
  */
  readonly toReview: readonly string[];
  /**
  The tree with the changes made, for a second run.
  */
  readonly tree: Tree;
}

function run(tree: Tree): Run {
  const { plan, texts, toReview } = convert(programOf(tree), FILES, ROOT);
  const changed = Object.fromEntries(
    Array.from(texts, ([name, text]) => [name.slice(ROOT.length), text]),
  );
  return {
    texts: Object.fromEntries(
      Object.entries(changed).map(([path, text]) => [path, squashed(text)]),
    ),
    refused: plan.refused.map(({ name, why }) => `${name}: ${why}`),
    toReview: toReview.map((line) => line.replaceAll("src/probe/", "")),
    tree: { ...tree, ...changed },
  };
}

/**
The one target file most cases need, and what became of it.
*/
function converted(code: string): string | undefined {
  return run({ "src/probe/a.ts": code }).texts["src/probe/a.ts"];
}

function refusals(code: string, path = "src/probe/a.ts"): readonly string[] {
  return run({ [path]: code }).refused;
}

describe("#2021 · the codemod builds a module-scope value on call", () => {
  it("turns a constant into a function and calls it at each use", () => {
    expect(
      converted(`
        const THEME_KEY = "theme";
        export const LABELS = { a: "A" };
        export function read(): string {
          return THEME_KEY + LABELS.a;
        }
      `),
    ).toBe(
      squashed(`
        function themeKey() { return "theme"; }
        export function labels() { return { a: "A" }; }
        export function read(): string {
          return themeKey() + labels().a;
        }
      `),
    );
  });

  it("keeps a camelCase name, an annotation as the return type, and the export", () => {
    expect(
      converted(`
        export const rowLimits: Readonly<Record<string, number>> = { a: 1 };
        export function limit(): number | undefined { return rowLimits.a; }
      `),
    ).toBe(
      squashed(`
        export function rowLimits(): Readonly<Record<string, number>> { return { a: 1 }; }
        export function limit(): number | undefined { return rowLimits().a; }
      `),
    );
  });

  it("follows a use by what it resolves to, not by its text", () => {
    const { texts } = run({
      "src/probe/a.ts": `
        export const TABLE = { a: "A" };
        export const KEY = "k";
      `,
      "src/probe/index.ts": `export { TABLE, KEY as NAMED } from "./a";`,
      "src/other.ts": `
        import * as all from "./probe/a";
        import { TABLE, NAMED } from "./probe/index";
        import { TABLE as rows } from "./probe/a";
        export type Table = typeof TABLE;
        export type A = (typeof TABLE)["a"];
        export type Inner = typeof all.TABLE.a;
        export function read(TABLE_SIZE: number) {
          const keys = Object.keys(TABLE);
          const line = \`\${NAMED} of \${String(TABLE_SIZE)}\`;
          return { TABLE, keys, line, rows, same: all.TABLE, [NAMED]: 1 };
        }
      `,
    });

    expect(texts["src/probe/index.ts"]).toBe(
      `export { table, key as NAMED } from "./a";`,
    );
    expect(texts["src/other.ts"]).toBe(
      squashed(`
        import * as all from "./probe/a";
        import { table, NAMED } from "./probe/index";
        import { table as rows } from "./probe/a";
        export type Table = ReturnType<typeof table>;
        export type A = (ReturnType<typeof table>)["a"];
        export type Inner = ReturnType<typeof all.table>["a"];
        export function read(TABLE_SIZE: number) {
          const keys = Object.keys(table());
          const line = \`\${NAMED()} of \${String(TABLE_SIZE)}\`;
          return { TABLE: table(), keys, line, rows: rows(), same: all.table(), [NAMED()]: 1 };
        }
      `),
    );
  });

  it("declares a string's literal type only where a use needs it", () => {
    expect(
      converted(`
        const KIND = "photo";
        const LINE = "Saved.";
        const MODE = "dark" as const;
        function take(kind: "photo" | "entry"): string { return kind; }
        export function read(): string {
          return take(KIND) + LINE + MODE;
        }
      `),
    ).toBe(
      squashed(`
        function kind(): "photo" { return "photo"; }
        function line() { return "Saved."; }
        function mode(): "dark" { return "dark"; }
        function take(kind: "photo" | "entry"): string { return kind; }
        export function read(): string {
          return take(kind()) + line() + mode();
        }
      `),
    );
  });

  it("refuses a name its own use already binds", () => {
    expect(
      refusals(`
        const KIND = "photo";
        export function take(kind: string): boolean { return kind === KIND; }
      `),
    ).toStrictEqual([
      "KIND: its new name, kind, already means something where it is used",
    ]);
  });

  it("keeps a class string in a variable the Tailwind lint reads", () => {
    expect(
      converted(`
        const ROW_CLASS = "grid gap-2";
        const TONE_CLASSES: Record<string, string> = { a: "text-ink" };
        export function row(): string { return ROW_CLASS + TONE_CLASSES.a; }
      `),
    ).toBe(
      squashed(`
        function rowClass() { const classes = "grid gap-2"; return classes; }
        function toneClasses() {
          const classes: Record<string, string> = { a: "text-ink" };
          return classes;
        }
        export function row(): string { return rowClass() + toneClasses().a; }
      `),
    );
  });

  it("rewrites a use inside another constant's annotation or value", () => {
    expect(
      converted(`
        const KINDS = ["a", "b"];
        export const LABELS: Record<(typeof KINDS)[number], string> = {
          [KINDS[0] ?? "a"]: "A",
        };
      `),
    ).toBe(
      squashed(`
        function kinds() { return ["a", "b"]; }
        export function labels(): Record<(ReturnType<typeof kinds>)[number], string> { return {
          [kinds()[0] ?? "a"]: "A",
        }; }
      `),
    );
  });

  it("wraps a value that starts on its own line, so return still returns it", () => {
    expect(
      converted(`
        const ROWS =
          // the two rows
          [1, 2];
        export function count(): number { return ROWS.length; }
      `),
    ).toBe(
      squashed(`
        function rows() { return ( // the two rows
          [1, 2]); }
        export function count(): number { return rows().length; }
      `),
    );
  });

  it("writes an arrow as a declaration and leaves its uses alone", () => {
    expect(
      converted(`
        const pad = (n: number) => String(n).padStart(2, "0");
        export const load = async <T,>(value: T): Promise<T> => {
          return value;
        };
        const later = function (n: number) { return pad(n); };
        export function read(): string { return pad(1) + later(2); }
      `),
    ).toBe(
      squashed(`
        function pad(n: number) { return ( String(n).padStart(2, "0")); }
        export async function load<T,>(value: T): Promise<T> {
          return value;
        }
        function later(n: number) { return pad(n); }
        export function read(): string { return pad(1) + later(2); }
      `),
    );
  });

  it("converts a constant that reads a converted one as its module loads", () => {
    const { texts } = run({
      "src/probe/a.ts": `
        export const BASE = "a";
        export const ALIAS = BASE;
        export const MAX = 3;
      `,
      "test/probe/a.test.ts": `
        import { BASE, MAX } from "../../src/probe/a";
        const fixture = { base: BASE, max: MAX };
        const untouched = { max: MAX };
        const later = () => BASE;
        export const all = () => [fixture, untouched, later()];
      `,
      "src/elsewhere.ts": `
        import { BASE } from "./probe/a";
        export const READ_AT_LOAD = BASE;
      `,
    });

    expect(texts["src/probe/a.ts"]).toBe(
      squashed(`
        export function base() { return "a"; }
        export function alias() { return base(); }
        export const MAX = 3;
      `),
    );
    expect(texts["test/probe/a.test.ts"]).toBe(
      squashed(`
        import { base, MAX } from "../../src/probe/a";
        function fixture() { return { base: base(), max: MAX }; }
        const untouched = { max: MAX };
        const later = () => base();
        export const all = () => [fixture(), untouched, later()];
      `),
    );
    // Not a target and not a test: its own PR converts it.
    expect(texts["src/elsewhere.ts"]).toBe(
      squashed(`
        import { base } from "./probe/a";
        export const READ_AT_LOAD = base();
      `),
    );
  });

  it("renames a constant in the comments of the files that name it", () => {
    expect(
      converted(`
        /** Longer than \`ROW_LIMIT\` is refused; ROW_LIMITS is another word. */
        const ROW_LIMIT = [10];
        // ROW_LIMIT again, and obj.ROW_LIMIT is a property.
        export function limit(): number | undefined { return ROW_LIMIT[0]; }
      `),
    ).toBe(
      squashed(`
        /** Longer than \`rowLimit()\` is refused; ROW_LIMITS is another word. */
        function rowLimit() { return [10]; }
        // rowLimit() again, and obj.ROW_LIMIT is a property.
        export function limit(): number | undefined { return rowLimit()[0]; }
      `),
    );
  });

  it("renames a story's cite of a file that declares or uses the constant", () => {
    const { plan } = convert(
      programOf({
        "src/probe/a.ts": `
          export const STALLED = { after: 1 };
          export const kept = (): number => STALLED.after;
        `,
        "src/probe/b.ts": `
          import { STALLED } from "./a";
          export function read(): number { return STALLED.after; }
        `,
      }),
      FILES,
      ROOT,
    );
    const renames = renamesOf(plan.changes, (file) =>
      file.fileName.slice(ROOT.length),
    );
    const story = [
      "    // source: src/probe/a.ts STALLED, kept (STALLED; a note) STALLED; src/probe/b.ts read, STALLED.after",
      "    // source: src/probe/c.ts STALLED, kept;src/probe/a.ts kept,STALLED",
      "    runner -> app 'src/probe/a.ts STALLED is a step, not a cite'",
    ];

    expect(renameCites(story.join("\n"), renames).split("\n")).toStrictEqual([
      "    // source: src/probe/a.ts stalled, kept (STALLED; a note) STALLED; src/probe/b.ts read, stalled.after",
      "    // source: src/probe/c.ts STALLED, kept;src/probe/a.ts kept,stalled",
      "    runner -> app 'src/probe/a.ts STALLED is a step, not a cite'",
    ]);
  });

  it("changes nothing on a second run", () => {
    const first = run({
      "src/probe/a.ts": `
        export const TABLE = { a: "A" };
        const pad = (n: number) => String(n);
        export function read(): string { return TABLE.a + pad(1); }
      `,
      "test/probe/a.test.ts": `
        import { TABLE } from "../../src/probe/a";
        const fixture = [TABLE];
        export const all = () => fixture;
      `,
    });
    const second = run(first.tree);

    expect(Object.keys(first.texts)).toHaveLength(2);
    expect(second.texts).toStrictEqual({});
    expect(second.refused).toStrictEqual([]);
  });

  it("leaves alone what the rule lets through", () => {
    const { texts, refused } = run({
      "src/probe/a.ts": `
        export const MAX = 80;
        export const KINDS = ["a", "b"] as const;
        const cache = new WeakMap<object, string>();
        let held: object | undefined;
        export function read() { return [MAX, KINDS, cache, held]; }
      `,
    });

    expect(texts).toStrictEqual({});
    expect(refused).toStrictEqual([]);
  });

  it("refuses a value that needs one identity", () => {
    expect(
      refusals(`
        const SEEN = new Set(["a"]);
        const ROWS = ["a"];
        const TOTALS = { count: 1 };
        const NONE = { kind: "none" };
        const KNOWN = [{ id: 1 }];
        const SHAPE = /a/gu;
        const PLAIN = /a/u;
        export function touch(value: object, text: string) {
          SEEN.add("b");
          ROWS.push("b");
          TOTALS.count = 2;
          return [value === NONE, KNOWN.includes(KNOWN[0]!), SHAPE.exec(text), PLAIN.test(text)];
        }
      `),
    ).toStrictEqual([
      "SEEN: it is changed in place, so it needs one instance",
      "ROWS: it is changed in place, so it needs one instance",
      "TOTALS: it is changed in place, so it needs one instance",
      "NONE: it is compared or looked up by identity",
      "SHAPE: its regex keeps a place between calls (g or y with exec or test)",
    ]);
  });

  it("refuses a value changed through what it holds, stepped, or matched by identity", () => {
    expect(
      refusals(`
        const BOOK = { rows: [1], deep: { n: 0 } };
        const TALLY = { n: 0 };
        const DEEP = { at: { n: 0 } };
        const KEY = { id: 1 };
        const OTHER = { id: 2 };
        const BY_KEY = new WeakMap<object, number>();
        export function touch(value: object): unknown {
          BOOK.rows.push(2);
          TALLY.n++;
          --DEEP.at.n;
          BY_KEY.set(KEY, 1);
          return Object.is(value, OTHER);
        }
      `),
    ).toStrictEqual([
      "BOOK: it is changed in place, so it needs one instance",
      "TALLY: it is changed in place, so it needs one instance",
      "DEEP: it is changed in place, so it needs one instance",
      "KEY: it is compared or looked up by identity",
      "OTHER: it is compared or looked up by identity",
    ]);
  });

  it("refuses a value read once as the module loads, and a built regex that keeps its place", () => {
    expect(
      refusals(`
        const STARTED = Date.now();
        const BORN = { at: new Date() };
        const SALT = [Math.random()];
        const MARK = Symbol(\`mark\`);
        const WORDS = new RegExp("\\\\w+", "g");
        const flags: string = "u";
        const LOOSE = new RegExp("a", flags);
        const LATER = () => Date.now();
        const PLAIN = new RegExp("a", "u");
        export function read(text: string): unknown {
          return [STARTED, BORN, SALT, MARK, WORDS.exec(text), LOOSE.test(text), LATER, PLAIN.test(text)];
        }
      `).filter((line) => !line.startsWith("LATER")),
    ).toStrictEqual([
      "STARTED: it is read once as the module loads (the clock, chance or a new symbol)",
      "BORN: it is read once as the module loads (the clock, chance or a new symbol)",
      "SALT: it is read once as the module loads (the clock, chance or a new symbol)",
      "MARK: it is read once as the module loads (the clock, chance or a new symbol)",
      "WORDS: its regex keeps a place between calls (g or y with exec or test)",
      "LOOSE: its regex keeps a place between calls (g or y with exec or test)",
    ]);
  });

  it("lists a schema built in a loop and an object handed to React", () => {
    expect(
      run({
        "src/probe/a.tsx": `
          declare function useThing(options: { labels: object }, deps?: unknown[]): void;
          declare function Row(props: { labels?: object; style?: object }): null;
          const row = { safeParse: (value: unknown) => value };
          const LABELS = { a: "A" };
          const WORD = "a";
          function one(value: unknown): unknown {
            return row.safeParse(value);
          }
          export function all(values: unknown[]): unknown[] {
            for (const value of values) row.safeParse(value);
            return values.map((value) => one(value));
          }
          export function Screen({ isOn }: { isOn: boolean }) {
            useThing({ labels: LABELS }, [LABELS]);
            return (
              <>
                <Row labels={ LABELS } />
                <Row labels={isOn ? LABELS : undefined} />
                <Row style={{ ...LABELS }} />
                <Row {...LABELS} />
                <Row labels={{ word: WORD, size: Object.keys(LABELS).length }} />
              </>
            );
          }
        `,
      }).toReview,
    ).toStrictEqual([
      "a.tsx:11 row() is built in a loop",
      "a.tsx:8 row() is built by one(), which a.tsx:12 calls in a loop",
      "a.tsx:15 labels() is a new object each render",
      "a.tsx:15 labels() is a new object each render",
      "a.tsx:18 labels() is a new object each render",
      "a.tsx:19 labels() is a new object each render",
      "a.tsx:20 labels() is a new object each render",
      "a.tsx:21 labels() is a new object each render",
    ]);
  });

  it("lets a primitive be compared, and a /g regex be passed along", () => {
    expect(
      converted(`
        const CODE = "refused";
        const DIGITS = /\\d/gu;
        export function strip(text: string): string | boolean {
          return text === CODE || text.replaceAll(DIGITS, "");
        }
      `),
    ).toBe(
      squashed(`
        function code() { return "refused"; }
        function digits() { return /\\d/gu; }
        export function strip(text: string): string | boolean {
          return text === code() || text.replaceAll(digits(), "");
        }
      `),
    );
  });

  it("refuses a JSX tag, a component's name and a value that is called", () => {
    expect(
      refusals(
        `
        declare function memo<T>(inner: T): T;
        declare function factory(): (n: number) => number;
        const Row = memo(() => null);
        const Label = { text: "a" };
        const WRAPPED = memo(() => null);
        const double = factory();
        export function view() { return [<WRAPPED />, Label, double(2), Row]; }
      `,
        "src/probe/a.tsx",
      ),
    ).toStrictEqual([
      "Row: its name is a component's or a context's",
      "Label: its name is a component's or a context's",
      "WRAPPED: its value is a function: write a declaration that forwards to it",
      "double: its value is a function: write a declaration that forwards to it",
    ]);
  });

  it("refuses the shapes it cannot rewrite, each with its reason", () => {
    expect(
      refusals(`
        type Check = (n: number) => boolean;
        const isEven: Check = (n) => n % 2 === 0;
        const FIRST = "a", SECOND = "b";
        const KEY = "id";
        const NEW = "new";
        const Shape = { a: "A" };
        type Shape = typeof Shape;
        let count = 0;
        const [HEAD] = ["a"];
        export interface Keyed { [KEY]: string }
        export const read = (): unknown => [isEven, FIRST, SECOND, NEW, count, HEAD];
      `),
    ).toStrictEqual([
      "isEven: it is a function typed by its annotation: write it as a declaration",
      "FIRST: it shares its statement with another declaration",
      "SECOND: it shares its statement with another declaration",
      "KEY: it names a key in a type",
      "NEW: its new name, new, is a keyword",
      "Shape: its name is a component's or a context's",
      "count: it is a let",
      "[HEAD]: it is a destructuring",
    ]);
  });

  it("refuses a constant a frozen file uses, and two that would share a name", () => {
    const { refused, texts } = run({
      "src/probe/a.ts": `
        export const ROUTE_ID = "/a";
        export const ROW_MAX = "9";
      `,
      "src/probe/b.ts": `
        import { ROW_MAX } from "./a";
        const ROW__MAX = "8";
        export function read(): string { return ROW_MAX + ROW__MAX; }
      `,
      "src/frozen.ts": `
        import { ROUTE_ID } from "./probe/a";
        export const id = ROUTE_ID;
      `,
    });

    expect(refused).toStrictEqual([
      "ROUTE_ID: a file the codemod leaves alone uses it",
      "ROW__MAX: another constant in a file that uses it also becomes rowMax",
    ]);
    expect(texts["src/frozen.ts"]).toBeUndefined();
  });
});
