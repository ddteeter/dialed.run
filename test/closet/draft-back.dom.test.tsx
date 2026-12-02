import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { DraftBack } from "../../src/modules/closet/drafts/components/DraftBack";
import { PasteSeveral } from "../../src/modules/closet/drafts/components/PasteSeveral";

async function renderInRouter(node: ReactNode) {
  const rootRoute = createRootRoute({ component: () => node });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/closet/drafts/d1"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

describe("DraftBack", () => {
  it("leads back to the drafts", async () => {
    await renderInRouter(<DraftBack remove={vi.fn()} onRemoved={vi.fn()} />);
    const back = await screen.findByRole("link", { name: "Drafts" });
    expect(back).toHaveAttribute("href", "/closet/drafts");
    expect(back).toHaveClass("target");
  });

  it("removes the draft, then leaves", async () => {
    const remove = vi.fn(() => Promise.resolve());
    const onRemoved = vi.fn(() => Promise.resolve());
    await renderInRouter(<DraftBack remove={remove} onRemoved={onRemoved} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove draft" }),
    );
    await waitFor(() => {
      expect(onRemoved).toHaveBeenCalledTimes(1);
    });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("says the draft is still there when removing fails, and stays", async () => {
    const onRemoved = vi.fn();
    await renderInRouter(
      <DraftBack
        remove={vi.fn(() => Promise.reject(new Error("boom")))}
        onRemoved={onRemoved}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove draft" }),
    );
    expect(await screen.findByText("Not removed")).toBeVisible();
    expect(onRemoved).not.toHaveBeenCalled();
  });
});

describe("PasteSeveral", () => {
  it("leads from the closet's add to the drafts, at the 44px target", async () => {
    await renderInRouter(<PasteSeveral />);
    const several = await screen.findByRole("link", {
      name: "Paste several links",
    });
    expect(several).toHaveAttribute("href", "/closet/drafts");
    expect(several).toHaveClass("target", "underline");
  });
});
