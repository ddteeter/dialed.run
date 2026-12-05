import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FieldMessage, TextField } from "../../src/ui";
import type { FieldOf } from "../../src/ui/use-form-submit";

/**
 * #1123: a field's message the status region is saying is heard once.
 * It leaves a reader's way through the page while the region says it,
 * and its control still names it as its description, because the hidden
 * element is the one the control points at (a hidden node inside a
 * pointed-at one would drop out of the description in silence).
 */

const MESSAGE = "We couldn't find Portlnd. Check the spelling.";

const field: FieldOf = () => ({
  name: "city",
  readOnly: false,
  "aria-invalid": undefined,
  "aria-describedby": undefined,
  onInput: vi.fn(),
});

function cityField(isErrorHeard?: boolean) {
  return (
    <TextField
      name="city"
      label="Your city"
      value="Portlnd"
      onChange={vi.fn()}
      field={field}
      error={MESSAGE}
      isErrorHeard={isErrorHeard}
    />
  );
}

describe("FieldMessage's isHeard (#1123)", () => {
  it("hides the message itself, the element its id names", () => {
    const { container } = render(
      <FieldMessage name="city" error={MESSAGE} isHeard />,
    );
    const message = container.firstElementChild;

    expect(message).toHaveAttribute("id", "city-message");
    expect(message).toHaveAttribute("aria-hidden", "true");
    expect(message).toHaveTextContent(MESSAGE);
  });

  it("is read as before when nothing says it", () => {
    const { container } = render(<FieldMessage name="city" error={MESSAGE} />);

    expect(container.firstElementChild).not.toHaveAttribute("aria-hidden");
  });

  it("keeps the message as the field's description while the region says it", () => {
    render(cityField(true));
    const input = screen.getByLabelText("Your city");

    expect(input).toHaveAccessibleDescription(MESSAGE);
    const message = document.querySelector(
      `[id="${CSS.escape(input.getAttribute("aria-describedby") ?? "")}"]`,
    );
    expect(message).toHaveAttribute("aria-hidden", "true");
  });

  it("gives the message back to the page once the region has moved on", () => {
    const { rerender } = render(cityField(true));
    rerender(cityField(false));
    const input = screen.getByLabelText("Your city");
    const message = document.querySelector(
      `[id="${CSS.escape(input.getAttribute("aria-describedby") ?? "")}"]`,
    );

    expect(message).not.toHaveAttribute("aria-hidden");
    expect(input).toHaveAccessibleDescription(MESSAGE);
  });

  it("is not hidden by a field that does not say", () => {
    render(cityField());
    const input = screen.getByLabelText("Your city");
    const message = document.querySelector(
      `[id="${CSS.escape(input.getAttribute("aria-describedby") ?? "")}"]`,
    );

    expect(message).toHaveTextContent(MESSAGE);
    expect(message).not.toHaveAttribute("aria-hidden");
  });
});
