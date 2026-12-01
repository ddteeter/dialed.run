import { redirect } from "@tanstack/react-router";

import { returnPathSchema } from "../../lib/return-path";

/**
 * Where log-in and sign-up send a runner who is already signed in and has
 * no way back to go to (#1386): straight to the feed, the app itself.
 * Not home, where a fresh sign-in lands (`landingAfterSignIn`): home's
 * signed-in face is one more press to the feed.
 */
const SIGNED_IN_LANDING = "/feed";

/**
 * Log-in's and sign-up's first decision (#1386): a runner who arrives
 * already signed in has nothing to do on either form, so they go on to
 * the `redirect` they carried, or the feed. The marketing site's "Log in"
 * is the usual way here.
 *
 * The carried path is parsed again here, at the point of use, rather
 * than trusted because the search schema ran: this is where the runner is
 * sent, and a hostile one falls back to the feed.
 *
 * **On arrival only** (`cause` is TanStack's own: `enter`, `preload`,
 * `stay`), and `ask` is not even asked otherwise. The log-in form's
 * success invalidates the router to tell the shell who is signed in,
 * which runs this again on the same page, now signed in; where a fresh
 * sign-in lands is the form's to decide (`googleReturn`'s `callbackURL`),
 * not this.
 *
 * Here rather than in the routes because a route is glue and holds no
 * branch, and a route file cannot be imported by a test.
 */
export async function onIfSignedIn(
  ask: () => Promise<Readonly<{ signedIn: boolean }>>,
  {
    cause,
    search,
  }: Readonly<{
    cause: "enter" | "preload" | "stay";
    search: Readonly<{ redirect?: string | undefined }>;
  }>,
): Promise<void> {
  if (cause === "stay") return;
  const { signedIn } = await ask();
  if (!signedIn) return;
  const parsed = returnPathSchema.safeParse(search.redirect);
  redirect({
    href: parsed.success ? parsed.data : SIGNED_IN_LANDING,
    throw: true,
  });
}
