import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { TokensStillWorking } from "../../src/modules/auth/api-tokens/components/TokensStillWorking";
import type { ApiTokenView } from "../../src/modules/auth/api-tokens/view";

/**
 * The recovery lists (design 346; Round 70 #411.8): after Change
 * password and beside Sign out everywhere, the tokens that still work,
 * each a way to its revoke.
 */
const ZONE = "America/Chicago";

function at(iso: string): number {
  return Date.parse(iso) / 1000;
}

/**
Noon in Chicago, Wednesday Dec 9, 2026.
*/
const NOW = at("2026-12-09T18:00:00Z");

function token(over: Partial<ApiTokenView> = {}): ApiTokenView {
  return {
    id: "01TOKEN",
    name: "BigLongRun build",
    scope: "shared_and_public",
    createdAt: at("2026-09-12T15:00:00Z"),
    ...over,
  };
}

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/account/password"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

describe("TokensStillWorking", () => {
  it("names each token that still works, newest first, each a link to its revoke", async () => {
    await renderWithRouter(
      <TokensStillWorking
        tokens={[
          // 03:00 UTC on Oct 3 is still Oct 2 in Chicago.
          token({ lastUsedAt: at("2026-10-03T03:00:00Z") }),
          token({ id: "01BLOG", name: "Blog", scope: "everything" }),
        ]}
        zone={ZONE}
        now={NOW}
        level="h2"
      />,
    );
    const list = screen.getByRole("region", { name: "Tokens that still work" });
    expect(
      within(list).getByRole("heading", {
        level: 2,
        name: "Tokens that still work",
      }),
    ).toBeVisible();
    expect(
      within(list).getByText(
        "These keep reading your runs. Revoke any you don’t know.",
      ),
    ).toBeVisible();
    const links = within(list).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toStrictEqual([
      "Read token “BigLongRun build” · Shared and public only · used Oct 2",
      "Read token “Blog” · Everything · used never",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toStrictEqual([
      "/account/tokens?revoke=01TOKEN",
      "/account/tokens?revoke=01BLOG",
    ]);
    expect(within(list).getByRole("list")).toBeVisible();
  });

  it("takes its heading's level from the page it sits in", async () => {
    await renderWithRouter(
      <TokensStillWorking
        tokens={[token()]}
        zone={ZONE}
        now={NOW}
        level="h3"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Tokens that still work" }),
    ).toBeVisible();
  });

  it("leaves out a token past its expiry, and says nothing with none left", async () => {
    const { container } = await renderWithRouter(
      <TokensStillWorking
        tokens={[token({ expiresAt: NOW })]}
        zone={ZONE}
        now={NOW}
        level="h2"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps a token until the instant it stops", async () => {
    await renderWithRouter(
      <TokensStillWorking
        tokens={[
          token({ expiresAt: NOW + 1 }),
          token({ id: "01OLD", expiresAt: NOW }),
        ]}
        zone={ZONE}
        now={NOW}
        level="h2"
      />,
    );
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toStrictEqual(["/account/tokens?revoke=01TOKEN"]);
  });
});
