/**
 * The email module's server-function inputs (a route file may not declare
 * a schema; see `server-functions-are-glue`).
 */
import { z } from "zod";

import { notificationSettingsSchema } from "../../lib/contracts/email";
import { seenRevisionSchema } from "../../lib/seen-revision";

/**
 * An unsubscribe link's search, as it arrived — checked by its signature
 * in `switchByLink`, not here, so a malformed link lands on the "doesn't
 * work" page rather than an error.
 */
export const linkSearchInput = z.object({ search: z.unknown() });

/**
 * "Turn them back on": the link, and the revision of the switch the
 * landing saw (design 321, #1403), so a late duplicate after a later
 * unsubscribe writes nothing.
 */
export const resubscribeInput = linkSearchInput.extend({
  seenRevision: seenRevisionSchema,
});

/**
 * The unsubscribe landing's form (D-64): one button and nothing to fill,
 * because the link's own search is the whole of the permission.
 */
export const unsubscribeFormSchema = z.object({});

/**
 * Settings › Notifications' switch: what it saves, and the revision of it
 * the page loaded (design 321, #1403).
 */
export const notificationSettingsInput = notificationSettingsSchema.extend({
  seenRevision: seenRevisionSchema,
});
