/**
 * `npx tsx scripts/sync-child-timeouts.ts`: give every synchronous child
 * call under `test/` and `scripts/` a `timeout` and a `killSignal`
 * (#2069; `./sync-child-timeouts/calls.ts` says why).
 *
 * The codemod is kept so that a rebase conflict, or a call a new file
 * adds, is fixed by running it again rather than by hand. It is
 * idempotent: a call that sets both already is left alone, so a second
 * run changes nothing. It adds only what is missing, after the options
 * literal's last property, or a new literal after the call's last
 * argument, and then runs Prettier over the files it changed.
 *
 * It refuses an options argument that is not a literal, since only
 * running the code shows what it holds. Each refusal is printed with its
 * file and line, and the run exits 1; write that call's options as a
 * literal by hand.
 *
 * The limit is a minute unless `SLOW` names the file. A minute is
 * about 85 times the slowest case seen in a test that spawns a child
 * (`protected-paths.node.test.ts`, 0.7 s each, unloaded), so a loaded
 * machine stays well inside it; a child that hangs costs a minute, not
 * the gate lock.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  syncChildCalls,
  type SyncChildCall,
} from "./sync-child-timeouts/calls";

const ROOTS = ["test", "scripts"];
const SOURCE = /\.[cm]?tsx?$/u;
const MINUTE = 60_000;

/**
Files whose children are slow by design, and their limit.
*/
const SLOW: Readonly<Record<string, number>> = {
  // knip reads the whole project.
  "test/architecture/knip-doors.node.test.ts": 5 * MINUTE,
  // ffmpeg muxes a whole recording.
  "scripts/demo-mux.ts": 10 * MINUTE,
  "scripts/diagram-record.ts": 10 * MINUTE,
  // uvx may install fonttools first, and git clones a font repository.
  "scripts/card-fonts.ts": 10 * MINUTE,
  // unzip expands the cities dump.
  "scripts/load-cities.ts": 10 * MINUTE,
  // npm reads the whole installed tree.
  "scripts/open-source-list.ts": 2 * MINUTE,
};

function sourcesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => SOURCE.test(name))
    .map((name) => path.join(root, name))
    .toSorted((a, b) => a.localeCompare(b));
}

/**
`600_000`: the digits grouped as a reader would write them.
*/
function grouped(ms: number): string {
  const groups: string[] = [];
  for (let end = String(ms).length; end > 0; end -= 3) {
    groups.unshift(String(ms).slice(Math.max(0, end - 3), end));
  }
  return groups.join("_");
}

interface Edit {
  readonly at: number;
  readonly text: string;
}

function editFor(call: SyncChildCall, limit: number): Edit | undefined {
  const values = { timeout: grouped(limit), killSignal: '"SIGKILL"' };
  const properties = call.missing
    .map((bound) => `${bound}: ${values[bound]}`)
    .join(", ");
  const { options } = call;
  if (options.kind === "absent") {
    return { at: options.after, text: `, { ${properties} }` };
  }
  if (options.kind === "opaque") return undefined;
  const last = options.node.properties.at(-1);
  return last === undefined
    ? { at: options.node.getStart() + 1, text: ` ${properties} ` }
    : { at: last.end, text: `, ${properties}` };
}

const changed: string[] = [];
const refused: string[] = [];
const files = ROOTS.flatMap((root) => sourcesUnder(root));
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const edits: Edit[] = [];
  for (const call of syncChildCalls(file, text)) {
    if (call.missing.length === 0) continue;
    const edit = editFor(call, SLOW[file] ?? MINUTE);
    const site = `${file}:${String(call.line)} ${call.callee}(${call.command}, …)`;
    if (edit === undefined) refused.push(site);
    else {
      edits.push(edit);
      console.log(`bounded ${site}`);
    }
  }
  if (edits.length === 0) continue;
  let next = text;
  const latestFirst = edits.toSorted((a, b) => b.at - a.at);
  for (const edit of latestFirst) {
    next = next.slice(0, edit.at) + edit.text + next.slice(edit.at);
  }
  writeFileSync(file, next);
  changed.push(file);
}

if (changed.length > 0) {
  execFileSync(
    process.execPath,
    ["node_modules/prettier/bin/prettier.cjs", "--write", ...changed],
    { stdio: "inherit", timeout: 2 * MINUTE, killSignal: "SIGKILL" },
  );
}
console.log(`${String(changed.length)} files changed`);
for (const site of refused) {
  console.error(`refused ${site}: its options are not a literal`);
}
if (refused.length > 0) process.exitCode = 1;
