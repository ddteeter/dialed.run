import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ProductLink } from "../../src/ui/ProductLink";

/**
 * Assembled rather than written as a literal: `unicorn/prefer-https`
 * rejects the literal, and a non-https link is precisely what these
 * assert gets refused.
 */
const INSECURE = ["http", "://example.com"].join("");

/**
`product_url` is nullable and the lint rules reject the literal.
*/
const NO_LINK = z.null().parse(JSON.parse("null"));

const GARMENT = "01J0000000000000000000GARM";

describe("a link a stranger typed", () => {
  it("carries its two rel values, in the same tab (R59·322)", () => {
    render(
      <ProductLink
        garmentId={GARMENT}
        url="https://janji.com/p/tee"
        label="Merino Tee"
      />,
    );

    const link = screen.getByRole("link", { name: "Merino Tee" });
    const rel = link.getAttribute("rel")?.split(" ") ?? [];
    // ugc says a runner wrote it; nofollow stops a closet being an SEO
    // donation. No new tab, so no opener to withhold.
    expect(rel).toStrictEqual(["ugc", "nofollow"]);
    expect(link).not.toHaveAttribute("target");
  });

  it("shows the bare domain beside the text", () => {
    render(
      <ProductLink
        garmentId={GARMENT}
        url="https://www.janji.com/p/tee"
        label="Merino Tee"
      />,
    );

    // A link whose text a stranger chose says nothing about where it
    // goes, and "check the status bar" is not a defence on a phone.
    expect(screen.getByText("janji.com")).toBeInTheDocument();
  });

  it("shows the real host, not a lookalike in the link text", () => {
    render(
      <ProductLink
        garmentId={GARMENT}
        url="https://totally-not-janji.example/x"
        label="janji.com"
      />,
    );

    // The label claims one thing and the host says another. Rendering the
    // host is exactly what makes that visible.
    expect(screen.getByText("totally-not-janji.example")).toBeInTheDocument();
  });
});

describe("where a link opens", () => {
  it("opens through /out, naming the garment and no URL (#1680)", () => {
    render(
      <ProductLink
        garmentId={GARMENT}
        url="https://janji.com/p/tee?ref=x"
        label="Tee"
      />,
    );

    // The route opens the garment's own stored link: the page hands it
    // nothing to follow, only the domain it printed, which `/out` holds
    // the link to.
    expect(screen.getByRole("link", { name: "Tee" }).getAttribute("href")).toBe(
      `/out/g_${GARMENT}?d=janji.com`,
    );
  });

  it("prints the domain of the stored link, whatever spelling was stored", () => {
    render(
      <ProductLink
        garmentId={GARMENT}
        url="https:nike.com/../../x"
        label="Pegasus"
      />,
    );

    expect(screen.getByText("nike.com")).toBeInTheDocument();
  });
});

describe("a link we cannot read", () => {
  it("renders no anchor at all", () => {
    render(
      <ProductLink
        garmentId={GARMENT}
        url="javascript:alert(1)"
        label="Looks fine"
      />,
    );

    // An <a href> to something unparseable would be us passing it on
    // anyway. https-only is enforced at save, so reaching here is a
    // stored oddity rather than a normal path.
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Looks fine")).toBeInTheDocument();
  });

  it("refuses a plain http link the same way", () => {
    render(<ProductLink garmentId={GARMENT} url={INSECURE} label="Old link" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("a garment with no link", () => {
  it("renders nothing at all", () => {
    const { container } = render(
      <ProductLink garmentId={GARMENT} url={NO_LINK} label="Rover Half-Zip" />,
    );

    // Not the label as plain text — that is what an unparseable URL gets,
    // and it is the right answer there because something WAS stored and a
    // reader should see what. Here nothing was stored, so there is
    // nothing to say.
    expect(container).toBeEmptyDOMElement();
  });
});

describe("a named piece with no link", () => {
  it("is its label alone, with no anchor and no domain", () => {
    const { container } = render(
      <ProductLink garmentId={GARMENT} url={undefined} label="Capilene" />,
    );

    // D's kit list names every piece, linked or not (round 43 #96); a
    // missing link is not a missing piece.
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(container).toHaveTextContent(/^Capilene$/);
  });
});

describe("a link to the app itself (SA-L14)", () => {
  it.each(["https://dialed.run/onboarding/done", "https://dialed.run./x"])(
    "draws no anchor for %s, only the label",
    (url) => {
      render(<ProductLink garmentId={GARMENT} url={url} label="Shop page" />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText("Shop page")).toBeDefined();
      expect(screen.queryByText("dialed.run")).toBeNull();
    },
  );
});
