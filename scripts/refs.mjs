/**
 * Path Doctor — pure functions (no Foundry): finding file references in document data, rewriting them,
 * matching missing files with files in the asset library and building safe document updates.
 * Everything here is covered by tests/refs.test.mjs.
 */

/** File extensions treated as media/asset references. */
export const MEDIA_EXT = ["webp", "png", "jpg", "jpeg", "gif", "svg", "avif", "bmp", "tif", "tiff", "apng",
  "webm", "mp4", "m4v", "ogv", "mov", "ogg", "oga", "mp3", "wav", "flac", "m4a", "opus", "aac", "pdf"];
const EXT_RE = new RegExp(`\\.(${MEDIA_EXT.join("|")})(?:[?#][^\\s"'<>]*)?$`, "i");
/** Keys that never hold asset paths worth fixing. */
const SKIP_KEYS = new Set(["_stats", "_id", "sort", "ownership"]);

/** Does this string look like a path or URL to a media file? */
export function isMediaPath(s) {
  if (typeof s !== "string") return false;
  const v = s.trim();
  if (!v || v.length > 2048 || v !== s) return false;
  if (/^(data|blob|javascript):/i.test(v)) return false;
  if (/[\n\r<>"]/.test(v)) return false;
  return EXT_RE.test(v);
}

/** Does the string contain HTML (text fields of journals, descriptions…)? */
export const looksLikeHtml = s => typeof s === "string" && s.length > 3 && /<[a-z][\s\S]*>/i.test(s);

/** Media paths inside HTML: src="…", href="…", srcset, poster, url(…) in style attributes. */
export function htmlRefs(html) {
  const out = new Set();
  if (!looksLikeHtml(html)) return [];
  const attr = /\b(?:src|href|poster|data-src)\s*=\s*(["'])(.*?)\1/gi;
  for (const m of html.matchAll(attr)) if (isMediaPath(decodeEntities(m[2]))) out.add(decodeEntities(m[2]));
  const srcset = /\bsrcset\s*=\s*(["'])(.*?)\1/gi;
  for (const m of html.matchAll(srcset)) {
    for (const part of m[2].split(",")) {
      const p = decodeEntities(part.trim().split(/\s+/)[0] ?? "");
      if (isMediaPath(p)) out.add(p);
    }
  }
  const url = /url\(\s*(["']?)(.*?)\1\s*\)/gi;
  for (const m of html.matchAll(url)) if (isMediaPath(decodeEntities(m[2]))) out.add(decodeEntities(m[2]));
  return [...out];
}

const decodeEntities = s => String(s).replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");

/**
 * All file references in plain document data.
 * Returns [{ key: "texture.src" | "pages.0.src", value, html: false }] and for HTML fields
 * [{ key: "text.content", value: "<the media path>", html: true }] (one entry per path found in the HTML).
 * skip — keys to leave out at the top level (embedded collections walked separately).
 */
export function collectRefs(data, { skip = [] } = {}) {
  const out = [];
  const top = new Set(skip);
  const walk = (v, key, depth) => {
    if (depth > 40 || v == null) return;
    if (typeof v === "string") {
      if (isMediaPath(v)) out.push({ key, value: v, html: false });
      else for (const p of htmlRefs(v)) out.push({ key, value: p, html: true });
      return;
    }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, key ? `${key}.${i}` : String(i), depth + 1)); return; }
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (SKIP_KEYS.has(k) || (depth === 0 && top.has(k))) continue;
        walk(x, key ? `${key}.${k}` : k, depth + 1);
      }
    }
  };
  walk(data, "", 0);
  return out;
}

// ---------- paths ----------
/** Path without query/hash; "?" added by Foundry or the Tokenizer (cache busting) is not part of the file name. */
export const stripQuery = p => String(p ?? "").replace(/[?#].*$/, "");

/** Lower-case, URL-decoded file name: "Uriel%20Token.WEBP?1700" → "uriel token.webp". */
export function baseName(p) {
  const clean = stripQuery(p);
  const name = clean.slice(clean.lastIndexOf("/") + 1);
  try { return decodeURIComponent(name).toLowerCase(); } catch { return name.toLowerCase(); }
}

/** Folder part: "a/b/c.webp" → "a/b/"; "c.webp" → "". */
export function dirName(p) {
  const clean = stripQuery(p);
  const i = clean.lastIndexOf("/");
  return i < 0 ? "" : clean.slice(0, i + 1);
}

/** Index of library files by file name: Map<baseName, [path…]>. */
export function indexByName(paths) {
  const idx = new Map();
  for (const p of paths) {
    const k = baseName(p);
    if (!k) continue;
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push(p);
  }
  return idx;
}

/** Number of matching folder names counted from the end ("maps/town/" vs "campaign/maps/town/" → 2). */
function sharedTail(a, b) {
  const x = a.split("/").filter(Boolean), y = b.split("/").filter(Boolean);
  let n = 0;
  while (n < x.length && n < y.length && x[x.length - 1 - n].toLowerCase() === y[y.length - 1 - n].toLowerCase()) n++;
  return n;
}

/**
 * Candidates for a missing file: library files with the same name, best first
 * (most folders in common with the old path, then the shortest path).
 */
export function candidatesFor(missing, index) {
  const list = index.get(baseName(missing)) ?? [];
  const old = dirName(missing);
  return [...list].sort((a, b) => sharedTail(dirName(b), old) - sharedTail(dirName(a), old) || a.length - b.length || a.localeCompare(b));
}

/**
 * Folder rules suggested by fixed pairs: if "old/maps/a.webp" → "new/maps/a.webp", then "old/maps/" → "new/maps/".
 * pairs: [[oldPath, newPath]]; returns [{ from, to, count }] sorted by count.
 */
export function suggestFolderRules(pairs) {
  const rules = new Map();
  for (const [o, n] of pairs) {
    if (baseName(o) !== baseName(n)) continue;
    const from = dirName(o), to = dirName(n);
    if (!from || from === to) continue;
    const k = `${from}\u0000${to}`;
    rules.set(k, { from, to, count: (rules.get(k)?.count ?? 0) + 1 });
  }
  return [...rules.values()].sort((a, b) => b.count - a.count || a.from.localeCompare(b.from));
}

/**
 * Apply folder rules to a path: the longest matching "from" prefix wins. The query part ("?1700") is dropped
 * (it was only a cache buster). Returns the new path or null when no rule matches.
 */
export function applyRules(path, rules) {
  const clean = stripQuery(path);
  let best = null;
  for (const r of rules ?? []) {
    if (!r?.from || !clean.startsWith(r.from)) continue;
    if (!best || r.from.length > best.from.length) best = r;
  }
  return best ? best.to + clean.slice(best.from.length) : null;
}

/** Replace one path with another inside HTML (also the &amp; and URL-encoded spellings). */
export function replaceInHtml(html, from, to) {
  if (typeof html !== "string" || !from || from === to) return html;
  const amp = s => s.replace(/&/g, "&amp;");
  const enc = s => { try { return encodeURI(s); } catch { return s; } };
  const pairs = new Map([[from, to], [amp(from), amp(to)], [enc(from), enc(to)]]);
  let out = html;
  for (const [a, b] of pairs) if (a) out = out.split(a).join(b);
  return out;
}

// ---------- updates ----------
const getAt = (obj, parts) => parts.reduce((o, k) => (o == null ? undefined : o[k]), obj);

/**
 * A Foundry update object that sets `key` (dot path, may go through arrays) to `value` in `data`.
 * Arrays cannot be updated by index, so the whole first array on the way is copied and replaced:
 *   ("texture.src", "x") → { "texture.src": "x" }; ("levels.0.background.src", "x") → { levels: [ …copy with change… ] }.
 * transform(old) instead of value: for HTML fields (replace one path inside the text).
 */
export function buildUpdate(data, key, value, transform = null) {
  const parts = key.split(".");
  const arrAt = parts.findIndex((p, i) => Array.isArray(getAt(data, parts.slice(0, i + 1))) && i < parts.length - 1);
  const next = old => (transform ? transform(old) : value);
  if (arrAt < 0) return { [key]: next(getAt(data, parts)) };
  const head = parts.slice(0, arrAt + 1);
  const copy = structuredClone(getAt(data, head));
  const rest = parts.slice(arrAt + 1);
  const parent = rest.length > 1 ? getAt(copy, rest.slice(0, -1)) : copy;
  if (parent == null) return null;
  parent[rest.at(-1)] = next(parent[rest.at(-1)]);
  return { [head.join(".")]: copy };
}

/** Merge several update objects for one document (later ones win, array copies are re-applied on top). */
export function mergeUpdates(data, changes) {
  // apply changes one by one on a working copy so several fixes inside the same array all survive
  const work = structuredClone(data);
  const out = {};
  for (const c of changes) {
    const u = buildUpdate(work, c.key, c.value, c.transform ?? null);
    if (!u) continue;
    for (const [k, v] of Object.entries(u)) {
      out[k] = v;
      const parts = k.split(".");
      const parent = parts.length > 1 ? getAt(work, parts.slice(0, -1)) : work;
      if (parent) parent[parts.at(-1)] = structuredClone(v);
    }
  }
  return out;
}

/** Group references by folder for the report: [{ dir, refs: [...] }] sorted by folder. */
export function groupByDir(refs) {
  const m = new Map();
  for (const r of refs) {
    const d = dirName(r.value) || "/";
    if (!m.has(d)) m.set(d, []);
    m.get(d).push(r);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dir, list]) => ({ dir, refs: list }));
}
