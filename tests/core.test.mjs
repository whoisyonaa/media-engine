import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { build } from "esbuild";

const bundle = await build({
  stdin: {
    contents: "export {locate} from './src/core/blockEditor'; export {setOption, resolveMedia, readableOn, parseRatio} from './src/core/media'; export {mergeSettings} from './src/settings'; export {trustedHost} from './src/core/remoteMedia'; export {placeMasonry} from './src/core/masonry';",
    resolveDir: fileURLToPath(new URL("../", import.meta.url)), loader: "ts",
  },
  platform: "node", bundle: true, write: false, format: "cjs", external: ["obsidian"],
});
class TFile {
  constructor(path) {
    this.path = path;
    this.extension = path.split(".").at(-1);
    this.basename = path.split("/").at(-1).replace(/\.[^.]+$/, "");
  }
}
const ob = { TFile, PluginSettingTab: class {}, MarkdownView: class {}, normalizePath: (p) => p.replace(/^\/+/, "") };
const mod = { exports: {} };
runInThisContext("(function(require,module,exports){\n" + bundle.outputFiles[0].text + "\n})")((id) => {
  assert.equal(id, "obsidian");
  return ob;
}, mod, mod.exports);
const { locate, setOption, resolveMedia, readableOn, parseRatio, mergeSettings, trustedHost, placeMasonry } = mod.exports;

const fence = String.fromCharCode(96).repeat(3);
const media = "![[Files/quiet.png]]";
const card = [fence + "carousel", media, fence];
test("duplicate and stale hints cannot target the wrong block", () => {
  const lines = ["Mint scene", ...card, "Other scene", ...card];
  assert.equal(locate(lines, "carousel", media, { start: 10, end: 12 }), null);
  assert.equal(locate(lines, "carousel", media, { start: 1, end: 3 }, "obsolete"), null);
  assert.deepEqual(locate(lines, "carousel", media, { start: 5, end: 7 }, lines.join("\n")), { start: 5, end: 7 });
});
test("long notes skip unrelated fenced examples", () => {
  const lines = [...Array.from({ length: 6000 }, (_, i) => "Paragraph " + i), "~~~~text", ...card, "~~~~", "Actual", ...card];
  assert.deepEqual(locate(lines, "carousel", media, { start: 3, end: 5 }), { start: 6006, end: 6008 });
});
test("setting an option removes duplicates without rewriting unknown lines", () => {
  const lines = [media, "align: left", "width: 55%", "Align: center", "future: keep"];
  assert.deepEqual(setOption(lines, "align", "right"), [media, "width: 55%", "align: right", "future: keep"]);
  assert.deepEqual(setOption(lines, "align", null), [media, "width: 55%", "future: keep"]);
});
test("old preferences and unknown future fields survive", () => {
  const one = mergeSettings({ version: 1, custom: { n: 42 }, filter: { targetFolder: "Media" }, carousel: { ratio: "4/3" }, banner: { fullWidth: true, height: 350 } });
  assert.equal(one.version, 3);
  assert.equal(one.carousel.ratio, "4/3");
  assert.equal(one.banner.height, 350);
  assert.equal(one.banner.pane, true);
  assert.equal(one.filter.targetFolder, "Media");
  assert.deepEqual(one.custom, { n: 42 });
  assert.equal(one.modules.filter, true);
  const next = mergeSettings({ version: 12, remote: { unknown: true } });
  assert.equal(next.version, 12);
  assert.equal(next.remote.unknown, true);
});
test("known moves never hide a new real file at an old path", () => {
  const before = "Scenes/asset.png", after = "Media/asset.png";
  const moved = new TFile(after), old = new TFile(before), md = new TFile("Scenes/note.md");
  const entries = new Map([[after, moved], [md.path, md]]);
  const app = { vault: { getAbstractFileByPath: (path) => entries.get(path), getResourcePath: (file) => file.path }, metadataCache: { getFirstLinkpathDest: (path) => entries.get(path) } };
  assert.equal(resolveMedia(app, "![[Scenes/asset.png]]", md.path, { [before]: after }).file, moved);
  entries.set(before, old);
  assert.equal(resolveMedia(app, "![[Scenes/asset.png]]", md.path, { [before]: after }).file, old);
  assert.equal(resolveMedia(app, "![[Scenes/note.md]]", md.path).missingReason, "not-media");
  assert.equal(resolveMedia(app, "[name\\]](<Media/asset.png>)", md.path).alt, "name]");
});
test("host rules use exact hostnames; swatch colours remain readable", () => {
  assert.equal(trustedHost("example.invalid, Media.test", "media.test"), true);
  assert.equal(trustedHost("example.invalid", "cdn.example.invalid"), false);
  assert.equal(trustedHost("https://example.invalid", "example.invalid"), false);
  assert.equal(parseRatio("oops", "invalid"), "16 / 9");
  assert.equal(readableOn("#A16B54"), "#000");
});

test("the plugin description fits community directory requirements and versions match", async () => {
  const json = async (name) => JSON.parse(await readFile(new URL("../" + name, import.meta.url), "utf8"));
  const manifest = await json("manifest.json");
  const versions = await json("versions.json");
  const pkg = await json("package.json");
  const lock = await json("package-lock.json");
  assert.ok(manifest.description.length > 0 && manifest.description.length <= 250);
  assert.ok(manifest.description.endsWith("."));
  assert.ok(!manifest.description.toLowerCase().includes("obsidian"));
  assert.equal(versions[manifest.version], manifest.minAppVersion);
  assert.equal(pkg.version, manifest.version);
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[""].version, manifest.version);
});

test("masonry keeps unscaled tile heights and fills the shortest column in note order", () => {
  assert.deepEqual(placeMasonry([100, 190, 48, 70], 2, 8), {
    positions: [{ column: 0, top: 0 }, { column: 1, top: 0 }, { column: 0, top: 108 }, { column: 0, top: 164 }],
    height: 234,
  });
  assert.deepEqual(placeMasonry([100, 70], 1, 0), {
    positions: [{ column: 0, top: 0 }, { column: 0, top: 100 }],
    height: 170,
  });
  assert.deepEqual(placeMasonry([], 3, 8), { positions: [], height: 0 });
});
