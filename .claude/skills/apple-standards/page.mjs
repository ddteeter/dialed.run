// Prints one of Apple's guideline pages as plain text.
//   node page.mjs <slug>          a Human Interface Guidelines page, e.g. sheets
//   node page.mjs review <n>      an App Review Guidelines section, e.g. 1.2
// The site's pages are rendered in the browser; this reads the JSON behind them.

const HIG = "https://developer.apple.com/design/human-interface-guidelines/";
const HIG_DATA =
  "https://developer.apple.com/tutorials/data/design/human-interface-guidelines/";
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
    if (node.type === "heading") out.push(`\n## ${node.text}`);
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

async function hig(slug) {
  const response = await get(`${HIG_DATA}${slug}.json`);
  const data = await response.json();
  const out = blocks(data.primaryContentSections ?? [], data.references, []);
  if (out.length === 0) fail(`no text found on ${HIG}${slug}`);
  console.log(`# ${data.metadata.title}\n${HIG}${slug}\n${out.join("\n")}`);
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
else if (/^[a-z0-9-]+$/.test(page ?? "")) await hig(page);
else fail("usage: node page.mjs <slug> | node page.mjs review <number>");
