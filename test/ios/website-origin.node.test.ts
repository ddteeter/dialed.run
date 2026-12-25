/**
 * The iOS app opens the website's pages on the host that serves them
 * (D-99): `app.dialed.run`, not the marketing site at `dialed.run`. Every
 * simulator run names its own lane's Worker, so none would notice a wrong
 * one. The API's address comes from the contract, and `DialedClientTests`
 * holds it there.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { PUBLIC_ORIGIN } from "../../src/lib/public-origin";

it("opens pages on the website's own origin", () => {
  const root = readFileSync("ios/App/CompositionRoot.swift", "utf8");
  const production =
    /static let production = URL\(string: "([^"]+)"\)/u.exec(root)?.[1];
  expect(production).toBe(PUBLIC_ORIGIN);
});
