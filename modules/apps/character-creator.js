/**
 * Character Creator (table tool): one window that takes a character from an empty sheet to a finished one.
 *
 * It works on the real character, never on a draft. Every pick and purchase is made at once, through the same code as
 * the sheet (helpers/xp-purchase.js, CareerPowers, SpeciesChoices, CurrencyManager), so progress needs no saving, every
 * XP purchase is in the XP log and can be refunded there, and a GM who opens the same character's window watches it being
 * built (Follow moves the GM's window along with the player's).
 *
 * What only creation has is kept in `flags.starwarsffg.creation`:
 *   step                     where the player is
 *   done                     finished: the sheet no longer shows the button
 *   careerRanks, specRanks   skill keys of the free ranks
 *   money                    the starting money that was given
 *   bought                   {itemId: {uuid, price, quantity}}, what was bought here and can be given back
 *
 * The free ranks are one Active Effect flagged `creationRanks`, rebuilt from the two lists (`_syncRanks`).
 *
 * Limits (highest characteristic and skill rank, rarity, restricted items, starting money) are world settings, listed
 * with the other table tools. The GM can tick Ignore Limits.
 */
import CareerPowers from "../helpers/career-powers.js";
import CurrencyManager from "../helpers/currency.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import { escapeHTML, loc } from "../helpers/html.js";
import SpeciesChoices from "../helpers/species-choices.js";
import { skillKeyIn } from "../helpers/skill-keys.js";
import TalentTree from "../helpers/talent-tree.js";
import XpPurchase from "../helpers/xp-purchase.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import PopoutEditor from "../popout-editor.js";
import { shadowKey } from "./npc-generator.js";

const { ApplicationV2 } = foundry.applications.api;

const SCOPE = "starwarsffg";
const FLAG = "creation";
const RANKS_FLAG = "creationRanks";
const ENABLE_SETTING = "enableCharacterCreator";
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const SKILL_TYPES = ["General", "Combat", "Social", "Knowledge"];
const GENERAL = ["gender", "age", "height", "build", "hair", "eyes"];
const GEAR = ["weapon", "armour", "gear"];
const STORY = ["background", "motivation", "obligation"];
const LIBRARY_TYPES = new Set(["species", "career", "specialization", ...GEAR, ...STORY]);
const ROWS = 200;
const STEPS = ["concept", "background", "obligation", "species", "career", "xp", "gear", "motivation", "review"];
/** Steps of older versions: where a character left on one of them goes on. */
const OLD_STEPS = { specialization: "career" };
const INDEX_FIELDS = [
  "img",
  "system.attributes",
  "system.startingXP",
  "system.careerSkills",
  "system.specializations",
  "system.price.value",
  "system.rarity.value",
  "system.rarity.isrestricted",
  "system.encumbrance.value",
  "system.damage.value",
  "system.crit.value",
  "system.range.value",
  "system.skill.value",
  "system.soak.value",
  "system.defence.value",
  "system.type",
];
/** Read only for compendiums that hold these types: long texts, or many of them. */
const MORE_FIELDS = {
  species: ["system.talents", "system.abilities"],
  specialization: ["system.talents.talent0.name", "system.talents.talent1.name", "system.talents.talent2.name", "system.talents.talent3.name"],
  background: ["system.description"],
  motivation: ["system.description"],
  obligation: ["system.description"],
};
const DICE_CODES = {
  SE: "setback", BO: "boost", DI: "difficulty", CH: "challenge", AB: "ability", PR: "proficiency", FO: "Force",
  SU: "success", FA: "failure", AD: "advantage", TH: "threat", TR: "triumph", DE: "despair",
};

const t = (key, data) => loc(`SWFFG.Creator.${key}`, data);
const text = (key, data) => (data ? game.i18n.format(`SWFFG.Creator.${key}`, data) : game.i18n.localize(`SWFFG.Creator.${key}`));
const int = (value) => Math.trunc(Number(value)) || 0;
const setting = (key) => game.settings.get(SCOPE, key);
/** An entry's picture, or nothing for one that only has the default. */
const picture = (img) => (!img || img.endsWith("svg/item-bag.svg") ? "" : `<img src="${escapeHTML(img)}" alt="" loading="lazy">`);
/** A description as plain words, for a card or a tooltip. */
const plain = (html, length = 0) => {
  const words = String(html ?? "").replace(/<[^>]*>|\[(?:P|BR|H\d)\]/g, " ").replace(/\[([A-Z]{2})\]/g, (all, code) => DICE_CODES[code] ?? all)
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  return length && words.length > length ? `${words.slice(0, length).replace(/\s+\S*$/, "")}...` : words;
};
const names = (map) => Object.values(map ?? {}).map((entry) => entry?.name).filter(Boolean);
const button = (action, label, { icon = "", data = {}, disabled = false, css = "", tip = "" } = {}) => {
  const attributes = Object.entries(data).map(([key, value]) => ` data-${key}="${escapeHTML(value)}"`).join("");
  return `<button type="button" class="${css}" data-do="${action}"${attributes}${tip ? ` data-tooltip="${escapeHTML(tip)}"` : ""}${disabled ? " disabled" : ""}>${icon ? `<i class="${icon}" inert></i> ` : ""}${label}</button>`;
};

export default class CharacterCreator extends ApplicationV2 {
  constructor(actor) {
    super({
      id: `ffg-creator-${actor.id}`,
      window: { title: text("TitleOf", { name: actor.name }) },
      position: { width: Math.min(1400, Math.max(820, window.innerWidth - 100)), height: Math.max(520, window.innerHeight - 80) },
    });
    this.actor = actor;
    this._step = this._known(this.creation.step) ?? "concept";
    this._follow = false;
    this._ignoreLimits = false;
    this._busy = false;
    /** the entry whose text is shown beside the cards, by step */
    this._shown = {};
    /** the kind the cards of a step are narrowed to (Growth, Hook, ...) */
    this._kind = {};
    /** career or specialization: chosen, but the others are laid out to change to one of them */
    this._changing = {};
    this._search = {};
    this._shop = { type: "weapon", sort: "name", down: false, affordable: false };
    this._offers = null;
    this._descriptions = new Map();
    this._hooks = [];
    /** a mouse button is down: drawing now would take the button from under it, and the click with it */
    this._pressed = false;
    this._refresh = foundry.utils.debounce(() => { if (this.rendered && !this._pressed) this.render(); }, 60);
  }

  static DEFAULT_OPTIONS = {
    classes: ["starwarsffg", "ffg-creator"],
    tag: "div",
    window: { icon: "fa-solid fa-user-astronaut", resizable: true },
  };

  /** @type {Map<string, CharacterCreator>} */
  static windows = new Map();
  static _library = null;

  static get enabled() {
    return Boolean(setting(ENABLE_SETTING));
  }

  /**
   * Open the creator for a character (`game.ffg.CharacterCreator.open(actor)`).
   * @param {Actor} actor
   */
  static open(actor) {
    if (!this.enabled) return null;
    if (actor?.type !== "character" || !actor.isOwner || actor.pack) {
      ui.notifications.warn(text("NotYours"));
      return null;
    }
    let app = this.windows.get(actor.uuid);
    if (!app) {
      app = new this(actor);
      this.windows.set(actor.uuid, app);
    }
    app.render({ force: true });
    return app;
  }

  /** A new character, then its window. */
  static async create() {
    if (!game.user.can("ACTOR_CREATE")) return ui.notifications.warn(text("NoPermission"));
    const actor = await Actor.implementation.create({ name: text("NewName"), type: "character", [`flags.${SCOPE}.${FLAG}`]: { step: "concept" } });
    return actor ? this.open(actor) : null;
  }

  /** Whether the sheet offers the creator: one under way, or a character still without the basics. */
  static wanted(actor) {
    if (!this.enabled || actor?.type !== "character" || !actor.isOwner || actor.pack || actor.isToken) return false;
    const creation = actor.getFlag(SCOPE, FLAG);
    if (creation) return !creation.done;
    return !["species", "career", "specialization"].some((type) => actor.items.some((item) => item.type === type));
  }

  /* -------------------------------------------- */
  /*  State                                       */
  /* -------------------------------------------- */

  get creation() {
    return this.actor.getFlag(SCOPE, FLAG) ?? {};
  }

  async _note(changes) {
    // only what changed: the GM may be writing another part of it at the same moment
    await this.actor.update(Object.fromEntries(Object.entries(changes).map(([key, value]) => [`flags.${SCOPE}.${FLAG}.${key}`, value])));
  }

  _item(type) {
    return this.actor.items.find((item) => item.type === type) ?? null;
  }

  get _specializations() {
    return this.actor.items.filter((item) => item.type === "specialization").sort((a, b) => a._stats.createdTime - b._stats.createdTime);
  }

  /** The free specialization: the oldest one. */
  get _firstSpecialization() {
    return this._specializations[0] ?? null;
  }

  /** The steps of this table: obligations can be left out. */
  get _steps() {
    return STEPS.filter((id) => id !== "obligation" || setting("creatorObligation"));
  }

  _known(step) {
    const id = OLD_STEPS[step] ?? step;
    return this._steps.includes(id) ? id : null;
  }

  _limit(key) {
    return this._ignoreLimits ? 0 : int(setting(key));
  }

  /** The skills a career or specialization lists, as keys of this character. */
  _careerSkills(item) {
    const skills = this.actor.system.skills;
    const keys = Object.values(item?.system?.careerSkills ?? {}).map((name) => skillKeyIn(skills, name)).filter((key) => key && skills[key]);
    return [...new Set(keys)];
  }

  /** Four free ranks from a career's eight skills, three from a Force career's six; two from a specialization's. */
  _freeRanks(item) {
    if (!item) return 0;
    if (item.type === "specialization") return 2;
    return this._careerSkills(item).length > 6 ? 4 : 3;
  }

  _skillLabel(key) {
    return game.i18n.localize(CONFIG.FFG.skills?.[key]?.label ?? this.actor.system.skills[key]?.label ?? key);
  }

  /* -------------------------------------------- */
  /*  The library                                 */
  /* -------------------------------------------- */

  /** World Items and compendium entries of the types used here. A World Item hides the compendium entry of its name. */
  static library() {
    this._library ??= this._readLibrary().catch((err) => {
      this._library = null;
      throw err;
    });
    return this._library;
  }

  static async _readLibrary() {
    const rows = Object.fromEntries([...LIBRARY_TYPES].map((type) => [type, []]));
    const seen = new Set();
    const add = (entry) => {
      const system = entry.system ?? {};
      rows[entry.type].push({
        uuid: entry.uuid,
        name: String(entry.name ?? ""),
        img: entry.img || "icons/svg/item-bag.svg",
        type: entry.type,
        system,
        price: int(system.price?.value),
        rarity: int(system.rarity?.value),
        restricted: system.rarity?.isrestricted === true || system.rarity?.isrestricted === "true",
        encumbrance: int(system.encumbrance?.value),
        search: [entry.name, ...names(system.talents), ...names(system.abilities), ...names(system.specializations), STORY.includes(entry.type) ? plain(system.description) : ""]
          .join(" ").toLocaleLowerCase(),
      });
    };
    for (const item of game.items) {
      if (!LIBRARY_TYPES.has(item.type) || !item.visible) continue;
      add({ uuid: item.uuid, name: item.name, img: item.img, type: item.type, system: item._source.system });
      seen.add(shadowKey(item.type, item.name));
    }
    const packs = game.packs.filter((pack) => pack.documentName === "Item" && pack.visible);
    const results = await Promise.allSettled(packs.map((pack) => {
      const types = new Set(pack.index.map((entry) => entry.type));
      return pack.getIndex({ fields: [...INDEX_FIELDS, ...Object.entries(MORE_FIELDS).flatMap(([type, fields]) => (types.has(type) ? fields : []))] });
    }));
    results.forEach((result, position) => {
      if (result.status !== "fulfilled") return CONFIG.logger.warn(`Character Creator: could not read ${packs[position].collection}`, result.reason);
      for (const entry of result.value) {
        if (!LIBRARY_TYPES.has(entry.type)) continue;
        const key = shadowKey(entry.type, entry.name);
        if (seen.has(key)) continue;
        seen.add(key);
        add({ ...entry, uuid: entry.uuid ?? packs[position].getUuid(entry._id) });
      }
    });
    for (const list of Object.values(rows)) list.sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    return rows;
  }

  async _description(uuid) {
    if (!this._descriptions.has(uuid)) {
      let html = "";
      try {
        const item = await fromUuid(uuid);
        const source = await PopoutEditor.renderDiceImages(item?.system?.description ?? "", this.actor);
        html = await foundry.applications.ux.TextEditor.implementation.enrichHTML(source, { secrets: false });
      } catch (err) {
        CONFIG.logger.warn(`Character Creator: no description for ${uuid}`, err);
      }
      this._descriptions.set(uuid, html);
    }
    return this._descriptions.get(uuid);
  }

  /** An item as a character's own copy, as a drop on the sheet makes it. */
  async _copy(uuid) {
    const item = await fromUuid(uuid);
    if (!item) return null;
    const data = item.toObject(false);
    for (const key of ["_id", "folder", "sort", "ownership"]) delete data[key];
    if (item.pack) foundry.utils.setProperty(data, "_stats.compendiumSource", item.uuid);
    for (const effect of data.effects ?? []) {
      // a weapon's or armour's modifiers wait until it is equipped
      if (["armour", "weapon"].includes(data.type) && effect.name !== "(inherent)") effect.disabled = true;
      // V14 rejects a core duration with units but no value
      if (effect.duration && !Number.isInteger(effect.duration.value)) delete effect.duration;
    }
    return data;
  }

  /* -------------------------------------------- */
  /*  Drawing                                     */
  /* -------------------------------------------- */

  /** @override */
  async _renderHTML() {
    this._rows ??= await CharacterCreator.library();
    const body = STORY.includes(this._step) ? await this._drawStory(this._step) : await this[`_draw_${this._step}`]();
    const open = this._todo();
    const list = this._steps;
    const steps = list.map((id, index) => {
      const ready = this._isReady(id, open);
      return `<button type="button" class="ffg-creator-step ${id === this._step ? "active" : ""} ${ready ? "ready" : ""}" data-do="step" data-step="${id}"${id === this._step ? ` aria-current="step"` : ""}>
        <b>${ready && id !== this._step ? `<i class="fa-solid fa-check" inert></i>` : index + 1}</b><span>${t(`Step.${id}`)}</span></button>`;
    }).join("");
    const position = list.indexOf(this._step);
    const go = (id, label, css) => `<button type="button" class="ffg-creator-go ${css}" data-do="step" data-step="${id}">${label}</button>`;
    const gm = game.user.isGM
      ? `<label class="ffg-creator-tick"><input type="checkbox" name="follow"${this._follow ? " checked" : ""}> ${t("Follow")}</label>
         <label class="ffg-creator-tick"><input type="checkbox" name="ignore"${this._ignoreLimits ? " checked" : ""}> ${t("IgnoreLimits")}</label>` : "";
    return `
      <nav class="ffg-creator-steps">${steps}</nav>
      <section class="ffg-creator-body" data-step="${this._step}">
        <header class="ffg-creator-title"><div><h2>${t(`Step.${this._step}`)}</h2><p>${t(`Hint.${this._step}`)}</p></div>
          <div class="ffg-creator-gm">${gm}</div>
          ${position ? go(list[position - 1], `<i class="fa-solid fa-arrow-left-long" inert></i> ${t("Back")}`, "back") : ""}
          ${position < list.length - 1
    ? go(list[position + 1], `${t("Next")} · ${t(`Step.${list[position + 1]}`)} <i class="fa-solid fa-arrow-right-long" inert></i>`, "next")
    : button("finish", t("Finish"), { icon: "fa-solid fa-check", css: "ffg-creator-main" })}</header>
        ${body}</section>
      ${this._drawSummary(open)}`;
  }

  /** Whether a step gets its tick. Nobody has to have a background, so there the tick only says that there is one. */
  _isReady(id, open) {
    if (id === "review") return !open.length;
    // points and money mean nothing before there is a species and a career
    if (["xp", "gear"].includes(id) && !(this._item("species") && this._item("career"))) return false;
    if (STORY.includes(id)) return this.actor.items.some((item) => item.type === id);
    return !open.some((entry) => entry.step === id);
  }

  /** @override */
  _replaceHTML(result, content) {
    // keep what the user was doing: the scroll positions, and the field being typed in
    const scrolls = new Map([...content.querySelectorAll("[data-scroll]")].map((element) => [element.dataset.scroll, element.scrollTop]));
    const active = content.contains(document.activeElement) ? document.activeElement : null;
    const focus = active?.name ? { name: active.name, start: active.selectionStart, end: active.selectionEnd, value: active.value } : null;
    content.innerHTML = result;
    this._updateFrame({ window: { title: text("TitleOf", { name: this.actor.name }) } });
    content.classList.toggle("busy", this._busy);
    for (const element of content.querySelectorAll("[data-scroll]")) element.scrollTop = scrolls.get(element.dataset.scroll) ?? 0;
    const field = focus && content.querySelector(`[name="${CSS.escape(focus.name)}"]`);
    if (!field) return;
    // text typed but not saved yet outlives a redraw somebody else's change caused
    if (field.matches("input[type=text], input[type=search]")) field.value = focus.value;
    field.focus({ preventScroll: true });
    if (focus.start !== null && field.setSelectionRange) {
      try {
        field.setSelectionRange(focus.start, focus.end);
      } catch (err) { /* a number field has no selection */ }
    }
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const content = this.element.querySelector(".window-content");
    content.addEventListener("click", (event) => {
      const target = event.target.closest("[data-do]");
      if (target && content.contains(target) && !target.disabled) this._onAction(target.dataset.do, target.dataset);
    });
    content.addEventListener("pointerdown", (event) => {
      // an opened dropdown may swallow the release
      if (event.target.closest("select")) return;
      this._pressed = true;
      const release = () => {
        // after the click this release makes
        setTimeout(() => { this._pressed = false; this._refresh(); }, 0);
        for (const type of ["pointerup", "pointercancel"]) content.ownerDocument.removeEventListener(type, release, true);
      };
      for (const type of ["pointerup", "pointercancel"]) content.ownerDocument.addEventListener(type, release, true);
    });
    // a picture that is not there any more leaves nothing behind (errors do not bubble, so on the way down)
    content.addEventListener("error", (event) => { if (event.target.closest?.("li, td, .ffg-creator-art")) event.target.remove(); }, { capture: true });
    content.addEventListener("change", (event) => this._onChange(event.target));
    content.addEventListener("input", foundry.utils.debounce((event) => {
      if (event.target.type !== "search") return;
      this._search[this._step] = event.target.value;
      this.render();
    }, 200));

    const mine = (document) => document === this.actor || document?.parent === this.actor || document?.parent?.parent === this.actor;
    const on = (name, fn) => this._hooks.push([name, Hooks.on(name, fn)]);
    on("updateActor", (actor) => {
      if (!mine(actor)) return;
      const step = this._known(this.creation.step);
      if (this._follow && step) this._step = step;
      this._refresh();
    });
    for (const type of ["Item", "ActiveEffect"]) {
      for (const verb of ["create", "update", "delete"]) {
        on(`${verb}${type}`, (document) => {
          if (!mine(document)) return;
          if (type === "Item") this._offers = null;
          this._refresh();
        });
      }
    }
    // the GM and the player took the first free rank at the same moment: whoever came second makes one of the two effects
    on("createActiveEffect", (effect, _options, userId) => {
      if (userId === game.user.id && effect.parent === this.actor && this._rankEffects.length > 1 && this._rankEffects.includes(effect)) this._syncRanks();
    });
    on("deleteActor", (actor) => { if (actor === this.actor) this.close(); });
  }

  /** @override */
  async close(options) {
    for (const [name, id] of this._hooks) Hooks.off(name, id);
    this._hooks = [];
    CharacterCreator.windows.delete(this.actor.uuid);
    return super.close(options);
  }

  _searchBox() {
    return `<input type="search" name="search" value="${escapeHTML(this._search[this._step] ?? "")}" placeholder="${t("Search")}" autocomplete="off">`;
  }

  _found(rows) {
    const words = String(this._search[this._step] ?? "").toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? rows.filter((row) => words.every((word) => row.search.includes(word))) : rows;
  }

  /**
   * The cards of a step, and beside them the text of the one that was clicked.
   * @param {object[]} rows
   * @param {{selected?: string[], card?: (row) => {art?: string, facts?: string, body?: string}, action?: (row, chosen) => string, tools?: string}} options
   */
  async _drawCards(rows, { selected = [], card = () => ({}), action = () => "", tools = "" } = {}) {
    const found = [...this._found(rows)];
    // what the character has comes first
    found.sort((a, b) => selected.includes(b.name) - selected.includes(a.name));
    const shown = rows.find((row) => row.uuid === this._shown[this._step]) ?? null;
    const cards = found.map((row) => {
      const chosen = selected.includes(row.name);
      const { art = "", facts = "", body = "" } = card(row);
      return `<article class="ffg-creator-card ${chosen ? "chosen" : ""} ${row === shown ? "shown" : ""}" data-do="show" data-uuid="${escapeHTML(row.uuid)}">${art}
        <header><div><h3>${escapeHTML(row.name)}</h3>${facts ? `<small>${facts}</small>` : ""}</div>${action(row, chosen)}</header>${body}</article>`;
    }).join("");
    const text = shown ? `<aside class="ffg-creator-read" data-scroll="${this._step}-${escapeHTML(shown.uuid)}">
      <header><h3>${escapeHTML(shown.name)}</h3>${button("show", "", { icon: "fa-solid fa-xmark", data: { uuid: "" }, tip: game.i18n.localize("Close") })}</header>
      <div class="ffg-creator-text">${await this._description(shown.uuid) || `<p class="ffg-creator-empty">${t("NoText")}</p>`}</div></aside>` : "";
    return `<div class="ffg-creator-tools">${this._searchBox()}${tools}</div>
      <div class="ffg-creator-gallery ${shown ? "reading" : ""}"><div class="ffg-creator-cards" data-scroll="${this._step}">${cards || `<p class="ffg-creator-empty">${t("NothingFound")}</p>`}</div>${text}</div>`;
  }

  /** The button of a card, or the word for the one that is chosen. */
  _chooseButton(row, chosen, action, label, refuse = "") {
    if (chosen) return `<span class="ffg-creator-chosen"><i class="fa-solid fa-check" inert></i> ${t("Chosen")}</span>`;
    return button(action, label, { data: { uuid: row.uuid }, disabled: Boolean(refuse), tip: refuse, css: "ffg-creator-main" });
  }

  _chips(entries) {
    return entries.length ? `<div class="ffg-creator-chips">${entries.map(({ name, tip }) => `<span${tip ? ` data-tooltip="${escapeHTML(tip)}"` : ""}>${escapeHTML(name)}</span>`).join("")}</div>` : "";
  }

  _tiles(values) {
    return `<div class="ffg-creator-stats">${CHARACTERISTICS.map((key) => `<span data-tooltip="${loc(`SWFFG.Characteristic${key}`)}"><b>${values[key]}</b>${this._short(key)}</span>`).join("")}</div>`;
  }

  /** A characteristic's abbreviation. */
  _short(key) {
    return escapeHTML(game.i18n.localize(CONFIG.FFG.characteristics[key]?.abrev ?? key.slice(0, 3)));
  }

  /* ----- Concept ----- */

  async _draw_concept() {
    const { actor } = this;
    const field = (label, name, value) => `<label><span>${label}</span><input type="text" name="${name}" value="${escapeHTML(value)}"></label>`;
    const general = GENERAL.map((key) => field(loc(`SWFFG.${key.capitalize()}`), `system.general.${key}`, actor.system.general?.[key])).join("");
    let player = "";
    if (game.user.isGM) {
      const owner = game.users.find((user) => !user.isGM && actor.ownership[user.id] === CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER);
      const options = game.users.filter((user) => !user.isGM).map((user) => `<option value="${user.id}"${user === owner ? " selected" : ""}>${escapeHTML(user.name)}</option>`).join("");
      player = `<label><span>${t("Player")}</span><select name="player"><option value="">${t("NoPlayer")}</option>${options}</select></label>`;
    }
    return `<div class="ffg-creator-concept" data-scroll="concept">
      <div class="ffg-creator-panel ffg-creator-portrait">
        <img src="${escapeHTML(actor.img)}" alt="">
        ${button("portrait", t("Portrait"), { icon: "fa-solid fa-image", disabled: !game.user.can("FILES_BROWSE") })}
      </div>
      <div class="ffg-creator-panel ffg-creator-fields">${field(t("Name"), "name", actor.name)}${player}${general}</div>
    </div>`;
  }

  /* ----- Background, obligations, motivations ----- */

  async _drawStory(type) {
    const own = this.actor.items.filter((item) => item.type === type);
    // what the character has, though no list holds it any more
    const rows = [...this._rows[type], ...own.filter((item) => !this._rows[type].some((row) => row.name === item.name))
      .map((item) => ({ uuid: item.uuid, name: item.name, img: item.img, type, system: item.system, search: item.name.toLocaleLowerCase() }))];
    const kindOf = (row) => String(row.system.type || "").trim();
    const kinds = [...new Set(rows.map(kindOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, game.i18n.lang));
    const kind = kinds.includes(this._kind[type]) ? this._kind[type] : "";
    const label = (value) => escapeHTML(value.charAt(0).toUpperCase() + value.slice(1));
    const tools = kinds.length > 1 ? `<select name="kind"><option value="">${t("AllKinds")}</option>${kinds.map((value) => `<option value="${escapeHTML(value)}"${value === kind ? " selected" : ""}>${label(value)}</option>`).join("")}</select>` : "";
    return this._drawCards(rows.filter((row) => !kind || kindOf(row) === kind), {
      selected: own.map((item) => item.name),
      tools,
      card: (row) => ({
        facts: kinds.length > 1 ? label(kindOf(row)) : "",
        body: `<p class="ffg-creator-blurb">${escapeHTML(plain(row.system.description, 170))}</p>`,
      }),
      action: (row, chosen) => (chosen
        ? button("remove-story", t("Remove"), { icon: "fa-solid fa-check", data: { id: own.find((item) => item.name === row.name).id }, css: "on" })
        : button("story", t("Add"), { data: { uuid: row.uuid }, css: "ffg-creator-main" })),
    });
  }

  /* ----- Species ----- */

  async _draw_species() {
    const own = this._item("species");
    const value = (row, key) => int(row.system.attributes?.[key]?.value);
    const open = own && SpeciesChoices.isOpen(own) ? `<p class="ffg-creator-open">${t("SpeciesOpen")} ${button("species-choices", t("Answer"), { icon: "fa-solid fa-list-check" })}</p>` : "";
    return open + await this._drawCards(this._rows.species, {
      selected: own ? [own.name] : [],
      card: (row) => {
        const tiles = Object.fromEntries(CHARACTERISTICS.map((key) => [key, value(row, key) || 2]));
        return {
          art: `<div class="ffg-creator-art">${picture(row.img) || `<b aria-hidden="true">${escapeHTML(row.name.charAt(0))}</b>`}</div>`,
          facts: t("SpeciesFacts", { xp: int(row.system.startingXP), wounds: value(row, "Wounds") + tiles.Brawn, strain: value(row, "Strain") + tiles.Willpower }),
          body: this._tiles(tiles) + this._chips([
            ...names(row.system.talents).map((name) => ({ name })),
            ...Object.values(row.system.abilities ?? {}).filter((entry) => entry?.name).map((entry) => ({ name: entry.name, tip: plain(entry.system?.description) })),
          ]),
        };
      },
      action: (row, chosen) => this._chooseButton(row, chosen, "species", t("Choose")),
    });
  }

  async _pickSpecies(uuid) {
    const own = this._item("species");
    if (own) {
      const bought = this.actor.effects.some((effect) => effect.name.startsWith("purchased-"));
      if (!await this._confirm(text("ChangeSpecies", { from: own.name }) + (bought ? ` ${text("ChangeSpeciesBought")}` : ""))) return;
    }
    const data = await this._copy(uuid);
    if (!data) return ui.notifications.warn(text("Gone"));
    await this._completeSpecies(data, uuid);
    if (own) await this._removeSpecies(own);
    await XpPurchase.grantSpeciesXp(this.actor, data);
    await this.actor.createEmbeddedDocuments("Item", [data]);
  }

  /**
   * An Items directory copy made before the importer read choices (a Human's two skills), natural weapons and the
   * cybernetics cap gets them from the compendium's species of its name. One with modifiers the compendium's lacks had
   * its ranks put in by hand: it gets no choices.
   */
  async _completeSpecies(data, uuid) {
    if (uuid.startsWith("Compendium.")) return;
    const key = shadowKey("species", data.name);
    for (const pack of game.packs) {
      if (pack.documentName !== "Item" || !pack.visible) continue;
      const entry = pack.index.find((other) => other.type === "species" && shadowKey("species", other.name) === key);
      if (!entry) continue;
      const twin = await pack.getDocument(entry._id);
      const modifiers = (system) => Object.values(system.attributes ?? {}).filter((attribute) => /skill/i.test(attribute?.modtype ?? "")).length;
      const own = foundry.utils.getProperty(data, `flags.${SCOPE}`) ?? {};
      for (const name of ["speciesChoices", "speciesWeapons", "cyberneticsCap"]) {
        const value = twin.flags?.[SCOPE]?.[name];
        if (value === undefined || own[name] !== undefined) continue;
        if (name === "speciesChoices" && modifiers(data.system) > modifiers(twin.system)) continue;
        foundry.utils.setProperty(data, `flags.${SCOPE}.${name}`, foundry.utils.deepClone(value));
      }
      return;
    }
  }

  /**
   * The old species' XP, talents and abilities are taken back by the deleteItem hook in swffg-main.js, after the delete.
   * The new one waits for the end of that: both write the XP log, and the talents are found by name.
   */
  async _removeSpecies(item) {
    let hook;
    const removed = new Promise((resolve) => {
      hook = Hooks.on("ffgSpeciesRemoved", (actor, species) => { if (actor === this.actor && species.id === item.id) resolve(true); });
    });
    try {
      await item.delete();
      const done = await Promise.race([removed, new Promise((resolve) => { setTimeout(resolve, 10000, false); })]);
      if (!done) throw new Error("the old species was not cleaned up in time");
    } finally {
      Hooks.off("ffgSpeciesRemoved", hook);
    }
  }

  /* ----- Career ----- */

  _skillNames(row) {
    return Object.values(row.system.careerSkills ?? {}).map((name) => skillKeyIn(this.actor.system.skills, name)).filter((key) => key && this.actor.system.skills[key]);
  }

  _drawRanks(item, list) {
    const chosen = this.creation[list] ?? [];
    const free = this._freeRanks(item);
    const cap = this._limit("creatorMaxSkill");
    return `<div class="ffg-creator-ranks">${this._careerSkills(item).map((key) => {
      const on = chosen.includes(key);
      const skill = this.actor.system.skills[key];
      const rank = int(skill.rank);
      const full = !on && (chosen.length >= free || (cap && rank >= cap));
      return `<button type="button" class="${on ? "on" : ""}" data-do="rank" data-list="${list}" data-skill="${escapeHTML(key)}" aria-pressed="${on}"${full ? " disabled" : ""}>
        <i class="fa-solid ${on ? "fa-check" : "fa-plus"}" inert></i> ${escapeHTML(this._skillLabel(key))} <small>${this._short(skill.characteristic)}</small> <b>${rank}</b></button>`;
    }).join("")}</div>`;
  }

  /** One of the four numbered parts of the career step. */
  _part(number, title, content, { done = false, count = "" } = {}) {
    return `<section class="ffg-creator-panel ffg-creator-part ${done ? "done" : ""}"><header><b>${number}</b><h3>${title}</h3><span>${count}</span></header>${content}</section>`;
  }

  _facts(...rows) {
    return rows.filter(([, value]) => value).map(([label, value]) => `<dl><dt>${label}</dt><dd>${escapeHTML(value)}</dd></dl>`).join("");
  }

  _careerFacts(row) {
    return this._facts([t("CareerSkills"), this._skillNames(row).map((key) => this._skillLabel(key)).join(" · ")], [t("Specializations"), names(row.system.specializations).sort().join(" · ")]);
  }

  _specializationFacts(row) {
    const first = [0, 1, 2, 3].map((index) => row.system.talents?.[`talent${index}`]?.name).filter(Boolean);
    return this._facts([t("BonusSkills"), this._skillNames(row).map((key) => this._skillLabel(key)).join(" · ")])
      + (first.length ? `<dl><dt>${t("FirstTalents")}</dt></dl>${this._chips([...new Set(first)].map((name) => ({ name })))}` : "");
  }

  /** The chosen career or specialization, or all there are to choose from. */
  _pickOrCards(type, own, rows, { facts, label, refuse = "" }) {
    if (own && !this._changing[type]) {
      const row = { uuid: own.uuid, name: own.name, system: own.system };
      return `<div class="ffg-creator-picked"><article class="ffg-creator-card chosen"><header><div><h3>${escapeHTML(own.name)}</h3></div>${this._chooseButton(row, true)}</header>${facts(row)}</article>
        ${button("change", t(type === "career" ? "OtherCareer" : "OtherSpecialization"), { icon: "fa-solid fa-rotate", data: { type }, disabled: Boolean(refuse), tip: refuse })}
        ${button("open-item", t("OpenSheet"), { icon: "fa-solid fa-diagram-project", data: { id: own.id } })}</div>`;
    }
    const cards = rows.map((row) => `<article class="ffg-creator-card ${row.name === own?.name ? "chosen" : ""}">
      <header><div><h3><a data-do="open-uuid" data-uuid="${escapeHTML(row.uuid)}" data-tooltip="${t("OpenSheet")}">${escapeHTML(row.name)}</a></h3></div>${this._chooseButton(row, row.name === own?.name, type, label, refuse)}</header>${facts(row)}</article>`).join("");
    return `<div class="ffg-creator-cards">${cards || `<p class="ffg-creator-empty">${t("NothingFound")}</p>`}</div>
      ${own ? button("change", t("KeepThis", { name: own.name }), { icon: "fa-solid fa-xmark", data: { type } }) : ""}`;
  }

  /** Career, its free ranks, the first specialization and its free ranks, on one page. */
  async _draw_career() {
    const career = this._item("career");
    const first = this._firstSpecialization;
    const waiting = (key) => `<p class="ffg-creator-empty">${t(key)}</p>`;
    const ranks = (item, list) => ({ used: (this.creation[list] ?? []).length, free: this._freeRanks(item) });
    const of = ({ used, free }) => `${used} / ${free}`;
    const careerRanks = ranks(career, "careerRanks");
    const specRanks = ranks(first, "specRanks");
    return `<div class="ffg-creator-parts" data-scroll="career">${this._drawPowerPicks()}
      ${this._part(1, t("Career"), this._pickOrCards("career", career, this._rows.career, { facts: (row) => this._careerFacts(row), label: t("Choose") }), { done: Boolean(career) })}
      ${this._part(2, t("CareerRanks"), career ? `<p>${t("CareerRanksNote", { free: careerRanks.free })}</p>${this._drawRanks(career, "careerRanks")}` : waiting("CareerFirst"),
    { done: career && careerRanks.used >= careerRanks.free, count: career ? of(careerRanks) : "" })}
      ${this._part(3, t("Specialization"), career ? this._pickOrCards("specialization", first, await this._firstSpecializations(), {
    facts: (row) => this._specializationFacts(row), label: t("ChooseFree"), refuse: this._specializations.length > 1 ? text("OnlyWhileFirst") : "",
  }) : waiting("CareerFirst"), { done: Boolean(first) })}
      ${this._part(4, t("SpecializationRanks"), first ? `<p>${t("SpecializationRanksNote", { free: specRanks.free })}</p>${this._drawRanks(first, "specRanks")}` : waiting("SpecializationFirst"),
    { done: first && specRanks.used >= specRanks.free, count: first ? of(specRanks) : "" })}</div>`;
  }

  /** Career Powers' picks that wait for an answer. */
  _drawPowerPicks() {
    return CareerPowers.openPicks(this.actor).map((pick) => `<p class="ffg-creator-open">${escapeHTML(pick.title)}
      ${button("power-pick", escapeHTML(pick.label), { icon: "fa-solid fa-gift", data: { id: pick.id } })}</p>`).join("");
  }

  async _pickCareer(uuid) {
    const own = this._item("career");
    const first = this._firstSpecialization;
    const data = await this._copy(uuid);
    if (!data) return ui.notifications.warn(text("Gone"));
    if (own) {
      const stays = !first || Object.values(data.system.specializations ?? {}).some((entry) => entry?.name === first.name);
      if (!stays && !this._mayRemove(first)) return;
      if (!await this._confirm(text(stays ? "ChangeCareer" : "ChangeCareerSpec", { from: own.name, spec: first?.name ?? "" }))) return;
      if (CareerPowers.heldChoices(own).length) return ui.notifications.warn(text("PowersFirst", { name: own.name }));
      if (!stays) await first.delete();
      await own.delete();
      await this._note({ careerRanks: [], ...(stays ? {} : { specRanks: [] }) });
      await this._syncRanks();
    }
    await this.actor.createEmbeddedDocuments("Item", [data]);
    this._changing.career = false;
  }

  /** A specialization can go once nothing in it is learned and nothing it gave is kept. */
  _mayRemove(item) {
    const learned = Object.values(item.system.talents ?? {}).some((talent) => TalentTree._bool(talent?.islearned));
    if (learned) ui.notifications.warn(text("TalentsFirst", { name: item.name }));
    else if (CareerPowers.heldChoices(item).length) ui.notifications.warn(text("PowersFirst", { name: item.name }));
    else return true;
    return false;
  }

  /* ----- Specialization ----- */

  /** The specializations the career lists. */
  async _firstSpecializations() {
    const offers = await this._specializationOffers();
    const listed = new Set(names(offers.inCareer));
    const rows = this._rows.specialization.filter((row) => listed.has(row.name));
    // an entry the career lists that no compendium or World Item of this name holds is still offered, by its own link
    for (const entry of Object.values(offers.inCareer)) {
      if (entry?.name && !rows.some((row) => row.name === entry.name)) rows.push({ uuid: entry.source, name: entry.name, type: "specialization", system: {} });
    }
    return rows;
  }

  async _specializationOffers() {
    this._offers ??= XpPurchase.specializationOffers(this.actor);
    return (await this._offers) ?? { inCareer: {}, outCareer: [], universal: [] };
  }

  async _pickSpecialization(uuid) {
    const own = this._firstSpecialization;
    const data = await this._copy(uuid);
    if (!data) return ui.notifications.warn(text("Gone"));
    if (own) {
      if (!this._mayRemove(own) || !await this._confirm(text("ChangeSpecialization", { from: own.name }))) return;
      await own.delete();
      await this._note({ specRanks: [] });
      await this._syncRanks();
    }
    await this.actor.createEmbeddedDocuments("Item", [data]);
    this._changing.specialization = false;
  }

  /* ----- Free ranks ----- */

  async _toggleRank(list, skill) {
    // the free ranks come first: a bought rank costs by the rank it reaches
    if (XpPurchase.lastPurchase(this.actor, `system.skills.${skill}.rank`)) {
      return ui.notifications.warn(text("RefundRankFirst", { skill: this._skillLabel(skill) }));
    }
    const chosen = [...(this.creation[list] ?? [])];
    const at = chosen.indexOf(skill);
    if (at >= 0) chosen.splice(at, 1);
    else {
      const item = list === "careerRanks" ? this._item("career") : this._firstSpecialization;
      const cap = this._limit("creatorMaxSkill");
      if (chosen.length >= this._freeRanks(item) || (cap && int(this.actor.system.skills[skill]?.rank) >= cap)) return;
      chosen.push(skill);
    }
    await this._note({ [list]: chosen });
    await this._syncRanks();
  }

  /** There is one, but for a moment when two people took the first rank together. */
  get _rankEffects() {
    return this.actor.effects.filter((effect) => effect.getFlag(SCOPE, RANKS_FLAG));
  }

  /** The effect that gives the free ranks, made to say what the two lists say. */
  async _syncRanks() {
    const ranks = {};
    for (const key of [...(this.creation.careerRanks ?? []), ...(this.creation.specRanks ?? [])]) ranks[key] = (ranks[key] ?? 0) + 1;
    const changes = Object.entries(ranks).map(([key, value]) => ({ key: `system.skills.${key}.rank`, type: AE_TYPES.ADD, value }));
    const [effect, ...extra] = this._rankEffects;
    const remove = (changes.length ? extra : [effect, ...extra]).filter(Boolean).map((other) => other.id);
    if (remove.length) await this.actor.deleteEmbeddedDocuments("ActiveEffect", remove);
    if (!changes.length) return null;
    if (effect) return effect.update({ system: { changes } });
    return this.actor.createEmbeddedDocuments("ActiveEffect", [{
      name: text("RanksEffect"), img: "icons/svg/upgrade.svg", changes, flags: { [SCOPE]: { [RANKS_FLAG]: true } },
    }]);
  }

  /* ----- Experience ----- */

  _pool(key) {
    const skill = this.actor.system.skills[key];
    const characteristic = int(this.actor.system.characteristics[skill.characteristic]?.value);
    const rank = int(skill.rank);
    const low = Math.min(characteristic, rank);
    return `<span class="ffg-creator-pool">${"<i class=\"pro\"></i>".repeat(low)}${"<i class=\"abi\"></i>".repeat(Math.max(characteristic, rank) - low)}</span>`;
  }

  async _draw_xp() {
    const { actor } = this;
    const available = XpPurchase.available(actor);
    // plus and minus, with the price and why not
    const steps = ({ path, cost, value, cap, buy, data }) => {
      const full = cap && value >= cap;
      return `${button("refund", "", { icon: "fa-solid fa-minus", data: { path }, disabled: !XpPurchase.lastPurchase(actor, path), tip: text("Refund") })}
        <b>${value}</b>
        ${button(buy, "", { icon: "fa-solid fa-plus", data, disabled: full || cost > available, tip: full ? text("AtLimit", { limit: cap }) : text("Cost", { cost }) })}
        <small>${full ? t("Limit") : `${cost} XP`}</small>`;
    };
    const maxCharacteristic = this._limit("creatorMaxCharacteristic") || int(setting("maxAttribute"));
    const maxSkill = this._limit("creatorMaxSkill") || int(setting("maxSkill"));
    const characteristics = CHARACTERISTICS.map((key) => `<div class="ffg-creator-char"><div>${steps({
      path: `system.characteristics.${key}.value`, cost: XpPurchase.characteristicCost(actor, key), value: int(actor.system.characteristics[key].value), cap: maxCharacteristic, buy: "buy-characteristic", data: { key },
    })}</div><span>${loc(`SWFFG.Characteristic${key}`)}</span></div>`).join("");
    const groups = SKILL_TYPES.map((type) => {
      const keys = Object.keys(actor.system.skills).filter((key) => (CONFIG.FFG.skills?.[key]?.type ?? actor.system.skills[key].type) === type)
        .sort((a, b) => this._skillLabel(a).localeCompare(this._skillLabel(b), game.i18n.lang));
      if (!keys.length) return "";
      return `<div><h3><span>${loc(`SWFFG.Skills${type}`)}</span><small>${loc("SWFFG.SkillsRoll")}</small><small>${loc("SWFFG.SkillsRank")}</small></h3>${keys.map((key) => {
        const skill = actor.system.skills[key];
        return `<div class="ffg-creator-skill ${skill.careerskill ? "career" : ""}"><span class="name"${skill.careerskill ? ` data-tooltip="${t("CareerSkill")}"` : ""}>${escapeHTML(this._skillLabel(key))} <em>${this._short(skill.characteristic)}</em></span>${this._pool(key)}
          <div>${steps({ path: `system.skills.${key}.rank`, cost: XpPurchase.skillCost(actor, key), value: int(skill.rank), cap: maxSkill, buy: "buy-skill", data: { key } })}</div></div>`;
      }).join("")}</div>`;
    }).join("");
    const block = (label, value) => `<div><span>${label}</span><b>${value}</b></div>`;
    return `<div class="ffg-creator-xp" data-scroll="xp">
      <div class="ffg-creator-chars">${characteristics}</div>
      <div class="ffg-creator-blocks">${block(t("Wounds"), int(actor.system.stats.wounds.max))}${block(t("Strain"), int(actor.system.stats.strain.max))}</div>
      <div class="ffg-creator-skills">${groups}</div>
      ${await this._drawTrees(available)}</div>`;
  }

  async _drawTrees(available) {
    const { actor } = this;
    const offers = await this._specializationOffers();
    const owned = new Set(this._specializations.map((item) => item.name));
    const options = (entries) => entries.filter((entry) => entry?.name && !owned.has(entry.name)).sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => `<option value="${escapeHTML(entry.source)}">${escapeHTML(entry.name)}</option>`).join("");
    const group = (label, entries) => {
      const inside = options(entries);
      return inside ? `<optgroup label="${label}">${inside}</optgroup>` : "";
    };
    const cost = XpPurchase.specializationCost(actor);
    const tree = (item, refundable) => `<li>${picture(item.img)}<span class="name">${escapeHTML(item.name)}</span>
      ${button("open-item", t("OpenTree"), { icon: "fa-solid fa-diagram-project", data: { id: item.id } })}
      ${refundable ? button("refund-item", "", { icon: "fa-solid fa-rotate-left", data: { id: item.id }, tip: text("Refund") }) : ""}</li>`;
    const specializations = this._specializations.map((item, index) => tree(item, index > 0)).join("");
    let html = `<div class="ffg-creator-trees"><div class="ffg-creator-panel"><h3>${t("Specializations")}</h3><ul>${specializations}</ul>
      ${this._item("career") && owned.size ? `<select name="new-specialization"${cost > available ? " disabled" : ""}><option value="">${t("BuySpecialization", { cost })}</option>
        ${group(t("InCareer"), Object.values(offers.inCareer))}${group(t("Universal"), offers.universal)}${group(t("OutOfCareer"), offers.outCareer)}</select>` : ""}</div>`;
    const rating = int(actor.system.stats.forcePool?.max);
    if (rating > 0) {
      const powers = actor.items.filter((item) => item.type === "forcepower");
      const known = new Set(powers.map((item) => item.name));
      const offered = (await XpPurchase.forcePowerOffers(actor)).filter((offer) => !known.has(offer.name) && !(offer.requiredForceRating > rating));
      html += `<div class="ffg-creator-panel"><h3>${t("ForcePowers", { rating })}</h3>${this._drawPowerPicks()}<ul>${powers.map((item) => tree(item, true)).join("")}</ul>
        <select name="new-power"><option value="">${t("BuyPower")}</option>${offered.map((offer) => `<option value="${escapeHTML(offer.source)}"${int(offer.cost) > available ? " disabled" : ""}>${escapeHTML(offer.name)} (${escapeHTML(offer.cost)} XP)${offer.careerPower ? " ★" : ""}</option>`).join("")}</select></div>`;
    }
    return `${html}</div>`;
  }

  async _buyTree(uuid, type) {
    const item = await fromUuid(uuid);
    if (item?.type !== type) return ui.notifications.warn(text("Gone"));
    const cost = type === "specialization" ? XpPurchase.specializationCost(this.actor) : CareerPowers.price(this.actor, item).cost;
    if (!await this._confirm(text("ConfirmBuy", { name: item.name, cost }))) return;
    if (!await XpPurchase.buyItem(this.actor, item, cost)) ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
  }

  /* ----- Gear ----- */

  /** An item without a price is somebody's own piece or not for sale: a free one would be anybody's. */
  _mayBuy(row) {
    if (this._ignoreLimits) return true;
    if (row.price <= 0) return false;
    const rarity = setting("creatorMaxRarity");
    return !(rarity > 0 && row.rarity > rarity) && (!row.restricted || setting("creatorRestricted"));
  }

  /** What was bought here, without entries whose item is gone. */
  get _bought() {
    return Object.fromEntries(Object.entries(this.creation.bought ?? {}).filter(([id]) => this.actor.items.has(id)));
  }

  _shopColumns(type) {
    const system = (row) => row.system;
    const stats = {
      weapon: [
        ["skill", (row) => this._skillLabel(skillKeyIn(this.actor.system.skills, system(row).skill?.value) ?? "")],
        ["damage", (row) => int(system(row).damage?.value)],
        ["crit", (row) => int(system(row).crit?.value) || "–"],
        ["range", (row) => String(system(row).range?.value ?? "")],
      ],
      armour: [["soak", (row) => int(system(row).soak?.value)], ["defence", (row) => int(system(row).defence?.value)]],
      gear: [],
    };
    return [["name", (row) => row.name], ...stats[type], ["encumbrance", (row) => row.encumbrance], ["rarity", (row) => row.rarity], ["price", (row) => row.price]];
  }

  async _draw_gear() {
    const { actor } = this;
    const shop = this._shop;
    const balance = CurrencyManager.getBalance(actor);
    const start = Math.max(0, int(setting("creatorMoney")));
    const money = start && !this.creation.money
      ? `<p class="ffg-creator-open">${t("MoneyWaiting")} ${button("money", t("TakeMoney", { money: CurrencyManager.format(start) }), { icon: "fa-solid fa-coins" })}</p>` : "";
    const columns = this._shopColumns(shop.type);
    const [, read] = columns.find(([key]) => key === shop.sort) ?? columns[0];
    const rows = this._found(this._rows[shop.type]).filter((row) => this._mayBuy(row) && !(shop.affordable && row.price > balance));
    rows.sort((a, b) => {
      const [x, y] = [read(a), read(b)];
      const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), game.i18n.lang, { numeric: true });
      return (shop.down ? -order : order) || a.name.localeCompare(b.name);
    });
    const head = columns.map(([key]) => `<th class="${key}" data-do="sort" data-key="${key}">${t(`Shop.${key}`)}${shop.sort === key ? ` <i class="fa-solid fa-caret-${shop.down ? "down" : "up"}" inert></i>` : ""}</th>`).join("");
    const body = rows.slice(0, ROWS).map((row) => `<tr>${columns.map(([key, cell]) => {
      if (key === "name") return `<td class="name"><div><span>${picture(row.img)}</span><a data-do="open-uuid" data-uuid="${escapeHTML(row.uuid)}">${escapeHTML(row.name)}</a></div></td>`;
      if (key === "rarity") return `<td>${row.rarity}${row.restricted ? ` <b class="restricted" data-tooltip="${t("Restricted")}">R</b>` : ""}</td>`;
      if (key === "price") return `<td class="price">${row.price.toLocaleString(game.i18n.lang)}</td>`;
      return `<td>${escapeHTML(cell(row))}</td>`;
    }).join("")}<td>${button("buy", t("Buy"), { data: { uuid: row.uuid }, disabled: row.price > balance })}</td></tr>`).join("");
    const bought = this._bought;
    const basket = Object.entries(bought).map(([id, entry]) => {
      const item = actor.items.get(id);
      return `<li>${picture(item.img)}<span class="name">${escapeHTML(item.name)}${entry.quantity > 1 ? ` ×${entry.quantity}` : ""}</span>
        <small>${(entry.price * entry.quantity).toLocaleString(game.i18n.lang)}</small>${button("give-back", "", { icon: "fa-solid fa-rotate-left", data: { id }, tip: text("GiveBack") })}</li>`;
    }).join("");
    return `${money}<div class="ffg-creator-shop">
      <div class="ffg-creator-shelf">
        <header>${GEAR.map((type) => `<button type="button" class="${type === shop.type ? "active" : ""}" data-do="shop" data-type="${type}">${t(`Shop.${type}`)}</button>`).join("")}
          ${this._searchBox()}<label class="ffg-creator-tick"><input type="checkbox" name="affordable"${shop.affordable ? " checked" : ""}> ${t("Affordable")}</label></header>
        <div class="ffg-creator-table" data-scroll="shop-${shop.type}"><table><thead><tr>${head}<th></th></tr></thead><tbody>${body}</tbody></table>
        ${rows.length > ROWS ? `<p class="ffg-creator-empty">${t("More", { count: rows.length - ROWS })}</p>` : rows.length ? "" : `<p class="ffg-creator-empty">${t("NothingFound")}</p>`}</div>
      </div>
      <aside class="ffg-creator-panel"><h3>${t("BoughtHere")}</h3><ul>${basket || `<li class="empty">${t("NothingBought")}</li>`}</ul></aside></div>`;
  }

  async _takeMoney() {
    const start = Math.max(0, int(setting("creatorMoney")));
    if (!start || this.creation.money) return;
    await this._note({ money: start });
    await CurrencyManager.add(this.actor, start);
  }

  async _buy(uuid) {
    const row = GEAR.flatMap((type) => this._rows[type]).find((entry) => entry.uuid === uuid);
    if (!row || !this._mayBuy(row)) return;
    const data = await this._copy(uuid);
    if (!data) return ui.notifications.warn(text("Gone"));
    // the price of the item as it is now, not as it was when the list was read
    const price = Math.max(0, int(data.system.price?.value));
    if (!CurrencyManager.canAfford(this.actor, price)) return ui.notifications.warn(text("TooDear"));
    const known = Object.entries(this._bought).find(([, entry]) => entry.uuid === uuid && entry.price === price);
    if (known) {
      const item = this.actor.items.get(known[0]);
      await CurrencyManager.deduct(this.actor, price);
      await item.update({ "system.quantity.value": int(item.system.quantity?.value) + 1 });
      await this._note({ [`bought.${known[0]}`]: { ...known[1], quantity: known[1].quantity + 1 } });
    } else {
      if (data.system.quantity) data.system.quantity.value = 1;
      if (data.system.equippable) data.system.equippable.equipped = false;
      await CurrencyManager.deduct(this.actor, price);
      const [item] = await this.actor.createEmbeddedDocuments("Item", [data]);
      if (!item) return CurrencyManager.add(this.actor, price);
      await this._note({ [`bought.${item.id}`]: { uuid, price, quantity: 1 } });
    }
  }

  /** One of a bought item back, for what it cost. */
  async _giveBack(id) {
    const entry = this._bought[id];
    const item = this.actor.items.get(id);
    if (!entry || !item) return;
    const left = int(item.system.quantity?.value) - 1;
    await this._note({ [`bought.${id}`]: entry.quantity > 1 ? { ...entry, quantity: entry.quantity - 1 } : foundry.data.operators.ForcedDeletion.create() });
    if (left > 0) await item.update({ "system.quantity.value": left });
    else await item.delete();
    await CurrencyManager.add(this.actor, entry.price);
  }

  /* ----- Review ----- */

  /** What is still open, by step. */
  _todo() {
    const { actor, creation } = this;
    const todo = [];
    const add = (step, key, data) => todo.push({ step, text: text(`Todo.${key}`, data) });
    const species = this._item("species");
    const career = this._item("career");
    const first = this._firstSpecialization;
    if (!actor.name || actor.name === text("NewName")) add("concept", "name");
    if (!species) add("species", "species");
    else if (SpeciesChoices.isOpen(species)) add("species", "speciesChoices");
    if (!career) add("career", "career");
    else if ((creation.careerRanks ?? []).length < this._freeRanks(career)) add("career", "ranks", { count: this._freeRanks(career) - (creation.careerRanks ?? []).length, name: career.name });
    if (!first) add("career", "specialization");
    else if ((creation.specRanks ?? []).length < this._freeRanks(first)) add("career", "ranks", { count: this._freeRanks(first) - (creation.specRanks ?? []).length, name: first.name });
    for (const pick of CareerPowers.openPicks(actor)) add("career", "power", { name: actor.items.get(pick.id).name });
    const xp = XpPurchase.available(actor);
    if (xp < 0) add("xp", "overspent", { xp: -xp });
    else if (xp >= 5) add("xp", "xp", { xp });
    if (int(setting("creatorMoney")) > 0 && !creation.money) add("gear", "money");
    return todo;
  }

  async _draw_review() {
    const todo = this._todo();
    const log = (this.actor.getFlag(SCOPE, "xpLog") ?? []).filter((entry) => entry.action === "purchased" && !entry.refunded && entry.xp?.cost > 0);
    const spent = log.reduce((sum, entry) => sum + int(entry.xp.cost), 0);
    const list = todo.map((entry) => `<li>${button("step", escapeHTML(entry.text), { icon: "fa-solid fa-circle-exclamation", data: { step: entry.step } })}</li>`).join("");
    const skills = Object.keys(this.actor.system.skills).filter((key) => int(this.actor.system.skills[key].rank) > 0)
      .sort((a, b) => this._skillLabel(a).localeCompare(this._skillLabel(b), game.i18n.lang))
      .map((key) => `<li><span class="name">${escapeHTML(this._skillLabel(key))}</span>${this._pool(key)}<b>${int(this.actor.system.skills[key].rank)}</b></li>`).join("");
    const owned = (type) => escapeHTML(this.actor.items.filter((item) => item.type === type).map((item) => item.name).join(", ")) || "–";
    return `<div class="ffg-creator-review" data-scroll="review">
      <div class="ffg-creator-panel"><h3>${t(todo.length ? "StillOpen" : "AllDone")}</h3><ul class="todo">${list || `<li><i class="fa-solid fa-circle-check" inert></i> ${t("NothingOpen")}</li>`}</ul>
        <p>${t("ReviewNote")}</p>
        <p><b>${t("SpentXP")}:</b> ${spent}</p>
        ${GEAR.map((type) => `<p><b>${t(`Shop.${type}`)}:</b> ${owned(type)}</p>`).join("")}
        ${button("sheet", t("OpenSheet"), { icon: "fa-solid fa-address-card" })}</div>
      <div class="ffg-creator-panel"><h3>${t("SkillsWithRanks")}</h3><ul class="skills">${skills || `<li>–</li>`}</ul></div></div>`;
  }

  async _finish() {
    const todo = this._todo();
    if (todo.length) {
      const list = todo.map((entry) => `<li>${escapeHTML(entry.text)}</li>`).join("");
      if (!await this._confirm(text("FinishOpen"), `<ul>${list}</ul>`)) return;
    }
    await this._note({ done: true, step: "review" });
    await this.close();
    this.actor.sheet.render(true);
  }

  /* ----- The character so far ----- */

  _drawSummary(todo) {
    const { actor } = this;
    const { stats, characteristics } = actor.system;
    const xp = XpPurchase.available(actor);
    const owned = (type) => actor.items.filter((item) => item.type === type).map((item) => item.name);
    const line = (label, value) => `<div class="line"><span>${label}</span><b>${escapeHTML(value) || "–"}</b></div>`;
    const stat = (label, value) => `<span>${label} <b>${value}</b></span>`;
    const named = this._step === "concept"
      ? `<h2>${escapeHTML(actor.name)}</h2>`
      : `<label><span>${t("CharacterName")}</span><input type="text" name="name" value="${escapeHTML(actor.name)}"></label>`;
    const morality = int(actor.system.morality?.value);
    const alignment = int(stats.forcePool?.max) > 0 && morality > 0 ? `<div class="ffg-creator-alignment"><div><i style="left:${Math.clamp(100 - morality, 0, 100)}%"></i></div>
      <p><span>${t("LightSide")}</span><small>${loc("SWFFG.DescriptionMorality")} ${morality}</small><span>${t("DarkSide")}</span></p></div>` : "";
    return `<aside class="ffg-creator-summary" data-scroll="summary">
      <header><button type="button" class="ffg-creator-face" data-do="portrait"${game.user.can("FILES_BROWSE") ? ` data-tooltip="${t("Portrait")}"` : " disabled"}><img src="${escapeHTML(actor.img)}" alt=""></button>${named}</header>
      ${line(t("Step.species"), owned("species").join(", "))}${line(t("Career"), owned("career").join(", "))}${line(t("Specialization"), owned("specialization").join(", "))}
      ${this._tiles(Object.fromEntries(CHARACTERISTICS.map((key) => [key, int(characteristics[key].value)])))}
      <div class="ffg-creator-thresholds">${stat(t("Wounds"), int(stats.wounds.max))}${stat(t("Strain"), int(stats.strain.max))}${stat(t("Shop.soak"), int(stats.soak.value))}
        ${stat(t("Shop.defence"), `${int(stats.defence.melee)}/${int(stats.defence.ranged)}`)}${stat(t("Shop.encumbrance"), `${int(stats.encumbrance.value)}/${int(stats.encumbrance.max)}`)}</div>
      <div class="ffg-creator-purse"><div class="${xp < 0 ? "over" : ""}"><b>${xp}</b><span>${t("XPOf", { total: int(actor.system.experience.total) })}</span></div>
        <div><b>${CurrencyManager.getBalance(actor).toLocaleString(game.i18n.lang)}</b><span>${t("Money")}</span></div></div>
      ${alignment}
      ${this._chips([...STORY.flatMap(owned), ...owned("ability")].map((name) => ({ name })))}
      <button type="button" class="ffg-creator-count" data-do="step" data-step="review">${todo.length ? t("OpenCount", { count: todo.length }) : `<i class="fa-solid fa-circle-check" inert></i> ${t("NothingOpen")}`}</button></aside>`;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  async _confirm(question, extra = "") {
    return (await DialogV2.confirm({
      window: { title: text("Title") }, classes: ["dialog", "starwarsffg"], content: `<p>${escapeHTML(question)}</p>${extra}`, rejectClose: false,
    })) === true;
  }

  /** One change at a time: a second click while one is being written is dropped. */
  async _run(change) {
    if (this._busy || !this.actor.verifyEditModeIsNotEnabled()) return;
    this._busy = true;
    const content = this.element?.querySelector(".window-content");
    content?.classList.add("busy");
    try {
      await change();
    } catch (err) {
      CONFIG.logger.error("Character Creator failed", err);
      ui.notifications.error(text("Failed"));
    } finally {
      this._busy = false;
      content?.classList.remove("busy");
      // while a button is held down, letting go of it draws
      if (this.rendered && !this._pressed) this.render();
    }
  }

  /** A text field. Never dropped like a second click is: somebody typing is in the next field already. */
  async _save(update) {
    if (!this.actor.verifyEditModeIsNotEnabled()) return this.render();
    return this.actor.update(update);
  }

  async _goTo(step) {
    if (!this._known(step)) return;
    this._step = step;
    this.render();
    // a GM looking around does not move the player's place
    if (!game.user.isGM || !game.users.some((user) => !user.isGM && user.active && this.actor.testUserPermission(user, "OWNER"))) await this._note({ step });
  }

  _onAction(action, data) {
    const { actor } = this;
    switch (action) {
      case "step": return this._goTo(data.step);
      case "show": this._shown[this._step] = this._shown[this._step] === data.uuid ? "" : data.uuid; return this.render();
      case "change": this._changing[data.type] = !this._changing[data.type]; return this.render();
      case "shop": this._shop.type = data.type; this._shop.sort = "name"; this._shop.down = false; return this.render();
      case "sort":
        this._shop.down = this._shop.sort === data.key && !this._shop.down;
        this._shop.sort = data.key;
        return this.render();
      case "open-uuid": return fromUuid(data.uuid).then((item) => item?.sheet?.render(true));
      case "open-item": return actor.items.get(data.id)?.sheet.render(true);
      case "sheet": return actor.sheet.render(true);
      case "portrait": return this._portrait();
      case "species-choices": return SpeciesChoices.ask(this._item("species"));
      case "power-pick": return CareerPowers.claim(actor.items.get(data.id));
      // the sheet's own refund of a whole tree, which asks and checks what hangs on it
      case "refund-item": {
        const item = actor.items.get(data.id);
        return item?.type === "forcepower" ? actor.sheet._refundForcePower(data.id) : actor.sheet._refundSpecialization(data.id);
      }
      case "species": return this._run(() => this._pickSpecies(data.uuid));
      case "career": return this._run(() => this._pickCareer(data.uuid));
      case "specialization": return this._run(() => this._pickSpecialization(data.uuid));
      case "rank": return this._run(() => this._toggleRank(data.list, data.skill));
      case "story": return this._run(async () => {
        const copy = await this._copy(data.uuid);
        if (copy) await actor.createEmbeddedDocuments("Item", [copy]);
      });
      case "remove-story": return this._run(() => actor.deleteEmbeddedDocuments("Item", [data.id]));
      case "buy-characteristic": return this._run(() => XpPurchase.buyCharacteristic(actor, data.key));
      case "buy-skill": return this._run(() => XpPurchase.buySkill(actor, data.key));
      case "refund": return this._run(() => XpPurchase.refund(actor, XpPurchase.lastPurchase(actor, data.path)));
      case "money": return this._run(() => this._takeMoney());
      case "buy": return this._run(() => this._buy(data.uuid));
      case "give-back": return this._run(() => this._giveBack(data.id));
      case "finish": return this._finish();
      default: return null;
    }
  }

  _onChange(field) {
    const { name, value, checked } = field;
    switch (name) {
      case "search": return null;
      case "follow":
        this._follow = checked;
        if (checked) this._step = this._known(this.creation.step) ?? this._step;
        return this.render();
      case "ignore": this._ignoreLimits = game.user.isGM && checked; return this.render();
      case "affordable": this._shop.affordable = checked; return this.render();
      case "player": return this._run(() => this._setPlayer(value));
      case "kind": this._kind[this._step] = value; return this.render();
      case "new-specialization": return value ? this._run(() => this._buyTree(value, "specialization")) : null;
      case "new-power": return value ? this._run(() => this._buyTree(value, "forcepower")) : null;
      case "name":
        if (!value.trim()) return this.render();
        // the token of a character nobody has placed yet goes by the same name
        return this._save({ name: value.trim(), "prototypeToken.name": value.trim() });
      default:
        return name?.startsWith("system.general.") ? this._save({ [name]: value }) : null;
    }
  }

  async _setPlayer(id) {
    if (!game.user.isGM) return;
    const { OWNER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const ownership = {};
    for (const user of game.users) if (!user.isGM && this.actor.ownership[user.id] === OWNER) ownership[user.id] = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
    if (id) ownership[id] = OWNER;
    await this.actor.update({ ownership });
  }

  _portrait() {
    return new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: this.actor.img,
      callback: (path) => this._run(() => this.actor.update({ img: path, "prototypeToken.texture.src": path })),
    }).browse();
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** Call during init. */
  static register() {
    const register = (key, data) => game.settings.register(SCOPE, key, {
      name: `SWFFG.Settings.tools.${key}.Name`, hint: `SWFFG.Settings.tools.${key}.Hint`, scope: "world", config: false, ...data,
    });
    register("creatorMoney", { type: Number, default: 500 });
    register("creatorMaxCharacteristic", { type: Number, default: 5 });
    register("creatorMaxSkill", { type: Number, default: 2 });
    register("creatorMaxRarity", { type: Number, default: 0 });
    register("creatorRestricted", { type: Boolean, default: false });
    register("creatorObligation", { type: Boolean, default: true });

    Hooks.on("renderActorDirectory", (_app, html) => {
      const actions = (html?.[0] ?? html)?.querySelector?.(".header-actions");
      if (!this.enabled || !game.user.can("ACTOR_CREATE") || !actions || actions.querySelector(".ffg-creator-new")) return;
      const open = document.createElement("button");
      open.type = "button";
      open.className = "ffg-creator-new";
      open.innerHTML = `<i class="fa-solid fa-user-astronaut" inert></i> ${t("New")}`;
      open.addEventListener("click", () => this.create());
      actions.append(open);
    });

    // the button in the title bar of a character still being made
    Hooks.on("renderApplicationV2", (app) => {
      const actor = app.document;
      if (actor?.documentName !== "Actor" || actor.type !== "character") return;
      const header = app.element?.querySelector(":scope > .window-header");
      const old = header?.querySelector(".ffg-creator-open-button");
      if (!this.wanted(actor)) return old?.remove();
      if (!header || old) return;
      const open = document.createElement("button");
      open.type = "button";
      open.className = "header-control icon fa-solid fa-user-astronaut ffg-creator-open-button";
      open.dataset.tooltip = text("Title");
      open.setAttribute("aria-label", text("Title"));
      open.addEventListener("click", () => this.open(actor));
      const close = header.querySelector('[data-action="close"]');
      if (close) close.before(open);
      else header.append(open);
    });

    const stale = (item) => {
      if (!item?.parent && LIBRARY_TYPES.has(item?.type)) {
        this._library = null;
        for (const app of this.windows.values()) app._rows = null;
      }
    };
    for (const verb of ["create", "update", "delete"]) Hooks.on(`${verb}Item`, stale);
  }
}
