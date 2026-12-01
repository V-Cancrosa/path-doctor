import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isMediaPath, htmlRefs, collectRefs, baseName, dirName, indexByName, candidatesFor, suggestFolderRules,
  applyRules, replaceInHtml, buildUpdate, mergeUpdates, groupByDir, stripQuery
} from "../scripts/refs.mjs";

test("media paths", () => {
  for (const p of ["tokens/uriel.webp", "https://assets.forge-vtt.com/abc/maps/town.jpg", "a b/c.PNG?1700", "music/x.ogg", "worlds/w/handout.pdf"]) assert.ok(isMediaPath(p), p);
  for (const p of ["", "hello", "data:image/png;base64,xx", "<img src='a.png'>", " a.png", "notes.txt", 42, null]) assert.ok(!isMediaPath(p), String(p));
});

test("paths inside HTML", () => {
  const html = `<p>See <img src="maps/a.webp"> and <a href="docs/b.pdf">b</a></p><div style="background: url('bg/c.jpg')"></div><img srcset="x/1.png 1x, x/2.png 2x"><video poster="v/p.webp"></video><a href="https://example.com">site</a>`;
  assert.deepEqual(htmlRefs(html).sort(), ["bg/c.jpg", "docs/b.pdf", "maps/a.webp", "v/p.webp", "x/1.png", "x/2.png"]);
  assert.deepEqual(htmlRefs("plain text a.png"), []);
});

test("collect references from document data", () => {
  const data = {
    name: "Uriel", img: "tokens/uriel.webp", _stats: { coreVersion: "14" },
    prototypeToken: { texture: { src: "tokens/uriel-token.webp?1700" } },
    system: { notes: "<p><img src=\"art/cm.png\"></p>", cutieMark: "marks/uriel.svg" },
    items: [{ img: "should/skip.png" }],
    levels: [{ background: { src: "maps/l0.webp" } }]
  };
  const refs = collectRefs(data, { skip: ["items"] });
  assert.deepEqual(refs.map(r => `${r.key}=${r.value}${r.html ? " (html)" : ""}`).sort(), [
    "img=tokens/uriel.webp", "levels.0.background.src=maps/l0.webp", "prototypeToken.texture.src=tokens/uriel-token.webp?1700",
    "system.cutieMark=marks/uriel.svg", "system.notes=art/cm.png (html)"
  ]);
});

test("names and folders", () => {
  assert.equal(baseName("a/Uriel%20Token.WEBP?1700"), "uriel token.webp");
  assert.equal(dirName("a/b/c.webp?x"), "a/b/");
  assert.equal(dirName("c.webp"), "");
  assert.equal(stripQuery("a.png?1#x"), "a.png");
});

test("candidates prefer the most similar folder", () => {
  const idx = indexByName(["other/town.webp", "campaign/maps/town.webp", "x/y/z/town.webp", "maps/house.webp"]);
  assert.deepEqual(candidatesFor("old/maps/town.webp", idx), ["campaign/maps/town.webp", "other/town.webp", "x/y/z/town.webp"]);
  assert.deepEqual(candidatesFor("old/none.webp", idx), []);
});

test("folder rules from fixed pairs", () => {
  const rules = suggestFolderRules([["old/maps/a.webp", "new/maps/a.webp"], ["old/maps/b.webp", "new/maps/b.webp"], ["t/x.png", "t/x.png"], ["q/a.png", "w/b.png"]]);
  assert.deepEqual(rules, [{ from: "old/maps/", to: "new/maps/", count: 2 }]);
  assert.equal(applyRules("old/maps/sub/c.webp?99", rules), "new/maps/sub/c.webp");
  assert.equal(applyRules("other/c.webp", rules), null);
  // the longest prefix wins
  assert.equal(applyRules("a/b/c.png", [{ from: "a/", to: "x/" }, { from: "a/b/", to: "y/" }]), "y/c.png");
});

test("replace a path inside HTML", () => {
  const html = `<img src="maps/a b.webp"><img src="maps/a%20b.webp"><a href="q.pdf?x=1&amp;y=2">`;
  assert.equal(replaceInHtml(html, "maps/a b.webp", "new/a b.webp"), `<img src="new/a b.webp"><img src="new/a%20b.webp"><a href="q.pdf?x=1&amp;y=2">`);
  assert.equal(replaceInHtml(html, "q.pdf?x=1&y=2", "r.pdf"), `<img src="maps/a b.webp"><img src="maps/a%20b.webp"><a href="r.pdf">`);
});

test("updates: plain keys and arrays", () => {
  const data = { img: "a.png", texture: { src: "b.png" }, levels: [{ bg: { src: "l0.png" } }, { bg: { src: "l1.png" } }], text: { content: "<img src=\"x.png\">" } };
  assert.deepEqual(buildUpdate(data, "texture.src", "n.png"), { "texture.src": "n.png" });
  assert.deepEqual(buildUpdate(data, "levels.1.bg.src", "n1.png"), { levels: [{ bg: { src: "l0.png" } }, { bg: { src: "n1.png" } }] });
  assert.equal(data.levels[1].bg.src, "l1.png", "original untouched");
  assert.deepEqual(buildUpdate(data, "text.content", null, old => replaceInHtml(old, "x.png", "y.png")), { "text.content": "<img src=\"y.png\">" });
  const merged = mergeUpdates(data, [{ key: "levels.0.bg.src", value: "a0.png" }, { key: "levels.1.bg.src", value: "a1.png" }, { key: "img", value: "i.png" }]);
  assert.deepEqual(merged, { levels: [{ bg: { src: "a0.png" } }, { bg: { src: "a1.png" } }], img: "i.png" });
});

test("group by folder", () => {
  const g = groupByDir([{ value: "b/1.png" }, { value: "a/2.png" }, { value: "b/3.png" }, { value: "x.png" }]);
  assert.deepEqual(g.map(x => [x.dir, x.refs.length]), [["/", 1], ["a/", 1], ["b/", 2]]);
});
