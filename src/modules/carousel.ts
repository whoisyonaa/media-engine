import { MarkdownPostProcessorContext, Setting } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { BlockRef } from "../core/blockEditor";
import { openLightbox } from "../core/lightbox";
import { MediaRef, clamp, onUnload, parseBlock, parseRatio, renderRaw, resolveMedia, setOption, toBool, toNumber } from "../core/media";
import { MediaPickerModal, extractMediaLines, insertBlock } from "../core/picker";
import { cssWidth, iconButton, makeResizable, parseAlign, persistToBlock } from "../core/resize";
import type { ModuleId } from "../settings";

const KEYS = [
  "width", "align", "ratio", "height", "maxheight", "fit", "effect", "autoplay", "loop",
  "arrows", "dots", "thumbs", "counter", "lightbox",
] as const;

const DEFAULT_RATIO = 16 / 9;

interface CarouselConfig {
  fit: "cover" | "contain";
  effect: "slide" | "fade";
  autoplay: number;
  loop: boolean;
  arrows: boolean;
  dots: boolean;
  thumbs: boolean;
  counter: boolean;
  lightbox: boolean;
  /** The frame follows the proportions of the current slide. */
  autoHeight: boolean;
  maxHeight: number;
}

class CarouselView {
  private index = 0;
  private drag = 0;
  private dragging = false;
  private paused = false;
  private visible = true;
  private timer = 0;
  private readonly slides: HTMLElement[] = [];
  private readonly previous: number[] = [];
  /** Width / height of every slide, filled in as pictures load. */
  private readonly ratios: number[];
  private dots: HTMLElement[] = [];
  private thumbs: HTMLElement[] = [];
  private counterEl: HTMLElement | null = null;
  private readonly observer: IntersectionObserver;
  private readonly sizeObserver: ResizeObserver;

  constructor(
    private readonly stage: HTMLElement,
    private readonly host: HTMLElement,
    private readonly refs: MediaRef[],
    private readonly cfg: CarouselConfig,
  ) {
    this.ratios = refs.map(() => DEFAULT_RATIO);
    this.build();
    this.bind();
    this.update(false);

    this.observer = new IntersectionObserver((entries) => {
      this.visible = entries.some((entry) => entry.isIntersecting);
    });
    this.observer.observe(stage);

    this.sizeObserver = new ResizeObserver(() => this.fitHeight(false));
    this.sizeObserver.observe(stage);
    this.restartTimer();
  }

  destroy(): void {
    window.clearInterval(this.timer);
    this.observer.disconnect();
    this.sizeObserver.disconnect();
  }

  private get count(): number {
    return this.slides.length;
  }

  /** In auto mode the frame takes the proportions of the slide on screen, up to the height limit. */
  private fitHeight(animate: boolean): void {
    if (!this.cfg.autoHeight) return;
    const width = this.stage.clientWidth;
    if (!width) return;
    const wanted = width / (this.ratios[this.index] || DEFAULT_RATIO);
    this.stage.toggleClass("no-height-transition", !animate);
    this.stage.style.height = `${Math.round(Math.min(wanted, this.cfg.maxHeight))}px`;
  }

  private learnRatio(i: number, width: number, height: number): void {
    if (!width || !height) return;
    this.ratios[i] = width / height;
    if (i === this.index) this.fitHeight(false);
  }

  private build(): void {
    const { stage, refs, cfg } = this;
    stage.addClass(`is-${cfg.effect}`);

    refs.forEach((ref, i) => {
      const slide = stage.createDiv({ cls: "me-slide" });
      if (ref.kind === "image") {
        const img = slide.createEl("img", { attr: { alt: ref.alt, draggable: "false" } });
        img.style.objectFit = cfg.fit;
        const learn = () => this.learnRatio(i, img.naturalWidth, img.naturalHeight);
        img.addEventListener("load", learn);
        img.src = ref.src;
        if (img.complete) learn();
      } else if (ref.kind === "video") {
        const video = slide.createEl("video", { attr: { controls: "", playsinline: "", preload: "metadata" } });
        video.style.objectFit = cfg.fit;
        video.addEventListener("loadedmetadata", () => this.learnRatio(i, video.videoWidth, video.videoHeight));
        video.src = ref.src;
      } else {
        slide.addClass("is-missing");
        slide.setText(t("missing", { name: ref.raw }));
      }
      this.slides.push(slide);
    });

    if (cfg.arrows && this.count > 1) {
      const prev = iconButton(stage, "me-car-arrow is-prev", "chevron-left", t("car.prev"), () => this.step(-1));
      const next = iconButton(stage, "me-car-arrow is-next", "chevron-right", t("car.next"), () => this.step(1));
      prev.addClass("me-stop-drag");
      next.addClass("me-stop-drag");
    }
    if (cfg.counter && this.count > 1) this.counterEl = stage.createDiv({ cls: "me-car-counter" });
    if (cfg.dots && this.count > 1) {
      const row = stage.createDiv({ cls: "me-car-dots" });
      this.dots = refs.map((_, i) => row.createDiv({ cls: "me-car-dot me-stop-drag", attr: { role: "button", "aria-label": t("car.slide", { n: i + 1 }) } }));
      this.dots.forEach((dot, i) => dot.addEventListener("click", () => this.goTo(i)));
    }
    if (cfg.thumbs && this.count > 1) {
      const strip = this.host.createDiv({ cls: "me-car-thumbs" });
      this.thumbs = refs.map((ref, i) => {
        const thumb = strip.createDiv({ cls: "me-car-thumb" });
        if (ref.kind === "image") thumb.createEl("img", { attr: { src: ref.src, draggable: "false", loading: "lazy" } });
        thumb.addEventListener("click", () => this.goTo(i));
        return thumb;
      });
    }
  }

  private bind(): void {
    const { stage } = this;
    stage.tabIndex = 0;

    stage.addEventListener("mouseenter", () => (this.paused = true));
    stage.addEventListener("mouseleave", () => (this.paused = false));
    stage.addEventListener("focusin", () => (this.paused = true));
    stage.addEventListener("focusout", () => (this.paused = false));
    stage.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") this.step(-1);
      else if (event.key === "ArrowRight") this.step(1);
      else return;
      event.preventDefault();
    });

    // Swipe / drag
    stage.addEventListener("pointerdown", (event) => {
      if (this.count < 2 || this.cfg.effect === "fade") return;
      if ((event.target as HTMLElement).closest(".me-stop-drag, video, .me-icon-btn")) return;
      const startX = event.clientX;
      const width = stage.clientWidth || 1;
      let moved = false;
      stage.setPointerCapture(event.pointerId);

      const move = (e: PointerEvent) => {
        const dx = e.clientX - startX;
        if (!moved && Math.abs(dx) < 6) return;
        moved = true;
        this.dragging = true;
        this.drag = dx;
        this.update(false);
      };
      const up = (e: PointerEvent) => {
        stage.removeEventListener("pointermove", move);
        stage.removeEventListener("pointerup", up);
        stage.removeEventListener("pointercancel", up);
        const dx = e.clientX - startX;
        this.dragging = false;
        this.drag = 0;
        if (moved && Math.abs(dx) > width * 0.15) this.step(dx < 0 ? 1 : -1);
        else this.update(true);
        if (!moved && this.cfg.lightbox) this.openFullscreen();
      };
      stage.addEventListener("pointermove", move);
      stage.addEventListener("pointerup", up);
      stage.addEventListener("pointercancel", up);
    });
    if (this.cfg.effect === "fade") {
      stage.addEventListener("click", (event) => {
        if (this.cfg.lightbox && !(event.target as HTMLElement).closest(".me-icon-btn, .me-stop-drag, video")) this.openFullscreen();
      });
    }
  }

  private openFullscreen(): void {
    const items = this.refs.filter((r) => r.kind === "image").map((r) => ({ src: r.src, alt: r.alt }));
    const current = this.refs[this.index];
    const start = Math.max(0, items.findIndex((i) => i.src === current?.src));
    openLightbox(this.stage.ownerDocument, items, start);
  }

  step(direction: number): void {
    const n = this.count;
    if (n < 2) return;
    let next = this.index + direction;
    if (next < 0) next = this.cfg.loop ? n - 1 : 0;
    if (next >= n) next = this.cfg.loop ? 0 : n - 1;
    this.goTo(next);
  }

  goTo(index: number): void {
    this.index = clamp(index, 0, this.count - 1);
    this.update(true);
    this.restartTimer();
  }

  private restartTimer(): void {
    window.clearInterval(this.timer);
    if (this.cfg.autoplay <= 0 || this.count < 2) return;
    this.timer = window.setInterval(() => {
      if (this.paused || this.dragging || !this.visible || !this.stage.isConnected) return;
      // Autoplay wraps around even without loop, otherwise it would simply stop at the end.
      this.goTo(this.index + 1 >= this.count ? 0 : this.index + 1);
    }, this.cfg.autoplay * 1000);
  }

  private update(animate: boolean): void {
    const n = this.count;
    this.slides.forEach((slide, i) => {
      let offset = i - this.index;
      if (this.cfg.loop && n > 2) {
        offset = ((offset % n) + n) % n;
        if (offset > n / 2) offset -= n;
      }
      // A slide that wraps around from one side to the other must jump, not glide across the view.
      const jumped = this.previous[i] !== undefined && Math.abs(offset - this.previous[i]) > 1;
      slide.style.transition = animate && !jumped && !this.dragging ? "" : "none";
      if (this.cfg.effect === "fade") {
        slide.style.opacity = offset === 0 ? "1" : "0";
        slide.style.pointerEvents = offset === 0 ? "auto" : "none";
      } else {
        slide.style.transform = `translateX(calc(${offset * 100}% + ${this.drag}px))`;
      }
      this.previous[i] = offset;
      slide.toggleClass("is-active", offset === 0);
      slide.setAttr("aria-hidden", offset === 0 ? "false" : "true");
      const video = slide.querySelector("video");
      if (video && offset !== 0) video.pause();
    });
    this.dots.forEach((dot, i) => dot.toggleClass("is-active", i === this.index));
    this.thumbs.forEach((thumb, i) => thumb.toggleClass("is-active", i === this.index));
    this.counterEl?.setText(`${this.index + 1} / ${n}`);
    this.fitHeight(animate);
  }
}

export class CarouselModule extends Module {
  readonly id: ModuleId = "carousel";
  get name() {
    return t("mod.carousel.name");
  }
  get description() {
    return t("mod.carousel.desc");
  }

  load(): void {
    this.plugin.registerMarkdownCodeBlockProcessor("carousel", (source, el, ctx) => {
      if (!this.enabled) return renderRaw("carousel", source, el);
      this.render(source, el, ctx);
    });

    this.plugin.addCommand({
      id: "insert-carousel",
      name: t("cmd.insertCarousel"),
      editorCheckCallback: (checking, editor, view) => {
        if (!this.enabled) return false;
        if (checking) return true;
        const fromSelection = extractMediaLines(editor.getSelection());
        if (fromSelection.length) {
          insertBlock(editor, "carousel", fromSelection);
          return true;
        }
        new MediaPickerModal(this.app, {
          title: t("picker.carousel"),
          kind: "image",
          multiple: true,
          allowUrl: false,
          sourcePath: view.file?.path ?? "",
          onChoose: (lines) => insertBlock(editor, "carousel", lines),
        }).open();
        return true;
      },
    });
  }

  protected onEnable(): void {}

  private render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const s = this.plugin.settings;
    const data = parseBlock(source, KEYS);
    const block = new BlockRef(this.app, ctx, el, "carousel", source);
    const o = data.options;

    const autoplayValue = o.autoplay?.trim().toLowerCase();
    const autoplay = autoplayValue === "true" || autoplayValue === "yes" || autoplayValue === "on" ? 4 : toNumber(o.autoplay, s.carousel.autoplay);

    const fixedHeight = toNumber(o.height, 0);
    const ratio = parseRatio(o.ratio, s.carousel.ratio);
    const autoHeight = fixedHeight <= 0 && ratio === null;
    // With a fixed frame, pictures fill it. In auto mode the frame follows the picture, so nothing is cropped.
    const fit = o.fit === "contain" || o.fit === "cover" ? o.fit : autoHeight ? "contain" : s.carousel.fit;

    const cfg: CarouselConfig = {
      fit,
      effect: o.effect === "fade" ? "fade" : "slide",
      autoplay: clamp(autoplay, 0, 120),
      loop: toBool(o.loop, s.carousel.loop),
      arrows: toBool(o.arrows, s.carousel.arrows),
      dots: toBool(o.dots, s.carousel.dots),
      thumbs: toBool(o.thumbs, false),
      counter: toBool(o.counter, false),
      lightbox: toBool(o.lightbox, s.carousel.lightbox),
      autoHeight,
      maxHeight: clamp(toNumber(o.maxheight, s.carousel.maxHeight), 120, 2400),
    };

    const refs = data.items
      .map((item) => resolveMedia(this.app, item, ctx.sourcePath))
      .filter((ref) => ref !== null)
      .filter((ref) => ref.kind === "image" || ref.kind === "video" || ref.kind === "missing");

    const wrapper = el.createDiv({ cls: "me-carousel" });
    const stage = wrapper.createDiv({ cls: "me-car-stage" });

    if (!refs.length) {
      stage.createDiv({ cls: "me-empty", text: t("carousel.empty") });
    } else {
      if (fixedHeight > 0) stage.style.height = `${fixedHeight}px`;
      else if (ratio) stage.style.aspectRatio = ratio;
      else stage.style.height = `${Math.round(Math.min(stage.clientWidth / DEFAULT_RATIO || 300, cfg.maxHeight))}px`;

      const view = new CarouselView(stage, wrapper, refs, cfg);
      onUnload(ctx, el, () => view.destroy());
    }

    makeResizable({
      wrapper,
      common: s.common,
      persist: persistToBlock(block),
      width: cssWidth(o.width, s.common.width),
      align: parseAlign(o.align, s.common.align),
      menu: (menu) => {
        const toggle = (key: string, title: string, icon: string, on: boolean) =>
          menu.addItem((item) =>
            item
              .setTitle(title)
              .setIcon(icon)
              .setChecked(on)
              .onClick(() => void block.edit((inner) => setOption(inner, key, String(!on)))),
          );
        toggle("autoplay", t("menu.slideshow"), "play", cfg.autoplay > 0);
        toggle("loop", t("menu.loop"), "repeat", cfg.loop);
        toggle("thumbs", t("menu.thumbs"), "images", cfg.thumbs);
        toggle("dots", t("menu.dots"), "more-horizontal", cfg.dots);
        toggle("arrows", t("menu.arrows"), "arrow-left-right", cfg.arrows);
      },
    });
  }

  renderSettings(containerEl: HTMLElement): void {
    const { plugin } = this;
    const c = plugin.settings.carousel;

    new Setting(containerEl)
      .setName(t("car.ratio"))
      .setDesc(t("car.ratioDesc"))
      .addText((tx) =>
        tx.setPlaceholder("auto").setValue(c.ratio).onChange(async (v) => {
          c.ratio = v.trim() || "auto";
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName(t("car.maxHeight"))
      .setDesc(t("car.maxHeightDesc"))
      .addSlider((s) =>
        s.setLimits(200, 1400, 20).setValue(c.maxHeight).setDynamicTooltip().onChange(async (v) => {
          c.maxHeight = v;
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName(t("car.fit"))
      .setDesc(t("car.fitDesc"))
      .addDropdown((d) =>
        d.addOptions({ cover: t("fit.cover"), contain: t("fit.contain") }).setValue(c.fit).onChange(async (v) => {
          c.fit = v as "cover" | "contain";
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl)
      .setName(t("car.autoplay"))
      .setDesc(t("car.autoplayDesc"))
      .addSlider((s) =>
        s.setLimits(0, 15, 1).setValue(c.autoplay).setDynamicTooltip().onChange(async (v) => {
          c.autoplay = v;
          await plugin.saveSettings();
        }),
      );
    new Setting(containerEl).setName(t("car.loop")).setDesc(t("car.loopDesc")).addToggle((tg) =>
      tg.setValue(c.loop).onChange(async (v) => {
        c.loop = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("car.arrows")).addToggle((tg) =>
      tg.setValue(c.arrows).onChange(async (v) => {
        c.arrows = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("car.dots")).addToggle((tg) =>
      tg.setValue(c.dots).onChange(async (v) => {
        c.dots = v;
        await plugin.saveSettings();
      }),
    );
    new Setting(containerEl).setName(t("common.lightbox")).addToggle((tg) =>
      tg.setValue(c.lightbox).onChange(async (v) => {
        c.lightbox = v;
        await plugin.saveSettings();
      }),
    );

    const details = containerEl.createEl("details", { cls: "me-help" });
    details.createEl("summary", { text: t("car.helpTitle") });
    details.createEl("pre", { text: t("car.helpBody") });
  }
}
