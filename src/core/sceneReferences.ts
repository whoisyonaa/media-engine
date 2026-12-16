export function parseSceneTime(input: string): number | null {
  const text = input.trim();
  if (!/^(?:\d+:){0,2}\d+(?:\.\d{1,3})?$/.test(text)) return null;
  const parts = text.split(":").map(Number);
  if (parts.slice(1).some((part) => part >= 60)) return null;
  const value = parts.reduce((total, part) => total * 60 + part, 0);
  return Number.isFinite(value) && value <= 86400 ? value : null;
}

export function sceneLabel(input: string): string {
  return input.replace(/\s+/g, " ").trim().slice(0, 140)
    .replace(/[\\\x60*_[\]<>#!|~&]/g, "\\$&");
}

export function scenePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function sceneLink(path: string, label: string): string {
  return "[" + sceneLabel(label) + "](<" + scenePath(path) + ">)";
}

export function makeSceneClip(path: string, label: string, start: number, end: number): string {
  const fence = String.fromCharCode(96).repeat(3);
  return ["### " + sceneLabel(label), "", sceneLink(path, label), "", fence + "video",
    sceneLink(path, "Video"), "start: " + start, "end: " + end, fence].join("\n");
}

/** Only collect media lines in known Media Engine fences; ignore other fenced examples. */
export function sceneMediaBlockTargets(source: string): string[] {
  const targets: string[] = [];
  let fence: { marker: string; length: number; media: boolean } | undefined;
  for (const line of source.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
    if (marker?.[1]) {
      if (!fence) {
        fence = { marker: marker[1][0], length: marker[1].length, media: /^(?:video|carousel|moodboard)$/.test(marker[2].trim()) };
      } else if (marker[1][0] === fence.marker && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined;
      }
      continue;
    }
    if (!fence?.media) continue;
    const value = line.trim();
    const wiki = value.match(/^!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/);
    const markdown = value.match(/^!?\[.*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)$/);
    let target = wiki?.[1]?.trim() ?? markdown?.[1]?.replace(/^<|>$/g, "") ?? value;
    if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/|[>#])/i.test(target)) continue;
    target = target.split("#")[0];
    if (markdown) {
      try { target = decodeURIComponent(target); } catch { /* Keep an undecodable name unchanged. */ }
    }
    if (target) targets.push(target);
  }
  return targets;
}
