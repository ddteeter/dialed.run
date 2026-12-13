import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, type Mock } from "vitest";

import { monthDayLabel } from "../../src/lib/dates";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  addedLine,
  deniedHeading,
  DeskDomains,
} from "../../src/modules/safety/components/DeskDomains";
import type { DeniedDomain } from "../../src/modules/safety/rules";
import { renderWithRouter } from "../modules/run-fixtures";
import { carriedSince } from "../ui/carry-spy";
import { drawnText, saidText } from "../modules/spoken-text";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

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

type DenyFn = (input: {
  data: { domain: string; reason: string; idempotencyKey: string };
}) => Promise<unknown>;

type DenyCalls = Mock<DenyFn>;

/**
What each Deny sent, apart from the form's key.
*/
function sentBy(deny: DenyCalls) {
  return deny.mock.calls.map(([{ data }]) => ({
    domain: data.domain,
    reason: data.reason,
  }));
}

/**
The key each Deny sent.
*/
function keysSentBy(deny: DenyCalls): string[] {
  return deny.mock.calls.map(([{ data }]) => data.idempotencyKey);
}

async function renderDomains({
  deny = vi.fn<DenyFn>(() => Promise.resolve({ denied: true })),
  undeny = vi.fn(() => Promise.resolve({ undenied: true })),
}: {
  deny?: Mock<DenyFn>;
  undeny?: (input: { data: { domain: string } }) => Promise<unknown>;
} = {}) {
  const { router } = await renderWithRouter(
    <DeskDomains domains={[SPAM, SHORTENER]} actions={{ deny, undeny }} />,
  );
  return { deny, undeny, router, user: userEvent.setup() };
}

/**
The failed Deny's Try again, once focus has moved to it. The failure moves
focus there a beat after the band shows (use-form-submit's
`DURATION.instant`), so a key typed before then loses every key after it to
the button, and a space presses it. On a loaded machine the typing outlasts
the beat (#1375, #1623).
*/
async function settledTryAgain(): Promise<HTMLElement> {
  const again = await screen.findByRole("button", { name: "Try again" });
  await waitFor(() => {
    expect(again).toHaveFocus();
  });
  return again;
}

/**
The reason's field, by the name a screen reader hears.
*/
function reasonField(): HTMLElement {
  return screen.getByRole("textbox", { name: "Why, for you only" });
}

/**
The page's drawn line of what last changed.
*/
function statusLine(text: string): HTMLElement {
  return screen.getByText(text, {
    selector: "[data-part='status-line'] *",
  });
}

async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  domain: string,
  reason: string,
) {
  if (domain !== "")
    await user.type(screen.getByLabelText("Domain", { exact: true }), domain);
  if (reason !== "") {
    await user.type(reasonField(), reason);
  }
}

describe("Deny domain", () => {
  it("asks for a domain and a reason, with the hint", async () => {
    await renderDomains();
    expect(
      screen.getByRole("heading", { level: 1, name: "Denied domains" }),
    ).toBeVisible();
    expect(
      screen.getByLabelText("Domain", { exact: true }),
    ).toHaveAccessibleDescription(
      "A link or a host. Every host under it is denied too.",
    );
    expect(screen.getByLabelText("Domain", { exact: true })).toHaveAttribute(
      "autocomplete",
      "off",
    );
    expect(reasonField()).toHaveAttribute("autocomplete", "off");
    expect(
      screen.getByRole("button", { name: "Deny domain" }),
    ).toBeInTheDocument();
  });

  it("draws the reason's label with a dot and says a comma (#1639 A9)", async () => {
    const { user } = await renderDomains();
    const label = document.querySelector(
      `label[for="${CSS.escape(reasonField().id)}"]`,
    );
    if (!(label instanceof HTMLElement)) throw new TypeError("no label");
    expect(drawnText(label)).toBe("Why · for you only");
    expect(within(label).getByText("Why · for you only")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // The error summary names it the same way.
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    expect(
      await screen.findByRole("button", {
        name: "Why, for you only — Say why.",
      }),
    ).toBeVisible();
  });

  it("posts, so an unhydrated press never puts the reason in a URL (#1313)", async () => {
    await renderDomains();
    const form = screen
      .getByLabelText("Domain", { exact: true })
      .closest("form");
    expect(form).toHaveAttribute("method", "post");
    expect(form).not.toHaveAttribute("action");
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
    const deny = vi.fn<DenyFn>(() => sent.promise);
    const { user } = await renderDomains({ deny });
    await fillIn(user, "spam.example", "  fraud ");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(screen.getByRole("button", { name: "Deny spam.example" }));
    expect(screen.getByRole("button", { name: "Denying" })).toBeVisible();

    sent.resolve({ denied: true });

    await waitFor(() => {
      expect(screen.getByLabelText("Domain", { exact: true })).toHaveValue("");
    });
    // The form's own region says it too, for a screen reader.
    const form = screen
      .getByLabelText("Domain", { exact: true })
      .closest("form");
    if (form === null) throw new Error("no form");
    expect(within(form).getByRole("status")).toHaveTextContent(
      "spam.example denied.",
    );
    // Drawn under the form, and heard once, from the region (#1636 A29).
    expect(statusLine("spam.example denied.")).toBeVisible();
    expect(statusLine("spam.example denied.")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(deny).toHaveBeenCalledOnce();
    expect(sentBy(deny)).toStrictEqual([
      { domain: "spam.example", reason: "fraud" },
    ]);
    expect(screen.getByLabelText("Domain", { exact: true })).toHaveValue("");
    expect(reasonField()).toHaveValue("");
    expect(screen.queryByText(/New links to it/u)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Deny domain" }),
    ).toBeInTheDocument();
  });

  it("drops the question when the domain is edited", async () => {
    const { deny, user } = await renderDomains();
    await fillIn(user, "spam.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.type(screen.getByLabelText("Domain", { exact: true }), "s");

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
    await user.type(reasonField(), "!");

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
    expect(screen.getByLabelText("Domain", { exact: true })).toHaveValue(
      "spam.example",
    );
    expect(deny).not.toHaveBeenCalled();
  });
});

describe("the page before anything happens", () => {
  it("says nothing yet, and leaves focus where the page put it", async () => {
    await renderDomains();
    expect(
      screen.getByText("", { selector: "[data-part='status-line'] *" }),
    ).toBeEmptyDOMElement();
    for (const region of screen.getAllByRole("status")) {
      expect(region).toBeEmptyDOMElement();
    }
    expect(
      screen.getByRole("heading", { level: 1, name: "Denied domains" }),
    ).not.toHaveFocus();
  });

  it("keeps the heading out of the tab order, though focus can land on it", async () => {
    const { user } = await renderDomains();
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Denied domains",
    });
    expect(heading).toHaveAttribute("tabindex", "-1");
    await user.tab();
    expect(heading).not.toHaveFocus();
  });

  it("carries a lapsed Deny to log-in as the page (Au7, D-155)", async () => {
    carriedSince();
    await renderDomains();
    expect(carriedSince()).toEqual(["page"]);
  });
});

describe("what Deny sends", () => {
  it("names the site denyDomain will store, and sends what was typed", async () => {
    // The server takes the site once, from the typed value: were the
    // parsed site sent, www.www. would lose a second www. there.
    const { deny, user } = await renderDomains();
    await fillIn(user, "https://www.www.example.com/item", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny www.example.com" }),
    );
    await waitFor(() => {
      expect(deny).toHaveBeenCalledOnce();
    });
    expect(sentBy(deny)).toStrictEqual([
      { domain: "https://www.www.example.com/item", reason: "fraud" },
    ]);
  });

  it("asks again on Try again after a Cancel, rather than resend the failed Deny", async () => {
    const deny = vi.fn<DenyFn>(() => Promise.reject(new Error("down")));
    const { user } = await renderDomains({ deny });
    await fillIn(user, "first.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny first.example" }),
    );
    const again = await settledTryAgain();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.clear(screen.getByLabelText("Domain", { exact: true }));
    await user.type(
      screen.getByLabelText("Domain", { exact: true }),
      "second.example",
    );

    await user.click(again);

    expect(deny).toHaveBeenCalledOnce();
    expect(
      screen.getByText(
        "Deny second.example? New links to it are refused, and saved ones stop showing.",
      ),
    ).toBeVisible();
  });

  it("resends on Try again while the confirmed site still stands", async () => {
    const deny = vi
      .fn<DenyFn>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ denied: true });
    const { user } = await renderDomains({ deny });
    await fillIn(user, "first.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny first.example" }),
    );
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(deny).toHaveBeenCalledTimes(2);
    });
    expect(sentBy(deny)).toStrictEqual([
      { domain: "first.example", reason: "fraud" },
      { domain: "first.example", reason: "fraud" },
    ]);
    // A retry is the same press, so it sends the same key (law 8b).
    const [first, again] = keysSentBy(deny);
    expect(again).toBe(first);
  });

  it("sends a fresh key once the form is edited after a failure, so the edit is its own press (#1405)", async () => {
    const deny = vi
      .fn<DenyFn>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ denied: true });
    const { user } = await renderDomains({ deny });
    await fillIn(user, "first.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny first.example" }),
    );
    await settledTryAgain();
    await user.clear(screen.getByLabelText("Domain", { exact: true }));
    await user.type(
      screen.getByLabelText("Domain", { exact: true }),
      "second.example",
    );
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny second.example" }),
    );

    await waitFor(() => {
      expect(deny).toHaveBeenCalledTimes(2);
    });
    // The first may have landed with its answer lost: its key would
    // answer the second as done, and second.example would stay allowed.
    const [first, second] = keysSentBy(deny);
    expect(second).not.toBe(first);
  });

  it("sends a fresh key once the reason is edited after a failure", async () => {
    const deny = vi
      .fn<DenyFn>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce({ denied: true });
    const { user } = await renderDomains({ deny });
    await fillIn(user, "first.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny first.example" }),
    );
    await settledTryAgain();
    await fillIn(user, "", " and spam");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny first.example" }),
    );

    await waitFor(() => {
      expect(deny).toHaveBeenCalledTimes(2);
    });
    const [first, second] = keysSentBy(deny);
    expect(second).not.toBe(first);
  });

  it("sends a fresh key once a denial lands, so the next one is its own (#1405)", async () => {
    const deny = vi.fn<DenyFn>(() => Promise.resolve({ denied: true }));
    const { user } = await renderDomains({ deny });
    for (const site of ["first.example", "second.example"]) {
      await fillIn(user, site, "fraud");
      await user.click(screen.getByRole("button", { name: "Deny domain" }));
      await user.click(screen.getByRole("button", { name: `Deny ${site}` }));
      await waitFor(() => {
        expect(screen.getByLabelText("Domain", { exact: true })).toHaveValue(
          "",
        );
      });
    }
    const [first, second] = keysSentBy(deny);
    expect(first).toMatch(/^[\dA-HJKMNP-TV-Z]{26}$/u);
    expect(second).toMatch(/^[\dA-HJKMNP-TV-Z]{26}$/u);
    expect(second).not.toBe(first);
  });
});

describe("the list of denied domains", () => {
  it("heads the list DENIED · N, naming the list by it (Design 379)", async () => {
    await renderDomains();
    const heading = screen.getByRole("heading", { level: 2 });
    // The dot is drawn, the comma said (#1639 A9).
    expect(drawnText(heading)).toBe("Denied · 2");
    expect(heading).toHaveAccessibleName("Denied, 2");
    expect(within(heading).getByText("Denied · 2")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(heading).getByText("Denied · 2").parentElement).toHaveClass(
      "text-muted",
    );
    expect(screen.getByRole("list", { name: "Denied, 2" })).toBe(
      rowAt(0).parentElement,
    );
  });

  it("shows each domain with its reason, who added it and the day", async () => {
    await renderDomains();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    const first = rowAt(0);
    const second = rowAt(1);
    expect(within(first).getByText("spam.example")).toBeVisible();
    expect(within(first).getByText("counterfeit")).toBeVisible();
    const firstFoot = within(first).getByText(
      `Denied ${monthDayLabel(DAY)} · @ops`,
    );
    expect(firstFoot).toBeVisible();
    // The dot is drawn, the comma said (#1639 A10).
    expect(firstFoot).toHaveAttribute("aria-hidden", "true");
    expect(saidText(firstFoot.parentElement)).toBe(
      `Denied ${monthDayLabel(DAY)}, @ops`,
    );
    expect(within(second).getByText("bit.ly")).toBeVisible();
    expect(
      within(second).getByText(`Denied ${monthDayLabel(DAY - 86_400)}`),
    ).toBeVisible();
    // No reason, no line for one: the domain and its button, then its foot.
    expect(second.children).toHaveLength(2);
    expect(first.children).toHaveLength(3);
  });

  it("reads DENIED {date} · @operator, and just the day with no operator (Design 379)", () => {
    expect(addedLine(SPAM)).toStrictEqual({
      shown: `Denied ${monthDayLabel(DAY)} · @ops`,
      said: `Denied ${monthDayLabel(DAY)}, @ops`,
    });
    const day = `Denied ${monthDayLabel(DAY - 86_400)}`;
    expect(addedLine(SHORTENER)).toStrictEqual({ shown: day, said: day });
  });

  it("counts an empty list as DENIED · 0", () => {
    expect(deniedHeading(0)).toStrictEqual({
      shown: "Denied · 0",
      said: "Denied, 0",
    });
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

    // One status on the page, the form's, holds it; the drawn line is
    // heard from there, once (#1636 A29).
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("bit.ly undenied.");
    });
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(statusLine("bit.ly undenied.")).toBeVisible();
    expect(statusLine("bit.ly undenied.")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(undeny).toHaveBeenCalledWith({
      data: { domain: "bit.ly", createdAt: DAY - 86_400 },
    });
    expect(
      screen.getByRole("heading", { level: 1, name: "Denied domains" }),
    ).toHaveFocus();
  });

  it("puts focus on the heading again at the next Undeny", async () => {
    const { user } = await renderDomains();
    await user.click(within(rowAt(1)).getByRole("button", { name: "Undeny" }));
    const heading = () =>
      screen.getByRole("heading", { level: 1, name: "Denied domains" });
    await waitFor(() => {
      expect(heading()).toHaveFocus();
    });
    await user.click(within(rowAt(0)).getByRole("button", { name: "Undeny" }));
    await waitFor(() => {
      expect(heading()).toHaveFocus();
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "spam.example undenied.",
    );
  });

  it("names each Undeny's domain in its description (#1636 A28)", async () => {
    await renderDomains();
    expect(
      within(rowAt(0)).getByRole("button", {
        name: "Undeny",
        description: "spam.example",
      }),
    ).toBeVisible();
    expect(
      within(rowAt(1)).getByRole("button", {
        name: "Undeny",
        description: "bit.ly",
      }),
    ).toBeVisible();
  });

  it("says an Undeny after a Deny in the one status, not the stale denial (#1636 A29)", async () => {
    const { user } = await renderDomains();
    await fillIn(user, "new.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(screen.getByRole("button", { name: "Deny new.example" }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "new.example denied.",
      );
    });

    await user.click(within(rowAt(1)).getByRole("button", { name: "Undeny" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("bit.ly undenied.");
    });
    expect(screen.getByRole("status")).not.toHaveTextContent("new.example");
  });

  it("says the same Undeny again after a Deny between them", async () => {
    const { user } = await renderDomains();
    const undenyShortener = async () => {
      await user.click(
        within(rowAt(1)).getByRole("button", { name: "Undeny" }),
      );
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(
          "bit.ly undenied.",
        );
      });
    };
    await undenyShortener();
    await fillIn(user, "bit.ly", "spam");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(screen.getByRole("button", { name: "Deny bit.ly" }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("bit.ly denied.");
    });

    await undenyShortener();
  });

  it("draws the last outcome for a reader too once the region says something else", async () => {
    const deny = vi
      .fn<DenyFn>()
      .mockResolvedValueOnce({ denied: true })
      .mockRejectedValueOnce(new Error("down"));
    const { user } = await renderDomains({ deny });
    await fillIn(user, "first.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny first.example" }),
    );
    await waitFor(() => {
      expect(statusLine("first.example denied.")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    });
    await fillIn(user, "second.example", "fraud");
    await user.click(screen.getByRole("button", { name: "Deny domain" }));
    await user.click(
      screen.getByRole("button", { name: "Deny second.example" }),
    );
    await settledTryAgain();

    expect(statusLine("first.example denied.")).not.toHaveAttribute(
      "aria-hidden",
    );
  });

  it("says on its row when an Undeny fails, and reads nothing again", async () => {
    const undeny = vi.fn(() => Promise.reject(new Error("down")));
    const { router, user } = await renderDomains({ undeny });
    const reads = vi.spyOn(router, "invalidate");
    const row = rowAt(0);
    await user.click(within(row).getByRole("button", { name: "Undeny" }));

    expect(await within(row).findByText(/Still denied/u)).toBeVisible();
    expect(screen.queryByText("spam.example undenied.")).toBeNull();
    expect(reads).not.toHaveBeenCalled();
  });

  it("reads the list again when an Undeny is refused as behind the page", async () => {
    const undeny = vi.fn(() => Promise.reject(changedSinceLoaded()));
    const { router, user } = await renderDomains({ undeny });
    const reads = vi.spyOn(router, "invalidate");
    const row = rowAt(0);
    await user.click(within(row).getByRole("button", { name: "Undeny" }));

    expect(
      await within(row).findByText(/This changed since the page loaded/u),
    ).toBeVisible();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("spam.example undenied.")).toBeNull();
  });
});
