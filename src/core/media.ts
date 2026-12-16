import { App, MarkdownPostProcessorContext, MarkdownRenderChild, TFile, normalizePath } from "obsidian";

export const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp", "ico", "tif", "tiff", "heic", "heif"]);
export const VIDEO_EXT = new Set(["mp4", "webm", "ogv", "mov", "m4v", "mkv"]);

export type MediaKind = "image" | "video" | "embed" | "color" | "text" | "missing";

export interface MediaRef {
  kind: MediaKind;
  /** Ready-to-use URL (resource path of a vault file, or an external link). */
  src: string;
  alt: string;
  raw: string;
  file: TFile | null;
  remote?: boolean;
  missingReason?: "not-media" | "not-found" | "invalid";
}

export interface BlockData {
  items: string[];
  options: Record<string, string>;
}

/**
 * Splits a code block into media lines and `key: value` option lines.
 * Only known keys count as options, so a line like `https://...` stays a media line.
 */
export function parseBlock(source: string, keys: readonly string[]): BlockData {
  const items: string[] = [];
  const options: Record<string, string> = {};
  for (const line of source.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    const match = text.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    const key = match?.[1].toLowerCase();
    if (match && key && keys.includes(key)) options[key] = match[2].trim();
    else items.push(text);
  }
  return { items, options };
}

export function toBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  if (["true", "yes", "on", "1"].includes(v)) return true;
  if (["false", "no", "off", "0"].includes(v)) return false;
  return fallback;
}

export function toNumber(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Rewrites (or adds, or removes when `value` is null) one `key: value` line. */
export function setOption(inner: string[], key: string, value: string | null): string[] {
  const isKey = (line: string) => /^\s*([A-Za-z][\w-]*)\s*:/.exec(line)?.[1].toLowerCase() === key.toLowerCase();
  const seen: number[] = [];
  inner.forEach((line, i) => { if (isKey(line)) seen.push(i); });
  const last = seen[seen.length - 1];
  if (last === undefined) return value === null ? inner.slice() : [...inner, key + ": " + value];
  return inner.flatMap((line, i) => !isKey(line) ? [line] : i === last && value !== null ? [key + ": " + value] : []);
}

export function extensionOf(path: string): string {
  const clean = path.split(/[?#]/)[0];
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

export function parseWebUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url;
  } catch {
    // Not a supported web address.
  }
  return null;
}

export function youtubeId(value: string): string | null {
  const url = parseWebUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  if (host === "youtu.be") id = parts[0] ?? null;
  else if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"].includes(host)) {
    id = parts[0] === "watch" ? url.searchParams.get("v") : ["embed", "shorts", "live"].includes(parts[0]) ? parts[1] ?? null : null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export function vimeoId(value: string): string | null {
  const url = parseWebUrl(value);
  if (!url || !["vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(url.hostname)) return null;
  const match = url.pathname.match(/^\/(?:video\/)?(\d+)(?:\/|$)/);
  return match?.[1] ?? null;
}

export function isEmbedUrl(url: string): boolean {
  return !!(youtubeId(url) || vimeoId(url));
}

export const LINK_TOKEN = /!?\[\[[^\]\r\n]+\]\]|!?\[(?:\\[^\r\n]|[^\]\\\r\n])*\]\(\s*(?:<[^>\r\n]+>|[^\s)]+)(?:\s+"[^"\r\n]*")?\s*\)|https?:\/\/[^\s<>]+/gi;
const MARKDOWN_LINK = /^!?\[((?:\\.|[^\]\\])*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)$/;
const INLINE_IMAGE = /^data:image\/(?:png|jpe?g|webp|gif|avif|bmp|svg\+xml)[;,]/i;
const WEB_IMAGE = new Set([...IMAGE_EXT, "apng"]);

function resolveFile(app: App, path: string, sourcePath: string, moves: Readonly<Record<string, string>>): TFile | null {
  const direct = app.vault.getAbstractFileByPath(normalizePath(path));
  if (direct instanceof TFile) return direct;
  // For explicit paths, check recorded moves before Obsidian might fall back to
  // a different file of the same name. Never mask a real file at the old path.
  const known = path.includes("/") ? null : app.metadataCache.getFirstLinkpathDest(path, sourcePath);
  if (known) return known;
  const relativeBase = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1) : "";
  const candidates = [normalizePath(path), normalizePath(relativeBase + path)];
  for (const candidate of candidates) {
    let current = candidate;
    for (let count = 0; count < 12; count++) {
      const next = Object.prototype.hasOwnProperty.call(moves, current) ? moves[current] : null;
      if (typeof next !== "string" || !next || next === current) break;
      current = next;
      const hit = app.vault.getAbstractFileByPath(next);
      if (hit instanceof TFile) return hit;
    }
  }
  return app.metadataCache.getFirstLinkpathDest(path, sourcePath);
}

/** Resolve note syntax without causing a load or changing the written link. */
export function resolveMedia(app: App, raw: string, sourcePath: string, moves: Readonly<Record<string, string>> = {}): MediaRef | null {
  const text = raw.trim();
  if (!text) return null;

  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text)) return { kind: "color", src: text, alt: text, raw, file: null };
  if (text.startsWith(">")) return { kind: "text", src: "", alt: text.replace(/^>\s?/, ""), raw, file: null };

  let target = text;
  let alt = "";
  const wiki = text.match(/^!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/);
  const markdown = text.match(MARKDOWN_LINK);
  if (wiki) {
    target = wiki[1].trim();
    const label = wiki[2]?.trim() ?? "";
    alt = /^\d+(x\d+)?$/.test(label) ? "" : label;
  } else if (markdown) {
    alt = markdown[1].replace(/\\([\\[\]])/g, "$1").trim();
    target = markdown[2].replace(/^<|>$/g, "");
  }

  const missing = (reason: NonNullable<MediaRef["missingReason"]>): MediaRef =>
    ({ kind: "missing", src: "", alt, raw: target, file: null, missingReason: reason });
  const url = parseWebUrl(target);
  if (url) {
    const ext = extensionOf(url.pathname);
    // Explicit Markdown images and extensionless HTTPS image endpoints remain
    // compatible; media elements never open an arbitrary webpage as a provider.
    const kind: MediaKind = isEmbedUrl(url.href) ? "embed" : VIDEO_EXT.has(ext) ? "video" : "image";
    if (kind === "image" && ext && !WEB_IMAGE.has(ext) && ext !== "php" && !text.startsWith("![")) return missing("not-media");
    return { kind, src: url.href, alt, raw, file: null, remote: true };
  }
  if (INLINE_IMAGE.test(target)) return { kind: "image", src: target, alt, raw, file: null };
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return missing("invalid");

  let path = target.split("#")[0];
  if (markdown) {
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep the link as originally written.
    }
  }
  const file = path && resolveFile(app, path, sourcePath, moves);
  if (!file) return missing("not-found");
  const ext = file.extension.toLowerCase();
  if (!VIDEO_EXT.has(ext) && !IMAGE_EXT.has(ext) && ext !== "apng") return missing("not-media");
  return { kind: VIDEO_EXT.has(ext) ? "video" : "image", src: app.vault.getResourcePath(file), alt, raw, file };
}

export function mediaLabel(ref: MediaRef): string {
  return ref.alt || ref.file?.basename || parseWebUrl(ref.src)?.hostname || ref.raw.slice(0, 90);
}

/** Runs `fn` when the rendered block is removed from the page. */
export function onUnload(ctx: MarkdownPostProcessorContext, el: HTMLElement, fn: () => void): void {
  const child = new MarkdownRenderChild(el);
  child.onunload = fn;
  ctx.addChild(child);
}

/** What a disabled module shows instead of its block: the plain code, untouched. */
export function renderRaw(lang: string, source: string, el: HTMLElement): void {
  const pre = el.createEl("pre");
  pre.createEl("code", { cls: `language-${lang}`, text: source });
}

/** "16/9", "16:9", "1.5" or "auto". Returns null for auto. */
export function parseRatio(value: string | undefined, fallback: string): string | null {
  const v = (value ?? fallback).trim().toLowerCase();
  if (v === "auto") return null;
  const pair = v.match(/^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/);
  if (pair) return `${pair[1]} / ${pair[2]}`;
  if (/^\d+(\.\d+)?$/.test(v)) return v;
  return v === fallback.trim().toLowerCase() ? "16 / 9" : parseRatio(fallback, "16/9");
}

/** Picks black or white text for a given background colour. */
export function readableOn(hex: string): string {
  let h = hex.replace("#", "");
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return "#fff";
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const linear = (color: number) => {
    const channel = color / 255;
    return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  };
  const luminance = linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722;
  return luminance > 0.179 ? "#000" : "#fff";
}
