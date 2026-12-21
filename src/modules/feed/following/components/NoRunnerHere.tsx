import { COLUMN, PhoneBell } from "../../../../ui";
import { BackToFeed } from "./BackToFeed";

/**
 * A deleted account's old handle (decision D-82, owner 2026-09-29), and
 * since round 28 #11 one nobody held or nobody may be shown: neutral — it
 * says neither that the account was deleted, nor renamed, nor removed,
 * nor that it never existed.
 */
export function runnerGone() {
  return "This runner isn't here.";
}

/**
 * A handle with nobody behind it to show: the ruling's sentence, and the
 * way back, as round 28 #11 confirms: "H's column, the back link and the
 * sentence as the lead are the whole page." The back link is the `back`
 * glyph (#9). The sentence is the page's h1, in the lead it was drawn
 * in, so a heading jump finds the page (#1633 A33).
 *
 * Its own file because the profile H draws instead has its own h1: the
 * route's h1 scan reads source, so it would count both of these
 * alternatives (test/architecture/headings.ts, `AN_ALTERNATIVE_SCREEN`).
 * test/modules/handle.dom.test.tsx counts what is exposed.
 */
export function NoRunnerHere({ children }: Readonly<{ children: string }>) {
  return (
    <div className={`${COLUMN} flex flex-col gap-6 px-5 pt-6 wide:px-0`}>
      <div className="flex items-center justify-between">
        <BackToFeed />
        <PhoneBell />
      </div>
      <h1 data-part="no-runner" className="m-0 text-lead">
        {children}
      </h1>
    </div>
  );
}
