import { MarkdownView, Menu, Notice, Setting, TAbstractFile, TFile, TFolder } from "obsidian";
import { currentLang, t } from "../i18n";
import { retargetBannerRef } from "../core/bannerRefs";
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

  private readonly mounted = new Map<HTMLElement, { view: MarkdownView; signature: string; cleanup: () => void }>();
  private readonly watchers = new Map<MarkdownView, MutationObserver>();
  private readonly references = new Map<string, { file: TFile; path: string; raw: string }>();
  private readonly refreshFiles = new Set<TFile>();
  private readonly writeQueues = new WeakMap<TFile, Promise<void>>();
  private refreshEverything = false;
  private frameRequest: number | null = null;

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
    this.track(metadataCache.on("changed", (file) => this.schedule(file)), metadataCache);

    this.track(vault.on("rename", (file, oldPath) => {
      this.followRename(file, oldPath).catch(console.error);
    }), vault);
    this.track(vault.on("create", (file) => {
      if (file instanceof TFile && IMAGE_EXT.has(file.extension.toLowerCase())) this.schedule();
    }), vault);
    this.track(vault.on("delete", (file) => {
      // Preserve the banner preference if a deleted file is later restored.
      if (file instanceof TFile && IMAGE_EXT.has(file.extension.toLowerCase())) this.schedule();
    }), vault);

    this.track(
      workspace.on("file-menu", (menu, file) => {
        const note = this.activeFile();
        if (!(file instanceof TFile) || !note || !IMAGE_EXT.has(file.extension.toLowerCase())) return;
        menu.addItem((item) =>
          item
            .setTitle(t("ban.fileMenu"))
            .setIcon("image")
            .onClick(() => {
              this.commit(note, { image: this.app.fileManager.generateMarkdownLink(file, note.path), y: null }).catch(console.error);
            }),
        );
      }),
      workspace,
    );

    workspace.onLayoutReady(() => {
      if (!this.enabled) return;
      this.indexStoredBanners();
      this.schedule();
    });
  }

  protected onDisable(): void {
    if (this.frameRequest !== null) window.cancelAnimationFrame(this.frameRequest);
    this.frameRequest = null;
    this.refreshEverything = false;
    this.refreshFiles.clear();
    this.watchers.forEach((observer) => observer.disconnect());
    this.watchers.clear();
    for (const el of this.mounted.keys()) this.unmount(el);
    this.references.clear();
  }

  onSettingsChanged(): void {
    if (!this.enabled) return;
    this.indexStoredBanners();
    this.schedule();
  }

  private indexStoredBanners(): void {
    const { banners, mediaMoves } = this.plugin.settings;
    for (const [notePath, entry] of Object.entries(banners)) {
      const previous = this.references.get(notePath);
      if (entry.image === previous?.raw && previous?.file.path === previous?.path) continue;
      if (!entry.image) continue;
      const file = resolveMedia(this.app, entry.image, notePath, mediaMoves)?.file;
      if (file) this.references.set(notePath, { file, path: file.path, raw: entry.image });
      else this.references.delete(notePath);
    }
    for (const notePath of this.references.keys()) {
      if (!banners[notePath]) this.references.delete(notePath);
    }
  }

  private async followRename(file: TAbstractFile, oldPath: string): Promise<void> {
    const { banners } = this.plugin.settings;
    const folder = file instanceof TFolder;
    const movedFrom = (path: string) => path === oldPath || (folder && path.startsWith(oldPath + "/"));
    let changed = false;

    // Only touch the plugin's own data. Obsidian takes care of its own links.
    for (const [notePath, entry] of Object.entries(banners)) {
      let targetNotePath = notePath;
      const knownImage = this.references.get(notePath);
      if (movedFrom(notePath)) {
        const next = file.path + notePath.slice(oldPath.length);
        if (!banners[next]) {
          banners[next] = entry;
          delete banners[notePath];
          this.references.delete(notePath);
          if (knownImage) this.references.set(next, knownImage);
          targetNotePath = next;
          changed = true;
        }
      }
      if (
        knownImage && knownImage.raw === entry.image && (knownImage.file === file || movedFrom(knownImage.path))
        && this.app.vault.getAbstractFileByPath(knownImage.file.path) === knownImage.file
      ) {
        const next = knownImage.file.path;
        const raw = retargetBannerRef(entry.image, next);
        banners[targetNotePath] = { ...entry, image: raw };
        this.references.set(targetNotePath, { file: knownImage.file, path: next, raw });
        changed = true;
      }
    }
    if (changed) await this.plugin.saveSettings();
    this.schedule();
  }

  // ------------------------------------------------------------ reading

  private activeFile(): TFile | null {
    return this.app.workspace.getActiveViewOfType(MarkdownView)?.file ?? null;
  }

  private asImage(value: unknown): string | null {
    if (Array.isArray(value)) {
      const first: unknown = value.flat(Infinity)[0];
      value = typeof first === "string" ? "[[" + first + "]]" : undefined;
    }
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  private noteEntry(file: TFile): BannerEntry | null {
    const fm: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const value = this.asImage(fm?.[this.prop]);
    if (!value) return null;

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

    const media = resolveMedia(this.app, entry.image, file.path, this.plugin.settings.mediaMoves);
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
    view.signature = [file.path, entry.image, view.width, view.align, view.height, view.y, view.fit, view.pane, s.radius, media?.src ?? "none", this.plugin.settings.common.wheelResize].join("|");
    return view;
  }

  // ------------------------------------------------------------ rendering

  private schedule(file?: TFile): void {
    if (!this.enabled) return;
    if (file) this.refreshFiles.add(file);
    else this.refreshEverything = true;
    if (this.frameRequest !== null) return;
    this.frameRequest = window.requestAnimationFrame(() => {
      this.frameRequest = null;
      const files = new Set(this.refreshFiles);
      this.refreshFiles.clear();
      const all = this.refreshEverything;
      this.refreshEverything = false;
      if (this.enabled) this.refreshOpenViews(all ? undefined : files);
    });
  }

  private unmount(el: HTMLElement): void {
    this.mounted.get(el)?.cleanup();
    this.mounted.delete(el);
    el.remove();
  }

  private refreshOpenViews(files?: ReadonlySet<TFile>): void {
    const views = new Set(
      this.app.workspace.getLeavesOfType("markdown").map((leaf) => leaf.view).filter((view): view is MarkdownView => view instanceof MarkdownView),
    );
    for (const [view, watcher] of this.watchers) {
      if (views.has(view)) continue;
      watcher.disconnect();
      this.watchers.delete(view);
    }
    for (const [el, record] of this.mounted) {
      if (!el.isConnected || !views.has(record.view)) this.unmount(el);
    }
    for (const view of views) {
      if (!this.watchers.has(view)) this.watchView(view);
      if (!view.file || !files || files.has(view.file)) this.refreshView(view);
    }
  }

  /** Reattach only when the editing/reading container's actual sizer is replaced. */
  private watchView(view: MarkdownView): void {
    const selector = ".cm-sizer, .markdown-preview-sizer, .me-banner";
    const relevant = (nodes: NodeList) => Array.from(nodes).some((node) => {
      if (node.nodeType !== 1) return false;
      const el = node as Element;
      return el.matches(selector) || el.querySelector(selector) !== null;
    });
    const observer = new MutationObserver((changes) => {
      if (changes.some((change) => relevant(change.removedNodes) || relevant(change.addedNodes))) this.schedule(view.file ?? undefined);
    });
    observer.observe(view.containerEl, { childList: true, subtree: true });
    this.watchers.set(view, observer);
  }

  private refreshView(view: MarkdownView): void {
    const file = view.file;
    const config = file ? this.viewFor(file) : null;
    const sizers = Array.from(view.containerEl.querySelectorAll<HTMLElement>(".cm-sizer, .markdown-preview-sizer"));

    for (const sizer of sizers) {
      const existing = Array.from(sizer.children).find((child) => child.classList.contains("me-banner")) as HTMLElement | undefined;
      if (!config || !file) {
        if (existing) this.unmount(existing);
        continue;
      }
      if (existing && this.mounted.get(existing)?.signature === config.signature) continue;
      const focused = existing?.ownerDocument.activeElement;
      const focusHandle = focused?.classList.contains("me-banner-handle") && existing?.contains(focused);
      const focusCrop = focused?.classList.contains("me-banner-frame") && existing?.contains(focused)
        && existing?.classList.contains("is-repositioning");
      if (existing) this.unmount(existing);
      const banner = this.build(file, config, sizer);
      this.mounted.set(banner.el, { view, signature: config.signature, cleanup: banner.cleanup });
      if (focusHandle) banner.el.querySelector<HTMLElement>(".me-banner-handle")?.focus({ preventScroll: true });
      if (focusCrop) {
        const frame = banner.el.querySelector<HTMLElement>(".me-banner-frame");
        const crop = banner.el.querySelector<HTMLElement>(".me-banner-crop");
        if (frame && crop) {
          banner.el.addClass("is-repositioning");
          crop.addClass("is-active");
          crop.setAttribute("aria-pressed", "true");
          frame.tabIndex = 0;
          frame.focus({ preventScroll: true });
        }
      }
    }
  }

  private build(file: TFile, view: BannerView, sizer: HTMLElement): { el: HTMLElement; cleanup: () => void } {
    const s = this.settings;
    const el = sizer.createDiv({ cls: "me-banner", prepend: true });
    el.toggleClass("is-pane", view.pane);

    const frame = el.createDiv({ cls: "me-banner-frame" });
    if (s.radius) frame.style.borderRadius = String(s.radius) + "px";
    const fixed = view.height > 0;
    if (fixed) frame.style.height = String(view.height) + "px";
    else frame.style.setProperty("--me-banner-aspect", DEFAULT_RATIO);

    const media = view.media?.kind === "image" ? view.media : null;
    const mounted = media ? this.paintImage(frame, view, media) : null;
    if (!media) {
      el.addClass("is-missing");
      frame.addClass("is-missing");
      frame.createDiv({ cls: "me-banner-note", text: t("ban.notFound", { name: view.entry.image }) });
    }

    const canReposition = mounted && fixed && view.fit === "cover";
    const toggleReposition = (on: boolean, button: HTMLElement) => {
      el.toggleClass("is-repositioning", on);
      button.toggleClass("is-active", on);
      button.setAttribute("aria-pressed", String(on));
      frame.tabIndex = on ? 0 : -1;
      if (on) frame.focus();
    };

    makeResizable({
      wrapper: el,
      common: { ...this.plugin.settings.common, wheelResize: this.plugin.settings.common.wheelResize && !view.pane },
      width: view.pane ? "100%" : view.width,
      align: view.align,
      minWidth: 200,
      handle: !view.pane,
      persist: (key, value) => {
        this.commit(file, { [key]: value }).catch(console.error);
      },
      reset: () => {
        this.commit(file, { width: null, align: null, height: null, y: null, fit: null, pane: null }).catch(console.error);
      },
      toolbar: (bar) => {
        iconButton(bar, "me-toolbar-btn", "image", t("ban.change"), () => this.pick(file));
        if (canReposition) {
          const label = t("ban.reposition");
          const move = iconButton(bar, "me-toolbar-btn me-banner-crop", "move-vertical", label, () => {
            if (mounted.image.naturalWidth > 0) toggleReposition(!el.hasClass("is-repositioning"), move);
          });
          move.setAttribute("aria-pressed", "false");
          frame.setAttribute("role", "group");
          frame.setAttribute("aria-label", label);
          frame.addEventListener("keydown", (event) => {
            if (!el.hasClass("is-repositioning") || event.target !== frame) return;
            if (event.key === "Escape") {
              event.preventDefault();
              toggleReposition(false, move);
              move.focus();
              return;
            }
            const current = this.getVerticalFocus(mounted.image);
            const next = event.key === "ArrowUp" ? current - 5 : event.key === "ArrowDown" ? current + 5
              : event.key === "Home" ? 0 : event.key === "End" ? 100 : null;
            if (next === null) return;
            event.preventDefault();
            this.commit(file, { y: clamp(next, 0, 100) }).catch(console.error);
          });
        }
        bar.createDiv({ cls: "me-toolbar-sep" });
      },
      menu: (menu) => this.fillMenu(menu, file, view),
    });

    if (mounted) {
      this.addHeightHandle(frame, file);
      if (canReposition) this.bindReposition(el, frame, mounted.image, file);
    }
    const stopFitting = view.pane ? this.fitPane(el, sizer) : undefined;
    return {
      el,
      cleanup: () => {
        stopFitting?.();
        mounted?.cleanup();
      },
    };
  }

  private paintImage(frame: HTMLElement, view: BannerView, media: MediaRef): { image: HTMLImageElement; cleanup: () => void } {
    const image = frame.createEl("img", { cls: "me-banner-img", attr: { alt: media.alt, decoding: "async", draggable: "false" } });
    image.style.objectFit = view.fit;
    image.style.objectPosition = "50% " + view.y + "%";
    image.hidden = true;
    const error = frame.createDiv({ cls: "me-banner-note", text: t("ban.notFound", { name: view.entry.image }) });
    error.hidden = true;
    const loaded = () => {
      if (view.height === 0 && image.naturalWidth && image.naturalHeight) {
        frame.style.setProperty("--me-banner-aspect", String(image.naturalWidth) + " / " + String(image.naturalHeight));
      }
      image.hidden = false;
      error.hidden = true;
    };
    const failed = () => {
      if (!image.hasAttribute("src")) return;
      image.hidden = true;
      error.hidden = false;
    };
    image.addEventListener("load", loaded);
    image.addEventListener("error", failed);
    const remote = /^https?:/i.test(media.src);
    const gate = remote ? frame.createDiv({ cls: "me-banner-remote" }) : null;
    frame.toggleClass("is-waiting", gate !== null);
    const revoke = () => {
      image.removeAttribute("src");
      image.hidden = true;
      error.hidden = true;
      if (gate) {
        gate.hidden = false;
        frame.addClass("is-waiting");
      }
      if (view.height === 0) frame.style.setProperty("--me-banner-aspect", DEFAULT_RATIO);
    };
    const load = () => {
      if (gate) {
        gate.hidden = true;
        frame.removeClass("is-waiting");
      }
      error.hidden = true;
      image.src = media.src;
    };
    const forget = gate ? this.plugin.remote.mount(gate, media.src, load, { compact: true, onRevoke: revoke }) : undefined;
    if (!gate) load();
    return {
      image,
      cleanup: () => {
        forget?.();
        image.removeEventListener("load", loaded);
        image.removeEventListener("error", failed);
        revoke();
      },
    };
  }

  private getVerticalFocus(image: HTMLImageElement): number {
    const n = Number.parseFloat(image.style.objectPosition.split(" ")[1] ?? "");
    return Number.isFinite(n) ? n : 50;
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

  private bindReposition(el: HTMLElement, frame: HTMLElement, image: HTMLImageElement, file: TFile): void {
    frame.addEventListener("pointerdown", (event) => {
      const target = event.target as Element | null;
      if (!el.hasClass("is-repositioning") || target?.closest("button, [role=button]") || !image.naturalWidth || !image.naturalHeight) return;
      event.preventDefault();
      frame.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startPos = this.getVerticalFocus(image);
      const scale = Math.max(frame.clientWidth / image.naturalWidth, frame.clientHeight / image.naturalHeight);
      const overflow = Math.max(1, image.naturalHeight * scale - frame.clientHeight);
      let current = startPos;

      const move = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        current = clamp(startPos - ((e.clientY - startY) / overflow) * 100, 0, 100);
        image.style.objectPosition = "50% " + current + "%";
      };
      const finish = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        frame.removeEventListener("pointermove", move);
        frame.removeEventListener("pointerup", finish);
        frame.removeEventListener("pointercancel", finish);
        frame.removeEventListener("lostpointercapture", finish);
        if (e.type !== "pointerup") image.style.objectPosition = "50% " + startPos + "%";
        else if (Math.round(current) !== Math.round(startPos)) this.commit(file, { y: Math.round(current) }).catch(console.error);
      };
      frame.addEventListener("pointermove", move);
      frame.addEventListener("pointerup", finish);
      frame.addEventListener("pointercancel", finish);
      frame.addEventListener("lostpointercapture", finish);
    });
  }

  private addHeightHandle(frame: HTMLElement, file: TFile): void {
    const label = t("ban.dragHeight");
    const handle = frame.createEl("button", { cls: "me-banner-handle", attr: { type: "button", "aria-label": label, title: label } });
    let pointerEnd = 0;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      event.stopPropagation();
      handle.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startHeight = frame.getBoundingClientRect().height;
      const oldHeight = frame.style.height;
      let current = startHeight;

      const move = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        current = clamp(startHeight + (e.clientY - startY), MIN_HEIGHT, MAX_HEIGHT);
        frame.addClass("is-sizing");
        frame.style.height = String(current) + "px";
      };
      const finish = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", finish);
        handle.removeEventListener("pointercancel", finish);
        handle.removeEventListener("lostpointercapture", finish);
        frame.removeClass("is-sizing");
        if (e.type === "pointerup" && Math.round(current) !== Math.round(startHeight)) {
          pointerEnd = Date.now();
          this.commit(file, { height: Math.round(current) }).catch(console.error);
        } else {
          frame.style.height = oldHeight;
        }
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", finish);
      handle.addEventListener("pointercancel", finish);
      handle.addEventListener("lostpointercapture", finish);
    });
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const current = frame.getBoundingClientRect().height;
      const height = clamp(current + (event.key === "ArrowUp" ? -20 : 20), MIN_HEIGHT, MAX_HEIGHT);
      this.commit(file, { height: Math.round(height) }).catch(console.error);
    });
    handle.addEventListener("click", (event) => {
      if (Date.now() - pointerEnd < 300) return;
      const current = this.viewFor(file);
      if (!current) return;
      const menu = new Menu();
      this.fillMenu(menu, file, current);
      // Keyboard-generated activation has no pointer coordinates.
      if (event.detail) menu.showAtMouseEvent(event);
      else {
        const rect = handle.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom });
      }
    });
  }

  /** Stretches the banner across the whole pane instead of the text column. */
  private fitPane(el: HTMLElement, sizer: HTMLElement): (() => void) | undefined {
    const pane = sizer.parentElement;
    if (!pane) return undefined;
    const fit = () => {
      if (!el.isConnected) return;
      const own = sizer.getBoundingClientRect();
      const outer = pane.getBoundingClientRect();
      el.style.setProperty("--me-pane-offset", String(outer.left + pane.clientLeft - own.left) + "px");
      el.style.setProperty("--me-pane-width", String(pane.clientWidth) + "px");
    };
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    const frame = window.requestAnimationFrame(fit);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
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

  private enqueueWrite(file: TFile, action: () => Promise<void>): Promise<void> {
    const before = this.writeQueues.get(file) ?? Promise.resolve();
    const result = before.catch(() => undefined).then(async () => {
      if (!this.enabled || this.app.vault.getAbstractFileByPath(file.path) !== file) return;
      await action();
    });
    this.writeQueues.set(file, result);
    return result.catch((error: unknown) => {
      console.error("Media Engine: could not save the banner", error);
      new Notice("Media Engine: " + t("ban.writeFail"));
    }).finally(() => {
      if (this.writeQueues.get(file) === result) this.writeQueues.delete(file);
      this.schedule(file);
    });
  }

  /** Change the existing storage in place. The setting only applies to new banners. */
  private async commit(file: TFile, patch: Patch): Promise<void> {
    const prop = this.prop;
    const shown = this.entryFor(file);
    await this.enqueueWrite(file, async () => {
      if (prop !== this.prop) return;
      const latest = this.entryFor(file);
      const inNote = shown?.inNote ?? latest?.inNote ?? this.settings.storeInNote;
      if (inNote) {
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          const current = this.asImage(fm[prop]);
          if (shown?.inNote && current !== shown.entry.image) {
            throw new Error("Banner image changed before this edit");
          }
          if (!current && typeof patch.image !== "string") return;
          for (const key of ["image", ...NOTE_KEYS] as const) {
            if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
            const value = patch[key];
            const name = key === "image" ? prop : prop + "-" + key;
            if (value === null || value === undefined) delete fm[name];
            else fm[name] = key === "height" && value === 0 ? "auto" : value;
          }
        });
      } else {
        if (latest?.inNote) return;
        const banners = this.plugin.settings.banners;
        const merged: Record<string, unknown> = { ...(banners[file.path] ?? { image: "" }) };
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === undefined) delete merged[key];
          else merged[key] = value;
        }
        if (typeof merged.image !== "string" || !merged.image) return;
        banners[file.path] = merged as unknown as BannerEntry;
        await this.plugin.saveSettings();
      }
    });
  }

  private async remove(file: TFile): Promise<void> {
    const prop = this.prop;
    const visible = this.noteEntry(file);
    await this.enqueueWrite(file, async () => {
      if (prop !== this.prop) return;
      if (visible) {
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
          if (this.asImage(fm[prop]) !== visible.image) throw new Error("Banner image changed before removal");
          delete fm[prop];
          for (const key of NOTE_KEYS) delete fm[prop + "-" + key];
        });
      }
      if (this.plugin.settings.banners[file.path]) {
        delete this.plugin.settings.banners[file.path];
        this.references.delete(file.path);
        await this.plugin.saveSettings();
      }
    });
  }

  // ------------------------------------------------------------ settings

  renderSettings(containerEl: HTMLElement, redraw: () => void): void {
    const { plugin } = this;
    const b = plugin.settings.banner;

    new Setting(containerEl)
      .setName(t("ban.storage"))
      .setDesc(currentLang() === "ru" ? "Где сохранять новые обложки. Уже существующие остаются на своём месте."
        : "Where to save new banners. Existing banners stay where you put them.")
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
