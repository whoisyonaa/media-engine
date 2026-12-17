import { MarkdownPostProcessorContext, Setting, setIcon } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { BlockRef } from "../core/blockEditor";
import { openLightbox } from "../core/lightbox";
import { clamp, mediaLabel, onUnload, parseBlock, parseRatio, renderRaw, resolveMedia, setOption, toBool, toNumber } from "../core/media";
import type { MediaRef } from "../core/media";
import type MediaEnginePlugin from "../main";
import { MediaPickerModal, extractMediaLines, holdBlockInsertion } from "../core/picker";
import { cssWidth, iconButton, makeResizable, parseAlign, persistToBlock } from "../core/resize";
import type { ModuleId } from "../settings";

const KEYS = [
  "width", "align", "ratio", "height", "maxheight", "fit", "effect", "autoplay", "loop",
  "arrows", "dots", "thumbs", "counter", "lightbox",
] as const;

const DEFAULT_RATIO = 16 / 9;
const SLIDE_MS = 420;
const FADE_MS = 320;
const LOAD_WAIT_MS = 260;
const EASING = "cubic-bezier(.22, .61, .36, 1)";

interface MountedSlide {
  index: number;
  el: HTMLElement;
  ready: Promise<void>;
  dispose: () => void;
}

interface SlideChange {
  outgoing: MountedSlide;
  incoming: MountedSlide;
  animations: Animation[];
  timer: number;
  started: boolean;
}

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
  private armed: boolean;
  private visible = false;
  private near = false;
  private hovered = false;
  private destroyed = false;
  private timer = 0;
  private frame: MountedSlide | null = null;
  private change: SlideChange | null = null;
  private rebound: Animation | null = null;
  private dragFraction = 0;
  private closeViewer: () => void = () => undefined;
  private readonly ratios = new Map<number, number>();
  private readonly track: HTMLElement;
  private readonly nearObserver: IntersectionObserver;
  private readonly visibleObserver: IntersectionObserver;
  private readonly sizeObserver: ResizeObserver;
  private readonly motion: MediaQueryList;
  private readonly win: Window;
  private readonly positions = new Map<number, HTMLButtonElement>();
  private readonly thumbs = new Map<number, HTMLButtonElement>();
  private readonly thumbStrip: HTMLElement | null;
  private readonly counterEl: HTMLElement | null;
  private readonly positionInput: HTMLInputElement | null;
  private prevButton: HTMLButtonElement | null = null;
  private nextButton: HTMLButtonElement | null = null;
  private playButton: HTMLButtonElement | null = null;
  private gesture: { id: number; x: number; y: number; moved: boolean } | null = null;
  private ignoreClickUntil = 0;

  constructor(
    private readonly stage: HTMLElement,
    private readonly host: HTMLElement,
    private readonly refs: MediaRef[],
    private readonly cfg: CarouselConfig,
    private readonly plugin: MediaEnginePlugin,
  ) {
    this.win = stage.ownerDocument.defaultView ?? window;
    this.motion = this.win.matchMedia("(prefers-reduced-motion: reduce)");
    this.armed = cfg.autoplay > 0 && !this.motion.matches;
    this.motion.addEventListener("change", this.motionChanged);
    this.track = stage.createDiv({ cls: "me-car-track" });
    stage.addClass(`is-${cfg.effect}`);
    stage.setAttr("role", "group");
    stage.setAttr("aria-label", t("car.label"));
    stage.tabIndex = 0;

    if (refs.length > 1 && cfg.arrows) {
      this.prevButton = iconButton(stage, "me-car-arrow is-prev me-stop-drag", "chevron-left", t("car.prev"), () => this.step(-1));
      this.nextButton = iconButton(stage, "me-car-arrow is-next me-stop-drag", "chevron-right", t("car.next"), () => this.step(1));
    }
    const needsRail = refs.length > 1 && (cfg.counter || cfg.dots || cfg.autoplay > 0 || refs.length > 9);
    const rail = needsRail ? host.createDiv({ cls: "me-car-rail" }) : null;
    this.counterEl = rail && (cfg.counter || refs.length > 9) ? rail.createSpan({ cls: "me-car-counter" }) : null;
    if (rail && cfg.dots && refs.length <= 9) {
      const dots = rail.createDiv({ cls: "me-car-dots" });
      for (let i = 0; i < refs.length; i++) {
        const dot = dots.createEl("button", { cls: "me-car-dot", attr: { type: "button", "aria-label": t("car.slide", { n: i + 1 }) } });
        dot.addEventListener("click", () => this.goTo(i, true));
        this.positions.set(i, dot);
      }
    }
    if (rail && refs.length > 9) {
      const jump = rail.createEl("form", { cls: "me-car-jump" });
      this.positionInput = jump.createEl("input", {
        attr: { type: "number", min: "1", max: String(refs.length), inputmode: "numeric", "aria-label": t("car.number") },
      });
      jump.createEl("button", { text: t("car.showSlide"), attr: { type: "submit" } });
      jump.addEventListener("submit", (event) => {
        event.preventDefault();
        const value = this.positionInput?.valueAsNumber;
        if (value !== undefined && Number.isFinite(value)) this.goTo(value - 1, true);
      });
    } else this.positionInput = null;
    if (rail && cfg.autoplay > 0) {
      this.playButton = iconButton(rail, "me-car-play", "pause", t("car.pause"), () => {
        this.armed = !this.armed;
        if (this.armed && !cfg.loop && this.index === refs.length - 1) this.goTo(0, false);
        this.updateControls();
        this.schedule();
      });
    }
    this.thumbStrip = refs.length > 1 && cfg.thumbs ? host.createDiv({ cls: "me-car-thumbs" }) : null;
    this.bind();
    this.updateControls();
    this.nearObserver = new IntersectionObserver((entries) => {
      this.near = entries.some((entry) => entry.isIntersecting);
      if (this.near) {
        this.draw();
        this.updateThumbs();
      } else {
        this.clearFrame();
        for (const thumb of this.thumbs.values()) thumb.querySelector("img")?.remove();
      }
    }, { rootMargin: "200px 0px" });
    this.nearObserver.observe(stage);
    this.visibleObserver = new IntersectionObserver((entries) => {
      this.visible = entries.some((entry) => entry.isIntersecting);
      if (!this.visible) this.track.querySelectorAll("video").forEach((video) => video.pause());
      this.schedule();
    }, { threshold: 0.1 });
    this.visibleObserver.observe(stage);
    this.sizeObserver = new ResizeObserver(() => this.fitHeight());
    this.sizeObserver.observe(stage);
  }

  destroy(): void {
    this.destroyed = true;
    this.win.clearTimeout(this.timer);
    this.nearObserver.disconnect();
    this.visibleObserver.disconnect();
    this.sizeObserver.disconnect();
    this.motion.removeEventListener("change", this.motionChanged);
    this.clearFrame();
    this.thumbs.clear();
    this.closeViewer();
  }

  private readonly motionChanged = (): void => {
    if (this.motion.matches) {
      this.armed = false;
      if (this.change) this.finishChange(this.change);
      this.resetDrag(false);
    }
    this.updateControls();
    this.schedule();
  };

  private fitHeight(): void {
    if (!this.cfg.autoHeight || !this.stage.clientWidth || this.change) return;
    const wanted = this.stage.clientWidth / (this.ratios.get(this.index) ?? DEFAULT_RATIO);
    const next = `${Math.round(Math.min(wanted, this.cfg.maxHeight))}px`;
    if (this.stage.style.height !== next) this.stage.style.height = next;
  }

  private learnRatio(i: number, width: number, height: number): void {
    if (this.destroyed || width <= 0 || height <= 0) return;
    if (this.ratios.size > 160) {
      const key = this.ratios.keys().next().value;
      if (key !== undefined) this.ratios.delete(key);
    }
    this.ratios.set(i, width / height);
    if (i === this.index) this.fitHeight();
  }

  private bind(): void {
    this.host.addEventListener("mouseenter", () => { this.hovered = true; this.schedule(); });
    this.host.addEventListener("mouseleave", () => { this.hovered = false; this.schedule(); });
    this.host.addEventListener("focusin", (event) => {
      if (event.target === this.playButton) return;
      this.armed = false;
      this.updateControls();
      this.schedule();
    });
    this.stage.addEventListener("keydown", (event) => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== "function" || target.closest("video, iframe, input, .me-remote-gate")) return;
      if (event.key === "ArrowLeft") this.step(-1);
      else if (event.key === "ArrowRight") this.step(1);
      else if (event.key === "Home") this.goTo(0, true);
      else if (event.key === "End") this.goTo(this.refs.length - 1, true);
      else return;
      event.preventDefault();
    });

    this.stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary || this.change || this.refs.length < 2 ||
        (event.target as Element).closest(".me-stop-drag, video, iframe, .me-remote-gate")) return;
      this.resetDrag(false);
      this.gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    });
    this.stage.addEventListener("pointermove", (event) => {
      const gesture = this.gesture;
      if (!gesture || gesture.id !== event.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.moved && Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
        this.gesture = null;
        return;
      }
      if (!gesture.moved) {
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.15) return;
        gesture.moved = true;
        this.stage.setPointerCapture(event.pointerId);
        this.schedule();
      }
      if (this.cfg.effect !== "slide" || this.motion.matches || !this.frame || !this.stage.clientWidth) return;
      const target = this.index + (dx > 0 ? -1 : 1);
      const atEdge = !this.cfg.loop && (target < 0 || target >= this.refs.length);
      const fraction = dx / this.stage.clientWidth;
      this.dragFraction = atEdge ? clamp(fraction * .16, -.08, .08) : clamp(fraction, -.4, .4);
      this.frame.el.style.transform = this.shift(this.dragFraction);
    });
    const finish = (event: PointerEvent) => {
      const gesture = this.gesture;
      if (!gesture || gesture.id !== event.pointerId) return;
      if (event.type === "lostpointercapture" && event.target !== this.stage) return;
      this.gesture = null;
      if (!gesture.moved) return;
      this.ignoreClickUntil = Date.now() + 420;
      const dx = event.clientX - gesture.x;
      const fraction = this.dragFraction;
      const direction = dx > 0 ? -1 : 1;
      const target = this.index + direction;
      const canStep = this.cfg.loop || (target >= 0 && target < this.refs.length);
      if (event.type === "pointerup" && canStep && Math.abs(dx) >= Math.min(90, this.stage.clientWidth * .14)) {
        this.step(direction, fraction);
      } else {
        this.resetDrag(true);
        this.schedule();
      }
    };
    this.stage.addEventListener("pointerup", finish);
    this.stage.addEventListener("pointercancel", finish);
    this.stage.addEventListener("lostpointercapture", finish);
  }

  private shift(fraction: number): string {
    return "translateX(" + fraction * 100 + "%)";
  }

  private resetDrag(animate: boolean): void {
    const frame = this.frame?.el;
    const fraction = this.dragFraction;
    this.dragFraction = 0;
    this.rebound?.cancel();
    this.rebound = null;
    if (!frame || this.change) return;
    frame.style.removeProperty("transform");
    if (!animate || !fraction || this.motion.matches || typeof frame.animate !== "function") return;
    this.rebound = frame.animate([{ transform: this.shift(fraction) }, { transform: this.shift(0) }], { duration: 200, easing: EASING });
  }

  private setInteractive(slide: MountedSlide, interactive: boolean): void {
    slide.el.toggleClass("is-active", interactive);
    if (interactive) {
      slide.el.removeAttribute("aria-hidden");
      slide.el.removeAttribute("inert");
    } else {
      slide.el.setAttr("aria-hidden", "true");
      slide.el.setAttr("inert", "");
    }
  }

  private clearFrame(): void {
    this.resetDrag(false);
    if (this.change) {
      const pending = this.change;
      this.change = null;
      this.win.clearTimeout(pending.timer);
      pending.animations.forEach((animation) => animation.cancel());
      pending.outgoing.dispose();
    }
    this.frame?.dispose();
    this.frame = null;
  }

  private draw(): void {
    if (this.frame?.index === this.index || this.destroyed) return;
    this.clearFrame();
    this.frame = this.mount(this.index);
    this.setInteractive(this.frame, true);
    this.fitHeight();
  }

  private transition(direction: number, offset: number): void {
    const outgoing = this.frame;
    if (!outgoing || this.motion.matches || typeof outgoing.el.animate !== "function" || direction === 0) {
      const hadFocus = outgoing?.el.contains(this.stage.ownerDocument.activeElement);
      this.draw();
      if (hadFocus) this.stage.focus({ preventScroll: true });
      return;
    }
    if (outgoing.el.contains(this.stage.ownerDocument.activeElement)) this.stage.focus({ preventScroll: true });
    outgoing.el.querySelector("video")?.pause();
    const incoming = this.mount(this.index);
    incoming.el.addClass("is-queued");
    this.setInteractive(incoming, false);
    const change: SlideChange = { outgoing, incoming, animations: [], timer: 0, started: false };
    this.change = change;
    this.frame = incoming;
    // Keep the old frame visible while the replacement is decoding. Never wait indefinitely for media.
    const begin = () => {
      if (this.change !== change || change.started) return;
      change.started = true;
      this.win.clearTimeout(change.timer);
      if (this.motion.matches) {
        this.finishChange(change);
        return;
      }
      const slide = this.cfg.effect === "slide";
      const duration = slide ? SLIDE_MS - Math.round(Math.abs(offset) * 180) : FADE_MS;
      const timing: KeyframeAnimationOptions = { duration, easing: EASING, fill: "both" };
      incoming.el.removeClass("is-queued");
      this.setInteractive(outgoing, false);
      this.setInteractive(incoming, true);
      outgoing.el.style.removeProperty("transform");
      // Two real slides travel a full frame; a drag starts the animation from its current position.
      const leaving = slide
        ? [{ transform: this.shift(offset) }, { transform: this.shift(-direction) }]
        : [{ opacity: 1 }, { opacity: 0 }];
      const arriving = slide
        ? [{ transform: this.shift(direction + offset) }, { transform: this.shift(0) }]
        : [{ opacity: 0 }, { opacity: 1 }];
      const leave = outgoing.el.animate(leaving, timing);
      const enter = incoming.el.animate(arriving, timing);
      change.animations.push(leave, enter);
      enter.addEventListener("finish", () => this.finishChange(change), { once: true });
      change.timer = this.win.setTimeout(() => this.finishChange(change), duration + 100);
    };
    change.timer = this.win.setTimeout(begin, LOAD_WAIT_MS);
    incoming.ready.then(begin, begin);
  }

  private finishChange(change: SlideChange): void {
    if (this.change !== change) return;
    this.change = null;
    this.win.clearTimeout(change.timer);
    change.animations.forEach((animation) => animation.cancel());
    change.outgoing.dispose();
    change.incoming.el.removeClass("is-queued");
    this.setInteractive(change.incoming, true);
    this.dragFraction = 0;
    this.fitHeight();
    this.schedule();
  }

  private mount(i: number): MountedSlide {
    const ref = this.refs[i];
    const slide = this.track.createDiv({ cls: "me-slide", attr: { "data-index": String(i), role: "group", "aria-label": t("car.position", { n: i + 1, total: this.refs.length }) } });
    let markReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => { markReady = resolve; });
    const name = mediaLabel(ref);
    let surface: HTMLElement | null = null;
    const clearResource = () => {
      if (!surface) return;
      const video = surface.querySelector("video");
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      surface.remove();
      surface = null;
    };

    const load = () => {
      if (ref.kind === "image") {
        const canOpen = this.cfg.lightbox;
        surface = canOpen
          ? slide.createEl("button", { cls: "me-car-image", attr: { type: "button", "aria-label": t("media.open", { name }) } })
          : slide.createDiv({ cls: "me-car-image", attr: { role: "img", "aria-label": name } });
        const img = surface.createEl("img", { attr: { alt: "", decoding: "async", draggable: "false" } });
        img.style.objectFit = this.cfg.fit;
        img.addEventListener("load", () => {
          this.learnRatio(i, img.naturalWidth, img.naturalHeight);
          if (typeof img.decode === "function") img.decode().then(markReady, markReady);
          else markReady();
        }, { once: true });
        img.addEventListener("error", () => {
          clearResource();
          markReady();
          slide.createDiv({ cls: "me-empty", text: t("media.loadError", { name }) });
        }, { once: true });
        img.src = ref.src;
        if (canOpen) surface.addEventListener("click", (event) => {
          if (Date.now() < this.ignoreClickUntil && event.detail !== 0) return;
          this.closeViewer();
          const items = this.refs.filter((item) => item.kind === "image");
          const start = items.indexOf(ref);
          this.closeViewer = openLightbox(this.plugin.app, this.plugin.remote,
            items.map((item) => ({ src: item.src, alt: mediaLabel(item), remote: item.remote })), start, surface);
        });
      } else if (ref.kind === "video") {
        surface = slide.createDiv({ cls: "me-car-video" });
        const video = surface.createEl("video", { attr: { controls: "", playsinline: "", preload: "metadata", "aria-label": name } });
        video.style.objectFit = this.cfg.fit;
        video.addEventListener("loadedmetadata", () => {
          this.learnRatio(i, video.videoWidth, video.videoHeight);
          markReady();
        }, { once: true });
        video.addEventListener("play", () => {
          this.armed = false;
          this.updateControls();
          this.schedule();
        });
        video.addEventListener("error", () => {
          clearResource();
          slide.createDiv({ cls: "me-empty", text: t("video.loadError") });
        }, { once: true });
        video.src = ref.src;
      } else {
        markReady();
        surface = slide.createDiv({ cls: "me-empty", text: t(ref.missingReason === "not-media" ? "media.notMedia" : "missing", { name }) });
      }
    };

    // The consent placeholder itself is ready; the user may choose to load an external resource later.
    let release = clearResource;
    if (ref.remote) {
      release = this.plugin.remote.mount(slide, ref.src, load, { onRevoke: clearResource });
      markReady();
    } else load();
    return { index: i, el: slide, ready, dispose: () => { release(); slide.remove(); } };
  }

  private updateThumbs(): void {
    const strip = this.thumbStrip;
    if (!strip || !this.near) return;
    const count = this.refs.length;
    const first = clamp(this.index - 2, 0, Math.max(0, count - 5));
    const end = Math.min(count, first + 5);
    for (const [index, thumb] of this.thumbs) {
      if (index < first || index >= end) {
        if (thumb === strip.ownerDocument.activeElement) this.stage.focus({ preventScroll: true });
        thumb.remove();
        this.thumbs.delete(index);
      }
    }
    for (let i = first; i < end; i++) {
      const ref = this.refs[i];
      let thumb = this.thumbs.get(i);
      if (!thumb) {
        thumb = strip.createEl("button", { cls: "me-car-thumb", attr: { type: "button", "aria-label": t("car.slide", { n: i + 1 }) } });
        thumb.addEventListener("click", () => this.goTo(i, true));
        this.thumbs.set(i, thumb);
      }
      const preview = ref.kind === "image" && !ref.remote && Math.abs(this.index - i) <= 1;
      if (!thumb.firstChild || preview !== !!thumb.querySelector("img")) {
        thumb.empty();
        // Nearby vault files only; external thumbnails never bypass the consent gate.
        if (preview) {
          thumb.createEl("img", { attr: { alt: "", src: ref.src, loading: "lazy", decoding: "async", draggable: "false" } });
        } else thumb.createSpan({ text: String(i + 1) });
      }
      if (i === this.index) thumb.setAttr("aria-current", "true");
      else thumb.removeAttribute("aria-current");
      thumb.toggleClass("is-active", i === this.index);
      if (strip.children[i - first] !== thumb) strip.insertBefore(thumb, strip.children[i - first] ?? null);
    }
  }

  private updateControls(): void {
    const count = this.refs.length;
    if (this.counterEl) this.counterEl.setText(`${this.index + 1} / ${count}`);
    if (this.positionInput && this.positionInput.dataset.current !== String(this.index)) {
      this.positionInput.dataset.current = String(this.index);
      this.positionInput.value = String(this.index + 1);
    }
    if (this.prevButton) this.prevButton.disabled = !this.cfg.loop && this.index === 0;
    if (this.nextButton) this.nextButton.disabled = !this.cfg.loop && this.index === count - 1;
    for (const [i, dot] of this.positions) {
      dot.toggleClass("is-active", i === this.index);
      if (i === this.index) dot.setAttr("aria-current", "true");
      else dot.removeAttribute("aria-current");
    }
    if (this.playButton) {
      const title = t(this.armed ? "car.pause" : "car.play");
      setIcon(this.playButton, this.armed ? "pause" : "play");
      this.playButton.setAttr("title", title);
      this.playButton.setAttr("aria-label", title);
    }
  }

  private step(direction: number, offset = 0): void {
    const n = this.refs.length;
    const target = this.index + direction;
    this.goTo(this.cfg.loop ? (target + n) % n : clamp(target, 0, n - 1), true, direction, offset);
  }

  private goTo(index: number, manual: boolean, direction = Math.sign(index - this.index), offset = 0): void {
    if (this.destroyed || this.change || this.gesture?.moved) return;
    const next = clamp(Math.floor(index), 0, this.refs.length - 1);
    if (manual) this.armed = false;
    if (next !== this.index) {
      this.rebound?.cancel();
      this.rebound = null;
      this.index = next;
      if (this.near || manual) this.transition(direction, offset);
    } else this.resetDrag(true);
    this.updateControls();
    this.updateThumbs();
    this.schedule();
  }

  private schedule(): void {
    this.win.clearTimeout(this.timer);
    if (!this.armed || !this.visible || this.hovered || this.gesture?.moved || this.change || this.destroyed || this.refs.length < 2) return;
    if (!this.cfg.loop && this.index === this.refs.length - 1) {
      this.armed = false;
      this.updateControls();
      return;
    }
    this.timer = this.win.setTimeout(() => {
      if (!this.stage.isConnected || this.gesture?.moved) return;
      this.goTo((this.index + 1) % this.refs.length, false, 1);
    }, this.cfg.autoplay * 1000);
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
        const notePath = view.file?.path ?? "";
        const insert = holdBlockInsertion(editor, () => view.file?.path === notePath && this.app.workspace.getActiveFile()?.path === notePath);
        const fromSelection = extractMediaLines(editor.getSelection()).filter((line) => {
          const ref = resolveMedia(this.app, line, notePath, this.plugin.settings.mediaMoves);
          return ref?.kind === "image" || ref?.kind === "video";
        });
        if (fromSelection.length) {
          insert("carousel", fromSelection);
          return true;
        }
        new MediaPickerModal(this.app, {
          title: t("picker.carousel"),
          kind: "image",
          multiple: true,
          allowUrl: true,
          sourcePath: view.file?.path ?? "",
          onChoose: (lines) => { insert("carousel", lines); },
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
      .map((item) => resolveMedia(this.app, item, ctx.sourcePath, s.mediaMoves))
      .filter((ref) => ref !== null)
      .filter((ref) => ref.kind === "image" || ref.kind === "video" || ref.kind === "missing");

    const wrapper = el.createDiv({ cls: "me-carousel" });
    const stage = wrapper.createDiv({ cls: "me-car-stage" });

    if (!refs.length) {
      stage.createDiv({ cls: "me-empty", text: t("carousel.empty") });
    } else {
      if (fixedHeight > 0) stage.style.height = `${clamp(fixedHeight, 120, 2400)}px`;
      else if (ratio) stage.style.aspectRatio = ratio;
      else stage.style.height = `${Math.round(Math.min(stage.clientWidth / DEFAULT_RATIO || 300, cfg.maxHeight))}px`;

      const view = new CarouselView(stage, wrapper, refs, cfg, this.plugin);
      onUnload(ctx, el, () => view.destroy());
    }

    const disposeResize = makeResizable({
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
              .onClick(() => block.apply((inner) => setOption(inner, key, String(!on)))),
          );
        toggle("autoplay", t("menu.slideshow"), "play", cfg.autoplay > 0);
        toggle("loop", t("menu.loop"), "repeat", cfg.loop);
        toggle("thumbs", t("menu.thumbs"), "images", cfg.thumbs);
        toggle("dots", t("menu.dots"), "more-horizontal", cfg.dots);
        toggle("arrows", t("menu.arrows"), "arrow-left-right", cfg.arrows);
      },
    });
    onUnload(ctx, el, () => { block.dispose(); disposeResize(); });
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
        s.setLimits(200, 1400, 20).setValue(c.maxHeight).onChange(async (v) => {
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
        s.setLimits(0, 15, 1).setValue(c.autoplay).onChange(async (v) => {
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
