import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { monthDayLabel } from "../../src/lib/dates";
import {
  addedLine,
  DeskDomains,
} from "../../src/modules/safety/components/DeskDomains";
import type { DeniedDomain } from "../../src/modules/safety/rules";
import { renderWithRouter } from "../modules/run-fixtures";

/**
 * Desk · Denied domains (#1166): Deny domain with its confirm, and the
 * list with Undeny, with their server functions handed in as the route
 * hands them.
 */

const DAY = 1_793_836_800;

const SPAM: DeniedDomain = {
  domain: "spam.example",
  reason: "counterfeit",
  who: "@ops",
  createdAt: DAY,
};

const SHORTENER: DeniedDomain = {
  domain: "bit.ly",
  reason: undefined,
  who: undefined,
  createdAt: DAY - 86_400,
};

/**
The list's row at this place, top first.
*/
function rowAt(index: number): HTMLElement {
  const row = screen.getAllByRole("listitem")[index];
  if (row === undefined) throw new Error(`no row ${String(index)}`);
  return row;
}

async function renderDomains({
  deny = vi.fn(() => Promise.resolve({ denied: true })),
  undeny = vi.fn(() => Promise.resolve({ undenied: true })),
}: {
  deny?: (input: {
    data: { domain: string; reason: string };
  }) => Promise<unknown>;
  undeny?: (input: { data: { domain: string } }) => Promise<unknown>;
} = {}) {
  await renderWithRouter(
    <DeskDomains domains={[SPAM, SHORTENER]} actions={{ deny, undeny }} />,
  );
  return { deny, undeny, user: userEvent.setup() };
}

async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  domain: string,
  reason: string,
) {
  if (domain !== "") await user.type(screen.getByLabelText("Domain"), domain);
  if (reason !== "") {
    await user.type(screen.getByLabelText("Why · for you only"), reason);
  }
}

describe("Deny domain", () => {
  it("asks for a domain and a reason, with the hint", async () => {
    await renderDomains();
    expect(
      screen.getByRole("heading", { level: 1, name: "Denied domains" }),
    ).toBeVisible();
    expect(screen.getByLabelText("Domain")).toHaveAccessibleDescription(
      "A link or a host. Every host under it is denied too.",
    );
    expect(screen.getByLabelText("Domain")).toHaveAttribute(
      "autocomplete",
      "off",
    );
    expect(screen.getByLabelText("Why · for you only")).toHaveAttribute(
      "autocomplete",
      "off",
    );
    expect(
      screen.getByRole("button", { name: "Deny domain" }),
    ).toBeInTheDocument();
  });

  it("says what is missing, and denies nothing", async () => {
    const { deny, user } = await renderDomains();
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    expect(await screen.findAllByText("Enter a domain.")).not.toHaveLength(0);
    expect(screen.getAllByText("Say why.")).not.toHaveLength(0);
    expect(screen.queryByText(/New links to it/u)).toBeNull();
    expect(deny).not.toHaveBeenCalled();
  });

  it("asks about the site the schema will store, with focus on Cancel", async () => {
    const { deny, user } = await renderDomains();
    await fillIn(user, "https://www.Shop.Spam.example/x?y=1", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));

    expect(
      screen.getByText(
        "Deny shop.spam.example? New links to it are refused, and saved ones stop showing.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Deny shop.spam.example" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass(
      "target",
    );
    expect(screen.queryByRole("button", { name: "Deny domain" })).toBeNull();
    expect(deny).not.toHaveBeenCalled();
  });

  it("denies on the second press, once, and says so", async () => {
    const sent = Promise.withResolvers<unknown>();
    const deny = vi.fn(() => sent.promise);
    const { user } = await renderDomains({ deny });
    await fillIn(user, "spam.example", "  fraud ");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(screen.getByRole("button", { name: "Deny spam.example" }));
    expect(screen.getByRole("button", { name: "Denying" })).toBeVisible();

    sent.resolve({ denied: true });

    await waitFor(() => {
      expect(screen.getByLabelText("Domain")).toHaveValue("");
    });
    expect(
      screen.getByText("spam.example denied.", {
        selector: "[data-part='status-line'] *",
      }),
    ).toBeVisible();
    expect(deny).toHaveBeenCalledOnce();
    expect(deny).toHaveBeenCalledWith({
      data: { domain: "spam.example", reason: "fraud" },
    });
    expect(screen.getByLabelText("Domain")).toHaveValue("");
    expect(screen.getByLabelText("Why · for you only")).toHaveValue("");
    expect(screen.queryByText(/New links to it/u)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Deny domain" }),
    ).toBeInTheDocument();
  });

  it("drops the question when the domain is edited", async () => {
    const { deny, user } = await renderDomains();
    await fillIn(user, "spam.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.type(screen.getByLabelText("Domain"), "s");

    expect(screen.queryByText(/New links to it/u)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    expect(
      screen.getByRole("button", { name: "Deny spam.examples" }),
    ).toBeVisible();
    expect(deny).not.toHaveBeenCalled();
  });

  it("drops the question when the reason is edited", async () => {
    const { deny, user } = await renderDomains();
    await fillIn(user, "spam.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.type(screen.getByLabelText("Why · for you only"), "!");

    expect(screen.queryByText(/New links to it/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Deny domain" })).toBeVisible();
    expect(deny).not.toHaveBeenCalled();
  });

  it("drops the question on Cancel, and denies nothing", async () => {
    const { deny, user } = await renderDomains();
    await fillIn(user, "spam.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(/New links to it/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByLabelText("Domain")).toHaveValue("spam.example");
    expect(deny).not.toHaveBeenCalled();
  });
});

describe("the list of denied domains", () => {
  it("shows each domain with its reason, who added it and the day", async () => {
    await renderDomains();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    const first = rowAt(0);
    const second = rowAt(1);
    expect(within(first).getByText("spam.example")).toBeVisible();
    expect(within(first).getByText("counterfeit")).toBeVisible();
    expect(
      within(first).getByText(`@ops · ${monthDayLabel(DAY)}`),
    ).toBeVisible();
    expect(within(second).getByText("bit.ly")).toBeVisible();
    expect(within(second).getByText(monthDayLabel(DAY - 86_400))).toBeVisible();
    // No reason, no line for one: the domain and its button, then its foot.
    expect(second.children).toHaveLength(2);
    expect(first.children).toHaveLength(3);
  });

  it("joins only what is known into the row's foot", () => {
    expect(addedLine(SPAM)).toBe(`@ops · ${monthDayLabel(DAY)}`);
    expect(addedLine(SHORTENER)).toBe(monthDayLabel(DAY - 86_400));
  });

  it("undenies a row without asking, says so, and puts focus on the heading", async () => {
    const sent = Promise.withResolvers<unknown>();
    const undeny = vi.fn(() => sent.promise);
    const { user } = await renderDomains({ undeny });
    const row = rowAt(1);
    await user.click(within(row).getByRole("button", { name: "Undeny" }));
    expect(
      within(row).getByRole("button", { name: "Undenying" }),
    ).toBeVisible();

    sent.resolve({ undenied: true });

    await waitFor(() => {
      expect(screen.getAllByText("bit.ly undenied.")).toHaveLength(2);
    });
    expect(undeny).toHaveBeenCalledWith({ data: { domain: "bit.ly" } });
    expect(
      screen.getByRole("heading", { level: 1, name: "Denied domains" }),
    ).toHaveFocus();
  });

  it("says on its row when an Undeny fails", async () => {
    const undeny = vi.fn(() => Promise.reject(new Error("down")));
    const { user } = await renderDomains({ undeny });
    const row = rowAt(0);
    await user.click(within(row).getByRole("button", { name: "Undeny" }));

    expect(await within(row).findByText(/Still denied/u)).toBeVisible();
    expect(screen.queryByText("spam.example undenied.")).toBeNull();
  });
});
