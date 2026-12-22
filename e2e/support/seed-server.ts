/**
 * The seed server (#1917, S-33; `docs/ios/workplan/05-testing.md` §7): a
 * fresh account and its rows for one iOS journey, over HTTP, since the
 * journey is Swift and the seeding code is this repo's TypeScript.
 *
 *   DIALED_E2E_PORT=3201 tsx e2e/support/seed-server.ts
 *
 * It listens on 127.0.0.1 at the Worker's port + 100:
 *
 * - `GET /health`: `{ok, worker}`, 200 once the Worker answers, else 503;
 * - `POST /accounts` `{journey, stopAt?}`: `{email, password, userId,
 *   handle, token}`;
 * - `POST /seed/<scenario>` `{userId, …params}`: `{ids}`.
 *
 * A request it turns down answers why, in `{error}`. When the seeding itself
 * fails it answers 500, and what failed is in this process's log.
 *
 * Node only, and beside the Worker, never in it: the Worker is reached
 * through the endpoints every client uses, and nothing under `src/`
 * imports this (`test/architecture/seed-server-stays-out.test.ts`).
 */
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import process from "node:process";
import { json } from "node:stream/consumers";

import { unstable_readConfig as readConfig } from "wrangler";
import { z } from "zod";

import { userProfiles } from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { withLocalDb } from "./local-db";
import {
  accountRequestSchema,
  asSignedIn,
  makeAccount,
  type SeedAccount,
} from "./seed-accounts";
import { seedScenario } from "./seed-scenarios";
import {
  parseBody,
  SeedRefused,
  type SeedWorld,
} from "./seed-scenarios/scenario";

const SEED_PORT_OFFSET = 100;
const HEALTH_MS = 5000;

/**
The config `withLocalDb` opens its databases from.
*/
const WRANGLER_CONFIG = "wrangler.jsonc";

export interface SeedServer {
  readonly origin: string;
  readonly close: () => Promise<void>;
}

/**
 * Throws unless the databases seeds go to are this checkout's local ones:
 * a D1 binding marked `remote` would send every row to the deployed
 * database, and a local D1 with no tables is one nobody has migrated.
 */
async function checkLocalDatabase(configPath: string): Promise<void> {
  const remote = readConfig({ config: configPath })
    .d1_databases.filter((database) => database.remote === true)
    .map((database) => database.binding);
  if (remote.length > 0) {
    throw new Error(
      `${configPath} points ${remote.join(", ")} at a remote database; the seed server writes only to a local one`,
    );
  }
  try {
    await withLocalDb(({ core }) =>
      core.select({ id: userProfiles.userId }).from(userProfiles).limit(1),
    );
  } catch (error) {
    throw new Error(
      "the local database cannot be read; apply its migrations first",
      { cause: error },
    );
  }
}

function answer(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function doesAnswer(worker: string): Promise<boolean> {
  try {
    const meta = await fetch(new URL("/v1/meta", worker), {
      signal: AbortSignal.timeout(HEALTH_MS),
    });
    return meta.ok;
  } catch {
    return false;
  }
}

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  try {
    return await json(request);
  } catch {
    throw new SeedRefused(400, "the body is not JSON");
  }
}

/**
 * Starts the seed server for the Worker on `workerPort`, or throws before
 * listening when the database is not a local one.
 */
export async function startSeedServer(
  workerPort: number,
  configPath = WRANGLER_CONFIG,
): Promise<SeedServer> {
  await checkLocalDatabase(configPath);
  const worker = `http://localhost:${String(workerPort)}`;
  // This server's addresses are its own: the id is new at each start.
  const run = newUlid().toLowerCase();
  let made = 0;
  // In memory alone, so a runner made before a restart is one it refuses.
  const accounts = new Map<string, SeedAccount>();

  async function newAccount(
    label: string,
    stopAt?: Parameters<typeof makeAccount>[2],
  ): Promise<SeedAccount> {
    made += 1;
    const localPart = `${label}-${run}-${String(made)}`;
    const account = await makeAccount(worker, localPart, stopAt);
    accounts.set(account.userId, account);
    return account;
  }

  const world: SeedWorld = {
    asRunner: async (userId, work) => {
      const account = accounts.get(userId);
      if (account === undefined) {
        throw new SeedRefused(404, `no runner ${userId} made by this server`);
      }
      return asSignedIn(worker, account, work);
    },
    asNewRunner: async (label, work) =>
      asSignedIn(worker, await newAccount(label), work),
  };

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    // Only the path is read; the base is never fetched.
    const { pathname } = new URL(request.url ?? "/", "https://seed.invalid");
    const route = `${request.method ?? ""} ${pathname}`;
    if (route === "GET /health") {
      const isUp = await doesAnswer(worker);
      answer(response, isUp ? 200 : 503, { ok: isUp, worker });
      return;
    }
    if (route === "POST /accounts") {
      const { journey, stopAt } = parseBody(
        accountRequestSchema,
        await bodyOf(request),
      );
      answer(response, 200, await newAccount(journey, stopAt));
      return;
    }
    const scenario = /^POST \/seed\/(?<name>[a-z-]+)$/u.exec(route)?.groups;
    if (scenario?.name === undefined) {
      throw new SeedRefused(404, `no endpoint ${route}`);
    }
    const ids = await seedScenario(world, scenario.name, await bodyOf(request));
    answer(response, 200, { ids });
  }

  async function respond(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    try {
      await handle(request, response);
    } catch (error) {
      if (error instanceof SeedRefused) {
        answer(response, error.status, { error: error.message });
        return;
      }
      // Not the caller's doing: what failed is for whoever runs the server.
      console.error(error);
      answer(response, 500, { error: "seeding failed; see the server's log" });
    }
  }

  const server = createServer((request, response) => {
    void respond(request, response);
  });
  const port = workerPort + SEED_PORT_OFFSET;
  server.listen(port, "127.0.0.1");
  // Rejects on `error`, so a port in use stops the start.
  await once(server, "listening");
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
}

if (import.meta.main) {
  const port = z.coerce
    .number()
    .int()
    .positive()
    .parse(process.env.DIALED_E2E_PORT);
  const seedServer = await startSeedServer(port);
  console.log(`Seed server on ${seedServer.origin}`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void seedServer.close();
    });
  }
}
