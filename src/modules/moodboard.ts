import { MarkdownPostProcessorContext, Setting } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { BlockRef } from "../core/blockEditor";
import { openLightbox } from "../core/lightbox";
import { clamp, onUnload, parseBlock, readableOn, renderRaw, resolveMedia, setOption, toBool, toNumber } from "../core/media";
import { MediaPickerModal, extractMediaLines, insertBlock } from "../core/picker";
import { cssWidth, makeResizable, parseAlign, persistToBlock } from "../core/resize";
import type { ModuleId } from "../settings";

const KEYS = ["width", "align", "columns", "gap", "layout", "radius", "lightbox"] as const;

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
        const fromSelection = extractMediaLines(editor.getSelection());
        if (fromSelection.length) {
          insertBlock(editor, "moodboard", fromSelection);
          return true;
        }
        new MediaPickerModal(this.app, {
          title: t("picker.moodboard"),
          kind: "image",
          multiple: true,
          allowUrl: false,
          sourcePath: view.file?.path ?? "",
          onChoose: (lines) => insertBlock(editor, "moodboard", lines),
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

    const wrapper = el.createDiv({ cls: "me-moodboard" });
    const grid = wrapper.createDiv({ cls: `me-mood-grid is-${layout}` });
    grid.style.setProperty("--me-gap", `${gap}px`);
    grid.style.setProperty("--me-radius", `${radius}px`);
    grid.style.setProperty("--me-cols", String(columns));

    const refs = data.items.map((item) => resolveMedia(this.app, item, ctx.sourcePath)).filter((ref) => ref !== null);
    if (!refs.length) {
      grid.createDiv({ cls: "me-empty", text: t("moodboard.empty") });
    }

    const gallery = refs.filter((ref) => ref.kind === "image").map((ref) => ({ src: ref.src, alt: ref.alt }));
    let imageIndex = 0;
    for (const ref of refs) {
      const tile = grid.createDiv({ cls: "me-tile" });
      switch (ref.kind) {
        case "image": {
          const position = imageIndex++;
          tile.createEl("img", { attr: { src: ref.src, alt: ref.alt, loading: "lazy", draggable: "false" } });
          if (ref.alt) tile.setAttr("title", ref.alt);
          if (lightbox) {
            tile.addClass("is-clickable");
            tile.addEventListener("click", () => openLightbox(el.ownerDocument, gallery, position));
          }
          break;
        }
        case "video": {
          const video = tile.createEl("video", { attr: { src: ref.src, playsinline: "", loop: "", preload: "metadata" } });
          video.muted = true;
          video.autoplay = true;
          break;
        }
        case "color":
          tile.addClass("is-color");
          tile.style.background = ref.src;
          tile.style.color = readableOn(ref.src);
          tile.createSpan({ text: ref.src.toUpperCase() });
          break;
        case "text":
          tile.addClass("is-note");
          tile.setText(ref.alt);
          break;
        default:
          tile.addClass("is-missing");
          tile.setText(t("missing", { name: ref.raw }));
      }
    }

    // Fewer columns on narrow widths, so tiles never get tiny.
    const fit = () => {
      const width = wrapper.clientWidth;
      if (!width) return;
      grid.style.setProperty("--me-cols", String(Math.max(1, Math.min(columns, Math.floor(width / 110)))));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(wrapper);
    onUnload(ctx, el, () => observer.disconnect());

    makeResizable({
      wrapper,
      common: s.common,
      persist: persistToBlock(block),
      width: cssWidth(data.options.width, s.common.width),
      align: parseAlign(data.options.align, s.common.align),
      onResize: fit,
      menu: (menu) => {
        for (const count of [2, 3, 4, 5]) {
          menu.addItem((item) =>
            item
              .setTitle(t("menu.columns", { n: count }))
              .setIcon("columns-3")
              .setChecked(columns === count)
              .onClick(() => void block.edit((inner) => setOption(inner, "columns", String(count)))),
          );
        }
        menu.addSeparator();
        menu.addItem((item) =>
          item
            .setTitle(layout === "masonry" ? t("menu.toGrid") : t("menu.toMasonry"))
            .setIcon("layout-grid")
            .onClick(() => void block.edit((inner) => setOption(inner, "layout", layout === "masonry" ? "grid" : "masonry"))),
        );
      },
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
      s.setLimits(1, 8, 1).setValue(m.columns).setDynamicTooltip().onChange(async (v) => {
        m.columns = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("mood.gap")).setDesc(t("mood.gapDesc")).addSlider((s) =>
      s.setLimits(0, 32, 1).setValue(m.gap).setDynamicTooltip().onChange(async (v) => {
        m.gap = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("mood.radius")).addSlider((s) =>
      s.setLimits(0, 32, 1).setValue(m.radius).setDynamicTooltip().onChange(async (v) => {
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
