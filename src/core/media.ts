import { App, MarkdownPostProcessorContext, MarkdownRenderChild, TFile } from "obsidian";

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
  const re = new RegExp(`^\\s*${key}\\s*:`, "i");
  const index = inner.findIndex((line) => re.test(line));
  const out = inner.slice();
  if (index >= 0) {
    if (value === null) out.splice(index, 1);
    else out[index] = `${key}: ${value}`;
    return out;
  }
  if (value !== null) out.push(`${key}: ${value}`);
  return out;
}

export function extensionOf(path: string): string {
  const clean = path.split(/[?#]/)[0];
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

const YOUTUBE = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/i;
const VIMEO = /vimeo\.com\/(?:video\/)?(\d+)/i;

export function isEmbedUrl(url: string): boolean {
  return YOUTUBE.test(url) || VIMEO.test(url);
}

export function youtubeId(url: string): string | null {
  return url.match(YOUTUBE)?.[1] ?? null;
}

export function vimeoId(url: string): string | null {
  return url.match(VIMEO)?.[1] ?? null;
}

/**
 * Understands every way people write a media line:
 * `![[file.png]]`, `[[file.png]]`, `![alt](path or url)`, a bare URL, a bare file name,
 * `#EAAC08` (colour swatch) and `> some text` (note card).
 */
export function resolveMedia(app: App, raw: string, sourcePath: string): MediaRef | null {
  const text = raw.trim();
  if (!text) return null;

  if (/^#[0-9a-f]{3,8}$/i.test(text)) return { kind: "color", src: text, alt: text, raw, file: null };
  if (text.startsWith(">")) return { kind: "text", src: "", alt: text.replace(/^>\s?/, ""), raw, file: null };

  let target = text;
  let alt = "";
  const wiki = text.match(/^!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/);
  const markdown = text.match(/^!?\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)$/);
  if (wiki) {
    target = wiki[1].trim();
    const label = wiki[2]?.trim() ?? "";
    alt = /^\d+(x\d+)?$/.test(label) ? "" : label;
  } else if (markdown) {
    alt = markdown[1].trim();
    target = markdown[2].replace(/^<|>$/g, "");
  }

  if (/^(https?:|data:image\/)/i.test(target)) {
    let kind: MediaKind = "image";
    if (isEmbedUrl(target)) kind = "embed";
    else if (VIDEO_EXT.has(extensionOf(target))) kind = "video";
    return { kind, src: target, alt, raw, file: null };
  }

  let path = target.split("#")[0];
  if (markdown) {
    try {
      path = decodeURIComponent(path);
    } catch {
      /* keep the path as written */
    }
  }
  const file = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
  if (!file) return { kind: "missing", src: "", alt, raw: target, file: null };

  const ext = file.extension.toLowerCase();
  const kind: MediaKind = VIDEO_EXT.has(ext) ? "video" : "image";
  return { kind, src: app.vault.getResourcePath(file), alt, raw, file };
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
  return parseRatio(fallback, "16/9");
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
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#111" : "#fff";
}
