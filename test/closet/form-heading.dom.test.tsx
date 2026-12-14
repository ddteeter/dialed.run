import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { FormHeading } from "../../src/modules/closet/components/GarmentForm";
import type { GarmentFormValues } from "../../src/modules/closet/form-schema";

/**
 * F's one heading on a page and in a sheet (#1106): a sheet's title is the
 * heading while there is a form, and the saved piece's name is the heading
 * once there is none, in a sheet as on a page.
 */
const SAVED: GarmentFormValues = {
  brand: "Patagonia",
  name: "Houdini Jacket",
  category: "top",
  type: "",
  size: "M",
  color: "blue",
  colorName: "",
  colorHex: "",
  visibilityLevel: "",
  productUrl: "",
  gender: "",
  layer: "outer",
  weight: "light",
  fabric: "synthetic",
  windResistant: true,
  waterResistant: false,
};

describe("FormHeading", () => {
  it("is the page's heading on a page", () => {
    render(<FormHeading heading="Add a piece" isInSheet={false} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Add a piece" }),
    ).toBeVisible();
  });

  it("leaves the heading to the sheet's title while there is a form", () => {
    const { container } = render(
      <FormHeading heading="Add a piece" isInSheet />,
    );

    expect(screen.queryByRole("heading")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });

  it("names the saved piece in a sheet, as on a page", () => {
    render(<FormHeading heading="Add a piece" isInSheet saved={SAVED} />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Patagonia Houdini Jacket",
      }),
    ).toHaveAttribute("data-state", "saved");
  });
});
