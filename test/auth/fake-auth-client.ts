import { vi } from "vitest";

import * as clientModule from "../../src/modules/auth/auth-client";

/**
 * Better Auth's network client, replaced by the calls a test names: the
 * one thing the sign-in and sign-up tests fake. Call it in `beforeEach`.
 *
 * It replaces what the loaded module exports rather than the module, as
 * `vi.mock` would: a mock only reaches a module nothing has loaded yet, so
 * those tests passed only while each file had a module graph of its own
 * (#1891). The fake is partial, so the module is
 * read here as exporting any object.
 */
export function fakeAuthClient(fake: object): void {
  const loaded: { readonly authClient: object } = clientModule;
  vi.spyOn(loaded, "authClient", "get").mockReturnValue(fake);
}
