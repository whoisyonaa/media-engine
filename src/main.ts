import { MarkdownView, Notice, Plugin } from "obsidian";
import type { Module } from "./core/module";
import { RemoteMedia } from "./core/remoteMedia";
import { t } from "./i18n";
import { BannerModule } from "./modules/banner";
import { CarouselModule } from "./modules/carousel";
import { FilterModule } from "./modules/filter";
import { MoodboardModule } from "./modules/moodboard";
import { SceneModule } from "./modules/scenes";
import { VideoModule } from "./modules/video";
import { DEFAULT_SETTINGS, SETTINGS_VERSION, MediaEngineSettingTab, mergeSettings } from "./settings";
import type { MediaEngineSettings, ModuleId } from "./settings";

const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

export default class MediaEnginePlugin extends Plugin {
  settings: MediaEngineSettings = mergeSettings(DEFAULT_SETTINGS);
  moduleList: Module[] = [];
  readonly remote = new RemoteMedia(() => this.settings.remote);
  private last = mergeSettings(DEFAULT_SETTINGS);
  private queue: Promise<void> = Promise.resolve();
  private refreshTimer = 0;
  private lastSaveNotice = 0;
  private closing = false;

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
    this.last = mergeSettings(JSON.parse(JSON.stringify(this.settings)));

    this.moduleList = [
      new FilterModule(this),
      new MoodboardModule(this),
      new CarouselModule(this),
      new VideoModule(this),
      new BannerModule(this),
      new SceneModule(this),
    ];

    for (const module of this.moduleList) module.load();
    for (const module of this.moduleList) {
      if (this.settings.modules[module.id]) module.enable();
    }

    this.addSettingTab(new MediaEngineSettingTab(this.app, this));
  }

  onunload(): void {
    this.closing = true;
    window.clearTimeout(this.refreshTimer);
    this.moduleList.forEach((module) => module.disable());
    this.remote.clear();
  }

  saveSettings(): Promise<void> {
    if (this.settings.version > SETTINGS_VERSION) return Promise.resolve();
    const snapshot = mergeSettings(JSON.parse(JSON.stringify(this.settings)));
    const last = this.last;
    this.last = snapshot;
    const commonChanged = changed(last.common, snapshot.common);
    const remoteChanged = changed(last.remote, snapshot.remote);

    if (!this.closing) {
      if (remoteChanged) this.remote.refresh();
      for (const module of this.moduleList) {
        if (!module.enabled) continue;
        switch (module.id) {
          case "filter":
            if (changed(last.filter, snapshot.filter)) module.onSettingsChanged();
            break;
          case "banner":
            if (remoteChanged || changed(last.banner, snapshot.banner) || changed(last.banners, snapshot.banners)) module.onSettingsChanged();
            break;
          case "moodboard":
          case "carousel":
          case "video":
            if (commonChanged || changed(last[module.id], snapshot[module.id])) module.onSettingsChanged();
            break;
        }
      }
      if (commonChanged || (["moodboard", "carousel", "video"] as const).some((id) => changed(last[id], snapshot[id]))) {
        this.scheduleRefresh();
      }
    }
    this.queue = this.queue.then(() => this.saveData(snapshot)).catch(() => {
      if (Date.now() - this.lastSaveNotice > 3500) {
        this.lastSaveNotice = Date.now();
        new Notice(t("settings.saveFailed"));
      }
    });
    return this.queue;
  }

  async setModuleEnabled(id: ModuleId, on: boolean): Promise<void> {
    if (this.settings.version > SETTINGS_VERSION) return;
    const module = this.moduleList.find((m) => m.id === id);
    if (!module) return;
    this.settings.modules[id] = on;
    if (on) module.enable();
    else module.disable();
    await this.saveSettings();
    if (id === "moodboard" || id === "carousel" || id === "video") this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      if (this.closing) return;
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
      }
      this.app.workspace.updateOptions();
    }, 120);
  }
}
