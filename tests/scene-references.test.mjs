import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const built = await build({ entryPoints: ["src/core/sceneReferences.ts"], bundle: true, format: "esm", write: false });
const { makeSceneClip, parseSceneTime, sceneLink, sceneMediaBlockTargets } = await import(
  "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64")
);

test("time inputs support seconds and bounded colon notation", () => {
  assert.equal(parseSceneTime("01:24.2"), 84.2);
  assert.equal(parseSceneTime(" 00:04:08 "), 248);
  for (const input of ["", "-1", "1:80", "1:2:88", ".5", "Infinity", "999999999999"]) {
    assert.equal(parseSceneTime(input), null, input);
  }
});

test("clip holds the caption, paths and exact playback bounds", () => {
  const clip = makeSceneClip("Scene/Зал # (1).webm", "Look [left]\nthen right", 15, 28.25);
  assert.match(clip, /Look \\\[left\\\] then right/);
  assert.match(clip, /start: 15\nend: 28.25/);
  assert.deepEqual(sceneMediaBlockTargets(clip), ["Scene/Зал # (1).webm"]);
  assert.equal(sceneLink("Shots/scene one.png", "View"), "[View](<Shots/scene%20one.png>)");
});

test("only media fences are indexed, and remote entries do not resolve", () => {
  const fence = String.fromCharCode(96).repeat(3);
  const note = ["[[Not a block.png]]", fence + "text", "![[Ignored.png]]", fence,
    "~~~moodboard", "![[Shots/usable.png|Light]]", "https://example.com/image.png",
    "> caption", "columns: 4", "~~~"].join("\n");
  assert.deepEqual(sceneMediaBlockTargets(note), ["Shots/usable.png"]);
});
