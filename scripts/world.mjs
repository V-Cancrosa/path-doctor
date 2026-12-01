/**
 * Path Doctor — the Foundry side: walking world documents, checking which files still exist,
 * browsing the asset library and writing fixes (with an undo log).
 */
import { collectRefs, stripQuery, buildUpdate, mergeUpdates, replaceInHtml } from "./refs.mjs";

export const MODULE = "path-doctor";

/** World collections that can hold file paths. */
const collections = () => [game.actors, game.items, game.scenes, game.journal, game.tables, game.playlists,
  game.macros, game.cards, game.users].filter(Boolean);

const embeddedNames = doc => Object.keys(doc?.constructor?.hierarchy ?? {});

/** A document and all documents embedded in it (tokens, tiles, pages, items…); token actor deltas are left alone. */
function* walkDoc(doc) {
  if (!doc || doc.documentName === "ActorDelta") return;
  yield doc;
  for (const name of embeddedNames(doc)) {
    const v = doc[name];
    if (!v) continue;
    if (v.documentName) yield* walkDoc(v);
    else if (typeof v[Symbol.iterator] === "function") for (const d of v) yield* walkDoc(d);
  }
}

/** Every file reference in the world: [{ uuid, docType, docName, key, value, html }]. */
export function scanWorld({ onProgress } = {}) {
  const out = [];
  let n = 0;
  for (const coll of collections()) {
    for (const top of coll) {
      for (const doc of walkDoc(top)) {
        let data;
        try { data = doc.toObject(); } catch { continue; }
        const refs = collectRefs(data, { skip: embeddedNames(doc) });
        for (const r of refs) out.push({ ...r, uuid: doc.uuid, docType: doc.documentName, docName: doc.name ?? top.name ?? doc.documentName });
      }
      if (++n % 50 === 0) onProgress?.(n);
    }
  }
  return out;
}

/** URL to check for a path: absolute URLs as they are, the rest relative to this Foundry server. */
function urlOf(path) {
  const p = stripQuery(path);
  if (/^https?:\/\//i.test(p)) return p;
  const route = foundry.utils.getRoute ? foundry.utils.getRoute(p.replace(/^\/+/, "")) : `/${p.replace(/^\/+/, "")}`;
  return new URL(route, window.location.origin).href;
}

/** Does the file exist? "ok" | "missing" | "unknown" (no answer, e.g. a server that blocks the check). */
export async function checkPath(path) {
  const url = urlOf(path);
  const ask = async method => fetch(url, { method, cache: "no-store", headers: method === "GET" ? { Range: "bytes=0-0" } : {} });
  try {
    let res = await ask("HEAD");
    if (res.status === 405 || res.status === 501) res = await ask("GET");
    if (res.ok || res.status === 206 || res.status === 304) return "ok";
    if ([403, 404, 410].includes(res.status)) return "missing";
    return "unknown";
  } catch {
    return "unknown";
  }
}

/** Check many paths, a few at a time: Map<path, status>. */
export async function checkPaths(paths, { concurrency = 8, onProgress } = {}) {
  const list = [...new Set(paths)];
  const result = new Map();
  let i = 0, done = 0;
  const worker = async () => {
    while (i < list.length) {
      const p = list[i++];
      result.set(p, await checkPath(p));
      if (++done % 10 === 0 || done === list.length) onProgress?.(done, list.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return result;
}

const FP = () => foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;

/** Is this world on The Forge (assets live in the Forge Asset Library)? */
export const onForge = () => typeof globalThis.ForgeVTT !== "undefined" && !!globalThis.ForgeVTT.usingTheForge;

/** File sources the GM can index. */
export const sources = () => (onForge() ? ["forgevtt", "data"] : ["data"]);

/** All files under a folder of the asset library (breadth-first, capped). */
export async function listLibrary(source, root = "", { max = 30000, onProgress } = {}) {
  const files = [];
  const queue = [root];
  const seen = new Set();
  while (queue.length && files.length < max) {
    const dir = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let res;
    try { res = await FP().browse(source, dir); } catch (err) { console.warn(`${MODULE} | browse ${source}:${dir}`, err); continue; }
    for (const f of res.files ?? []) files.push(f);
    for (const d of res.dirs ?? []) queue.push(d);
    onProgress?.(files.length, seen.size);
  }
  return files;
}

// ---------- writing fixes ----------
const getAt = (obj, key) => key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

/**
 * Write fixes: [{ uuid, key, html, from, to }]. Fixes for one document go in one update.
 * Returns the log entry for undo: { time, changes: [the fixes that were written] }.
 */
export async function applyFixes(fixes) {
  const byDoc = new Map();
  for (const f of fixes) {
    if (!f.to || f.to === f.from) continue;
    if (!byDoc.has(f.uuid)) byDoc.set(f.uuid, []);
    byDoc.get(f.uuid).push(f);
  }
  const written = [];
  for (const [uuid, list] of byDoc) {
    const doc = fromUuidSync(uuid);
    if (!doc) continue;
    const data = doc.toObject();
    const changes = list.map(f => (f.html ? { key: f.key, transform: old => replaceInHtml(old, f.from, f.to) } : { key: f.key, value: f.to }));
    const update = mergeUpdates(data, changes);
    if (!Object.keys(update).length) continue;
    try {
      await doc.update(update, { pathDoctor: true });
      written.push(...list);
    } catch (err) {
      console.error(`${MODULE} | update ${uuid}`, err);
    }
  }
  const entry = { time: Date.now(), changes: written.map(({ uuid, key, html, from, to }) => ({ uuid, key, html, from, to })) };
  if (entry.changes.length) await pushHistory(entry);
  return entry;
}

/** Undo the last batch: only values that still are what Path Doctor wrote are restored. */
export async function undoLast() {
  const history = getHistory();
  const entry = history.pop();
  if (!entry) return null;
  const byDoc = new Map();
  for (const c of entry.changes) {
    if (!byDoc.has(c.uuid)) byDoc.set(c.uuid, []);
    byDoc.get(c.uuid).push(c);
  }
  let restored = 0;
  for (const [uuid, list] of byDoc) {
    const doc = fromUuidSync(uuid);
    if (!doc) continue;
    const data = doc.toObject();
    const changes = [];
    for (const c of list) {
      if (c.html) changes.push({ key: c.key, transform: old => replaceInHtml(old, c.to, c.from) });
      else if (getAt(data, c.key) === c.to) changes.push({ key: c.key, value: c.from });
    }
    const update = mergeUpdates(data, changes);
    if (!Object.keys(update).length) continue;
    try { await doc.update(update, { pathDoctor: true }); restored += changes.length; } catch (err) { console.error(`${MODULE} | undo ${uuid}`, err); }
  }
  await game.settings.set(MODULE, "history", history);
  return { entry, restored };
}

export const getHistory = () => {
  try { return foundry.utils.deepClone(game.settings.get(MODULE, "history") ?? []); } catch { return []; }
};

async function pushHistory(entry) {
  const h = getHistory();
  h.push(entry);
  await game.settings.set(MODULE, "history", h.slice(-10));
}

export { buildUpdate };
