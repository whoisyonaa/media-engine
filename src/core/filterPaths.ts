/** Text destinations that Obsidian normally indexes. Code blocks belong to their own consumers. */
export function openNoteLinkTargets(markdown: string): string[] {
  const result: string[] = [];
  let fence = "";
  for (const line of markdown.split("\n")) {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (fence[0] === marker[1][0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
      continue;
    }
    if (fence) continue;
    const links = /\[\[([^|\]#]+)(?:[|#][^\]]*)?\]\]|\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
    for (const match of line.matchAll(links)) {
      let path = match[1] ?? match[2].replace(/^<|>$/g, "").split("#")[0];
      try {
        if (!match[1]) path = decodeURIComponent(path);
      } catch {
        // Malformed encodings are not rewritten here.
      }
      path = path.trim();
      if (path && !/^[a-z][a-z0-9+.-]*:/i.test(path)) result.push(path);
    }
  }
  return result;
}

/** Keep full-path aliases bounded, flattened, and ordered by most recent move. */
export function rememberMediaMove(
  aliases: Readonly<Record<string, string>>,
  source: string,
  destination: string,
  limit = 512,
): Record<string, string> {
  if (source === destination || !source || !destination) return Object.fromEntries(Object.entries(aliases).slice(-limit));
  const entries: [string, string][] = [];
  for (const [original, oldTarget] of Object.entries(aliases)) {
    if (original === source) continue;
    const target = oldTarget === source ? destination : oldTarget;
    if (original !== target) entries.push([original, target]);
  }
  entries.push([source, destination]);
  return Object.fromEntries(entries.slice(-Math.max(1, limit)));
}
