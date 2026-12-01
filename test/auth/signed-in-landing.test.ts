import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";

import { onIfSignedIn } from "../../src/modules/auth/signed-in-landing";

type Cause = "enter" | "preload" | "stay";

/**
 * What `onIfSignedIn` threw for one arrival, or `undefined` when it let
 * the form show.
 */
async function landingFor(
  isSignedIn: boolean,
  redirect: string | undefined,
  cause: Cause = "enter",
): Promise<unknown> {
  try {
    await onIfSignedIn(() => Promise.resolve({ signedIn: isSignedIn }), {
      cause,
      search: { redirect },
    });
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

/**
 * That `thrown` is a redirect to `href`.
 */
function sentTo(thrown: unknown, href: string): void {
  expect(isRedirect(thrown)).toBe(true);
  expect(thrown).toMatchObject({ options: { href } });
}

describe("onIfSignedIn (#1386)", () => {
  it("shows the form to a visitor who is signed out", async () => {
    expect(await landingFor(false, undefined)).toBeUndefined();
    expect(await landingFor(false, "/call")).toBeUndefined();
  });

  it("sends a runner already signed in to the feed", async () => {
    sentTo(await landingFor(true, undefined), "/feed");
    sentTo(await landingFor(true, undefined, "preload"), "/feed");
  });

  it("sends them to the way back they carried, search and all", async () => {
    sentTo(await landingFor(true, "/call"), "/call");
    sentTo(await landingFor(true, "/runs/new?from=x"), "/runs/new?from=x");
  });

  it("parses the way back again: off the site, or back into log-in, is the feed", async () => {
    sentTo(await landingFor(true, "//evil.example/x"), "/feed");
    sentTo(await landingFor(true, "https://evil.example/"), "/feed");
    sentTo(await landingFor(true, "/auth/login"), "/feed");
  });

  it("leaves a stay to the form, and never asks the server then", async () => {
    // The log-in form's own success invalidates the router on the same
    // page; where a fresh sign-in lands is the form's decision.
    const ask = vi.fn(() => Promise.resolve({ signedIn: true }));
    await expect(
      onIfSignedIn(ask, { cause: "stay", search: { redirect: "/call" } }),
    ).resolves.toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });
});
