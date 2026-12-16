import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";

class Events {
  handlers = new Map();
  on(kind, callback) {
    const entry = { kind, callback };
    if (!this.handlers.has(kind)) this.handlers.set(kind, new Set());
    this.handlers.get(kind).add(entry);
    return entry;
  }
  offref(entry) { this.handlers.get(entry.kind)?.delete(entry); }
  emit(kind, ...args) {
    for (const listener of this.handlers.get(kind) ?? []) listener.callback(...args);
  }
}
class TFile {
  constructor(path) { this.changePath(path); }
  changePath(path) {
    this.path = path;
    this.name = path.split("/").at(-1);
    this.extension = this.name.split(".").at(-1);
    this.basename = this.name.slice(0, -this.extension.length - 1);
  }
}
class TFolder {
  constructor(path) {
    this.path = path;
    this.name = path.split("/").at(-1);
    this.children = [];
  }
  isRoot() { return this.path === "/"; }
}
class MarkdownView {}
class MarkdownRenderChild {}
class AbstractInputSuggest {}
class PluginSettingTab {}
class Notice {}
class Modal {}

const getLanguage = () => "en";
const normalizePath = (path) => path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "") || "/";
const mock = { TFile, TFolder, MarkdownView, MarkdownRenderChild, AbstractInputSuggest, PluginSettingTab, Notice, Modal, getLanguage, normalizePath };
const output = await build({
  stdin: {
    contents: "export {FilterModule,cleanFolderPath} from './src/modules/filter'; export {BannerModule} from './src/modules/banner'; export {openNoteLinkTargets,rememberMediaMove} from './src/core/filterPaths'; export {retargetBannerRef} from './src/core/bannerRefs';",
    resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    loader: "ts",
  },
  platform: "node",
  bundle: true,
  format: "cjs",
  external: ["obsidian"],
  write: false,
});
const module = { exports: {} };
runInThisContext("(function(module,exports,require){" + output.outputFiles[0].text + "\n})")(module, module.exports, (name) => {
  assert.equal(name, "obsidian");
  return mock;
});
const { FilterModule, BannerModule, cleanFolderPath, openNoteLinkTargets, rememberMediaMove, retargetBannerRef } = module.exports;
const frames = new Set();
globalThis.window = {
  setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 15)),
  clearTimeout,
  requestAnimationFrame: (callback) => { frames.add(callback); return callback; },
  cancelAnimationFrame: (callback) => frames.delete(callback),
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

function fixture(properties = {}) {
  const locations = new Map();
  const moves = [];
  const registered = new Map();
  let fm = { ...properties };
  let saves = 0;
  let fmWrites = 0;
  let text = "";
  const addFolder = (path) => {
    if (locations.has(path)) return locations.get(path);
    const f = new TFolder(path);
    locations.set(path, f);
    if (path !== "/") addFolder(path.slice(0, path.lastIndexOf("/")) || "/").children.push(f);
    return f;
  };
  addFolder("/");
  const add = (path) => {
    const f = new TFile(path);
    locations.set(path, f);
    addFolder(path.slice(0, path.lastIndexOf("/")) || "/").children.push(f);
    return f;
  };
  const note = add("Stories/Chapter.md");
  const view = new MarkdownView();
  Object.assign(view, { file: note, editor: { getValue: () => text }, save: async () => {} });
  const workspace = Object.assign(new Events(), {
    getLeavesOfType: (kind) => kind === "markdown" ? [{ view }] : [],
    onLayoutReady: (callback) => callback(),
    getActiveViewOfType: () => view,
  });
  const vault = Object.assign(new Events(), {
    configDir: ".obsidian",
    adapter: { exists: async (path) => locations.has(path) },
    getRoot: () => addFolder("/"),
    getAbstractFileByPath: (path) => locations.get(path) ?? null,
    getResourcePath: (file) => "/" + file.path,
    getFiles: () => [...locations.values()].filter((f) => f instanceof TFile),
    createFolder: async (path) => { addFolder(path); },
  });
  const cache = Object.assign(new Events(), {
    getFirstLinkpathDest: (p) => locations.get(p) ?? null,
    getFileCache: (f) => f === note ? { frontmatter: fm } : null,
    resolvedLinks: {},
  });
  const fileManager = {
    async renameFile(file, path) {
      assert(!locations.has(path), "adapter must never overwrite an occupied path");
      const old = file.path;
      const from = addFolder(old.slice(0, old.lastIndexOf("/")) || "/");
      const to = addFolder(path.slice(0, path.lastIndexOf("/")) || "/");
      from.children.splice(from.children.indexOf(file), 1);
      to.children.push(file);
      locations.delete(old);
      file.changePath(path);
      locations.set(path, file);
      moves.push([old, path]);
      vault.emit("rename", file, old);
    },
    async processFrontMatter(file, transform) {
      assert.equal(file, note);
      fmWrites++;
      const next = structuredClone(fm);
      transform(next);
      fm = next;
    },
  };
  const plugin = {
    settings: {
      filter: {
        targetFolder: "attachments", extensions: "png,jpg,webm", excludedFolders: "Templates", hideTargetFolder: false,
      },
      banner: { storeInNote: false, property: "banner" },
      banners: {},
      mediaMoves: {},
    },
    app: { workspace, vault, metadataCache: cache, fileManager },
    addCommand: (command) => registered.set(command.id, command),
    registerEvent: () => {},
    saveSettings: async () => { saves++; },
  };
  return {
    plugin, view, vault, moves, note, fileManager, cache, registered, add, addFolder,
    setText: (value) => { text = value; },
    properties: () => structuredClone(fm),
    countSaves: () => saves,
    countNoteWrites: () => fmWrites,
  };
}
async function until(predicate, message) {
  const end = Date.now() + 1000;
  while (!predicate() && Date.now() < end) await delay(5);
  assert(predicate(), message);
}
function barrier() {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  return { release, blocked };
}

test("unsaved-reference detector accepts note embeds and ignores prose, websites and fences", () => {
  assert.deepEqual(openNoteLinkTargets([
    "Mention A.png in ordinary prose.",
    "![[New/A.png|alias]] and ![alt](New/B%20C.png)",
    "~~~moodboard",
    "![[New/skip.png]]",
    "~~~",
    "[remote](https://demo.invalid/image.png)",
  ].join("\n")), ["New/A.png", "New/B C.png"]);
  assert.equal(cleanFolderPath(" Work/Assets "), "Work/Assets");
  assert.equal(cleanFolderPath("Folder/../Hidden"), "");
  assert.equal(cleanFolderPath("Windows\\..\\Folder"), "");
  assert.equal(cleanFolderPath("C:\\Folder"), "");
});
test("auto sorting stays active, skips excluded folders, deduplicates without overwrite", async () => {
  const f = fixture();
  const sorter = new FilterModule(f.plugin);
  sorter.load();
  sorter.enable();
  f.add("attachments/seed.png");
  f.add("attachments/SEED 1.png");
  f.vault.emit("create", f.add("Templates/ignore.png"));
  f.vault.emit("create", f.add("Import/seed.png"));
  await until(() => f.moves.length === 1, "automatic move should complete without interaction");
  assert.deepEqual(f.moves, [["Import/seed.png", "attachments/seed 2.png"]]);
  assert.equal(f.plugin.settings.mediaMoves["Import/seed.png"], "attachments/seed 2.png");
  assert.equal(f.countSaves(), 1);
  sorter.disable();
});
test("a stopped operation cannot be revived by immediately re-enabling the filter", async () => {
  const f = fixture();
  const sorter = new FilterModule(f.plugin);
  sorter.load(); sorter.enable();
  const image = f.add("Import/held.png");
  f.setText("Text\n![[Import/held.png]]");
  const gate = barrier();
  let started = false;
  f.view.save = () => { started = true; return gate.blocked; };
  f.vault.emit("create", image);
  await until(() => started, "must reach the note save barrier");
  sorter.disable();
  sorter.enable();
  gate.release();
  await delay(70);
  assert.deepEqual(f.moves, []);
  sorter.disable();
});
test("stopping just before rename does not move after an adapter lookup resolves", async () => {
  const f = fixture();
  f.addFolder("attachments");
  const sorter = new FilterModule(f.plugin);
  sorter.load(); sorter.enable();
  const gate = barrier();
  let started = false;
  f.vault.adapter.exists = async () => { started = true; return gate.blocked; };
  f.vault.emit("create", f.add("Import/held.png"));
  await until(() => started, "must reach the adapter lookup barrier");
  sorter.disable();
  gate.release(false);
  await delay(60);
  assert.deepEqual(f.moves, []);
});
test("changing the chosen folder while a lookup runs cannot write to the stale folder", async () => {
  const f = fixture();
  f.addFolder("attachments");
  const sorter = new FilterModule(f.plugin);
  sorter.load(); sorter.enable();
  const gate = barrier();
  let started = false;
  f.vault.adapter.exists = async () => { started = true; return gate.blocked; };
  f.vault.emit("create", f.add("Import/held.png"));
  await until(() => started, "must reach the adapter lookup barrier");
  f.plugin.settings.filter.targetFolder = "New destination";
  gate.release(false);
  await delay(60);
  assert.deepEqual(f.moves, []);
  sorter.disable();
});
test("moving an already indexed file follows its previous aliases even with sorting off", async () => {
  const f = fixture();
  const sorter = new FilterModule(f.plugin);
  sorter.load();
  const img = f.add("Sorted/light.png");
  f.plugin.settings.mediaMoves = { "Import/light.png": img.path };
  await f.fileManager.renameFile(img, "Other/light.png");
  assert.deepEqual(f.plugin.settings.mediaMoves, { "Import/light.png": "Other/light.png" });
});
test("move aliases flatten, expire and never point to themselves", () => {
  let data = rememberMediaMove({}, "a/p.png", "b/p.png");
  data = rememberMediaMove(data, "b/p.png", "c/p.png");
  assert.deepEqual(data, { "a/p.png": "c/p.png", "b/p.png": "c/p.png" });
  data = rememberMediaMove(data, "c/p.png", "a/p.png", 2);
  assert.deepEqual(data, { "b/p.png": "a/p.png", "c/p.png": "a/p.png" });
  data = rememberMediaMove(data, "x/p.png", "y/p.png", 2);
  assert.deepEqual(data, { "c/p.png": "a/p.png", "x/p.png": "y/p.png" });
});
test("styling leaves an existing banner in the note and only writes its changed property", async () => {
  const f = fixture({ banner: [["Assets/ridge.png"]], "banner-height": "auto", owner: "Keep me" });
  const banner = new BannerModule(f.plugin);
  banner.enable();
  await banner.commit(f.note, { align: "right" });
  assert.deepEqual(f.properties(), { banner: [["Assets/ridge.png"]], "banner-height": "auto", "banner-align": "right", owner: "Keep me" });
  assert.deepEqual(f.plugin.settings.banners, {});
  assert.equal(f.countNoteWrites(), 1);
  banner.disable();
});
test("existing stored banner keeps its place even if new banners are saved into notes", async () => {
  const f = fixture({ owner: "Keep me" });
  f.plugin.settings.banner.storeInNote = true;
  f.plugin.settings.banners[f.note.path] = { image: "[[ridge.png]]", width: "73%", theme: "legacy" };
  const banner = new BannerModule(f.plugin);
  banner.enable();
  await Promise.all([banner.commit(f.note, { align: "right" }), banner.commit(f.note, { height: 140 })]);
  assert.deepEqual(f.properties(), { owner: "Keep me" });
  assert.deepEqual(f.plugin.settings.banners[f.note.path], {
    image: "[[ridge.png]]", width: "73%", theme: "legacy", align: "right", height: 140,
  });
  assert.equal(f.countNoteWrites(), 0);
  banner.disable();
});
test("new banner respects the chosen storage", async () => {
  const f = fixture({ owner: "Keep me" });
  f.plugin.settings.banner.storeInNote = true;
  const banner = new BannerModule(f.plugin);
  banner.enable();
  await banner.commit(f.note, { image: "[[night.png]]", height: 0 });
  assert.deepEqual(f.properties(), { owner: "Keep me", banner: "[[night.png]]", "banner-height": "auto" });
  assert.deepEqual(f.plugin.settings.banners, {});
  banner.disable();
});
test("a known plugin-stored banner follows an image move without overwriting its note", async () => {
  const f = fixture({ owner: "Keep me" });
  const picture = f.add("Assets/ridge.png");
  f.plugin.settings.banners[f.note.path] = { image: "[[Assets/ridge.png|Light]]", fit: "cover" };
  const banner = new BannerModule(f.plugin);
  banner.enable();
  await f.fileManager.renameFile(picture, "Sorted/ridge.png");
  assert.deepEqual(f.plugin.settings.banners[f.note.path], { image: "[[Sorted/ridge.png|Light]]", fit: "cover" });
  assert.equal(f.countNoteWrites(), 0);
  banner.disable();
});
test("changing a moved banner retains explicit link labels and encodes paths when needed", () => {
  assert.equal(retargetBannerRef("[[Assets/ridge.png|Light]]", "Sorted/A B.png"), "[[Sorted/A B.png|Light]]");
  assert.equal(retargetBannerRef('[Photo](<old.png#view> "Title")', "My Assets/Frame (1).png"),
    '[Photo](<My%20Assets/Frame%20%281%29.png#view> "Title")');
});
