// The Foundry side on a tiny fake world: scan → fix (incl. an embedded token and HTML) → undo.
import { test } from "node:test";
import assert from "node:assert/strict";

const setAt = (o, key, v) => { const p = key.split("."); let x = o; for (const k of p.slice(0, -1)) x = x[k] ??= {}; x[p.at(-1)] = v; };
const byUuid = new Map();
class Doc {
  constructor(name, data, hierarchy = {}, parent = null) {
    this.documentName = name; this.data = data; this.name = data.name; this.parent = parent;
    this.uuid = `${parent ? `${parent.uuid}.` : ""}${name}.${data._id}`;
    this.constructor = { hierarchy };
    byUuid.set(this.uuid, this);
  }
  toObject() { const o = structuredClone(this.data); for (const k of Object.keys(this.constructor.hierarchy)) o[k] = (this[k] ?? []).map(d => d.toObject()); return o; }
  async update(u) { for (const [k, v] of Object.entries(u)) setAt(this.data, k, structuredClone(v)); }
}
const settings = new Map();
globalThis.game = { settings: { get: (m, k) => settings.get(`${m}.${k}`), set: async (m, k, v) => settings.set(`${m}.${k}`, v) } };
globalThis.foundry = { utils: { deepClone: x => structuredClone(x) } };
globalThis.fromUuidSync = u => byUuid.get(u);

const actor = new Doc("Actor", { _id: "a1", name: "Uriel", img: "old/tokens/uriel.webp", system: { bio: "<p><img src=\"old/art/uriel.png\"></p>" } }, { items: {} });
actor.items = [new Doc("Item", { _id: "i1", name: "Gun", img: "icons/gun.svg" }, {}, actor)];
const scene = new Doc("Scene", { _id: "s1", name: "Town", background: { src: "old/maps/town.webp" }, levels: [{ background: { src: "old/maps/l0.webp" } }, { background: { src: "old/maps/l1.webp" } }] }, { tokens: {} });
scene.tokens = [new Doc("Token", { _id: "t1", name: "Uriel", texture: { src: "old/tokens/uriel.webp?1700" } }, {}, scene)];
game.actors = [actor]; game.scenes = [scene]; game.items = []; game.journal = []; game.tables = []; game.playlists = []; game.macros = []; game.cards = []; game.users = [];

const W = await import("../scripts/world.mjs");
const { applyRules } = await import("../scripts/refs.mjs");

test("scan finds references in documents and embedded documents", () => {
  const refs = W.scanWorld();
  const list = refs.map(r => `${r.docType}:${r.key}=${r.value}`).sort();
  assert.deepEqual(list, [
    "Actor:img=old/tokens/uriel.webp", "Actor:system.bio=old/art/uriel.png", "Item:img=icons/gun.svg",
    "Scene:background.src=old/maps/town.webp", "Scene:levels.0.background.src=old/maps/l0.webp", "Scene:levels.1.background.src=old/maps/l1.webp",
    "Token:texture.src=old/tokens/uriel.webp?1700"
  ]);
});

test("fix with folder rules, then undo", async () => {
  const rules = [{ from: "old/", to: "new/" }];
  const fixes = W.scanWorld().filter(r => r.value.startsWith("old/")).map(r => ({ uuid: r.uuid, key: r.key, html: r.html, from: r.value, to: applyRules(r.value, rules) }));
  const entry = await W.applyFixes(fixes);
  assert.equal(entry.changes.length, 6);
  assert.equal(actor.data.img, "new/tokens/uriel.webp");
  assert.equal(actor.data.system.bio, "<p><img src=\"new/art/uriel.png\"></p>");
  assert.equal(scene.data.background.src, "new/maps/town.webp");
  assert.deepEqual(scene.data.levels.map(l => l.background.src), ["new/maps/l0.webp", "new/maps/l1.webp"]);
  assert.equal(scene.tokens[0].data.texture.src, "new/tokens/uriel.webp");
  assert.equal(actor.items[0].data.img, "icons/gun.svg", "untouched");
  // the GM changes one by hand — undo leaves it alone
  actor.data.img = "hand/picked.webp";
  const res = await W.undoLast();
  assert.equal(res.restored, 5);
  assert.equal(actor.data.img, "hand/picked.webp");
  assert.equal(actor.data.system.bio, "<p><img src=\"old/art/uriel.png\"></p>");
  assert.equal(scene.tokens[0].data.texture.src, "old/tokens/uriel.webp?1700");
  assert.deepEqual(scene.data.levels.map(l => l.background.src), ["old/maps/l0.webp", "old/maps/l1.webp"]);
  assert.equal(await W.undoLast(), null);
});
