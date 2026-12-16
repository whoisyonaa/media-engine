import { MarkdownPostProcessorContext, Setting, setIcon } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { BlockRef } from "../core/blockEditor";
import { clamp, mediaLabel, onUnload, parseBlock, parseRatio, parseWebUrl, renderRaw, resolveMedia, setOption, toBool, toNumber, vimeoId, youtubeId } from "../core/media";
import { MediaPickerModal, holdBlockInsertion } from "../core/picker";
import { cssWidth, iconButton, makeResizable, parseAlign, persistToBlock } from "../core/resize";
import type { ModuleId } from "../settings";

const KEYS = ["width", "align", "autoplay", "muted", "loop", "controls", "poster", "start", "end", "title", "ratio", "pause-offscreen"] as const;

interface PlayerConfig {
  autoplay: boolean;
  muted: boolean;
  loop: boolean;
  controls: boolean;
  start: number;
  end: number | null;
}

/** YouTube and Vimeo links become an embedded player. */
function embedUrl(url: string, c: PlayerConfig): string | null {
  const yt = youtubeId(url);
  if (yt) {
    const params = new URLSearchParams({ rel: "0", playsinline: "1", controls: c.controls ? "1" : "0" });
    // Browsers only allow autoplay for muted players.
    if (c.autoplay) params.set("autoplay", "1");
    if (c.muted || c.autoplay) params.set("mute", "1");
    if (c.loop) {
      params.set("loop", "1");
      params.set("playlist", yt);
    }
    if (c.start > 0) params.set("start", String(Math.floor(c.start)));
    if (c.end !== null) params.set("end", String(Math.floor(c.end)));
    return `https://www.youtube-nocookie.com/embed/${yt}?${params.toString()}`;
  }
  const vm = vimeoId(url);
  if (vm) {
    const params = new URLSearchParams({ controls: c.controls ? "1" : "0", dnt: "1" });
    if (c.autoplay) params.set("autoplay", "1");
    if (c.muted || c.autoplay) params.set("muted", "1");
    if (c.loop) params.set("loop", "1");
    return `https://player.vimeo.com/video/${vm}?${params.toString()}${c.start > 0 ? `#t=${Math.floor(c.start)}s` : ""}`;
  }
  return null;
}

function clock(seconds: number): string {
  const ms = Math.floor(seconds);
  const m = Math.floor(ms / 60);
  return String(m) + ":" + String(ms % 60).padStart(2, "0");
}

export class VideoModule extends Module {
  readonly id: ModuleId = "video";
  get name() {
    return t("mod.video.name");
  }
  get description() {
    return t("mod.video.desc");
  }

  load(): void {
    this.plugin.registerMarkdownCodeBlockProcessor("video", (source, el, ctx) => {
      if (!this.enabled) return renderRaw("video", source, el);
      this.render(source, el, ctx);
    });

    this.plugin.addCommand({
      id: "insert-video",
      name: t("cmd.insertVideo"),
      editorCheckCallback: (checking, editor, view) => {
        if (!this.enabled) return false;
        if (checking) return true;
        const notePath = view.file?.path ?? "";
        const insert = holdBlockInsertion(editor, () => view.file?.path === notePath && this.app.workspace.getActiveFile()?.path === notePath);
        new MediaPickerModal(this.app, {
          title: t("picker.video"),
          kind: "video",
          multiple: false,
          allowUrl: true,
          sourcePath: view.file?.path ?? "",
          onChoose: (lines) => { insert("video", lines); },
        }).open();
        return true;
      },
    });
  }

  protected onEnable(): void {}

private render(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const s = this.plugin.settings;
    const data = parseBlock(source, KEYS);
    const block = new BlockRef(this.app, ctx, el, "video", source);
    const o = data.options;
    const motion = (el.ownerDocument.defaultView ?? window).matchMedia("(prefers-reduced-motion: reduce)");
    const start = clamp(toNumber(o.start, 0), 0, 86400);
    const stop = clamp(toNumber(o.end, 0), 0, 86400);
    const cfg: PlayerConfig = {
      autoplay: toBool(o.autoplay, s.video.autoplay) && !motion.matches,
      muted: toBool(o.muted, s.video.muted),
      loop: toBool(o.loop, s.video.loop),
      controls: toBool(o.controls, s.video.controls),
      start, end: stop > start ? stop : null,
    };
    const wrapper = el.createDiv({ cls: "me-video" });
    const ref = data.items[0] ? resolveMedia(this.app, data.items[0], ctx.sourcePath, s.mediaMoves) : null;
    const ratio = parseRatio(o.ratio, s.video.ratio);
    const title = o.title?.slice(0, 180).trim();
    let remove = () => {};
    if (title) wrapper.createDiv({ cls: "me-video-title", text: title });

    if (!ref) {
      wrapper.createDiv({ cls: "me-empty", text: t("video.empty") });
    } else if (ref.kind === "missing") {
      wrapper.createDiv({ cls: "me-empty", text: t("video.notFound", { name: ref.raw }) });
    } else if (ref.kind === "embed") {
      const url = embedUrl(ref.src, cfg);
      if (url) {
        const frame = wrapper.createDiv({ cls: "me-video-frame" });
        if (ratio) frame.style.aspectRatio = ratio;
        const host = parseWebUrl(url)?.hostname ?? "";
        let iframe: HTMLIFrameElement | null = null;
        remove = this.plugin.remote.mount(frame, url, () => {
          iframe = frame.createEl("iframe", {
            attr: {
              src: url, title: title || t("video.embedTitle", { host }),
              allow: "autoplay; fullscreen; picture-in-picture; encrypted-media",
              allowfullscreen: "", loading: "lazy", referrerpolicy: "strict-origin-when-cross-origin",
            },
          });
        }, { onRevoke: () => { iframe?.remove(); iframe = null; } });
      }
    } else if (ref.kind === "video") {
      const panel = wrapper.createDiv({ cls: "me-video-panel" });
      const frame = panel.createDiv({ cls: "me-video-file" });
      if (o.ratio && ratio) frame.style.aspectRatio = ratio;
      if (cfg.end !== null) wrapper.createDiv({ cls: "me-video-clip", text: t("video.clip", { start: clock(cfg.start), end: clock(cfg.end) }) });
      let dispose = () => {};
      const load = () => { dispose = this.mountPlayer(frame, panel, ref.src, title || mediaLabel(ref), o, cfg, ctx.sourcePath, motion); };
      const clear = () => { dispose(); dispose = () => {}; };
      if (ref.remote) remove = this.plugin.remote.mount(frame, ref.src, load, { onRevoke: clear });
      else {
        const near = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            near.disconnect();
            load();
          }
        }, { rootMargin: "180px 0px" });
        near.observe(frame);
        remove = () => { near.disconnect(); clear(); };
      }
    } else {
      wrapper.createDiv({ cls: "me-empty", text: t("video.notVideo") });
    }

    const disposeResize = makeResizable({
      wrapper, common: s.common, persist: persistToBlock(block),
      width: cssWidth(o.width, s.common.width), align: parseAlign(o.align, s.common.align),
      menu: (menu) => {
        const toggle = (key: string, title: string, icon: string, on: boolean) =>
          menu.addItem((item) => item.setTitle(title).setIcon(icon).setChecked(on)
            .onClick(() => block.apply((inner) => setOption(inner, key, String(!on)))));
        toggle("autoplay", t("menu.autoplay"), "play", toBool(o.autoplay, s.video.autoplay));
        toggle("muted", t("menu.muted"), "volume-x", cfg.muted);
        toggle("loop", t("menu.loop"), "repeat", cfg.loop);
        toggle("controls", t("menu.controls"), "sliders-horizontal", cfg.controls);
      },
    });
    onUnload(ctx, el, () => { remove(); disposeResize(); block.dispose(); });
  }

  private mountPlayer(
    frame: HTMLElement,
    panel: HTMLElement,
    src: string,
    title: string,
    o: Record<string, string>,
    cfg: PlayerConfig,
    sourcePath: string,
    motion: MediaQueryList,
  ): () => void {
    const video = frame.createEl("video", { attr: { playsinline: "", preload: "metadata", "aria-label": title } });
    video.muted = cfg.muted;
    video.controls = cfg.controls;
    video.loop = cfg.loop && cfg.end === null && cfg.start === 0;
    const poster = o.poster ? resolveMedia(this.app, o.poster, sourcePath, this.plugin.settings.mediaMoves) : null;
    let posterGate = () => {};
    let posterSlot: HTMLElement | null = null;
    if (poster?.kind === "image" && poster.remote) {
      posterSlot = panel.createDiv({ cls: "me-video-poster" });
      posterGate = this.plugin.remote.mount(posterSlot, poster.src, () => { video.poster = poster.src; }, {
        compact: true, onRevoke: () => video.removeAttribute("poster"),
      });
    } else if (poster?.kind === "image") video.poster = poster.src;

    const startAt = () => Number.isFinite(video.duration) ? Math.min(cfg.start, Math.max(0, video.duration - 0.05)) : cfg.start;
    const endAt = () => cfg.end === null ? null : Number.isFinite(video.duration) ? Math.min(video.duration, cfg.end) : cfg.end;
    let bar: HTMLElement | null = null;
    let playButton: HTMLButtonElement | null = null;
    let soundButton: HTMLButtonElement | null = null;
    let failed: HTMLElement | null = null;
    let disposed = false;
    let manual = false;
    let autoplayPending = cfg.autoplay;
    let resume = false;
    let visible = false;
    const pauseOffscreen = toBool(o["pause-offscreen"], this.plugin.settings.video.pauseOffscreen);
    const startPlaying = (automatic: boolean) => {
      if (disposed || (automatic && motion.matches)) return;
      if (automatic) video.muted = true;
      video.play().catch(() => undefined);
    };
    const toggle = () => {
      if (video.paused) {
        manual = true;
        startPlaying(false);
      } else video.pause();
    };
    const syncPlay = () => {
      if (!playButton) return;
      const limit = endAt();
      const label = video.paused ? t(limit !== null && video.currentTime >= limit - 0.03 ? "video.replay" : "video.resume") : t("video.pause");
      setIcon(playButton, video.paused ? "play" : "pause");
      playButton.setAttr("aria-label", label);
      playButton.setAttr("title", label);
    };
    const syncSound = () => {
      if (!soundButton) return;
      setIcon(soundButton, video.muted ? "volume-x" : "volume-2");
      soundButton.setAttr("aria-label", t(video.muted ? "video.soundOn" : "video.soundOff"));
      soundButton.setAttr("aria-pressed", String(!video.muted));
    };
    if (!cfg.controls) {
      bar = panel.createDiv({ cls: "me-video-bar" });
      playButton = iconButton(bar, "me-video-btn", "play", t("video.resume"), toggle);
      soundButton = iconButton(bar, "me-video-btn", "volume-x", t("video.soundOn"), () => { video.muted = !video.muted; });
      video.addClass("is-clickable");
      video.addEventListener("click", toggle);
      syncPlay();
      syncSound();
    }
    video.addEventListener("loadedmetadata", () => { if (cfg.start > 0) video.currentTime = startAt(); }, { once: true });
    video.addEventListener("play", () => {
      const limit = endAt();
      if (video.currentTime < startAt() - 0.1 || (limit !== null && video.currentTime >= limit - 0.03)) video.currentTime = startAt();
      syncPlay();
    });
    video.addEventListener("pause", syncPlay);
    video.addEventListener("volumechange", syncSound);
    video.addEventListener("timeupdate", () => {
      const limit = endAt();
      if (limit === null || video.paused || video.currentTime < limit) return;
      if (cfg.loop && visible && limit > startAt() + 0.02) video.currentTime = startAt();
      else video.pause();
    });
    video.addEventListener("ended", () => {
      if (cfg.loop && !video.loop && (!pauseOffscreen || visible) && !disposed) {
        video.currentTime = startAt();
        startPlaying(!manual);
      }
      syncPlay();
    });
    video.addEventListener("error", () => {
      if (disposed) return;
      video.hidden = true;
      if (bar) bar.hidden = true;
      failed = frame.createDiv({ cls: "me-empty", text: t("video.loadError") });
    }, { once: true });

    const observer = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (!visible && pauseOffscreen) {
        if (!video.paused) {
          resume = cfg.autoplay && !manual;
          video.pause();
        }
      } else if (visible && (resume || autoplayPending)) {
        resume = autoplayPending = false;
        startPlaying(true);
      }
    }, { threshold: 0.2 });
    observer.observe(video);
    const motionChanged = () => {
      if (!motion.matches) return;
      if (!manual && cfg.autoplay) video.pause();
      resume = autoplayPending = false;
    };
    motion.addEventListener("change", motionChanged);
    video.src = src;

    return () => {
      disposed = true;
      observer.disconnect();
      motion.removeEventListener("change", motionChanged);
      posterGate();
      posterSlot?.remove();
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
      bar?.remove();
      failed?.remove();
    };
  }
  renderSettings(containerEl: HTMLElement): void {
    const { plugin } = this;
    const v = plugin.settings.video;

    const toggle = (name: string, desc: string, key: "autoplay" | "muted" | "loop" | "controls" | "pauseOffscreen") =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addToggle((tg) =>
          tg.setValue(v[key]).onChange(async (value) => {
            v[key] = value;
            await plugin.saveSettings();
          }),
        );

    toggle(t("vid.autoplay"), t("vid.autoplayDesc"), "autoplay");
    toggle(t("vid.muted"), t("vid.mutedDesc"), "muted");
    toggle(t("vid.loop"), t("vid.loopDesc"), "loop");
    toggle(t("vid.controls"), t("vid.controlsDesc"), "controls");
    toggle(t("vid.pause"), t("vid.pauseDesc"), "pauseOffscreen");

    new Setting(containerEl)
      .setName(t("vid.ratio"))
      .setDesc(t("vid.ratioDesc"))
      .addText((tx) =>
        tx.setPlaceholder("16/9").setValue(v.ratio).onChange(async (value) => {
          v.ratio = value.trim() || "16/9";
          await plugin.saveSettings();
        }),
      );

    const details = containerEl.createEl("details", { cls: "me-help" });
    details.createEl("summary", { text: t("vid.helpTitle") });
    details.createEl("pre", { text: t("vid.helpBody") });
  }
}
