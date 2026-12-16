import { App, PluginSettingTab, Setting } from "obsidian";
import { t } from "./i18n";
import type MediaEnginePlugin from "./main";
import type { RemoteMediaRule, RemoteMediaSettings } from "./core/remoteMedia";

export type ModuleId = "filter" | "moodboard" | "carousel" | "video" | "banner" | "scene";
export type Align = "left" | "center" | "right";

export interface CommonSettings {
  /** Default width of moodboards, carousels and videos: "100%", "600px"... */
  width: string;
  align: Align;
  /** Alt + mouse wheel over a block changes its width. */
  wheelResize: boolean;
}

export interface FilterSettings {
  targetFolder: string;
  hideTargetFolder: boolean;
  excludedFolders: string;
  extensions: string;
}

export interface MoodboardSettings {
  layout: "masonry" | "grid";
  columns: number;
  gap: number;
  radius: number;
  lightbox: boolean;
}

export interface CarouselSettings {
  /** "auto" adapts the height to every slide; otherwise "16/9", "4/3", "1"... */
  ratio: string;
  fit: "cover" | "contain";
  /** Height limit of an auto-sized carousel, in pixels. */
  maxHeight: number;
  /** Seconds between slides, 0 = off. */
  autoplay: number;
  loop: boolean;
  arrows: boolean;
  dots: boolean;
  lightbox: boolean;
}

export interface VideoSettings {
  autoplay: boolean;
  muted: boolean;
  loop: boolean;
  controls: boolean;
  pauseOffscreen: boolean;
  ratio: string;
}

export interface BannerSettings {
  /** Write banners into the note properties instead of the plugin's own storage. */
  storeInNote: boolean;
  /** Frontmatter property that holds the banner image. */
  property: string;
  width: string;
  align: Align;
  /** 0 = auto (the picture's own proportions), otherwise pixels. */
  height: number;
  fit: "cover" | "contain";
  /** Stretch across the whole pane instead of the text column. */
  pane: boolean;
  radius: number;
}

/** One banner, as kept by the plugin or read from note properties. */
export interface BannerEntry {
  image: string;
  width?: string;
  align?: Align;
  height?: number;
  y?: number;
  fit?: "cover" | "contain";
  pane?: boolean;
}

export const SETTINGS_VERSION = 3;

export interface MediaEngineSettings {
  version: number;
  modules: Record<ModuleId, boolean>;
  common: CommonSettings;
  filter: FilterSettings;
  moodboard: MoodboardSettings;
  carousel: CarouselSettings;
  video: VideoSettings;
  banner: BannerSettings;
  remote: RemoteMediaSettings;
  /** Recently moved vault files, used only as a fallback for written paths. */
  mediaMoves: Record<string, string>;
  /** Banners by note path. Only used when banners are not stored in the notes. */
  banners: Record<string, BannerEntry>;
}

export const DEFAULT_SETTINGS: MediaEngineSettings = {
  version: SETTINGS_VERSION,
  modules: { filter: true, moodboard: true, carousel: true, video: true, banner: true, scene: true },
  common: { width: "100%", align: "center", wheelResize: true },
  filter: {
    targetFolder: "attachments",
    hideTargetFolder: false,
    excludedFolders: "",
    extensions: "png, jpg, jpeg, webp, gif, svg, avif, bmp, ico, tif, tiff, heic, heif",
  },
  moodboard: { layout: "masonry", columns: 3, gap: 8, radius: 8, lightbox: true },
  carousel: { ratio: "auto", fit: "cover", maxHeight: 640, autoplay: 0, loop: true, arrows: true, dots: true, lightbox: false },
  video: { autoplay: false, muted: false, loop: false, controls: true, pauseOffscreen: true, ratio: "16/9" },
  banner: { storeInNote: false, property: "banner", width: "100%", align: "center", height: 0, fit: "cover", pane: false, radius: 8 },
  remote: { rule: "ask", trustedHosts: "" },
  mediaMoves: {},
  banners: {},
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function withDefaults<T extends object>(defaults: T, saved: unknown): T {
  const values = record(saved);
  const result: T = { ...defaults, ...values };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const value = result[key];
    if (typeof value !== typeof defaults[key] || (typeof value === "number" && !Number.isFinite(value))) result[key] = defaults[key];
  }
  return result;
}

/** Add missing settings, retaining user values, unknown properties and newer versions. */
export function mergeSettings(data: unknown): MediaEngineSettings {
  const saved = record(data);
  const version = typeof saved.version === "number" && Number.isFinite(saved.version) ? saved.version : 0;
  const result = {
    ...saved,
    ...DEFAULT_SETTINGS,
    version: Math.max(version, SETTINGS_VERSION),
    modules: withDefaults(DEFAULT_SETTINGS.modules, saved.modules),
    common: withDefaults(DEFAULT_SETTINGS.common, saved.common),
    filter: withDefaults(DEFAULT_SETTINGS.filter, saved.filter),
    moodboard: withDefaults(DEFAULT_SETTINGS.moodboard, saved.moodboard),
    carousel: withDefaults(DEFAULT_SETTINGS.carousel, saved.carousel),
    video: withDefaults(DEFAULT_SETTINGS.video, saved.video),
    banner: withDefaults(DEFAULT_SETTINGS.banner, saved.banner),
    remote: withDefaults(DEFAULT_SETTINGS.remote, saved.remote),
    banners: { ...record(saved.banners) } as Record<string, BannerEntry>,
    mediaMoves: Object.fromEntries(Object.entries(record(saved.mediaMoves)).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
  if (!["ask", "local", "allow"].includes(result.remote.rule)) result.remote.rule = "ask";
  // Earlier versions used fullWidth for the pane toggle. Read it without
  // deleting the legacy value or overriding a user's explicit pane setting.
  const oldBanner = record(saved.banner);
  if (version < 2 && typeof oldBanner.fullWidth === "boolean" && typeof oldBanner.pane !== "boolean") result.banner.pane = oldBanner.fullWidth;
  return result;
}

export class MediaEngineSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: MediaEnginePlugin,
  ) {
    super(app, plugin);
  }

  private readonly expanded = new Set<ModuleId>();

  display(): void {
    const { containerEl, plugin } = this;
    containerEl.empty();
    containerEl.addClass("me-settings");
    if (plugin.settings.version > SETTINGS_VERSION) {
      containerEl.createEl("p", { cls: "me-settings-notice", text: t("settings.future") });
      return;
    }

    new Setting(containerEl).setName(t("remote.title")).setDesc(t("remote.desc")).addDropdown((dropdown) =>
      dropdown.addOptions({ ask: t("remote.ask"), local: t("remote.local"), allow: t("remote.allow") })
        .setValue(plugin.settings.remote.rule).onChange(async (value) => {
          plugin.settings.remote.rule = value as RemoteMediaRule;
          await plugin.saveSettings();
        }),
    );
    new Setting(containerEl).setName(t("remote.trusted")).setDesc(t("remote.trustedDesc")).addText((input) => {
      input.setValue(plugin.settings.remote.trustedHosts);
      input.inputEl.addEventListener("change", () => {
        plugin.settings.remote.trustedHosts = input.getValue().trim();
        plugin.saveSettings().catch(() => undefined);
      });
    });

    new Setting(containerEl).setName(t("features.title")).setHeading();
    const sections = containerEl.createDiv({ cls: "me-settings-features" });
    for (const module of plugin.moduleList) {
      const feature = sections.createDiv({ cls: "me-settings-feature" });
      const settings = feature.createEl("details", { cls: "me-settings-section" });
      settings.createEl("summary", { text: t("features.settings"), attr: { "aria-label": t("features.settings") + ": " + module.name } });
      const body = settings.createDiv({ cls: "me-settings-section-body" });
      const show = () => {
        settings.hidden = module.id === "scene" || !plugin.settings.modules[module.id];
        if (!settings.open || settings.hidden) return;
        body.empty();
        module.renderSettings(body, show);
      };
      settings.addEventListener("toggle", () => {
        if (settings.open) this.expanded.add(module.id);
        else this.expanded.delete(module.id);
        show();
      });
      const row = new Setting(feature)
        .setName(module.name)
        .setDesc(module.description)
        .addToggle((toggle) =>
          toggle.setValue(plugin.settings.modules[module.id]).onChange(async (value) => {
            await plugin.setModuleEnabled(module.id, value);
            show();
          }),
        );
      feature.insertBefore(row.settingEl, settings);
      settings.open = this.expanded.has(module.id);
      show();
    }

    const shared = containerEl.createEl("details", { cls: "me-settings-section me-settings-shared" });
    shared.createEl("summary", { text: t("shared.title") });
    const sharedBody = shared.createDiv({ cls: "me-settings-section-body" });
    this.renderCommon(sharedBody);
  }

  private renderCommon(containerEl: HTMLElement): void {
    const { plugin } = this;
    new Setting(containerEl)
      .setName(t("common.width"))
      .setDesc(t("common.widthDesc"))
      .addText((text) =>
        text.setPlaceholder("100%").setValue(plugin.settings.common.width).onChange(async (value) => {
          plugin.settings.common.width = value.trim() || "100%";
          await plugin.saveSettings();
        }),
      );

    new Setting(containerEl).setName(t("common.align")).addDropdown((dropdown) =>
      dropdown
        .addOptions({ left: t("align.left"), center: t("align.center"), right: t("align.right") })
        .setValue(plugin.settings.common.align)
        .onChange(async (value) => {
          plugin.settings.common.align = value as Align;
          await plugin.saveSettings();
        }),
    );

    new Setting(containerEl)
      .setName(t("common.wheel"))
      .setDesc(t("common.wheelDesc"))
      .addToggle((toggle) =>
        toggle.setValue(plugin.settings.common.wheelResize).onChange(async (value) => {
          plugin.settings.common.wheelResize = value;
          await plugin.saveSettings();
        }),
      );
  }
}
