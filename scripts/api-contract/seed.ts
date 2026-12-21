/**
 * `npm run api:contract`'s runner (design 374, B4): one runner on the app
 * at `origin`, with both credentials the `/v1` contract names, written to
 * `out` as shell assignments for `scripts/api-contract.sh` to read.
 *
 * - The runner signs up through Better Auth, with e2e's invite code and
 *   Cloudflare's always-pass Turnstile token, as every e2e account does,
 *   and is confirmed, so no row refuses them for their address.
 * - Their closet holds one piece with its card photo in local R2, so the
 *   closet's rows have a piece to answer for: `API_CONTRACT_PIECE`.
 * - `API_CONTRACT_SESSION` is the bearer `/v1` sign-in answers;
 *   `API_CONTRACT_TOKEN` a personal token of scope `everything`, minted
 *   with the dev server's own `API_TOKEN_SECRET`.
 *
 * Local state only: the credentials are a local database's, written to a
 * file the caller makes outside the tree and deletes.
 *
 * Usage: tsx scripts/api-contract/seed.ts <origin> <out>
 */
import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { eq } from "drizzle-orm";
import { getPlatformProxy } from "wrangler";
import { z } from "zod";

import { user } from "../../src/db/schema-auth";
import { apiTokens, wardrobeItems } from "../../src/db/schema-core";
import { garmentSizeKey, photoKeyFor } from "../../src/lib/garment-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { mintApiToken } from "../../src/modules/auth/api-tokens/token";
import { admissionHeaders, ensureInviteCode } from "../../e2e/support/invites";
import { withLocalDb } from "../../e2e/support/local-db";

const [originArgument, outArgument] = process.argv.slice(2);
if (originArgument === undefined || outArgument === undefined) {
  throw new Error("usage: tsx scripts/api-contract/seed.ts <origin> <out>");
}
const origin: string = originArgument;
const out: string = outArgument;

/**
`response`, or a throw naming what failed and its status.
*/
function ok(response: Response, what: string): Response {
  if (!response.ok) {
    throw new Error(`${what} failed: ${String(response.status)}`);
  }
  return response;
}

/**
A new runner's id, signed up through Better Auth and confirmed.
*/
async function signedUp(email: string, password: string): Promise<string> {
  await ensureInviteCode();
  ok(
    await fetch(`${origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        ...admissionHeaders(),
      },
      body: JSON.stringify({ name: "", email, password }),
    }),
    "sign-up",
  );
  return withLocalDb(async ({ core }) => {
    const [row] = await core
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.email, email))
      .returning({ id: user.id });
    if (row === undefined) throw new Error("sign-up left no user row");
    return row.id;
  });
}

/**
The bearer `/v1` sign-in answers for the runner.
*/
async function sessionBearer(email: string, password: string) {
  const signedIn = ok(
    await fetch(`${origin}/v1/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
    "/v1 sign-in",
  );
  const bearer = signedIn.headers.get("set-auth-token");
  if (bearer === null) throw new Error("/v1 sign-in answered no bearer");
  return bearer;
}

/**
One piece in the runner's closet, with its card photo in local R2.
*/
async function closetPiece(userId: string): Promise<string> {
  const itemId = newUlid();
  const photoKey = `${photoKeyFor(userId, itemId)}/${newUlid()}`;
  await withLocalDb(async ({ core }) => {
    await core.insert(wardrobeItems).values({
      id: itemId,
      userId,
      name: "Contract shell",
      category: "top",
      photoKey,
      createdAt: nowSeconds(),
    });
  });
  // Each size as an upload stores it: WebP (`closet/photos.ts`). The
  // bytes are the sample photo's; the type is what the row answers.
  const bytes = await readFile("test/fixtures/sample-photo.bin");
  const { env, dispose } = await getPlatformProxy<Env>();
  try {
    await env.MEDIA.put(garmentSizeKey(photoKey, "card"), bytes, {
      httpMetadata: { contentType: "image/webp" },
    });
  } finally {
    await dispose();
  }
  return itemId;
}

/**
A personal token of scope `everything`, minted with the dev server's secret.
*/
async function personalToken(userId: string): Promise<string> {
  // A secret is no binding `Env` types: parsed from what `.dev.vars` gave.
  const { env, dispose } = await getPlatformProxy();
  const { API_TOKEN_SECRET: secret } = z
    .object({ API_TOKEN_SECRET: z.string().min(1) })
    .parse(env);
  await dispose();
  const { token, hash } = await mintApiToken(secret);
  await withLocalDb(async ({ core }) => {
    await core.insert(apiTokens).values({
      id: newUlid(),
      userId,
      name: "api:contract",
      tokenHash: hash,
      scope: "everything",
      createdAt: nowSeconds(),
    });
  });
  return token;
}

const email = `contract-${newUlid().toLowerCase()}@example.com`;
const password = crypto.randomUUID();
const userId = await signedUp(email, password);
const pieceId = await closetPiece(userId);
const session = await sessionBearer(email, password);
const token = await personalToken(userId);
// The caller sources this file, so each value is held to the characters a
// bearer, a token and an id are made of before it is written: a header
// the app answered is data, never shell.
const credential = z.string().regex(/^[\w.~%+/=-]+$/u);
writeFileSync(
  out,
  [
    `API_CONTRACT_SESSION='${credential.parse(session)}'`,
    `API_CONTRACT_TOKEN='${credential.parse(token)}'`,
    `API_CONTRACT_PIECE='${credential.parse(pieceId)}'`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
