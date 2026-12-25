import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { UnconfirmedRefusalAnswer } from "../../src/ui";

import {
  CHANGE_NAME,
  CONFIRM_LINK,
  PRIVATE_COUNTED,
  PRIVATE_NOT_SHOWN,
  PRIVATE_UNCONFIRMED,
  PrivateRunLine,
} from "../../src/modules/onboarding/components/PrivateRunLine";
import {
  TOTALS_LABEL,
  TOTALS_OFF,
  TOTALS_OFF_UNCONFIRMED,
  TOTALS_ON,
  TOTALS_ON_UNCONFIRMED,
  TotalsSwitch,
} from "../../src/modules/onboarding/components/TotalsSwitch";
import type {
  CountInTotalsPress,
  CountInTotalsState,
} from "../../src/modules/onboarding/inputs";

/**
 * D-108's in-app half: Settings › Privacy's "Count my runs in anonymous
 * totals" (D), A3's private line (E). The copy is round 32's, quoted, not paraphrased.
 */
async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/onboarding/settings"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

/**
 * The server's answer to a press held to a revision (design 321): the
 * value asked for, and the next revision.
 */
function answered() {
  return vi.fn((input: { data: CountInTotalsPress }) =>
    Promise.resolve<CountInTotalsState>({
      countInTotals: input.data.countInTotals,
      revision: input.data.seenRevision + 1,
    }),
  );
}

/**
A save's answer, as the server gives it.
*/
function stored(isCounted: boolean, revision = 1): CountInTotalsState {
  return { countInTotals: isCounted, revision };
}

function totalsBox() {
  return screen.getByRole("switch", { name: TOTALS_LABEL });
}

/**
A totals switch whose saved value a button replaces, as a route reload does.
*/
function Reloaded(): ReactElement {
  // The reload brings the value as saved, at the revision its save left.
  const [saved, setSaved] = useState({ initial: true, revision: 0 });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSaved({ initial: false, revision: 1 });
        }}
      >
        Reload
      </button>
      <TotalsSwitch
        isVerified
        initial={saved.initial}
        initialRevision={saved.revision}
        save={answered()}
      />
    </>
  );
}

describe("TotalsSwitch (round 32, frames 1a and 1b)", () => {
  it("says the drawn copy, verbatim", () => {
    expect(TOTALS_LABEL).toBe("Count my runs in anonymous totals");
    expect(TOTALS_ON).toBe(
      "Shared and private runs add their weather, month, kit and verdict to the guides and reports. Shared runs also count in Same conditions, which other runners see. Never your name, notes, photos, the day or time you ran, or anywhere more precise than a broad climate zone.",
    );
    expect(TOTALS_OFF).toBe(
      "Off. Your runs leave the guides at the next rebuild, within a month. They leave Same conditions now, and it still works for you. Reports already published stay as they are.",
    );
  });

  it("is on by default with the on line, and links how the guides are made", async () => {
    await renderWithRouter(
      <TotalsSwitch isVerified initial initialRevision={0} save={answered()} />,
    );
    expect(totalsBox()).toBeChecked();
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_ON);
    // The guides section of /how-it-works (#523).
    expect(
      screen.getByRole("link", { name: "How the guides are made" }),
    ).toHaveAttribute("href", "/how-it-works#totals");
  });

  it("follows a newer saved value, as Back's reload brings (#523)", async () => {
    // Back to Settings › Privacy draws the route's cached data (on) and
    // then its reload (off, as saved): the switch must take the second.
    const user = userEvent.setup();
    await renderWithRouter(<Reloaded />);
    expect(totalsBox()).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Reload" }));

    expect(totalsBox()).not.toBeChecked();
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_OFF);
  });

  it("moves as it is pressed, keeps the saved line until the save lands, then tags it SAVED (Design 382)", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<CountInTotalsState>();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial
        initialRevision={0}
        save={vi.fn(() => pending.promise)}
      />,
    );

    await user.click(totalsBox());
    expect(totalsBox()).not.toBeChecked();
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_ON);
    expect(screen.queryByText("Saved")).toBeNull();

    pending.resolve(stored(false));
    const tag = await screen.findByText("Saved");
    expect(totalsBox().closest("label")).toContainElement(tag);
    expect(totalsBox()).not.toBeChecked();
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_OFF);
  });

  it("keeps its tag, alone on its surface, until it is pressed again", async () => {
    const user = userEvent.setup();
    const second = Promise.withResolvers<CountInTotalsState>();
    const save = vi
      .fn()
      .mockResolvedValueOnce(stored(false))
      .mockReturnValueOnce(second.promise);
    await renderWithRouter(
      <TotalsSwitch isVerified initial initialRevision={0} save={save} />,
    );

    await user.click(totalsBox());
    expect(await screen.findByText("Saved")).toBeInTheDocument();

    await user.click(totalsBox());
    expect(totalsBox()).toBeChecked();
    expect(screen.queryByText("Saved")).toBeNull();
    second.resolve(stored(true, 2));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("flips back on a failure, tagged NOT SAVED, and Try again clears the tag until it lands", async () => {
    const user = userEvent.setup();
    const retrying = Promise.withResolvers<CountInTotalsState>();
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error("D1 down"))
      .mockReturnValueOnce(retrying.promise);
    await renderWithRouter(
      <TotalsSwitch isVerified initial initialRevision={0} save={save} />,
    );

    await user.click(totalsBox());
    const tag = await screen.findByText("Not saved");
    expect(totalsBox()).toBeChecked();
    expect(totalsBox().closest("label")).toContainElement(tag);
    expect(screen.getByText("Not changed")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.queryByText("Not saved")).toBeNull();
    // Try again repeats the press, which the switch shows until it lands.
    expect(totalsBox()).not.toBeChecked();
    retrying.resolve(stored(false));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 0 },
    });
  });

  it("saves off on toggle, with no confirm, and swaps to the off line", async () => {
    const user = userEvent.setup();
    const save = answered();
    const onSaved = vi.fn();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial
        initialRevision={0}
        save={save}
        onSaved={onSaved}
      />,
    );

    await user.click(totalsBox());

    expect(save).toHaveBeenCalledWith({
      data: { countInTotals: false, seenRevision: 0 },
    });
    await waitFor(() => {
      expect(totalsBox()).not.toBeChecked();
    });
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_OFF);
    expect(onSaved).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Alone on its surface (A3's sheet), it draws its own region and says
    // Saved. there (D-185, R54·166.3).
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(/^Saved\.$/u);
  });

  it("is a switch at its row's right, its label naming the row (R54·166.3/166.5)", async () => {
    await renderWithRouter(
      <TotalsSwitch isVerified initial initialRevision={0} save={vi.fn()} />,
    );
    const row = totalsBox().closest("label");
    expect(row).toHaveClass("justify-between", "font-semibold");
    expect(row?.lastElementChild).toBe(totalsBox());
  });

  it("hands its status to the screen's region when given one, and draws none", async () => {
    const user = userEvent.setup();
    const onAnnounce = vi.fn();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial
        initialRevision={0}
        save={answered()}
        onAnnounce={onAnnounce}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    // Nothing said as it mounts.
    expect(onAnnounce).not.toHaveBeenCalled();
    await user.click(totalsBox());
    await waitFor(() => {
      expect(onAnnounce).toHaveBeenLastCalledWith("Saved.");
    });
  });

  it("saves back on from off", async () => {
    const user = userEvent.setup();
    const save = answered();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial={false}
        initialRevision={0}
        save={save}
      />,
    );
    expect(totalsBox()).not.toBeChecked();
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_OFF);

    await user.click(totalsBox());

    expect(save).toHaveBeenCalledWith({
      data: { countInTotals: true, seenRevision: 0 },
    });
    await waitFor(() => {
      expect(totalsBox()).toHaveAccessibleDescription(TOTALS_ON);
    });
    // No `onSaved` here, as on Settings: its absence is not a failure.
    expect(screen.queryByText("Not changed")).toBeNull();
  });

  it("stays as it was under a NOT CHANGED band when the save fails, and Try again resends", async () => {
    const user = userEvent.setup();
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error("D1 down"))
      .mockResolvedValue(stored(false));
    const onSaved = vi.fn();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial
        initialRevision={0}
        save={save}
        onSaved={onSaved}
      />,
    );

    await user.click(totalsBox());

    const band = await screen.findByText("Not changed");
    expect(band.closest("[data-part='failure-band']")).not.toBeNull();
    expect(totalsBox()).toBeChecked();
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_ON);
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(totalsBox()).not.toBeChecked();
    });
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 0 },
    });
    expect(screen.queryByText("Not changed")).toBeNull();
  });

  it("says the unconfirmed runner's drawn lines, verbatim (round 38 #61d)", () => {
    expect(TOTALS_ON_UNCONFIRMED).toBe(
      "Once you confirm your email, your runs add their weather, month, kit and verdict to the guides and reports, and shared runs count in Same conditions. Never your name, notes, photos, the day or time you ran, or anywhere more precise than a broad climate zone.",
    );
    expect(TOTALS_OFF_UNCONFIRMED).toBe(
      "Off. Your runs won't count, even after you confirm your email.",
    );
  });

  it("tells an unconfirmed runner what will count, and saves off with no confirm sheet", async () => {
    const user = userEvent.setup();
    const save = answered();
    await renderWithRouter(
      <TotalsSwitch
        initial
        isVerified={false}
        initialRevision={0}
        save={save}
      />,
    );
    expect(totalsBox()).toHaveAccessibleDescription(TOTALS_ON_UNCONFIRMED);

    await user.click(totalsBox());

    expect(save).toHaveBeenCalledWith({
      data: { countInTotals: false, seenRevision: 0 },
    });
    await waitFor(() => {
      expect(totalsBox()).toHaveAccessibleDescription(TOTALS_OFF_UNCONFIRMED);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("holds the box read-only while the save is in flight", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<CountInTotalsState>();
    const save = vi.fn(() => pending.promise);
    await renderWithRouter(
      <TotalsSwitch isVerified initial initialRevision={0} save={save} />,
    );

    await user.click(totalsBox());
    expect(totalsBox()).toHaveAttribute("readonly");
    pending.resolve(stored(false));
    await waitFor(() => {
      expect(totalsBox()).not.toHaveAttribute("readonly");
    });
  });
});

/**
 * A totals switch whose loaded revision a button replaces, as the page's
 * re-read after a refused press does.
 */
function ReadAgain({
  save,
}: Readonly<{ save: ReturnType<typeof answered> }>): ReactElement {
  const [revision, setRevision] = useState(2);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRevision(9);
        }}
      >
        Read again
      </button>
      <TotalsSwitch isVerified initial initialRevision={revision} save={save} />
    </>
  );
}

/**
The refusal's words, read when a test runs, not while the file is collected (#1844).
*/
function changedMessage(): string {
  return changedSinceLoaded().message;
}

describe("TotalsSwitch held to the revision it loaded (design 321)", () => {
  it("sends the loaded revision first, then the one each save answered", async () => {
    const user = userEvent.setup();
    const save = answered();
    await renderWithRouter(
      <TotalsSwitch isVerified initial initialRevision={5} save={save} />,
    );

    await user.click(totalsBox());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 5 },
    });
    await screen.findByText("Saved");

    await user.click(totalsBox());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: true, seenRevision: 6 },
    });
  });

  it("sends a newer loaded revision once the page is read again", async () => {
    const user = userEvent.setup();
    const save = answered();
    await renderWithRouter(<ReadAgain save={save} />);

    await user.click(totalsBox());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 2 },
    });
    await screen.findByText("Saved");

    // The save answered 3; the read brings 9, which is newer, and with
    // it the value it read, on: the switch follows the read, not the
    // press it made since.
    await user.click(screen.getByRole("button", { name: "Read again" }));
    expect(totalsBox()).toBeChecked();
    await user.click(totalsBox());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 9 },
    });
  });

  it("tries again with the revision its press was made at, though the page was read since", async () => {
    // A press whose answer was lost must not ride, on Try again, on a
    // revision a read brought since (design 321).
    const user = userEvent.setup();
    const save = answered();
    save.mockRejectedValueOnce(new Error("D1 down"));
    await renderWithRouter(<ReadAgain save={save} />);

    await user.click(totalsBox());
    await screen.findByText("Not changed");
    await user.click(screen.getByRole("button", { name: "Read again" }));
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 2 },
    });
  });

  it("reads the page again on a refusal, and bands its cause with no Try again", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial
        initialRevision={1}
        save={vi.fn().mockRejectedValue(changedSinceLoaded())}
        onStale={onStale}
      />,
    );

    await user.click(totalsBox());

    const cause = await screen.findByText(changedMessage());
    expect(cause.closest("[data-part='failure-band']")).toHaveTextContent(
      /^Not changed/u,
    );
    expect(onStale).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(totalsBox()).toBeChecked();
  });

  it("does not read the page again on a failure that is not a refusal", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    await renderWithRouter(
      <TotalsSwitch
        isVerified
        initial
        initialRevision={1}
        save={vi.fn().mockRejectedValue(new Error("D1 down"))}
        onStale={onStale}
      />,
    );

    await user.click(totalsBox());

    expect(await screen.findByText("Not changed")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByText(changedMessage())).toBeNull();
    expect(onStale).not.toHaveBeenCalled();
  });
});

interface TotalsRead {
  countInTotals: boolean;
  revision: number;
}

function line(props: { isVerified: boolean; countInTotals: boolean }) {
  return (
    <PrivateRunLine
      hintId="hint"
      isVerified={props.isVerified}
      totals={{
        countInTotals: props.countInTotals,
        revision: 0,
        save: answered(),
      }}
    />
  );
}

describe("PrivateRunLine (round 32, frame 2a)", () => {
  it("says the drawn copy, verbatim", () => {
    expect(PRIVATE_UNCONFIRMED).toBe(
      "Confirm your email to share. This run will be saved as private.",
    );
    expect(PRIVATE_NOT_SHOWN).toBe("Other runners won't see this run.");
    expect(PRIVATE_COUNTED).toBe(
      "Its kit and verdict still count, anonymously, in the guides.",
    );
    // "Change" first, as drawn, then what it changes.
    expect(CHANGE_NAME).toBe("Change whether runs count in the guides");
  });

  it("opted in, says the run still counts, with Change", async () => {
    const { container } = await renderWithRouter(
      line({ isVerified: true, countInTotals: true }),
    );
    // The sentences alone: Change sits beside what describes the switch.
    const hint = container.querySelector("#hint");
    expect(hint?.textContent).toBe(`${PRIVATE_NOT_SHOWN} ${PRIVATE_COUNTED}`);
    // Set as A3's shared line is, so the two states read as one line.
    expect(hint?.parentElement).toHaveClass("text-small", "text-muted");
    expect(hint?.parentElement).toHaveTextContent(
      `${PRIVATE_NOT_SHOWN} ${PRIVATE_COUNTED} Change`,
    );
    const change = screen.getByRole("button", { name: CHANGE_NAME });
    expect(change).toBeVisible();
    expect(hint).not.toContainElement(change);
  });

  it("opted out, is just the first sentence", async () => {
    const { container } = await renderWithRouter(
      line({ isVerified: true, countInTotals: false }),
    );
    expect(container.querySelector("#hint")?.textContent).toBe(
      PRIVATE_NOT_SHOWN,
    );
    expect(screen.queryByRole("button", { name: CHANGE_NAME })).toBeNull();
  });

  it("unconfirmed, says round 27's line instead, whatever the setting", async () => {
    const { container } = await renderWithRouter(
      line({ isVerified: false, countInTotals: true }),
    );
    expect(container.querySelector("#hint")?.textContent).toBe(
      PRIVATE_UNCONFIRMED,
    );
    expect(screen.queryByRole("button", { name: CHANGE_NAME })).toBeNull();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("unconfirmed, opens the confirm-email sheet from its first words, led by sharing (round 38 #64)", async () => {
    const user = userEvent.setup();
    const sheet = vi.fn(
      (state: { open: boolean; trigger: string | undefined }) =>
        state.open ? <p>Asked for {state.trigger}</p> : undefined,
    );
    const { container } = await renderWithRouter(
      <UnconfirmedRefusalAnswer gate={{ sheet }}>
        {line({ isVerified: false, countInTotals: true })}
      </UnconfirmedRefusalAnswer>,
    );
    const confirm = screen.getByRole("button", { name: CONFIRM_LINK });
    expect(container.querySelector("#hint")).toContainElement(confirm);
    // Set as Change is: a press in running text.
    expect(confirm).toHaveClass(
      "target",
      "-my-3.5",
      "text-small",
      "font-semibold",
      "text-ink",
      "underline",
    );
    expect(screen.queryByText("Asked for share")).toBeNull();

    await user.click(confirm);

    expect(screen.getByText("Asked for share")).toBeVisible();
  });

  it("unconfirmed with no sheet to open, says its words as text, not a press", async () => {
    const { container } = await renderWithRouter(
      line({ isVerified: false, countInTotals: true }),
    );
    expect(screen.queryByRole("button", { name: CONFIRM_LINK })).toBeNull();
    expect(container.querySelector("#hint")?.textContent).toBe(
      PRIVATE_UNCONFIRMED,
    );
  });

  it("sets Change as running text, and its sheet says the confirmed lines", async () => {
    const user = userEvent.setup();
    await renderWithRouter(line({ isVerified: true, countInTotals: true }));
    const change = screen.getByRole("button", { name: CHANGE_NAME });
    // A 44 target that does not grow the line it sits on (D2-06).
    expect(change).toHaveClass("target", "-my-3.5", "text-small", "underline");
    await user.click(change);
    expect(
      within(screen.getByRole("dialog", { name: "Privacy" })).getByRole(
        "switch",
      ),
    ).toHaveAccessibleDescription(TOTALS_ON);
  });

  it("opens the totals switch in a sheet that Done closes", async () => {
    const user = userEvent.setup();
    await renderWithRouter(line({ isVerified: true, countInTotals: true }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    const sheet = screen.getByRole("dialog", { name: "Privacy" });
    expect(
      within(sheet).getByRole("heading", { level: 2, name: "Privacy" }),
    ).toBeVisible();
    expect(within(sheet).getByRole("switch")).toBeChecked();

    const done = within(sheet).getByRole("button", { name: "Done" });
    expect(done).toHaveClass("target", "rounded-pill", "border-hairline");
    await user.click(done);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes from the platform (Escape) and opens again from Change", async () => {
    const user = userEvent.setup();
    await renderWithRouter(line({ isVerified: true, countInTotals: true }));

    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    const dialog = screen.getByRole("dialog", { name: "Privacy" });
    expect(dialog).toBeVisible();
    // The platform's close, as Escape does it (happy-dom has no Escape
    // handling; test/ui/sheet.dom.test.tsx closes it the same way).
    if (!(dialog instanceof HTMLDialogElement))
      throw new TypeError("no dialog");
    dialog.close();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // The closed state is the line's, not only the dialog's, so Change
    // opens it again.
    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    expect(screen.getByRole("dialog", { name: "Privacy" })).toBeVisible();
  });
});

function sheetSwitch() {
  return within(screen.getByRole("dialog", { name: "Privacy" })).getByRole(
    "switch",
  );
}

describe("PrivateRunLine's switch, held to its revision (design 321)", () => {
  it("sends the revision A3 loaded, and after Done and Change, the one its last save answered", async () => {
    const user = userEvent.setup();
    const save = answered();
    await renderWithRouter(
      <PrivateRunLine
        hintId="hint"
        isVerified
        totals={{ countInTotals: true, revision: 7, save }}
      />,
    );

    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    await user.click(sheetSwitch());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 7 },
    });
    await screen.findByText("Saved");
    await user.click(sheetSwitch());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: true, seenRevision: 8 },
    });
    await waitFor(() => {
      expect(sheetSwitch()).toBeChecked();
    });
    await waitFor(() => {
      expect(sheetSwitch()).not.toHaveAttribute("readonly");
    });
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    await user.click(sheetSwitch());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 9 },
    });
  });

  it("follows A3 read again: the value it brings, and the revision", async () => {
    const user = userEvent.setup();
    const save = answered();
    function ReadAgain({ next }: Readonly<{ next: TotalsRead }>) {
      const [totals, setTotals] = useState<TotalsRead>({
        countInTotals: true,
        revision: 7,
      });
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setTotals(next);
            }}
          >
            Read again
          </button>
          <PrivateRunLine
            hintId="hint"
            isVerified
            totals={{ ...totals, save }}
          />
        </>
      );
    }
    const { unmount, container } = await renderWithRouter(
      <ReadAgain next={{ countInTotals: true, revision: 12 }} />,
    );
    await user.click(screen.getByRole("button", { name: "Read again" }));
    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    await user.click(sheetSwitch());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 12 },
    });
    unmount();

    const again = await renderWithRouter(
      <ReadAgain next={{ countInTotals: false, revision: 13 }} />,
    );
    await user.click(screen.getByRole("button", { name: "Read again" }));
    expect(again.container.querySelector("#hint")?.textContent).toBe(
      PRIVATE_NOT_SHOWN,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("follows A3 read again at a newer revision even when it brings the value first loaded", async () => {
    // A press here turned it off; the read since says on, at a newer
    // revision, and the read is the truth (design 321).
    const user = userEvent.setup();
    const save = answered();
    function ReadAgain() {
      const [totals, setTotals] = useState<TotalsRead>({
        countInTotals: true,
        revision: 7,
      });
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setTotals({ countInTotals: true, revision: 12 });
            }}
          >
            Read again
          </button>
          <PrivateRunLine
            hintId="hint"
            isVerified
            totals={{ ...totals, save }}
          />
        </>
      );
    }
    const { container } = await renderWithRouter(<ReadAgain />);
    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    await user.click(sheetSwitch());
    await screen.findByText("Saved");
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(container.querySelector("#hint")?.textContent).toBe(
      PRIVATE_NOT_SHOWN,
    );

    await user.click(screen.getByRole("button", { name: "Read again" }));

    expect(container.querySelector("#hint")?.textContent).toBe(
      `${PRIVATE_NOT_SHOWN} ${PRIVATE_COUNTED}`,
    );
    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    expect(sheetSwitch()).toBeChecked();
    await user.click(sheetSwitch());
    expect(save).toHaveBeenLastCalledWith({
      data: { countInTotals: false, seenRevision: 12 },
    });
  });

  it("asks A3 to read itself again when the sheet's press is refused", async () => {
    const user = userEvent.setup();
    const onStale = vi.fn();
    await renderWithRouter(
      <PrivateRunLine
        hintId="hint"
        isVerified
        totals={{
          countInTotals: true,
          revision: 7,
          save: vi.fn().mockRejectedValue(changedSinceLoaded()),
          onStale,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: CHANGE_NAME }));
    await user.click(sheetSwitch());

    expect(await screen.findByText(changedMessage())).toBeVisible();
    expect(onStale).toHaveBeenCalledOnce();
  });
});
