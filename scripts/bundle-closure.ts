/**
 * The files a first visit downloads: the entry chunk and every chunk it
 * imports statically, directly or through another (#1679, design 363).
 *
 * The browser fetches each of those before the entry runs, so they are one
 * cost however the bundler splits them. vite 8.3 split the first load into
 * 44 files; vite 8.4's Rolldown merges most of them into the entry. A
 * budget on the entry file alone read that move as growth, and missed a
 * sibling chunk that grew. A dynamic `import("./x.js")` is not followed:
 * that chunk loads when something asks for it.
 */

/**
 * The chunk files a built chunk imports statically: `import … from
 * "./x.js"`, a bare `import "./x.js"`, and `export … from "./x.js"`, as a
 * minifier writes them. Only `./` paths, which is how one chunk names
 * another in the same assets folder.
 */
export function staticImports(text: string): string[] {
  const found = text.matchAll(
    /(?:^|[;\s}])(?:import|export)\b[^"'();]*["']\.\/([\w.-]+\.js)["']/gu,
  );
  return [...new Set([...found].map((match) => match[1] ?? ""))];
}

/**
 * The entry and every chunk it reaches by static imports, each once, in
 * the order they were found.
 */
export function firstLoad(
  entry: string,
  read: (name: string) => string,
): string[] {
  const reached = new Set([entry]);
  const pending = [entry];
  while (pending.length > 0) {
    const imports = staticImports(read(pending.shift() ?? ""));
    for (const imported of imports) {
      if (reached.has(imported)) continue;
      reached.add(imported);
      pending.push(imported);
    }
  }
  return [...reached];
}
