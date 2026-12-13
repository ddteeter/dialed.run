import { describe, expect, it } from "vitest";

import { openGraphExtractor } from "../../src/modules/enrichment/rungs/og";

const PAGE = new URL("https://shop.example.com/p");

function meta(property: string, content: string): string {
  return `<meta property="${property}" content="${content}">`;
}

describe("the Open Graph rung", () => {
  it("reads title, image and site name", () => {
    const html = `<html><head>
      ${meta("og:title", "Rover Half-Zip")}
      ${meta("og:image", "https://cdn.example.com/rover.jpg")}
      ${meta("og:site_name", "Janji")}
    </head></html>`;

    expect(openGraphExtractor.extract(PAGE, html)).toStrictEqual({
      name: "Rover Half-Zip",
      brand: "Janji",
      imageUrl: "https://cdn.example.com/rover.jpg",
    });
  });

  it("reads a tag with the attributes the other way round", () => {
    // Plenty of themes emit content before property.
    const html = `<meta content="Rover Half-Zip" property="og:title">`;
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it("reads a name with an apostrophe in it, whole", () => {
    // The bug the tokenizer replaced: `content=["']([^"']*)["']` stopped at
    // the first apostrophe, and on nine of the 22 eval pages the name
    // reached the row as `Men` or `M`. Every running-apparel catalogue is
    // full of "Men's" and "Women's", so this was not an edge case.
    const html = meta("og:title", "Men's WoolTech Half Tights");
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe(
      "Men's WoolTech Half Tights",
    );
  });

  it("decodes an entity in the value, as a browser would", () => {
    // `Arc&#39;teryx` is what the page carries; `Arc'teryx` is the brand.
    const html = `${meta("og:title", "7&quot; Shorts")}${meta("og:site_name", "Arc&#39;teryx")}`;
    expect(openGraphExtractor.extract(PAGE, html)).toStrictEqual({
      name: '7" Shorts',
      brand: "Arc'teryx",
    });
  });

  it("does not read a tag that is commented out", () => {
    const html = `<!-- ${meta("og:title", "Old name")} -->${meta("og:title", "Rover Half-Zip")}`;
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it("reads single-quoted attributes", () => {
    const html = `<meta property='og:title' content='Rover Half-Zip'>`;
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it("keeps the first of a repeated tag", () => {
    // A page that says og:title twice meant the first; taking the last would
    // pick up whatever a plugin appended.
    const html = `${meta("og:title", "Rover Half-Zip")}${meta("og:title", "Buy now")}`;
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it("treats an empty content attribute as no value", () => {
    // An empty tag is not a name, and storing "" would satisfy the
    // fill-only-what-is-blank rule and block a better rung later.
    const html = `${meta("og:title", "")}${meta("og:image", "https://cdn.example.com/a.jpg")}`;
    const extracted = openGraphExtractor.extract(PAGE, html);
    expect(extracted?.name).toBeUndefined();
    expect(extracted?.imageUrl).toBe("https://cdn.example.com/a.jpg");
  });

  it("ignores a property that is not an og one, even when it collides", () => {
    // `property="title"` lands on the same key `og:title` would, and first
    // occurrence wins — so a rung that skipped the prefix check would take
    // this one and never see the real tag behind it.
    const html = `<meta property="title" content="Wrong">${meta(
      "og:title",
      "Rover Half-Zip",
    )}`;
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it("lets a later tag win when the first has no content", () => {
    // `<meta property="og:title">` with no content must not claim the key —
    // storing an empty value would block the real one behind it.
    const html = `<meta property="og:title">${meta("og:title", "Rover Half-Zip")}`;
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it("never reads og:description, however tempting it looks", () => {
    // The rung's one rule. A description asks only for a percentage beside
    // words to fool parseComposition — "20% off" becomes a fibre called
    // "off". Prose is the model's job.
    const html = `${meta("og:title", "Rover Half-Zip")}${meta(
      "og:description",
      "88% polyester. 20% off today!",
    )}`;
    const extracted = openGraphExtractor.extract(PAGE, html);
    expect(extracted?.fabricComposition).toBeUndefined();
    expect(extracted?.name).toBe("Rover Half-Zip");
  });

  it("says nothing for a page with no og tags at all", () => {
    expect(
      openGraphExtractor.extract(PAGE, "<html><body>a page</body></html>"),
    ).toBeUndefined();
  });

  it("is the og rung", () => {
    expect(openGraphExtractor.rung).toBe("og");
  });

  it("steps over meta tags that carry neither attribute", () => {
    // `<meta charset>` and `<meta name=viewport>` are on every page and have
    // no property or content. Skipping them is the behaviour that makes the
    // guards real rather than decorative.
    const html = `<html><head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width">
      ${meta("og:title", "Rover Half-Zip")}
    </head></html>`;
    expect(openGraphExtractor.extract(PAGE, html)).toStrictEqual({
      name: "Rover Half-Zip",
    });
  });
});

function page(title: string, og: string): string {
  return `<html><head><title>${title}</title>${meta("og:title", og)}</head><body><svg><title>Cart</title></svg></body></html>`;
}

describe("the Open Graph rung: a tag the whole site carries (design 364)", () => {
  const RW = new URL(
    "https://www.runningwarehouse.com/Brooks-Ghost-17/descpage-BG17M06.html",
  );
  it("reads the <title> when og:title shares no word with it or the address", () => {
    const html = page(
      "Brooks Ghost 17 Men's Shoes Black/Grey/White | Running Warehouse",
      "Contact us via LiveChat!",
    );
    expect(openGraphExtractor.extract(RW, html)?.name).toBe(
      "Brooks Ghost 17 Men's Shoes Black/Grey/White | Running Warehouse",
    );
  });

  it("keeps an og:title that shares a word with the <title>", () => {
    const html = page("Rover Half-Zip | Shop", "The Rover");
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("The Rover");
  });

  it("keeps an og:title that shares a word with the address, under a shop-only <title>", () => {
    const html = page("Janji", "Rover Half-Zip");
    const url = new URL("https://janji.com/products/rover-half-zip");
    expect(openGraphExtractor.extract(url, html)?.name).toBe("Rover Half-Zip");
    // The host is not the address's words: a shop's name there proves nothing.
    const host = new URL("https://rover.example.com/p/1");
    expect(openGraphExtractor.extract(host, html)?.name).toBe("Janji");
  });

  it("reads whichever of the two the page has", () => {
    expect(
      openGraphExtractor.extract(PAGE, "<title> Rover Tee </title>")?.name,
    ).toBe("Rover Tee");
    expect(
      openGraphExtractor.extract(PAGE, meta("og:title", "Rover Tee"))?.name,
    ).toBe("Rover Tee");
    expect(
      openGraphExtractor.extract(
        PAGE,
        `<title> </title>${meta("og:title", "Rover Tee")}`,
      )?.name,
    ).toBe("Rover Tee");
  });

  it("compares words, not case or punctuation", () => {
    const html = page("ROVER, half-zip", "rover!");
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("rover!");
  });

  it("folds case to lower case, where ß is not SS", () => {
    // "STRASSE" in lower case is "strasse", and "Straße" is "straße": no
    // word is shared, so the <title> names the page.
    const html = page("STRASSE | Shop", "Straße Tee");
    expect(openGraphExtractor.extract(PAGE, html)?.name).toBe("STRASSE | Shop");
  });
});
