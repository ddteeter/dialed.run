/**
 * The primitives' `no-restricted-syntax` selectors (#793, #794), fed real
 * snippets. They land at zero hits, and a selector whose regex fails open
 * also reports zero, so a clean `npm run lint` proves nothing about them.
 * This asks ESLint for the composed rule a given file actually gets (the
 * replace-not-merge trap at the top of `eslint.config.js` is exactly how a
 * selector goes quietly missing) and lints each snippet with it.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint, Linter } from "eslint";
import jsxA11y from "eslint-plugin-jsx-a11y-x";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const eslint = new ESLint();

const restriction = z.object({ selector: z.string(), message: z.string() });

const ruleEntry = z.tuple([z.literal(2)]).rest(restriction);

const restrictionsSchema = z.object({
  rules: z.object({ "no-restricted-syntax": ruleEntry }),
});

/**
 * The `no-restricted-syntax` entry the config gives `path`.
 */
async function restrictionsFor(path: string): Promise<Linter.RuleEntry> {
  const config: unknown = await eslint.calculateConfigForFile(path);
  return restrictionsSchema.parse(config).rules["no-restricted-syntax"];
}

/**
 * The messages `code` draws from the restrictions `path` gets.
 */
async function messagesIn(path: string, code: string): Promise<string[]> {
  const linter = new Linter();
  return linter
    .verify(
      code,
      {
        files: ["**/*.tsx"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: { "no-restricted-syntax": await restrictionsFor(path) },
      },
      { filename: "probe.tsx" },
    )
    .map((message) => message.message);
}

const FEED = "src/modules/feed/following/components/Feed.tsx";
const AUTH = "src/modules/auth/components/Landing.tsx";

const BRACKETS = /Draw bracket notation with <Bracketed>/u;
const ARBITRARY = /No arbitrary values/u;
const MONO = /Use <Mono>, or MONO_CLASS/u;

describe("the bracket selectors", () => {
  it.each([
    ["typed as text", "const a = <span>[reports]</span>;"],
    ["opened as text", "const a = <span>[</span>;"],
    ["a template tag", "const a = <span>{`[${tag}]`}</span>;"],
    ["a string tag", 'const a = <span>{"[reports]"}</span>;'],
  ])("say no to a bracket %s", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([
      expect.stringMatching(BRACKETS),
    ]);
  });

  it.each([
    ["Bracketed", "const a = <Bracketed>reports</Bracketed>;"],
    ["a template that is not a tag", "const a = <span>{`${n} [km]`}</span>;"],
    ["an attribute", 'const a = <input pattern="[a-z]+" />;'],
  ])("leave %s alone", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([]);
  });

  it("reach the auth module, which skips the cross-lane rules", async () => {
    expect(
      await messagesIn(AUTH, "const a = <span>[reports]</span>;"),
    ).toStrictEqual([expect.stringMatching(BRACKETS)]);
    expect(
      await messagesIn(AUTH, 'const a = <span className="text-[11px]" />;'),
    ).toStrictEqual([]);
  });

  it("spare an exempt file, and keep every other rule there", async () => {
    // form.tsx is exempt from the brackets alone: the arbitrary-value
    // rule still reaches it, which a second exemption block replacing
    // the first would have silently undone.
    const form = "src/ui/form.tsx";
    expect(await messagesIn(form, "const a = <span>[</span>;")).toStrictEqual(
      [],
    );
    expect(
      await messagesIn(form, 'const a = <span className="text-[11px]" />;'),
    ).toStrictEqual([expect.stringMatching(ARBITRARY)]);
  });
});

describe("the mono selectors", () => {
  it.each([
    ["an attribute", 'const a = <a className="font-mono text-mono-xs" />;'],
    ["a const", 'const LINK = "underline font-mono text-mono-sm";'],
    ["a template", "const a = <a className={`${b} font-mono`} />;"],
  ])("say no to font-mono typed in %s", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([
      expect.stringMatching(MONO),
    ]);
  });

  it.each([
    [
      "the constant",
      "const a = <a className={`${MONO_CLASS.xs} underline`} />;",
    ],
    ["a breakpoint's switch", 'const a = <a className="desk:font-mono" />;'],
    ["a longer name", 'const a = <a className="font-mono-ish" />;'],
  ])("leave %s alone", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([]);
  });

  it("reach the auth module, and leave src/ui, where the ramp lives", async () => {
    const code = 'const a = <a className="font-mono text-mono-xs" />;';
    expect(await messagesIn(AUTH, code)).toStrictEqual([
      expect.stringMatching(MONO),
    ]);
    expect(await messagesIn("src/ui/Sheet.tsx", code)).toStrictEqual([]);
    // An exempt file under src/ui keeps its mono exemption too.
    expect(await messagesIn("src/ui/form.tsx", code)).toStrictEqual([]);
  });
});

const PILL = /Use the pill constants from ui/u;

describe("the pill selectors", () => {
  it.each([
    [
      "an ink copy",
      'const a = <button className="target rounded-pill bg-ink px-5 font-bold" />;',
    ],
    [
      "a hairline copy in a const, in another order",
      'const B = "font-semibold border rounded-pill cursor-pointer px-6";',
    ],
    [
      "a template, in one of its quasis",
      "const a = <a className={`target rounded-pill font-bold ${b}`} />;",
    ],
  ])("say no to %s", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([
      expect.stringMatching(PILL),
    ]);
  });

  it.each([
    ["the constant", "const a = <button className={`target ${INK_PILL}`} />;"],
    [
      "a chip, which sets no weight",
      'const a = <button className="target rounded-pill px-3 text-quiet" />;',
    ],
    [
      "a badge, which is not a control",
      'const a = <span className="rounded-pill px-2 font-bold" />;',
    ],
    [
      "a seam's chip",
      'const a = <a className="target-seam rounded-pill font-semibold" />;',
    ],
    [
      "another radius",
      'const a = <a className="target rounded-card font-bold" />;',
    ],
  ])("leave %s alone", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([]);
  });

  it("reach the auth module, and spare an exempt file", async () => {
    const code =
      'const a = <a className="target rounded-pill bg-ink font-bold" />;';
    // Landing was exempt while its pink pill had no ruled kind. R61·334
    // named it (`ACTION_PILL`), so the rule reaches Landing as it does
    // any auth file (#835).
    expect(await messagesIn(AUTH, code)).toStrictEqual([
      expect.stringMatching(PILL),
    ]);
    expect(
      await messagesIn("src/modules/auth/components/SystemState.tsx", code),
    ).toStrictEqual([expect.stringMatching(PILL)]);
    // And the pink pill itself, typed by hand there, is a copy now.
    expect(
      await messagesIn(
        AUTH,
        'const a = <a className="target rounded-pill bg-action px-6 font-bold text-accent-ink" />;',
      ),
    ).toStrictEqual([expect.stringMatching(PILL)]);
    expect(
      await messagesIn("src/modules/auth/components/google-button.tsx", code),
    ).toStrictEqual([]);
  });
});

const LIST = /Give a list drawn without markers role="list"/u;

describe("the list selector (D-225, #1544)", () => {
  it.each([
    [
      "a list-none list",
      'const a = <ul className="m-0 list-none p-0"><li /></ul>;',
    ],
    ["an ordered one", 'const a = <ol className="list-none"><li /></ol>;'],
    [
      "a class from a constant",
      "const a = <ul className={KIT[variant]}><li /></ul>;",
    ],
    [
      "a class from a prop",
      "const a = <ul className={className}>{items}</ul>;",
    ],
    [
      "a list the preflight alone strips",
      'const a = <ul className="sr-only"><li /></ul>;',
    ],
    ["a bare list", "const a = <ol><li /></ol>;"],
    [
      "an attribute on its own line",
      'const a = (\n  <ol\n    data-part="steps"\n    className="m-0 list-none"\n  >\n    <li />\n  </ol>\n);',
    ],
    [
      "the role on an item, not the list",
      'const a = <ul className="list-none"><li role="list" /></ul>;',
    ],
    ["another role", 'const a = <ul role="menu"><li /></ul>;'],
  ])("say no to %s", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([
      expect.stringMatching(LIST),
    ]);
  });

  it.each([
    [
      "the role",
      'const a = <ul role="list" className="m-0 list-none p-0"><li /></ul>;',
    ],
    [
      "the role beside a constant",
      'const a = <ol role="list" className={STEPS}><li /></ol>;',
    ],
    [
      "bullets",
      'const a = <ul className="m-0 flex list-disc flex-col pl-6"><li /></ul>;',
    ],
    ["numbers", 'const a = <ol className="list-decimal pl-6"><li /></ol>;'],
    [
      "a marker class inside a longer name",
      'const a = <ul role="list" className="list-disclosure"><li /></ul>;',
    ],
    [
      "a summary's list-none",
      'const a = <summary className="list-none">More</summary>;',
    ],
    ["another element", 'const a = <div className="list-none" />;'],
  ])("leave %s alone", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([]);
  });

  it("does not read a marker into a longer class name", async () => {
    expect(
      await messagesIn(
        FEED,
        'const a = <ul className="list-disclosure"><li /></ul>;',
      ),
    ).toStrictEqual([expect.stringMatching(LIST)]);
  });

  it("reaches the auth module, src/ui and the files exempt from other groups", async () => {
    const code = 'const a = <ul className="list-none"><li /></ul>;';
    for (const path of [AUTH, "src/ui/Sheet.tsx", "src/ui/form.tsx"]) {
      expect(await messagesIn(path, code)).toStrictEqual([
        expect.stringMatching(LIST),
      ]);
    }
  });
});

const INLINE_SCRIPT = /No inline <script> in JSX/u;
const INNER_HTML = /No dangerouslySetInnerHTML/u;
const SCRIPT_ELEMENT = /No script elements built at runtime/u;

describe("the inline-script selectors (#849)", () => {
  it.each([
    [
      "an inline JSX script",
      "const a = <script>{code}</script>;",
      INLINE_SCRIPT,
    ],
    [
      "a typed one",
      'const a = <script type="module">{code}</script>;',
      INLINE_SCRIPT,
    ],
    [
      "markup from a string",
      "const a = <div dangerouslySetInnerHTML={{ __html: html }} />;",
      INNER_HTML,
    ],
    [
      "a script element built at runtime",
      'const s = document.createElement("script");',
      SCRIPT_ELEMENT,
    ],
    [
      "one from a destructured createElement",
      'const s = createElement("script");',
      SCRIPT_ELEMENT,
    ],
    [
      "one named in capitals",
      'const s = document.createElement("SCRIPT");',
      SCRIPT_ELEMENT,
    ],
    [
      "one named by a template",
      "const s = document.createElement(`script`);",
      SCRIPT_ELEMENT,
    ],
    [
      "one from another document",
      'const s = frame.contentDocument.createElement("script");',
      SCRIPT_ELEMENT,
    ],
    [
      "one by namespace",
      'const s = document.createElementNS(SVG, "script");',
      SCRIPT_ELEMENT,
    ],
    [
      "React's createElement",
      'const s = React.createElement("script", { children: code });',
      SCRIPT_ELEMENT,
    ],
    [
      "the JSX runtime's call",
      'const s = jsx("script", { children: code });',
      SCRIPT_ELEMENT,
    ],
    [
      "a fragment from a string",
      "const f = document.createRange().createContextualFragment(html);",
      /createContextualFragment|fragment's scripts/u,
    ],
    ["document.write", "document.write(html);", /document\.write/u],
  ])("say no to %s", async (_kind, code, message) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([
      expect.stringMatching(message),
    ]);
  });

  it.each([
    ["a script that loads a file", 'const a = <script src="/a.js" />;'],
    ["another element", 'const s = document.createElement("div");'],
    ["a script in a string", 'const html = "<script>x</script>";'],
    ["a template with a hole", "const s = document.createElement(`${tag}`);"],
    [
      "an element by namespace",
      'const s = document.createElementNS(SVG, "g");',
    ],
    ["a write to a stream", "stream.write(chunk);"],
  ])("leave %s alone", async (_kind, code) => {
    expect(await messagesIn(FEED, code)).toStrictEqual([]);
  });

  it("reaches the auth module, src/ui and the files exempt from other groups", async () => {
    const code = "const a = <script>{code}</script>;";
    for (const path of [AUTH, "src/ui/Sheet.tsx", "src/ui/form.tsx"]) {
      expect(await messagesIn(path, code)).toStrictEqual([
        expect.stringMatching(INLINE_SCRIPT),
      ]);
    }
  });

  it("spares Turnstile's loader only the script element it loads by src", async () => {
    const turnstile = "src/ui/Turnstile.tsx";
    expect(
      await messagesIn(
        turnstile,
        'const s = document.createElement("script");',
      ),
    ).toStrictEqual([]);
    expect(
      await messagesIn(turnstile, "const a = <script>{code}</script>;"),
    ).toStrictEqual([expect.stringMatching(INLINE_SCRIPT)]);
    for (const code of [
      'const s = createElement("script");',
      'const s = document.createElement("SCRIPT");',
      'const s = document.createElementNS(SVG, "script");',
      "document.write(html);",
    ]) {
      expect(await messagesIn(turnstile, code)).toHaveLength(1);
    }
  });
});

const allowedRoles = z.record(z.string(), z.array(z.string()));

const redundantRolesEntry = z.tuple([z.literal(2), allowedRoles]);

const redundantRolesSchema = z.object({
  rules: z.object({ "jsx-a11y-x/no-redundant-roles": redundantRolesEntry }),
});

/**
 * The messages `code` draws from `no-redundant-roles` as the config sets
 * it for the app's components.
 */
async function redundantRoleMessages(code: string): Promise<string[]> {
  const config: unknown = await eslint.calculateConfigForFile(FEED);
  const rule =
    redundantRolesSchema.parse(config).rules["jsx-a11y-x/no-redundant-roles"];
  return new Linter()
    .verify(
      code,
      {
        files: ["**/*.tsx"],
        plugins: { "jsx-a11y-x": jsxA11y },
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: { "jsx-a11y-x/no-redundant-roles": rule },
      },
      { filename: "probe.tsx" },
    )
    .map((message) => message.message);
}

describe("the redundant-role rule (D-225)", () => {
  it.each([
    ["ul", '<ul role="list"><li /></ul>'],
    ["ol", '<ol role="list"><li /></ol>'],
  ])("lets %s say role=list", async (_tag, element) => {
    expect(await redundantRoleMessages(`const a = ${element};`)).toStrictEqual(
      [],
    );
  });

  it.each([
    ["an item's listitem", '<li role="listitem" />'],
    ["a button's button", '<button role="button" />'],
  ])("still refuses %s", async (_kind, element) => {
    expect(await redundantRoleMessages(`const a = ${element};`)).toHaveLength(
      1,
    );
  });
});
