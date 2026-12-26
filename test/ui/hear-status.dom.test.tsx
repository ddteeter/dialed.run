import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { FormElement } from "../../src/ui/form";
import { useFormSubmit } from "../../src/ui/use-form-submit";
import { hearStatus } from "./hear-status";

const heard = hearStatus();

/**
A row whose form says it is done and then leaves, as a decided request's does.
*/
function Row({ name }: Readonly<{ name: string }>) {
  const [isGone, setIsGone] = useState(false);
  const form = useFormSubmit({
    schema: z.object({}),
    action: () => Promise.resolve(),
    onSuccess: () => {
      setIsGone(true);
    },
    successMessage: `${name} decided.`,
  });
  if (isGone) return <p>{name} left</p>;
  return (
    <section aria-label={name}>
      <FormElement
        form={form}
        dataPart="row"
        onSubmit={() => {
          void form.submit({});
        }}
      >
        <button type="submit">Decide {name}</button>
      </FormElement>
    </section>
  );
}

function decide(name: string): Promise<void> {
  return userEvent
    .setup()
    .click(screen.getByRole("button", { name: `Decide ${name}` }));
}

describe("what a status region said (#2318)", () => {
  it("is heard after the form that said it has left the page", async () => {
    render(<Row name="Ada" />);
    await decide("Ada");
    await screen.findByText("Ada left");

    expect(screen.queryByText("Ada decided.")).toBeNull();
    await heard("Ada decided.");
  });

  it("is waited for when it has not been said yet", async () => {
    render(<Row name="Ada" />);
    const hearing = heard("Ada decided.");
    await decide("Ada");
    await hearing;
  });

  it("is told apart by the row that said it, once both have left", async () => {
    render(
      <>
        <Row name="Ada" />
        <Row name="Ben" />
      </>,
    );
    const ada = screen.getByRole("region", { name: "Ada" });
    const ben = screen.getByRole("region", { name: "Ben" });
    await decide("Ada");
    await screen.findByText("Ada left");
    await decide("Ben");
    await screen.findByText("Ben left");

    await heard("Ada decided.", ada);
    await heard("Ben decided.", ben);
    vi.useFakeTimers();
    try {
      await expect(heard("Ada decided.", ben)).rejects.toThrow(
        "to include 'Ada decided.'",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("is heard from a region that arrives already speaking", async () => {
    const { rerender } = render(<p>Quiet</p>);
    rerender(<div role="status">Loaded.</div>);
    await heard("Loaded.");
  });

  it("is heard when a region changes its words in place", async () => {
    const { rerender } = render(<div role="status">One.</div>);
    rerender(<div role="status">Two.</div>);
    await heard("Two.");
  });

  it("is not what the page says outside a status region, or what an earlier test heard", async () => {
    render(<p>Loaded.</p>);
    vi.useFakeTimers();
    try {
      await expect(heard("Loaded.")).rejects.toThrow("to include 'Loaded.'");
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => {
      expect(screen.getByText("Loaded.")).toBeVisible();
    });
  });
});
