/**
 * Covers: the seed server iOS journeys are seeded through (#1917): an
 * account made through the Worker's own endpoints, its bearer reading
 * `/v1`, a seeded piece read back, the refusals, and its start.
 *
 * It opens no page. It is e2e because its subject is the running Worker
 * and the local database the two processes share, and so that a web
 * change that breaks seeding fails here, on the web PR.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { startSeedServer, type SeedServer } from "./seed-server";

const accountSchema = z.strictObject({
  email: z.string(),
  password: z.string(),
  userId: z.string(),
  handle: z.string(),
  token: z.string(),
});
const pieceSeededSchema = z.object({ ids: z.object({ pieceId: z.string() }) });

function portOf(baseURL = ""): number {
  return Number(new URL(baseURL).port);
}

async function post(
  server: SeedServer,
  route: string,
  body: string,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(new URL(route, server.origin), {
    method: "POST",
    body,
  });
  return { status: response.status, body: await response.json() };
}

test("an account's token reads its closet over /v1, empty and then with the seeded piece", async ({
  baseURL,
  request,
}) => {
  test.setTimeout(90_000);
  const server = await startSeedServer(portOf(baseURL));
  try {
    const made = await post(server, "/accounts", '{"journey":"seed-spec"}');
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const account = accountSchema.parse(made.body);
    expect(account.email).toMatch(/^seed-spec-[\da-z]{26}-1@example\.com$/u);

    const headers = { authorization: `Bearer ${account.token}` };
    const session = await request.get("/v1/session", { headers });
    expect(session.status()).toBe(200);
    expect(await session.json()).toMatchObject({
      user: {
        id: account.userId,
        email: account.email,
        emailConfirmed: true,
        hasPassword: true,
      },
    });

    const params = { userId: account.userId, name: "Seeded shell" };
    const body = JSON.stringify(params);
    expect(await post(server, "/seed/empty-closet", body)).toStrictEqual({
      status: 200,
      body: { ids: {} },
    });
    const empty = await request.get("/v1/closet/pieces", { headers });
    expect(await empty.json()).toMatchObject({ data: [], totalCount: 0 });

    const seeded = await post(server, "/seed/closet-piece", body);
    expect(seeded.status).toBe(200);
    const { pieceId } = pieceSeededSchema.parse(seeded.body).ids;
    const closet = await request.get("/v1/closet/pieces", { headers });
    expect(closet.status()).toBe(200);
    expect(await closet.json()).toMatchObject({
      data: [{ id: pieceId, name: "Seeded shell", category: "top" }],
      totalCount: 1,
    });

    // The closet is no longer the one the scenario promises.
    const refused = await post(server, "/seed/empty-closet", body);
    expect(refused.status).toBe(409);
  } finally {
    await server.close();
  }
});

test("a request it cannot serve is refused, and says why", async ({
  baseURL,
}) => {
  const server = await startSeedServer(portOf(baseURL));
  try {
    const nobody = '{"userId":"seed-spec-nobody"}';
    for (const [route, body, status, reason] of [
      ["/seed/nothing-like-it", nobody, 404, "there are: empty-closet"],
      ["/seed/closet-piece", nobody, 404, "no runner seed-spec-nobody"],
      ["/seed/closet-piece", "{}", 400, "userId"],
      ["/accounts", '{"journey":"Not A Slug"}', 400, "journey"],
      ["/accounts", "not json", 400, "not JSON"],
      ["/elsewhere", "{}", 404, "no endpoint POST /elsewhere"],
    ] as const) {
      const answered = await post(server, route, body);
      expect(answered.status, route).toBe(status);
      expect(JSON.stringify(answered.body), route).toContain(reason);
    }
  } finally {
    await server.close();
  }
});

test("a failure of its own answers 500, and what failed goes to its log", async ({
  baseURL,
}) => {
  // Beside a port with no Worker on it, so an account cannot be made.
  const server = await startSeedServer(portOf(baseURL) + 7);
  const logged: unknown[] = [];
  const log = console.error;
  console.error = (...said: unknown[]) => {
    logged.push(...said);
  };
  try {
    const failed = await post(server, "/accounts", '{"journey":"seed-spec"}');
    expect(failed).toStrictEqual({
      status: 500,
      body: { error: "seeding failed; see the server's log" },
    });
    expect(String(logged[0])).toContain("fetch failed");
  } finally {
    console.error = log;
    await server.close();
  }
});

test("a remote database stops it before it listens", async ({ baseURL }) => {
  const port = portOf(baseURL);
  const folder = mkdtempSync(path.join(tmpdir(), "seed-server-"));
  const config = path.join(folder, "wrangler.jsonc");
  // This repo's own config, with its first D1 binding made remote.
  const marked = readFileSync("wrangler.jsonc", "utf8").replace(
    '"binding": "DIALED_CORE",',
    '"binding": "DIALED_CORE", "remote": true,',
  );
  writeFileSync(config, marked);
  try {
    await expect(startSeedServer(port, config)).rejects.toThrow(
      "points DIALED_CORE at a remote database",
    );
    await expect(
      fetch(`http://127.0.0.1:${String(port + 100)}/health`),
    ).rejects.toThrow("fetch failed");
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("two lanes' servers run at once, each beside its own Worker", async ({
  baseURL,
}) => {
  const port = portOf(baseURL);
  const servers = await Promise.all([
    startSeedServer(port),
    startSeedServer(port + 1),
  ]);
  try {
    const [mine, other] = await Promise.all(
      servers.map(async (server) => {
        const response = await fetch(new URL("/health", server.origin));
        return { status: response.status, body: await response.json() };
      }),
    );
    expect(mine).toStrictEqual({
      status: 200,
      body: { ok: true, worker: `http://localhost:${String(port)}` },
    });
    // Whether a Worker is on the next port is that lane's business.
    expect(other?.body).toMatchObject({
      worker: `http://localhost:${String(port + 1)}`,
    });
  } finally {
    await Promise.all(servers.map((server) => server.close()));
  }
});
