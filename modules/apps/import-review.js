/**
 * Review Updates (5.0.3): the GM's approval step after an OggDude import.
 *
 * Opens on its own once an import finishes (unless unticked in the importer), from the importer's
 * Review Copies button, or with `game.ffg.ImportReview.open()`. Five lists:
 *   - replaced entries (6.0.8): Items directory copies of a specialization (or power, or signature ability)
 *     the data set has replaced with a new entry. Ticked rows are deleted and the new one takes their place;
 *   - out-of-date copies: copies in the Items directory and on each character, NPC and vehicle that still
 *     hold what an earlier version of their compendium entry held. Ticked by default; each row names what
 *     changes (rename, wording, connections and costs, modifiers, stats), what customized fields it keeps,
 *     and any bought tree box that now holds a different talent;
 *   - copies that differ with no earlier version recorded (customized, or copied before 5.0.3): unticked;
 *   - entries the last import added: keep, copy to the Items directory, or delete (later imports then
 *     leave a deleted entry out). New talents, specializations, signature abilities and Force powers are
 *     set to be copied where the Items directory holds the rest of them, into the same folder;
 *   - entries left out because they were deleted, which can be forgotten so the next import adds them back.
 *
 * Nothing changes until Apply. The comparing, updating and checking is done by helpers/copy-sync.js; this
 * window only lists and collects the choices. Large lists are drawn a group at a time, when opened.
 */
import { escapeHTML, loc } from "../helpers/html.js";
import {
  FIELD_GROUPS,
  applyCopyUpdates,
  copyAddedToWorld,
  declineAdded,
  deleteAddedEntries,
  forgetDeleted,
  lastImportRun,
  readLedger,
  replaceCopies,
  scanCopies,
} from "../helpers/copy-sync.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

const L = "SWFFG.ImportReview";
const GROUP_LABEL = {
  name: `${L}.Change.Rename`,
  wording: `${L}.Change.Wording`,
  layout: `${L}.Change.Layout`,
  modifiers: `${L}.Change.Modifiers`,
  stats: `${L}.Change.Stats`,
};
const BOX_PART_LABEL = {
  wording: `${L}.Field.BoxWording`,
  layout: `${L}.Field.BoxLayout`,
  mods: `${L}.Field.BoxModifiers`,
};
const ADDED_ACTIONS = ["keep", "copy", "delete"];
/** Sections whose groups start open (the others open on a click). */
const OPEN_SECTIONS = new Set(["replaced", "updates", "added"]);

export default class ImportReview extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this._scan = null;
    this._busy = false;
    this._status = "";
    this._report = null;
    this._ledger = [];
    this._sel = ImportReview.emptySelection();
    /** group keys whose rows have been drawn */
    this._drawn = new Set();
  }

  static instance = null;

  static DEFAULT_OPTIONS = {
    id: "ffg-import-review",
    classes: ["starwarsffg", "ffg-import-review"],
    tag: "div",
    window: { title: `${L}.Title`, icon: "fa-solid fa-list-check", resizable: true },
    position: { width: 860, height: 760 },
  };

  static emptySelection() {
    // `fields`: per row, the changes picked by hand (absent = the defaults, see _defaultChoices)
    return { replaced: new Set(), updates: new Set(), fields: new Map(), differs: new Set(), added: new Map(), forget: new Set() };
  }

  /** Macro entry point: `game.ffg.ImportReview.open()`. GM only. */
  static open() {
    if (!game.user?.isGM) {
      ui.notifications.warn(game.i18n.localize(`${L}.Errors.NotGM`));
      return null;
    }
    if (!this.instance) {
      const height = Math.min(this.DEFAULT_OPTIONS.position.height, Math.max(420, window.innerHeight - 80));
      this.instance = new this({ position: { height } });
    }
    this.instance.render({ force: true });
    this.instance.rescan();
    return this.instance;
  }

  /** @override */
  async close(options) {
    ImportReview.instance = null;
    return super.close(options);
  }

  /* -------------------------------------------- */
  /*  Data                                        */
  /* -------------------------------------------- */

  /** Compare every copy again, and reset the choices to their defaults. */
  async rescan() {
    if (this._busy) return;
    this._busy = true;
    this._scan = null;
    this._drawn.clear();
    this._setStatus(loc(`${L}.Scanning`));
    this._paint("head", "content", "footer");
    try {
      const scan = await scanCopies({
        onProgress: ({ stage, done, total, label }) => {
          if (stage === "sources") this._setStatus(loc(`${L}.ScanningSources`, { done, total, label: label ?? "" }));
          else if (stage === "copies") this._setStatus(loc(`${L}.ScanningCopies`, { done, total }));
        },
      });
      this._scan = scan;
      this._ledger = Object.entries(readLedger()).flatMap(([pack, entries]) =>
        Object.entries(entries ?? {}).map(([importId, name]) => ({ pack, importId, name, key: `${pack}|${importId}` })));
      const sel = ImportReview.emptySelection();
      for (const row of scan.rows) {
        if (row.outdated.length && this._defaultChoices("updates", row).size) sel.updates.add(row.uuid);
      }
      for (const row of scan.replaced) {
        if (!row.awaitsCareers) sel.replaced.add(row.uuid);
      }
      for (const row of scan.added) sel.added.set(row.uuid, row.suggested ? "copy" : "keep");
      this._sel = sel;
      this._setStatus("");
    } catch (err) {
      CONFIG.logger?.error?.("Import review: the scan failed", err);
      this._setStatus(loc(`${L}.Errors.Scan`, { error: err.message ?? String(err) }));
    } finally {
      this._busy = false;
      this._paint("head", "content", "footer");
    }
  }

  get updateRows() {
    return this._scan?.rows.filter((row) => row.outdated.length) ?? [];
  }

  get differRows() {
    return this._scan?.rows.filter((row) => !row.outdated.length) ?? [];
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _renderHTML() {
    const root = document.createElement("div");
    root.className = "ffg-review-body";
    root.innerHTML = `
      <header class="ffg-review-head" data-section="head"></header>
      <div class="ffg-review-content" data-section="content"></div>
      <footer class="ffg-review-footer" data-section="footer"></footer>`;
    this._root = root;
    this._paint("head", "content", "footer");
    return root;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this._root;
    if (root && !root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("click", (event) => this._onClick(event));
      root.addEventListener("change", (event) => this._onChange(event));
      root.addEventListener("toggle", (event) => this._onToggle(event), true);
    }
  }

  _setStatus(text) {
    this._status = text;
    const element = this._root?.querySelector("[data-status]");
    if (element) element.innerHTML = text;
  }

  _paint(...sections) {
    const root = this._root;
    if (!root) return;
    for (const section of sections) {
      const element = root.querySelector(`[data-section="${section}"]`);
      if (!element) continue;
      if (section === "head") element.innerHTML = this._headHTML();
      else if (section === "content") element.innerHTML = this._contentHTML();
      else if (section === "footer") element.innerHTML = this._footerHTML();
    }
    if (sections.includes("content")) {
      // Draw the groups that start open; show partly ticked groups as such.
      for (const details of root.querySelectorAll("details.ffg-review-group[open]")) this._drawGroup(details);
      for (const box of root.querySelectorAll("summary input[data-partial]")) box.indeterminate = true;
    }
  }

  _headHTML() {
    const run = lastImportRun();
    const parts = [];
    if (run?.id) {
      const date = new Date(run.at).toLocaleString();
      parts.push(`<p>${loc(`${L}.Head.LastRun`, { date, ...run.counts })}</p>`);
      if (run.counts?.qualitiesKept) {
        parts.push(`<p class="ffg-review-warn">${loc(`${L}.QualitiesKept`, { count: run.counts.qualitiesKept })}</p>`);
      }
    } else {
      parts.push(`<p>${loc(`${L}.Head.NoRun`)}</p>`);
    }
    if (this._scan) parts.push(`<p class="ffg-review-dim">${loc(`${L}.Head.Stats`, this._scan.stats)}</p>`);
    if (this._report) parts.push(this._reportHTML());
    return `<div class="ffg-review-head-text">${parts.join("")}</div>
      <button type="button" data-review="rescan" ${this._busy ? "disabled" : ""}><i class="fa-solid fa-rotate"></i> ${loc(`${L}.Rescan`)}</button>`;
  }

  _reportHTML() {
    const report = this._report;
    let html = `<p class="ffg-review-report">${loc(`${L}.Report.Done`, report)}</p>`;
    if (report.failed?.length) {
      html += `<div class="ffg-review-failed"><p>${loc(`${L}.Report.Failed`, { count: report.failed.length })}</p><ul>`;
      for (const fail of report.failed.slice(0, 50)) {
        html += `<li><a data-review="open" data-uuid="${escapeHTML(fail.uuid)}">${escapeHTML(fail.name)}</a>: ${escapeHTML(fail.reason)}</li>`;
      }
      html += `</ul>`;
      if (report.failed.some((fail) => fail.request)) {
        html += `<button type="button" data-review="retry"><i class="fa-solid fa-rotate-right"></i> ${loc(`${L}.Report.Retry`)}</button>`;
      }
      html += `</div>`;
    }
    return html;
  }

  _contentHTML() {
    if (!this._scan) return `<p class="ffg-review-status" data-status>${this._status}</p>`;
    const updates = this.updateRows;
    const differs = this.differRows;
    const added = this._scan.added;
    const replaced = this._scan.replaced;
    return [
      replaced.length ? this._sectionHTML("replaced", replaced.length, `${L}.Section.Replaced`, `${L}.Section.ReplacedHint`, this._replacedHTML(replaced)) : "",
      this._sectionHTML("updates", updates.length, `${L}.Section.Updates`, `${L}.Section.UpdatesHint`, this._groupsHTML("updates", updates)),
      this._sectionHTML("added", added.length, `${L}.Section.Added`, `${L}.Section.AddedHint`, this._addedGroupsHTML(added)),
      this._sectionHTML("differs", differs.length, `${L}.Section.Differs`, `${L}.Section.DiffersHint`, this._groupsHTML("differs", differs)),
      this._sectionHTML("ledger", this._ledger.length, `${L}.Section.Ledger`, `${L}.Section.LedgerHint`, this._ledgerHTML()),
    ].join("");
  }

  _sectionHTML(kind, count, title, hint, body) {
    const open = count && OPEN_SECTIONS.has(kind) ? "open" : "";
    const selectable = ["replaced", "updates", "differs", "ledger"].includes(kind) && count;
    const tools = selectable
      ? `<span class="ffg-review-tools">
          <a data-review="select-all" data-kind="${kind}">${loc(`${L}.SelectAll`)}</a>
          <a data-review="select-none" data-kind="${kind}">${loc(`${L}.SelectNone`)}</a>
        </span>`
      : "";
    return `<details class="ffg-review-section" data-kind="${kind}" ${open}>
      <summary><span class="ffg-review-title">${loc(title)}</span> <span class="ffg-review-count">${count}</span>${tools}</summary>
      <p class="ffg-review-hint">${loc(hint)}</p>
      ${count ? body : `<p class="ffg-review-dim">${loc(`${L}.Empty`)}</p>`}
    </details>`;
  }

  /** Rows grouped by where the copy lives: the Items directory, then each actor. */
  _groupsOf(rows) {
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.groupKey)) {
        groups.set(row.groupKey, { key: row.groupKey, label: row.groupLabel, type: row.groupType, order: row.groupOrder, rows: [] });
      }
      groups.get(row.groupKey).rows.push(row);
    }
    return [...groups.values()].sort((a, b) => (a.order - b.order) || String(a.label ?? "").localeCompare(String(b.label ?? "")));
  }

  _groupsHTML(kind, rows) {
    const set = kind === "updates" ? this._sel.updates : this._sel.differs;
    return this._groupsOf(rows).map((group) => {
      const ticked = group.rows.filter((row) => set.has(row.uuid)).length;
      const label = group.key === "world" ? loc(`${L}.Group.World`) : escapeHTML(group.label);
      const typeLabel = group.key === "world" ? "" : `<span class="ffg-review-dim">${escapeHTML(game.i18n.localize(CONFIG.Actor.typeLabels?.[group.type] ?? group.type))}</span>`;
      const open = OPEN_SECTIONS.has(kind) ? "open" : "";
      const state = ticked === 0 ? "" : (ticked === group.rows.length ? "checked" : "data-partial=\"1\"");
      return `<details class="ffg-review-group" data-kind="${kind}" data-group="${escapeHTML(group.key)}" ${open}>
        <summary>
          <input type="checkbox" data-review="group" data-kind="${kind}" data-group="${escapeHTML(group.key)}" ${state} />
          <span class="ffg-review-group-name">${label}</span> ${typeLabel}
          <span class="ffg-review-count" data-count="${escapeHTML(group.key)}">${ticked}/${group.rows.length}</span>
        </summary>
        <div class="ffg-review-rows" data-rows></div>
      </details>`;
    }).join("");
  }

  /** Draw a group's rows the first time it is opened. */
  _drawGroup(details) {
    const key = details.dataset.group;
    const kind = details.dataset.kind;
    const drawnKey = `${kind}|${key}`;
    if (this._drawn.has(drawnKey)) return;
    const container = details.querySelector("[data-rows]");
    if (!container) return;
    this._drawn.add(drawnKey);
    if (kind === "added") {
      const rows = this._scan.added.filter((row) => row.pack === key);
      container.innerHTML = rows.map((row) => this._addedRowHTML(row)).join("");
    } else if (kind === "ledger") {
      container.innerHTML = this._ledger.filter((entry) => entry.pack === key).map((entry) => this._ledgerRowHTML(entry)).join("");
    } else {
      const rows = (kind === "updates" ? this.updateRows : this.differRows).filter((row) => row.groupKey === key);
      container.innerHTML = rows.map((row) => this._rowHTML(kind, row)).join("");
    }
    // a group checkbox that is partly ticked
    const box = details.querySelector("summary input[data-partial]");
    if (box) box.indeterminate = true;
  }

  _fieldLabel(entry) {
    if (entry.box) return loc(BOX_PART_LABEL[entry.part] ?? `${L}.Field.BoxWording`, { box: entry.boxName });
    const key = `${L}.Field.${entry.id.charAt(0).toUpperCase()}${entry.id.slice(1)}`;
    return game.i18n.has(key) ? loc(key) : escapeHTML(entry.id);
  }

  /**
   * What can be picked on a row: one choice per field, except that a tree box's text, connections
   * and modifiers go together (a box that now holds another talent takes all of them or none), and
   * so do a species' abilities and the choices that name them.
   * `custom` marks a field that was changed on the copy.
   */
  _choices(kind, row) {
    const choices = new Map();
    const keyOf = (entry) => (entry.box ? `box:${entry.box}` : entry.with ?? entry.id);
    const add = (entry, custom) => {
      const key = keyOf(entry);
      if (!choices.has(key)) {
        const label = entry.box
          ? escapeHTML(entry.boxName ?? entry.box)
          : (entry.id === "name" && row.rename ? `${loc(GROUP_LABEL.name)}: ${escapeHTML(row.rename)}` : this._fieldLabel({ ...entry, id: key }));
        choices.set(key, { key, label, group: entry.group, ids: [], parts: [], custom });
      }
      const choice = choices.get(key);
      // a box whose talent changed takes the new talent's modifiers whatever it had
      if (entry.lost && !entry.forced) choice.lost = [...(choice.lost ?? []), ...entry.lost];
      if (entry.doubled) choice.doubled = [...(choice.doubled ?? []), ...entry.doubled];
      if (entry.another) choice.another = true;
      choice.ids.push(entry.id);
      if (entry.box) choice.parts.push(this._fieldLabel(entry));
    };
    if (kind === "updates") {
      for (const entry of row.outdated) add(entry, false);
      for (const entry of row.custom) add(entry, !choices.has(keyOf(entry)));
    } else {
      for (const entry of row.custom) add(entry, false);
    }
    const order = (choice) => FIELD_GROUPS.indexOf(choice.group);
    return [...choices.values()].sort((a, b) => order(a) - order(b));
  }

  /**
   * The changes a row applies unless picked by hand: the out-of-date ones, or on a differing copy, all but
   * those that would take working modifiers off it. Never what the copy already has in another form (`doubled`), nor
   * an entry that has become a different one (`another`). A copy that is an item of its own: nothing of it is picked.
   */
  _defaultChoices(kind, row) {
    if (this._ownItem(kind, row)) return new Set();
    return new Set(this._choices(kind, row)
      .filter((choice) => !choice.custom && !choice.lost && !choice.doubled && !choice.another)
      .map((choice) => choice.key));
  }

  /**
   * A copy somebody gave a name of its own is most likely another item built on this one (a Power Zweihänder made from
   * a powersword). One the import left out of date may only be a character's renamed blaster, which still wants its
   * fixes: that one also needs a text of its own (Hologoggles without a skill).
   */
  _ownItem(kind, row) {
    const own = (id) => row.custom.some((entry) => entry.id === id);
    return own("name") && (kind !== "updates" || own("description"));
  }

  _picked(kind, row) {
    return this._sel.fields.get(row.uuid) ?? this._defaultChoices(kind, row);
  }

  _choiceHTML(kind, row, choice, picked) {
    const on = picked.has(choice.key);
    const hint = loc(on ? `${L}.Choice.On` : `${L}.Choice.Off`, { group: loc(GROUP_LABEL[choice.group]) })
      + (choice.parts.length ? ` (${choice.parts.join(", ")})` : "");
    return `<button type="button" class="ffg-review-chip ffg-review-chip-${choice.group} ${on ? "is-on" : "is-off"}" data-review="field"
      data-kind="${kind}" data-uuid="${escapeHTML(row.uuid)}" data-choice="${escapeHTML(choice.key)}" aria-pressed="${on}"
      data-tooltip="${escapeHTML(hint)}">${on ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-regular fa-square"></i>'} ${choice.label}</button>`;
  }

  _rowHTML(kind, row) {
    const set = kind === "updates" ? this._sel.updates : this._sel.differs;
    const choices = this._choices(kind, row);
    const picked = this._picked(kind, row);
    const chips = choices.filter((choice) => !choice.custom).map((choice) => this._choiceHTML(kind, row, choice, picked)).join("");
    const notes = [];
    const customs = choices.filter((choice) => choice.custom);
    if (customs.length) {
      notes.push(`<div class="ffg-review-override"><span>${loc(`${L}.Override`)}</span> ${customs.map((choice) => this._choiceHTML(kind, row, choice, picked)).join("")}</div>`);
    }
    if (this._ownItem(kind, row)) {
      notes.push(`<span class="ffg-review-note ffg-review-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.OwnName`, { name: escapeHTML(row.sourceName) })}</span>`);
    }
    for (const choice of choices.filter((entry) => entry.lost)) {
      notes.push(`<span class="ffg-review-note ffg-review-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.LosesModifiers`, { field: choice.label, list: escapeHTML([...new Set(choice.lost)].join(", ")) })}</span>`);
    }
    for (const choice of choices.filter((entry) => entry.doubled)) {
      notes.push(`<span class="ffg-review-note ffg-review-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.Doubled`, { field: choice.label, list: escapeHTML([...new Set(choice.doubled)].join(", ")) })}</span>`);
    }
    if (choices.some((entry) => entry.another)) {
      notes.push(`<span class="ffg-review-note ffg-review-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.Another`, { name: escapeHTML(row.sourceName) })}</span>`);
    }
    for (const change of row.boxChanges ?? []) {
      // A bought box that now holds a different talent changes what the character has: flag it.
      const warn = change.learned && !change.renamed;
      const key = change.renamed ? `${L}.BoxRenamed` : (change.learned ? `${L}.BoughtChange` : `${L}.BoxChange`);
      notes.push(`<span class="ffg-review-note ${warn ? "ffg-review-warn" : ""}">${warn ? '<i class="fa-solid fa-triangle-exclamation"></i> ' : ""}${loc(key, { from: change.from, to: change.to })}</span>`);
    }
    if ([...row.outdated, ...row.custom].some((entry) => entry.replacedText)) notes.push(`<span class="ffg-review-note">${loc(`${L}.ReplacedText`)}</span>`);
    if (row.via === "name") notes.push(`<span class="ffg-review-note ffg-review-dim">${loc(`${L}.ViaName`)}</span>`);
    return `<div class="ffg-review-row" data-uuid="${escapeHTML(row.uuid)}">
      <input type="checkbox" data-review="row" data-kind="${kind}" data-uuid="${escapeHTML(row.uuid)}" ${set.has(row.uuid) ? "checked" : ""} />
      <img src="${escapeHTML(row.img)}" alt="" />
      <a class="ffg-review-name" data-review="open" data-uuid="${escapeHTML(row.uuid)}" data-tooltip="${loc(`${L}.Link.CopyHint`)}">${escapeHTML(row.name)}</a>
      ${row.sourceUuid ? `<a class="ffg-review-source" data-review="open-source" data-uuid="${escapeHTML(row.sourceUuid)}" data-tooltip="${loc(`${L}.Link.SourceHint`)}"><i class="fa-solid fa-book"></i> ${loc(`${L}.Link.Source`)}</a>` : ""}
      <span class="ffg-review-chips">${chips}</span>
      ${notes.length ? `<div class="ffg-review-notes">${notes.join("")}</div>` : ""}
    </div>`;
  }

  _replacedHTML(rows) {
    return `<div class="ffg-review-rows">${rows.map((row) => {
      const notes = [];
      if (row.awaitsCareers) notes.push(`<span class="ffg-review-note ffg-review-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.Replaced.AwaitsCareers`)}</span>`);
      if (row.differs.length) {
        const fields = [...new Set(row.differs.map((entry) => this._fieldLabel(entry)))].join(", ");
        notes.push(`<span class="ffg-review-note ffg-review-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.Replaced.Differs`, { fields })}</span>`);
      }
      if (row.byInWorld) notes.push(`<span class="ffg-review-note ffg-review-dim">${loc(`${L}.Replaced.InWorld`)}</span>`);
      else if (row.folder) notes.push(`<span class="ffg-review-note ffg-review-dim">${loc(`${L}.GoesTo`, { folder: escapeHTML(row.folder) })}</span>`);
      if (row.holders.length) notes.push(`<span class="ffg-review-note">${loc(`${L}.Replaced.Holders`, { names: escapeHTML(row.holders.join(", ")) })}</span>`);
      return `<div class="ffg-review-row" data-uuid="${escapeHTML(row.uuid)}">
        <input type="checkbox" data-review="row" data-kind="replaced" data-uuid="${escapeHTML(row.uuid)}" ${this._sel.replaced.has(row.uuid) ? "checked" : ""} />
        <img src="${escapeHTML(row.img)}" alt="" />
        <a class="ffg-review-name" data-review="open" data-uuid="${escapeHTML(row.uuid)}" data-tooltip="${loc(`${L}.Link.OldHint`)}">${escapeHTML(row.name)}</a>
        <i class="fa-solid fa-arrow-right"></i>
        <a class="ffg-review-name" data-review="open-source" data-uuid="${escapeHTML(row.byUuid)}" data-tooltip="${loc(`${L}.Link.AddedHint`)}">${escapeHTML(row.byName)}</a>
        ${notes.length ? `<div class="ffg-review-notes">${notes.join("")}</div>` : ""}
      </div>`;
    }).join("")}</div>`;
  }

  _addedGroupsHTML(added) {
    const packs = new Map();
    for (const row of added) {
      if (!packs.has(row.pack)) packs.set(row.pack, { pack: row.pack, label: row.packLabel, count: 0 });
      packs.get(row.pack).count += 1;
    }
    return [...packs.values()].map((group) => `<details class="ffg-review-group" data-kind="added" data-group="${escapeHTML(group.pack)}" open>
        <summary>
          <span class="ffg-review-group-name">${escapeHTML(group.label)}</span>
          <span class="ffg-review-count">${group.count}</span>
          <span class="ffg-review-tools">
            ${ADDED_ACTIONS.map((action) => `<a data-review="added-all" data-pack="${escapeHTML(group.pack)}" data-action-value="${action}">${loc(`${L}.Added.All.${action}`)}</a>`).join("")}
          </span>
        </summary>
        <div class="ffg-review-rows" data-rows></div>
      </details>`).join("");
  }

  _addedRowHTML(row) {
    const choice = this._sel.added.get(row.uuid) ?? "keep";
    const options = ADDED_ACTIONS.map((action) => `<option value="${action}" ${choice === action ? "selected" : ""}>${loc(`${L}.Added.${action}`)}</option>`).join("");
    return `<div class="ffg-review-row" data-uuid="${escapeHTML(row.uuid)}">
      <img src="${escapeHTML(row.img)}" alt="" />
      <a class="ffg-review-name" data-review="open-source" data-uuid="${escapeHTML(row.uuid)}" data-tooltip="${loc(`${L}.Link.AddedHint`)}">${escapeHTML(row.name)}</a>
      ${row.inWorld ? `<span class="ffg-review-note ffg-review-dim">${loc(`${L}.Added.InWorld`)}</span>` : ""}
      ${row.unlisted && !row.inWorld ? `<span class="ffg-review-note ffg-review-dim">${loc(`${L}.Added.Unlisted`)}</span>` : ""}
      ${choice === "copy" && row.home ? `<span class="ffg-review-note ffg-review-dim">${loc(`${L}.GoesTo`, { folder: escapeHTML(row.home.path) })}</span>` : ""}
      <select data-review="added" data-uuid="${escapeHTML(row.uuid)}">${options}</select>
    </div>`;
  }

  _ledgerHTML() {
    const packs = new Map();
    for (const entry of this._ledger) {
      if (!packs.has(entry.pack)) packs.set(entry.pack, 0);
      packs.set(entry.pack, packs.get(entry.pack) + 1);
    }
    const groups = [...packs.entries()].map(([pack, count]) => {
      const label = game.packs.get(pack)?.metadata?.label ?? pack;
      return `<details class="ffg-review-group" data-kind="ledger" data-group="${escapeHTML(pack)}">
        <summary><span class="ffg-review-group-name">${escapeHTML(label)}</span> <span class="ffg-review-count">${count}</span></summary>
        <div class="ffg-review-rows" data-rows></div>
      </details>`;
    }).join("");
    return `${groups}<button type="button" data-review="forget"><i class="fa-solid fa-eraser"></i> ${loc(`${L}.Ledger.Forget`)}</button>`;
  }

  _ledgerRowHTML(entry) {
    return `<label class="ffg-review-row">
      <input type="checkbox" data-review="ledger" data-key="${escapeHTML(entry.key)}" ${this._sel.forget.has(entry.key) ? "checked" : ""} />
      <span class="ffg-review-name">${escapeHTML(entry.name)}</span>
    </label>`;
  }

  _footerHTML() {
    const counts = this._selectionCounts();
    const total = counts.replaced + counts.updates + counts.deletes + counts.copies + this._declined().length;
    return `<span class="ffg-review-status" data-status>${this._scan ? this._status : ""}</span>
      <span class="ffg-review-dim">${loc(`${L}.Selected`, counts)}</span>
      <button type="button" data-review="apply" ${this._busy || !total ? "disabled" : ""}><i class="fa-solid fa-check"></i> ${loc(`${L}.Apply`)}</button>`;
  }

  _selectionCounts() {
    let deletes = 0;
    let copies = 0;
    for (const action of this._sel.added.values()) {
      if (action === "delete") deletes += 1;
      else if (action === "copy") copies += 1;
    }
    return { replaced: this._sel.replaced.size, updates: this._sel.updates.size + this._sel.differs.size, deletes, copies };
  }

  /** The rows of a section and the set holding which of them are ticked. */
  _rowsOf(kind) {
    if (kind === "replaced") return { rows: this._scan?.replaced ?? [], set: this._sel.replaced };
    return kind === "updates" ? { rows: this.updateRows, set: this._sel.updates } : { rows: this.differRows, set: this._sel.differs };
  }

  /** Suggested new entries the GM set back to Keep. */
  _declined() {
    return (this._scan?.added ?? []).filter((row) => row.suggested && this._sel.added.get(row.uuid) === "keep");
  }

  /* -------------------------------------------- */
  /*  Events                                      */
  /* -------------------------------------------- */

  _onToggle(event) {
    const details = event.target;
    if (details?.matches?.("details.ffg-review-group") && details.open) this._drawGroup(details);
  }

  /**
   * Open a compendium entry in a sheet of its own that cannot save. Item sheets save on close and the
   * import compendiums are usually unlocked, so the entry's own sheet would write into the compendium,
   * and the next import would take that hand edit for an earlier version of the entry.
   */
  async _openReadOnly(uuid) {
    const doc = await fromUuid(uuid);
    const Sheet = doc?.sheet?.constructor;
    if (!Sheet) return;
    const id = `ffg-review-view-${doc.uuid.replace(/[^\w-]/g, "-")}`;
    const open = foundry.applications.instances.get(id);
    if (open) {
      open.render({ force: true });
      open.bringToFront?.();
      return;
    }
    // Modules add their own controls to item sheets (Automated Animations, netrunning...), some of them
    // after the render is over: disable every field whenever one appears, and swallow any change that
    // still gets through.
    const ReadOnlySheet = class extends Sheet {
      async render(...args) {
        const result = await super.render(...args);
        const root = this.element;
        if (root && !this._ffgLockObserver) {
          const lock = () => {
            for (const field of root.querySelectorAll("input, select, textarea")) if (!field.disabled) field.disabled = true;
          };
          lock();
          this._ffgLockObserver = new MutationObserver(lock);
          this._ffgLockObserver.observe(root, { childList: true, subtree: true });
          for (const type of ["change", "input"]) {
            root.addEventListener(type, (event) => {
              if (event.target.closest?.("input, select, textarea")) event.stopImmediatePropagation();
            }, true);
          }
        }
        return result;
      }

      async close(...args) {
        this._ffgLockObserver?.disconnect();
        this._ffgLockObserver = null;
        return super.close(...args);
      }
    };
    new ReadOnlySheet({ document: doc, editable: false, id }).render({ force: true });
  }

  _onClick(event) {
    const target = event.target.closest("[data-review]");
    if (!target) return;
    const action = target.dataset.review;
    switch (action) {
      case "rescan":
        event.preventDefault();
        this._report = null;
        this.rescan();
        break;
      case "apply":
        event.preventDefault();
        this._apply();
        break;
      case "retry":
        event.preventDefault();
        this._retry();
        break;
      case "forget":
        event.preventDefault();
        this._forget();
        break;
      case "open":
        event.preventDefault();
        fromUuid(target.dataset.uuid).then((doc) => doc?.sheet?.render(true));
        break;
      case "open-source":
        event.preventDefault();
        this._openReadOnly(target.dataset.uuid);
        break;
      case "field":
        event.preventDefault();
        this._toggleChoice(target);
        break;
      case "select-all":
      case "select-none":
        event.preventDefault();
        event.stopPropagation();
        this._selectSection(target.dataset.kind, action === "select-all");
        break;
      case "added-all":
        event.preventDefault();
        event.stopPropagation();
        for (const row of this._scan?.added ?? []) {
          if (row.pack === target.dataset.pack) this._sel.added.set(row.uuid, target.dataset.actionValue);
        }
        this._redrawGroup("added", target.dataset.pack);
        this._paint("footer");
        break;
      case "group":
        // the summary's own click would open or close the group
        event.stopPropagation();
        break;
    }
  }

  _onChange(event) {
    const target = event.target.closest("[data-review]");
    if (!target) return;
    const { review: action, uuid, kind } = target.dataset;
    if (action === "row") {
      const { set } = this._rowsOf(kind);
      if (target.checked) {
        set.add(uuid);
        // a row ticked again after every change on it was left out goes back to its defaults
        if (this._sel.fields.get(uuid)?.size === 0) {
          this._sel.fields.delete(uuid);
          this._redrawRow(kind, uuid);
        }
      } else {
        set.delete(uuid);
      }
      this._refreshGroupBox(target.closest("details.ffg-review-group"));
    } else if (action === "group") {
      const set = kind === "updates" ? this._sel.updates : this._sel.differs;
      const rows = (kind === "updates" ? this.updateRows : this.differRows).filter((row) => row.groupKey === target.dataset.group);
      for (const row of rows) {
        if (target.checked) set.add(row.uuid);
        else set.delete(row.uuid);
      }
      this._redrawGroup(kind, target.dataset.group);
    } else if (action === "added") {
      this._sel.added.set(uuid, target.value);
      const row = this._scan?.added.find((entry) => entry.uuid === uuid);
      if (row) this._redrawGroup("added", row.pack);
    } else if (action === "ledger") {
      if (target.checked) this._sel.forget.add(target.dataset.key);
      else this._sel.forget.delete(target.dataset.key);
      return;
    } else {
      return;
    }
    this._paint("footer");
  }

  /** Draw one row again, where it is drawn. */
  _redrawRow(kind, uuid) {
    const row = this._scan?.rows.find((entry) => entry.uuid === uuid);
    const element = this._root?.querySelector(`.ffg-review-row[data-uuid="${CSS.escape(uuid)}"]`);
    if (!row || !element) return;
    const holder = document.createElement("div");
    holder.innerHTML = this._rowHTML(kind, row);
    element.replaceWith(holder.firstElementChild);
  }

  /**
   * Pick or leave out one change on a row. Picking one ticks the row; leaving out the last one unticks it.
   */
  _toggleChoice(button) {
    const { kind, uuid, choice } = button.dataset;
    const row = this._scan?.rows.find((entry) => entry.uuid === uuid);
    if (!row) return;
    const picked = new Set(this._picked(kind, row));
    if (picked.has(choice)) picked.delete(choice);
    else picked.add(choice);
    this._sel.fields.set(uuid, picked);
    const set = kind === "updates" ? this._sel.updates : this._sel.differs;
    if (picked.size) set.add(uuid);
    else set.delete(uuid);
    this._redrawRow(kind, uuid);
    this._refreshGroupBox(this._root?.querySelector(`details.ffg-review-group[data-kind="${kind}"][data-group="${CSS.escape(row.groupKey)}"]`));
    this._paint("footer");
  }

  _selectSection(kind, on) {
    if (kind === "ledger") {
      this._sel.forget = on ? new Set(this._ledger.map((entry) => entry.key)) : new Set();
    } else {
      const { rows, set } = this._rowsOf(kind);
      for (const row of rows) {
        if (on) set.add(row.uuid);
        else set.delete(row.uuid);
      }
    }
    const section = this._root?.querySelector(`details.ffg-review-section[data-kind="${kind}"]`);
    if (kind === "replaced") {
      for (const box of section?.querySelectorAll('input[data-review="row"]') ?? []) box.checked = on;
    }
    for (const details of section?.querySelectorAll("details.ffg-review-group") ?? []) this._redrawGroup(kind, details.dataset.group);
    this._paint("footer");
  }

  /** Redraw one group's rows (if drawn) and its checkbox. */
  _redrawGroup(kind, key) {
    const details = this._root?.querySelector(`details.ffg-review-group[data-kind="${kind}"][data-group="${CSS.escape(key)}"]`);
    if (!details) return;
    this._drawn.delete(`${kind}|${key}`);
    if (details.open) this._drawGroup(details);
    else details.querySelector("[data-rows]").innerHTML = "";
    this._refreshGroupBox(details);
  }

  _refreshGroupBox(details) {
    if (!details) return;
    const kind = details.dataset.kind;
    if (!["updates", "differs"].includes(kind)) return;
    const key = details.dataset.group;
    const set = kind === "updates" ? this._sel.updates : this._sel.differs;
    const rows = (kind === "updates" ? this.updateRows : this.differRows).filter((row) => row.groupKey === key);
    const ticked = rows.filter((row) => set.has(row.uuid)).length;
    const box = details.querySelector("summary input[data-review='group']");
    if (box) {
      box.checked = ticked === rows.length && ticked > 0;
      box.indeterminate = ticked > 0 && ticked < rows.length;
    }
    const count = details.querySelector("summary [data-count]");
    if (count) count.textContent = `${ticked}/${rows.length}`;
  }

  /* -------------------------------------------- */
  /*  Applying                                    */
  /* -------------------------------------------- */

  _requests() {
    const requests = [];
    for (const row of this._scan?.rows ?? []) {
      const kind = row.outdated.length ? "updates" : "differs";
      const set = kind === "updates" ? this._sel.updates : this._sel.differs;
      if (!set.has(row.uuid)) continue;
      const picked = this._picked(kind, row);
      const fieldIds = this._choices(kind, row).filter((choice) => picked.has(choice.key)).flatMap((choice) => choice.ids);
      if (fieldIds.length) requests.push({ uuid: row.uuid, sourceUuid: row.sourceUuid, name: row.name, fieldIds });
    }
    return requests;
  }

  async _apply() {
    if (this._busy || !this._scan) return;
    const requests = this._requests();
    const added = this._scan.added;
    const deletes = added.filter((row) => this._sel.added.get(row.uuid) === "delete");
    const copies = added.filter((row) => this._sel.added.get(row.uuid) === "copy");
    const replacements = this._scan.replaced.filter((row) => this._sel.replaced.has(row.uuid));
    const declined = this._declined();
    if (!requests.length && !deletes.length && !copies.length && !replacements.length) {
      if (declined.length) return this._run({ declined });
      ui.notifications.info(game.i18n.localize(`${L}.ApplyNothing`));
      return;
    }
    const sheets = new Set(requests.map((request) => this._scan.rows.find((row) => row.uuid === request.uuid)?.groupKey));
    const lines = [];
    if (replacements.length) {
      const names = escapeHTML(replacements.map((row) => row.name).join(", "));
      lines.push(`<li>${loc(`${L}.Confirm.Replace`, { count: replacements.length, names })}</li>`);
    }
    if (requests.length) lines.push(`<li>${loc(`${L}.Confirm.Updates`, { count: requests.length, groups: sheets.size })}</li>`);
    if (deletes.length) lines.push(`<li>${loc(`${L}.Confirm.Delete`, { count: deletes.length })}</li>`);
    if (copies.length) lines.push(`<li>${loc(`${L}.Confirm.Copy`, { count: copies.length })}</li>`);
    const confirmed = await DialogV2.confirm({
      window: { title: game.i18n.localize(`${L}.Confirm.Title`) },
      content: `<ul>${lines.join("")}</ul><p>${loc(`${L}.Confirm.Body`)}</p>`,
      rejectClose: false,
    });
    if (!confirmed) return;
    await this._run({ requests, deletes, copies, replacements, declined });
  }

  async _retry() {
    const requests = (this._report?.failed ?? []).map((fail) => fail.request).filter(Boolean);
    if (!requests.length) return;
    await this._run({ requests });
  }

  async _run({ requests = [], deletes = [], copies = [], replacements = [], declined = [] }) {
    this._busy = true;
    this._paint("head", "footer");
    const report = { replaced: 0, updated: 0, deleted: 0, copied: 0, failed: [] };
    try {
      if (replacements.length) {
        const result = await replaceCopies(replacements);
        report.replaced = result.replaced;
        report.failed.push(...result.failed);
      }
      if (requests.length) {
        const result = await applyCopyUpdates(requests, {
          onProgress: ({ done, total }) => this._setStatus(loc(`${L}.Progress`, { done, total })),
        });
        report.updated = result.updated;
        report.failed.push(...result.failed);
      }
      if (copies.length) {
        const date = new Date().toISOString().slice(0, 10);
        report.copied = await copyAddedToWorld(copies, game.i18n.format(`${L}.Folder`, { date }));
      }
      if (deletes.length) report.deleted = await deleteAddedEntries(deletes);
      if (declined.length) await declineAdded(declined);
    } catch (err) {
      CONFIG.logger?.error?.("Import review: applying failed", err);
      ui.notifications.error(game.i18n.format(`${L}.Errors.Apply`, { error: err.message ?? String(err) }));
    } finally {
      this._busy = false;
    }
    this._report = report;
    if (report.failed.length) ui.notifications.warn(game.i18n.format(`${L}.Report.Failed`, { count: report.failed.length }));
    else ui.notifications.info(game.i18n.format(`${L}.Report.Done`, report));
    // The deletion ledger is written a moment later (batched); read it after that.
    await new Promise((resolve) => setTimeout(resolve, 600));
    await this.rescan();
  }

  async _forget() {
    const keys = [...this._sel.forget];
    if (!keys.length) return;
    const entries = this._ledger.filter((entry) => keys.includes(entry.key));
    await forgetDeleted(entries);
    this._sel.forget.clear();
    this._ledger = this._ledger.filter((entry) => !keys.includes(entry.key));
    this._paint("content");
  }
}
