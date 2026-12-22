import { applyD1Migrations, reset } from "cloudflare:test";

import { env } from "../src/env";
import { refuseNetwork } from "./platform/refuse-network";
import { refuseLikeR2 } from "./platform/strict-r2";

// Every file starts on empty storage and the migrations' own seed, which is
// what its tests assume. With isolation off the storage is the process's,
// and holds what the files before this one left or deleted (#1891).
await reset();
await applyD1Migrations(env.DIALED_CORE, env.TEST_MIGRATIONS_CORE);
await applyD1Migrations(env.DIALED_WEATHER, env.TEST_MIGRATIONS_WEATHER);
await applyD1Migrations(env.DIALED_OPS, env.TEST_MIGRATIONS_OPS);

// Not a migration, but the same once-per-file setup: R2's refusals, which
// the local runtime does not make (`platform/strict-r2.ts`).
refuseLikeR2();

// No test reaches the network: every outbound call is refused, and a test
// that made one fails, even where the code under it caught the refusal
// (`platform/refuse-network.ts`).
refuseNetwork();
