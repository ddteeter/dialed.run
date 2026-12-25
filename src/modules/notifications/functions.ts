/**
 * Server-fn glue (imported directly by route files, per modules/auth's
 * pattern) — keeps ./index.ts loadable in the vitest workers pool with no
 * TanStack virtual entries.
 */
import { createServerFn } from "@tanstack/react-start";

import { coreDb } from "../../env";
import { requireUserId, requireUserIdBeforeTerms } from "../auth";
import { runnerVisibleToViewer } from "../safety/rules";
import { runsAwaitingVerdict } from "../runs/awaiting";
import { notificationsDb } from "./db";
import { markAllReadInput } from "./inputs";
import {
  bellState,
  listNotifications,
  markAllNotificationsRead,
} from "./service";
import { viewerZone } from "./ops";

export const listNotificationsFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserId();
    return listNotifications(
      notificationsDb(),
      userId,
      runnerVisibleToViewer(userId),
    );
  },
);

/**
 * The viewer's clock, for a signed-in route to hand the screens that print
 * a time that is not a run's (R-96 (3)).
 */
export const viewerZoneFn = createServerFn({ method: "GET" }).handler(
  async () => viewerZone(coreDb(), await requireUserId()),
);

export const markAllNotificationsReadFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => markAllReadInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await markAllNotificationsRead(notificationsDb(), userId, data.through);
  });

/**
 * Everything the bell needs, for a route to spread into `BelledLayout`:
 * the unread count (the dot) and the runs waiting for a verdict (the
 * number). Round 22, item 13. The waiting set is modules/runs' own
 * `runsAwaitingVerdict` — one definition of "awaiting", owned by runs.
 *
 * Before the terms (task 126, ACC-6): Settings › Account, which a runner
 * behind on them may still open to delete their account, draws the bell,
 * and the bell is a read of their own counts.
 */
export const bellStateFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserIdBeforeTerms();
    const db = notificationsDb();
    return bellState(db, userId, async (limit) =>
      runsAwaitingVerdict(db, userId, limit),
    );
  },
);
