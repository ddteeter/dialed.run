import { describe, expect, it } from "vitest";

import { linesOf, PASTE_LINK_CAP } from "../../src/modules/closet/drafts/lines";

const link = (n: number) => `https://shop.example/p/${String(n)}`;

describe("linesOf", () => {
  it("reads one link a line, trimmed, in the order pasted", () => {
    expect(linesOf(`  ${link(2)}  \n${link(1)}\r\n\t${link(3)}`)).toStrictEqual(
      {
        links: [link(2), link(1), link(3)],
        notLinks: [],
        overCap: [],
      },
    );
  });

  it("skips blank and space-only lines", () => {
    // Skipped, not kept as lines that aren't links.
    expect(linesOf(`\n   \n${link(1)}\n\n`)).toStrictEqual({
      links: [link(1)],
      notLinks: [],
      overCap: [],
    });
  });

  it("hands back a line that is not a web link, as typed and trimmed", () => {
    expect(
      linesOf(
        `${link(1)}\n  Harrier long sleeve \njavascript:alert(1)\nftp://shop.example/x`,
      ),
    ).toStrictEqual({
      links: [link(1)],
      notLinks: [
        "Harrier long sleeve",
        "javascript:alert(1)",
        "ftp://shop.example/x",
      ],
      overCap: [],
    });
  });

  it("normalizes a link as a save would: https, tracking gone", () => {
    expect(
      linesOf("http://shop.example/p/1?utm_source=mail&size=m").links,
    ).toStrictEqual(["https://shop.example/p/1?size=m"]);
  });

  it("skips a repeat, even one that differs only by tracking or scheme", () => {
    expect(
      linesOf(
        [
          link(1),
          `${link(1)}?utm_campaign=x`,
          link(2),
          link(1).replace("https", "http"),
        ].join("\n"),
      ).links,
    ).toStrictEqual([link(1), link(2)]);
  });

  it("reads up to the cap and leaves the rest, as typed, for the next paste", () => {
    const pasted = Array.from({ length: PASTE_LINK_CAP + 2 }, (_, n) =>
      link(n),
    );
    const extra = `  ${link(PASTE_LINK_CAP + 5)}?utm_source=x `;
    const read = linesOf([...pasted, pasted[0], extra, extra].join("\n"));
    expect(PASTE_LINK_CAP).toBe(50);
    expect(read.links).toStrictEqual(pasted.slice(0, PASTE_LINK_CAP));
    expect(read.overCap).toStrictEqual([
      link(PASTE_LINK_CAP),
      link(PASTE_LINK_CAP + 1),
      extra.trim(),
    ]);
    expect(read.notLinks).toStrictEqual([]);
  });
});
