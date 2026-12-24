import { ok, spec } from "../../dsl";

/**
 * Covers: closet.paste-link
 */
export default spec(
  "a pasted link is read once, and text that is no link is refused",
  { surfaces: ["api"] },
  async ({ runner, expect }) => {
    const link = `https://shop.example.com/${runner.handle}`;

    expect(await runner.closet.pasteLink("a blue tee")).toStrictEqual({
      ok: false,
      reason: "invalid",
      field: "url",
    });
    const read = ok(await runner.closet.pasteLink(link));

    expect(read.state).toBe("pending");
    expect(ok(await runner.closet.pasteLink(link))).toStrictEqual(read);
    expect(await runner.closet.linkRead(read.readId)).toStrictEqual(read);
  },
);
