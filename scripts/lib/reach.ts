/**
Every node reachable from `starts`, the starts included, where `nextOf`
names the nodes one step on from a node.
*/
export function reachBy<Node>(
  starts: Iterable<Node>,
  nextOf: (node: Node) => Iterable<Node>,
): Set<Node> {
  const seen = new Set(starts);
  const queue = [...seen];
  for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
    for (const next of nextOf(node)) {
      if (seen.has(next)) {
        continue;
      }

      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

/**
Each file, with the files that import it by any of these edges.
*/
export function reversed(
  edges: Iterable<readonly [string, Iterable<string>]>,
): Map<string, string[]> {
  const importers = new Map<string, string[]>();
  for (const [file, imports] of edges) {
    for (const imported of imports) {
      const known = importers.get(imported);
      if (known === undefined) importers.set(imported, [file]);
      else known.push(file);
    }
  }
  return importers;
}
