import { readFileSync } from "node:fs";

import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  CHALK_PILL,
  ChoiceField,
  ChoiceList,
  FailureBand,
  FormElement,
  FormEnd,
  FormErrorSummary,
  FormFailureBand,
  FormField,
  FormStatus,
  ACTION_PILL,
  ACTION_PRIMARY,
  BAND_PILL,
  BAND_SECONDARY_PILL,
  CHIP,
  ICON_BUTTON,
  INK_PILL,
  INK_PILL_INLINE,
  LIST_PILL,
  PendingLabel,
  QUIET_CANCEL,
  QUIET_PILL,
  SECONDARY_PILL,
  SECONDARY_PILL_INLINE,
  Select,
  SubmitButton,
  TextField,
  ToggleField,
} from "../../src/ui/form";
import { usernameSchema } from "../../src/lib/contracts";
import { DURATION } from "../../src/ui/motion";
import { OutcomeTag } from "../../src/ui/OutcomeTag";
import { describedByFor, useFormSubmit } from "../../src/ui/use-form-submit";
import type { FieldErrors } from "../../src/ui/use-form-submit";
import { drawnText } from "../modules/spoken-text";

/**
 * The Forms & failure contract, driven rather than rendered.
 *
 * `test/ui/form.test.tsx` renders these primitives to a string in the
 * workers pool, which is first paint and nothing after it. Every rule the
 * contract actually turns on — that the submit button is never `disabled`,
 * that a second click cannot start a second submit, that a field error
 * clears on input and not on blur, that nothing in the failure path
 * animates — is a statement about the DOM *after* an interaction, and had
 * no test that could reach it.
 *
 * These run in jsdom (the `ui` project in vitest.config.ts) for that
 * reason, and drive the real `useFormSubmit` rather than a stand-in: the
 * contract lives in the hook, so a fake would be testing this file.
 */

const schema = z.object({
  name: z.string().min(1, "Give it a name."),
  brand: z.string().min(1, "Which brand?"),
});

function Harness({
  action,
  onSuccess,
  refusal,
  withLabels = true,
  successMessage = "Saved.",
}: Readonly<{
  action: (values: z.output<typeof schema>) => Promise<unknown>;
  successMessage?: string | ((result: unknown) => string);
  onSuccess?: (() => void) | undefined;
  refusal?:
    | {
        matches: (result: unknown) => boolean;
        answer: (result: unknown) => void;
      }
    | undefined;
  /**
   * `labels` is optional on the hook; without it a row is named by its key.
   */
  withLabels?: boolean;
}>) {
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const form = useFormSubmit({
    schema,
    action,
    successMessage,
    ...(withLabels && { labels: { name: "Name", brand: "Brand" } }),
    ...(onSuccess !== undefined && { onSuccess }),
    ...(refusal !== undefined && { refusal }),
  });

  return (
    <form
      ref={form.formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ name, brand });
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />
      <TextField
        name="name"
        label="Name"
        value={name}
        onChange={setName}
        field={form.field}
        error={form.fieldErrors.name}
        hint="As it appears on the label."
      />
      <TextField
        name="brand"
        label="Brand"
        value={brand}
        onChange={setBrand}
        field={form.field}
        error={form.fieldErrors.brand}
      />
      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton label="Save" pendingLabel="Saving" pending={form.pending} />
    </form>
  );
}

function deferred<T>() {
  return Promise.withResolvers<T>();
}

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Name"), "Houdini");
  await user.type(screen.getByLabelText("Brand"), "Patagonia");
}

/**
 * Waits for a two-error save to land on the summary. The hook moves focus
 * one `DURATION.instant` after it marks the fields, so on a loaded machine
 * a click or keys sent before then lose focus to the summary part-way
 * (#1396). Act only after it has landed, as a person would.
 */
async function summaryFocused() {
  const heading = await screen.findByText("Nothing saved");
  await waitFor(() => {
    expect(heading.parentElement).toHaveFocus();
  });
}

/**
 * Rejects with `reason` exactly as given, never wrapped in an Error.
 *
 * `throw reason` rather than `Promise.reject(reason)`: `reason` stays typed
 * `unknown` at the throw site, which `only-throw-error` allows by default —
 * `prefer-promise-reject-errors` does not extend the same allowance to
 * `Promise.reject`, and wrapping in an Error would misrepresent what these
 * tests are proving (below).
 *
 * Not `async`: the function never reaches a `return`, so its real type is
 * `never` — a synchronous throw during `action(pre.data)`'s evaluation
 * lands in `submit`'s own `try/catch` exactly as an awaited rejection
 * would, and `never` is assignable wherever the harness expects
 * `Promise<unknown>`. Marking it `async` bought nothing but an
 * `require-await` violation.
 */
function rejectWith(reason: unknown): never {
  throw reason;
}

/**
 * A rejection from a server function has crossed a structured clone, so
 * it is a plain object with no prototype — `instanceof ZodError` is
 * false for a real one. The hook therefore *parses* what came back
 * rather than casting it, and these are the cases that parse decides.
 *
 * Getting it wrong in either direction is silent: a real field error
 * classified as a server failure marks the button instead of the field,
 * and a malformed payload treated as issues marks fields that may not
 * exist while claiming the fix is inside the form.
 */
async function submitAndReject(reason: unknown) {
  const user = userEvent.setup();
  render(<Harness action={() => rejectWith(reason)} />);
  await fillValid(user);
  await user.click(screen.getByRole("button", { name: /save/i }));
}

describe("FormElement", () => {
  it("prevents the browser's own submit, so only the handler runs", () => {
    // `noValidate` plus this is what keeps the browser's unstyled bubble
    // validation from pre-empting the schema, and from reloading the page.
    const onSubmit = vi.fn();
    const formRef = createRef<HTMLFormElement>();
    const form = {
      formRef,
      status: "",
      summaryRows: [],
      focusField: vi.fn(),
      summaryRef: createRef<HTMLDivElement>(),
    };
    render(
      <FormElement form={form} dataPart="test" onSubmit={onSubmit}>
        <button type="submit">Go</button>
      </FormElement>,
    );
    const element = formRef.current;
    if (element === null) throw new Error("the form's ref was not attached");
    expect(element).toHaveAttribute("data-part", "test");
    const isNotCancelled = fireEvent.submit(element);
    expect(isNotCancelled).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("the submit button is never disabled", () => {
  it("marks itself busy with aria, and keeps focus and its accessible name", async () => {
    // §5, the one most easily lost in a port: `disabled` drops focus and
    // stops announcing, so a screen reader user loses their place at the
    // exact moment the app has something to say.
    const user = userEvent.setup();
    const pending = deferred<undefined>();
    render(<Harness action={() => pending.promise} />);

    await fillValid(user);
    const button = screen.getByRole("button", { name: /save/i });
    await user.click(button);

    await waitFor(() => {
      expect(button).toHaveAttribute("aria-busy", "true");
    });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    // Still reachable, still named — the two things `disabled` takes away.
    expect(button).toHaveFocus();
    // Pink is action, and the submit button is the action. The cursor is
    // the visual half of aria-disabled: it must stop inviting a click.
    expect(button).toHaveClass("bg-action");
    // Text on pink is the fixed ink, not the ground-relative role: on the
    // Desk's ink ground `text-ink` is chalk, chalk on pink (R-173).
    expect(button).toHaveClass("text-accent-ink");
    expect(button).not.toHaveClass("text-ink");
    expect(button).toHaveClass("cursor-default");
    expect(button).not.toHaveClass("cursor-pointer");

    pending.resolve(undefined);
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-busy");
    });
  });
});

describe("the double-submit guard", () => {
  it("starts one submit however many times the button is clicked", async () => {
    // Law 8b's client half. The guard is a ref in the handler, not the
    // button's disabled state, and this is the only place that can tell.
    const user = userEvent.setup();
    const pending = deferred<undefined>();
    const action = vi.fn(() => pending.promise);
    render(<Harness action={action} />);

    await fillValid(user);
    const button = screen.getByRole("button", { name: /save/i });
    await user.click(button);
    await user.click(button);
    await user.click(button);

    expect(action).toHaveBeenCalledTimes(1);

    pending.resolve(undefined);
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-busy");
    });
  });

  it("accepts a second submit once the first has finished", async () => {
    // The guard is per-submission, not a latch: a user who fixes something
    // and submits again must not be silently ignored.
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.resolve());
    render(<Harness action={action} />);

    await fillValid(user);
    const button = screen.getByRole("button", { name: /save/i });
    await user.click(button);
    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(1);
    });
    // Finished is at rest: the form stays pending through the announce
    // grace and `onSuccess` (#1254), and a press before then is dropped.
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-busy");
    });
    await user.click(button);

    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(2);
    });
  });
});

describe("a field error is announced, then focused", () => {
  it("focuses the one bad field and describes it, without calling the action", async () => {
    const user = userEvent.setup();
    const action = vi.fn(() => Promise.resolve());
    render(<Harness action={action} />);

    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));

    // Announce, then move: the live region carries the sentence, and the
    // field is described by its message rather than reddened.
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Nothing saved. One field needs a fix.",
    );
    const name = screen.getByLabelText("Name");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Give it a name.");
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    expect(action).not.toHaveBeenCalled();
  });

  it("summarises two or more, and focuses the summary instead", async () => {
    // A summary listing one row is a step between the user and the fix, so
    // it only appears at two.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Nothing saved. 2 fields need a fix.",
    );
    const summary = screen.getByText("Nothing saved").parentElement;
    await waitFor(() => {
      expect(summary).toHaveFocus();
    });
    expect(screen.getByRole("button", { name: /Name/ })).toBeVisible();
  });

  it("clears on input, not on blur, and does not re-validate while typing", async () => {
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    // One error, so focus lands on the field itself — leaving both empty
    // focuses the summary instead, and then nothing ever blurs the field
    // and this test passes without testing anything.
    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));
    const name = await screen.findByLabelText("Name");
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    expect(name).toHaveAttribute("aria-invalid", "true");

    // Blur alone leaves it marked — the error is not re-evaluated on every
    // exit from the field.
    await user.tab();
    expect(name).not.toHaveFocus();
    expect(name).toHaveAttribute("aria-invalid", "true");

    await user.type(name, "H");
    expect(name).not.toHaveAttribute("aria-invalid");
  });
});

describe("the mark, the message and the hint", () => {
  it("marks by border weight and a band, never by hue alone", async () => {
    // Pink is action in this palette and never failure. The signal is a
    // 1px rule going to 2px ink plus a hi-viz band — so the assertion is
    // on the marked state, not on a colour.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    const box = () => screen.getByLabelText("Name").parentElement;
    expect(box).not.toBeNull();
    expect(box()).not.toHaveAttribute("data-invalid");
    // Weight is the signal: a 1px rule at rest, 2px ink when marked, and
    // the box does not grow. Asserted because "marked, not reddened" is the
    // rule most easily lost in a port, and because pink is action in this
    // palette and never failure.
    //
    // The second pixel is an inset ring rather than a heavier border: a
    // ring is a box-shadow and takes no space, so the padding stays on the
    // 4px grid on both sides instead of being compensated by 1px, which
    // SPACE has no step for.
    expect(box()).toHaveClass("border");
    expect(box()).toHaveClass("border-hairline");
    expect(box()).not.toHaveClass("inset-ring-1");
    // No vertical padding: `min-h-field` is the height, and a control
    // fills it (plan 161, step 6).
    expect(box()).toHaveClass("px-4", "min-h-field");
    expect(box()).not.toHaveClass("py-3");

    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(box()).toHaveAttribute("data-invalid", "true");
    });
    expect(box()).toHaveClass("inset-ring-1", "inset-ring-ink", "border-ink");
    // The padding is the same on both sides, which is the no-growth half.
    // No vertical padding: `min-h-field` is the height, and a control
    // fills it (plan 161, step 6).
    expect(box()).toHaveClass("px-4", "min-h-field");
    expect(box()).not.toHaveClass("py-3");
    expect(screen.getByText("Give it a name.")).toBeVisible();
  });

  it("draws the box at Form Contract 02b's 50 tall, 16px type and radius 10, marked or not", async () => {
    // Round 28 put all three in tokens.js (HEIGHT.field, TYPE.field,
    // RADIUS.field). Before it the box drew `min-h-12`, 48, which never
    // bound, and `text-body`'s 15px reached the input through inheritance.
    // The type sits on the box so the control inherits it, and so does
    // its placeholder.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);
    const box = () => screen.getByLabelText("Name").parentElement;
    const contract = ["min-h-field", "text-field", "rounded-field"];

    expect(box()).toHaveClass(...contract);
    expect(box()).not.toHaveClass("min-h-12");

    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => {
      expect(box()).toHaveAttribute("data-invalid", "true");
    });
    expect(box()).toHaveClass(...contract);
  });

  it("drops the hint while the field is invalid, and brings it back", async () => {
    // The hint and the message never sit together: two sentences under one
    // control is one too many, and the message is the one that matters.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    expect(screen.getByText("As it appears on the label.")).toBeVisible();
    // Heard with the field, not only seen under it (M6) — and a field
    // with no hint and no message points at nothing.
    const name = () => screen.getByLabelText("Name");
    expect(name()).toHaveAccessibleDescription("As it appears on the label.");
    expect(screen.getByLabelText("Brand")).not.toHaveAttribute(
      "aria-describedby",
    );

    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByText("Give it a name.")).toBeVisible();
    });
    expect(screen.queryByText("As it appears on the label.")).toBeNull();
    // The description follows: the message, never a hint no longer drawn.
    expect(name()).toHaveAttribute("aria-describedby", `${name().id}-message`);
    expect(name()).toHaveAccessibleDescription("Give it a name.");

    await user.type(name(), "Houdini");
    expect(screen.getByText("As it appears on the label.")).toBeVisible();
    expect(name()).toHaveAccessibleDescription("As it appears on the label.");
  });
});

describe("a button beside a field sits in the box's row", () => {
  // The alignment rule: a button right of a field shares the *box's* row,
  // with the label above both, and the row stretches both to one height.
  // Beside the whole field it had to guess the label's height — `mt-6`
  // against a real 32px — so Find sat 8px high and 1.5px short. happy-dom
  // has no layout, so what is pinned is the structure that makes the
  // edges meet: same row as the box, stretched, label outside it.
  it("puts the action and the box in one stretched row, under the label", () => {
    render(
      <TextField
        name="city"
        label="Your city"
        value=""
        onChange={vi.fn()}
        field={() => ({
          name: "city",
          readOnly: false,
          "aria-invalid": undefined,
          "aria-describedby": undefined,
          onInput: vi.fn(),
        })}
        hint="Add the state."
        action={<button type="button">Find</button>}
      />,
    );

    const input = screen.getByLabelText("Your city");
    const box = input.parentElement;
    const row = box?.parentElement?.parentElement;
    const find = screen.getByRole("button", { name: "Find" });
    expect(box).toHaveClass("field-box");
    expect(row).toHaveAttribute("data-part", "field-row");
    expect(row).toHaveClass("flex", "items-stretch");
    // The box's cell is a grid, so the box stretches with the row too —
    // whichever of the two is taller sets the height for both.
    expect(box?.parentElement).toHaveClass("grid", "flex-1");
    expect(find.parentElement).toBe(row);
    // The label and the hint are outside the row: above it and under it.
    const label = screen.getByText("Your city").closest("label");
    expect(row).not.toContainElement(label);
    expect(row).not.toContainElement(screen.getByText("Add the state."));
  });

  it("draws no row at all without an action", () => {
    render(
      <FormField name="plain" label="Plain">
        <input id="plain" />
      </FormField>,
    );
    const box = screen.getByLabelText("Plain").parentElement;
    expect(box).toHaveClass("field-box");
    expect(document.querySelector('[data-part="field-row"]')).toBeNull();
    expect(box?.parentElement).not.toHaveClass("grid");
  });
});

describe("the summary is a set of controls, not a list of links", () => {
  it("moves focus to the field a row names", async () => {
    // A form is not a document: the target is a control, not a location,
    // so the rows are buttons and pressing one lands in the field.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    await user.click(screen.getByRole("button", { name: /save/i }));
    await summaryFocused();
    const row = screen.getByRole("button", { name: /Brand/ });

    await user.click(row);

    await waitFor(() => {
      expect(screen.getByLabelText("Brand")).toHaveFocus();
    });
  });
});

describe("the pending state swaps the label, and keeps the box the same size", () => {
  it("shows the pending label and hides the resting one", async () => {
    // Both labels are stacked in one grid cell and swapped by visibility,
    // so the button cannot change width mid-submit. `toBeVisible` reads
    // the visibility style, which is the mechanism.
    const user = userEvent.setup();
    const pending = deferred<undefined>();
    render(<Harness action={() => pending.promise} />);

    await fillValid(user);
    expect(screen.getByText("Save")).toBeVisible();
    expect(screen.getByText("Saving")).not.toBeVisible();

    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByText("Saving")).toBeVisible();
    });
    expect(screen.getByText("Save")).not.toBeVisible();

    pending.resolve(undefined);
    await waitFor(() => {
      expect(screen.getByText("Save")).toBeVisible();
    });
  });
});

describe("the details that go missing silently", () => {
  it("gives a field with no hint nothing to say, rather than an empty line", () => {
    const { container } = render(
      <FormField name="solo" label="Solo">
        <input id="solo" name="solo" />
      </FormField>,
    );
    // Not just "no text" — no *element*. An empty <span> renders nothing
    // and still takes a line's worth of gap in a flex column, which is how
    // a field with no hint ends up taller than its neighbours. So the
    // assertion is on the column's own children — the label and the box,
    // and neither a hint nor a message — rather than on a span count,
    // which the label's own <Mono> now makes non-zero either way.
    expect(container.firstElementChild?.children).toHaveLength(2);
    expect(container.querySelector("#solo-message")).toBeNull();
    expect(container.firstElementChild).toHaveTextContent(/^Solo$/);
  });

  it("renders the hint as one element, and the message replaces it", async () => {
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    // The field's own children, not the form's: the submit button stacks
    // two spans of its own and would swamp the count.
    const messages = () =>
      screen
        .getByLabelText("Name")
        .closest("div")
        ?.parentElement?.querySelectorAll(":scope > span") ?? [];

    expect(messages()).toHaveLength(1);

    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByText("Give it a name.")).toBeVisible();
    });
    // Still one: the message took the hint's place rather than joining it.
    expect(messages()).toHaveLength(1);
  });

  it("defaults a text field to type=text", () => {
    render(
      <TextField
        name="plain"
        label="Plain"
        value=""
        onChange={() => {
          // uncontrolled for this assertion
        }}
        field={(name) => ({
          name,
          readOnly: false,
          "aria-invalid": undefined,
          "aria-describedby": undefined,
          onInput: () => {
            // nothing to clear: this field has no error state
          },
        })}
      />,
    );
    // The default is what almost every field uses, so a wrong one would be
    // wrong nearly everywhere and look right in every snapshot.
    expect(screen.getByLabelText("Plain")).toHaveAttribute("type", "text");
  });

  it("makes the summary focusable by script but not by tab", async () => {
    // `tabIndex={-1}` — focus lands there when the form sends it, and a
    // keyboard user tabbing through the form never has to pass a heading.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    await user.click(screen.getByRole("button", { name: /save/i }));
    const heading = await screen.findByText("Nothing saved");
    const summary = heading.parentElement;
    await waitFor(() => {
      expect(summary).toHaveFocus();
    });
    expect(summary).toHaveAttribute("tabindex", "-1");

    // Tab moves on to the rows rather than back into the container.
    await user.tab();
    expect(summary).not.toHaveFocus();
  });

  it("carries no aria-disabled at rest", async () => {
    // `pending || undefined`, not `pending`: React renders
    // `aria-disabled="false"` for the boolean, and a button that announces
    // itself as not-disabled on every render is noise.
    const user = userEvent.setup();
    const pending = deferred<undefined>();
    render(<Harness action={() => pending.promise} />);

    const button = screen.getByRole("button", { name: /save/i });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAttribute("aria-busy");
    expect(button).toHaveClass("cursor-pointer");

    await fillValid(user);
    await user.click(button);
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-disabled", "true");
    });

    pending.resolve(undefined);
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-disabled");
    });
  });
});

describe("FailureBand's other endings", () => {
  it("ends in what it is given instead of Try again where pressing again cannot fix it, under the name its board gives it", () => {
    render(
      <FailureBand
        part="control-failure"
        state="refused"
        kicker="Not let in"
        message="That code is spent."
      >
        <button type="button">Request access</button>
      </FailureBand>,
    );
    const band = screen.getByText("Not let in").parentElement;
    expect(band).toHaveAttribute("data-part", "control-failure");
    expect(band).toHaveAttribute("data-state", "refused");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(band?.lastElementChild).toBe(
      screen.getByRole("button", { name: "Request access" }),
    );
  });

  it("is round 22's failed failure-band, ending in Try again, by default", async () => {
    const onRetry = vi.fn();
    render(
      <FailureBand
        kicker="Not marked"
        message="We had a problem on our end."
        onRetry={onRetry}
      />,
    );
    const band = screen.getByText("Not marked").parentElement;
    expect(band).toHaveAttribute("data-part", "failure-band");
    expect(band).toHaveAttribute("data-state", "failed");
    expect(band).toHaveClass("border", "border-ink");
    // A filled action button is a pill (RADIUS_RULES; #632 A-07); only the
    // product-flow primary is not (R54·167.3).
    expect(screen.getByRole("button", { name: "Try again" })).toHaveClass(
      "target",
      ...BAND_PILL.split(" "),
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("the failure band", () => {
  it("says nothing was saved, moves focus to retry, and retries the same values", async () => {
    const user = userEvent.setup();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("network went away"))
      .mockResolvedValueOnce(undefined);
    render(<Harness action={action} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    const retry = await screen.findByRole("button", { name: /try again/i });
    await waitFor(() => {
      expect(retry).toHaveFocus();
    });
    expect(screen.getByRole("status")).toHaveTextContent(/^Nothing saved\./);
    // The band itself opens with the form's kicker — the same block a
    // control's failure uses, with the form's first word.
    const band = retry.closest("[data-part='failure-band']");
    expect(band).toHaveAttribute("data-state", "failed");
    expect(band?.firstElementChild).toHaveTextContent("Nothing saved");

    await user.click(retry);
    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(2);
    });
    // The same values, not an empty resubmit.
    expect(action.mock.calls[1]?.[0]).toStrictEqual(action.mock.calls[0]?.[0]);
  });

  it("carries no animation — the failure path is deliberately static", async () => {
    // The Motion Doctrine's NEVER list: "offline / error: nothing,
    // deliberately static". A shake is a spring wearing a costume.
    const user = userEvent.setup();
    render(
      <Harness action={() => Promise.reject(new Error("network went away"))} />,
    );

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    const retry = await screen.findByRole("button", { name: /try again/i });
    const band = retry.parentElement;
    const classes = band?.className ?? "";
    expect(classes).not.toMatch(/animate-|transition|breathe|motion-/);
  });
});

describe("announce, then move (R-44)", () => {
  it("has filled the live region before onSuccess runs", async () => {
    /**
     * The rule is *announce, then move*, and every form in the app that
     * navigates on success was breaking it: `onSuccess` typically calls
     * `navigate`, which unmounts this `role="status"` region — so the
     * success sentence was set and destroyed without a commit in between
     * and no screen reader could ever read it.
     *
     * Asserting "it was announced" from outside is impossible once the
     * region is gone, so this reads the region *at the moment `onSuccess`
     * runs*, which is exactly the ordering under test. Before the fix this
     * is the empty string.
     *
     * The failure path already did it correctly — it sets the status and
     * defers its focus move — so the fix is to give success the same
     * grace rather than invent one.
     */
    const user = userEvent.setup();
    // A flag as well as the value: "onSuccess has not run yet" and "it ran
    // and the region was empty" are the two outcomes under test, and one
    // variable cannot tell them apart.
    let didRun = false;
    let statusWhenSuccessRan = "";
    render(
      <Harness
        action={() => Promise.resolve(undefined)}
        onSuccess={() => {
          didRun = true;
          statusWhenSuccessRan = screen.getByRole("status").textContent;
        }}
      />,
    );

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(didRun).toBe(true);
    });
    expect(statusWhenSuccessRan).toBe("Saved.");
  });
});

describe("a success sentence read from the answer", () => {
  it("says what the action answered", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        action={() => Promise.resolve(3)}
        successMessage={(result) => `Saved ${String(result)}.`}
      />,
    );

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/^Saved 3\.$/u);
    });
  });
});

describe("what counts as field errors coming back from a server function", () => {
  it("marks the field an issue names", async () => {
    await submitAndReject({
      issues: [{ path: ["brand"], message: "We do not stock that one." }],
    });

    expect(await screen.findByText("We do not stock that one.")).toBeVisible();
    expect(screen.getByLabelText("Brand")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("marks the field with a sentence as long as the wire carries", async () => {
    const longest = "m".repeat(2000);
    await submitAndReject({ issues: [{ path: ["brand"], message: longest }] });

    expect(await screen.findByText(longest)).toBeVisible();
    expect(screen.getByLabelText("Brand")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  // A nested path's key (`items.0.flag`) is pinned with the fields it
  // names drawn, in `undrawn-field.dom.test.tsx`: a key with no control on
  // screen is the band's since #1463.

  it("keeps the first message per field, never a stack", async () => {
    await submitAndReject({
      issues: [
        { path: ["brand"], message: "First." },
        { path: ["brand"], message: "Second." },
      ],
    });

    expect(await screen.findByText("First.")).toBeVisible();
    expect(screen.queryByText("Second.")).toBeNull();
    // One field, not two — the count is what the announcement reads from.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing saved. One field needs a fix.",
    );
  });

  it("ignores an issue that names no field", async () => {
    // An empty path cannot mark anything, so it must not be counted as a
    // field error either — otherwise the form announces a fix that is
    // nowhere on screen.
    await submitAndReject({
      issues: [
        { path: [], message: "Nowhere." },
        { path: ["name"], message: "Somewhere." },
      ],
    });

    expect(await screen.findByText("Somewhere.")).toBeVisible();
    expect(screen.queryByText("Nowhere.")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing saved. One field needs a fix.",
    );
  });

  it.each([
    ["a string", "went wrong"],
    ["a plain Error", new Error("500")],
    ["an object with no issues at all", { message: "500" }],
    ["issues that are not issues", { issues: [{ nope: true }] }],
    ["issues that are not even a list", { issues: "lots" }],
    [
      "an issue whose sentence is longer than the wire carries",
      { issues: [{ path: ["brand"], message: "m".repeat(2001) }] },
    ],
    [
      "an issue whose key is longer than the wire carries",
      { issues: [{ path: ["k".repeat(201)], message: "Not that." }] },
    ],
    [
      "an issue whose path is deeper than the wire carries",
      {
        issues: [
          {
            path: Array.from({ length: 33 }, () => "brand"),
            message: "Not that.",
          },
        ],
      },
    ],
    [
      "more issues than the wire carries",
      {
        issues: Array.from({ length: 1001 }, () => ({
          path: ["brand"],
          message: "Not that.",
        })),
      },
    ],
  ])(
    "treats %s as a form failure, not as field errors",
    async (_label, reason) => {
      await submitAndReject(reason);

      // The button, not the fields: nothing was saved and the fix is not
      // inside the form.
      expect(
        await screen.findByRole("button", { name: /try again/i }),
      ).toBeVisible();
      expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
      expect(screen.getByLabelText("Brand")).not.toHaveAttribute(
        "aria-invalid",
      );
    },
  );

  it("clears a failure band when the next attempt comes back with field errors", async () => {
    // `setFailure(undefined)` inside `land`. Without it the band from a
    // dropped connection outlives the retry, so the screen says the
    // connection failed while pointing at a field to fix.
    const user = userEvent.setup();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("500"))
      .mockRejectedValueOnce({
        issues: [{ path: ["brand"], message: "Not that one." }],
      });
    render(<Harness action={action} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    const retry = await screen.findByRole("button", { name: /try again/i });

    await user.click(retry);

    expect(await screen.findByText("Not that one.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
  });
});

describe("the live region starts empty", () => {
  it("says nothing before a submit resolves", () => {
    // Permanently mounted and empty until an outcome. Seeded with any text
    // it would announce on arrival, and `sr-only` means nobody who could
    // report it would ever see it.
    render(<Harness action={() => Promise.resolve(undefined)} />);

    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});

/**
The server's "no" that a screen answers itself, as `refusal` matches it.
*/
const REFUSED = { status: "limited" } as const;

/**
Longer than the hook's announce-then-move grace: whatever a success would do has had its chance.
*/
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    globalThis.setTimeout(resolve, DURATION.instant * 3);
  });
}

describe("a refusal is neither a success nor a failure (seam 7)", () => {
  it("hands the answer to the screen, announces nothing, runs no onSuccess, and draws no band", async () => {
    const user = userEvent.setup();
    const answer = vi.fn();
    const onSuccess = vi.fn();
    render(
      <Harness
        action={() => Promise.resolve(REFUSED)}
        onSuccess={onSuccess}
        refusal={{ matches: (result) => result === REFUSED, answer }}
      />,
    );

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(answer).toHaveBeenCalledWith(REFUSED);
    });
    await settle();
    expect(answer).toHaveBeenCalledOnce();
    // Nothing was saved, so "Saved." is never said; nothing failed, so
    // there is no band and no "Nothing saved." either.
    expect(screen.getByRole("status").textContent).toBe("");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    // And it comes to rest with what was typed, ready to send again.
    expect(screen.getByRole("button", { name: /save/i })).not.toHaveAttribute(
      "aria-busy",
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Houdini");
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("readonly");
  });

  it("can be sent again once refused", async () => {
    const user = userEvent.setup();
    const answer = vi.fn();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockResolvedValueOnce(REFUSED)
      .mockResolvedValueOnce(undefined);
    render(
      <Harness
        action={action}
        refusal={{ matches: (result) => result === REFUSED, answer }}
      />,
    );

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => {
      expect(answer).toHaveBeenCalledOnce();
    });
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    });
    expect(action).toHaveBeenCalledTimes(2);
    expect(answer).toHaveBeenCalledOnce();
  });

  it("lets an answer it does not match through as the success it is", async () => {
    const user = userEvent.setup();
    const answer = vi.fn();
    const onSuccess = vi.fn();
    render(
      <Harness
        action={() => Promise.resolve({ status: "filed" })}
        onSuccess={onSuccess}
        refusal={{ matches: (result) => result === REFUSED, answer }}
      />,
    );

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalledOnce();
    });
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    expect(answer).not.toHaveBeenCalled();
  });
});

describe("the state a submit leaves behind", () => {
  it("treats issues that name no field as a form failure", async () => {
    // They cannot mark anything, so calling them field errors announced
    // "Nothing saved. 0 fields need a fix." — a sentence pointing at a fix
    // that is nowhere on screen. Nothing was saved and the fix is not
    // inside the form, which is the definition of a form failure.
    await submitAndReject({ issues: [{ path: [], message: "Nowhere." }] });

    expect(
      await screen.findByRole("button", { name: /try again/i }),
    ).toBeVisible();
    expect(screen.getByRole("status")).not.toHaveTextContent("0 fields");
  });

  it("treats issues that name no field as a form failure on a form with no labels too", async () => {
    // A form that passes no `labels` keeps every issue it is given
    // (#1463), so only the empty path's own check keeps "Nowhere." from
    // being a field error named "".
    const user = userEvent.setup();
    render(
      <Harness
        withLabels={false}
        action={() =>
          rejectWith({ issues: [{ path: [], message: "Nowhere." }] })
        }
      />,
    );
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(
      await screen.findByRole("button", { name: /try again/i }),
    ).toBeVisible();
    expect(screen.getByRole("status")).not.toHaveTextContent(/fields? needs?/u);
  });

  it("clears the band when a later attempt succeeds", async () => {
    // `setFailure(undefined)` on entry to a submit. Without it the band
    // from the dropped connection is still on screen after the retry that
    // worked.
    const user = userEvent.setup();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("500"))
      .mockResolvedValueOnce(undefined);
    render(<Harness action={action} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    await user.click(await screen.findByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    });
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    // And it came to rest: a form left pending after a success is a button
    // that says it is still saving something already saved. Once the
    // announce grace is over, since it stays pending through it (#1254).
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /save/i })).not.toHaveAttribute(
        "aria-busy",
      );
    });
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("readonly");
  });

  it("succeeds cleanly for a form that passes no onSuccess at all", async () => {
    // `onSuccess?.()` — the option is optional, and most forms that stay
    // put do not pass one. Calling it unconditionally throws a TypeError,
    // which this hook classifies as a dropped connection: the save landed
    // and the screen would say the network failed.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve(undefined)} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    });
    // Then let it settle and assert the sentence is *still* the success
    // one. A `waitFor` on "the band is absent" would pass on its first
    // poll — the band arrives a tick later, so a negative assertion cannot
    // wait for something that has not happened yet.
    // Longer than the hook's own announce-then-move grace, so the throw
    // this is ruling out has had its chance to happen. Shorter and the
    // assertion lands before the failure it is looking for.
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, DURATION.instant * 3);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
  });

  it("empties the live region while the next attempt is in flight", async () => {
    // `setStatus("")` on entry. Left holding the previous outcome, the
    // region would still be claiming the last failure while the retry is
    // running — and a region whose text does not change announces nothing
    // when the new outcome finally matches it.
    const user = userEvent.setup();
    const second = Promise.withResolvers<undefined>();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("500"))
      .mockImplementationOnce(() => second.promise);
    render(<Harness action={action} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(screen.getByRole("status")).toHaveTextContent(/^Nothing saved\./);

    await user.click(retry);

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("");
    });
    second.resolve(undefined);
  });

  it("clears field marks once the values are accepted", async () => {
    // `setFieldErrors({})` on success. A field left marked after the save
    // worked says the value is wrong while it is sitting in the database.
    const user = userEvent.setup();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockRejectedValueOnce({
        issues: [{ path: ["brand"], message: "Not that one." }],
      })
      .mockResolvedValueOnce(undefined);
    render(<Harness action={action} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    await screen.findByText("Not that one.");

    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    });
    expect(screen.getByLabelText("Brand")).not.toHaveAttribute("aria-invalid");
  });

  it("never marks a field for a failure that is not the field's fault", async () => {
    // The contract's own table: a form failure marks the button and *no*
    // field. A mark left over from an earlier field error would say the
    // fix is inside the form when nothing was saved at all.
    const user = userEvent.setup();
    const action = vi
      .fn<(values: z.output<typeof schema>) => Promise<unknown>>()
      .mockRejectedValueOnce({
        issues: [{ path: ["brand"], message: "Not that one." }],
      })
      .mockRejectedValueOnce(new Error("500"));
    render(<Harness action={action} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    await screen.findByText("Not that one.");

    await user.click(screen.getByRole("button", { name: /save/i }));

    await screen.findByRole("button", { name: /try again/i });
    expect(screen.getByLabelText("Brand")).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Not that one.")).toBeNull();
  });

  it("comes back to rest after a failure, not just after a success", async () => {
    // The `finally`. A form stuck pending is a button that says it is
    // still working and a set of inputs that stay readOnly.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.reject(new Error("500"))} />);

    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));

    await screen.findByRole("button", { name: /try again/i });
    const save = screen.getByRole("button", { name: /save/i });
    expect(save).not.toHaveAttribute("aria-busy");
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("readonly");
  });

  it("lets a corrected form through after the pre-check refused it", async () => {
    // The guard is released on the pre-check path too. Held, the form
    // would refuse every submit after the first invalid one — for the rest
    // of the page's life.
    const user = userEvent.setup();
    const action = vi.fn<(values: z.output<typeof schema>) => Promise<unknown>>(
      () => Promise.resolve(undefined),
    );
    render(<Harness action={action} />);

    // Brand missing: the pre-check refuses it without calling the action.
    await user.type(screen.getByLabelText("Name"), "Houdini");
    await user.click(screen.getByRole("button", { name: /save/i }));
    await screen.findByText("Which brand?");
    expect(action).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Brand"), "Patagonia");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(1);
    });
  });

  it("clears only the field being typed in, not the other one", async () => {
    // `filter(([key]) => key !== name)`. Clearing everything would wipe a
    // mark the user has not looked at yet; clearing nothing would leave a
    // message under a field they have just fixed.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve(undefined)} />);

    await user.click(screen.getByRole("button", { name: /save/i }));
    await screen.findByText("Give it a name.");
    expect(screen.getByText("Which brand?")).toBeVisible();
    await summaryFocused();

    await user.type(screen.getByLabelText("Name"), "H");

    await waitFor(() => {
      expect(screen.queryByText("Give it a name.")).toBeNull();
    });
    expect(screen.getByText("Which brand?")).toBeVisible();
  });

  it("describes an invalid field and leaves a valid one undescribed", async () => {
    // `aria-describedby` is how the message reaches a screen reader at
    // all, since the message itself is deliberately not a live region.
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve(undefined)} />);

    await user.type(screen.getByLabelText("Name"), "Houdini");
    await user.click(screen.getByRole("button", { name: /save/i }));

    const message = await screen.findByText("Which brand?");
    // The message is named after the control's own id, not its `name`, so
    // the pointer and the message agree per instance (R-165).
    const brand = screen.getByLabelText("Brand");
    expect(message).toHaveAttribute("id", `${brand.id}-message`);
    expect(brand).toHaveAttribute("aria-describedby", message.id);
    // A valid field is described by its hint, and only that (M6).
    const name = screen.getByLabelText("Name");
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(name).toHaveAttribute("aria-describedby", `${name.id}-hint`);
    expect(name).toHaveAccessibleDescription("As it appears on the label.");
  });
});

describe("describedByFor: the hint or the message, then the rest", () => {
  // M6. A control is described by whichever of its two sentences
  // `FieldShell` is drawing — never both, never one that is not there —
  // and then by whatever `field()` or a caller already named.
  const HINT = { hint: "One line." };
  const FAILING = { hint: "One line.", error: "Too long." };

  it("names the hint while it shows, and the message once it fails", () => {
    expect(describedByFor("note", HINT)).toBe("note-hint");
    expect(describedByFor("note", FAILING)).toBe("note-message");
    expect(describedByFor("note", { error: "Too long." })).toBe("note-message");
    expect(describedByFor("note", {})).toBeUndefined();
  });

  it("keeps a caller's ids after its own, and says the message once", () => {
    expect(describedByFor("note", HINT, "note-counter")).toBe(
      "note-hint note-counter",
    );
    // `field()` already names the message; it is not named twice.
    expect(describedByFor("note", FAILING, "note-message note-counter")).toBe(
      "note-message note-counter",
    );
    expect(describedByFor("note", {}, "note-counter")).toBe("note-counter");
    // An empty answer from `field()` is no id at all.
    expect(describedByFor("note", {}, "")).toBeUndefined();
  });

  it("joins a raw TextField's own description to its hint", () => {
    render(
      <TextField
        name="note"
        label="Note"
        value=""
        onChange={vi.fn()}
        field={(name) => ({
          name,
          readOnly: false,
          "aria-invalid": undefined,
          "aria-describedby": "elsewhere",
          onInput: vi.fn(),
        })}
        hint="One line."
      />,
    );
    const note = screen.getByLabelText("Note");
    expect(note).toHaveAttribute(
      "aria-describedby",
      `${note.id}-hint elsewhere`,
    );
  });
});

describe("a hint that is not plain text", () => {
  it("draws the node and names it as the field's description", () => {
    render(
      <TextField
        name="handle"
        label="Handle"
        value=""
        onChange={vi.fn()}
        field={(name) => restingField(name)}
        hint={
          <>
            <span aria-hidden="true">3–20</span>
            <span className="sr-only">3 to 20</span> letters.
          </>
        }
      />,
    );
    const handle = screen.getByLabelText("Handle");
    expect(handle).toHaveAttribute("aria-describedby", `${handle.id}-hint`);
    expect(screen.getByText("3–20")).toBeVisible();
    expect(handle).toHaveAccessibleDescription(/3 to 20/u);
  });
});

describe("the summary names a field", () => {
  it("uses the label it was given", async () => {
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve(undefined)} />);

    await user.click(screen.getByRole("button", { name: /save/i }));

    // Two failures, so a summary — and its rows read as the labels a
    // person sees on the fields, not as the schema's keys.
    expect(await screen.findByRole("button", { name: /Name/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Brand/ })).toBeVisible();
  });

  it("falls back to the field's own name when given none", async () => {
    // `labels?.[name] ?? name` — the whole option is optional, so a form
    // that passes none still gets a usable summary rather than a row
    // labelled `undefined`.
    const user = userEvent.setup();
    render(
      <Harness action={() => Promise.resolve(undefined)} withLabels={false} />,
    );

    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByRole("button", { name: /^name/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^brand/ })).toBeVisible();
  });
});

/**
 * A form that opens on errors it was handed, and marks fields from checks
 * of its own: F's link on blur, Edit's since-denied link (round 43 #93).
 */
function Marking({
  initialErrors,
}: Readonly<{ initialErrors?: FieldErrors | undefined }>) {
  const form = useFormSubmit({
    schema,
    action: () => Promise.resolve(undefined),
    successMessage: "Saved.",
    initialErrors,
  });
  return (
    <form ref={form.formRef}>
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />
      <input aria-label="Name" {...form.field("name")} />
      <input aria-label="Brand" {...form.field("brand")} />
      {/* What `focusField(undefined)` would find: the name it coerces to. */}
      <input name="undefined" aria-label="Unnamed" />
      <button
        type="button"
        onClick={() => {
          form.markField("name", undefined);
        }}
      >
        Name passes
      </button>
      <button
        type="button"
        onClick={() => {
          form.markField("name", "Too short.");
        }}
      >
        Name fails
      </button>
    </form>
  );
}

describe("a field the form checks itself (round 43 #93)", () => {
  const both = { name: "Give it a name.", brand: "Which brand?" };

  it("clears a field whose check passes, so the summary counts what is left", async () => {
    const user = userEvent.setup();
    render(<Marking initialErrors={both} />);
    expect(screen.getByText("2 fields need a fix.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Name passes" }));

    // One error left is no summary; a key left behind holding `undefined`
    // would still be counted as a second row.
    expect(screen.queryByText(/fields need a fix/)).toBeNull();
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Brand")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("puts a failed check's sentence on its field beside the others", async () => {
    const user = userEvent.setup();
    render(<Marking initialErrors={{ brand: both.brand }} />);

    await user.click(screen.getByRole("button", { name: "Name fails" }));

    expect(screen.getByText("2 fields need a fix.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Too short\./ })).toBeVisible();
  });

  it("opens on its first error, focused, and moves when it reopens on another", async () => {
    const view = render(<Marking initialErrors={{ brand: both.brand }} />);
    await waitFor(() => {
      expect(screen.getByLabelText("Brand")).toHaveFocus();
    });

    view.rerender(<Marking initialErrors={{ name: both.name }} />);
    await waitFor(() => {
      expect(screen.getByLabelText("Name")).toHaveFocus();
    });
  });

  it("opens clean without moving focus anywhere", () => {
    render(<Marking />);

    // Not even to a control named "undefined", which is what the first
    // key of no errors would be asked for if the form did not check.
    expect(screen.getByLabelText("Unnamed")).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });
});

/**
 * R-165: a form repeated on every row of a list — the Desk's copyright
 * holds and quarantine records — gave its field the same id on every row,
 * so every later row's label pointed at the first row's control and a
 * screen reader heard it unlabelled. Each row here is its own form, as on
 * the Desk, and each label must name its own row's control.
 */
const rowSchema = z.object({ day: z.string().min(1, "Which day?") });

function Row({ title }: Readonly<{ title: string }>) {
  const [day, setDay] = useState("");
  const [layer, setLayer] = useState<"base" | "mid" | "">("");
  const form = useFormSubmit({
    schema: rowSchema,
    action: () => Promise.resolve(undefined),
    successMessage: "Saved.",
  });
  return (
    <section aria-label={title}>
      <form
        ref={form.formRef}
        onSubmit={(event) => {
          event.preventDefault();
          void form.submit({ day });
        }}
      >
        <TextField
          name="day"
          label="Received on"
          value={day}
          onChange={setDay}
          field={form.field}
          error={form.fieldErrors.day}
        />
        <ChoiceField
          name="layer"
          label="Layer"
          value={layer}
          options={["base", "mid"] as const}
          optionLabels={{ base: "Base", mid: "Mid" }}
          onChange={setLayer}
          field={form.field}
        />
        <SubmitButton label="Save" pendingLabel="Saving" pending={false} />
      </form>
    </section>
  );
}

function renderRows() {
  render(
    <>
      <Row title="First" />
      <Row title="Second" />
    </>,
  );
  return {
    first: within(screen.getByRole("region", { name: "First" })),
    second: within(screen.getByRole("region", { name: "Second" })),
  };
}

describe("a field repeated on every row (R-165)", () => {
  it("labels each row's text field with its own label", async () => {
    const user = userEvent.setup();
    const { first, second } = renderRows();

    // Typed into through the second row's label, the value lands in the
    // second row's input — not the first's, which a shared id would reach.
    await user.type(second.getByLabelText("Received on"), "Tuesday");

    expect(second.getByRole("textbox", { name: "Received on" })).toHaveValue(
      "Tuesday",
    );
    expect(first.getByRole("textbox", { name: "Received on" })).toHaveValue("");
  });

  it("labels each row's select with its own label", () => {
    const { first, second } = renderRows();

    const mine = second.getByRole("combobox", { name: "Layer" });
    expect(second.getByLabelText("Layer")).toBe(mine);
    expect(first.getByLabelText("Layer")).not.toBe(mine);
  });

  it("points each failing row at its own message", async () => {
    const user = userEvent.setup();
    const { first, second } = renderRows();

    await user.click(first.getByRole("button", { name: /save/i }));
    await user.click(second.getByRole("button", { name: /save/i }));

    for (const row of [first, second]) {
      const message = await row.findByText("Which day?");
      expect(row.getByLabelText("Received on")).toHaveAttribute(
        "aria-describedby",
        message.id,
      );
    }
    expect(first.getByText("Which day?").id).not.toBe(
      second.getByText("Which day?").id,
    );
  });
});

/**
 * `Select` — the one native `<select>`, with its arrow drawn as ▾.
 *
 * The arrow is decoration: it must not reach the accessibility tree, must
 * not take the select's name, and must not stand between a click and the
 * select. What the select was before it — its label, value and change — has
 * to come through the wrapper unchanged.
 */
function renderSelect(onChange: (value: string) => void) {
  return render(
    <label>
      Effort
      <Select
        name="effort"
        value="easy"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        <option value="easy">easy</option>
        <option value="hard">hard</option>
      </Select>
    </label>,
  );
}

describe("Select", () => {
  it("draws its arrow as ▾, hidden from assistive technology", () => {
    renderSelect(vi.fn());

    const arrow = screen.getByText("▾");
    expect(arrow).toHaveAttribute("aria-hidden", "true");
    // Unclickable, so a click on the arrow opens the select under it.
    expect(arrow).toHaveClass("pointer-events-none");
  });

  it("hides the native arrow and insets ▾ to the label's padding", () => {
    renderSelect(vi.fn());

    // The box's px-4 is the inset on both sides: ▾ at the select's right
    // edge, with room so a long label stops short of it.
    expect(screen.getByRole("combobox")).toHaveClass("appearance-none", "pr-6");
    expect(screen.getByText("▾")).toHaveClass("right-0", "text-muted");
  });

  it("is borderless and fills its field box, so the whole box is the target", () => {
    renderSelect(vi.fn());

    const select = screen.getByRole("combobox");
    expect(select).toHaveClass(
      "min-h-target",
      "w-full",
      "border-none",
      "bg-transparent",
    );
    expect(select.parentElement).toHaveClass(
      "min-h-target",
      "w-full",
      "self-stretch",
    );
  });

  it("keeps the select's accessible name and value", () => {
    renderSelect(vi.fn());

    const select = screen.getByRole("combobox", { name: "Effort" });
    expect(select).toHaveValue("easy");
    expect(select).toHaveAttribute("name", "effort");
  });

  it("still fires a change", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderSelect(onChange);

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Effort" }),
      "hard",
    );

    expect(onChange).toHaveBeenCalledWith("hard");
  });
});

/**
 * `ChoiceField` — the `<select>` over a set the schema already holds.
 *
 * The three that `GarmentForm` used to write out by hand each cast
 * `event.target.value` to the field's type. This looks the value up in
 * `options` instead, so the tests that matter are about what comes back
 * out of a choice, not about what the markup looks like.
 */
describe("ChoiceField", () => {
  const LAYERS = ["base", "mid", "outer"] as const;
  const LAYER_LABELS = { base: "Base", mid: "Mid", outer: "Outer" };

  function renderChoice(
    onChange: (value: "base" | "mid" | "outer" | "") => void,
  ) {
    return render(
      <ChoiceField
        name="layer"
        label="Layer"
        field={(name) => ({
          name,
          readOnly: false,
          "aria-invalid": undefined,
          "aria-describedby": undefined,
          onInput: () => {
            // not what these cases are about
          },
        })}
        value=""
        options={LAYERS}
        optionLabels={LAYER_LABELS}
        onChange={onChange}
      />,
    );
  }

  it("hands back the option that was chosen, not the one before it", async () => {
    // "mid" rather than "base" on purpose: a lookup that compared the
    // wrong way round would answer with the first option for every
    // choice, and picking the first option could not tell the difference.
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderChoice(onChange);

    await user.selectOptions(screen.getByLabelText("Layer"), "mid");

    expect(onChange).toHaveBeenCalledWith("mid");
  });

  it("answers with nothing when the empty choice is taken", async () => {
    // The empty option is not in `options`, so the lookup misses and the
    // field reads as unanswered — which is what an optional attribute
    // needs to be able to say.
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderChoice(onChange);

    await user.selectOptions(screen.getByLabelText("Layer"), "mid");
    onChange.mockClear();
    await user.selectOptions(screen.getByLabelText("Layer"), "");

    expect(onChange).toHaveBeenCalledWith("");
  });

  it("offers every option the schema holds, labelled, plus the empty one", () => {
    renderChoice(vi.fn());

    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toStrictEqual([
      // Words, not a dash: "—" was heard as "dash" or as silence.
      "Not set",
      "Base",
      "Mid",
      "Outer",
    ]);
    // The *values* are the schema's own, so an option can never exist that
    // the contract would reject.
    expect(options.map((option) => option.getAttribute("value"))).toStrictEqual(
      ["", "base", "mid", "outer"],
    );
  });

  it("rules the list off before each option it names, and only there (round 39 #76, round 64 #373)", () => {
    const { container } = render(
      <ChoiceField
        name="layer"
        label="Layer"
        field={restingField}
        value=""
        options={LAYERS}
        optionLabels={LAYER_LABELS}
        onChange={vi.fn()}
        hairlinesBefore={["mid", "outer"]}
      />,
    );
    const select = screen.getByLabelText("Layer");
    expect(
      [...select.children].map((child) =>
        child.tagName === "HR" ? "—" : child.textContent,
      ),
    ).toStrictEqual(["Not set", "Base", "—", "Mid", "—", "Outer"]);
    expect(container.querySelectorAll("hr")).toHaveLength(2);
  });

  it("draws no hairline unless asked", () => {
    const { container } = renderChoice(vi.fn());
    expect(container.querySelector("hr")).toBeNull();
  });

  it("wears the field's error the way every other field does", () => {
    render(
      <ChoiceField
        name="layer"
        label="Layer"
        error="Pick a layer."
        field={(name, id) => ({
          name,
          readOnly: false,
          "aria-invalid": true,
          "aria-describedby": `${id}-message`,
          onInput: () => {
            // not what this case is about
          },
        })}
        value="base"
        options={LAYERS}
        optionLabels={LAYER_LABELS}
        onChange={vi.fn()}
      />,
    );

    const message = screen.getByText("Pick a layer.");
    expect(message).toBeVisible();
    const select = screen.getByLabelText("Layer");
    expect(message).toHaveAttribute("id", `${select.id}-message`);
    expect(select).toHaveAttribute("aria-describedby", message.id);
  });

  it("names the message it draws, whatever its field said", () => {
    // The description follows the `error` the field shows, so a `field`
    // that names nothing still leaves the select described by it (M6).
    render(
      <ChoiceField
        name="layer"
        label="Layer"
        error="Pick a layer."
        field={restingField}
        value=""
        options={LAYERS}
        optionLabels={LAYER_LABELS}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Layer")).toHaveAccessibleDescription(
      "Pick a layer.",
    );
  });
});

/**
A resting `field()`: nothing invalid, nothing in flight.
*/
function restingField(name: string) {
  return {
    name,
    readOnly: false,
    "aria-invalid": undefined,
    "aria-describedby": undefined,
    onInput: () => {
      // not what these cases are about
    },
  };
}

/**
 * `ToggleField` — the checkbox `GarmentForm` wrote twice.
 */
describe("ToggleField", () => {
  it("is a checkbox by default, and a switch when asked (R-84 a)", async () => {
    // Rule 05: a setting that takes effect at once is a switch; a field
    // saved with its form stays a checkbox. Both are native checkboxes,
    // so space toggles either.
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <ToggleField
        name="windResistant"
        label="Wind resistant"
        field={restingField}
        isOn={false}
        onChange={onChange}
      />,
    );
    const box = screen.getByRole("checkbox", { name: "Wind resistant" });
    expect(box).not.toHaveAttribute("role");
    expect(screen.queryByRole("switch")).toBeNull();

    rerender(
      <ToggleField
        name="blurFaces"
        label="Blur faces"
        field={restingField}
        isOn
        isSwitch
        onChange={onChange}
      />,
    );
    const toggle = screen.getByRole("switch", { name: "Blur faces" });
    expect(toggle).toHaveAttribute("type", "checkbox");
    expect(toggle).toBeChecked();
    toggle.focus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("reports the box's new state, not its old one", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ToggleField
        name="windResistant"
        label="Wind resistant"
        field={restingField}
        isOn={false}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: "Wind resistant" }));

    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("reports being turned off as well as on", async () => {
    // `checked` rather than the inverse of the old value: a handler that
    // read the prop instead of the event would answer `true` both times.
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ToggleField
        name="waterResistant"
        label="Water resistant"
        field={restingField}
        isOn
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: "Water resistant" }));

    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("takes its state from the caller, so the form owns the value", () => {
    render(
      <ToggleField
        name="windResistant"
        label="Wind resistant"
        field={restingField}
        isOn
        onChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("checkbox", { name: "Wind resistant" }),
    ).toBeChecked();
  });

  it("labels the box by wrapping it, so the words are part of the hit area", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ToggleField
        name="windResistant"
        label="Wind resistant"
        field={restingField}
        isOn={false}
        onChange={onChange}
      />,
    );

    // Clicking the text, not the box.
    await user.click(screen.getByText("Wind resistant"));

    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("ToggleField, drawn (R54·166.1, 166.3, 166.5)", () => {
  it("draws the checkbox before its words, and its words at 400", () => {
    render(
      <ToggleField
        name="indoor"
        label="Indoor / treadmill"
        field={restingField}
        isOn={false}
        onChange={vi.fn()}
      />,
    );
    const box = screen.getByRole("checkbox", { name: "Indoor / treadmill" });
    expect(box).toHaveClass("control-check");
    const row = box.closest("label");
    expect(row?.firstElementChild).toBe(box);
    expect(row).toHaveClass("target", "gap-3", "font-normal", "text-body");
    expect(row).not.toHaveClass("justify-between", "font-semibold");
  });

  it("draws the switch at the row's right, and its words at 600 because they name the row", () => {
    render(
      <ToggleField
        name="isPublic"
        label="Public profile"
        field={restingField}
        isOn
        isSwitch
        onChange={vi.fn()}
      />,
    );
    const toggle = screen.getByRole("switch", { name: "Public profile" });
    expect(toggle).toHaveClass("control-switch");
    expect(toggle).not.toHaveClass("control-check");
    const row = toggle.closest("label");
    expect(row?.lastElementChild).toBe(toggle);
    expect(row?.children).toHaveLength(1);
    expect(row).toHaveClass(
      "target",
      "justify-between",
      "font-semibold",
      "text-body",
    );
  });

  it("draws a switch's tag beside it, pushed right, the switch still last and named by its label (Design 382)", () => {
    render(
      <ToggleField
        name="isPublic"
        label="Public profile"
        field={restingField}
        isOn
        isSwitch
        tag={<OutcomeTag>Saved</OutcomeTag>}
        onChange={vi.fn()}
      />,
    );
    const toggle = screen.getByRole("switch", { name: "Public profile" });
    const row = toggle.closest("label");
    expect(row?.lastElementChild).toBe(toggle);
    const holder = toggle.previousElementSibling;
    expect(holder).toHaveClass("ml-auto", "flex");
    expect(holder?.firstElementChild).toBe(screen.getByText("Saved"));
  });
});

function legend(): HTMLLegendElement | null {
  return document.querySelector("legend");
}

describe("the legend that asks (R55·227)", () => {
  const LEVELS = ["hot", "cold"] as const;
  const LABELS = { hot: "Runs hot", cold: "Runs cold" };

  it("sets a question legend at TYPE.heading, and leaves a name in mono", () => {
    const { rerender } = render(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        legendStep="question"
        options={LEVELS}
        optionLabels={LABELS}
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );
    expect(legend()).toHaveClass("font-display", "text-heading", "text-ink");
    expect(legend()).not.toHaveClass("text-label", "sr-only");
    expect(legend()?.querySelector(".font-mono")).toBeNull();
    expect(legend()).toHaveTextContent("Do you run warm or cold?");

    rerender(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={LEVELS}
        optionLabels={LABELS}
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );
    expect(legend()).toHaveClass("text-label");
    expect(legend()).not.toHaveClass("text-heading");
    expect(legend()?.firstElementChild).toHaveClass("font-mono");
  });

  it("keeps a heading-named legend hidden, question or not", () => {
    render(
      <ChoiceList
        name="thermal"
        legend="Who sees new runs"
        legendStep="question"
        isLegendHeading
        options={LEVELS}
        optionLabels={LABELS}
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );
    expect(document.querySelector("legend")).toHaveClass("sr-only");
    expect(document.querySelector("legend")).not.toHaveClass("text-heading");
  });
});

/**
 * `ChoiceList` — the radio group O1's five answers need, because a select
 * hides its options and comparing them is how a runner picks.
 */
function thermalLegend() {
  return screen.getByRole("group", { name: "Do you run warm or cold?" })
    .firstElementChild;
}

/**
 * `ChoiceList`'s three thermal answers with "Runs cold" alone described by
 * a line of its own, and `field()` naming `describedBy` when given one.
 */
function renderDescribed(
  extras: Readonly<{ hint?: string; error?: string; describedBy?: string }>,
) {
  return render(
    <>
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={["hot", "mild", "cold"] as const}
        optionLabels={{
          hot: "Runs hot",
          mild: "About average",
          cold: "Runs cold",
        }}
        optionDescribedBy={(option) =>
          option === "cold" ? "cold-line" : undefined
        }
        hint={extras.hint}
        error={extras.error}
        value="cold"
        field={(name) => ({
          ...restingField(name),
          "aria-describedby": extras.describedBy,
        })}
        onChange={vi.fn()}
      />
      <span id="cold-line">Bring gloves.</span>
    </>,
  );
}

function radioNamed(name: string) {
  return screen.getByRole("radio", { name });
}

describe("ChoiceList", () => {
  const LEVELS = ["hot", "mild", "cold"] as const;
  const LABELS = { hot: "Runs hot", mild: "About average", cold: "Runs cold" };

  const NOTES = {
    hot: { shown: "\u{2212}8\u{00B0}", said: "minus 8 degrees" },
    mild: { shown: "0\u{00B0}", said: "no offset" },
    cold: { shown: "+8\u{00B0}", said: "plus 8 degrees" },
  };

  function renderList(
    onChange: (value: "hot" | "mild" | "cold") => void,
    {
      value,
      error,
      extras = {},
    }: {
      value?: "hot" | "mild" | "cold";
      error?: string;
      extras?: { notes?: typeof NOTES; hint?: string };
    } = {},
  ) {
    return render(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={LEVELS}
        optionLabels={LABELS}
        optionNotes={extras.notes}
        hint={extras.hint}
        value={value}
        field={restingField}
        onChange={onChange}
        error={error}
      />,
    );
  }

  it("names the group with the question, so the answers are not orphaned", () => {
    // A screen reader announces the legend when focus enters the group. A
    // div with a heading above it looks identical and announces five
    // unexplained options.
    renderList(vi.fn());

    expect(
      screen.getByRole("group", { name: "Do you run warm or cold?" }),
    ).toBeInTheDocument();
  });

  it("prints the legend in the label role, unless a heading already says it", () => {
    const { rerender } = renderList(vi.fn());
    expect(thermalLegend()).toHaveClass("mb-2", "p-0", "text-label");
    expect(thermalLegend()).not.toHaveClass("sr-only");

    // Settings › Privacy's kicker is the legend (round 42 #92): still the
    // group's name, printed once.
    rerender(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        isLegendHeading
        options={LEVELS}
        optionLabels={LABELS}
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );
    expect(thermalLegend()).toHaveClass("sr-only");
    expect(thermalLegend()).not.toHaveClass("text-label");
  });

  it("shows every answer at once", () => {
    renderList(vi.fn());

    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.getByLabelText("About average")).toBeInTheDocument();
  });

  it("leaves an option's words as the label's own text when no step is asked for", () => {
    renderList(vi.fn());

    const words = screen.getByText("Runs hot");
    expect(words.tagName).toBe("LABEL");
    expect(words).not.toHaveClass("font-mono");
  });

  it("sets an option's words in Mono at the step asked for, keeping the spoken name", () => {
    // R50·143.3 and round 41 #86a/b: segmented labels are MONO.xs
    // capitals. The capitals are `Mono`'s CSS; the name stays the string.
    const { rerender } = render(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={LEVELS}
        optionLabels={LABELS}
        optionStep="xs"
        layout="chip-grid"
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );
    const words = screen.getByText("Runs hot");
    expect(words.tagName).toBe("SPAN");
    expect(words).toHaveClass("font-mono", "text-mono-xs", "uppercase");
    // Regular, whatever the row's own label weight (#632 R-02).
    expect(words).toHaveClass("font-normal");
    expect(screen.getByRole("radio", { name: "Runs hot" })).toBeInTheDocument();

    // With a hint, the words are still Mono and the hint is not.
    rerender(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={LEVELS}
        optionLabels={LABELS}
        optionHints={{ hot: "Warm.", mild: "Even.", cold: "Chilly." }}
        optionStep="sm"
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Runs hot")).toHaveClass("text-mono-sm");
    expect(screen.getByText("Warm.")).not.toHaveClass("font-mono");
    expect(
      screen.getByRole("radio", { name: "Runs hot Warm." }),
    ).toBeInTheDocument();
  });

  it("reports the answer that was chosen, not the one before it", async () => {
    // The third option on purpose: a handler that reported the first would
    // pass if the test only ever picked the first.
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderList(onChange);

    await user.click(screen.getByLabelText("Runs cold"));

    expect(onChange).toHaveBeenCalledWith("cold");
  });

  it("marks the current answer, and only that one", () => {
    renderList(vi.fn(), { value: "mild" });

    expect(screen.getByLabelText("About average")).toBeChecked();
    expect(screen.getByLabelText("Runs hot")).not.toBeChecked();
  });

  it("marks nothing when nothing has been answered", () => {
    // O1 opens unanswered — a pre-selected middle option would be the app
    // guessing on the runner's behalf and recording it as their answer.
    renderList(vi.fn());

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }
  });

  it("shows the field's error in the hi-viz band, not in colour alone", () => {
    renderList(vi.fn(), { error: "Pick one to carry on." });

    const message = screen.getByText("Pick one to carry on.");
    expect(message).toBeVisible();
    expect(message).toHaveClass("bg-failure");
    expect(message).toHaveAttribute("id", "thermal-message");
  });

  it("says nothing at rest, rather than reserving an empty line", () => {
    renderList(vi.fn());

    expect(screen.queryByText(/Pick one/)).toBeNull();
  });

  it("puts a note inside the option's own name, in mono", () => {
    // O1's offsets. Inside the label, so a screen reader announces "Runs
    // cold plus 8 degrees" rather than skipping a number design put there
    // on purpose; mono, because it is a measured value and that is what
    // mono means in this system.
    renderList(vi.fn(), { extras: { notes: NOTES } });

    // #1124: drawn "+8°", said "plus 8 degrees" (owner, 2026-12-03).
    const cold = screen.getByLabelText(/^Runs cold/);
    expect(cold).toHaveAccessibleName("Runs cold plus 8 degrees");
    const drawn = screen.getByText("+8\u{00B0}");
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn.parentElement).toHaveClass("font-mono");
  });

  it("puts a hint under the option's label, inside its name, in the quiet small type", () => {
    // A3's audience picker (round 41 #86a): each choice says what it
    // means, and a reader hears the meaning with the word.
    render(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={LEVELS}
        optionLabels={LABELS}
        optionHints={{
          hot: "Strip down early.",
          mild: "Dress for the number.",
          cold: "Add a layer.",
        }}
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("radio", { name: /^Runs cold/ }),
    ).toHaveAccessibleName("Runs cold Add a layer.");
    const hint = screen.getByText("Add a layer.");
    expect(hint).toHaveClass("text-small", "font-normal", "text-muted");
    expect(hint.parentElement).toHaveClass("flex", "flex-col", "gap-1");
    expect(hint.parentElement).toHaveTextContent("Runs coldAdd a layer.");
  });

  it("leaves the names alone when there are no notes", () => {
    // The default, and every other caller. A group that appended an empty
    // span would still change the name.
    renderList(vi.fn());

    expect(screen.getByLabelText("Runs cold")).toHaveAccessibleName(
      "Runs cold",
    );
    // And no hint's box around the words: the label holds them bare.
    expect(screen.getByText("Runs cold").tagName).toBe("LABEL");
  });

  it("points a field at its suggestion list, and omits the attribute without one", () => {
    // Two forms hand-rolled `FormField` + a raw input to get this, and one
    // of them shipped a datalist nothing pointed at. `undefined` rather
    // than `""` when absent: an empty `list` names an element that does
    // not exist, which is a different bug wearing the same clothes.
    const { rerender } = render(
      <TextField
        name="brand"
        label="Brand"
        value=""
        onChange={vi.fn()}
        field={restingField}
        list="brand-options"
      />,
    );
    expect(screen.getByLabelText("Brand")).toHaveAttribute(
      "list",
      "brand-options",
    );

    rerender(
      <TextField
        name="brand"
        label="Brand"
        value=""
        onChange={vi.fn()}
        field={restingField}
      />,
    );
    expect(screen.getByLabelText("Brand")).not.toHaveAttribute("list");
  });

  it("adds no empty line when there is no hint", () => {
    // Not just "no text" — no *element*. An empty <span> renders nothing
    // and still takes a line's worth of gap in the flex column, so a group
    // without a hint would sit taller than one beside it. Same rule
    // `FormField` follows, asserted the same way.
    const { container } = render(
      <ChoiceList
        name="thermal"
        legend="Do you run warm or cold?"
        options={LEVELS}
        optionLabels={LABELS}
        value={undefined}
        field={restingField}
        onChange={vi.fn()}
      />,
    );

    const fieldset = container.querySelector("fieldset");
    // The three option labels and nothing after them.
    expect(fieldset?.querySelectorAll(":scope > span")).toHaveLength(0);
  });

  it("shows the hint, and gives way to the error", () => {
    // Same rule `FormField` follows: a hint explains, a message corrects,
    // and showing both at once makes the reader decide which one is
    // addressed to them.
    const { unmount } = renderList(vi.fn(), {
      extras: {
        hint: "The offset is visible on purpose.",
      },
    });
    expect(screen.getByText("The offset is visible on purpose.")).toBeVisible();
    // The group is described by it, once, and not each radio again: a
    // group's hint said with every one of thirteen colors was heard
    // thirteen times (#1128, owner, 2026-12-03; was M6's every radio).
    expect(
      screen.getByRole("group", { name: "Do you run warm or cold?" }),
    ).toHaveAccessibleDescription("The offset is visible on purpose.");
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toHaveAttribute("aria-describedby");
    }
    unmount();

    renderList(vi.fn(), {
      error: "Pick one to carry on.",
      extras: {
        hint: "The offset is visible on purpose.",
      },
    });
    expect(screen.queryByText("The offset is visible on purpose.")).toBeNull();
    expect(screen.getByText("Pick one to carry on.")).toBeVisible();
    // A message corrects, so each radio still says it.
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAccessibleDescription("Pick one to carry on.");
    }
    expect(
      screen.getByRole("group", { name: "Do you run warm or cold?" }),
    ).not.toHaveAttribute("aria-describedby");
  });

  it("describes one option by a sentence of its own, after the group's, and leaves the rest alone", () => {
    // A3's audience line is about the picked radio only.
    const { unmount } = renderDescribed({});
    expect(radioNamed("Runs cold")).toHaveAttribute(
      "aria-describedby",
      "cold-line",
    );
    expect(radioNamed("Runs cold")).toHaveAccessibleDescription(
      "Bring gloves.",
    );
    expect(radioNamed("Runs hot")).not.toHaveAttribute("aria-describedby");
    expect(radioNamed("About average")).not.toHaveAttribute("aria-describedby");
    // With no hint the group names no hint: an id that is drawn nowhere.
    expect(
      screen.getByRole("group", { name: "Do you run warm or cold?" }),
    ).not.toHaveAttribute("aria-describedby");
    unmount();

    // The group's hint is the group's (#1128), so an option says only
    // its own.
    const second = renderDescribed({ hint: "Pick one." });
    expect(radioNamed("Runs cold")).toHaveAttribute(
      "aria-describedby",
      "cold-line",
    );
    expect(radioNamed("Runs hot")).not.toHaveAttribute("aria-describedby");
    second.unmount();

    // `field()`'s own ids stay, ahead of the option's.
    renderDescribed({
      error: "Pick one to carry on.",
      describedBy: "thermal-message",
    });
    expect(radioNamed("Runs cold")).toHaveAttribute(
      "aria-describedby",
      "thermal-message cold-line",
    );
    expect(radioNamed("Runs hot")).toHaveAttribute(
      "aria-describedby",
      "thermal-message",
    );
  });

  it("keeps an id `field()` names beyond the message, ahead of the option's", () => {
    // A caller's own extra id, such as a counter, is not the field's
    // sentence, so nothing else would say it.
    renderDescribed({ describedBy: "thermal-counter" });
    expect(radioNamed("Runs cold")).toHaveAttribute(
      "aria-describedby",
      "thermal-counter cold-line",
    );
    expect(radioNamed("Runs hot")).toHaveAttribute(
      "aria-describedby",
      "thermal-counter",
    );
  });
});

/**
 * `FieldProps` carries two "not set" values that `unicorn/no-useless-undefined`
 * will not let a literal express, so they are named once here.
 */
const TRUE_WHEN_INVALID = undefined;
const NO_DESCRIPTION = undefined;

describe("ChoiceList's option detail (R55·215)", () => {
  const OPTIONS = ["a", "b"] as const;
  const LABELS = { a: "First", b: "Second" };

  function Picker() {
    const [value, setValue] = useState<"a" | "b" | undefined>();
    return (
      <ChoiceList
        name="pick"
        legend="Pick one"
        options={OPTIONS}
        optionLabels={LABELS}
        optionDetail={{ a: <button type="button">Go elsewhere</button> }}
        value={value}
        field={restingField}
        onChange={setValue}
      />
    );
  }

  it("shows an option's detail only while it is checked, inside its row", async () => {
    const user = userEvent.setup();
    render(<Picker />);
    expect(screen.queryByRole("button", { name: "Go elsewhere" })).toBeNull();

    await user.click(screen.getByRole("radio", { name: "First" }));
    const link = screen.getByRole("button", { name: "Go elsewhere" });
    const row = link.closest("[data-part='option-with-detail']");
    expect(row).toHaveClass(
      "flex",
      "flex-col",
      "gap-2",
      "border-t",
      "border-hairline",
      "px-4",
      "py-3",
      "inset-ring-2",
      "inset-ring-ink",
      "first:rounded-t-card",
      "last:rounded-b-card",
    );
    expect(link.parentElement).toHaveClass("pl-8");
    // The label keeps the row's target, and the link is not in its name.
    const label = screen.getByRole("radio", { name: "First" }).closest("label");
    expect(label).toHaveClass(
      "target",
      "flex",
      "cursor-pointer",
      "items-center",
    );
    expect(label).not.toContainElement(link);
    expect(row).toContainElement(label);

    await user.click(screen.getByRole("radio", { name: "Second" }));
    expect(screen.queryByRole("button", { name: "Go elsewhere" })).toBeNull();
    expect(
      document.querySelector("[data-part='option-with-detail']"),
    ).toBeNull();
    // An option with no detail stays a plain row, whether checked or not.
    expect(
      screen.getByRole("radio", { name: "Second" }).closest("label"),
    ).toHaveClass("has-[:checked]:inset-ring-2");
  });
});

describe("ChoiceList, read-only", () => {
  /**
   * Shown as an answer, not asked as a question — A3's chips after Log it
   * (design round 20). Not `disabled`: rule 07 bans taking a control out
   * of the tab order, and `readOnly` does nothing to a radio in any
   * browser, so this is `aria-disabled` plus a change that is not passed
   * on.
   */
  const OPTIONS = ["none", "too_much"] as const;
  const LABELS = { none: "Fine", too_much: "Too much" };

  function renderAnswer(
    onChange: (value: "none" | "too_much") => void,
    isReadOnly: boolean,
  ) {
    return render(
      <ChoiceList
        name="flag"
        legend="Houdini"
        options={OPTIONS}
        optionLabels={LABELS}
        value="none"
        field={restingField}
        onChange={onChange}
        readOnly={isReadOnly}
      />,
    );
  }

  it("announces every option as unavailable, and keeps it focusable", () => {
    renderAnswer(vi.fn(), true);

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-disabled", "true");
      expect(radio).not.toBeDisabled();
    }
  });

  it("passes no change on, so the answer on screen cannot move", async () => {
    const onChange = vi.fn();
    renderAnswer(onChange, true);

    await userEvent.click(screen.getByRole("radio", { name: "Too much" }));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: "Fine" })).toBeChecked();
  });

  it("is an ordinary group when not read-only", async () => {
    const onChange = vi.fn();
    renderAnswer(onChange, false);

    expect(screen.getByRole("radio", { name: "Fine" })).not.toHaveAttribute(
      "aria-disabled",
    );
    await userEvent.click(screen.getByRole("radio", { name: "Too much" }));
    expect(onChange).toHaveBeenCalledWith("too_much");
  });
});

describe("ChoiceList, one option at a time (Design 428)", () => {
  /**
   * The hour sheet's rows: NOW drawn on TOMORROW but not open to a pick,
   * USUAL with its time as a note, OTHER TIME with a select beside it.
   */
  const OPTIONS = ["usual", "now", "other"] as const;
  const LABELS = { usual: "Usual", now: "Now", other: "Other time" };

  function renderRows(
    onChange: (value: "usual" | "now" | "other") => void,
    extra: {
      value?: "usual" | "now" | "other";
      readOnly?: boolean;
    } = {},
  ) {
    return render(
      <ChoiceList
        name="when"
        legend="Time"
        options={OPTIONS}
        optionLabels={LABELS}
        optionNotes={{
          usual: { shown: "6:15 AM", said: "6:15 in the morning" },
        }}
        optionHints={{ now: "Today only" }}
        optionUnavailable={["now"]}
        optionAside={{
          other: (
            <select aria-label="Which time">
              <option>Pick</option>
            </select>
          ),
        }}
        value={extra.value ?? "usual"}
        field={restingField}
        onChange={onChange}
        readOnly={extra.readOnly}
      />,
    );
  }

  it("announces an unavailable option as such, keeps it focusable, and passes no pick on", async () => {
    const onChange = vi.fn();
    renderRows(onChange);
    const now = screen.getByRole("radio", { name: "Now Today only" });

    expect(now).toHaveAttribute("aria-disabled", "true");
    expect(now).not.toBeDisabled();
    // Its words in the muted ink; the open ones are not.
    expect(screen.getByText("Now")).toHaveClass("text-muted");
    expect(screen.getByText("Other time")).not.toHaveClass("text-muted");
    await userEvent.click(now);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: /^Usual/ })).toBeChecked();

    // The others stay open.
    expect(
      screen.getByRole("radio", { name: "Other time" }),
    ).not.toHaveAttribute("aria-disabled");
    await userEvent.click(screen.getByRole("radio", { name: "Other time" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("other");
  });

  it("still closes every option when the whole group is read-only", async () => {
    const onChange = vi.fn();
    renderRows(onChange, { readOnly: true });

    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-disabled", "true");
    }
    await userEvent.click(screen.getByRole("radio", { name: "Other time" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("gives a note only to the options that have one, heard with the option", () => {
    renderRows(vi.fn());

    expect(
      screen.getByRole("radio", { name: "Usual 6:15 in the morning" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: "Other time" }),
    ).toBeInTheDocument();
    const notes = document.querySelectorAll("label .ml-auto");
    expect(notes).toHaveLength(1);
  });

  it("puts an aside beside its option's label, outside it, whatever is checked", () => {
    renderRows(vi.fn(), { value: "usual" });
    const aside = screen.getByRole("combobox", { name: "Which time" });
    const label = screen
      .getByRole("radio", { name: "Other time" })
      .closest("label");
    const row = aside.closest("[data-part='option-with-aside']");

    expect(label).not.toContainElement(aside);
    expect(row).toContainElement(label);
    expect(row).toHaveClass(
      "flex",
      "items-center",
      "border-t",
      "has-[:checked]:inset-ring-2",
    );
    expect(label).toHaveClass("target", "flex-1", "cursor-pointer", "py-3");
    // Only the option with an aside is so wrapped.
    expect(
      document.querySelectorAll("[data-part='option-with-aside']"),
    ).toHaveLength(1);
    expect(
      screen.getByRole("radio", { name: "Now Today only" }).closest("label"),
    ).toHaveClass("has-[:checked]:inset-ring-2");
  });
});

describe("ChoiceList's chip layout (§AH)", () => {
  const OPTIONS = ["navy", "red"] as const;
  const LABELS = { navy: "Navy", red: "Red" };

  function chips(extra: { layout?: "chips" | "chip-grid" } = {}) {
    return render(
      <ChoiceList
        name="colorName"
        legend="Color"
        options={OPTIONS}
        optionLabels={LABELS}
        value="navy"
        field={(name) => ({
          name,
          readOnly: false,
          "aria-invalid": TRUE_WHEN_INVALID,
          "aria-describedby": NO_DESCRIPTION,
          onInput: () => {
            // Nothing to record: these tests drive the layout, not submit.
          },
        })}
        onChange={() => {
          // The layout is what is under test; the choice is fixed above.
        }}
        {...extra}
      />,
    );
  }

  it("stacks by default as one card of rows, so O1's answers read together (R54·166.2)", () => {
    chips();
    const row = screen.getByRole("radio", { name: "Navy" }).closest("label");
    // One card, not a box per answer: W1's reasons and Privacy too.
    expect(row?.parentElement).toHaveClass(
      "flex",
      "flex-col",
      "rounded-card",
      "border",
      "border-hairline",
    );
    expect(row?.parentElement).not.toHaveClass("flex-wrap");
    // Rows split by hairlines; the chosen one takes a 2px ink edge drawn
    // inward that follows the card's corners at its ends — never weight.
    expect(row).toHaveClass(
      "border-t",
      "border-hairline",
      "first:border-t-0",
      "first:rounded-t-card",
      "last:rounded-b-card",
      "has-[:checked]:inset-ring-2",
      "has-[:checked]:inset-ring-ink",
      "font-normal",
      "text-body",
      "target",
    );
    expect(row).not.toHaveClass(
      "rounded-pill",
      "rounded-field",
      "font-semibold",
    );
    // The ring and the dot: the drawn radio, not the browser's.
    expect(screen.getByRole("radio", { name: "Navy" })).toHaveClass(
      "control-radio",
    );
  });

  it("wraps when asked, because thirteen rows would bury the form", () => {
    chips({ layout: "chips" });
    const row = screen
      .getByRole("radio", { name: "Navy" })
      .closest("label")?.parentElement;
    expect(row).toHaveClass("flex", "flex-wrap", "gap-2");
  });

  it("marks the chosen chip in ink, never in hue", () => {
    // Hue means verdict everywhere in this app; "thirteen swatches is
    // thirteen accents in one viewport".
    chips({ layout: "chips" });
    const chip = screen.getByRole("radio", { name: "Navy" }).closest("label");
    expect(chip).toHaveClass("rounded-pill", "has-[:checked]:bg-ink");
    expect(chip?.className).not.toMatch(/bg-(action|teal|failure|unread)/);
  });

  it("lets the control fill the chip, so a tap lands on the radio", () => {
    // `sr-only` clips the input to a 1px corner and the pointer hits the
    // label text instead — the bug Playwright found on the tap list.
    chips({ layout: "chips" });
    const input = screen.getByRole("radio", { name: "Navy" });
    expect(input).toHaveClass("absolute", "inset-0", "h-full", "w-full");
    expect(input).not.toHaveClass("sr-only");
  });

  it("keeps the row treatment off the chips", () => {
    chips({ layout: "chips" });
    const chip = screen.getByRole("radio", { name: "Navy" }).closest("label");
    expect(chip).not.toHaveClass("rounded-field");
  });

  it("sets the same chips in three columns for a scale read in order", () => {
    // R2b's twelve bands, "a 3-column radiogroup, coldest top-left".
    chips({ layout: "chip-grid" });
    const chip = screen.getByRole("radio", { name: "Navy" }).closest("label");
    expect(chip?.parentElement).toHaveClass("grid", "grid-cols-3", "gap-2");
    expect(chip?.parentElement).not.toHaveClass("flex-wrap");
    expect(chip).toHaveClass("rounded-pill");
    expect(screen.getByRole("radio", { name: "Navy" })).toHaveClass(
      "absolute",
      "inset-0",
    );
  });
});

describe("SubmitButton's ref", () => {
  it("is the submit button itself, for a form that must focus it", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <form>
        <SubmitButton
          label="Delete my account"
          pendingLabel="Deleting"
          pending={false}
          ref={ref}
        />
      </form>,
    );
    expect(ref.current).toBe(
      screen.getByRole("button", { name: "Delete my account" }),
    );
  });
});

describe("SubmitButton off", () => {
  it("is off and says why, announced and focusable, never disabled", () => {
    render(
      <form>
        <SubmitButton
          label="Read links"
          pendingLabel="Reading"
          pending={false}
          off={{ describedBy: "why" }}
        />
        <p id="why">You have 100 drafts.</p>
      </form>,
    );
    const button = screen.getByRole("button", { name: "Read links" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("You have 100 drafts.");
    expect(button).not.toHaveAttribute("aria-busy");
    expect(button).not.toHaveAttribute("disabled");
  });

  it("is on, with no description, when nothing holds it off", () => {
    render(
      <form>
        <SubmitButton
          label="Read links"
          pendingLabel="Reading"
          pending={false}
        />
      </form>,
    );
    const button = screen.getByRole("button", { name: "Read links" });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAttribute("aria-describedby");
  });
});

/**
 * A Take it down with two sentences on the page it may be described by.
 */
function described(
  props: Readonly<{ off?: { describedBy: string }; describedBy?: string }>,
): HTMLElement {
  render(
    <form>
      <SubmitButton
        label="Take it down"
        pendingLabel="Taking it down"
        pending={false}
        {...props}
      />
      <p id="why">Off for now.</p>
      <p id="what">Entry by @sam.</p>
    </form>,
  );
  return screen.getByRole("button", { name: "Take it down" });
}

describe("SubmitButton describedBy (#1125)", () => {
  it("is described by what it acts on, and stays on", () => {
    const button = described({ describedBy: "what" });
    expect(button).toHaveAttribute("aria-describedby", "what");
    expect(button).toHaveAccessibleDescription("Entry by @sam.");
    expect(button).not.toHaveAttribute("aria-disabled");
  });

  it("says why it is off alone when nothing else describes it", () => {
    expect(described({ off: { describedBy: "why" } })).toHaveAttribute(
      "aria-describedby",
      "why",
    );
  });

  it("says why it is off, then what it acts on", () => {
    const button = described({
      off: { describedBy: "why" },
      describedBy: "what",
    });
    expect(button).toHaveAttribute("aria-describedby", "why what");
    expect(button).toHaveAccessibleDescription("Off for now. Entry by @sam.");
  });
});

describe("the Desk's buttons (round 44 #104-#105)", () => {
  it("draws the chalk tone as a pill in the ground's ink, never pink", () => {
    render(
      <form>
        <SubmitButton
          tone="chalk"
          label="Remove"
          pendingLabel="Removing"
          pending={false}
        />
      </form>,
    );
    const button = screen.getByRole("button", { name: "Remove" });
    expect(button).toHaveClass(
      "target",
      "inline-flex",
      "min-h-11",
      "items-center",
      "justify-center",
      "self-start",
      "rounded-pill",
      "bg-ink",
      "px-5",
      "text-body",
      "font-bold",
      "text-ground",
      "cursor-pointer",
    );
    expect(button).not.toHaveClass("bg-action", "rounded-card", "font-display");
  });

  it("gives the one press that is not a submit the same pill", () => {
    expect(CHALK_PILL.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "cursor-pointer",
        "border-none",
        "text-body",
        "rounded-pill",
        "bg-ink",
        "text-ground",
        "min-h-11",
      ]),
    );
  });

  it("draws the quiet decisions as hairline pills, and Cancel as underlined text", () => {
    // R59·317: the hairline edge, `--hairline-2` on the Desk's night
    // ground, never the ink edge; as high as CHALK_PILL beside it.
    const hairline44 = [
      "inline-flex",
      "min-h-11",
      "cursor-pointer",
      "items-center",
      "justify-center",
      "rounded-pill",
      "border",
      "border-hairline",
      "bg-transparent",
      "px-5",
      "text-body",
      "font-bold",
      "text-ink",
      "dark:border-hairline-2",
    ];
    // The Desk's is the list's 44 hairline pill, at its row's start.
    expect(QUIET_PILL.split(" ")).toStrictEqual([...hairline44, "self-start"]);
    // A list row's Follow (R55·217) centres in its row, so it has no
    // alignment of its own.
    expect(LIST_PILL.split(" ")).toStrictEqual(hairline44);
    expect(QUIET_CANCEL.split(" ")).toStrictEqual([
      "inline-flex",
      "min-h-11",
      "cursor-pointer",
      "items-center",
      "self-start",
      "border-none",
      "bg-transparent",
      "p-0",
      "text-body",
      "font-semibold",
      "text-ink",
      "underline",
      "underline-offset-4",
    ]);
  });
});

describe("FormEnd", () => {
  it("puts the failure band above the submit, both from one form's state", async () => {
    const retry = vi.fn<() => void>();
    render(
      <form>
        <FormEnd
          form={{
            failure: { kind: "network", message: "We couldn't save that." },
            retry,
            retryRef: createRef<HTMLButtonElement>(),
            pending: true,
          }}
          tone="chalk"
          label="Decline"
          pendingLabel="Declining"
        />
      </form>,
    );
    const band = screen.getByText("We couldn't save that.");
    const submit = screen.getByRole("button", { name: /Declin/u });
    expect(
      band.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(submit).toHaveAttribute("type", "submit");
    expect(submit).toHaveAttribute("aria-busy", "true");
    expect(submit).toHaveClass("bg-ink", "rounded-pill");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /try again/iu }));
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe("the status sentence goes on the next input after a failure (R-179)", () => {
  // Said once, a failure's sentence used to sit in the region, so browse
  // mode read one error two or three times. It goes on the runner's first
  // input inside the form, silently; the marks it pointed at stay.
  it("clears the field-error sentence on the first input, and leaves the marks and focus", async () => {
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    await user.click(screen.getByRole("button", { name: /save/i }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Nothing saved. 2 fields need a fix.");
    await summaryFocused();

    const name = screen.getByLabelText("Name");
    await user.type(name, "H");
    expect(status).toHaveTextContent("");
    // Only the sentence goes: Brand is still marked and described, and
    // nothing moved the runner from the box they are typing in.
    const brand = screen.getByLabelText("Brand");
    expect(brand).toHaveAttribute("aria-invalid", "true");
    expect(brand).toHaveAccessibleDescription("Which brand?");
    expect(name).toHaveFocus();
  });

  it("clears the band's sentence on input and keeps the band", async () => {
    const user = userEvent.setup();
    render(
      <Harness action={() => rejectWith(new Error("network went away"))} />,
    );
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    const retry = await screen.findByRole("button", { name: /try again/i });
    await waitFor(() => {
      expect(retry).toHaveFocus();
    });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/^Nothing saved\./u);

    await user.type(screen.getByLabelText("Name"), "!");
    expect(status).toHaveTextContent("");
    expect(retry).toBeVisible();
  });

  it("is cleared only by input inside its own form", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Harness action={() => Promise.resolve()} />
        <input aria-label="Elsewhere" />
      </>,
    );
    await user.click(screen.getByRole("button", { name: /save/i }));
    const status = await screen.findByRole("status");
    await summaryFocused();
    await user.type(screen.getByLabelText("Elsewhere"), "x");
    expect(status).toHaveTextContent("Nothing saved. 2 fields need a fix.");
  });

  it("keeps a success sentence through typing, after a failure was cleared", async () => {
    const user = userEvent.setup();
    render(<Harness action={() => Promise.resolve()} />);

    await user.click(screen.getByRole("button", { name: /save/i }));
    const status = await screen.findByRole("status");
    await summaryFocused();
    await fillValid(user);
    expect(status).toHaveTextContent("");

    await user.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => {
      expect(status).toHaveTextContent("Saved.");
    });
    // The form holds its fields until it is done (#1254), so the typing
    // waits for rest, and the letter landing shows an input event fired.
    await waitFor(() => {
      expect(screen.getByLabelText("Name")).not.toHaveAttribute("readonly");
    });
    await user.type(screen.getByLabelText("Name"), "s");
    expect(screen.getByLabelText("Name")).toHaveValue("Houdinis");
    expect(status).toHaveTextContent("Saved.");
  });

  it("says a failure without a form to listen on, and throws nothing", async () => {
    // The hook can run before its form has mounted: the sentence is still
    // the failure's, and there is simply no input to clear it yet.
    const { result } = renderHook(() =>
      useFormSubmit({
        schema,
        action: () => Promise.resolve(),
        successMessage: "Saved.",
      }),
    );
    await act(async () => {
      await result.current.submit({ name: "", brand: "" });
    });
    expect(result.current.status).toBe("Nothing saved. 2 fields need a fix.");
  });
});

function handleSchema() {
  return z.object({
    username: usernameSchema(),
    name: z.string().min(1, "Give it a name."),
  });
}

function HandleHarness() {
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const form = useFormSubmit({
    schema: handleSchema(),
    action: () => Promise.resolve(),
    successMessage: "Saved.",
    labels: { username: "Username", name: "Name" },
  });
  return (
    <FormElement
      form={form}
      dataPart="handle"
      onSubmit={() => {
        void form.submit({ username, name });
      }}
    >
      <TextField
        name="username"
        label="Username"
        value={username}
        onChange={setUsername}
        field={form.field}
        error={form.fieldErrors.username}
      />
      <TextField
        name="name"
        label="Name"
        value={name}
        onChange={setName}
        field={form.field}
        error={form.fieldErrors.name}
      />
      <SubmitButton label="Save" pendingLabel="Saving" pending={form.pending} />
    </FormElement>
  );
}

describe("a message drawn in marks is said in words (R-179)", () => {
  it("shows the board's words and describes the field with the said ones", async () => {
    const user = userEvent.setup();
    render(<HandleHarness />);
    await user.type(screen.getByLabelText("Name"), "Maya");
    await user.type(screen.getByLabelText("Username"), "ab");
    await user.click(screen.getByRole("button", { name: /save/i }));

    const field = screen.getByLabelText("Username");
    await waitFor(() => {
      expect(field).toHaveAttribute("aria-invalid", "true");
    });
    // The drawn sentence is the board's, hidden from the tree; the field's
    // description is the whole said sentence, from the message's own id.
    expect(screen.getByText("Use 3–20 letters, numbers or _.")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(field).toHaveAccessibleDescription(
      "Use 3 to 20 letters, numbers or underscores.",
    );
  });

  it("says the summary's row in words too", async () => {
    const user = userEvent.setup();
    render(<HandleHarness />);
    await user.type(screen.getByLabelText("Username"), "_maya");
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(
      await screen.findByRole("button", {
        name: "Username — Usernames can't start with an underscore.",
      }),
    ).toBeVisible();
    // A message drawn in plain words is said as it is.
    expect(
      screen.getByRole("button", { name: "Name — Give it a name." }),
    ).toBeVisible();
  });
});

function pendingLayers(): {
  box: Element;
  rest: HTMLElement;
  waiting: HTMLElement;
} {
  const rest = screen.getByText("Get a copy");
  const box = rest.parentElement;
  if (box === null) throw new Error("no label box");
  return { box, rest, waiting: screen.getByText("Preparing") };
}

describe("PendingLabel", () => {
  it("centres the shorter label in the longer one's width by default", () => {
    render(
      <PendingLabel
        label="Get a copy"
        pendingLabel="Preparing"
        pending={false}
      />,
    );
    const { box, rest, waiting } = pendingLayers();
    expect(box).toHaveClass("grid", "place-items-center");
    // One cell for both, so the control never resizes when it flips.
    expect(rest).toHaveClass("[grid-area:1/1]");
    expect(waiting).toHaveClass("[grid-area:1/1]");
    expect(waiting).toHaveStyle({ visibility: "hidden" });
  });

  it.each([
    ["start", "justify-items-start"],
    ["end", "justify-items-end"],
  ] as const)(
    "sets the label flush to the %s edge when asked (#632 B-09)",
    (align, edge) => {
      render(
        <PendingLabel
          label="Get a copy"
          pendingLabel="Preparing"
          pending
          align={align}
        />,
      );
      const { box, rest } = pendingLayers();
      expect(box).toHaveClass("grid", "items-center", edge);
      expect(box).not.toHaveClass("place-items-center");
      expect(rest).toHaveStyle({ visibility: "hidden" });
    },
  );

  it.each([
    [false, "Unblock"],
    [true, "[Unblocking]"],
  ] as const)(
    "says only the word it means, with no reserve, when not reserved (pending %s, #698 R2-AUTH-01)",
    (pending, words) => {
      const { container } = render(
        <PendingLabel
          label="Unblock"
          pendingLabel="Unblocking"
          pending={pending}
          isReserved={false}
        />,
      );
      expect(container.textContent).toBe(words);
      expect(container.querySelector(".grid")).toBeNull();
      expect(container.querySelectorAll(".breathe")).toHaveLength(
        pending ? 2 : 0,
      );
    },
  );

  it("keeps its brackets on the words when they wrap: inline text, not a flex row (#632 P2a-03)", () => {
    render(
      <PendingLabel label="Get a copy" pendingLabel="Preparing" pending />,
    );
    const { waiting } = pendingLayers();
    expect(waiting).not.toHaveClass("flex");
    expect(waiting).toHaveTextContent(/^\[Preparing\]$/u);
    const [open, close] = [...waiting.querySelectorAll("[aria-hidden='true']")];
    expect(open).toHaveTextContent("[");
    expect(open).toHaveClass("breathe", "mr-1");
    expect(close).toHaveTextContent("]");
    expect(close).toHaveClass("breathe", "ml-1");
    // No space between a bracket and its word, so no place to break.
    expect(waiting.textContent).toBe("[Preparing]");
  });
});

/**
 * R54·167: one primary per surface, and the width rule; R55·179–180: the
 * field box and the summary.
 */
function submit(tone?: "action" | "ink" | "chalk" | "secondary"): HTMLElement {
  render(
    <form>
      <SubmitButton
        label="Go"
        pendingLabel="Going"
        pending={false}
        tone={tone}
      />
    </form>,
  );
  return screen.getByRole("button", { name: "Go" });
}

/**
 * The value contract, read off disk at load. From the repo root, which is
 * vitest's cwd: in this file `import.meta.url` is not a file URL (Node
 * refused it), so `tokens.dom.test.tsx`'s `new URL` form does not work here.
 */
const TOKENS_JS = readFileSync("design/tokens.js", "utf8");

describe("the primary by surface, and its width (R54·167)", () => {
  it("follows tokens.js's RADIUS_RULES: pill, except the product-flow primary at RADIUS.card", () => {
    const rules = TOKENS_JS;
    // The rule this pins, read from the contract rather than restated.
    expect(rules).toMatch(
      /Filled action buttons are pill, with one exception \(round 54 #167\.3\): the product-flow primary \(pink caps\) is RADIUS\.card\./u,
    );
    expect(rules).toMatch(
      /hug the label \(SPACE\[6\] each side, 200 minimum\)/u,
    );
    for (const tone of ["ink", "chalk", "secondary"] as const) {
      const { unmount } = render(
        <form>
          <SubmitButton
            label={tone}
            pendingLabel="…"
            pending={false}
            tone={tone}
          />
        </form>,
      );
      expect([
        tone,
        screen.getByRole("button", { name: tone }).className,
      ]).toEqual([tone, expect.stringContaining("rounded-pill")]);
      unmount();
    }
    expect(submit("action")).toHaveClass(
      "rounded-card",
      "uppercase",
      "bg-action",
    );
  });

  const HUG_AT_WIDE = [
    "w-full",
    "wide:w-fit",
    "wide:min-w-50",
    "wide:in-data-[slot=sheet]:w-full",
    "wide:in-data-[slot=signed-out-panel]:w-full",
  ];

  it("draws the product flow's pink caps at RADIUS.card, 52 — the one filled button that is not a pill", () => {
    const button = submit();
    expect(button).toHaveClass(
      "rounded-card",
      "min-h-13",
      "bg-action",
      "font-display",
      "uppercase",
      ...HUG_AT_WIDE,
    );
    expect(button).not.toHaveClass("rounded-pill");
    // The minimum is the height: padding over the 24 line made it 56
    // (#697 R2-SHELL-14), and self-start pinned it to a row's top
    // (R2-ONB-10).
    expect(button.className.split(" ")).not.toContain("py-4");
    expect(button.className).not.toMatch(/self-start/);
  });

  it("draws account and confirm as the ink pill, 48", () => {
    const button = submit("ink");
    expect(button).toHaveClass(
      "rounded-pill",
      "min-h-control",
      "bg-ink",
      "text-ground",
      "font-bold",
      "px-6",
      ...HUG_AT_WIDE,
    );
    expect(button).not.toHaveClass("bg-action", "uppercase");
  });

  it("draws a hairline-pill submit for P2.5's Save, its border kept (R55·229)", () => {
    const button = submit("secondary");
    expect(button).toHaveAttribute("type", "submit");
    expect(button).toHaveClass(
      "target",
      "cursor-pointer",
      "rounded-pill",
      "border",
      "border-hairline",
      "bg-transparent",
      "min-h-control",
      "font-semibold",
      "text-ink",
      ...HUG_AT_WIDE,
    );
    // The filled tones' `border-none` would erase the hairline.
    expect(button).not.toHaveClass("border-none", "bg-ink", "bg-action");
  });

  it("keeps the filled tones borderless", () => {
    for (const tone of ["action", "ink", "chalk"] as const) {
      const { unmount } = render(
        <form>
          <SubmitButton
            label={tone}
            pendingLabel="…"
            pending={false}
            tone={tone}
          />
        </form>,
      );
      expect([
        tone,
        screen
          .getByRole("button", { name: tone })
          .classList.contains("border-none"),
      ]).toEqual([tone, true]);
      unmount();
    }
  });

  it("leaves the Desk's chalk pill at its own size, beside its row", () => {
    const button = submit("chalk");
    expect(button).not.toHaveClass("wide:min-w-50", "w-full");
  });

  it("gives a press that is not a submit the same ink pill", () => {
    expect(INK_PILL.split(" ")).not.toContain("target");
    expect(INK_PILL.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "cursor-pointer",
        "border-none",
        "text-body",
        "rounded-pill",
        "bg-ink",
        "min-h-control",
        ...HUG_AT_WIDE,
      ]),
    );
  });

  it("gives a failure band its own small pills, which hug at every width", () => {
    // A band is a notice inside the page, not its surface's primary, so
    // 167.2's width rule does not reach its buttons.
    for (const pill of [BAND_PILL, BAND_SECONDARY_PILL]) {
      const classes = pill.split(" ");
      expect(classes).not.toContain("target");
      expect(classes).toStrictEqual(
        expect.arrayContaining([
          "cursor-pointer",
          "rounded-pill",
          "border",
          "px-4",
          "py-3",
          "text-body",
        ]),
      );
      expect(classes).not.toContain("w-full");
      expect(classes).not.toContain("wide:min-w-50");
    }
    expect(BAND_PILL.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "border-ink",
        "bg-ink",
        "font-bold",
        "text-ground",
      ]),
    );
    // The secondary's hairline edge, `--hairline-2` in dark (R57·262).
    expect(BAND_SECONDARY_PILL.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "border-hairline",
        "dark:border-hairline-2",
        "bg-transparent",
        "font-semibold",
        "text-ink",
      ]),
    );
  });

  it("gives a product press that is not a submit the pink caps primary", () => {
    expect(ACTION_PRIMARY.split(" ")).not.toContain("target");
    expect(ACTION_PRIMARY.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "cursor-pointer",
        "text-body",
        "rounded-card",
        "bg-action",
        "min-h-13",
        "font-display",
        "uppercase",
        "text-accent-ink",
        ...HUG_AT_WIDE,
      ]),
    );
  });

  it("draws the secondary as the hairline pill, 48, on the same width rule", () => {
    expect(SECONDARY_PILL.split(" ")).not.toContain("target");
    expect(SECONDARY_PILL.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "cursor-pointer",
        "rounded-pill",
        "border",
        "border-hairline",
        // R57·262: --hairline-2 on every dark ground, as a field's edge.
        "dark:border-hairline-2",
        "bg-transparent",
        "min-h-control",
        "font-semibold",
        "text-ink",
        ...HUG_AT_WIDE,
      ]),
    );
  });

  it("gives a pill beside a name the same two looks, with no column width (R61·334.3)", () => {
    for (const pill of [INK_PILL_INLINE, SECONDARY_PILL_INLINE]) {
      const classes = pill.split(" ");
      expect(classes).not.toContain("target");
      expect(classes).toStrictEqual(
        expect.arrayContaining([
          "inline-flex",
          "cursor-pointer",
          "text-body",
          "min-h-control",
          "items-center",
          "justify-center",
          "rounded-pill",
          "px-6",
        ]),
      );
      // 167.2's rule is a column's: nothing here fills or sets a minimum.
      for (const width of HUG_AT_WIDE) expect(classes).not.toContain(width);
      expect(classes).not.toContain("w-full");
      expect(classes).not.toContain("flex");
    }
    expect(INK_PILL_INLINE.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "border-none",
        "bg-ink",
        "font-bold",
        "text-ground",
      ]),
    );
    expect(SECONDARY_PILL_INLINE.split(" ")).toStrictEqual(
      expect.arrayContaining([
        "border",
        "border-hairline",
        "dark:border-hairline-2",
        "bg-transparent",
        "font-semibold",
        "text-ink",
      ]),
    );
  });

  it("draws the pink pill in one size: 44 high, 24 a side, ink on pink (R61·334.1)", () => {
    expect(ACTION_PILL.split(" ")).toStrictEqual([
      "inline-flex",
      "min-h-11",
      "cursor-pointer",
      "items-center",
      "justify-center",
      "rounded-pill",
      "border-none",
      "bg-action",
      "px-6",
      "text-body",
      "font-bold",
      "text-accent-ink",
      "not-aria-disabled:hover:bg-action-hover",
      "not-aria-disabled:active:bg-action-hover",
    ]);
  });

  it("draws a round icon button with a hairline edge, on the ground (R61·334.4)", () => {
    expect(ICON_BUTTON.split(" ")).toStrictEqual([
      "grid",
      "size-11",
      "cursor-pointer",
      "place-items-center",
      "rounded-pill",
      "border",
      "border-hairline",
      // On a photo at both sites, so it carries its ground (Design 345).
      "bg-ground",
      "p-0",
      "text-ink",
      // Disabled keeps the edge and quiets the glyph.
      "aria-disabled:text-quiet",
      "dark:border-hairline-2",
    ]);
  });

  it("draws a pressed chip at 44 with 16 a side, ink when picked (R61·334.2)", () => {
    expect(CHIP.split(" ")).toStrictEqual([
      "inline-flex",
      "min-h-11",
      "cursor-pointer",
      "items-center",
      "justify-center",
      "rounded-pill",
      "border",
      "border-hairline",
      "bg-transparent",
      "px-4",
      "text-ink",
      "aria-pressed:border-ink",
      "aria-pressed:bg-ink",
      "aria-pressed:text-ground",
      "aria-pressed:hover:bg-ink-hover",
      "aria-pressed:active:bg-ink-hover",
    ]);
  });

  it("lets FormEnd take the ink pill", () => {
    render(
      <form>
        <FormEnd
          form={{
            failure: undefined,
            retry: vi.fn(),
            retryRef: createRef(),
            pending: false,
          }}
          label="Save"
          pendingLabel="Saving"
          tone="ink"
        />
      </form>,
    );
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass(
      "bg-ink",
      "rounded-pill",
    );
  });
});

describe("the field box and the summary (R55·179, 180)", () => {
  it("fills the box with the panel in both themes, edged by the hairline that shows on it", () => {
    render(
      <FormField name="plain" label="Plain">
        <input id="plain" />
      </FormField>,
    );
    const box = screen.getByLabelText("Plain").parentElement;
    expect(box).toHaveClass(
      "bg-panel",
      "border",
      "border-hairline",
      "dark:border-hairline-2",
    );
    expect(box).not.toHaveClass("bg-ground");
  });

  it("keeps the fill when it fails; only the edge goes to 2px ink", () => {
    render(
      <FormField name="plain" label="Plain" error="Add one.">
        <input id="plain" />
      </FormField>,
    );
    const box = screen.getByLabelText("Plain").parentElement;
    expect(box).toHaveClass(
      "bg-panel",
      "border-ink",
      "inset-ring-1",
      "inset-ring-ink",
    );
    // The message fills the field's width, so two in a row line up.
    expect(screen.getByText("Add one.").closest("span")).toHaveClass(
      "self-stretch",
      "bg-failure",
    );
  });

  it("draws a row's label one way and says it another when it is given both (#1634 A31)", () => {
    render(
      <FormErrorSummary
        rows={[
          { name: "a", label: "Name", message: "Add a name." },
          {
            name: "b",
            label: { shown: "Distance (mi)", said: "Distance in miles" },
            message: "Add a distance.",
          },
        ]}
        onFocusField={vi.fn()}
        summaryRef={createRef()}
      />,
    );
    const row = screen.getByRole("button", {
      name: "Distance in miles — Add a distance.",
    });
    expect(drawnText(row)).toBe("Distance (mi) — Add a distance.");
    // Words alone are drawn and said as they are.
    const words = screen.getByRole("button", { name: "Name — Add a name." });
    expect(drawnText(words)).toBe("Name — Add a name.");
  });

  it("sets the summary at an 8 rhythm, with 44 targets that add no height", () => {
    render(
      <FormErrorSummary
        rows={[
          { name: "a", label: "Name", message: "Add a name." },
          { name: "b", label: "Brand", message: "Add a brand." },
        ]}
        onFocusField={vi.fn()}
        summaryRef={createRef()}
      />,
    );
    const row = screen.getByRole("button", { name: /^Name/ });
    expect(row).toHaveClass("target", "py-3", "-my-3", "px-0");
    expect(row.closest("ul")).toHaveClass("gap-2");
    expect(row.closest("ul")?.parentElement).toHaveClass("gap-2");
    expect(row.closest("ul")?.parentElement).not.toHaveClass("gap-3");
  });
});
