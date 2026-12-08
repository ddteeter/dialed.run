import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Dot, Dotted, dotted } from "../../src/ui/dotted";
import { drawnText, saidText } from "../modules/spoken-text";

describe("dotted (#1639 A9, A10)", () => {
  it("draws a middle dot between the facts and says a comma", () => {
    expect(dotted("Strava", "connected")).toStrictEqual({
      shown: "Strava · connected",
      said: "Strava, connected",
    });
    expect(dotted("1 person", "Spam", "Hate")).toStrictEqual({
      shown: "1 person · Spam · Hate",
      said: "1 person, Spam, Hate",
    });
  });

  it("leaves one fact as it is", () => {
    expect(dotted("Denied Nov 4")).toStrictEqual({
      shown: "Denied Nov 4",
      said: "Denied Nov 4",
    });
  });
});

describe("Dotted (#1639 A10)", () => {
  it("draws the dot hidden and says the comma", () => {
    const { container } = render(
      <p>
        <Dotted parts={["2 people", "Spam"]} />
      </p>,
    );
    const line = container.querySelector("p");
    expect(drawnText(line)).toBe("2 people · Spam");
    expect(saidText(line)).toBe("2 people, Spam");
    expect(line?.querySelector("[aria-hidden='true']")).toHaveTextContent(
      "2 people · Spam",
    );
  });

  it("renders one fact once, as text", () => {
    const { container } = render(
      <p>
        <Dotted parts={["Nobody reported this."]} />
      </p>,
    );
    const line = container.querySelector("p");
    expect(line?.getHTML()).toBe("Nobody reported this.");
  });
});

describe("Dot (#1639 A10)", () => {
  it("draws the dot hidden, spaced, and says a comma", () => {
    const { container } = render(
      <p>
        412 mi logged
        <Dot />3 of 5 dialed
      </p>,
    );
    const line = container.querySelector("p");
    expect(drawnText(line)).toBe("412 mi logged · 3 of 5 dialed");
    expect(saidText(line)).toBe("412 mi logged, 3 of 5 dialed");
    expect(line?.querySelector("[aria-hidden='true']")?.textContent).toBe(
      " · ",
    );
  });

  it("draws the dot as the line spaces it", () => {
    const { container } = render(
      <p>
        Fri
        <Dot shown={"\u{A0}· "} />
        7:30
      </p>,
    );
    const line = container.querySelector("p");
    expect(drawnText(line)).toBe("Fri\u{A0}· 7:30");
    expect(saidText(line)).toBe("Fri, 7:30");
  });
});
