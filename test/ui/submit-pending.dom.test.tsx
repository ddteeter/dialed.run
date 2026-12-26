import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { HandleForm } from "../../src/modules/account/handles/components/HandleForm";
import { useAuthForm } from "../../src/modules/auth/components/auth-page";
import { DURATION, SubmitButton, TextField, useFormSubmit } from "../../src/ui";

/**
 * A form that navigates on success keeps its button working until the
 * page has gone (#1254). The owner (2026-11-28): if it is going to
 * navigate away, the button stays in its transient "working" state until
 * it does, and goes back to its original state only if the runner stays.
 *
 * `useFormSubmit` holds `pending` and the double-submit guard through the
 * announce grace and the `onSuccess` it awaits. A navigating `onSuccess`
 * hands back the navigation's promise, so the form unmounts still pending.
 * One that stays settles, and the form comes to rest.
 *
 * Its own file because `form.dom.test.tsx` is the primitives' and is long
 * enough already.
 */

const schema = z.object({ name: z.string().min(1, "Name it.") });

function Harness({
  action,
  onSuccess,
}: Readonly<{
  action: () => Promise<unknown>;
  onSuccess?: () => Promise<void> | void;
}>) {
  const [name, setName] = useState("");
  const form = useFormSubmit({
    schema,
    action,
    successMessage: "Saved.",
    ...(onSuccess !== undefined && { onSuccess }),
  });
  return (
    <form
      ref={form.formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ name });
      }}
    >
      <p role="status">{form.status}</p>
      <TextField
        name="name"
        label="Name"
        value={name}
        onChange={setName}
        field={form.field}
        error={form.fieldErrors.name}
      />
      <SubmitButton label="Save" pendingLabel="Saving" pending={form.pending} />
    </form>
  );
}

/**
Longer than the hook's announce-then-move grace.
*/
async function pastTheGrace(): Promise<void> {
  await new Promise((resolve) => {
    globalThis.setTimeout(resolve, DURATION.instant * 3);
  });
}

const save = () => screen.getByRole("button", { name: /sav/i });

async function submitted(
  props: Parameters<typeof Harness>[0],
): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  render(<Harness {...props} />);
  await user.type(screen.getByLabelText("Name"), "Houdini");
  await user.click(save());
  await waitFor(() => {
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
  });
  return user;
}

describe("a success that navigates (#1254)", () => {
  it("stays pending until the navigation has settled", async () => {
    const navigation = Promise.withResolvers<undefined>();
    await submitted({
      action: () => Promise.resolve(undefined),
      onSuccess: () => navigation.promise,
    });

    // Announced, past the grace, and on its way: still working.
    await pastTheGrace();
    expect(save()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByLabelText("Name")).toHaveAttribute("readonly");

    navigation.resolve(undefined);
    await waitFor(() => {
      expect(save()).not.toHaveAttribute("aria-busy");
    });
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("readonly");
  });

  it("drops a second press while the navigation is under way", async () => {
    // The button says it is working, so the press it ignores is not a
    // silent drop: it is the double-submit guard (§5).
    const navigation = Promise.withResolvers<undefined>();
    const action = vi.fn(() => Promise.resolve(undefined));
    const user = await submitted({
      action,
      onSuccess: () => navigation.promise,
    });
    await pastTheGrace();

    await user.click(save());
    await pastTheGrace();
    expect(action).toHaveBeenCalledOnce();
    navigation.resolve(undefined);
  });

  it("says its success before it moves, while still pending", async () => {
    // Announce, then move (R-44) still holds: the sentence is in the
    // region by the time the navigation starts, and the button has not
    // come to rest under it.
    let busyWhenMoving: string | null = "";
    let saidWhenMoving = "";
    await submitted({
      action: () => Promise.resolve(undefined),
      onSuccess: () => {
        busyWhenMoving = save().getAttribute("aria-busy");
        saidWhenMoving = screen.getByRole("status").textContent;
      },
    });

    await waitFor(() => {
      expect(saidWhenMoving).toBe("Saved.");
    });
    expect(busyWhenMoving).toBe("true");
  });
});

describe("a success that stays", () => {
  it("comes to rest once the grace is over, and takes the next submit", async () => {
    const action = vi.fn(() => Promise.resolve(undefined));
    const user = await submitted({ action });

    await waitFor(() => {
      expect(save()).not.toHaveAttribute("aria-busy");
    });
    await user.click(save());
    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(2);
    });
  });
});

describe("the auth forms' hook", () => {
  it("passes a navigating success through, so log-in and sign-up stay pending", async () => {
    const navigation = Promise.withResolvers<undefined>();
    const { result } = renderHook(() =>
      useAuthForm({
        schema,
        action: () => Promise.resolve(),
        successMessage: "Logged in.",
        labels: { name: "Name" },
        onSuccess: () => navigation.promise,
      }),
    );

    void result.current.form.submit({ name: "Houdini" });
    await waitFor(() => {
      expect(result.current.form.status).toBe("Logged in.");
    });
    await pastTheGrace();
    expect(result.current.form.pending).toBe(true);

    navigation.resolve(undefined);
    await waitFor(() => {
      expect(result.current.form.pending).toBe(false);
    });
  });
});

describe("a form that hands its success up (onboarding's handle)", () => {
  it("keeps Next working until the handed-up navigation settles", async () => {
    // O0 hands `onClaimed` a navigation to O1. The form's own `settle`
    // sits between the hook and it, and must hand the promise back.
    const navigation = Promise.withResolvers<undefined>();
    const user = userEvent.setup();
    render(
      <HandleForm
        carry="page"
        claim={({ data }) =>
          Promise.resolve({ kind: "claimed", username: data.username })
        }
        submitLabel="Next"
        pendingLabel="Checking"
        successMessage="Username saved."
        onClaimed={() => navigation.promise}
      />,
    );
    await user.type(screen.getByRole("textbox"), "maya_runs");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Username saved.");
    });

    await pastTheGrace();
    expect(screen.getByRole("button", { name: "Checking" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    navigation.resolve(undefined);
    expect(
      await screen.findByRole("button", { name: "Next" }),
    ).not.toHaveAttribute("aria-busy");
  });
});
