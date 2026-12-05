import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { JSX } from "react";
import { describe, expect, it } from "vitest";

import type { PhotoStep } from "../../src/ui/photo-step";
import { usePhotoPick } from "../../src/ui/use-photo-pick";

/**
 * #1117: W3 says its instructions through the screen's one status
 * region, and nothing it said may outlive the step. Once the step closes
 * (Use this photo, Cancel, or the sheet's own close) the region is
 * cleared, so a reader is not told to tap a photo grid that is gone.
 */

const blurred = new File(["blurred"], "kit.png", { type: "image/png" });

/**
 * W3's step, with what each of its ways out does.
 */
const step: PhotoStep = (_file, onReady, announce, onCancel) => (
  <>
    <button
      type="button"
      onClick={() => {
        announce("Auto-blur found nothing to cover.");
      }}
    >
      Say
    </button>
    <button
      type="button"
      onClick={() => {
        onReady(blurred);
      }}
    >
      Use this photo
    </button>
    <button type="button" onClick={onCancel}>
      Cancel
    </button>
  </>
);

/**
 * A host holding the screen's status, as F, Edit, Y and A2 do. Its
 * `onReady` may say a sentence of its own through the same region.
 */
function Host({
  readySays,
}: Readonly<{ readySays?: string | undefined }>): JSX.Element {
  const [said, setSaid] = useState("");
  const pick = usePhotoPick({
    renderPhotoStep: step,
    onReady: () => {
      if (readySays !== undefined) setSaid(readySays);
    },
  });
  return (
    <>
      <p role="status">{said}</p>
      <button
        type="button"
        onClick={() => {
          pick.pick(new File(["x"], "kit.png", { type: "image/png" }));
        }}
      >
        Pick
      </button>
      {pick.step(setSaid)}
    </>
  );
}

function openAndSay(): void {
  fireEvent.click(screen.getByRole("button", { name: "Pick" }));
  fireEvent.click(screen.getByRole("button", { name: "Say" }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Auto-blur found nothing to cover.",
  );
}

describe("usePhotoPick: W3's sentence ends with W3 (#1117)", () => {
  it("clears the status on Use this photo", () => {
    render(<Host />);
    openAndSay();
    fireEvent.click(screen.getByRole("button", { name: "Use this photo" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("clears the status on Cancel", () => {
    render(<Host />);
    openAndSay();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("clears the status when the sheet closes itself (Esc)", () => {
    render(<Host />);
    openAndSay();
    act(() => {
      fireEvent(
        screen.getByRole("dialog", { hidden: true }),
        new Event("close"),
      );
    });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps what the host says once the photo is ready, through the sheet's own close report", () => {
    render(<Host readySays="Photo held." />);
    openAndSay();
    fireEvent.click(screen.getByRole("button", { name: "Use this photo" }));
    expect(screen.getByRole("status")).toHaveTextContent("Photo held.");
    // The dialog reports its close after Use this photo shut it.
    act(() => {
      fireEvent(
        screen.getByRole("dialog", { hidden: true }),
        new Event("close"),
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent("Photo held.");
  });
});
