/**
 * Path Doctor window (GM only): scan the world → see missing files grouped by folder → find them in the
 * asset library by name or with folder rules → preview → write the fixes (undo available).
 */
import { MODULE, scanWorld, checkPaths, listLibrary, sources, onForge, applyFixes, undoLast, getHistory } from "./world.mjs";
import { indexByName, candidatesFor, suggestFolderRules, applyRules, groupByDir, baseName } from "./refs.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const L = (key, data) => (data ? game.i18n.format(`PATHDOCTOR.${key}`, data) : game.i18n.localize(`PATHDOCTOR.${key}`));

export class PathDoctor extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: `${MODULE}-app`,
    classes: [MODULE],
    tag: "form",
    window: { title: "PATHDOCTOR.Title", icon: "fa-solid fa-stethoscope", resizable: true },
    position: { width: 820, height: 760 },
    form: { submitOnChange: false, closeOnSubmit: false },
    actions: {
      scan: PathDoctor.#onScan,
      index: PathDoctor.#onIndex,
      addRule: PathDoctor.#onAddRule,
      takeRule: PathDoctor.#onTakeRule,
      removeRule: PathDoctor.#onRemoveRule,
      apply: PathDoctor.#onApply,
      undo: PathDoctor.#onUndo
    }
  };

  static PARTS = { main: { template: `modules/${MODULE}/templates/doctor.hbs`, scrollable: [".pd-list"] } };

  static #instance = null;
  static open() {
    if (!game.user.isGM) return ui.notifications.warn(L("GMOnly"));
    this.#instance ??= new PathDoctor();
    return this.#instance.render({ force: true });
  }

  busy = "";
  scanned = false;
  total = { refs: 0, files: 0, ok: 0, unknown: 0 };
  /** [{ path, uses: [ref], status, candidates: [], fix: "", manual: false, use: true }] */
  missing = [];
  unknown = [];
  rules = [];
  library = { source: onForge() ? "forgevtt" : "data", root: "", count: 0, index: null };

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    const rows = this.missing.map((m, i) => ({
      ...m, i, name: baseName(m.path),
      usesLabel: summarizeUses(m.uses),
      options: m.candidates.slice(0, 8).map(c => ({ value: c, selected: c === m.fix })),
      noMatch: this.library.index && !m.candidates.length && !m.fix
    }));
    const groups = groupByDir(rows.map(r => ({ ...r, value: r.path }))).map(g => ({ dir: g.dir, rows: g.refs }));
    const pairs = this.missing.filter(m => m.fix).map(m => [m.path, m.fix]);
    const taken = new Set(this.rules.map(r => `${r.from}\u0000${r.to}`));
    return Object.assign(ctx, {
      busy: this.busy, scanned: this.scanned, total: this.total,
      missingCount: this.missing.length, groups, unknown: this.unknown.slice(0, 50), unknownCount: this.unknown.length,
      rules: this.rules.map((r, i) => ({ ...r, i })),
      suggestions: suggestFolderRules(pairs).filter(s => !taken.has(`${s.from}\u0000${s.to}`)).slice(0, 8).map((s, i) => ({ ...s, i })),
      sources: sources().map(s => ({ value: s, label: s === "forgevtt" ? L("SourceForge") : L("SourceData"), selected: s === this.library.source })),
      library: { ...this.library, indexed: !!this.library.index },
      fixCount: this.missing.filter(m => m.use && m.fix).length,
      canUndo: getHistory().length > 0
    });
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    el.querySelectorAll("[data-fix]").forEach(inp => inp.addEventListener("change", () => {
      const m = this.missing[Number(inp.dataset.fix)];
      if (!m) return;
      m.fix = inp.value.trim();
      m.manual = true;
      m.use = !!m.fix;
      this.render();
    }));
    el.querySelectorAll("[data-pick]").forEach(sel => sel.addEventListener("change", () => {
      const m = this.missing[Number(sel.dataset.pick)];
      if (!m) return;
      m.fix = sel.value;
      m.manual = true;
      m.use = !!m.fix;
      this.render();
    }));
    el.querySelectorAll("[data-use]").forEach(cb => cb.addEventListener("change", () => {
      const m = this.missing[Number(cb.dataset.use)];
      if (m) m.use = cb.checked;
    }));
    el.querySelector("[name=source]")?.addEventListener("change", ev => { this.library.source = ev.target.value; });
    el.querySelector("[name=root]")?.addEventListener("change", ev => { this.library.root = ev.target.value.trim(); });
  }

  #setBusy(text) {
    this.busy = text;
    const b = this.element?.querySelector(".pd-busy");
    if (b) b.textContent = text; else this.render();
  }

  /** Fill in fixes from rules, then from library candidates — never over a value the GM typed. */
  #refreshFixes() {
    for (const m of this.missing) {
      m.candidates = this.library.index ? candidatesFor(m.path, this.library.index) : [];
      if (m.manual) continue;
      m.fix = applyRules(m.path, this.rules) ?? m.candidates[0] ?? "";
      m.use = !!m.fix;
    }
  }

  static async #onScan() {
    this.#setBusy(L("Scanning"));
    try {
      const refs = scanWorld({ onProgress: n => this.#setBusy(L("ScanningDocs", { n })) });
      const paths = [...new Set(refs.map(r => r.value))];
      const status = await checkPaths(paths, { onProgress: (d, t) => this.#setBusy(L("Checking", { done: d, total: t })) });
      const byPath = new Map();
      for (const r of refs) {
        if (!byPath.has(r.value)) byPath.set(r.value, []);
        byPath.get(r.value).push(r);
      }
      const old = new Map(this.missing.map(m => [m.path, m]));
      this.missing = [];
      this.unknown = [];
      let ok = 0;
      for (const [p, uses] of byPath) {
        const s = status.get(p);
        if (s === "ok") ok++;
        else if (s === "missing") this.missing.push({ path: p, uses, status: s, candidates: [], fix: old.get(p)?.manual ? old.get(p).fix : "", manual: !!old.get(p)?.manual, use: true });
        else this.unknown.push({ path: p, uses: summarizeUses(uses) });
      }
      this.missing.sort((a, b) => a.path.localeCompare(b.path));
      this.total = { refs: refs.length, files: byPath.size, ok, unknown: this.unknown.length };
      this.scanned = true;
      this.#refreshFixes();
    } catch (err) {
      console.error(`${MODULE} | scan`, err);
      ui.notifications.error(L("ScanFailed"));
    }
    this.busy = "";
    this.render();
  }

  static async #onIndex() {
    const root = this.element.querySelector("[name=root]")?.value.trim() ?? "";
    const source = this.element.querySelector("[name=source]")?.value ?? this.library.source;
    Object.assign(this.library, { root, source });
    this.#setBusy(L("Indexing"));
    try {
      const files = await listLibrary(source, root, { onProgress: (n, d) => this.#setBusy(L("IndexingProgress", { files: n, dirs: d })) });
      this.library.index = indexByName(files);
      this.library.count = files.length;
      this.#refreshFixes();
    } catch (err) {
      console.error(`${MODULE} | index`, err);
      ui.notifications.error(L("IndexFailed"));
    }
    this.busy = "";
    this.render();
  }

  static #onAddRule() {
    const from = this.element.querySelector("[name=ruleFrom]")?.value.trim();
    const to = this.element.querySelector("[name=ruleTo]")?.value.trim() ?? "";
    if (!from) return ui.notifications.warn(L("RuleNeedsFrom"));
    this.rules.push({ from, to });
    this.#refreshFixes();
    this.render();
  }

  static #onTakeRule(_ev, target) {
    const pairs = this.missing.filter(m => m.fix).map(m => [m.path, m.fix]);
    const taken = new Set(this.rules.map(r => `${r.from}\u0000${r.to}`));
    const s = suggestFolderRules(pairs).filter(x => !taken.has(`${x.from}\u0000${x.to}`))[Number(target.dataset.i)];
    if (!s) return;
    this.rules.push({ from: s.from, to: s.to });
    this.#refreshFixes();
    this.render();
  }

  static #onRemoveRule(_ev, target) {
    this.rules.splice(Number(target.dataset.i), 1);
    this.#refreshFixes();
    this.render();
  }

  static async #onApply() {
    const chosen = this.missing.filter(m => m.use && m.fix);
    if (!chosen.length) return ui.notifications.warn(L("NothingToFix"));
    // the new paths must exist — otherwise the fix would only move the problem
    this.#setBusy(L("CheckingTargets"));
    const status = await checkPaths(chosen.map(m => m.fix));
    const bad = chosen.filter(m => status.get(m.fix) === "missing");
    const good = chosen.filter(m => status.get(m.fix) !== "missing");
    this.busy = "";
    const uses = good.reduce((n, m) => n + m.uses.length, 0);
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: L("ApplyTitle") },
      content: `<p>${L("ApplyText", { files: good.length, uses })}</p>${bad.length ? `<p class="pd-warn">${L("ApplySkipped", { n: bad.length })}</p><ul class="pd-skip">${bad.slice(0, 10).map(m => `<li>${foundry.utils.escapeHTML(m.fix)}</li>`).join("")}</ul>` : ""}<p>${L("ApplyUndo")}</p>`
    });
    if (!ok || !good.length) return this.render();
    this.#setBusy(L("Writing"));
    const fixes = good.flatMap(m => m.uses.map(r => ({ uuid: r.uuid, key: r.key, html: r.html, from: r.value, to: m.fix })));
    const entry = await applyFixes(fixes);
    ui.notifications.info(L("Applied", { n: entry.changes.length }));
    for (const m of good) m.manual = false;
    await PathDoctor.#onScan.call(this);
  }

  static async #onUndo() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: L("UndoTitle") }, content: `<p>${L("UndoText")}</p>` });
    if (!ok) return;
    this.#setBusy(L("Writing"));
    const res = await undoLast();
    ui.notifications.info(res ? L("Undone", { n: res.restored }) : L("NothingToUndo"));
    await PathDoctor.#onScan.call(this);
  }
}

/** „2× Actor: Uriel, Scene: Town” */
function summarizeUses(uses) {
  const names = new Map();
  for (const u of uses) {
    const k = `${game.i18n.localize(`DOCUMENT.${u.docType}`) || u.docType}: ${u.docName}`;
    names.set(k, (names.get(k) ?? 0) + 1);
  }
  const list = [...names.entries()].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
  return list.length > 4 ? `${list.slice(0, 4).join(", ")} … (+${list.length - 4})` : list.join(", ");
}
