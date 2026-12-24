/**
 * Update NPC Items (6.0.9): the GM's window over helpers/npc-refit.js.
 *
 * Lists every NPC of the Actors directory whose items lack today's modifiers and automation, with what would
 * change on each item and which numbers are held where they are. Each change is a toggle, and each number can be
 * let go ("Let It Become 5") when it turns out the item was never counted. Nothing changes until Update; an
 * updated NPC can be undone from the last section.
 *
 * Opened from Configure Settings, or `game.ffg.NpcRefit.open()`. Draws with the classes of the import review
 * (apps/import-review.js), so the two look alike.
 */
import { escapeHTML, loc } from "../helpers/html.js";
import { RefitLibrary, allChanges, applyPlan, isOn, npcs, numberLabel, planAndResolve, records, resolve, scan, undoLast } from "../helpers/npc-refit.js";
import PopoutEditor from "../popout-editor.js";
import ImportReview from "./import-review.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const L = "SWFFG.NpcRefit";

export default class NpcRefit extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this._plans = null;
    this._library = null;
    this._ticked = new Set();
    this._drawn = new Set();
    this._busy = false;
    this._stop = false;
    this._status = "";
    this._report = null;
    this._filter = "";
  }

  static instance = null;

  static DEFAULT_OPTIONS = {
    id: "ffg-npc-refit",
    classes: ["starwarsffg", "ffg-import-review", "ffg-npc-refit"],
    tag: "div",
    window: { title: `${L}.Title`, icon: "fa-solid fa-user-gear", resizable: true },
    position: { width: 860, height: 760 },
  };

  /** Call once at init: the button in Configure Settings. */
  static register() {
    game.settings.registerMenu("starwarsffg", "npcRefit", {
      name: `${L}.Title`,
      label: `${L}.Menu.Label`,
      hint: `${L}.Menu.Hint`,
      icon: "fa-solid fa-user-gear",
      type: NpcRefit,
      restricted: true,
    });
  }

  /** Macro entry point: `game.ffg.NpcRefit.open()`. GM only. */
  static open() {
    if (!game.user?.isGM) {
      ui.notifications.warn(game.i18n.localize(`${L}.Error.NotGM`));
      return null;
    }
    const app = this.instance ?? new this();
    if (app.rendered) app._show();
    else app.render({ force: true });
    return app;
  }

  /** @override The settings menu makes a new window on every click: hand over to the open one. */
  async render(...args) {
    const open = NpcRefit.instance;
    if (open && open !== this) {
      open._show();
      return open;
    }
    return super.render(...args);
  }

  /** Bring the open window back into view. Not a new render: that would close every NPC opened in the list. */
  _show() {
    if (this.minimized) this.maximize();
    this.bringToFront();
  }

  /** @override */
  async close(options) {
    this._stop = true;
    if (NpcRefit.instance === this) NpcRefit.instance = null;
    return super.close(options);
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    NpcRefit.instance = this;
    const height = Math.min(this.position.height, window.innerHeight - 80);
    if (height < this.position.height) this.setPosition({ height });
    this.rescan();
  }

  /* -------------------------------------------- */
  /*  Data                                        */
  /* -------------------------------------------- */

  async rescan() {
    if (this._busy) return;
    this._busy = true;
    this._plans = null;
    this._drawn.clear();
    this._setStatus(loc(`${L}.Scanning.Sources`));
    this._paint("head", "content", "footer");
    try {
      this._library = await RefitLibrary.load(({ done, total }) => this._setStatus(loc(`${L}.Scanning.SourcesOf`, { done, total })));
      this._plans = await scan(this._library, ({ done, total }) => this._setStatus(loc(`${L}.Scanning.Npcs`, { done, total })));
      this._ticked.clear();
      for (const plan of this._plans) {
        plan.section = NpcRefit.sectionOf(plan);
        if (plan.section === "ready") this._ticked.add(plan.id);
      }
      this._setStatus("");
    } catch (err) {
      CONFIG.logger?.error?.("Update NPC Items: the scan failed", err);
      this._setStatus(loc(`${L}.Error.Scan`, { error: err.message ?? String(err) }));
    } finally {
      this._busy = false;
      this._paint("head", "content", "footer");
    }
  }

  /** Where an NPC is listed. Decided when it is planned, so that it does not jump while its changes are toggled. */
  static sectionOf(plan) {
    if (plan.error || plan.editMode) return "skipped";
    return plan.result?.changed ? "ready" : "optional";
  }

  _plansOf(section) {
    return (this._plans ?? []).filter((plan) => plan.section === section);
  }

  _plan(id) {
    return (this._plans ?? []).find((plan) => plan.id === id);
  }

  /** NPCs with an update that can be undone. */
  _updated() {
    return npcs().filter((actor) => records(actor).length).sort((a, b) => a.name.localeCompare(b.name));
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
    root.addEventListener("click", (event) => this._onClick(event));
    root.addEventListener("change", (event) => this._onChange(event));
    root.addEventListener("input", (event) => {
      if (event.target.matches("[data-refit='filter']")) this._applyFilter(event.target.value);
    });
    root.addEventListener("toggle", (event) => {
      if (event.target.matches?.("details.ffg-review-group") && event.target.open) this._drawGroup(event.target);
    }, true);
    this._root = root;
    this._drawn.clear();
    this._paint("head", "content", "footer");
    return root;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  _setStatus(html) {
    this._status = html;
    for (const element of this._root?.querySelectorAll("[data-status]") ?? []) element.innerHTML = html;
  }

  _paint(...sections) {
    for (const section of sections) {
      const element = this._root?.querySelector(`[data-section="${section}"]`);
      if (!element) continue;
      if (section === "head") element.innerHTML = this._headHTML();
      else if (section === "content") {
        const top = element.scrollTop;
        const open = new Set([...element.querySelectorAll("details[open]")].map((details) => details.dataset.key));
        this._drawn.clear();
        element.innerHTML = this._contentHTML();
        for (const details of element.querySelectorAll("details")) {
          if (open.has(details.dataset.key)) details.open = true;
          if (details.open && details.matches(".ffg-review-group")) this._drawGroup(details);
        }
        element.scrollTop = top;
        this._applyFilter(this._filter);
      } else element.innerHTML = this._footerHTML();
    }
  }

  _headHTML() {
    const parts = [`<p>${loc(`${L}.Intro`)}</p>`];
    if (this._report) parts.push(this._reportHTML());
    return `<div class="ffg-review-head-text">${parts.join("")}</div>
      <input type="search" class="ffg-refit-filter" data-refit="filter" value="${escapeHTML(this._filter)}" placeholder="${loc(`${L}.Filter`)}" />
      <button type="button" data-refit="rescan" ${this._busy ? "disabled" : ""}><i class="fa-solid fa-rotate"></i> ${loc(`${L}.Rescan`)}</button>`;
  }

  _reportHTML() {
    const { done, undone, tokens, failed } = this._report;
    const parts = [];
    if (done) parts.push(`<p class="ffg-review-report">${loc(`${L}.Report.Done`, { count: done })}</p>`);
    if (undone) parts.push(`<p class="ffg-review-report">${loc(`${L}.Report.Undone`, { count: undone })}</p>`);
    if (tokens) parts.push(`<p class="ffg-review-warn">${loc(`${L}.Report.Tokens`, { count: tokens })}</p>`);
    if (failed.length) {
      parts.push(`<div class="ffg-review-failed"><p class="ffg-review-warn">${loc(`${L}.Report.Failed`, { count: failed.length })}</p><ul>${failed.map((fail) =>
        `<li><a data-refit="sheet" data-uuid="Actor.${escapeHTML(fail.id)}">${escapeHTML(fail.name)}</a>: ${escapeHTML(fail.reason)}</li>`).join("")}</ul></div>`);
    }
    return parts.join("");
  }

  _contentHTML() {
    if (!this._plans) return `<p class="ffg-review-status" data-status>${this._status}</p>`;
    const updated = this._updated();
    return [
      this._sectionHTML("ready", this._plansOf("ready").length, true, () => this._plansOf("ready").map((plan) => this._groupHTML(plan)).join("")),
      this._sectionHTML("optional", this._plansOf("optional").length, false, () => this._plansOf("optional").map((plan) => this._groupHTML(plan)).join("")),
      this._plansOf("skipped").length ? this._sectionHTML("skipped", this._plansOf("skipped").length, false, () => this._skippedHTML()) : "",
      updated.length ? this._sectionHTML("updated", updated.length, false, () => this._updatedHTML(updated)) : "",
    ].join("");
  }

  _sectionHTML(kind, count, open, body) {
    const title = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
    const tools = ["ready", "optional"].includes(kind) && count
      ? `<span class="ffg-review-tools"><a data-refit="all" data-kind="${kind}">${loc(`${L}.SelectAll`)}</a><a data-refit="none" data-kind="${kind}">${loc(`${L}.SelectNone`)}</a></span>`
      : "";
    return `<details class="ffg-review-section" data-key="section:${kind}" ${open ? "open" : ""}>
      <summary><span class="ffg-review-title">${loc(`${L}.Section.${title}`)}</span> <span class="ffg-review-count">${count}</span>${tools}</summary>
      <p class="ffg-review-hint">${loc(`${L}.Hint.${title}`)}</p>
      ${count ? body() : `<p class="ffg-review-dim">${loc(`${L}.Empty`)}</p>`}
    </details>`;
  }

  _groupHTML(plan) {
    return `<details class="ffg-review-group" data-id="${plan.id}" data-key="npc:${plan.id}">
      <summary>${this._summaryHTML(plan)}</summary>
      <div class="ffg-review-rows" data-rows></div>
    </details>`;
  }

  _summaryHTML(plan) {
    const { result } = plan;
    const chosen = allChanges(plan).filter((change) => isOn(plan, change) && !result?.off.has(change.id)).length;
    const warnings = (result?.dropped.length ?? 0) + (result?.failed.length ?? 0);
    const rises = result?.numbers.filter((entry) => entry.before !== entry.after) ?? [];
    return `<input type="checkbox" data-refit="tick" data-id="${plan.id}" ${this._ticked.has(plan.id) ? "checked" : ""} ${result?.failed.length ? "disabled" : ""} />
      <img src="${escapeHTML(plan.img)}" alt="" />
      <span class="ffg-review-group-name">${escapeHTML(plan.name)}</span>
      <span class="ffg-review-dim">${loc(CONFIG.Actor.typeLabels?.[plan.type] ?? plan.type)}</span>
      <span class="ffg-review-count">${loc(`${L}.Changes`, { count: chosen })}</span>
      ${rises.length ? `<span class="ffg-review-note">${rises.map((entry) => `${escapeHTML(entry.label)} ${escapeHTML(this._value(entry, entry.before))} &rarr; ${escapeHTML(this._value(entry, entry.after))}`).join(", ")}</span>` : ""}
      ${warnings ? `<span class="ffg-review-warn" data-tooltip="${loc(`${L}.LeftOutHint`)}"><i class="fa-solid fa-triangle-exclamation"></i> ${loc(`${L}.LeftOut`, { count: warnings })}</span>` : ""}
      <span class="ffg-review-tools"><a data-refit="sheet" data-uuid="${escapeHTML(plan.uuid)}">${loc(`${L}.OpenSheet`)}</a></span>`;
  }

  _drawGroup(details) {
    const plan = this._plan(details.dataset.id);
    if (!plan || this._drawn.has(plan.id)) return;
    this._drawn.add(plan.id);
    details.querySelector("[data-rows]").innerHTML = plan.items.map((item) => this._itemHTML(plan, item)).join("") + this._numbersHTML(plan);
  }

  _redraw(plan) {
    const details = this._root?.querySelector(`details.ffg-review-group[data-id="${plan.id}"]`);
    if (!details) return;
    details.querySelector("summary").innerHTML = this._summaryHTML(plan);
    this._drawn.delete(plan.id);
    if (details.open) this._drawGroup(details);
    this._paint("footer");
  }

  _itemHTML(plan, item) {
    const changes = item.changes.map((change) => {
      const off = plan.result?.off.has(change.id);
      const on = isOn(plan, change);
      return `<div class="ffg-refit-change">
        <button type="button" class="ffg-review-chip ${on && !off ? "is-on" : "is-off"}" data-refit="change" data-id="${plan.id}" data-change="${escapeHTML(change.id)}"
          aria-pressed="${on}" data-tooltip="${loc(`${L}.${on ? "ChipOn" : "ChipOff"}`)}">
          <i class="${on && !off ? "fa-solid fa-check" : "fa-regular fa-square"}"></i> ${escapeHTML(change.label)}</button>
        ${change.detail ? `<span class="ffg-refit-detail">${this._rulesText(change.detail)}</span>` : ""}
      </div>`;
    }).join("");
    const notes = item.notes.map((note) => `<div class="ffg-review-note ffg-review-dim">${this._rulesText(note)}</div>`).join("");
    return `<div class="ffg-review-row">
      <img src="${escapeHTML(item.img)}" alt="" />
      <a class="ffg-review-name" data-refit="sheet" data-uuid="${escapeHTML(plan.uuid)}.Item.${item.id}">${escapeHTML(item.name)}</a>
      ${item.source ? `<a class="ffg-review-source" data-refit="source" data-uuid="${escapeHTML(item.source)}"><i class="fa-solid fa-book"></i> ${loc(`${L}.Source`)}</a>` : ""}
      <div class="ffg-review-notes">${changes}${notes}</div>
    </div>`;
  }

  /** Rules text with its dice symbols drawn. */
  _rulesText(text) {
    return PopoutEditor.renderDiceImagesSync(escapeHTML(text), {});
  }

  _value(entry, value) {
    if (!entry.id.endsWith(":range")) return value;
    const band = Object.values(CONFIG.FFG.ranges).find((range) => range.value === value);
    return band ? game.i18n.localize(band.label) : value;
  }

  _numbersHTML(plan) {
    const { result } = plan;
    if (!result) return "";
    const lines = [];
    const letGo = (id, value) => `<a data-refit="allow" data-id="${plan.id}" data-number="${escapeHTML(id)}">${value === undefined ? loc(`${L}.Number.LetGo`) : loc(`${L}.Number.LetBecome`, { value })}</a>`;
    for (const entry of result.numbers) {
      const data = { name: entry.label, value: this._value(entry, entry.before), after: this._value(entry, entry.after), from: this._value(entry, entry.from), to: this._value(entry, entry.to) };
      if (entry.allowed) {
        lines.push(`<li class="ffg-refit-moves">${loc(entry.before === entry.after ? `${L}.Number.Unmoved` : `${L}.Number.Moves`, data)}
          <a data-refit="hold" data-id="${plan.id}" data-number="${escapeHTML(entry.id)}">${loc(`${L}.Number.Hold`, { value: data.value })}</a></li>`);
        continue;
      }
      const would = typeof entry.before === "number" ? entry.before + (parseInt(entry.from, 10) || 0) - (parseInt(entry.to, 10) || 0) : undefined;
      lines.push(`<li>${loc(`${L}.Number.Kept`, data)} ${letGo(entry.id, would)}${entry.standard ? ` <span class="ffg-review-dim">${loc(`${L}.Number.Standard`)}</span>` : ""}</li>`);
    }
    for (const entry of result.dropped) {
      const value = result.before.get(entry.number);
      lines.push(`<li><span class="ffg-review-warn">${loc(`${L}.Number.Dropped`, { item: entry.item, modifier: entry.text, name: numberLabel(entry.number, plan.data), value: this._value({ id: entry.number }, value) })}</span> ${letGo(entry.number)}</li>`);
    }
    for (const id of result.failed) {
      lines.push(`<li><span class="ffg-review-warn">${loc(`${L}.Number.Failed`, { name: numberLabel(id, plan.data), value: result.before.get(id), after: result.after.get(id) })}</span> ${letGo(id)}</li>`);
    }
    const { before, after } = result.encumbrance;
    if (before && after && (before.value !== after.value || before.max !== after.max)) {
      lines.push(`<li>${loc(`${L}.Number.Encumbrance`, { before: `${before.value} / ${before.max}`, after: `${after.value} / ${after.max}` })}</li>`);
    }
    return lines.length ? `<div class="ffg-refit-numbers"><p>${loc(`${L}.Number.Title`)}</p><ul>${lines.join("")}</ul></div>` : "";
  }

  _skippedHTML() {
    return `<div class="ffg-review-rows">${this._plansOf("skipped").map((plan) => `<div class="ffg-review-row" data-id="${plan.id}">
      <a class="ffg-review-name" data-refit="sheet" data-uuid="${escapeHTML(plan.uuid)}">${escapeHTML(plan.name)}</a>
      <span class="ffg-review-note">${plan.error ? escapeHTML(plan.error) : loc(`${L}.Error.EditMode`)}</span>
    </div>`).join("")}</div>`;
  }

  _updatedHTML(actors) {
    return `<div class="ffg-review-rows">${actors.map((actor) => `<div class="ffg-review-row" data-id="${actor.id}">
      <img src="${escapeHTML(actor.img)}" alt="" />
      <a class="ffg-review-name" data-refit="sheet" data-uuid="${escapeHTML(actor.uuid)}">${escapeHTML(actor.name)}</a>
      <span class="ffg-review-dim">${escapeHTML(new Date(records(actor).at(-1).at).toLocaleString())}</span>
      <span class="ffg-review-chips"><button type="button" data-refit="undo" data-id="${actor.id}" ${this._busy ? "disabled" : ""}><i class="fa-solid fa-rotate-left"></i> ${loc(`${L}.Undo`)}</button></span>
    </div>`).join("")}</div>
    <button type="button" data-refit="undo-all" ${this._busy ? "disabled" : ""}><i class="fa-solid fa-rotate-left"></i> ${loc(`${L}.UndoAll`)}</button>`;
  }

  _footerHTML() {
    const count = this._chosen().length;
    const running = this._busy && this._plans;
    return `<span class="ffg-review-status" data-status>${this._plans ? this._status : ""}</span>
      ${running ? `<button type="button" data-refit="stop"><i class="fa-solid fa-stop"></i> ${loc(`${L}.Stop`)}</button>` : ""}
      <button type="button" data-refit="apply" ${this._busy || !count ? "disabled" : ""}><i class="fa-solid fa-check"></i> ${loc(`${L}.Apply`, { count })}</button>`;
  }

  /** Ticked NPCs with something to write. */
  _chosen() {
    return (this._plans ?? []).filter((plan) => this._ticked.has(plan.id) && plan.result?.changed && !plan.result.failed.length);
  }

  _applyFilter(text) {
    this._filter = text;
    const wanted = text.trim().toLowerCase();
    for (const element of this._root?.querySelectorAll("[data-section='content'] [data-id]:is(details, .ffg-review-row)") ?? []) {
      const plan = this._plan(element.dataset.id);
      const name = plan?.name ?? game.actors.get(element.dataset.id)?.name ?? "";
      const names = [name, ...(plan?.items ?? []).map((item) => item.name)];
      element.hidden = Boolean(wanted) && !names.some((entry) => entry.toLowerCase().includes(wanted));
    }
  }

  /* -------------------------------------------- */
  /*  Events                                      */
  /* -------------------------------------------- */

  _onClick(event) {
    const target = event.target.closest("[data-refit]");
    if (!target) return;
    const { refit: action, id, kind, uuid } = target.dataset;
    // a checkbox does its own work; its click must only not open or close the group it sits in
    if (["tick", "filter"].includes(action)) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    if (action === "sheet") fromUuid(uuid).then((doc) => doc?.sheet?.render({ force: true }));
    else if (action === "source") this._openSource(uuid);
    else if (action === "stop") this._stop = true;
    if (this._busy) return;
    if (action === "rescan") {
      this._report = null;
      this.rescan();
    } else if (action === "apply") this._apply();
    else if (action === "undo") this._undo([game.actors.get(id)]);
    else if (action === "undo-all") this._undoAll();
    else if (action === "all" || action === "none") {
      for (const plan of this._plansOf(kind)) {
        const shown = !this._root.querySelector(`details.ffg-review-group[data-id="${plan.id}"]`)?.hidden;
        if (!shown) continue;
        if (action === "all" && !plan.result?.failed.length) this._ticked.add(plan.id);
        else this._ticked.delete(plan.id);
        const box = this._root.querySelector(`input[data-refit="tick"][data-id="${plan.id}"]`);
        if (box) box.checked = this._ticked.has(plan.id);
      }
      this._paint("footer");
    } else if (action === "change") {
      const plan = this._plan(id);
      const change = allChanges(plan).find((entry) => entry.id === target.dataset.change);
      if (isOn(plan, change) === change.on) plan.choices.set(change.id, !change.on);
      else plan.choices.delete(change.id);
      this._settle(plan);
    } else if (action === "allow" || action === "hold") {
      const plan = this._plan(id);
      if (action === "allow") plan.allow.add(target.dataset.number);
      else plan.allow.delete(target.dataset.number);
      this._settle(plan);
    }
  }

  _onChange(event) {
    if (!event.target.matches("[data-refit='tick']")) return;
    if (event.target.checked) this._ticked.add(event.target.dataset.id);
    else this._ticked.delete(event.target.dataset.id);
    this._paint("footer");
  }

  /** Work an NPC out again after a choice, and tick it when there is something to do. */
  _settle(plan) {
    resolve(plan);
    if (plan.result.changed && !plan.result.failed.length) this._ticked.add(plan.id);
    else this._ticked.delete(plan.id);
    this._redraw(plan);
  }

  /** World items open as they are; a compendium entry opens in a sheet that cannot save. */
  _openSource(uuid) {
    if (uuid.startsWith("Compendium.")) ImportReview.prototype._openReadOnly.call(this, uuid);
    else fromUuid(uuid).then((doc) => doc?.sheet?.render({ force: true }));
  }

  /* -------------------------------------------- */
  /*  Applying                                    */
  /* -------------------------------------------- */

  async _apply() {
    const chosen = this._chosen();
    if (this._busy || !chosen.length) return;
    const moving = chosen.filter((plan) => plan.result.numbers.some((entry) => entry.before !== entry.after)).length;
    const confirmed = await DialogV2.confirm({
      window: { title: game.i18n.localize(`${L}.Title`) },
      content: `<p>${loc(`${L}.Confirm.Update`, { count: chosen.length })}</p>${moving ? `<p>${loc(`${L}.Confirm.Moving`, { count: moving })}</p>` : ""}<p>${loc(`${L}.Confirm.Undo`)}</p>`,
      rejectClose: false,
    });
    if (confirmed !== true || this._busy) return;
    await this._run(chosen, async (plan, report) => {
      const outcome = await applyPlan(plan, this._library);
      if (outcome.status === "failed") report.failed.push({ id: plan.id, name: plan.name, reason: outcome.reason });
      if (outcome.status !== "done") return;
      report.done += 1;
      report.tokens += outcome.tokens;
      this._replan(plan.id);
    });
  }

  async _undoAll() {
    const actors = this._updated();
    const confirmed = await DialogV2.confirm({
      window: { title: game.i18n.localize(`${L}.UndoAll`) },
      content: `<p>${loc(`${L}.Confirm.UndoAll`, { count: actors.length })}</p>`,
      rejectClose: false,
    });
    if (confirmed === true) await this._undo(actors);
  }

  async _undo(actors) {
    await this._run(actors.filter(Boolean), async (actor, report) => {
      if (await undoLast(actor)) report.undone += 1;
      this._replan(actor.id);
    });
  }

  async _run(entries, work) {
    this._busy = true;
    this._stop = false;
    const report = { done: 0, undone: 0, tokens: 0, failed: [] };
    this._paint("head", "footer");
    for (const [index, entry] of entries.entries()) {
      if (this._stop) break;
      this._setStatus(loc(`${L}.Progress`, { done: index + 1, total: entries.length, name: entry.name }));
      try {
        await work(entry, report);
      } catch (err) {
        CONFIG.logger?.error?.(`Update NPC Items: ${entry.name}`, err);
        report.failed.push({ id: entry.id, name: entry.name, reason: err.message ?? String(err) });
      }
    }
    this._busy = false;
    this._report = report;
    this._setStatus("");
    this._paint("head", "content", "footer");
  }

  /** List an NPC as it is now: what is left to offer after an update, or everything again after an undo. */
  _replan(id) {
    const actor = game.actors.get(id);
    const at = this._plans?.findIndex((plan) => plan.id === id) ?? -1;
    if (at >= 0) this._plans.splice(at, 1);
    this._ticked.delete(id);
    if (!actor || !this._plans) return;
    const plan = planAndResolve(actor, this._library);
    if (!allChanges(plan).length) return;
    plan.section = NpcRefit.sectionOf(plan);
    this._plans.push(plan);
    this._plans.sort((a, b) => a.name.localeCompare(b.name));
  }
}
