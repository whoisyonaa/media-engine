import { MarkdownView, Menu, Notice, Setting, TFile } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { IMAGE_EXT, MediaRef, clamp, resolveMedia } from "../core/media";
import { MediaPickerModal } from "../core/picker";
import { cssWidth, iconButton, makeResizable, parseAlign } from "../core/resize";
import type { Align, BannerEntry, ModuleId } from "../settings";

const MIN_HEIGHT = 60;
const MAX_HEIGHT = 900;
const DEFAULT_RATIO = "16 / 5";
const HEIGHT_PRESETS: [string, number][] = [
  ["ban.heightMenuSmall", 160],
  ["ban.heightMenuMedium", 240],
  ["ban.heightMenuLarge", 360],
];

/** Everything needed to draw one banner, with defaults filled in. */
interface BannerView {
  entry: BannerEntry;
  media: MediaRef | null;
  width: string;
  align: Align;
  /** 0 = auto. */
  height: number;
  y: number;
  fit: "cover" | "contain";
  pane: boolean;
  signature: string;
}

type Patch = { [K in keyof BannerEntry]?: BannerEntry[K] | null };

const NOTE_KEYS = ["width", "align", "height", "y", "fit", "pane"] as const;

export class BannerModule extends Module {
  readonly id: ModuleId = "banner";
  get name() {
    return t("mod.banner.name");
  }
  get description() {
    return t("mod.banner.desc");
  }

  private readonly fitters = new Map<HTMLElement, ResizeObserver>();
  private readonly watchers = new Map<HTMLElement, MutationObserver>();
  private scheduled = false;

  private get settings() {
    return this.plugin.settings.banner;
  }

  private get prop(): string {
    return this.settings.property.trim() || "banner";
  }

  load(): void {
    this.plugin.addCommand({
      id: "set-banner",
      name: t("cmd.setBanner"),
      checkCallback: (checking) => {
        const file = this.activeFile();
        if (!this.enabled || !file) return false;
        if (!checking) this.pick(file);
        return true;
      },
    });
    this.plugin.addCommand({
      id: "remove-banner",
      name: t("cmd.removeBanner"),
      checkCallback: (checking) => {
        const file = this.activeFile();
        if (!this.enabled || !file) return false;
        if (!checking) void this.remove(file);
        return true;
      },
    });
  }

  protected onEnable(): void {
    const { workspace, metadataCache, vault } = this.app;
    this.track(workspace.on("layout-change", () => this.schedule()), workspace);
    this.track(workspace.on("active-leaf-change", () => this.schedule()), workspace);
    this.track(workspace.on("file-open", () => this.schedule()), workspace);
    this.track(metadataCache.on("changed", () => this.schedule()), metadataCache);

    // Banners kept by the plugin follow their note when it is renamed, and go away when it is deleted.
    this.track(
      vault.on("rename", (file, oldPath) => {
        const banners = this.plugin.settings.banners;
        if (!banners[oldPath]) return;
        banners[file.path] = banners[oldPath];
        delete banners[oldPath];
        void this.plugin.saveSettings();
      }),
      vault,
    );
    this.track(
      vault.on("delete", (file) => {
        const banners = this.plugin.settings.banners;
        if (!banners[file.path]) return;
        delete banners[file.path];
        void this.plugin.saveSettings();
      }),
      vault,
    );

    // "Set as banner of the current note" for images in the file explorer.
    this.track(
      workspace.on("file-menu", (menu, file) => {
        const note = this.activeFile();
        if (!(file instanceof TFile) || !note || !IMAGE_EXT.has(file.extension.toLowerCase())) return;
        menu.addItem((item) =>
          item
            .setTitle(t("ban.fileMenu"))
            .setIcon("image")
            .onClick(() => void this.commit(note, { image: `[[${this.app.metadataCache.fileToLinktext(file, note.path)}]]`, y: null })),
        );
      }),
      workspace,
    );

    // Switching between reading and editing rebuilds the page, and not every switch fires an event.
    const interval = window.setInterval(() => this.refreshAll(), 1500);
    this.cleanup(() => window.clearInterval(interval));

    workspace.onLayoutReady(() => this.refreshAll());
  }

  protected onDisable(): void {
    document.querySelectorAll(".me-banner").forEach((el) => el.remove());
    this.fitters.forEach((observer) => observer.disconnect());
    this.fitters.clear();
    this.watchers.forEach((observer) => observer.disconnect());
    this.watchers.clear();
  }

  onSettingsChanged(): void {
    if (!this.enabled) return;
    document.querySelectorAll(".me-banner").forEach((el) => el.remove());
    this.refreshAll();
  }

  // ------------------------------------------------------------ reading

  private activeFile(): TFile | null {
    return this.app.workspace.getActiveViewOfType(MarkdownView)?.file ?? null;
  }

  private noteEntry(file: TFile): BannerEntry | null {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    let value = fm?.[this.prop];
    // An unquoted [[link]] in YAML is read as a nested list.
    if (Array.isArray(value)) {
      const first = value.flat(Infinity)[0];
      value = typeof first === "string" ? `[[${first}]]` : undefined;
    }
    if (typeof value !== "string" || !value.trim()) return null;

    const entry: BannerEntry = { image: value.trim() };
    const read = (key: (typeof NOTE_KEYS)[number]) => fm?.[`${this.prop}-${key}`];

    const height = read("height");
    if (height === "auto") entry.height = 0;
    else if (height !== undefined && Number.isFinite(Number(height))) entry.height = Number(height);
    const y = read("y");
    if (y !== undefined && Number.isFinite(Number(y))) entry.y = Number(y);
    const width = read("width");
    if (typeof width === "string" || typeof width === "number") entry.width = cssWidth(String(width), "100%");
    const align = read("align");
    if (typeof align === "string") entry.align = parseAlign(align, "center");
    const fit = read("fit");
    if (fit === "cover" || fit === "contain") entry.fit = fit;
    const pane = read("pane");
    if (typeof pane === "boolean") entry.pane = pane;
    return entry;
  }

  /** A banner written into the note wins over the one the plugin stores. */
  private entryFor(file: TFile): { entry: BannerEntry; inNote: boolean } | null {
    const fromNote = this.noteEntry(file);
    if (fromNote) return { entry: fromNote, inNote: true };
    const stored = this.plugin.settings.banners[file.path];
    return stored?.image ? { entry: stored, inNote: false } : null;
  }

  private viewFor(file: TFile): BannerView | null {
    const found = this.entryFor(file);
    if (!found) return null;
    const { entry } = found;
    const s = this.settings;

    const media = resolveMedia(this.app, entry.image, file.path);
    const view: BannerView = {
      entry,
      media,
      width: cssWidth(entry.width, cssWidth(s.width, "100%")),
      align: entry.align ?? s.align,
      height: entry.height !== undefined ? clamp(entry.height, 0, MAX_HEIGHT) : s.height,
      y: clamp(entry.y ?? 50, 0, 100),
      fit: entry.fit ?? s.fit,
      pane: entry.pane ?? s.pane,
      signature: "",
    };
    if (view.height > 0) view.height = Math.max(MIN_HEIGHT, view.height);
    view.signature = [file.path, entry.image, view.width, view.align, view.height, view.y, view.fit, view.pane, s.radius, media?.src ?? "none"].join("|");
    return view;
  }

  // ------------------------------------------------------------ rendering

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    window.requestAnimationFrame(() => {
      this.scheduled = false;
      if (this.enabled) this.refreshAll();
    });
  }

  private refreshAll(): void {
    for (const [el, observer] of this.fitters) {
      if (!el.isConnected) {
        observer.disconnect();
        this.fitters.delete(el);
      }
    }
    for (const [el, observer] of this.watchers) {
      if (!el.isConnected) {
        observer.disconnect();
        this.watchers.delete(el);
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) this.refreshView(leaf.view);
    }
  }

  private refreshView(view: MarkdownView): void {
    const file = view.file;
    if (!file) return;
    const config = this.viewFor(file);
    const sizers = Array.from(view.containerEl.querySelectorAll<HTMLElement>(".cm-sizer, .markdown-preview-sizer"));

    for (const sizer of sizers) {
      const existing = Array.from(sizer.children).find((child) => child.classList.contains("me-banner")) as HTMLElement | undefined;
      if (!config) {
        existing?.remove();
        continue;
      }
      if (existing && existing.dataset.sig === config.signature) continue;
      existing?.remove();
      sizer.prepend(this.build(file, config, sizer));

      // Reading mode redraws its content from time to time. Put the banner back when that happens.
      if (!this.watchers.has(sizer)) {
        const watcher = new MutationObserver(() => this.schedule());
        watcher.observe(sizer, { childList: true });
        this.watchers.set(sizer, watcher);
      }
    }
  }

  private build(file: TFile, view: BannerView, sizer: HTMLElement): HTMLElement {
    const s = this.settings;
    const el = createDiv({ cls: "me-banner" });
    el.dataset.sig = view.signature;
    el.toggleClass("is-pane", view.pane);

    const frame = el.createDiv({ cls: "me-banner-frame" });
    if (s.radius) frame.style.borderRadius = `${s.radius}px`;

    const isImage = view.media?.kind === "image";
    if (!isImage) {
      el.addClass("is-missing");
      frame.addClass("is-missing");
      frame.createDiv({ cls: "me-banner-note", text: t("ban.notFound", { name: view.entry.image }) });
    } else {
      this.paintImage(frame, view);
    }

    const fixed = view.height > 0;
    const canReposition = isImage && fixed && view.fit === "cover";

    makeResizable({
      wrapper: el,
      // Mouse-wheel scaling makes no sense when the banner spans the pane.
      common: { ...this.plugin.settings.common, wheelResize: this.plugin.settings.common.wheelResize && !view.pane },
      width: view.pane ? "100%" : view.width,
      align: view.align,
      minWidth: 200,
      handle: !view.pane,
      persist: (key, value) => void this.commit(file, { [key]: value }),
      reset: () => void this.commit(file, { width: null, align: null, height: null, y: null, fit: null, pane: null }),
      toolbar: (bar) => {
        iconButton(bar, "me-toolbar-btn", "image", t("ban.change"), () => this.pick(file));
        if (canReposition) {
          const move = iconButton(bar, "me-toolbar-btn", "move-vertical", t("ban.reposition"), () => {
            const on = !el.hasClass("is-repositioning");
            el.toggleClass("is-repositioning", on);
            move.toggleClass("is-active", on);
          });
        }
        iconButton(bar, "me-toolbar-btn", "trash-2", t("ban.remove"), () => void this.remove(file));
        bar.createDiv({ cls: "me-toolbar-sep" });
      },
      menu: (menu) => this.fillMenu(menu, file, view),
    });

    if (isImage) {
      this.addHeightHandle(frame, file);
      if (canReposition) this.bindReposition(el, frame, file);
    }
    if (view.pane) this.fitPane(el, sizer);
    return el;
  }

  /** The picture is a background, not an <img>: other plugins and themes leave such an element alone. */
  private paintImage(frame: HTMLElement, view: BannerView): void {
    const media = view.media;
    if (!media) return;
    const image = frame.createDiv({ cls: "me-banner-img" });
    image.style.backgroundImage = `url("${media.src.replace(/"/g, "%22")}")`;
    image.style.backgroundSize = view.fit;
    image.style.backgroundPosition = `50% ${view.y}%`;

    if (view.height > 0) {
      frame.style.height = `${view.height}px`;
      return;
    }
    // Auto: the frame takes the picture's own proportions, so nothing is cropped.
    frame.style.aspectRatio = DEFAULT_RATIO;
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth && probe.naturalHeight) frame.style.aspectRatio = `${probe.naturalWidth} / ${probe.naturalHeight}`;
    };
    probe.src = media.src;
  }

  private fillMenu(menu: Menu, file: TFile, view: BannerView): void {
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("ban.heightMenuAuto"))
        .setIcon("maximize")
        .setChecked(view.height === 0)
        .onClick(() => void this.commit(file, { height: 0, y: null })),
    );
    for (const [key, px] of HEIGHT_PRESETS) {
      menu.addItem((item) =>
        item
          .setTitle(`${t(key as "ban.heightMenuSmall")} (${px})`)
          .setIcon("move-vertical")
          .setChecked(view.height === px)
          .onClick(() => void this.commit(file, { height: px })),
      );
    }
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(view.fit === "cover" ? t("ban.fitContain") : t("ban.fitCover"))
        .setIcon(view.fit === "cover" ? "minimize-2" : "maximize-2")
        .onClick(() => void this.commit(file, { fit: view.fit === "cover" ? "contain" : "cover" })),
    );
    menu.addItem((item) =>
      item
        .setTitle(t("ban.paneToggle"))
        .setIcon("move-horizontal")
        .setChecked(view.pane)
        .onClick(() => void this.commit(file, { pane: !view.pane })),
    );
    menu.addSeparator();
    menu.addItem((item) => item.setTitle(t("ban.change")).setIcon("image").onClick(() => this.pick(file)));
    menu.addItem((item) => item.setTitle(t("ban.remove")).setIcon("trash-2").onClick(() => void this.remove(file)));
    menu.addItem((item) => item.setTitle(t("ban.resetLayout")).setIcon("rotate-ccw").onClick(() => void this.commit(file, { width: null, align: null, height: null, y: null, fit: null, pane: null })));
  }

  private bindReposition(el: HTMLElement, frame: HTMLElement, file: TFile): void {
    const image = frame.querySelector<HTMLElement>(".me-banner-img");
    if (!image) return;
    const probe = new Image();
    probe.src = (this.viewFor(file)?.media?.src) ?? "";

    frame.addEventListener("pointerdown", (event) => {
      if (!el.hasClass("is-repositioning") || (event.target as HTMLElement).closest(".me-icon-btn, .me-banner-handle")) return;
      event.preventDefault();
      frame.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startPos = parseFloat(image.style.backgroundPosition.split(" ")[1]) || 50;
      // How many pixels of the picture are cropped away: that is the distance the focus can travel.
      const scale = Math.max(frame.clientWidth / Math.max(1, probe.naturalWidth), frame.clientHeight / Math.max(1, probe.naturalHeight));
      const overflow = Math.max(1, probe.naturalHeight * scale - frame.clientHeight);
      let current = startPos;

      const move = (e: PointerEvent) => {
        current = clamp(startPos - ((e.clientY - startY) / overflow) * 100, 0, 100);
        image.style.backgroundPosition = `50% ${current}%`;
      };
      const up = () => {
        frame.removeEventListener("pointermove", move);
        frame.removeEventListener("pointerup", up);
        frame.removeEventListener("pointercancel", up);
        void this.commit(file, { y: Math.round(current) });
      };
      frame.addEventListener("pointermove", move);
      frame.addEventListener("pointerup", up);
      frame.addEventListener("pointercancel", up);
    });
  }

  private addHeightHandle(frame: HTMLElement, file: TFile): void {
    const handle = frame.createDiv({ cls: "me-banner-handle", attr: { "aria-label": t("ban.dragHeight") } });
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      handle.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startHeight = frame.getBoundingClientRect().height;
      let current = startHeight;

      const move = (e: PointerEvent) => {
        current = clamp(startHeight + (e.clientY - startY), MIN_HEIGHT, MAX_HEIGHT);
        // Dragging switches the banner from auto to a fixed height.
        frame.style.aspectRatio = "auto";
        frame.style.height = `${current}px`;
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        void this.commit(file, { height: Math.round(current) });
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  /** Stretches the banner across the whole pane instead of the text column. */
  private fitPane(el: HTMLElement, sizer: HTMLElement): void {
    const pane = sizer.parentElement;
    if (!pane) return;
    const fit = () => {
      if (!el.isConnected) return;
      el.style.marginLeft = "0px";
      el.style.width = "100%";
      const own = el.getBoundingClientRect();
      const outer = pane.getBoundingClientRect();
      el.style.marginLeft = `${outer.left + pane.clientLeft - own.left}px`;
      el.style.width = `${pane.clientWidth}px`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    this.fitters.set(el, observer);
    window.requestAnimationFrame(fit);
  }

  // ------------------------------------------------------------ writing

  private pick(file: TFile): void {
    new MediaPickerModal(this.app, {
      title: t("picker.banner"),
      kind: "image",
      multiple: false,
      allowUrl: true,
      sourcePath: file.path,
      onChoose: (lines) => {
        const line = lines[0];
        if (!line) return;
        // `![[name]]` -> `[[name]]`, links stay as they are. A new picture starts centred.
        void this.commit(file, { image: line.startsWith("!") ? line.slice(1) : line, y: null });
      },
    }).open();
  }

  /**
   * Applies a change. By default it goes to the plugin's own storage, so notes stay clean.
   * Banners that already live in a note's properties are moved out, unless "save inside the note" is on.
   */
  private async commit(file: TFile, patch: Patch): Promise<void> {
    const merged: Record<string, unknown> = { ...(this.entryFor(file)?.entry ?? { image: "" }) };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) delete merged[key];
      else merged[key] = value;
    }
    const entry = merged as unknown as BannerEntry;
    if (!entry.image) return;

    try {
      if (this.settings.storeInNote) {
        await this.writeNote(file, entry);
        if (this.plugin.settings.banners[file.path]) {
          delete this.plugin.settings.banners[file.path];
          await this.plugin.saveSettings();
        }
      } else {
        this.plugin.settings.banners[file.path] = entry;
        await this.plugin.saveSettings();
        await this.clearNote(file);
      }
    } catch (error) {
      console.error("Media Engine: could not save the banner", error);
      new Notice(`Media Engine: ${t("ban.writeFail")}`);
    }
    this.refreshAll();
  }

  private async writeNote(file: TFile, entry: BannerEntry): Promise<void> {
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm[this.prop] = entry.image;
      for (const key of NOTE_KEYS) {
        const value = entry[key];
        const name = `${this.prop}-${key}`;
        if (value === undefined) delete fm[name];
        else fm[name] = key === "height" && value === 0 ? "auto" : value;
      }
    });
  }

  /** Removes our properties from a note, but only if they are there, so untouched notes stay untouched. */
  private async clearNote(file: TFile): Promise<void> {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
    if (!fm || fm[this.prop] === undefined) return;
    await this.app.fileManager.processFrontMatter(file, (data: Record<string, unknown>) => {
      delete data[this.prop];
      for (const key of NOTE_KEYS) delete data[`${this.prop}-${key}`];
    });
  }

  private async remove(file: TFile): Promise<void> {
    delete this.plugin.settings.banners[file.path];
    await this.plugin.saveSettings();
    await this.clearNote(file);
    this.refreshAll();
  }

  // ------------------------------------------------------------ settings

  renderSettings(containerEl: HTMLElement, redraw: () => void): void {
    const { plugin } = this;
    const b = plugin.settings.banner;

    new Setting(containerEl)
      .setName(t("ban.storage"))
      .setDesc(t("ban.storageDesc"))
      .addToggle((tg) =>
        tg.setValue(b.storeInNote).onChange(async (v) => {
          b.storeInNote = v;
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName(t("ban.property"))
      .setDesc(t("ban.propertyDesc"))
      .addText((tx) =>
        tx.setPlaceholder("banner").setValue(b.property).onChange(async (v) => {
          b.property = v.trim() || "banner";
          await plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName(t("ban.height"))
      .setDesc(t("ban.heightDesc"))
      .addDropdown((d) =>
        d
          .addOptions({ auto: t("ban.heightAuto"), fixed: t("ban.heightFixed") })
          .setValue(b.height > 0 ? "fixed" : "auto")
          .onChange(async (v) => {
            b.height = v === "fixed" ? 240 : 0;
            await plugin.saveSettings();
            redraw();
          }),
      );
    if (b.height > 0) {
      new Setting(containerEl).setName(t("ban.heightPx")).addSlider((s) =>
        s.setLimits(80, 600, 10).setValue(b.height).setDynamicTooltip().onChange(async (v) => {
          b.height = v;
          await plugin.saveSettings();
        }),
      );
    }

    new Setting(containerEl)
      .setName(t("common.width"))
      .setDesc(t("common.widthDesc"))
      .addText((tx) =>
        tx.setPlaceholder("100%").setValue(b.width).onChange(async (v) => {
          b.width = v.trim() || "100%";
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl).setName(t("common.align")).addDropdown((d) =>
      d
        .addOptions({ left: t("align.left"), center: t("align.center"), right: t("align.right") })
        .setValue(b.align)
        .onChange(async (v) => {
          b.align = v as Align;
          await plugin.saveSettings();
        }),
    );
    new Setting(containerEl)
      .setName(t("ban.fit"))
      .setDesc(t("ban.fitDesc"))
      .addDropdown((d) =>
        d.addOptions({ cover: t("fit.cover"), contain: t("fit.contain") }).setValue(b.fit).onChange(async (v) => {
          b.fit = v as "cover" | "contain";
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName(t("ban.pane"))
      .setDesc(t("ban.paneDesc"))
      .addToggle((tg) =>
        tg.setValue(b.pane).onChange(async (v) => {
          b.pane = v;
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl).setName(t("mood.radius")).addSlider((s) =>
      s.setLimits(0, 32, 1).setValue(b.radius).setDynamicTooltip().onChange(async (v) => {
        b.radius = v;
        await plugin.saveSettings();
      }),
    );

    const details = containerEl.createEl("details", { cls: "me-help" });
    details.createEl("summary", { text: t("ban.helpTitle") });
    details.createEl("pre", { text: t("ban.helpBody") });
  }
}
