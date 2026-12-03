import {
  DELETION_LINK_TTL_S,
  LINK_SEND_WINDOW_S,
} from "../../../../lib/contracts/garments";
import { monthDayLabel, timeOfDay } from "../../../../lib/dates";
import type { DeskRunner } from "../runners";

/**
 * Where a closed account's deletion stands, for D8's closed panel (round
 * 64 #372–373), read from what the row holds:
 *
 * - `offer`: nothing sent, so Reopen and "Send deletion link";
 * - `sent`: a link is live, so Reopen only — one link at a time;
 * - `live`: a link runs out within the send window, so Reopen only, and a
 *   time rather than a day (#1469). It is either still being sent or a
 *   sent link in its last minutes; the row cannot tell which, and both
 *   are true of "live until" (owner, 2026-12-03);
 * - `expired`: the link ran out unused, so Reopen and "Send again";
 * - `deleting`: the runner chose deletion, so no pills — Reopen can't
 *   undo it (owner, 2026-11-27);
 * - `age`: the Desk closed it for age, so Reopen only, which cancels the
 *   deletion too;
 * - `purging`: the deletion's purge has started, whoever scheduled it, so
 *   no pills — nothing can stop it now (#1285). `closedForAgeAt` is when
 *   an age closure closed it, which the heading line still says. It
 *   carries no start day: `purge_started_at` is a lease the purge renews
 *   on each pickup, so a day read from it could move (owner, 2026-12-02).
 */
export type ClosedPanel =
  | { readonly kind: "offer" }
  | { readonly kind: "sent"; readonly sentAt: number; readonly until: number }
  | { readonly kind: "live"; readonly until: number }
  | { readonly kind: "expired"; readonly expiredAt: number }
  | {
      readonly kind: "deleting";
      readonly confirmedAt: number;
      readonly purgeAfter: number;
    }
  | {
      readonly kind: "age";
      readonly closedAt: number;
      readonly purgeAfter: number;
    }
  | {
      readonly kind: "purging";
      readonly closedForAgeAt: number | undefined;
    };

/**
 * The panel's state at `now`, the page's load time. A deletion decides
 * it whatever the link says, and a started purge whatever the deletion's
 * cause; a link that was used without one (the purge took its deletion)
 * offers a new one.
 */
export function closedPanelOf(
  runner: Pick<DeskRunner, "deletion" | "deletionLink">,
  now: number,
): ClosedPanel {
  const { deletion, deletionLink: link } = runner;
  // An age closure's deletion is written in the closure's own batch, so
  // its request is when the account was closed.
  const closedForAgeAt =
    deletion?.cause === "under_18" ? deletion.requestedAt : undefined;
  if (deletion?.purgeStartedAt !== undefined) {
    return { kind: "purging", closedForAgeAt };
  }
  if (deletion !== undefined) {
    return closedForAgeAt === undefined
      ? {
          kind: "deleting",
          confirmedAt: deletion.requestedAt,
          purgeAfter: deletion.purgeAfter,
        }
      : {
          kind: "age",
          closedAt: closedForAgeAt,
          purgeAfter: deletion.purgeAfter,
        };
  }
  if (link === undefined || link.isUsed) return { kind: "offer" };
  if (now >= link.expiresAt) {
    return { kind: "expired", expiredAt: link.expiresAt };
  }
  // A claimed link lives only its send window until `markLinkSent` gives
  // it its week (#1359), so its send cannot be dated from it (#1469).
  // Read from when the link was read: the page's time is taken before its
  // reads, and a link claimed between the two would read as sent.
  return link.expiresAt - link.readAt <= LINK_SEND_WINDOW_S
    ? { kind: "live", until: link.expiresAt }
    : {
        kind: "sent",
        sentAt: link.expiresAt - DELETION_LINK_TTL_S,
        until: link.expiresAt,
      };
}

/**
 * The panel's status (round 64 #372–373): a MONO.sm bracket and a
 * TYPE.small line, or nothing while nothing is sent. Desk days are UTC.
 */
export interface ClosedStatus {
  readonly tag: string;
  readonly line: string | undefined;
}

export function closedStatusOf(panel: ClosedPanel): ClosedStatus | undefined {
  switch (panel.kind) {
    case "sent": {
      return {
        tag: `Sent ${monthDayLabel(panel.sentAt)}`,
        line: `The link works until ${monthDayLabel(panel.until)}. Reopening cancels it.`,
      };
    }
    // Owner, 2026-12-03 (#1469): a time of day, UTC as every Desk time.
    case "live": {
      return {
        tag: `Live until ${timeOfDay(panel.until)}`,
        line: "Send again after it runs out.",
      };
    }
    case "expired": {
      return {
        tag: `Link expired ${monthDayLabel(panel.expiredAt)}`,
        line: undefined,
      };
    }
    // A deletion is scheduled, by the runner or by the Desk for age.
    case "deleting":
    case "age": {
      return {
        tag: `Deletes ${monthDayLabel(panel.purgeAfter)}`,
        line:
          panel.kind === "age"
            ? "Reopening before then also cancels the deletion."
            : `The runner confirmed on ${monthDayLabel(panel.confirmedAt)}.`,
      };
    }
    // Owner, 2026-12-02 (#1285).
    case "purging": {
      return {
        tag: "Deletion started",
        line: "It can't be stopped or reopened now.",
      };
    }
  }
  // `offer`: nothing is sent, so there is nothing to say.
  return undefined;
}

/**
 * The line under the panel's heading: the operator's own reason, as
 * built, or — for an age closure (owner, 2026-11-27), its purge started
 * or not — "Under 18" and the day it was closed.
 */
export function closedLineOf(
  panel: ClosedPanel,
  banReason = "No reason recorded.",
): string {
  const closedForAgeAt = closedForAgeOf(panel);
  return closedForAgeAt === undefined
    ? banReason
    : `Under 18 · closed ${monthDayLabel(closedForAgeAt)}`;
}

function closedForAgeOf(panel: ClosedPanel): number | undefined {
  switch (panel.kind) {
    case "age": {
      return panel.closedAt;
    }
    case "purging": {
      return panel.closedForAgeAt;
    }
  }
  return undefined;
}

/**
 * Whether the panel has acts left: none once the runner chose deletion,
 * since Reopen can't undo it, or once its purge started (#1285).
 */
export function hasClosedActs(panel: ClosedPanel): boolean {
  return panel.kind !== "deleting" && panel.kind !== "purging";
}
