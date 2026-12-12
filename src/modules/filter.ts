import { AbstractInputSuggest, App, Notice, Setting, MarkdownView, TAbstractFile, TFile, TFolder, normalizePath } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import type { ModuleId } from "../settings";

const MOVE_DELAY_MS = 200;
const INDEX_TIMEOUT_MS = 3000;
const INDEX_POLL_MS = 50;
const HIDDEN_CLASS = "me-filter-hidden";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** True if `path` is `folder` itself or lies inside it (case-insensitive). */
function isInside(path: string, folder: string): boolean {
  const p = path.toLowerCase();
  const f = folder.toLowerCase();
  return p === f || p.startsWith(f + "/");
}

function splitList(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Returns a clean vault-relative folder path, or "" if the value cannot be used:
 * empty, the vault root, or containing a segment that starts with a dot
 * (Obsidian does not index such folders, so links to moved files would break).
 */
export function cleanFolderPath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const path = normalizePath(trimmed);
  if (path === "/" || path.split("/").some((part) => part.startsWith("."))) return "";
  return path;
}

class FolderSuggest extends AbstractInputSuggest<TFolder> {
  constructor(
    app: App,
    private readonly inputEl: HTMLInputElement,
    private readonly onPick: (path: string) => void,
  ) {
    super(app, inputEl);
  }

  protected getSuggestions(query: string): TFolder[] {
    const needle = query.toLowerCase();
    return this.app.vault
      .getAllLoadedFiles()
      .filter((file): file is TFolder => file instanceof TFolder && !file.isRoot() && file.path.toLowerCase().includes(needle))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  renderSuggestion(folder: TFolder, el: HTMLElement): void {
    el.setText(folder.path);
  }

  selectSuggestion(folder: TFolder): void {
    this.inputEl.value = folder.path;
    this.onPick(folder.path);
    this.close();
  }
}

export class FilterModule extends Module {
  readonly id: ModuleId = "filter";
  get name() {
    return t("mod.filter.name");
  }
  get description() {
    return t("mod.filter.desc");
  }

  private readonly timers = new Map<TFile, number>();
  /** Moves run one at a time, so two files can never claim the same name. */
  private queue: Promise<unknown> = Promise.resolve();
  private observer: MutationObserver | null = null;
  private stopped = true;

  private get settings() {
    return this.plugin.settings.filter;
  }

  load(): void {
    this.plugin.addCommand({
      id: "move-all-images",
      name: t("cmd.moveAll"),
      checkCallback: (checking) => {
        if (!this.enabled) return false;
        if (!checking) void this.moveAll();
        return true;
      },
    });
  }

  protected onEnable(): void {
    this.stopped = false;
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      // Registered only now: during startup "create" fires for every existing file.
      this.track(this.app.vault.on("create", (file) => this.schedule(file)), this.app.vault);
      this.track(this.app.vault.on("rename", (file, oldPath) => void this.followRename(file, oldPath)), this.app.vault);
      this.track(this.app.workspace.on("layout-change", () => this.watchExplorer()), this.app.workspace);
      this.watchExplorer();
    });
  }

  protected onDisable(): void {
    this.stopped = true;
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.timers.clear();
    this.observer?.disconnect();
    this.observer = null;
    this.explorerRoots().forEach((root) => root.querySelectorAll(`.${HIDDEN_CLASS}`).forEach((el) => el.classList.remove(HIDDEN_CLASS)));
  }

  onSettingsChanged(): void {
    this.applyHiding();
  }

  // ---------------------------------------------------------------- moving

  private schedule(file: TAbstractFile): void {
    if (this.stopped || !(file instanceof TFile) || !this.shouldMove(file)) return;
    window.clearTimeout(this.timers.get(file));
    const timer = window.setTimeout(() => {
      this.timers.delete(file);
      void this.enqueue(async () => {
        if (this.stopped) return;
        try {
          await this.move(file);
        } catch (error) {
          console.error(`Media Engine: could not move "${file.path}"`, error);
          new Notice(`Media Engine: ${t("flt.failedOne", { name: file.name })}`);
        }
      });
    }, MOVE_DELAY_MS);
    this.timers.set(file, timer);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T | undefined> {
    const result = this.queue.then(() => (this.stopped ? undefined : task()));
    this.queue = result.catch(() => undefined);
    return result;
  }

  private shouldMove(file: TFile): boolean {
    const target = cleanFolderPath(this.settings.targetFolder);
    if (!target) return false;

    const extension = file.extension.toLowerCase();
    const allowed = splitList(this.settings.extensions).some((item) => item.replace(/^\*?\./, "").toLowerCase() === extension);
    if (!allowed) return false;

    if (isInside(file.path, this.app.vault.configDir) || isInside(file.path, ".obsidian")) return false;
    if (isInside(file.path, target)) return false;

    return !splitList(this.settings.excludedFolders).some((folder) => isInside(file.path, normalizePath(folder)));
  }

  /** Returns true if the file was moved. */
  private async move(file: TFile): Promise<boolean> {
    if (!this.isAlive(file) || !this.shouldMove(file)) return false;

    await this.indexOpenLinks(file);
    const folder = await this.ensureFolder(cleanFolderPath(this.settings.targetFolder));

    // The user or a sync client may have moved or deleted the file while we waited.
    if (!this.isAlive(file) || !this.shouldMove(file)) return false;

    await this.app.fileManager.renameFile(file, await this.freePath(folder, file));
    return true;
  }

  private isAlive(file: TFile): boolean {
    return this.app.vault.getAbstractFileByPath(file.path) === file;
  }

  /**
   * renameFile() only rewrites links that Obsidian has already indexed. A freshly
   * pasted link may still exist only in the editor, so save that note and wait
   * for the metadata cache to pick the link up.
   */
  private async indexOpenLinks(file: TFile): Promise<void> {
    const names = [file.name, encodeURI(file.name), file.name.replace(/ /g, "%20")];
    const pending: string[] = [];

    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file) continue;
      const text = view.editor.getValue();
      if (!names.some((name) => text.includes(name))) continue;
      await view.save();
      pending.push(view.file.path);
    }

    const deadline = Date.now() + INDEX_TIMEOUT_MS;
    const indexed = (note: string) => Boolean(this.app.metadataCache.resolvedLinks[note]?.[file.path]);
    while (!pending.every(indexed) && Date.now() < deadline) {
      await sleep(INDEX_POLL_MS);
    }
  }

  private findChild(parent: TFolder, name: string): TAbstractFile | undefined {
    const lower = name.toLowerCase();
    return parent.children.find((child) => child.name.toLowerCase() === lower);
  }

  /** Creates the folder level by level, reusing existing ones regardless of letter case. */
  private async ensureFolder(path: string): Promise<TFolder> {
    let folder = this.app.vault.getRoot();
    for (const part of path.split("/")) {
      let child = this.findChild(folder, part);
      if (!child) {
        const childPath = folder.isRoot() ? part : `${folder.path}/${part}`;
        try {
          await this.app.vault.createFolder(childPath);
        } catch (error) {
          // Someone else may have created it in the meantime.
          if (!this.app.vault.getAbstractFileByPath(childPath)) throw error;
        }
        child = this.app.vault.getAbstractFileByPath(childPath) ?? undefined;
      }
      if (!(child instanceof TFolder)) throw new Error(`"${path}" is not a folder`);
      folder = child;
    }
    return folder;
  }

  /** "image.png", then "image 1.png", "image 2.png", ... */
  private async freePath(folder: TFolder, file: TFile): Promise<string> {
    for (let index = 0; ; index++) {
      const suffix = index ? ` ${index}` : "";
      const name = `${file.basename}${suffix}.${file.extension}`;
      const path = `${folder.path}/${name}`;
      if (!this.findChild(folder, name) && !(await this.app.vault.adapter.exists(path))) return path;
    }
  }

  private async moveAll(): Promise<void> {
    if (!cleanFolderPath(this.settings.targetFolder)) {
      new Notice(`Media Engine: ${t("flt.noTarget")}`);
      return;
    }

    await this.enqueue(async () => {
      let moved = 0;
      let failed = 0;
      for (const file of this.app.vault.getFiles()) {
        if (this.stopped) return;
        try {
          if (await this.move(file)) moved++;
        } catch (error) {
          failed++;
          console.error(`Media Engine: could not move "${file.path}"`, error);
        }
      }
      const problems = failed ? t("flt.problems", { n: failed }) : "";
      new Notice(`Media Engine: ${t("flt.moved", { n: moved, problems })}`);
    });
  }

  /** Keeps the settings valid when the user renames or moves a configured folder. */
  private async followRename(file: TAbstractFile, oldPath: string): Promise<void> {
    if (!(file instanceof TFolder)) return;
    const update = (value: string): string => {
      const path = normalizePath(value.trim());
      return isInside(path, oldPath) ? file.path + path.slice(oldPath.length) : value;
    };

    const target = this.settings.targetFolder.trim() ? update(this.settings.targetFolder) : this.settings.targetFolder;
    const excluded = splitList(this.settings.excludedFolders);
    const nextExcluded = excluded.map(update);
    const excludedChanged = nextExcluded.some((value, i) => value !== excluded[i]);
    if (target === this.settings.targetFolder && !excludedChanged) return;

    this.settings.targetFolder = target;
    if (excludedChanged) this.settings.excludedFolders = nextExcluded.join("\n");
    await this.plugin.saveSettings();
  }

  // ---------------------------------------------------------------- hiding

  private explorerRoots(): HTMLElement[] {
    return this.app.workspace.getLeavesOfType("file-explorer").map((leaf) => leaf.view.containerEl.parentElement ?? leaf.view.containerEl);
  }

  /** The explorer renders folders lazily, so re-apply the class when its DOM changes. */
  private watchExplorer(): void {
    this.observer?.disconnect();
    this.observer = new MutationObserver(() => this.applyHiding());
    for (const root of this.explorerRoots()) {
      this.observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-path"] });
    }
    this.applyHiding();
  }

  private applyHiding(): void {
    if (!this.enabled) return;
    const target = this.settings.hideTargetFolder ? cleanFolderPath(this.settings.targetFolder).toLowerCase() : "";

    for (const root of this.explorerRoots()) {
      root.querySelectorAll<HTMLElement>(".nav-folder-title[data-path]").forEach((title) => {
        const hide = target !== "" && title.getAttribute("data-path")?.toLowerCase() === target;
        title.parentElement?.classList.toggle(HIDDEN_CLASS, hide);
      });
    }
  }

  // -------------------------------------------------------------- settings

  renderSettings(containerEl: HTMLElement): void {
    const { plugin } = this;
    const f = this.settings;

    new Setting(containerEl)
      .setName(t("flt.target"))
      .setDesc(t("flt.targetDesc"))
      .addText((text) => {
        const save = async (value: string) => {
          f.targetFolder = value;
          await plugin.saveSettings();
        };
        text.setPlaceholder("attachments").setValue(f.targetFolder).onChange(save);
        new FolderSuggest(this.app, text.inputEl, (path) => void save(path));
      });

    new Setting(containerEl)
      .setName(t("flt.hide"))
      .setDesc(t("flt.hideDesc"))
      .addToggle((toggle) =>
        toggle.setValue(f.hideTargetFolder).onChange(async (value) => {
          f.hideTargetFolder = value;
          await plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(t("flt.excluded"))
      .setDesc(t("flt.excludedDesc"))
      .addTextArea((area) =>
        area
          .setPlaceholder("Templates\nProjects/Assets")
          .setValue(f.excludedFolders)
          .onChange(async (value) => {
            f.excludedFolders = value;
            await plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName(t("flt.extensions"))
      .setDesc(t("flt.extensionsDesc"))
      .addTextArea((area) =>
        area.setValue(f.extensions).onChange(async (value) => {
          f.extensions = value;
          await plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(t("flt.moveNow"))
      .setDesc(t("flt.moveNowDesc"))
      .addButton((button) =>
        button.setButtonText(t("flt.moveBtn")).onClick(() => {
          void this.moveAll();
        }),
      );
  }
}
