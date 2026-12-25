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

import {
  DraftBack,
  RemoveDraft,
} from "../../src/modules/closet/drafts/components/DraftBack";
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
    await renderInRouter(<DraftBack />);
    const back = await screen.findByRole("link", { name: "Drafts" });
    expect(back).toHaveAttribute("href", "/closet/drafts");
    expect(back).toHaveClass("target");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("RemoveDraft (392)", () => {
  it("removes the draft with no confirm, then leaves", async () => {
    const remove = vi.fn(() => Promise.resolve());
    const onRemoved = vi.fn(() => Promise.resolve());
    await renderInRouter(<RemoveDraft remove={remove} onRemoved={onRemoved} />);
    const button = await screen.findByRole("button", { name: "Remove draft" });
    expect(button).toHaveClass("target", "underline");
    await userEvent.click(button);
    await waitFor(() => {
      expect(onRemoved).toHaveBeenCalledTimes(1);
    });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("says the draft is still there when removing fails, and stays", async () => {
    const onRemoved = vi.fn();
    await renderInRouter(
      <RemoveDraft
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
    await renderInRouter(<PasteSeveral drafts={0} />);
    const several = await screen.findByRole("link", {
      name: "Paste several links",
    });
    expect(several).toHaveAttribute("href", "/closet/drafts");
    expect(several).toHaveClass("target", "underline");
  });

  it("names the drafts waiting, drawn with a dot and said with a comma", async () => {
    await renderInRouter(<PasteSeveral drafts={3} />);
    const several = await screen.findByRole("link", {
      name: "Paste several links, 3 drafts",
    });
    expect(several).toHaveAttribute("href", "/closet/drafts");
    expect(several.querySelector("[aria-hidden='true']")?.textContent).toBe(
      "Paste several links · 3 drafts",
    );
  });
});
