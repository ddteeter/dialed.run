// Prints one of Apple's guideline pages as plain text.
//   node page.mjs <slug>          a Human Interface Guidelines page, e.g. sheets
//   node page.mjs <slug> --all    the same, with other platforms and links kept
//   node page.mjs list <word>     the pages whose name or title holds the word
//   node page.mjs review <n>      an App Review Guidelines section, e.g. 1.2
// The site's pages are rendered in the browser; this reads the JSON behind them.

const HIG = "https://developer.apple.com/design/human-interface-guidelines/";
const HIG_DATA =
  "https://developer.apple.com/tutorials/data/design/human-interface-guidelines/";
const HIG_INDEX =
  "https://developer.apple.com/tutorials/data/index/design--human-interface-guidelines";
const REVIEW = "https://developer.apple.com/app-store/review/guidelines/";

const [page, section] = process.argv.slice(2);

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) fail(`${response.status} for ${url}`);
  return response;
}

function inline(node, references) {
  if (Array.isArray(node))
    return node.map((n) => inline(n, references)).join("");
  if (!node || typeof node !== "object") return "";
  if (node.type === "reference")
    return node.title ?? references[node.identifier]?.title ?? node.identifier;
  return node.text ?? node.code ?? inline(node.inlineContent ?? [], references);
}

function blocks(node, references, out) {
  if (Array.isArray(node)) {
    for (const child of node) blocks(child, references, out);
  } else if (node && typeof node === "object") {
    if (node.type === "heading")
      out.push(`\n${"#".repeat(node.level)} ${node.text}`);
    else if (node.type === "paragraph")
      out.push(inline(node.inlineContent, references));
    else if (node.type === "table") {
      for (const row of node.rows) {
        const cells = row.map((cell) => {
          const lines = [];
          blocks(cell, references, lines);
          return lines.join(" ");
        });
        out.push(cells.join(" | "));
      }
    } else
      for (const child of Object.values(node)) blocks(child, references, out);
  }
  return out;
}

const PLATFORM = /^(?:iOS|iPadOS|macOS|tvOS|visionOS|watchOS)$/;

// A section to leave out: links and history, or one for other platforms only.
function skipped(title) {
  if (title === "Resources" || title === "Change log") return true;
  const names = title.split(/, | and /);
  return names.every((n) => PLATFORM.test(n)) && !names.includes("iOS");
}

function forIphone(lines) {
  let hiddenBelow = Infinity;
  return lines.filter((line) => {
    const heading = /^\n(#+) (.*)$/.exec(line);
    if (heading && heading[1].length <= hiddenBelow)
      hiddenBelow = skipped(heading[2]) ? heading[1].length : Infinity;
    return hiddenBelow === Infinity;
  });
}

async function hig(slug, all) {
  const response = await get(`${HIG_DATA}${slug}.json`);
  const data = await response.json();
  const { references } = data;
  const text = blocks(data.primaryContentSections ?? [], references, []);
  if (text.length === 0) fail(`no text found on ${HIG}${slug}`);
  const summary = inline(data.abstract ?? [], references);
  const body = all ? text : forIphone(text);
  console.log(
    `# ${data.metadata.title}\n${HIG}${slug}\n${summary}\n${body.join("\n")}`,
  );
}

async function list(word) {
  const data = await (await get(HIG_INDEX)).json();
  const found = new Set();
  const walk = (nodes) => {
    for (const node of nodes) {
      const slug = node.path?.split("/").pop();
      if (slug && `${slug} ${node.title}`.toLowerCase().includes(word))
        found.add(`${slug}  ${node.title}`);
      walk(node.children ?? []);
    }
  };
  walk(Object.values(data.interfaceLanguages).flat());
  if (found.size === 0) fail(`no page name holds "${word}"`);
  console.log([...found].join("\n"));
}

const ENTITIES = { "&amp;": "&", "&nbsp;": " ", "&lt;": "<", "&gt;": ">" };

async function review(number) {
  if (!/^\d+(\.\d+)*$/.test(number ?? ""))
    fail("name a section by number: node page.mjs review 1.2");
  const html = await (await get(REVIEW)).text();
  const anchors = [...html.matchAll(/<\w+[^>]*\sid="(\d+(?:\.\d+)*)"/g)];
  const start = anchors.findIndex((a) => a[1] === number);
  if (start === -1) fail(`no section ${number} on ${REVIEW}`);
  const next = anchors
    .slice(start + 1)
    .find((a) => !a[1].startsWith(`${number}.`));
  const text = html
    .slice(anchors[start].index, next?.index ?? html.indexOf("</main>"))
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/&(?:amp|nbsp|lt|gt);/g, (e) => ENTITIES[e])
    .replaceAll(/[ \t]+/g, " ")
    .replaceAll(/\s*\n\s*/g, "\n");
  console.log(
    `# App Review Guidelines ${number}\n${REVIEW}#${number}\n${text}`,
  );
}

if (page === "review") await review(section);
else if (page === "list") await list((section ?? "").toLowerCase());
else if (/^[a-z0-9-]+$/.test(page ?? "")) await hig(page, section === "--all");
else
  fail(
    "usage: node page.mjs <slug> | node page.mjs list <word> | node page.mjs review <number>",
  );
