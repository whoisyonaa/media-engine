import { App, MarkdownView, Modal, Notice, TFile } from "obsidian";
import { IMAGE_EXT, VIDEO_EXT } from "../core/media";
import { Module } from "../core/module";
import { makeSceneClip, parseSceneTime, sceneLink, sceneMediaBlockTargets } from "../core/sceneReferences";
import { sceneText as tr } from "../core/sceneLocale";

const mediaFile = (file: TFile) => IMAGE_EXT.has(file.extension.toLowerCase()) || VIDEO_EXT.has(file.extension.toLowerCase());

class SceneReferencesModal extends Modal {
  private generation = 0;
  private openState = false;
  private picked = new Map<string, TFile>();

  constructor(app: App, private readonly note: TFile, private readonly notePath: string) {
    super(app);
  }

  onOpen(): void {
    this.openState = true;
    this.titleEl.setText(tr("title"));
    this.contentEl.addClass("me-scene");
    this.contentEl.createEl("p", { cls: "me-scene-context", text: this.note.basename });
    const current = this.contentEl.createDiv({ cls: "me-scene-section" });
    current.createEl("h3", { text: tr("referenced") });
    const found = current.createEl("select", { attr: { "aria-label": tr("referenced") } });
    const selectFound = current.createEl("button", { text: tr("add"), attr: { type: "button" } });
    found.disabled = selectFound.disabled = true;

    const folder = this.contentEl.createDiv({ cls: "me-scene-section" });
    folder.createEl("h3", { text: tr("folder") });
    folder.createEl("p", { text: tr("folderHint"), cls: "me-scene-hint" });
    const browse = folder.createEl("button", { text: tr("browse"), attr: { type: "button" } });
    const folderResults = folder.createDiv({ cls: "me-scene-row" });

    const selected = this.contentEl.createDiv({ cls: "me-scene-section" });
    selected.createEl("h3", { text: tr("selected") });
    const pickedFile = selected.createEl("select", { attr: { "aria-label": tr("selected") } });
    const actions = selected.createDiv({ cls: "me-scene-row" });
    const copy = actions.createEl("button", { text: tr("summary"), attr: { type: "button" } });
    const remove = actions.createEl("button", { text: tr("clear"), attr: { type: "button" } });
    const copyField = selected.createEl("textarea", { attr: { readonly: "", "aria-label": tr("heading"), rows: "4" } });
    copyField.hidden = true;

    const uses = this.contentEl.createDiv({ cls: "me-scene-section" });
    uses.createEl("h3", { text: tr("uses") });
    uses.createEl("p", { text: tr("usesDescription"), cls: "me-scene-hint" });
    const scanControls = uses.createDiv({ cls: "me-scene-row" });
    const scan = scanControls.createEl("button", { text: tr("scan"), attr: { type: "button" } });
    const stop = scanControls.createEl("button", { text: tr("stop"), attr: { type: "button" } });
    stop.hidden = true;
    const scanStatus = uses.createDiv({ cls: "me-scene-hint", attr: { role: "status" } });
    const matches = uses.createEl("ul", { cls: "me-scene-results" });
    matches.hidden = true;

    const clip = this.contentEl.createEl("form", { cls: "me-scene-section" });
    clip.hidden = true;
    clip.createEl("h3", { text: tr("clip") });
    const field = (parent: HTMLElement, name: string, placeholder?: string): HTMLInputElement => {
      const label = parent.createEl("label", { cls: "me-scene-field" });
      label.createSpan({ text: name });
      return label.createEl("input", { attr: { type: "text", ...(placeholder ? { placeholder } : {}) } });
    };
    const title = field(clip, tr("name"));
    title.maxLength = 140;
    clip.createEl("p", { text: tr("rangeHint"), cls: "me-scene-hint" });
    const times = clip.createDiv({ cls: "me-scene-times" });
    const start = field(times, tr("start"), "00:15");
    const end = field(times, tr("end"), "00:28");
    clip.createEl("button", { text: tr("insert"), cls: "mod-cta", attr: { type: "submit" } });

    const resetScan = () => {
      this.generation++;
      stop.hidden = true;
      scan.disabled = this.picked.size === 0;
      scanStatus.setText("");
      matches.empty();
      matches.hidden = true;
    };
    const syncPicked = (path?: string) => {
      pickedFile.empty();
      for (const file of this.picked.values()) {
        pickedFile.createEl("option", { text: file.path, value: file.path });
      }
      if (path) pickedFile.value = path;
      if (!this.picked.size) pickedFile.createEl("option", { text: tr("unchecked"), value: "" });
      pickedFile.disabled = copy.disabled = remove.disabled = !this.picked.size;
      const file = this.picked.get(pickedFile.value);
      clip.hidden = !file || !VIDEO_EXT.has(file.extension.toLowerCase());
      resetScan();
    };
    const addFile = (path: string) => {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile && mediaFile(file)) {
        this.picked.set(path, file);
        syncPicked(path);
      }
    };
    const fill = (select: HTMLSelectElement, files: readonly TFile[], none: string) => {
      select.empty();
      if (!files.length) select.createEl("option", { text: none, value: "" });
      for (const file of files) select.createEl("option", { text: file.path, value: file.path });
      select.disabled = !files.length;
    };
    syncPicked();
    pickedFile.addEventListener("change", () => {
      const file = this.picked.get(pickedFile.value);
      clip.hidden = !file || !VIDEO_EXT.has(file.extension.toLowerCase());
      resetScan();
    });
    selectFound.addEventListener("click", () => addFile(found.value));
    browse.addEventListener("click", () => {
      folderResults.empty();
      const files = (this.note.parent?.children ?? []).filter(
        (file): file is TFile => file instanceof TFile && mediaFile(file),
      ).sort((a, b) => a.path.localeCompare(b.path));
      const search = folderResults.createEl("input", { attr: { type: "search", "aria-label": tr("search"), placeholder: tr("search") } });
      const list = folderResults.createEl("select", { attr: { "aria-label": tr("file") } });
      const add = folderResults.createEl("button", { text: tr("add"), attr: { type: "button" } });
      const setChoices = () => {
        const query = search.value.trim().toLocaleLowerCase();
        const matches = files.filter((file) => file.name.toLocaleLowerCase().includes(query)).slice(0, 80);
        fill(list, matches, query ? tr("noMatches") : tr("emptyFolder"));
        add.disabled = !matches.length;
      };
      setChoices();
      search.addEventListener("input", setChoices);
      add.addEventListener("click", () => addFile(list.value));
      if (files.length) search.focus();
    });
    remove.addEventListener("click", () => {
      this.picked.clear();
      syncPicked();
    });
    copy.addEventListener("click", () => {
      const entries = [...this.picked.entries()];
      if (!this.isCurrent() || entries.some(([path, file]) => this.app.vault.getAbstractFileByPath(path) !== file)) {
        new Notice(tr("moved"));
        return;
      }
      const body = ["## " + tr("heading"), "", ...entries.map(([path, file]) => "- " + sceneLink(path, file.basename))].join("\n");
      const showText = () => {
        if (!this.openState) return;
        copyField.value = body;
        copyField.hidden = false;
        copyField.focus();
        copyField.select();
        new Notice(tr("failedCopy"));
      };
      if (!navigator.clipboard) showText();
      else navigator.clipboard.writeText(body).then(
        () => { if (this.openState) new Notice(tr("copied")); },
        showText,
      );
    });
    clip.addEventListener("submit", (event) => {
      event.preventDefault();
      const from = parseSceneTime(start.value);
      const to = parseSceneTime(end.value);
      if (!title.value.trim() || from === null || to === null || to <= from) {
        new Notice(tr("invalid"));
        return;
      }
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      const file = this.picked.get(pickedFile.value);
      if (!this.isCurrent() || view?.file !== this.note || !file ||
          !VIDEO_EXT.has(file.extension.toLowerCase()) ||
          this.app.vault.getAbstractFileByPath(pickedFile.value) !== file) {
        new Notice(tr("moved"));
        return;
      }
      const editor = view.editor;
      const line = editor.lastLine();
      const pos = { line, ch: editor.getLine(line).length };
      editor.replaceRange("\n\n" + makeSceneClip(file.path, title.value, from, to) + "\n", pos);
      new Notice(tr("added"));
      this.close();
    });
    stop.addEventListener("click", () => {
      resetScan();
      scanStatus.setText(tr("stopped"));
      scan.focus();
    });
    scan.addEventListener("click", () => {
      const asset = this.picked.get(pickedFile.value);
      if (asset) this.findUses(asset, scan, stop, scanStatus, matches).catch(() => {
        if (!this.openState) return;
        scanStatus.setText(tr("readError"));
        scan.disabled = false;
        stop.hidden = true;
      });
    });
    this.references(this.note).then((files) => {
      if (!this.openState) return;
      fill(found, files, tr("none"));
      selectFound.disabled = !files.length;
    }, () => {
      if (this.openState) fill(found, [], tr("cannotRead"));
    });
  }

  onClose(): void {
    this.openState = false;
    this.generation++;
    this.picked.clear();
    this.contentEl.empty();
  }

  private isCurrent(): boolean {
    return this.app.vault.getAbstractFileByPath(this.notePath) === this.note;
  }

  private async references(note: TFile): Promise<TFile[]> {
    const cache = this.app.metadataCache.getFileCache(note);
    const source = this.app.workspace.getActiveViewOfType(MarkdownView);
    const raw = source?.file === note ? source.editor.getValue() : await this.app.vault.cachedRead(note);
    const targets = [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]
      .map((entry) => entry.link.split("#")[0]);
    targets.push(...sceneMediaBlockTargets(raw));
    const files = new Map<string, TFile>();
    for (const link of new Set(targets)) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link)) continue;
      const file = this.app.metadataCache.getFirstLinkpathDest(link, note.path);
      if (file && mediaFile(file)) files.set(file.path, file);
    }
    return [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  private async findUses(asset: TFile, scan: HTMLButtonElement, stop: HTMLButtonElement, status: HTMLElement, matches: HTMLElement): Promise<void> {
    const generation = ++this.generation;
    const path = asset.path;
    const stillScanning = () => this.openState && generation === this.generation;
    const notes = (this.note.parent?.children ?? []).filter(
      (file): file is TFile => file instanceof TFile && file.extension === "md",
    ).sort((a, b) => a.path.localeCompare(b.path));
    matches.empty();
    matches.hidden = true;
    scan.disabled = true;
    stop.hidden = false;
    status.setText(tr("scanning"));
    let count = 0;
    let errors = 0;
    for (const [i, note] of notes.slice(0, 200).entries()) {
      if (i % 5 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      if (!stillScanning()) return;
      if (asset.path !== path || !this.isCurrent()) {
        status.setText(tr("moved"));
        scan.disabled = false;
        stop.hidden = true;
        return;
      }
      try {
        const refs = await this.references(note);
        if (!stillScanning()) return;
        if (refs.some((ref) => ref.path === path)) {
          matches.hidden = false;
          matches.createEl("li", { text: note.path });
          count++;
        }
      } catch {
        errors++;
      }
    }
    if (!stillScanning()) return;
    status.setText([count ? "" : tr("notFound"), notes.length > 200 ? tr("partial") : "",
      errors ? tr("readError") : ""].filter(Boolean).join(" "));
    scan.disabled = false;
    stop.hidden = true;
  }
}

export class SceneModule extends Module {
  readonly id = "scene" as const;
  get name(): string { return tr("title"); }
  get description(): string { return tr("desc"); }
  private modal: SceneReferencesModal | undefined;

  load(): void {
    this.plugin.addCommand({
      id: "scene-references",
      name: tr("title"),
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!this.enabled || !file) return false;
        if (!checking) {
          this.modal?.close();
          this.modal = new SceneReferencesModal(this.app, file, file.path);
          this.modal.open();
        }
        return true;
      },
    });
  }

  protected onEnable(): void {}

  protected onDisable(): void {
    this.modal?.close();
    this.modal = undefined;
  }

  renderSettings(): void {
    // The settings tab already displays the module name, purpose, and toggle.
  }
}
