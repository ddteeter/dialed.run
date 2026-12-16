/**
 * Reading TypeScript source as text, for the architecture tests that cannot
 * import what they check.
 *
 * Route files and `modules/*\/functions.ts` pull TanStack Start's virtual
 * entries, so a test that imports one fails outright. The rules about them
 * are therefore checked against their source, inlined by Vite via `?raw`
 * because the workers pool sandboxes the real filesystem.
 *
 * Shared by `server-functions-are-glue` and `routes-stamp-hydration`, which
 * ask different questions of the same text. Extracted when the second one
 * arrived rather than copied — a second scanner that strips comments
 * slightly differently is two rival answers to "what counts as code".
 */

const QUOTES = new Set(['"', "'", "`"]);

function skipLineComment(source: string, start: number): number {
  let index = start;
  while (index < source.length && source.charAt(index) !== "\n") index += 1;
  return index;
}

function skipBlockComment(source: string, start: number): number {
  let index = start + 2;
  while (index < source.length) {
    if (source.charAt(index) === "*" && source.charAt(index + 1) === "/") {
      return index + 2;
    }
    index += 1;
  }
  return index;
}

function endOfStringLiteral(source: string, start: number): number {
  const quote = source.charAt(start);
  let index = start + 1;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === "\\") {
      index += 2;
      continue;
    }
    index += 1;
    if (char === quote) return index;
  }
  return index;
}

/**
 * Source with comments removed and strings kept. A regex over raw source
 * finds "@tanstack/react-start" in the paragraph explaining why a file
 * avoids it — which is how three files that import nothing of the sort
 * ended up looking like they did.
 *
 * `charAt` rather than indexing: it returns "" past the end, so no step
 * needs undefined handling.
 */
export function withoutComments(source: string): string {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const pair = source.slice(index, index + 2);
    if (pair === "//") {
      index = skipLineComment(source, index);
    } else if (pair === "/*") {
      index = skipBlockComment(source, index);
    } else if (QUOTES.has(source.charAt(index))) {
      const end = endOfStringLiteral(source, index);
      out += source.slice(index, end);
      index = end;
    } else {
      out += source.charAt(index);
      index += 1;
    }
  }
  return out;
}

/**
Code with the string bodies blanked too, so `case "x":` still reads as code.
*/
export function codeOnly(source: string): string {
  return withoutComments(source).replaceAll(
    /(["'`])(?:\\.|(?!\1).)*\1/gs,
    '""',
  );
}

/**
The repo-relative path behind one of `import.meta.glob`'s keys.
*/
export function repoPath(globPath: string): string {
  return globPath.replace("../../", "");
}

/**
 * Is this the source a human wrote, or stryker's rewrite of it?
 *
 * Stryker instruments in a sandbox copy, and its instrumentation turns
 * every block statement into `if (stryMutAct_…) {} else {…}`. Vite's `?raw`
 * then inlines *that*, so a scan would find stryker's `if` rather than ours
 * and fail on a file that is perfectly good glue — which is exactly what
 * the mutation analyzer running over a changed `functions.ts` produced, as
 * a dry-run crash with no hint of the cause.
 *
 * These rules are statements about what a human wrote, so they are checked
 * against human-written source only: a mutation run skips whichever files
 * it is currently instrumenting, and every ordinary `npm test` and CI run
 * — which never instrument — scans all of them.
 *
 * `stryMutAct_` is a generated identifier no human writes, so this cannot
 * quietly disable a check on real source. `grep -r stryMutAct_ src` is the
 * one-line way to confirm that.
 */
export function isInstrumented(source: string): boolean {
  return source.includes("stryMutAct_");
}

/**
 * A layout route: its component renders `<Outlet` and wraps the pages
 * under it (the `/desk` layout seats the top bar's Sign out, R55·194).
 * It is not a screen of its own, so the per-screen rules (one h1, a
 * shell that stamps hydration) are checked on its children instead.
 * Shared by `one-h1-per-route` and `routes-stamp-hydration`, which pick
 * the same screens.
 */
export function isLayoutRoute(source: string): boolean {
  return /<Outlet[\s/>]/u.test(codeOnly(source));
}

const DECLARATION = /^(?:export )?(?:const|async function|function) (\w+)/u;
const DECLARATION_START =
  /^(?=(?:export )?(?:const|async function|function) \w)/mu;

/**
 * Each top-level declaration in a set of module sources, by name
 * (`account/handles/username.ts claimUsername`), with its own text: from
 * its declaration to the next top-level declaration, comments removed.
 * Skips a file stryker is instrumenting.
 */
export function declarationsIn(
  sources: Readonly<Record<string, string>>,
): { name: string; body: string }[] {
  return Object.entries(sources)
    .filter(([, source]) => !isInstrumented(source))
    .flatMap(([path, source]) => {
      const file = repoPath(path).replace("src/modules/", "");
      // One chunk per top-level declaration, each starting at it.
      const chunks = withoutComments(source).split(DECLARATION_START);
      return chunks.flatMap((body) => {
        const name = DECLARATION.exec(body)?.[1];
        return name === undefined ? [] : { name: `${file} ${name}`, body };
      });
    });
}

/**
 * Each server function in a set of `functions.ts` sources, by name
 * (`account/functions.ts claimUsernameFn`), with its own text. Shared by
 * `terms-exempt`, `verification-class` and `runner-purges`, which ask
 * different questions of the same functions.
 */
export function serverFunctionsIn(
  sources: Readonly<Record<string, string>>,
): { name: string; body: string }[] {
  return declarationsIn(sources).filter(({ body }) =>
    body.includes("createServerFn("),
  );
}

const SIGNED_IN_GATES =
  /\b(?:requireUserId|requireUserIdBeforeTerms|requireSignedInSince|requireUserIdWhileLeaving|checkCurrentPassword)\b/u;

/**
 * The verification class a body's text says it is (D-113; the classes
 * are `verification-class`'s). A route handler's session read
 * (`sessionFromRequest`) counts as signed-in unless it is only an optional
 * one (`optionalUserIdFrom`).
 */
export function classOf(body: string): string {
  const isVerified = /\bverifiedUserId\b/u.test(body);
  if (/\brequireAdmin\(/u.test(body)) {
    return isVerified ? "admin" : "admin-unconfirmed";
  }
  if (isVerified) return "verified";
  if (/\boptionalVerifiedUserId\(/u.test(body)) return "verified-viewer";
  const hasSessionRead =
    /\bsessionFromRequest\(/u.test(body) &&
    !/\boptionalUserIdFrom\(/u.test(body);
  return hasSessionRead || SIGNED_IN_GATES.test(body)
    ? "unconfirmed"
    : "sessionless";
}

const HANDLER_START = /^(?=[ \t]+(?:GET|POST|PUT|PATCH|DELETE):)/mu;
const HANDLER_METHOD = /^[ \t]+(GET|POST|PUT|PATCH|DELETE):/u;

/**
 * Each `server.handlers` entry in a set of route sources, by file and
 * method (`routes/api/auth/$.ts POST`), with its own text up to the next
 * one.
 */
export function routeHandlersIn(
  sources: Readonly<Record<string, string>>,
): { name: string; body: string }[] {
  return Object.entries(sources)
    .filter(
      ([path, source]) =>
        !isInstrumented(source) &&
        !path.endsWith("routeTree.gen.ts") &&
        source.includes("handlers:"),
    )
    .flatMap(([path, source]) => {
      const file = repoPath(path).replace("src/", "");
      const code = withoutComments(source);
      const handlers = code.slice(code.indexOf("handlers:"));
      return handlers.split(HANDLER_START).flatMap((body) => {
        const method = HANDLER_METHOD.exec(body)?.[1];
        return method === undefined ? [] : { name: `${file} ${method}`, body };
      });
    });
}
