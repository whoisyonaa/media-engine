import { App, Editor, Modal, Notice, TFile, setIcon } from "obsidian";
import type { EventRef } from "obsidian";
import { t } from "../i18n";
import { IMAGE_EXT, LINK_TOKEN, VIDEO_EXT, parseWebUrl } from "./media";

export interface PickerOptions {
  title: string;
  kind: "image" | "video";
  multiple: boolean;
  allowUrl: boolean;
  confirmLabel?: string;
  sourcePath: string;
  onChoose: (lines: string[]) => void;
}

type Position = ReturnType<Editor["getCursor"]>;
interface IndexedFile { file: TFile; path: string; normalized: string }

const PAGE_SIZE = 48;
const MAX_RENDERED = 192;
const searchKey = (s: string) => s.normalize("NFKC").toLowerCase();

export class MediaPickerModal extends Modal {
  private readonly selected = new Map<string, TFile>();
  private readonly files = new Map<string, IndexedFile>();
  private readonly events: EventRef[] = [];
  private sorted: IndexedFile[] | null = null;
  private query = "";
  private onlyFolder = false;
  private limit = PAGE_SIZE;
  private timer = 0;
  private openNow = false;
  private grid!: HTMLElement;
  private status!: HTMLElement;
  private more!: HTMLButtonElement;
  private counter: HTMLElement | null = null;
  private confirm: HTMLButtonElement | null = null;

  constructor(app: App, private readonly options: PickerOptions) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, options } = this;
    this.openNow = true;
    this.titleEl.setText(options.title);
    contentEl.addClass("me-picker");
    this.modalEl.addClass("me-picker-modal");

    const tools = contentEl.createDiv({ cls: "me-picker-tools" });
    const searchTitle = options.kind === "image" ? t("picker.searchImages") : t("picker.searchVideos");
    const search = tools.createEl("input", { cls: "me-picker-search", attr: { type: "search", placeholder: searchTitle, "aria-label": searchTitle } });
    search.addEventListener("input", () => {
      this.query = searchKey(search.value.trim());
      this.limit = PAGE_SIZE;
      this.schedule();
    });
    const parent = this.folder();
    if (parent) {
      const label = tools.createEl("label", { cls: "me-picker-scope" });
      const scope = label.createEl("input", { attr: { type: "checkbox" } });
      label.createSpan({ text: t("picker.thisFolder") });
      scope.addEventListener("change", () => {
        this.onlyFolder = scope.checked;
        this.limit = PAGE_SIZE;
        this.renderGrid();
      });
    }

    if (options.allowUrl) {
      const row = contentEl.createDiv({ cls: "me-picker-url" });
      const url = row.createEl("input", { attr: { type: "url", placeholder: t("picker.url"), "aria-label": t("picker.linkLabel") } });
      const use = row.createEl("button", { text: t("picker.useLink"), attr: { type: "button" } });
      const submit = () => {
        const value = url.value.trim();
        if (!parseWebUrl(value)) {
          new Notice(t("picker.badLink"));
          url.focus();
          return;
        }
        this.finish([value]);
      };
      use.addEventListener("click", submit);
      url.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submit();
        }
      });
    }

    this.status = contentEl.createDiv({ cls: "me-picker-results", attr: { role: "status" } });
    this.grid = contentEl.createDiv({ cls: "me-picker-grid" });
    this.more = contentEl.createEl("button", { cls: "me-picker-more", text: t("picker.more"), attr: { type: "button" } });
    this.more.addEventListener("click", () => {
      const oldLimit = this.limit;
      this.limit = Math.min(MAX_RENDERED, this.limit + PAGE_SIZE);
      this.renderGrid();
      this.grid.querySelectorAll<HTMLButtonElement>("button")[oldLimit]?.focus();
    });

    if (options.multiple) {
      const footer = contentEl.createDiv({ cls: "me-picker-footer" });
      this.counter = footer.createSpan({ cls: "me-picker-count", attr: { role: "status" } });
      this.confirm = footer.createEl("button", { cls: "mod-cta", text: options.confirmLabel ?? t("picker.insert"), attr: { type: "button" } });
      this.confirm.addEventListener("click", () => {
        const files = [...this.selected.values()].filter((file) => this.app.vault.getAbstractFileByPath(file.path) === file);
        if (!files.length) return;
        this.finish(files.map((file) => this.line(file)));
      });
    }

    // Only an explicitly opened picker enumerates the vault. Keystrokes reuse the index.
    for (const file of this.app.vault.getFiles()) this.upsert(file);
    const vault = this.app.vault;
    this.events.push(
      vault.on("create", (file) => {
        if (file instanceof TFile && this.upsert(file)) this.schedule();
      }),
      vault.on("delete", (file) => {
        const changed = this.files.delete(file.path);
        if (changed) {
          this.selected.delete(file.path);
          this.sorted = null;
          this.updateCounter();
          this.schedule();
        }
      }),
      vault.on("rename", (file, old) => {
        if (!(file instanceof TFile)) return;
        const removed = this.files.delete(old);
        const selected = this.selected.delete(old);
        const added = this.upsert(file);
        if (selected && added) this.selected.set(file.path, file);
        if (removed || added) {
          this.sorted = null;
          this.updateCounter();
          this.schedule();
        }
      }),
    );
    this.updateCounter();
    this.renderGrid();
    search.focus();
  }

  onClose(): void {
    this.openNow = false;
    this.contentEl.ownerDocument.defaultView?.clearTimeout(this.timer);
    this.events.splice(0).forEach((ref) => this.app.vault.offref(ref));
    this.selected.clear();
    this.files.clear();
    this.sorted = null;
    this.counter = this.confirm = null;
    this.contentEl.empty();
  }

  private finish(lines: string[]): void {
    this.close();
    this.options.onChoose(lines);
  }

  private folder(): string {
    const parent = this.options.sourcePath.lastIndexOf("/");
    return parent >= 0 ? this.options.sourcePath.slice(0, parent + 1) : "";
  }

  private upsert(file: TFile): boolean {
    const exts = this.options.kind === "image" ? IMAGE_EXT : VIDEO_EXT;
    if (!exts.has(file.extension.toLowerCase())) return false;
    this.files.set(file.path, { file, path: file.path, normalized: searchKey(file.path) });
    this.sorted = null;
    return true;
  }

  private line(file: TFile): string {
    return `![[${this.app.metadataCache.fileToLinktext(file, this.options.sourcePath)}]]`;
  }

  private updateCounter(): void {
    this.counter?.setText(t("picker.selected", { n: this.selected.size }));
    if (this.confirm) this.confirm.disabled = this.selected.size === 0;
  }

  private schedule(): void {
    const win = this.contentEl.ownerDocument.defaultView;
    if (!win) return;
    win.clearTimeout(this.timer);
    this.timer = win.setTimeout(() => { if (this.openNow) this.renderGrid(); }, 110);
  }

  private renderGrid(): void {
    this.grid.empty();
    const folder = this.onlyFolder ? this.folder() : "";
    this.sorted ??= [...this.files.values()].sort((a, b) => b.file.stat.mtime - a.file.stat.mtime || a.path.localeCompare(b.path));
    const found = this.sorted.filter((entry) => (!folder || entry.path.startsWith(folder)) && entry.normalized.includes(this.query));
    const visible = found.slice(0, this.limit);
    this.more.hidden = visible.length >= found.length || visible.length >= MAX_RENDERED;
    this.status.setText(found.length
      ? t("picker.results", { shown: visible.length, n: found.length })
      : this.options.kind === "image" ? t("picker.noImages") : t("picker.noVideos"));

    for (const { file, path } of visible) {
      const tile = this.grid.createEl("button", { cls: "me-picker-tile", attr: { type: "button", title: path, "aria-label": path } });
      const preview = tile.createSpan({ cls: "me-picker-preview" });
      if (this.options.kind === "image") {
        preview.createEl("img", { attr: { src: this.app.vault.getResourcePath(file), alt: "", loading: "lazy", decoding: "async", draggable: "false" } });
      } else {
        setIcon(preview, "film");
        preview.setAttr("aria-hidden", "true");
      }
      tile.createSpan({ cls: "me-picker-name", text: file.basename });
      const marked = () => {
        tile.toggleClass("is-selected", this.selected.has(file.path));
        if (this.options.multiple) tile.setAttr("aria-pressed", String(this.selected.has(file.path)));
      };
      marked();
      tile.addEventListener("click", () => {
        if (this.app.vault.getAbstractFileByPath(file.path) !== file) return;
        if (!this.options.multiple) {
          this.finish([this.line(file)]);
          return;
        }
        if (this.selected.has(file.path)) this.selected.delete(file.path);
        else this.selected.set(file.path, file);
        marked();
        this.updateCounter();
      });
    }
  }
}

/** Pull links from a selection, while allowing the caller to keep non-media content. */
export function extractMediaLines(text: string): string[] {
  return Array.from(text.matchAll(LINK_TOKEN), ([item]) => item.trim());
}

export function onlyMediaSelection(text: string): boolean {
  return extractMediaLines(text).length > 0 && text.replace(LINK_TOKEN, "").trim() === "";
}

function fencedBlock(lang: string, lines: string[]): string {
  const longest = lines.reduce((max, line) => Math.max(max, line.match(/^\s*(`+)/)?.[1].length ?? 0), 2);
  const fence = "`".repeat(longest + 1);
  return fence + lang + "\n" + lines.join("\n") + "\n" + fence;
}

/**
 * Freeze the note and range before opening a modal. Mixed selections keep their
 * original text; a source edit or note switch during the modal cancels insertion.
 */
export function holdBlockInsertion(editor: Editor, stillHere: () => boolean): (lang: string, items: string[], options?: string[]) => boolean {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  const selection = editor.getSelection();
  const document = editor.getValue();

  return (lang, items, options = []) => {
    if (!items.length || !stillHere() || editor.getValue() !== document) {
      if (items.length) new Notice(t("picker.noteChanged"));
      return false;
    }
    const body = fencedBlock(lang, [...items, ...options]);
    const atEnd = { ...to };
    if (to.ch === 0 && to.line > from.line) {
      atEnd.line = to.line - 1;
      atEnd.ch = editor.getLine(atEnd.line).length;
    }
    const before = editor.getLine(from.line).slice(0, from.ch);
    const after = editor.getLine(atEnd.line).slice(atEnd.ch);
    const picked = extractMediaLines(selection);
    const sameSelection = picked.length === items.length && picked.every((line, i) => line === items[i]);
    if (sameSelection && onlyMediaSelection(selection) && !before.trim() && !after.trim()) {
      editor.replaceRange(body + (to.line > atEnd.line ? "\n" : ""), { line: from.line, ch: 0 }, to);
      return true;
    }
    const line = editor.getLine(atEnd.line);
    const anchor: Position = { line: atEnd.line, ch: line.length };
    editor.replaceRange((line.trim() ? "\n\n" : "") + body + "\n", anchor, anchor);
    return true;
  };
}

/** Compatibility for non-modal callers. */
export function insertBlock(editor: Editor, lang: string, items: string[], options: string[] = []): void {
  holdBlockInsertion(editor, () => true)(lang, items, options);
}
