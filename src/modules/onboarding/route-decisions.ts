import { redirect } from "@tanstack/react-router";

/**
 * The settings sub-pages there are, by the path segment that names them
 * (round 22, item 20). `units` is U1's Units; `sharing` is U1's Privacy
 * row, which holds the one privacy setting v1 stores — the share-to-feed
 * default; `calibration` is U1's How you run, O1's question asked again
 * from settings (#1134).
 */
const SETTINGS_SECTIONS = ["units", "sharing", "calibration"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * The sub-page a path names, or the router's not-found for one that does
 * not exist — so `/onboarding/settings/nope` is X1, not a blank form.
 */
export function settingsSectionOrNotFound(section: string): SettingsSection {
  const known = SETTINGS_SECTIONS.find((candidate) => candidate === section);
  // A real Error carrying the marker the router's `isNotFound()` reads —
  // `runs/not-found.ts`'s idiom, since `only-throw-error` rejects throwing
  // TanStack's plain `notFound()` object.
  if (known === undefined) throw new SettingsSectionNotFound(section);
  return known;
}

class SettingsSectionNotFound extends Error {
  readonly isNotFound = true;

  constructor(section: string) {
    super(`No settings page called "${section}".`);
  }
}

/**
 * The one decision `/` makes about onboarding, where a test can reach it.
 *
 * A route file imports a module's `functions.ts` and so cannot be imported
 * by any test — which makes a `beforeLoad` the one place in this codebase
 * a decision cannot be checked. Same shape as `feed/redirect.ts` and
 * `auth/require-session.ts`, and the same reason: `@tanstack/react-router`
 * resolves inside the vitest workers pool while `@tanstack/react-start`
 * does not, so keeping the branch out of the file that calls
 * `createServerFn` is what makes it testable at all.
 */
export function startOnboardingIfNeeded(isUnfinished: boolean): void {
  if (isUnfinished) {
    // `throw: true` is TanStack's own throwing form; a bare `throw
    // redirect(...)` trips `only-throw-error`, because what it returns is a
    // Redirect rather than an Error.
    redirect({ to: "/onboarding/calibrate", throw: true });
  }
}
