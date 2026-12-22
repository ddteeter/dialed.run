/**
 * The app's closet rows (design 374 §B3), through the Worker's own frame
 * and deps: what `/v1/closet/pieces`, one piece and its photo answer a
 * signed-in runner's bearer, and what they refuse.
 */
import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import samplePhotoBytes from "../fixtures/sample-photo.bin";
import { wardrobeItems } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { closetSchemas } from "../../src/lib/contracts/api-v1/closet";
import { garmentVersionId } from "../../src/lib/garment-photo-key";
import { newUlid } from "../../src/lib/ids";
import { apiDeps, serveApi } from "../../src/modules/api";
import { operationRows } from "../../src/modules/api/operation-rows";
import { createItem, retireItem } from "../../src/modules/closet/service";
import { uploadItemPhoto } from "../../src/modules/closet/photos";
import type { Classify } from "../../src/modules/safety/screening";
import { signedIn } from "../auth/app-sessions";
import { liveToken, UNREAD } from "./helpers";

const db = primaryCoreDb();

/**
A screening that passes every photo, so no test reaches the network.
*/
const clean: Classify = () =>
  Promise.resolve({
    flagged: false,
    scores: {
      sexual: 0,
      violence: 0,
      "violence/graphic": 0,
      "self-harm": 0,
      "self-harm/intent": 0,
      "self-harm/instructions": 0,
    },
  });

/**
`path` read with `bearer`, and `headers` beside it.
*/
async function read(
  path: string,
  bearer: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return serveApi(
    new Request(`${API_ORIGIN}${path}`, {
      headers: { authorization: `Bearer ${bearer}`, ...headers },
    }),
    { ...apiDeps(), keepAlive: vi.fn() },
  );
}

/**
The closet `path` answers, parsed by the row's own schema.
*/
async function listOf(path: string, bearer: string) {
  const answered = await read(path, bearer);
  expect(answered.status).toBe(200);
  return closetSchemas().list.parse(await answered.json());
}

/**
The code of the problem `answered` carries.
*/
async function codeOf(answered: Response): Promise<unknown> {
  const problem: unknown = await answered.json();
  return typeof problem === "object" && problem !== null && "code" in problem
    ? problem.code
    : undefined;
}

/**
A runner with a shoe, a wind shell and a retired tee.
*/
async function runnerWithCloset() {
  const runner = await signedIn();
  const shoe = await createItem(db, runner.userId, {
    category: "shoes",
    name: "Daily trainer",
    brand: "Acme",
  });
  const shell = await createItem(db, runner.userId, {
    category: "top",
    name: "Wind shell",
    windResistant: true,
  });
  const tee = await createItem(db, runner.userId, {
    category: "top",
    name: "Old tee",
  });
  await retireItem(db, runner.userId, tee.id);
  return { ...runner, shoe, shell, tee };
}

describe("GET /v1/closet/pieces", () => {
  it("answers the runner's closet as the web lists it, retired pieces left out unless asked", async () => {
    const runner = await runnerWithCloset();
    const listed = await listOf("/v1/closet/pieces", runner.bearer);
    const names = listed.data.map(({ name }) => name);
    expect(names.toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
      "Daily trainer",
      "Wind shell",
    ]);
    const shoe = listed.data.find(({ id }) => id === runner.shoe.id);
    expect(shoe).toMatchObject({
      brand: "Acme",
      category: "shoes",
      group: "shoes",
      reading: false,
    });
    // In use, its column's own NULL; no photo and no runs, left out.
    expect(shoe?.retired).toBe(false);
    expect(shoe?.retiredAt).toBeNull();
    for (const key of ["photo", "record", "range"]) {
      expect(shoe, key).not.toHaveProperty(key);
    }
    expect(shoe?.addedAt).toMatch(/^\d{4}-\d\d-\d\dT/u);
    const all = await listOf(
      "/v1/closet/pieces?includeRetired=true",
      runner.bearer,
    );
    const tee = all.data.find(({ id }) => id === runner.tee.id);
    expect(tee?.retiredAt).toMatch(/^\d{4}-\d\d-\d\dT/u);
  });

  it("filters as the web's closet does, by category and by what a piece resists", async () => {
    const runner = await runnerWithCloset();
    const tops = await listOf("/v1/closet/pieces?category=top", runner.bearer);
    expect(tops.data.map(({ id }) => id)).toStrictEqual([runner.shell.id]);
    const windproof = await listOf(
      "/v1/closet/pieces?windResistant=true",
      runner.bearer,
    );
    expect(windproof.data.map(({ id }) => id)).toStrictEqual([runner.shell.id]);
    expect(windproof.data[0]?.stated.windResistant).toBe(true);
  });

  it("refuses a filter its query does not read", async () => {
    const runner = await signedIn();
    for (const query of [
      "category=hat",
      "windResistant=yes",
      "minTempC=warm",
    ]) {
      const answered = await read(`/v1/closet/pieces?${query}`, runner.bearer);
      expect(answered.status, query).toBe(400);
      expect(await codeOf(answered), query).toBe("INVALID_REQUEST");
    }
  });

  it("answers nobody else's pieces", async () => {
    const owner = await runnerWithCloset();
    const other = await signedIn();
    const listed = await listOf("/v1/closet/pieces", other.bearer);
    expect(listed).toStrictEqual({ data: [], totalCount: 0 });
    expect(owner.shoe.userId).not.toBe(other.userId);
  });

  it("takes no API token: the closet is the app's, on its session", async () => {
    const { token } = await liveToken();
    const answered = await read("/v1/closet/pieces", token);
    expect(answered.status).toBe(401);
    expect(await codeOf(answered)).toBe("AUTH_REQUIRED");
  });
});

describe("GET /v1/closet/pieces/{pieceId}", () => {
  it("answers one of the runner's pieces in full", async () => {
    const runner = await runnerWithCloset();
    const answered = await read(
      `/v1/closet/pieces/${runner.shell.id}`,
      runner.bearer,
    );
    expect(answered.status).toBe(200);
    const { data } = closetSchemas().one.parse(await answered.json());
    expect(data).toMatchObject({
      id: runner.shell.id,
      name: "Wind shell",
      stated: { windResistant: true },
      effective: { windResistant: true },
      link: {},
      pairs: [],
    });
    expect(data).not.toHaveProperty("defaults");
    expect(data).not.toHaveProperty("composition");
  });

  it("answers a retired piece, saying when it retired", async () => {
    const runner = await runnerWithCloset();
    const answered = await read(
      `/v1/closet/pieces/${runner.tee.id}`,
      runner.bearer,
    );
    const { data } = closetSchemas().one.parse(await answered.json());
    expect(data.retired).toBe(true);
    expect(data.retiredAt).toMatch(/^\d{4}-\d\d-\d\dT/u);
  });

  it("answers a piece retired before its date was kept as retired, with no date", async () => {
    const runner = await runnerWithCloset();
    await db
      .update(wardrobeItems)
      // As a piece retired before the column was kept reads.
      .set({ retiredAt: sql`NULL` })
      .where(eq(wardrobeItems.id, runner.tee.id));
    const answered = await read(
      `/v1/closet/pieces/${runner.tee.id}`,
      runner.bearer,
    );
    const { data } = closetSchemas().one.parse(await answered.json());
    expect(data.retired).toBe(true);
    expect(data.retiredAt).toBeNull();
  });

  it("answers another runner's piece as it answers a made-up one", async () => {
    const owner = await runnerWithCloset();
    const other = await signedIn();
    for (const id of [owner.shoe.id, newUlid()]) {
      const answered = await read(`/v1/closet/pieces/${id}`, other.bearer);
      expect(answered.status, id).toBe(404);
      expect(await codeOf(answered), id).toBe("NOT_FOUND");
    }
  });
});

/**
A runner whose shoe has a photo, and the paths the closet gives it.
*/
async function runnerWithPhoto() {
  const runner = await runnerWithCloset();
  await import("@cf-wasm/photon/workerd");
  const { photoKey } = await uploadItemPhoto(
    db,
    runner.userId,
    runner.shoe.id,
    new Uint8Array(samplePhotoBytes),
    "image/jpeg",
    clean,
  );
  const listed = await listOf("/v1/closet/pieces", runner.bearer);
  const photo = listed.data.find(({ id }) => id === runner.shoe.id)?.photo;
  return { ...runner, photoKey, photo };
}

describe("GET /v1/closet/pieces/{pieceId}/photos/{size}", () => {
  it("lists each size at a path that carries the photo's version", async () => {
    const { shoe, photoKey, photo } = await runnerWithPhoto();
    const version = garmentVersionId(photoKey);
    expect(photo).toMatchObject({
      thumb: `/v1/closet/pieces/${shoe.id}/photos/thumb?v=${version}`,
      card: `/v1/closet/pieces/${shoe.id}/photos/card?v=${version}`,
      full: `/v1/closet/pieces/${shoe.id}/photos/full?v=${version}`,
    });
    expect(JSON.stringify(photo)).not.toContain(photoKey);
  });

  it("serves the stored photo, cached as the web's is, and a 304 for the version the app holds", async () => {
    const { bearer, photo } = await runnerWithPhoto();
    const path = String(photo?.card);
    const answered = await read(path, bearer);
    expect(answered.status).toBe(200);
    expect(answered.headers.get("content-type")).toBe("image/webp");
    expect(answered.headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    const etag = answered.headers.get("etag");
    expect(etag).toMatch(/^"/u);
    const bytes = await answered.arrayBuffer();
    expect(bytes.byteLength).toBeGreaterThan(0);
    const again = await read(path, bearer, { "if-none-match": String(etag) });
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    expect(await again.text()).toBe("");
  });

  it("is kept apart per bearer, and for a year only at the stored version", async () => {
    const { bearer, photo } = await runnerWithPhoto();
    const path = String(photo?.card);
    const unversioned = path.slice(0, path.indexOf("?"));
    const answers = {
      current: await read(path, bearer),
      none: await read(unversioned, bearer),
      old: await read(`${unversioned}?v=${newUlid()}`, bearer),
    };
    for (const [name, answered] of Object.entries(answers)) {
      expect(answered.status, name).toBe(200);
      expect(answered.headers.get("vary"), name).toBe("Authorization");
    }
    expect(answers.current.headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    expect(answers.none.headers.get("cache-control")).toBe("private, no-cache");
    expect(answers.old.headers.get("cache-control")).toBe("private, no-cache");
  });

  it("answers not found for a piece with no photo, another runner's, and a size it does not serve", async () => {
    // A path its parameters refuse names nothing, as the frame answers
    // every such path.
    const owner = await runnerWithPhoto();
    const other = await signedIn();
    const missing = await read(
      `/v1/closet/pieces/${owner.shell.id}/photos/card`,
      owner.bearer,
    );
    expect(missing.status).toBe(404);
    expect(await codeOf(missing)).toBe("NOT_FOUND");
    const theirs = await read(String(owner.photo?.card), other.bearer);
    expect(theirs.status).toBe(404);
    const original = await read(
      `/v1/closet/pieces/${owner.shoe.id}/photos/original`,
      owner.bearer,
    );
    expect(original.status).toBe(404);
  });
});

/**
 * The detail's and the photo's own answers, read from a table built for
 * this test: the Worker builds its table once, so a row the first
 * request in a file never reads is otherwise read from a table built
 * before it.
 */
describe("the closet's rows, from a table of their own", () => {
  it("answer the piece and its photo", async () => {
    const { userId, shoe } = await runnerWithPhoto();
    const rows = operationRows();
    const handled = (id: string, params: Record<string, string>) => {
      const row = rows.find((candidate) => candidate.id === id);
      return row?.scheme === "session"
        ? row.handle({
            readBody: UNREAD,
            bodyType: undefined,
            connectingIp: undefined,
            ifNoneMatch: undefined,
            idempotencyKey: undefined,
            params,
            query: {},
            session: { userId, sessionId: newUlid() },
          })
        : undefined;
    };
    expect(await handled("closetPiece", { pieceId: shoe.id })).toMatchObject({
      answer: "body",
      body: { data: { id: shoe.id, name: "Daily trainer" } },
    });
    const served = await handled("closetPhoto", {
      pieceId: shoe.id,
      size: "card",
    });
    expect(served?.answer).toBe("served");
  });
});
