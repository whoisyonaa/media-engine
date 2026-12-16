import { AbstractInputSuggest, App, Modal, Notice, Setting, MarkdownView, TAbstractFile, TFile, TFolder, normalizePath } from "obsidian";
import { currentLang, t } from "../i18n";
import { openNoteLinkTargets, rememberMediaMove } from "../core/filterPaths";
import { Module } from "../core/module";
import type { ModuleId } from "../settings";

const MOVE_DELAY_MS = 200;
const RETRY_DELAY_MS = 1200;
const MAX_NAME_ATTEMPTS = 10_000;
const INDEX_TIMEOUT_MS = 3000;
const INDEX_POLL_MS = 50;
const HIDDEN_CLASS = "me-filter-hidden";
type MovePlan = { file: TFile; source: string; epoch: number; rules: string };
type MoveResult = "moved" | "waiting" | "skipped";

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
  if (!trimmed || /^[A-Za-z]:/.test(trimmed) || trimmed.split(/[\\/]/).some((p) => p === "." || p === "..")) return "";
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
    const parents = [this.app.vault.getRoot()];
    const matches: TFolder[] = [];
    for (let i = 0; i < parents.length; i++) {
      for (const child of parents[i].children) {
        if (!(child instanceof TFolder)) continue;
        parents.push(child);
        if (child.path.toLowerCase().includes(needle)) matches.push(child);
      }
    }
    return matches.sort((a, b) => a.path.localeCompare(b.path));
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
  private epoch = 0;
  private stopped = true;
  private lastOutcome = "";
  private status: HTMLElement | null = null;
  private bulk: Modal | null = null;
  private readonly ownedMoves = new WeakSet<TFile>();

  private get settings() {
    return this.plugin.settings.filter;
  }

  load(): void {
    this.plugin.addCommand({
      id: "move-all-images",
      name: t("cmd.moveAll"),
      checkCallback: (checking) => {
        if (!this.enabled) return false;
        if (!checking) this.previewMoveAll();
        return true;
      },
    });
    this.plugin.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile && this.ownedMoves.has(file)) return;
      this.followRename(file, oldPath).catch(console.error);
    }));
  }

  protected onEnable(): void {
    this.stopped = false;
    const epoch = ++this.epoch;
    this.app.workspace.onLayoutReady(() => {
      if (!this.active(epoch)) return;
      // At startup the vault may emit "create" for existing files; those are not new imports.
      this.track(this.app.vault.on("create", (file) => this.schedule(file)), this.app.vault);
      this.track(this.app.workspace.on("layout-change", () => this.watchExplorer()), this.app.workspace);
      this.watchExplorer();
    });
  }

  protected onDisable(): void {
    this.stopped = true;
    this.epoch++;
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.timers.clear();
    this.bulk?.close();
    this.bulk = null;
    this.observer?.disconnect();
    this.observer = null;
    this.explorerRoots().forEach((root) => root.querySelectorAll("." + HIDDEN_CLASS).forEach((el) => el.classList.remove(HIDDEN_CLASS)));
  }

  onSettingsChanged(): void {
    this.applyHiding();
  }

  // ---------------------------------------------------------------- moving

  private active(epoch: number): boolean {
    return !this.stopped && this.epoch === epoch;
  }

  private rules(): string {
    return JSON.stringify([cleanFolderPath(this.settings.targetFolder), this.settings.excludedFolders, this.settings.extensions]);
  }

  private collectPlan(file: TFile): MovePlan {
    return { file, source: file.path, epoch: this.epoch, rules: this.rules() };
  }

  private valid(plan: MovePlan): boolean {
    return this.active(plan.epoch) && plan.rules === this.rules()
      && plan.file.path === plan.source && this.app.vault.getAbstractFileByPath(plan.source) === plan.file
      && this.shouldMove(plan.file);
  }

  private schedule(file: TAbstractFile, retry = false): void {
    if (this.stopped || !(file instanceof TFile) || !this.shouldMove(file)) return;
    const plan = this.collectPlan(file);
    window.clearTimeout(this.timers.get(file));
    const timer = window.setTimeout(() => {
      this.timers.delete(file);
      this.enqueue(async () => {
        if (!this.valid(plan)) return;
        const outcome = await this.move(plan);
        if (outcome === "waiting" && this.valid(plan)) {
          if (!retry) this.schedule(file, true);
          else {
            const message = currentLang() === "ru"
              ? "Файл оставлен на месте: Obsidian ещё не обновил ссылки."
              : "File left in place: Obsidian hasn't updated its links yet.";
            this.showOutcome(file.name + ": " + message, true);
          }
        }
      }).catch((error: unknown) => {
        console.error("Media Engine: could not move " + plan.source, error);
        if (this.active(plan.epoch)) this.showOutcome(t("flt.failedOne", { name: file.name }), true);
      });
    }, retry ? RETRY_DELAY_MS : MOVE_DELAY_MS);
    this.timers.set(file, timer);
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private shouldMove(file: TFile): boolean {
    const target = cleanFolderPath(this.settings.targetFolder);
    if (!target) return false;

    const extension = file.extension.toLowerCase();
    const allowed = splitList(this.settings.extensions).some((item) => item.replace(/^\*?\./, "").toLowerCase() === extension);
    if (!allowed) return false;
    if (isInside(file.path, this.app.vault.configDir)) return false;
    if (isInside(file.path, target)) return false;
    return !splitList(this.settings.excludedFolders).some((folder) => isInside(file.path, normalizePath(folder)));
  }

  private async move(plan: MovePlan, saveAlias = true): Promise<MoveResult> {
    if (!this.valid(plan)) return "skipped";
    const indexReady = await this.indexOpenLinks(plan);
    if (!this.valid(plan)) return "skipped";
    if (!indexReady) return "waiting";

    const folder = await this.ensureFolder(cleanFolderPath(this.settings.targetFolder), plan);
    if (!folder || !this.valid(plan)) return "skipped";

    // The final occupancy check precedes rename in the same turn. The adapter
    // check also covers files the vault has not noticed yet (for example sync).
    for (let index = 0; index < MAX_NAME_ATTEMPTS; index++) {
      const file = plan.file;
      if (!this.valid(plan) || this.app.vault.getAbstractFileByPath(folder.path) !== folder) return "skipped";
      if (!this.sameTarget(folder)) return "skipped";
      const suffix = index ? " " + index : "";
      const name = file.basename + suffix + "." + file.extension;
      const path = folder.path + "/" + name;
      if (this.findChild(folder, name) || await this.app.vault.adapter.exists(path)) continue;
      if (!this.valid(plan) || !this.sameTarget(folder) || this.app.vault.getAbstractFileByPath(folder.path) !== folder) return "skipped";
      if (this.findChild(folder, name)) continue;
      this.ownedMoves.add(file);
      try {
        await this.app.fileManager.renameFile(file, path);
      } catch (error) {
        // A sync client won a name collision after our last probe. Try the next
        // name only if the original still exists and the destination now exists.
        if (!this.valid(plan)) return "skipped";
        if (this.findChild(folder, name) || await this.app.vault.adapter.exists(path)) continue;
        throw error;
      } finally {
        this.ownedMoves.delete(file);
      }

      if (file.path !== path) return "skipped";
      const state = this.plugin.settings;
      state.mediaMoves = rememberMediaMove(state.mediaMoves, plan.source, path);
      if (saveAlias) {
        try {
          await this.plugin.saveSettings();
        } catch (error) {
          console.error("Media Engine: could not save the moved file's old path", error);
          this.showOutcome(currentLang() === "ru" ? "Файл перенесён, но старый путь не сохранился." : "File moved, but its old path was not saved.", true);
          return "moved";
        }
      }
      if (this.active(plan.epoch)) this.showOutcome(plan.source + " → " + path);
      return "moved";
    }
    throw new Error("No free filename in " + folder.path);
  }

  private sameTarget(folder: TFolder): boolean {
    return cleanFolderPath(this.settings.targetFolder).toLowerCase() === folder.path.toLowerCase();
  }

  /**
   * Make a newly pasted normal Markdown link visible to Obsidian before asking
   * it to rename the file. Never rewrite a note's text or guess from prose.
   */
  private async indexOpenLinks(plan: MovePlan): Promise<boolean> {
    const pending = new Map<TFile, number>();
    const names = [plan.file.name, encodeURI(plan.file.name)].map((n) => n.toLowerCase());
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (!this.valid(plan)) return false;
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file || pending.has(view.file)) continue;
      const note = view.file;
      const text = view.editor.getValue();
      const folded = text.toLowerCase();
      if (!names.some((name) => folded.includes(name))) continue;
      const count = openNoteLinkTargets(text).filter((path) =>
        this.app.metadataCache.getFirstLinkpathDest(path, note.path) === plan.file,
      ).length;
      if (!count || (this.app.metadataCache.resolvedLinks[note.path]?.[plan.source] ?? 0) >= count) continue;
      await view.save();
      pending.set(note, count);
    }

    const deadline = Date.now() + INDEX_TIMEOUT_MS;
    while (this.valid(plan)) {
      const ready = [...pending].every(([note, count]) =>
        (this.app.metadataCache.resolvedLinks[note.path]?.[plan.source] ?? 0) >= count,
      );
      if (ready) return true;
      if (Date.now() >= deadline) return false;
      await sleep(INDEX_POLL_MS);
    }
    return false;
  }

  private findChild(parent: TFolder, name: string): TAbstractFile | undefined {
    const lower = name.toLowerCase();
    return parent.children.find((child) => child.name.toLowerCase() === lower);
  }

  private async ensureFolder(path: string, plan: MovePlan): Promise<TFolder | null> {
    let folder = this.app.vault.getRoot();
    for (const part of path.split("/")) {
      if (!part || !this.valid(plan)) return null;
      let child = this.findChild(folder, part);
      if (!child) {
        const childPath = folder.isRoot() ? part : folder.path + "/" + part;
        try {
          await this.app.vault.createFolder(childPath);
        } catch (error) {
          // A competing folder creation is safe to reuse, a competing file isn't.
          if (!this.findChild(folder, part)) throw error;
        }
        if (!this.valid(plan)) return null;
        child = this.findChild(folder, part) ?? this.app.vault.getAbstractFileByPath(childPath) ?? undefined;
      }
      if (!(child instanceof TFolder)) throw new Error(path + " is not a folder");
      folder = child;
    }
    return folder;
  }

  private showOutcome(message: string, notify = false): void {
    this.lastOutcome = message;
    if (this.status?.isConnected) this.status.setText(message);
    else this.status = null;
    if (notify) new Notice("Media Engine: " + message);
  }

  private previewMoveAll(): void {
    const target = cleanFolderPath(this.settings.targetFolder);
    if (!target) {
      this.showOutcome(t("flt.noTarget"), true);
      return;
    }
    this.bulk?.close();
    const plans = this.app.vault.getFiles().filter((file) => this.shouldMove(file)).map((file) => this.collectPlan(file));
    const ru = currentLang() === "ru";
    if (!plans.length) {
      this.showOutcome(ru ? "Нет файлов для переноса." : "No files to move.", true);
      return;
    }

    const modal = new Modal(this.app);
    this.bulk = modal;
    modal.titleEl.setText(ru ? "Перенос файлов" : "Move files");
    const { contentEl } = modal;
    contentEl.addClass("me-filter-preview");
    contentEl.createEl("p", { text: ru ? "Папка назначения: " + target : "Destination: " + target });
    const list = contentEl.createEl("ul");
    for (const plan of plans.slice(0, 8)) list.createEl("li", { text: plan.source });
    if (plans.length > 8) contentEl.createEl("p", { text: ru ? "И ещё " + (plans.length - 8) : "And " + (plans.length - 8) + " more" });
    contentEl.createEl("p", {
      cls: "me-filter-hint",
      text: ru ? "При совпадении имён добавится номер. Obsidian обновит распознанные ссылки, если это разрешено в его настройках."
        : "Name conflicts get a number. Obsidian updates recognized links if its link settings allow it.",
    });
    const buttons = contentEl.createDiv({ cls: "me-filter-actions" });
    const cancel = buttons.createEl("button", { text: ru ? "Отмена" : "Cancel", attr: { type: "button" } });
    const go = buttons.createEl("button", { cls: "mod-cta", text: ru ? "Переместить (" + plans.length + ")" : "Move (" + plans.length + ")", attr: { type: "button" } });
    cancel.addEventListener("click", () => modal.close());
    go.addEventListener("click", () => {
      modal.close();
      this.moveAll(plans).catch(console.error);
    }, { once: true });
    modal.onClose = () => {
      if (this.bulk === modal) this.bulk = null;
      contentEl.empty();
    };
    modal.open();
  }

  private async moveAll(plans: readonly MovePlan[]): Promise<void> {
    await this.enqueue(async () => {
      let moved = 0;
      let failed = 0;
      let skipped = 0;
      for (const plan of plans) {
        if (!this.active(plan.epoch)) break;
        try {
          if (await this.move(plan, false) === "moved") moved++;
          else skipped++;
        } catch (error) {
          failed++;
          console.error("Media Engine: could not move " + plan.source, error);
        }
      }
      let aliasesSaved = true;
      if (moved) {
        try {
          await this.plugin.saveSettings();
        } catch (error) {
          aliasesSaved = false;
          console.error("Media Engine: could not save moved files' old paths", error);
        }
      }
      const remaining = plans.length - moved - failed - skipped;
      const ru = currentLang() === "ru";
      const parts = [ru ? "Перемещено: " + moved : "Moved: " + moved];
      if (skipped) parts.push(ru ? "Оставлено: " + skipped : "Left in place: " + skipped);
      if (failed) parts.push(ru ? "Ошибки: " + failed : "Failed: " + failed);
      if (remaining) parts.push(ru ? "Остановлено: " + remaining : "Stopped before: " + remaining);
      if (!aliasesSaved) parts.push(ru ? "Старые пути не сохранились" : "Old paths not saved");
      this.showOutcome(parts.join(" · "), true);
    });
  }

  /** Follow only already-known destinations. Don't scan or rewrite notes. */
  private async followRename(file: TAbstractFile, oldPath: string): Promise<void> {
    const folder = file instanceof TFolder;
    const update = (value: string): string => {
      const path = normalizePath(value.trim());
      const changed = folder ? isInside(path, oldPath) : path === oldPath;
      return changed ? file.path + path.slice(oldPath.length) : value;
    };

    let changed = false;
    const data = this.plugin.settings;
    if (folder) {
      const target = this.settings.targetFolder.trim() ? update(this.settings.targetFolder) : this.settings.targetFolder;
      const excluded = splitList(this.settings.excludedFolders);
      const nextExcluded = excluded.map(update);
      if (target !== this.settings.targetFolder) {
        this.settings.targetFolder = target;
        changed = true;
      }
      if (nextExcluded.some((value, i) => value !== excluded[i])) {
        this.settings.excludedFolders = nextExcluded.join("\n");
        changed = true;
      }
    }
    const moves = Object.entries(data.mediaMoves);
    if (moves.some(([, target]) => update(target) !== target)) {
      const remapped: Array<[string, string]> = moves.map(([source, target]) => [source, update(target)]);
      data.mediaMoves = Object.fromEntries(remapped.filter(([source, target]) => source !== target));
      changed = true;
    }
    if (changed) await this.plugin.saveSettings();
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
        const folder = title.closest(".nav-folder");
        if (folder && root.contains(folder)) folder.classList.toggle(HIDDEN_CLASS, hide);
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
      .setDesc(currentLang() === "ru" ? "Сначала покажет список и папку назначения." : "Review the files and destination before moving them.")
      .addButton((button) =>
        button.setButtonText(t("flt.moveBtn")).onClick(() => {
          this.previewMoveAll();
        }),
      );
    this.status = containerEl.createDiv({ cls: "me-filter-status", text: this.lastOutcome, attr: { role: "status" } });
  }
}
