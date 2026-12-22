import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { toJSONAsync } from "seroval";

import { SERVER_FN_PREFIX } from "../../src/modules/ops/edge/server-fn-path";

/**
 * Which server function a request calls, by name, against either server
 * the suite drives (`E2E_SERVER` in playwright.config.ts).
 *
 * TanStack Start addresses a server function by an id at the end of its
 * `/_serverFn/` URL. In dev that id is the declaration itself, base64url
 * JSON naming the file and the export, so the name reads straight off the
 * URL. A production build hashes it instead, and the one place the hash
 * meets the name again is the resolver manifest the build writes into the
 * server bundle, which is read here, once.
 *
 * Reading the manifest leans on how Start lays out its build output. If an
 * update moves it, this throws and says so, rather than letting every stub
 * silently match nothing (design 156).
 */
const ASSETS = path.join("dist", "server", "assets");
const RESOLVER = "__23tanstack-start-server-fn-resolver-";
const HASHED = /^[\da-f]{64}(?:_\d+)?$/u;
const ENTRY =
  /"(?<id>[\da-f]{64}(?:_\d+)?)":\s*\{\s*functionName:\s*"(?<name>[^"]+)"/gu;

/**
 * Filled on first use, so a run against dev never reads the build.
 */
const manifest = new Map<string, string>();

function manifestNames(): ReadonlyMap<string, string> {
  if (manifest.size > 0) return manifest;
  // The resolver is usually a chunk of its own, but Rollup folds it into
  // another when the server's import graph changes (design 165's
  // `server.ts` reads the route tree), so the entries are what is looked
  // for, in the named chunk first.
  const files = readdirSync(ASSETS).filter((entry) => entry.endsWith(".js"));
  const ordered = [
    ...files.filter((entry) => entry.startsWith(RESOLVER)),
    ...files.filter((entry) => !entry.startsWith(RESOLVER)),
  ];
  for (const file of ordered) {
    const source = readFileSync(path.join(ASSETS, file), "utf8");
    for (const match of source.matchAll(ENTRY)) {
      const { id, name } = match.groups ?? {};
      if (id !== undefined && name !== undefined) manifest.set(id, name);
    }
    if (manifest.size > 0) return manifest;
  }
  throw new Error(
    `No server-function manifest in ${ASSETS}: run \`npm run build\` first, or TanStack Start has changed its manifest.`,
  );
}

function serverFnName(segment: string): string {
  return HASHED.test(segment)
    ? (manifestNames().get(segment) ?? "")
    : Buffer.from(segment, "base64url").toString("utf8");
}

/**
 * Whether `url` is a call to the server function whose name holds `name`.
 */
export function isServerFnCall(url: string, name: string): boolean {
  const segment = new URL(url).pathname.split("/").pop() ?? "";
  return `${url} ${serverFnName(segment)}`.includes(name);
}

/**
 * How long one call may take: a dev server compiles the function's module
 * on its first request.
 */
const CALL_MS = 60_000;

/**
 * A server function by where it is declared and the name it is exported as.
 */
interface ServerFn {
  readonly file: string;
  readonly name: string;
}

/**
 * The ids a browser would call from `file`: a dev server serves the module
 * with each function replaced by its client stub, which names the id. A
 * build serves no source, so its manifest is read instead.
 */
async function clientIdsIn(origin: string, file: string): Promise<string[]> {
  const served = await fetch(new URL(file, origin), {
    signal: AbortSignal.timeout(CALL_MS),
  });
  const text = await served.text();
  const type = served.headers.get("content-type") ?? "";
  if (!type.includes("javascript"))
    return Array.from(manifestNames(), ([id]) => id);
  const stubs = text.matchAll(/createClientRpc\(\s*"([^"]+)"/gu);
  return Array.from(stubs, ([, id = ""]) => id);
}

/**
 * Calls a POST server function from Node, as the app's own page does: its
 * id, the app's `Origin` (its CSRF check reads it), and the input in the
 * form Start's client writes, by the serializer Start uses. A function
 * that refuses with a value still answers 200, so the caller checks what
 * the call was for.
 */
export async function postServerFn(
  origin: string,
  { file, name }: ServerFn,
  data: Readonly<Record<string, unknown>>,
  cookie = "",
): Promise<void> {
  const ids = await clientIdsIn(origin, file);
  // From the start of a word, so `retireItemFn` is not `unretireItemFn`.
  const named = new RegExp(String.raw`\b${name}`, "u");
  const [id, ...others] = ids.filter((each) => named.test(serverFnName(each)));
  if (id === undefined || others.length > 0) {
    throw new Error(`${file} does not serve one server function "${name}"`);
  }
  const response = await fetch(new URL(`${SERVER_FN_PREFIX}${id}`, origin), {
    method: "POST",
    headers: {
      origin,
      cookie,
      "content-type": "application/json",
      "x-tsr-serverFn": "true",
    },
    body: JSON.stringify(await toJSONAsync({ data })),
    signal: AbortSignal.timeout(CALL_MS),
  });
  const said = await response.text();
  if (!response.ok) {
    throw new Error(`${name} answered ${String(response.status)}: ${said}`);
  }
}
