import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ControlFailureBand,
  FailureBand,
  FormFailureBand,
  FormStatus,
  SubmitButton,
  TextField,
} from "../../src/ui";
import { useFormSubmit } from "../../src/ui/use-form-submit";

/**
 * #1123: a band whose words the status region is saying is heard once.
 * Its kicker and message leave a reader's way through the page while the
 * region says them, and come back when it moves on; Try again is never
 * hidden, because it is the one thing on the band to press.
 */

function bandParts() {
  const band = document.querySelector("[data-part='failure-band']");
  const [kicker, message] = band?.children ?? [];
  return { kicker, message };
}

describe("FailureBand's isHeard (#1123)", () => {
  it("hides the kicker and the message, never Try again", () => {
    render(
      <FailureBand
        kicker="Nothing saved"
        message="The connection dropped."
        onRetry={vi.fn()}
        isHeard
      />,
    );
    const { kicker, message } = bandParts();

    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(kicker).toHaveTextContent("Nothing saved");
    expect(message).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveTextContent("The connection dropped.");
    expect(message).toHaveClass("text-body");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("reads Try again with the message it retries, hidden or not (#1639 A12)", () => {
    render(
      <FailureBand
        kicker="Not found yet"
        message="Couldn't look that up."
        onRetry={vi.fn()}
        isHeard
      />,
    );
    const retry = screen.getByRole("button", { name: "Try again" });

    expect(retry).toHaveAccessibleDescription("Couldn't look that up.");
    expect(retry.getAttribute("aria-describedby")).toBe(
      bandParts().message?.id,
    );
  });

  it("names its message by the id it is given, for a retry outside the band", () => {
    render(
      <>
        <FailureBand
          kicker="Not signed in"
          message="Couldn't reach us."
          messageId="band-message"
          onRetry={vi.fn()}
        />
        <button type="submit" aria-describedby="band-message">
          Try again
        </button>
      </>,
    );

    expect(bandParts().message).toHaveAttribute("id", "band-message");
    const retries = screen.getAllByRole("button", { name: "Try again" });
    for (const retry of retries) {
      expect(retry).toHaveAccessibleDescription("Couldn't reach us.");
    }
  });

  it("is read as drawn when nothing says it", () => {
    render(
      <FailureBand
        kicker="Didn't load"
        message="We had a problem on our end."
      />,
    );
    const { kicker, message } = bandParts();

    expect(kicker).not.toHaveAttribute("aria-hidden");
    expect(message).not.toHaveAttribute("aria-hidden");
  });

  it("is hidden through a control's failure", () => {
    render(
      <ControlFailureBand
        failure={{
          kicker: "Not sent",
          message: "Try in a minute.",
          isHeard: true,
        }}
        onRetry={vi.fn()}
      />,
    );

    expect(bandParts().message).toHaveAttribute("aria-hidden", "true");
  });

  it("is hidden through a form's failure, under the form's own kicker", () => {
    render(
      <FormFailureBand
        failure={{
          kind: "server",
          message: "We had a problem on our end.",
          isHeard: true,
        }}
        onRetry={vi.fn()}
      />,
    );
    const { kicker, message } = bandParts();

    expect(kicker).toHaveTextContent("Nothing saved");
    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveAttribute("aria-hidden", "true");
  });
});

const schema = z.object({ name: z.string() });

function Harness({ action }: Readonly<{ action: () => Promise<unknown> }>) {
  const [name, setName] = useState("");
  const form = useFormSubmit({ schema, action, successMessage: "Saved." });
  return (
    <form
      ref={form.formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ name });
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <TextField
        name="name"
        label="Name"
        value={name}
        onChange={setName}
        field={form.field}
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

describe("useFormSubmit's failure, heard (#1123)", () => {
  it("hides the band's words while the region says them, and gives them back on the first input", async () => {
    const user = userEvent.setup();
    render(
      <Harness action={() => Promise.reject(new Error("network went away"))} />,
    );

    await user.click(screen.getByRole("button", { name: "Save" }));
    const status = screen.getByRole("status");
    await waitFor(() => {
      expect(status).toHaveTextContent(/^Nothing saved\. /u);
    });
    const { kicker, message } = bandParts();
    expect(status).toHaveTextContent(
      `Nothing saved. ${message?.textContent ?? ""}`,
    );
    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveAttribute("aria-hidden", "true");

    await user.type(screen.getByLabelText("Name"), "H");

    expect(status).toBeEmptyDOMElement();
    expect(bandParts().kicker).not.toHaveAttribute("aria-hidden");
    expect(bandParts().message).not.toHaveAttribute("aria-hidden");
    expect(bandParts().message).toHaveTextContent(/./u);
  });
});
