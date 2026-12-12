import { App, Editor, Modal, Notice, TFile } from "obsidian";
import { t } from "../i18n";
import { IMAGE_EXT, VIDEO_EXT } from "./media";

export interface PickerOptions {
  title: string;
  kind: "image" | "video";
  multiple: boolean;
  /** Show a field for pasting a web link. */
  allowUrl: boolean;
  confirmLabel?: string;
  /** Path of the current note, used to build short links. */
  sourcePath: string;
  /** Receives media lines: `![[file.png]]` or a web link. */
  onChoose: (lines: string[]) => void;
}

const MAX_TILES = 120;

/** Visual file picker: thumbnails, search, optional multi-select. */
export class MediaPickerModal extends Modal {
  private readonly selected = new Map<string, TFile>();
  private query = "";
  private grid!: HTMLElement;
  private counter!: HTMLElement;

  constructor(
    app: App,
    private readonly options: PickerOptions,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, options } = this;
    this.titleEl.setText(options.title);
    contentEl.addClass("me-picker");

    const search = contentEl.createEl("input", {
      cls: "me-picker-search",
      attr: { type: "text", placeholder: options.kind === "image" ? t("picker.searchImages") : t("picker.searchVideos") },
    });
    search.addEventListener("input", () => {
      this.query = search.value.toLowerCase();
      this.renderGrid();
    });

    if (options.allowUrl) {
      const row = contentEl.createDiv({ cls: "me-picker-url" });
      const url = row.createEl("input", { attr: { type: "text", placeholder: t("picker.url") } });
      const use = row.createEl("button", { text: t("picker.useLink") });
      const submit = () => {
        const value = url.value.trim();
        if (!/^https?:\/\//i.test(value)) {
          new Notice(`Media Engine: ${t("picker.badLink")}`);
          return;
        }
        this.close();
        options.onChoose([value]);
      };
      use.addEventListener("click", submit);
      url.addEventListener("keydown", (event) => {
        if (event.key === "Enter") submit();
      });
    }

    this.grid = contentEl.createDiv({ cls: "me-picker-grid" });

    if (options.multiple) {
      const footer = contentEl.createDiv({ cls: "me-picker-footer" });
      this.counter = footer.createSpan({ cls: "me-picker-count" });
      const confirm = footer.createEl("button", { cls: "mod-cta", text: options.confirmLabel ?? t("picker.insert") });
      confirm.addEventListener("click", () => {
        if (!this.selected.size) {
          new Notice(`Media Engine: ${t("picker.pickOne")}`);
          return;
        }
        const lines = [...this.selected.values()].map((file) => this.line(file));
        this.close();
        options.onChoose(lines);
      });
    }

    this.updateCounter();
    this.renderGrid();
    search.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private line(file: TFile): string {
    return `![[${this.app.metadataCache.fileToLinktext(file, this.options.sourcePath)}]]`;
  }

  private updateCounter(): void {
    this.counter?.setText(t("picker.selected", { n: this.selected.size }));
  }

  private renderGrid(): void {
    this.grid.empty();
    const exts = this.options.kind === "image" ? IMAGE_EXT : VIDEO_EXT;
    const files = this.app.vault
      .getFiles()
      .filter((file) => exts.has(file.extension.toLowerCase()) && file.path.toLowerCase().includes(this.query))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    if (!files.length) {
      this.grid.createDiv({ cls: "me-picker-empty", text: this.options.kind === "image" ? t("picker.noImages") : t("picker.noVideos") });
      return;
    }

    for (const file of files.slice(0, MAX_TILES)) {
      const tile = this.grid.createDiv({ cls: "me-picker-tile", attr: { title: file.path } });
      tile.toggleClass("is-selected", this.selected.has(file.path));
      const src = this.app.vault.getResourcePath(file);
      if (this.options.kind === "image") tile.createEl("img", { attr: { src, loading: "lazy", draggable: "false" } });
      else tile.createEl("video", { attr: { src: `${src}#t=0.1`, preload: "metadata", muted: "" } });
      tile.createDiv({ cls: "me-picker-name", text: file.basename });
      tile.addEventListener("click", () => {
        if (!this.options.multiple) {
          this.close();
          this.options.onChoose([this.line(file)]);
          return;
        }
        if (this.selected.has(file.path)) this.selected.delete(file.path);
        else this.selected.set(file.path, file);
        tile.toggleClass("is-selected", this.selected.has(file.path));
        this.updateCounter();
      });
    }
    if (files.length > MAX_TILES) {
      this.grid.createDiv({ cls: "me-picker-empty", text: t("picker.truncated", { n: MAX_TILES, total: files.length }) });
    }
  }
}

/** Pulls `![[x]]`, `![](x)` and web links out of arbitrary selected text. */
export function extractMediaLines(text: string): string[] {
  const found = text.match(/!?\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)|https?:\/\/[^\s)]+/g);
  return found ? found.map((item) => item.trim()) : [];
}

/** Inserts a fenced block at the cursor (or over the selection). */
export function insertBlock(editor: Editor, lang: string, items: string[], options: string[] = []): void {
  const body = [...items, ...options].join("\n");
  const block = "```" + lang + "\n" + body + "\n```\n";
  const cursor = editor.getCursor("from");
  const before = editor.getLine(cursor.line).slice(0, cursor.ch).trim();
  editor.replaceSelection((before ? "\n" : "") + block);
}
