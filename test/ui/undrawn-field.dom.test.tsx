import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  FormErrorSummary,
  FormFailureBand,
  FormStatus,
  SubmitButton,
  TextField,
} from "../../src/ui";
import { useFormSubmit } from "../../src/ui/use-form-submit";

/**
 * #1463: a server refusal of a field the form does not draw. A tab open
 * across a deploy that added a required field (Au5's `idempotencyKey`,
 * design 322) is refused for a key that is nowhere on screen. It is no fix
 * the runner can make, so it is the band's, as an issue that names no
 * field is, and never a summary row pointing at nothing.
 */

const schema = z.object({ name: z.string() });

/**
 * Rejects with `reason` exactly as given: a server function's refusal has
 * crossed a structured clone, so it is a plain object, not a ZodError.
 */
function rejectWith(reason: unknown): never {
  throw reason;
}

function Harness({
  reason,
  hasFormRef = true,
  labels = { name: "Name" },
  isLabelled = true,
}: Readonly<{
  reason: unknown;
  hasFormRef?: boolean;
  labels?: Record<string, string>;
  /**
  Whether the form passes `labels` at all.
  */
  isLabelled?: boolean;
}>) {
  const [name, setName] = useState("Houdini");
  const form = useFormSubmit({
    schema,
    action: async () => {
      await Promise.resolve();
      return rejectWith(reason);
    },
    successMessage: "Saved.",
    ...(isLabelled && { labels }),
  });
  return (
    <form
      ref={hasFormRef ? form.formRef : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ name });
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

const UNDRAWN = { path: ["idempotencyKey"], message: "Required" };
const DRAWN = { path: ["name"], message: "Give it a name." };

async function save(reason: unknown, hasFormRef = true) {
  const user = userEvent.setup();
  render(<Harness reason={reason} hasFormRef={hasFormRef} />);
  await user.click(screen.getByRole("button", { name: "Save" }));
}

describe("a refusal of a field the form does not draw (#1463)", () => {
  it("is the band's: Nothing saved, Try again, and no field to fix", async () => {
    await save({ issues: [UNDRAWN] });

    expect(
      await screen.findByRole("button", { name: "Try again" }),
    ).toBeVisible();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/^Nothing saved\. /u);
    expect(status).not.toHaveTextContent(/field/u);
    expect(screen.queryByText("idempotencyKey")).toBeNull();
    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });

  it("marks the drawn field alone when the refusal names both", async () => {
    await save({ issues: [UNDRAWN, DRAWN] });

    await waitFor(() => {
      expect(screen.getByLabelText("Name")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
    });
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
      DRAWN.message,
    );
    expect(screen.queryByText("idempotencyKey")).toBeNull();
    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("is drawn when the form labels it, with no control by its name", async () => {
    // VerdictForm's tags: labelled, so named in the summary, though no
    // control carries the key.
    const user = userEvent.setup();
    render(
      <Harness
        reason={{ issues: [UNDRAWN, DRAWN] }}
        labels={{ name: "Name", idempotencyKey: "Key" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: /Key/u })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing saved. 2 fields need a fix.",
    );
  });

  it("keeps every issue when the form passes no labels to check against", async () => {
    // DeleteAccount's reauth group is drawn only once its error exists.
    const user = userEvent.setup();
    render(<Harness reason={{ issues: [UNDRAWN] }} isLabelled={false} />);
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/field/u);
    });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("keeps every issue as a field error when the form holds no ref", async () => {
    // Every saving form is a FormShell or a DeskForm, which hold the ref;
    // without one there is nothing to look in, so the hook keeps what it
    // was given rather than guess.
    await save({ issues: [UNDRAWN] }, false);

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/field/u);
    });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

const item = z.object({ flag: z.string() });
const nested = z.object({ items: z.array(item) });

function NestedHarness({ reason }: Readonly<{ reason: unknown }>) {
  const form = useFormSubmit({
    schema: nested,
    action: async () => {
      await Promise.resolve();
      return rejectWith(reason);
    },
    successMessage: "Saved.",
  });
  return (
    <form
      ref={form.formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ items: [{ flag: "a" }, { flag: "b" }] });
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />
      {[0, 1].map((index) => (
        <TextField
          key={index}
          name={`items.${String(index)}.flag`}
          label={`Flag ${String(index + 1)}`}
          value=""
          onChange={() => {
            // A static row: only its name is under test.
          }}
          field={form.field}
        />
      ))}
      <SubmitButton label="Save" pendingLabel="Saving" pending={form.pending} />
    </form>
  );
}

describe("a refusal of a nested field the form draws", () => {
  it("joins the path with dots, so each row's field is its own", async () => {
    // `issue.path.join(".")`: a nested field's name is `items.0.flag`, and
    // keying on the first segment alone would collapse every item's flag
    // into one error. Read off the summary, which names a row by its key
    // when no label is given. Numbers in the path are why the segment
    // schema admits them.
    const user = userEvent.setup();
    render(
      <NestedHarness
        reason={{
          issues: [
            { path: ["items", 0, "flag"], message: "Pick one." },
            { path: ["items", 1, "flag"], message: "Pick another." },
          ],
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByRole("button", { name: /items\.0\.flag/u }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /items\.1\.flag/u }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Nothing saved. 2 fields need a fix.",
    );
  });
});
