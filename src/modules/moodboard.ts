import { MarkdownPostProcessorContext, Setting, setIcon } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { BlockRef } from "../core/blockEditor";
import { openLightbox } from "../core/lightbox";
import { MasonryBoard } from "../core/masonry";
import { clamp, mediaLabel, onUnload, parseBlock, readableOn, renderRaw, resolveMedia, setOption, toBool, toNumber } from "../core/media";
import type { MediaRef } from "../core/media";
import { MediaPickerModal, extractMediaLines, holdBlockInsertion } from "../core/picker";
import { cssWidth, makeResizable, parseAlign, persistToBlock } from "../core/resize";
import type { ModuleId } from "../settings";

const KEYS = ["width", "align", "columns", "gap", "layout", "radius", "lightbox", "autoplay"] as const;

export class MoodboardModule extends Module {
  readonly id: ModuleId = "moodboard";
  get name() {
    return t("mod.moodboard.name");
  }
  get description() {
    return t("mod.moodboard.desc");
  }

  load(): void {
    this.plugin.registerMarkdownCodeBlockProcessor("moodboard", (source, el, ctx) => {
      if (!this.enabled) return renderRaw("moodboard", source, el);
      this.render(source, el, ctx);
    });

    this.plugin.addCommand({
      id: "insert-moodboard",
      name: t("cmd.insertMoodboard"),
      editorCheckCallback: (checking, editor, view) => {
        if (!this.enabled) return false;
        if (checking) return true;
        const notePath = view.file?.path ?? "";
        const insert = holdBlockInsertion(editor, () => view.file?.path === notePath && this.app.workspace.getActiveFile()?.path === notePath);
        const fromSelection = extractMediaLines(editor.getSelection()).filter((line) => {
          const ref = resolveMedia(this.app, line, notePath, this.plugin.settings.mediaMoves);
          return ref?.kind === "image" || ref?.kind === "video";
        });
        if (fromSelection.length) {
          insert("moodboard", fromSelection);
          return true;
        }
        new MediaPickerModal(this.app, {
          title: t("picker.moodboard"),
          kind: "image",
          multiple: true,
          allowUrl: true,
          sourcePath: view.file?.path ?? "",
          onChoose: (lines) => { insert("moodboard", lines); },
        }).open();
        return true;
      },
    });
  }

  protected onEnable(): void {}

private render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const s = this.plugin.settings;
    const data = parseBlock(source, KEYS);
    const block = new BlockRef(this.app, ctx, el, "moodboard", source);
    const layout = data.options.layout === "grid" || data.options.layout === "masonry" ? data.options.layout : s.moodboard.layout;
    const columns = clamp(Math.round(toNumber(data.options.columns, s.moodboard.columns)), 1, 8);
    const gap = clamp(toNumber(data.options.gap, s.moodboard.gap), 0, 48);
    const radius = clamp(toNumber(data.options.radius, s.moodboard.radius), 0, 40);
    const lightbox = toBool(data.options.lightbox, s.moodboard.lightbox);
    const motion = (el.ownerDocument.defaultView ?? window).matchMedia("(prefers-reduced-motion: reduce)");
    const wantsVideo = () => toBool(data.options.autoplay, false) && !motion.matches;

    const wrapper = el.createDiv({ cls: "me-moodboard" });
    const grid = wrapper.createDiv({ cls: `me-mood-grid is-${layout}` });
    grid.style.setProperty("--me-gap", `${gap}px`);
    grid.style.setProperty("--me-radius", `${radius}px`);
    grid.style.setProperty("--me-cols", String(columns));
    const refs = data.items.map((item) => resolveMedia(this.app, item, ctx.sourcePath, s.mediaMoves)).filter((ref) => ref !== null);
    const gallery = refs.filter((ref) => ref.kind === "image").map((ref) => ({ src: ref.src, alt: mediaLabel(ref), remote: ref.remote }));
    const unloaded: Array<() => void> = [];
    let closeViewer: () => void = () => undefined;
    let activeVideo: HTMLVideoElement | null = null;
    const pending = new Map<HTMLElement, () => void>();
    const near = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const tile = entry.target as HTMLElement;
        const mount = pending.get(tile);
        near.unobserve(tile);
        pending.delete(tile);
        mount?.();
      }
    }, { rootMargin: "180px 0px" });
    const playing = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const video = entry.target as HTMLVideoElement;
        if (entry.isIntersecting && wantsVideo() && !activeVideo && video.dataset.manual !== "true") {
          video.muted = true;
          video.play().catch(() => undefined);
        } else if (!entry.isIntersecting) video.pause();
      }
    }, { threshold: 0.2 });
    const suspendMotion = () => { if (motion.matches && activeVideo?.dataset.auto === "true") activeVideo.pause(); };
    motion.addEventListener("change", suspendMotion);

    const masonry = layout === "masonry" ? new MasonryBoard(grid, gap) : null;
    let added = 0;
    let imageIndex = 0;
    const addTile = (ref: MediaRef): HTMLElement => {
      const tile = grid.createDiv({ cls: "me-tile" });
      const name = mediaLabel(ref);
      if (ref.kind === "color") {
        tile.addClass("is-color");
        tile.style.backgroundColor = ref.src;
        const label = tile.createSpan({ text: ref.src.toUpperCase() });
        if (ref.src.length === 5 || ref.src.length === 9) label.addClass("me-color-alpha");
        else label.style.color = readableOn(ref.src);
      } else if (ref.kind === "text") {
        tile.addClass("is-note");
        tile.setText(ref.alt);
      } else if (ref.kind === "image") {
        const position = imageIndex++;
        const load = () => {
          tile.removeClass("is-pending");
          const frame = lightbox
            ? tile.createEl("button", { cls: "me-tile-image is-clickable", attr: { type: "button", "aria-label": t("media.open", { name }) } })
            : tile.createDiv({ cls: "me-tile-image" });
          const img = frame.createEl("img", { attr: { alt: lightbox ? "" : name, decoding: "async", loading: "lazy", draggable: "false" } });
          img.addEventListener("error", () => {
            frame.remove();
            tile.addClass("is-missing");
            tile.setText(t("media.loadError", { name }));
          }, { once: true });
          img.src = ref.src;
          if (lightbox) frame.addEventListener("click", () => {
            closeViewer();
            closeViewer = openLightbox(this.app, this.plugin.remote, gallery, position, frame);
          });
        };
        tile.addClass("is-pending");
        pending.set(tile, () => {
          if (ref.remote) unloaded.push(this.plugin.remote.mount(tile, ref.src, load, {
            onRevoke: () => { tile.querySelector(".me-tile-image")?.remove(); tile.classList.remove("is-missing"); },
          }));
          else load();
        });
        near.observe(tile);
      } else if (ref.kind === "video") {
        tile.addClass("is-video");
        let player: HTMLVideoElement | null = null;
        const clear = () => {
          if (!player) return;
          playing.unobserve(player);
          player.pause();
          if (activeVideo === player) activeVideo = null;
          player.removeAttribute("src");
          player.load();
          player.remove();
          player = null;
        };
        unloaded.push(clear);
        const mount = (manual: boolean) => {
          if (player) return;
          tile.querySelector(".me-mood-play")?.remove();
          const video = tile.createEl("video", {
            attr: { controls: "", playsinline: "", preload: "metadata", "aria-label": t("mood.videoLabel", { name }) },
          });
          player = video;
          if (manual) video.dataset.manual = "true";
          else video.dataset.auto = "true";
          video.addEventListener("play", () => {
            if (activeVideo && activeVideo !== video) activeVideo.pause();
            activeVideo = video;
          });
          video.addEventListener("pause", () => { if (activeVideo === video) activeVideo = null; });
          video.addEventListener("error", () => {
            clear();
            tile.createDiv({ cls: "me-empty", text: t("video.loadError") });
          }, { once: true });
          playing.observe(video);
          video.src = ref.src;
          if (manual) {
            video.focus({ preventScroll: true });
            video.play().catch(() => undefined);
          }
        };
        const play = () => {
          const button = tile.createEl("button", { cls: "me-mood-play", attr: { type: "button" } });
          const marker = button.createSpan();
          setIcon(marker, "play");
          button.createSpan({ text: name });
          button.setAttr("aria-label", t("media.open", { name }));
          button.addEventListener("click", () => mount(true));
        };
        if (ref.remote) {
          unloaded.push(this.plugin.remote.mount(tile, ref.src, play, {
            onRevoke: () => { clear(); tile.querySelector(".me-mood-play")?.remove(); },
          }));
        } else if (wantsVideo()) {
          pending.set(tile, () => { if (wantsVideo()) mount(false); else play(); });
          near.observe(tile);
        } else play();
      } else {
        tile.addClass("is-missing");
        tile.setText(t(ref.missingReason === "not-media" ? "media.notMedia" : "missing", { name }));
      }
      masonry?.add(tile);
      return tile;
    };
    if (!refs.length) grid.createDiv({ cls: "me-empty", text: t("moodboard.empty") });
    const addNext = () => {
      const end = Math.min(refs.length, added + 48);
      for (; added < end; added++) addTile(refs[added]);
    };
    addNext();
    if (added < refs.length) {
      const footer = wrapper.createDiv({ cls: "me-mood-more" });
      const status = footer.createSpan({ text: t("picker.results", { shown: added, n: refs.length }), attr: { role: "status" } });
      const more = footer.createEl("button", { text: t("picker.more"), attr: { type: "button" } });
      more.addEventListener("click", () => {
        addNext();
        status.setText(t("picker.results", { shown: added, n: refs.length }));
        more.disabled = added >= refs.length;
      });
    }

    let lastColumns = columns;
    const fit = () => {
      if (!wrapper.clientWidth) return;
      const visibleColumns = Math.max(1, Math.min(columns, Math.floor(wrapper.clientWidth / 112)));
      if (lastColumns !== visibleColumns) {
        lastColumns = visibleColumns;
        grid.style.setProperty("--me-cols", String(visibleColumns));
      }
      masonry?.fit(visibleColumns);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(wrapper);

    const disposeResize = makeResizable({
      wrapper, common: s.common, persist: persistToBlock(block),
      width: cssWidth(data.options.width, s.common.width), align: parseAlign(data.options.align, s.common.align),
      onResize: fit,
      menu: (menu) => {
        for (const count of [2, 3, 4, 5]) {
          menu.addItem((item) => item.setTitle(t("menu.columns", { n: count })).setIcon("columns-3").setChecked(columns === count)
            .onClick(() => block.apply((inner) => setOption(inner, "columns", String(count)))));
        }
        menu.addSeparator();
        menu.addItem((item) => item
          .setTitle(layout === "masonry" ? t("menu.toGrid") : t("menu.toMasonry")).setIcon("layout-grid")
          .onClick(() => block.apply((inner) => setOption(inner, "layout", layout === "masonry" ? "grid" : "masonry"))));
      },
    });
    onUnload(ctx, el, () => {
      closeViewer();
      observer.disconnect();
      masonry?.dispose();
      near.disconnect();
      playing.disconnect();
      motion.removeEventListener("change", suspendMotion);
      pending.clear();
      unloaded.reverse().forEach((clear) => clear());
      disposeResize();
      block.dispose();
    });
  }
  renderSettings(containerEl: HTMLElement): void {
    const { plugin } = this;
    const m = plugin.settings.moodboard;

    new Setting(containerEl)
      .setName(t("mood.layout"))
      .setDesc(t("mood.layoutDesc"))
      .addDropdown((d) =>
        d.addOptions({ masonry: t("mood.masonry"), grid: t("mood.grid") }).setValue(m.layout).onChange(async (v) => {
          m.layout = v as "masonry" | "grid";
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl).setName(t("mood.columns")).addSlider((s) =>
      s.setLimits(1, 8, 1).setValue(m.columns).onChange(async (v) => {
        m.columns = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("mood.gap")).setDesc(t("mood.gapDesc")).addSlider((s) =>
      s.setLimits(0, 32, 1).setValue(m.gap).onChange(async (v) => {
        m.gap = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("mood.radius")).addSlider((s) =>
      s.setLimits(0, 32, 1).setValue(m.radius).onChange(async (v) => {
        m.radius = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("common.lightbox")).addToggle((tg) =>
      tg.setValue(m.lightbox).onChange(async (v) => {
        m.lightbox = v;
        await plugin.saveSettings();
      }),
    );

    const details = containerEl.createEl("details", { cls: "me-help" });
    details.createEl("summary", { text: t("mood.helpTitle") });
    details.createEl("pre", { text: t("mood.helpBody") });
  }
}
