import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { GarmentWords } from "../../src/modules/closet/components/GarmentWords";

/**
 * #1124: closet words drawn as they are and said as words, only where
 * they need it.
 */
describe("GarmentWords", () => {
  it("draws L/S and says long-sleeve", () => {
    const { container } = render(
      <p>
        <GarmentWords drawn="No L/S crews yet." />
      </p>,
    );
    const paragraph = container.querySelector("p");
    expect(paragraph?.querySelector("[aria-hidden='true']")).toHaveTextContent(
      "No L/S crews yet.",
    );
    expect(paragraph?.querySelector(".sr-only")).toHaveTextContent(
      "No long-sleeve crews yet.",
    );
  });

  it("is the words alone where nothing needs saying differently", () => {
    const { container } = render(
      <p>
        <GarmentWords drawn="No tops yet." />
      </p>,
    );
    expect(container.querySelector("p")?.getHTML()).toBe("No tops yet.");
  });
});
