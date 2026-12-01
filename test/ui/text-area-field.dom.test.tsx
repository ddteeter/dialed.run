import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { TextAreaField } from "../../src/ui";
import type { FieldProps } from "../../src/ui/use-form-submit";

const field = (name: string): FieldProps => ({
  name,
  readOnly: false,
  "aria-invalid": undefined,
  "aria-describedby": undefined,
  onInput: () => {
    // Nothing to clear.
  },
});

function Held({ error }: Readonly<{ error?: string }>) {
  const [value, setValue] = useState("");
  return (
    <>
      <TextAreaField
        name="text"
        label="Product links"
        rows={8}
        placeholder="https://"
        hint="One link per line, up to 50."
        value={value}
        onChange={setValue}
        field={field}
        error={error}
      />
      <output>{value}</output>
    </>
  );
}

describe("TextAreaField", () => {
  it("is a many-line box, labelled, for addresses: no wrap, no correction", () => {
    render(<Held />);
    const box = screen.getByRole("textbox", { name: "Product links" });
    expect(box.tagName).toBe("TEXTAREA");
    expect(box).toHaveAttribute("name", "text");
    expect(box).toHaveAttribute("rows", "8");
    expect(box).toHaveAttribute("wrap", "off");
    expect(box).toHaveAttribute("spellcheck", "false");
    expect(box).toHaveAttribute("autocapitalize", "off");
    expect(box).toHaveAttribute("autocorrect", "off");
    expect(box).toHaveAttribute("placeholder", "https://");
    expect(box).toHaveAccessibleDescription("One link per line, up to 50.");
    expect(box).toHaveClass("font-mono", "text-mono-md");
  });

  it("hands every line typed to its owner", async () => {
    render(<Held />);
    await userEvent.type(
      screen.getByRole("textbox"),
      "https://a.example/1{enter}https://a.example/2",
    );
    expect(screen.getByRole("textbox")).toHaveValue(
      "https://a.example/1\nhttps://a.example/2",
    );
  });

  it("says its error, and is marked invalid by its box", () => {
    render(<Held error="Paste fewer links at once." />);
    const box = screen.getByRole("textbox");
    expect(box).toHaveAccessibleDescription(/Paste fewer links at once\./u);
    expect(box.closest("[data-invalid]")).toHaveAttribute(
      "data-invalid",
      "true",
    );
  });
});
