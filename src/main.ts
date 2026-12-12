import { MarkdownView, Plugin } from "obsidian";
import { Module } from "./core/module";
import { BannerModule } from "./modules/banner";
import { CarouselModule } from "./modules/carousel";
import { FilterModule } from "./modules/filter";
import { MoodboardModule } from "./modules/moodboard";
import { VideoModule } from "./modules/video";
import { DEFAULT_SETTINGS, MediaEngineSettings, MediaEngineSettingTab, ModuleId, mergeSettings } from "./settings";

export default class MediaEnginePlugin extends Plugin {
  settings: MediaEngineSettings = mergeSettings(DEFAULT_SETTINGS);
  moduleList: Module[] = [];

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());

    this.moduleList = [
      new FilterModule(this),
      new MoodboardModule(this),
      new CarouselModule(this),
      new VideoModule(this),
      new BannerModule(this),
    ];

    for (const module of this.moduleList) module.load();
    for (const module of this.moduleList) {
      if (this.settings.modules[module.id]) module.enable();
    }

    this.addSettingTab(new MediaEngineSettingTab(this.app, this));
  }

  onunload(): void {
    this.moduleList.forEach((module) => module.disable());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.moduleList.forEach((module) => {
      if (module.enabled) module.onSettingsChanged();
    });
  }

  async setModuleEnabled(id: ModuleId, on: boolean): Promise<void> {
    const module = this.moduleList.find((m) => m.id === id);
    if (!module) return;
    this.settings.modules[id] = on;
    if (on) module.enable();
    else module.disable();
    await this.saveSettings();
    this.refreshOpenNotes();
  }

  /** Re-renders open notes, so blocks of a module that was just switched on or off update at once. */
  private refreshOpenNotes(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
    }
    this.app.workspace.updateOptions();
  }
}
