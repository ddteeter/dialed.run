import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EMAIL_UNCONFIRMED_CODE } from "../../src/lib/auth-signal";
import {
  profileReportReasons,
  reportReasons,
} from "../../src/modules/safety/rules/contracts";
import { ReportSheet } from "../../src/modules/safety/reports/components/ReportSheet";
import type { ConfirmGate } from "../../src/ui";
import { UnconfirmedRefusalAnswer } from "../../src/ui/unconfirmed-refusal";
import { carriedSince } from "../ui/carry-spy";

vi.mock("../../src/ui/use-form-submit", async (importOriginal) => {
  const { spyOnCarry } = await import("../ui/carry-spy");
  return spyOnCarry(await importOriginal());
});

type SheetProps = Parameters<typeof ReportSheet>[0];

/**
 * A subject with nobody to name — a product, say.
 */
const anonymousSubject: SheetProps["subject"] = {
  type: "product",
  id: "p-1",
  label: "Some Shoe",
};

function renderSheet(overrides: Partial<SheetProps> = {}) {
  // Typed rather than a bare `vi.fn()`: an untyped mock makes every
  // assertion against it an `any`, which the lint rules reject and which
  // would also let a wrong call shape pass unnoticed.
  const fileReport: SheetProps["fileReport"] = vi
    .fn<SheetProps["fileReport"]>()
    .mockResolvedValue({
      status: "filed",
      reporterCount: 1,
      hiddenPendingReview: false,
    });
  const onFiled = vi.fn();
  const onClose = vi.fn();
  // The root's "Confirm your email first", as a spy (D-113).
  const confirmFirst = vi.fn<ConfirmGate["sheet"]>();
  render(
    <UnconfirmedRefusalAnswer gate={{ sheet: confirmFirst }}>
      <ReportSheet
        open
        onClose={onClose}
        subject={{
          type: "entry",
          id: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
          label: "mark_t · yesterday",
          authorName: "mark_t",
        }}
        canBlock
        fileReport={fileReport}
        onFiled={onFiled}
        {...overrides}
      />
    </UnconfirmedRefusalAnswer>,
  );
  return { fileReport, onFiled, onClose, confirmFirst };
}

describe("the sheet names whose entry it is (round 26 #7)", () => {
  it("asks about the author by handle", () => {
    renderSheet();
    expect(
      screen.getByRole("heading", { name: "Report @mark_t's entry?" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Report @mark_t's entry?" }),
    ).toBeInTheDocument();
  });

  it("names the line under it: an entry's run", () => {
    renderSheet();
    expect(screen.getByText("mark_t · yesterday")).toHaveClass(
      "text-micro",
      "text-quiet",
    );
    // Nothing to say otherwise: no said half.
    expect(
      screen.getByText("mark_t · yesterday").querySelector(".sr-only"),
    ).toBeNull();
  });

  it("says the line's distance in words, where it holds one (#1581)", () => {
    renderSheet({
      subject: {
        type: "entry",
        id: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
        label: "Thu Nov 12 · 6.2mi",
        spokenLabel: "Thu Nov 12 · 6.2 miles",
        authorName: "mark_t",
      },
    });
    const drawn = screen.getByText("Thu Nov 12 · 6.2mi");
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn.parentElement).toHaveClass("text-micro", "text-quiet");
    expect(screen.getByText("Thu Nov 12 · 6.2 miles")).toHaveClass("sr-only");
  });

  it("falls back to the entry when there is no handle", () => {
    renderSheet({
      subject: {
        type: "entry",
        id: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
        label: "yesterday",
      },
      canBlock: false,
    });
    expect(
      screen.getByRole("heading", { name: "Report this entry" }),
    ).toBeInTheDocument();
  });
});

describe("W1's reasons", () => {
  it("offers the artboard's sentences, not policy categories", () => {
    renderSheet();

    // The exact copy, because W1's own note is that these are "sentences a
    // runner would say". A rewrite into `sexual_content` / `harassment` /
    // `spam` would be inventing design language on a designed surface.
    expect(
      screen.getByRole("radio", {
        name: "The photo shows someone inappropriately",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: "This isn't their run or their gear" }),
    ).toBeInTheDocument();
  });

  it("offers every reason the contract defines", () => {
    renderSheet();
    // Derived from the table rather than a second list here: a reason
    // added to `reportReasons` and not to the sheet would otherwise be a
    // silent gap.
    expect(screen.getAllByRole("radio")).toHaveLength(reportReasons.length);
  });
});

describe("what the sheet promises", () => {
  it("tells the reporter what happens next: only what the footer does not say (R58·283)", () => {
    renderSheet();

    // The promise is pinned: the author is never told who reported them.
    // A person reading it and the hide are the footer's line, said once.
    const next = screen.getByText(/never told who\s+reported it/);
    expect(next.tagName).toBe("P");
    expect(next).toHaveTextContent(/^@\w+ is never told who reported it\.$/u);
  });

  it("says it again in one line in the pinned footer, over Send report (R54·164.4)", () => {
    renderSheet();
    const line = document.querySelector("[data-part='report-consequence']");
    expect(line).toHaveTextContent(
      "A person reads it within a day. It's hidden from your feed straight away.",
    );
    const foot = line?.closest("[data-part='sheet-footer']");
    expect(foot?.firstElementChild).toBe(line);
    expect(foot).toContainElement(
      screen.getByRole("button", { name: "Send report", hidden: true }),
    );
  });

  it("offers blocking as a second button, named by its words and described by whom it blocks (R54·166.6)", () => {
    renderSheet();
    const both = screen.getByRole("button", { name: "Send and block" });
    expect(both).toHaveAttribute("type", "button");
    // The handle is heard with it, as the description: a name that left
    // out its visible words would fail label-in-name (WCAG 2.5.3).
    expect(both).toHaveAccessibleDescription(
      "Blocking hides all of @mark_t's runs from you. They aren't told.",
    );
    expect(both).toHaveClass("rounded-pill", "border-hairline");
    // Under it, what blocking does.
    expect(both.nextElementSibling).toHaveTextContent(
      "Blocking hides all of @mark_t's runs from you. They aren't told.",
    );
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("does not offer a block when there is nobody to block", () => {
    renderSheet({ canBlock: false, subject: anonymousSubject });
    expect(
      screen.queryByRole("button", { name: /and block/ }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector("[data-part='block-consequence']"),
    ).not.toBeInTheDocument();
  });

  it("avoids inventing a name when the subject has no author", () => {
    renderSheet({ subject: anonymousSubject, canBlock: false });
    // A pronoun, not an empty gap where a handle would be.
    //
    // This assertion used to read `/them is never told/` and passed,
    // which is how the sentence actually rendered — the test pinned the
    // bug rather than the promise. Asserting the rendered string is not
    // the same as asserting it reads as English, and a regex is happy
    // either way. Raised on PR #73.
    expect(
      screen.getByText(/They are never told who reported it\./),
    ).toBeInTheDocument();
  });
});

describe("filing a report", () => {
  it("sends the chosen reason and closes", async () => {
    const user = userEvent.setup();
    const { fileReport, onFiled, onClose } = renderSheet();

    await user.click(
      screen.getByRole("radio", { name: "It's an ad, or it's spam" }),
    );
    await user.click(screen.getByRole("button", { name: "Send report" }));

    // onSuccess runs after the action resolves, so the callbacks are part
    // of what we wait for rather than something to assert straight after.
    await waitFor(() => {
      expect(onFiled).toHaveBeenCalled();
    });
    // Reading the recorded argument rather than `expect.objectContaining`,
    // which is typed `any` and would let a wrong call shape through.
    const [call] = vi.mocked(fileReport).mock.calls;
    expect(call?.[0].data).toMatchObject({
      subjectType: "entry",
      subjectId: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
      reason: "spam",
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("carries the block choice with the report rather than separately", async () => {
    const user = userEvent.setup();
    const { fileReport } = renderSheet();

    await user.click(
      screen.getByRole("radio", { name: "Harassment aimed at someone" }),
    );
    await user.click(screen.getByRole("button", { name: "Send and block" }));

    // One call, not two. A reporter who ticked the box and lost a second
    // request would be told the report worked while the block silently
    // did not.
    await waitFor(() => {
      expect(fileReport).toHaveBeenCalledTimes(1);
    });
    const [call] = vi.mocked(fileReport).mock.calls;
    expect(call?.[0].data).toMatchObject({
      alsoBlock: true,
      reason: "harassment",
    });
  });

  it("refuses to send without a reason, and says so", async () => {
    const user = userEvent.setup();
    const { fileReport } = renderSheet();

    await user.click(screen.getByRole("button", { name: "Send report" }));

    // The schema's own sentence, not zod's default — which would read
    // "Invalid option: expected one of \"explicit\"|\"harassment\"…" and
    // leak the stored values onto a sheet whose words are meant to be the
    // runner's. One missing field shows the field's message rather than
    // the summary, which deliberately stays quiet under two errors.
    await waitFor(() => {
      expect(
        screen.getByText("Pick what's wrong with it."),
      ).toBeInTheDocument();
    });
    expect(fileReport).not.toHaveBeenCalled();
  });

  it("starts with an empty note, so nothing is sent that nobody typed", () => {
    renderSheet();

    // The note is free text on a sheet whose words are the runner's. A
    // pre-filled one puts words in their mouth and files them.
    expect(screen.getByLabelText(/Anything else/)).toHaveValue("");
  });

  it("sends a note when one was typed", async () => {
    const user = userEvent.setup();
    const { fileReport } = renderSheet();

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.type(screen.getByLabelText(/Anything else/), "they keep at it");
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(fileReport).toHaveBeenCalled();
    });
    const [call] = vi.mocked(fileReport).mock.calls;
    expect(call?.[0].data.note).toBe("they keep at it");
  });

  it("sends no note at all rather than an empty one", async () => {
    const user = userEvent.setup();
    const { fileReport } = renderSheet();

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(fileReport).toHaveBeenCalled();
    });
    // `undefined`, not `""`. A missing note and an empty note are the
    // same fact, and storing two spellings of it is how one gets missed
    // by a reader later.
    const [call] = vi.mocked(fileReport).mock.calls;
    expect(call?.[0].data.note).toBeUndefined();
  });

  it("says the report was sent, in the artboard's words", async () => {
    const user = userEvent.setup();
    const { confirmFirst } = renderSheet();

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    // The forms contract puts the outcome in a status region. Silence
    // after a send is indistinguishable from a send that failed.
    await waitFor(() => {
      expect(screen.getByText("Report sent.")).toBeInTheDocument();
    });
    expect(confirmFirst).not.toHaveBeenCalled();
  });

  it("opens the root's confirm sheet for a refused reporter, and says nothing was sent (round 26 #11; SAF-15)", async () => {
    // The server refuses a reporter whose address is not confirmed: not a
    // failure — and not a success either (D-113).
    const user = userEvent.setup();
    const refusal = Object.assign(new Error("Confirm your email first."), {
      code: EMAIL_UNCONFIRMED_CODE,
    });
    const { onFiled, onClose, confirmFirst } = renderSheet({
      fileReport: vi.fn<SheetProps["fileReport"]>().mockRejectedValue(refusal),
    });

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(confirmFirst).toHaveBeenLastCalledWith(
        { open: true, trigger: "report" },
        expect.any(Function),
      );
    });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(onFiled).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // No failure band: nothing went wrong.
    expect(screen.queryByRole("button", { name: /Try again/u })).toBeNull();
  });

  it("names the fields in the summary the way the sheet labels them", async () => {
    const user = userEvent.setup();
    renderSheet();

    // Two errors at once — a missing reason and an over-long note — which
    // is what brings the summary out. Without the labels it lists the
    // schema's field names, so a reporter reads "note" and "reason"
    // rather than the words above the inputs they just filled in.
    await user.type(screen.getByLabelText(/Anything else/), "x".repeat(501));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(screen.getByText("Nothing saved")).toBeInTheDocument();
    });
    const summary = screen.getByText("Nothing saved").parentElement;
    if (!summary) throw new Error("the summary has no container");
    expect(
      within(summary).getByText(/What's wrong with it/),
    ).toBeInTheDocument();
    expect(within(summary).getByText(/Anything else/)).toBeInTheDocument();
  });

  it("keeps the browser out of it, so a failed report does not reload the page", async () => {
    const user = userEvent.setup();
    renderSheet();
    let prevented: boolean | undefined;
    document.addEventListener(
      "submit",
      (event) => {
        prevented = event.defaultPrevented;
      },
      { once: true },
    );

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    // A native submit navigates, which throws away the sheet, the status
    // region and any error the server was about to report.
    await waitFor(() => {
      expect(prevented).toBe(true);
    });
  });

  it("sends Send report without the block, though the author could be blocked", async () => {
    const user = userEvent.setup();
    const { fileReport } = renderSheet();
    await user.click(
      screen.getByRole("radio", { name: "Harassment aimed at someone" }),
    );
    await user.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => {
      expect(fileReport).toHaveBeenCalledTimes(1);
    });
    const [call] = vi.mocked(fileReport).mock.calls;
    expect(call?.[0].data.alsoBlock).toBe(false);
  });

  it("shows Sending only on the button that sent it, and takes no second send meanwhile", async () => {
    const user = userEvent.setup();
    // Never settles, so the send stays in flight for the whole test.
    const fileReport = vi.fn<SheetProps["fileReport"]>(
      () =>
        new Promise(() => {
          // Never settles.
        }),
    );
    renderSheet({ fileReport });
    await user.click(
      screen.getByRole("radio", { name: "Harassment aimed at someone" }),
    );
    const both = screen.getByRole("button", { name: "Send and block" });
    await user.click(both);
    await waitFor(() => {
      expect(both).toHaveAttribute("aria-busy", "true");
    });
    // Send report keeps its own words: only the pressed one says Sending.
    const send = screen.getByRole("button", { name: "Send report" });
    expect(send).not.toHaveAttribute("aria-busy", "true");

    // Pressing Send report now neither sends again nor moves the label.
    await user.click(send);
    expect(fileReport).toHaveBeenCalledTimes(1);
    expect(both).toHaveAttribute("aria-busy", "true");
  });

  it("shows Sending on Send report alone when that is the one pressed", async () => {
    const user = userEvent.setup();
    const fileReport = vi.fn<SheetProps["fileReport"]>(
      () =>
        new Promise(() => {
          // Never settles.
        }),
    );
    renderSheet({ fileReport });
    await user.click(
      screen.getByRole("radio", { name: "Harassment aimed at someone" }),
    );
    await user.click(screen.getByRole("button", { name: "Send report" }));
    const send = await screen.findByRole("button", { name: "Sending" });
    expect(send).toHaveAttribute("aria-busy", "true");
    const both = screen.getByRole("button", { name: "Send and block" });
    expect(both).not.toHaveAttribute("aria-busy", "true");
    expect(both).toHaveTextContent(/^Send and block/);
  });

  it("shows no Sending anywhere before anything is sent", () => {
    renderSheet();
    expect(
      screen.getByRole("button", { name: "Send report" }),
    ).not.toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("button", { name: "Send and block" }),
    ).not.toHaveAttribute("aria-busy", "true");
  });

  it("never disables the submit button", async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    const button = screen.getByRole("button", { name: "Send report" });

    // The forms contract: `disabled` drops focus and stops announcing, so
    // the guard is aria-disabled plus a handler-level double-submit check.
    expect(button).not.toBeDisabled();
  });
});

describe("naming the author when there is one", () => {
  it("uses the handle and the singular verb", () => {
    // The other half of the fallback: a name is singular ("mark_t is"),
    // the pronoun is not ("They are"), so one string could never serve
    // both and the sentence needs its own.
    renderSheet();
    expect(
      screen.getByText(/(?:^|\s)@mark_t is never told who reported it\./u),
    ).toBeInTheDocument();
  });
});

describe("the block offer needs somebody to name", () => {
  it("withholds it when the caller allows blocking but names nobody", () => {
    // `canBlock` and `authorName` have always had to agree, and nothing
    // made them: a caller passing one without the other rendered
    // "Block  as well", with a gap where the handle goes. The component
    // now refuses the state rather than filling the gap with a word.
    renderSheet({ subject: anonymousSubject, canBlock: true });

    expect(
      screen.queryByRole("button", { name: /block/ }),
    ).not.toBeInTheDocument();
  });

  it("sends no block field at all when there is nobody to block", async () => {
    // `undefined`, not `false`. The two behave identically on the server
    // today — `fileReport` tests `alsoBlock === true` — so nothing would
    // have noticed the difference, which is exactly why it is worth
    // pinning: a product report carrying `alsoBlock: false` is a claim
    // about blocking on a subject that cannot be blocked, and the next
    // person to read that field should not have to work out that it was
    // noise.
    const user = userEvent.setup();
    const { fileReport } = renderSheet({
      subject: anonymousSubject,
      canBlock: true,
    });

    await user.click(
      screen.getByRole("radio", { name: "Harassment aimed at someone" }),
    );
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(fileReport).toHaveBeenCalledTimes(1);
    });
    const [call] = vi.mocked(fileReport).mock.calls;
    expect(call?.[0].data.alsoBlock).toBeUndefined();
  });
});

describe("ReportSheet: a lapsed session (Au7, D-155)", () => {
  it("carries page to log-in", () => {
    carriedSince();
    renderSheet();

    expect(carriedSince()).toEqual(["page"]);
  });
});

/**
 * R55·214, as Round 57 drew it (D-188): a profile's own sheet, "Report
 * @handle", with profile reasons only under their own question, the note
 * only under Other, and a third way out that blocks without a report.
 */
describe("ReportSheet on a profile (R55·214)", () => {
  const profile: SheetProps["subject"] = {
    type: "profile",
    id: "01RAVI",
    label: "@ravi_k",
    authorName: "ravi_k",
    authorId: "01RAVI",
  };

  it("is titled Report @handle, and says the handle once", () => {
    renderSheet({ subject: profile });
    expect(
      screen.getByRole("dialog", { name: "Report @ravi_k" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Report @ravi_k" }),
    ).toBeInTheDocument();
    // The label repeats the title's handle on a profile, so it goes.
    expect(screen.queryByText("@ravi_k")).toBeNull();
  });

  it("offers a profile's reasons only, in its own words", () => {
    renderSheet({ subject: profile });
    const group = screen.getByRole("group", {
      name: "What's wrong with this profile",
    });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("value")),
    ).toStrictEqual(profileReportReasons.map((reason) => reason.value));
    for (const reason of profileReportReasons) {
      expect(
        within(group).getByRole("radio", { name: reason.label }),
      ).toBeInTheDocument();
    }
    // A shared value reads as the profile says it, not as W1 does.
    expect(
      within(group).queryByRole("radio", {
        name: "Harassment aimed at someone",
      }),
    ).toBeNull();
  });

  it("promises nothing about hiding, and says the reporter stays unknown", () => {
    renderSheet({ subject: profile });
    expect(screen.queryByText("What happens next")).toBeNull();
    expect(screen.queryByText(/hidden from your feed/u)).toBeNull();
    const line = document.querySelector('[data-part="report-consequence"]');
    expect(line).toHaveTextContent(
      "A person reads it within a day. They won't know it was you.",
    );
  });

  it("files a profile reason against the profile", async () => {
    const { fileReport } = renderSheet({ subject: profile });
    await userEvent.click(
      screen.getByRole("radio", {
        name: "They're pretending to be someone else",
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => {
      expect(fileReport).toHaveBeenCalledWith({
        data: {
          subjectType: "profile",
          subjectId: "01RAVI",
          reason: "impersonation",
          alsoBlock: false,
        },
      });
    });
  });

  it("asks for a note only once Other is picked, and sends it only from there", async () => {
    const { fileReport } = renderSheet({ subject: profile });
    expect(screen.queryByLabelText(/Anything else/u)).toBeNull();
    await userEvent.click(
      screen.getByRole("radio", { name: "Something else" }),
    );
    const note = screen.getByLabelText(/Anything else · optional/u);
    expect(note).toHaveAccessibleDescription(
      expect.stringContaining("One or two lines is plenty.") as string,
    );
    await userEvent.type(note, "an odd one");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => {
      expect(fileReport).toHaveBeenCalledWith({
        data: {
          subjectType: "profile",
          subjectId: "01RAVI",
          reason: "other",
          note: "an odd one",
          alsoBlock: false,
        },
      });
    });
  });

  it("drops a note left under Other once another reason is picked", async () => {
    const { fileReport } = renderSheet({ subject: profile });
    await userEvent.click(
      screen.getByRole("radio", { name: "Something else" }),
    );
    await userEvent.type(screen.getByLabelText(/Anything else/u), "gone");
    await userEvent.click(
      screen.getByRole("radio", { name: "It's an ad, or it's spam" }),
    );
    expect(screen.queryByLabelText(/Anything else/u)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    await waitFor(() => {
      expect(fileReport).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(fileReport).mock.calls[0]?.[0]).toStrictEqual({
      data: {
        subjectType: "profile",
        subjectId: "01RAVI",
        reason: "spam",
        note: undefined,
        alsoBlock: false,
      },
    });
  });

  it("blocks without a report or a reason, after its own confirm", async () => {
    const blockRunner = vi
      .fn<
        (input: {
          data: { userId: string; idempotencyKey: string };
        }) => Promise<void>
      >()
      .mockResolvedValue(undefined);
    const { fileReport, onFiled, onClose } = renderSheet({
      subject: profile,
      blockRunner,
    });
    const link = screen.getByRole("button", {
      name: "Block without reporting",
    });
    expect(link).toHaveAttribute("type", "button");
    // The footer's third action, centred at TYPE.body (R55·214), not the
    // small grey link a report foot uses.
    expect(link).toHaveClass("self-center", "text-body", "text-quiet");
    await userEvent.click(link);
    expect(
      screen.getByRole("heading", { name: "Block @ravi_k?", hidden: true }),
    ).toBeInTheDocument();
    // The confirm's body, in the same words as the sheet's own line
    // under Send and block, "@" and all (R2-FEED-03).
    expect(
      screen.getAllByText(
        "Blocking hides all of @ravi_k's runs from you. They aren't told.",
      ),
    ).toHaveLength(2);
    expect(blockRunner).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Block", hidden: true }),
    );
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(blockRunner).toHaveBeenCalledTimes(1);
    const [sent] = blockRunner.mock.calls.map(([input]) => input.data);
    expect(sent?.userId).toBe("01RAVI");
    // The sheet's own key (law 8b), a ULID as `useIdempotencyKey` mints.
    expect(sent?.idempotencyKey).toMatch(/^[\dA-HJKMNP-TV-Z]{26}$/u);
    expect(onFiled).toHaveBeenCalledTimes(1);
    expect(fileReport).not.toHaveBeenCalled();
  });

  it("says Not blocked and stays when the block fails", async () => {
    const blockRunner = vi.fn(() => Promise.reject(new Error("down")));
    const { onClose } = renderSheet({ subject: profile, blockRunner });
    await userEvent.click(
      screen.getByRole("button", { name: "Block without reporting" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Block", hidden: true }),
    );
    // The confirm's kicker says what is still true (it is also announced).
    const kickers = await screen.findAllByText(/Not blocked/u);
    expect(kickers.length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends one key for every try of a block, and a fresh one once a block lands (#1405)", async () => {
    const blockRunner = vi
      .fn<(input: { data: { idempotencyKey: string } }) => Promise<void>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(undefined);
    renderSheet({ subject: profile, blockRunner });
    const press = async () => {
      await userEvent.click(
        screen.getByRole("button", { name: "Block without reporting" }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Block", hidden: true }),
      );
    };
    await press();
    await screen.findAllByText(/Not blocked/u);
    await press();
    await waitFor(() => {
      expect(blockRunner).toHaveBeenCalledTimes(2);
    });
    await press();
    await waitFor(() => {
      expect(blockRunner).toHaveBeenCalledTimes(3);
    });
    const keys = blockRunner.mock.calls.map(
      ([input]) => input.data.idempotencyKey,
    );
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("offers no block without a block action, somebody to block, or leave to block", () => {
    const blockRunner = vi.fn(() => Promise.resolve());
    const cases: Partial<SheetProps>[] = [
      { subject: profile },
      { subject: { ...profile, authorId: undefined }, blockRunner },
      { subject: profile, blockRunner, canBlock: false },
    ];
    for (const overrides of cases) {
      renderSheet(overrides);
      expect(
        screen.queryByRole("button", { name: "Block without reporting" }),
      ).toBeNull();
      cleanup();
    }
  });
});

describe("ReportSheet on an entry keeps W1", () => {
  it("offers W1's reasons, its legend and what happens next, and no block-only way out", () => {
    renderSheet({ blockRunner: vi.fn(() => Promise.resolve()) });
    const group = screen.getByRole("group", {
      name: "What's wrong with it",
    });
    expect(within(group).getAllByRole("radio")).toHaveLength(
      reportReasons.length,
    );
    expect(screen.getByText("What happens next")).toBeInTheDocument();
    expect(
      document.querySelector('[data-part="report-consequence"]'),
    ).toHaveTextContent(
      "A person reads it within a day. It's hidden from your feed straight away.",
    );
    expect(
      screen.queryByRole("button", { name: "Block without reporting" }),
    ).toBeNull();
  });
});

function refusing(status: "not_found" | "limited") {
  const fileReport: SheetProps["fileReport"] = vi
    .fn<SheetProps["fileReport"]>()
    .mockResolvedValue({ status });
  return renderSheet({ fileReport });
}

describe("when nothing was filed (design 232)", () => {
  it.each([
    [
      "not_found",
      "We couldn't find that to report. It may have been deleted.",
    ] as const,
    [
      "limited",
      "That's 20 reports today. You can report again tomorrow.",
    ] as const,
  ])(
    "says why for %s, keeps the sheet open, and never says it was sent",
    async (status, sentence) => {
      const user = userEvent.setup();
      const { onFiled, onClose } = refusing(status);

      await user.click(screen.getByRole("radio", { name: "Something else" }));
      await user.click(screen.getByRole("button", { name: "Send report" }));

      await waitFor(() => {
        expect(screen.getByText(sentence)).toBeInTheDocument();
      });
      expect(screen.getByText("Not sent")).toBeInTheDocument();
      expect(screen.queryByText("Report sent.")).not.toBeInTheDocument();
      expect(onFiled).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "not_found",
      "We couldn't find that to report. It may have been deleted.",
    ] as const,
    [
      "limited",
      "That's 20 reports today. You can report again tomorrow.",
    ] as const,
  ])(
    "bands %s with no Try again, and says it in the status region (R60·60e)",
    async (status, sentence) => {
      const user = userEvent.setup();
      refusing(status);

      await user.click(screen.getByRole("radio", { name: "Something else" }));
      await user.click(screen.getByRole("button", { name: "Send report" }));

      expect(await screen.findByText(sentence)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Try again", hidden: true }),
      ).toBeNull();
      expect(screen.getByRole("status", { hidden: true })).toHaveTextContent(
        `Not sent. ${sentence}`,
      );
    },
  );

  it("offers Close only once the subject is gone (R60·60e)", async () => {
    const user = userEvent.setup();
    const { onClose } = refusing("not_found");

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByText(
      "We couldn't find that to report. It may have been deleted.",
    );

    // Nothing left to report, so nothing to choose or send.
    expect(screen.queryByRole("radio", { hidden: true })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Send report", hidden: true }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Send and block", hidden: true }),
    ).toBeNull();
    // The sheet's Close, beside the header's ✕, which closes it the same way.
    const closes = screen.getAllByRole("button", {
      name: "Close",
      hidden: true,
    });
    expect(closes).toHaveLength(2);
    const [, close] = closes;
    expect(close).toHaveClass("target", "rounded-pill", "border-hairline");
    if (close !== undefined) await user.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the form for today's limit: the subject is still there", async () => {
    const user = userEvent.setup();
    refusing("limited");

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));
    await screen.findByText(
      "That's 20 reports today. You can report again tomorrow.",
    );

    expect(
      screen.getByRole("button", { name: "Send report", hidden: true }),
    ).toBeInTheDocument();
  });

  it("shows no refusal for a report that was filed", async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(screen.getByText("Report sent.")).toBeInTheDocument();
    });
    expect(screen.queryByText("Not sent")).not.toBeInTheDocument();
  });
});
