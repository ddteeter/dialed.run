import { z } from "zod";

import type { RunnerSession } from "../seed-accounts";

/**
 * What every seed scenario is made of (#1917, #2165): how it refuses, how
 * it reads its parameters, and the runners it may act as.
 */

/**
A request the seed server turns down, with the status it answers.
*/
export class SeedRefused extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SeedRefused";
    this.status = status;
  }
}

/**
A request's body as `schema` reads it, or a 400 saying what is wrong.
*/
export function parseBody<Schema extends z.ZodType>(
  schema: Schema,
  body: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new SeedRefused(400, z.prettifyError(parsed.error));
  }
  return parsed.data;
}

export const runnerSchema = z.object({ userId: z.string().min(1) });

export type SeededIds = Readonly<Record<string, string>>;

/**
 * The runners a scenario acts as. Each `work` is handed that runner signed
 * in to the website, and is signed out when it ends.
 */
export interface SeedWorld {
  /**
  As a runner this server made, by id; a 404 for any other.
  */
  readonly asRunner: <T>(
    userId: string,
    work: (runner: RunnerSession) => Promise<T>,
  ) => Promise<T>;
  /**
  As a new runner, whose address starts with `label`.
  */
  readonly asNewRunner: <T>(
    label: string,
    work: (runner: RunnerSession) => Promise<T>,
  ) => Promise<T>;
}

export type Scenario = (world: SeedWorld, body: unknown) => Promise<SeededIds>;
