import { App, PluginSettingTab, Setting } from "obsidian";
import { t } from "./i18n";
import type MediaEnginePlugin from "./main";

export type ModuleId = "filter" | "moodboard" | "carousel" | "video" | "banner";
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

export const SETTINGS_VERSION = 2;

export interface MediaEngineSettings {
  version: number;
  modules: Record<ModuleId, boolean>;
  common: CommonSettings;
  filter: FilterSettings;
  moodboard: MoodboardSettings;
  carousel: CarouselSettings;
  video: VideoSettings;
  banner: BannerSettings;
  /** Banners by note path. Only used when banners are not stored in the notes. */
  banners: Record<string, BannerEntry>;
}

export const DEFAULT_SETTINGS: MediaEngineSettings = {
  version: SETTINGS_VERSION,
  modules: { filter: true, moodboard: true, carousel: true, video: true, banner: true },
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
  banners: {},
};

/** Fills every missing value with its default, so older data.json files keep working. */
export function mergeSettings(data: unknown): MediaEngineSettings {
  const result = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as MediaEngineSettings;
  if (!data || typeof data !== "object") return result;
  const saved = data as Record<string, unknown>;
  for (const key of Object.keys(result) as (keyof MediaEngineSettings)[]) {
    const value = saved[key];
    if (value && typeof value === "object") Object.assign(result[key], value);
  }

  // Version 1 had a fixed 16/9 carousel and a fixed 220 px banner. Both now default to "auto".
  if (saved.version !== SETTINGS_VERSION) {
    result.carousel.ratio = DEFAULT_SETTINGS.carousel.ratio;
    result.banner.height = DEFAULT_SETTINGS.banner.height;
    delete (result.banner as unknown as Record<string, unknown>).fullWidth;
    result.version = SETTINGS_VERSION;
  }
  return result;
}

export class MediaEngineSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: MediaEnginePlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl, plugin } = this;
    containerEl.empty();

    new Setting(containerEl).setName(t("modules.title")).setHeading();
    containerEl.createEl("p", { cls: "setting-item-description", text: t("modules.intro") });

    for (const module of plugin.moduleList) {
      new Setting(containerEl)
        .setName(module.name)
        .setDesc(module.description)
        .addToggle((toggle) =>
          toggle.setValue(plugin.settings.modules[module.id]).onChange(async (value) => {
            await plugin.setModuleEnabled(module.id, value);
            this.display();
          }),
        );
    }

    const usesBlocks = plugin.moduleList.some(
      (m) => plugin.settings.modules[m.id] && ["moodboard", "carousel", "video"].includes(m.id),
    );
    if (usesBlocks) {
      new Setting(containerEl).setName(t("shared.title")).setHeading();
      this.renderCommon(containerEl);
    }

    for (const module of plugin.moduleList) {
      if (!plugin.settings.modules[module.id]) continue;
      new Setting(containerEl).setName(module.name).setHeading();
      module.renderSettings(containerEl, () => this.display());
    }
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
