import { MarkdownPostProcessorContext, Setting, setIcon } from "obsidian";
import { t } from "../i18n";
import { Module } from "../core/module";
import { BlockRef } from "../core/blockEditor";
import { clamp, onUnload, parseBlock, parseRatio, renderRaw, resolveMedia, setOption, toBool, toNumber, vimeoId, youtubeId } from "../core/media";
import { MediaPickerModal, insertBlock } from "../core/picker";
import { cssWidth, iconButton, makeResizable, parseAlign, persistToBlock } from "../core/resize";
import type { ModuleId } from "../settings";

const KEYS = ["width", "align", "autoplay", "muted", "loop", "controls", "poster", "start", "ratio", "pause-offscreen"] as const;

interface PlayerConfig {
  autoplay: boolean;
  muted: boolean;
  loop: boolean;
  controls: boolean;
  start: number;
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
    return `https://www.youtube-nocookie.com/embed/${yt}?${params.toString()}`;
  }
  const vm = vimeoId(url);
  if (vm) {
    const params = new URLSearchParams({ controls: c.controls ? "1" : "0" });
    if (c.autoplay) params.set("autoplay", "1");
    if (c.muted || c.autoplay) params.set("muted", "1");
    if (c.loop) params.set("loop", "1");
    return `https://player.vimeo.com/video/${vm}?${params.toString()}${c.start > 0 ? `#t=${Math.floor(c.start)}s` : ""}`;
  }
  return null;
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
        new MediaPickerModal(this.app, {
          title: t("picker.video"),
          kind: "video",
          multiple: false,
          allowUrl: true,
          sourcePath: view.file?.path ?? "",
          onChoose: (lines) => insertBlock(editor, "video", lines),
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

    const cfg: PlayerConfig = {
      autoplay: toBool(o.autoplay, s.video.autoplay),
      muted: toBool(o.muted, s.video.muted),
      loop: toBool(o.loop, s.video.loop),
      controls: toBool(o.controls, s.video.controls),
      start: clamp(toNumber(o.start, 0), 0, 86400),
    };

    const wrapper = el.createDiv({ cls: "me-video" });
    const ref = data.items[0] ? resolveMedia(this.app, data.items[0], ctx.sourcePath) : null;
    const ratio = parseRatio(o.ratio, s.video.ratio);

    if (!ref) {
      wrapper.createDiv({ cls: "me-empty", text: t("video.empty") });
    } else if (ref.kind === "missing") {
      wrapper.createDiv({ cls: "me-empty", text: t("video.notFound", { name: ref.raw }) });
    } else if (ref.kind === "embed") {
      const url = embedUrl(ref.src, cfg);
      if (url) {
        const frame = wrapper.createDiv({ cls: "me-video-frame" });
        if (ratio) frame.style.aspectRatio = ratio;
        frame.createEl("iframe", {
          attr: {
            src: url,
            allow: "autoplay; fullscreen; picture-in-picture; encrypted-media",
            allowfullscreen: "",
            loading: "lazy",
            referrerpolicy: "strict-origin-when-cross-origin",
          },
        });
      }
    } else if (ref.kind === "video") {
      this.mountPlayer(wrapper, ref.src, o, cfg, ctx, el);
    } else {
      wrapper.createDiv({ cls: "me-empty", text: t("video.notVideo") });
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
        toggle("autoplay", t("menu.autoplay"), "play", cfg.autoplay);
        toggle("muted", t("menu.muted"), "volume-x", cfg.muted);
        toggle("loop", t("menu.loop"), "repeat", cfg.loop);
        toggle("controls", t("menu.controls"), "sliders-horizontal", cfg.controls);
      },
    });
  }

  private mountPlayer(
    wrapper: HTMLElement,
    src: string,
    o: Record<string, string>,
    cfg: PlayerConfig,
    ctx: MarkdownPostProcessorContext,
    el: HTMLElement,
  ): void {
    const s = this.plugin.settings;
    const video = wrapper.createEl("video", { attr: { src, playsinline: "", preload: "metadata" } });
    video.loop = cfg.loop;
    video.muted = cfg.muted;
    video.controls = cfg.controls;

    const poster = o.poster ? resolveMedia(this.app, o.poster, ctx.sourcePath) : null;
    if (poster?.kind === "image") video.poster = poster.src;
    if (cfg.start > 0) {
      video.addEventListener("loadedmetadata", () => {
        if (video.currentTime < cfg.start) video.currentTime = cfg.start;
      }, { once: true });
    }

    // Minimal buttons when the native controls are hidden.
    let soundButton: HTMLElement | null = null;
    const syncSound = () => {
      if (!soundButton) return;
      setIcon(soundButton, video.muted ? "volume-x" : "volume-2");
      soundButton.setAttr("aria-label", video.muted ? t("video.soundOn") : t("video.soundOff"));
    };
    if (!cfg.controls) {
      const bar = wrapper.createDiv({ cls: "me-video-bar" });
      const toggle = () => (video.paused ? void video.play() : video.pause());
      const play = iconButton(bar, "me-video-btn", "play", t("video.play"), toggle);
      soundButton = iconButton(bar, "me-video-btn", "volume-2", t("video.soundOff"), () => {
        video.muted = !video.muted;
        syncSound();
      });
      const syncPlay = () => setIcon(play, video.paused ? "play" : "pause");
      video.addEventListener("play", syncPlay);
      video.addEventListener("pause", syncPlay);
      video.addEventListener("click", toggle);
      video.addClass("is-clickable");
      syncPlay();
      syncSound();
    }
    video.addEventListener("volumechange", syncSound);

    const start = () => {
      video.play().catch(() => {
        // Autoplay with sound is often blocked. Fall back to muted playback.
        video.muted = true;
        syncSound();
        video.play().catch(() => undefined);
      });
    };
    if (cfg.autoplay) start();

    // Pause when scrolled out of view, resume when it comes back.
    const pauseOffscreen = toBool(o["pause-offscreen"], s.video.pauseOffscreen);
    let resumeOnReturn = cfg.autoplay;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (!visible && !video.paused) {
          resumeOnReturn = true;
          video.pause();
        } else if (visible && video.paused && resumeOnReturn) {
          resumeOnReturn = false;
          start();
        }
      },
      { threshold: 0.25 },
    );
    if (pauseOffscreen) observer.observe(video);

    onUnload(ctx, el, () => {
      observer.disconnect();
      video.pause();
      video.removeAttribute("src");
      video.load();
    });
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
