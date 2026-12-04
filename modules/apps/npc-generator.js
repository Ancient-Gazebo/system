/**
 * NPC Generator (table tool).
 *
 * One window that builds a minion group, a rival or a nemesis:
 *   - characteristics set with pips or steppers;
 *   - wounds, strain and soak worked out from them (Auto) until a number is typed in, and the
 *     defences and Force rating as plain numbers; equipped armour's soak and defence are shown on top,
 *     as the actor will get them from the armour's own effects;
 *   - skills: group skills ticked for a minion group (rolled at the group's size minus one, as the
 *     sheet derives it), ranks set with pips for a rival or nemesis, each with the dice pool it makes;
 *   - an item browser over the world's items and every Item compendium, one tab per type (talents,
 *     Force powers, weapons, armour, gear, abilities), searchable, sortable and filterable, with each
 *     type's stats in its own columns (a weapon's skill, damage, crit, range, qualities, and the pool
 *     this NPC would roll it with) and the description a click away, without opening the item.
 *
 * Nothing is written until Create. The actor is then created with its stats and skills, and the picked
 * items are copied on the way a drop on the sheet copies them (ActorSheetFFG#_onDropItem): adjusted
 * values, non-inherent effects of weapons and armour switched off, malformed core durations removed.
 * An item flagged equipped turns its own effects on as it lands (ItemFFG#_syncEquipEffects), so armour
 * adds its soak and defence through them, as it would on any sheet; the armour's "(inherent)" effect
 * is set to its stats first, since imported armour mostly carries zeroes there. Weapon skills are
 * rewritten to the active skill list's keys ("Ranged: Light" -> "Ranged-Light" on a GOCK list), or
 * the attack would roll without the NPC's ranks.
 *
 * The browser reads compendium indexes with the fields it shows (`getIndex({fields})`), never whole
 * documents; a description is fetched when its row is opened. The Items directory is the source of
 * truth: a compendium entry with a World Item of the same type and name (or copied from it) is not
 * listed, only the World Item. The index is kept between openings and
 * marked stale when an item outside an actor is created, changed or deleted.
 */
import PopoutEditor from "../popout-editor.js";
import { escapeHTML, loc } from "../helpers/html.js";
import { systemSkillKey } from "../helpers/skill-keys.js";
import ModifierHelpers from "../helpers/modifiers.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { normalizeOggDudeBreaks } from "../helpers/oggdude-markup.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

const ENABLE_SETTING = "enableNpcGenerator";
const NPC_TYPES = ["minion", "rival", "nemesis"];
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const CHAR_PIPS = 6;
const CHAR_MAX = 7;
const SKILL_MAX = 5;
const GROUP_MAX = 20;
const QTY_MAX = 99;
const RANK_MAX = 10;
const ROW_PAGE = 250;
const ITEM_TABS = ["talent", "forcepower", "weapon", "armour", "gear", "ability"];
const TAB_ICONS = {
  talent: "fa-solid fa-star",
  forcepower: "fa-solid fa-hand-sparkles",
  weapon: "fa-solid fa-gun",
  armour: "fa-solid fa-shield-halved",
  gear: "fa-solid fa-toolbox",
  ability: "fa-solid fa-bolt",
};
/** Items that carry a quantity and an equipped switch. */
const EQUIPPABLE = new Set(["weapon", "armour", "gear"]);
const SKILL_TYPE_ORDER = ["General", "Combat", "Social", "Knowledge"];
const DEFAULT_IMG = {
  minion: "systems/starwarsffg/images/defaults/actors/minion.png",
  rival: "systems/starwarsffg/images/defaults/actors/rival.png",
  nemesis: "systems/starwarsffg/images/defaults/actors/nemesis.png",
};

/** The fields the browser shows, read from compendium indexes. */
const INDEX_FIELDS = [
  "img",
  "system.skill.value",
  "system.characteristic.value",
  "system.damage.value",
  "system.crit.value",
  "system.range.value",
  "system.encumbrance.value",
  "system.hardpoints.value",
  "system.price.value",
  "system.rarity.value",
  "system.rarity.isrestricted",
  "system.soak.value",
  "system.defence.value",
  "system.itemmodifier",
  "system.special.value",
  "system.activation.value",
  "system.ranks.ranked",
  "system.tier",
  "system.isForceTalent",
  "system.required_force_rating",
  "system.base_cost",
];

/**
 * What a derived stat comes to on Auto: a characteristic plus a number. The thresholds sit where the
 * published adversaries do (a stormtrooper's 5 wounds on Brawn 3, an officer's 12 on Brawn 2).
 */
const AUTO = {
  wounds: { minion: ["Brawn", 2], rival: ["Brawn", 10], nemesis: ["Brawn", 12] },
  strain: { nemesis: ["Willpower", 12] },
  soak: { minion: ["Brawn", 0], rival: ["Brawn", 0], nemesis: ["Brawn", 0] },
};

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

const int = (value, fallback = 0) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? number : fallback;
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const stripTags = (value) => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function charLabel(key) {
  return game.i18n.localize(CONFIG.FFG.characteristics?.[key]?.label ?? key);
}
function charAbbrev(key) {
  return game.i18n.localize(CONFIG.FFG.characteristics?.[key]?.abrev ?? key.slice(0, 2));
}
function skillLabel(key) {
  const skill = CONFIG.FFG.skills?.[key];
  return skill ? game.i18n.localize(skill.label ?? key) : String(key ?? "");
}
function skillTypeLabel(type) {
  const key = `SWFFG.Skills${type}`;
  const text = game.i18n.localize(key);
  return text === key ? type : text;
}
function rangeLabel(range) {
  return range ? game.i18n.localize(CONFIG.FFG.ranges?.[range]?.label ?? range) : "";
}
function activationLabel(activation) {
  return activation ? game.i18n.localize(CONFIG.FFG.activations?.[activation]?.label ?? activation) : "";
}

/**
 * Give a copied armour's "(inherent)" effect the armour's own soak and defence. Most imported armour
 * carries zeroes there (ItemHelpers.syncInherentStatEffect tells why), and that repair leaves
 * adversary-owned copies alone, since a stat block's soak usually counts the armour already. This
 * NPC's soak and defences leave the armour out, so its copy must carry the real values. Done on the
 * creation data: ItemFFG#_onCreate rewrites the effect's change list from its own snapshot as the item
 * lands, which undoes a correction made after the create.
 * @param {object} data the armour's creation data, changed in place
 */
function armourEffectStats(data) {
  const effect = data.effects?.find((e) => e.name === "(inherent)");
  // V14 keeps the list at system.changes (with a `changes` alias on top); V13 at changes
  const changes = effect?.system?.changes ?? effect?.changes;
  if (!Array.isArray(changes)) return;
  const wanted = [
    ["Defence", int(data.system?.defence?.value)],
    ["Soak", int(data.system?.soak?.value)],
  ];
  for (const [stat, value] of wanted) {
    for (const mod of ModifierHelpers.explodeMod("Stat", stat)) {
      const key = ModifierHelpers.getModKeyPath(mod.modType, mod.mod);
      if (!key) continue;
      const existing = changes.find((change) => change.key === key);
      if (existing) existing.value = value;
      else if (value) changes.push(changes[0] ? { ...changes[0], key, value } : { key, mode: AE_MODES.ADD, value });
    }
  }
}

/**
 * A weapon's skill as a key of the active skill list. Imported weapons can carry the OggDude name
 * ("Ranged: Light") where the list is keyed otherwise ("Ranged-Light"); rolled as it is, such a weapon
 * would miss the wielder's ranks, so the copy put on the NPC is given the list's key.
 */
function weaponSkillKey(value) {
  const raw = String(value ?? "");
  if (!raw || CONFIG.FFG.skills?.[raw]) return raw;
  return systemSkillKey(raw) ?? raw;
}

/** A pool of yellow and green dice for a characteristic and a rank, as the sheet builds it. */
function poolHTML(characteristic, rank) {
  const c = Math.max(0, int(characteristic));
  const r = Math.max(0, int(rank));
  const high = Math.max(c, r);
  const low = Math.min(c, r);
  if (!high) return "";
  return PopoutEditor.replaceDiceSymbols("[PR]".repeat(low) + "[AB]".repeat(high - low));
}

/** A weapon's qualities as short labels ("Pierce 2", "Stun Setting"). */
function qualityLabels(system) {
  const out = [];
  for (const mod of Array.isArray(system?.itemmodifier) ? system.itemmodifier : []) {
    if (!mod || mod.system?.showInQualities === false) continue;
    const name = stripTags(mod.name);
    if (!name) continue;
    const rank = int(mod.system?.rank);
    out.push(rank > 0 && !/\d$/.test(name) ? `${name} ${rank}` : name);
  }
  if (!out.length && system?.special?.value) {
    const special = stripTags(system.special.value);
    if (special) out.push(special);
  }
  return out;
}

/**
 * The browser's flat view of an item, from a compendium index entry or a world item's source.
 * @param {{uuid: string, name: string, img: string, type: string, system: object}} entry
 * @param {{key: string, label: string}} source
 */
/**
 * What makes a World Item and a compendium entry the same item for the browser: type and name, with
 * case, runs of spaces and compatibility characters ("…" against "...") ignored.
 */
function shadowKey(type, name) {
  return `${type}|${String(name ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()}`;
}

function makeRow(entry, source) {
  const s = entry.system ?? {};
  const row = {
    uuid: entry.uuid,
    name: String(entry.name ?? ""),
    img: entry.img || "icons/svg/item-bag.svg",
    type: entry.type,
    sourceKey: source.key,
    sourceLabel: source.label,
  };
  const words = [row.name];
  switch (row.type) {
    case "weapon":
      row.skill = weaponSkillKey(s.skill?.value);
      row.addChar = String(s.characteristic?.value ?? "");
      row.damage = int(s.damage?.value);
      row.crit = int(s.crit?.value);
      row.range = String(s.range?.value ?? "");
      row.qualities = qualityLabels(s);
      words.push(skillLabel(row.skill), rangeLabel(row.range), ...row.qualities);
      break;
    case "armour":
      row.defence = int(s.defence?.value);
      row.soak = int(s.soak?.value);
      break;
    case "talent":
      row.activation = String(s.activation?.value ?? "");
      row.ranked = Boolean(s.ranks?.ranked);
      row.tier = int(s.tier, 1);
      row.force = Boolean(s.isForceTalent);
      words.push(activationLabel(row.activation));
      break;
    case "forcepower":
      row.minForce = int(s.required_force_rating);
      row.cost = int(s.base_cost);
      break;
  }
  if (["weapon", "armour", "gear"].includes(row.type)) {
    row.enc = int(s.encumbrance?.value);
    row.hp = int(s.hardpoints?.value);
    row.price = int(s.price?.value);
    row.rarity = int(s.rarity?.value);
    row.restricted = Boolean(s.rarity?.isrestricted);
  }
  row.search = words.join(" ").toLocaleLowerCase();
  return row;
}

const compareText = (a, b) => String(a ?? "").localeCompare(String(b ?? ""), game.i18n.lang, { sensitivity: "base" });
const compareNumber = (a, b) => (Number(a) || 0) - (Number(b) || 0);

/* -------------------------------------------- */
/*  The window                                  */
/* -------------------------------------------- */

export default class NpcGenerator extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    /** The NPC being built and the browser's view. Kept on close, so a window closed by mistake reopens as it was. */
    this._state = NpcGenerator._savedState ?? NpcGenerator.defaultState();
    /** @type {?object[]} the browser's rows, null until read */
    this._rows = null;
    this._loading = false;
    this._busy = false;
    /** uuid -> enriched description */
    this._descriptions = new Map();
  }

  static instance = null;
  static _savedState = null;
  static _indexPromise = null;
  static _indexDirty = false;
  static _lastFolder = "";

  static DEFAULT_OPTIONS = {
    id: "ffg-npc-generator",
    classes: ["starwarsffg", "ffg-npc-generator"],
    tag: "div",
    window: { title: "SWFFG.NpcGen.Title", icon: "fa-solid fa-user-plus", resizable: true },
    position: { width: 1200, height: 820 },
  };

  static defaultState() {
    return {
      type: "rival",
      name: "",
      img: "",
      folder: NpcGenerator._lastFolder ?? "",
      groupSize: 3,
      characteristics: Object.fromEntries(CHARACTERISTICS.map((key) => [key, 2])),
      // null: Auto
      stats: { wounds: null, strain: null, soak: null, melee: 0, ranged: 0, force: 0 },
      ranks: {},
      groupSkills: new Set(),
      items: [],
      skillFilter: "",
      chosenOnly: false,
      tab: "weapon",
      search: "",
      source: "all",
      filter: { weapon: "", talent: "" },
      sort: {},
      limit: ROW_PAGE,
      expanded: new Set(),
    };
  }

  static get enabled() {
    try {
      return Boolean(game.settings.get("starwarsffg", ENABLE_SETTING));
    } catch (err) {
      return true;
    }
  }

  /** Whether the current user may build NPCs: the GM, or anyone allowed to create actors. */
  static get allowed() {
    return Boolean(game.user?.isGM || game.user?.can?.("ACTOR_CREATE"));
  }

  /** Macro entry point: `game.ffg.NpcGenerator.open()`. */
  static open() {
    if (!this.enabled) return null;
    if (!this.allowed) {
      ui.notifications.warn(game.i18n.localize("SWFFG.NpcGen.Errors.NoPermission"));
      return null;
    }
    if (!this.instance) {
      const height = Math.min(this.DEFAULT_OPTIONS.position.height, Math.max(480, window.innerHeight - 80));
      const width = Math.min(this.DEFAULT_OPTIONS.position.width, Math.max(760, window.innerWidth - 120));
      this.instance = new this({ position: { width, height } });
    }
    this.instance.render({ force: true });
    return this.instance;
  }

  /** @override */
  async close(options) {
    NpcGenerator._savedState = this._state;
    NpcGenerator.instance = null;
    return super.close(options);
  }

  /* -------------------------------------------- */
  /*  The item index                              */
  /* -------------------------------------------- */

  /** The browser's rows: world items and every visible Item compendium, read once and kept. */
  static index(force = false) {
    if (force || this._indexDirty) {
      this._indexPromise = null;
      this._indexDirty = false;
    }
    this._indexPromise ??= this._buildIndex().catch((err) => {
      this._indexPromise = null;
      throw err;
    });
    return this._indexPromise;
  }

  static async _buildIndex() {
    const types = new Set(ITEM_TABS);
    const rows = [];
    const world = { key: "world", label: game.i18n.localize("SWFFG.NpcGen.World") };
    // The Items directory is the source of truth: a compendium entry is left out when a World Item
    // this user can see has the same type and name, or was copied from it. Otherwise most items are
    // listed twice, the world's (often corrected) copy and the compendium's original.
    const shadowed = new Set();
    for (const item of game.items ?? []) {
      if (!types.has(item.type) || !item.visible) continue;
      rows.push(makeRow({ uuid: item.uuid, name: item.name, img: item.img, type: item.type, system: item._source?.system }, world));
      shadowed.add(shadowKey(item.type, item.name));
      const copiedFrom = item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
      if (copiedFrom) shadowed.add(copiedFrom);
    }
    const packs = [...game.packs].filter((pack) => pack.documentName === "Item" && pack.visible);
    const results = await Promise.allSettled(packs.map((pack) => pack.getIndex({ fields: INDEX_FIELDS })));
    results.forEach((result, index) => {
      const pack = packs[index];
      if (result.status !== "fulfilled") {
        CONFIG.logger?.warn?.(`NPC Generator: could not read ${pack.collection}`, result.reason);
        return;
      }
      const source = { key: pack.collection, label: pack.title };
      for (const entry of result.value) {
        if (!types.has(entry.type)) continue;
        const uuid = entry.uuid ?? pack.getUuid?.(entry._id) ?? `Compendium.${pack.collection}.Item.${entry._id}`;
        if (shadowed.has(uuid) || shadowed.has(shadowKey(entry.type, entry.name))) continue;
        rows.push(makeRow({ ...entry, uuid }, source));
      }
    });
    return rows;
  }

  async _loadIndex(force = false) {
    this._loading = true;
    this._paint("results");
    try {
      this._rows = await NpcGenerator.index(force);
    } catch (err) {
      console.error("Star Wars FFG | NPC Generator could not read the items", err);
      this._rows = [];
    }
    this._loading = false;
    // a source that is gone after a reload falls back to every source
    if (this._state.source !== "all" && !this._rows.some((row) => row.sourceKey === this._state.source)) this._state.source = "all";
    this._paint("sources", "tabs", "filter", "results");
  }

  /* -------------------------------------------- */
  /*  Derived values                              */
  /* -------------------------------------------- */

  /** A derived stat's Auto value, or null when the NPC type has no such stat. */
  _auto(stat) {
    const rule = AUTO[stat]?.[this._state.type];
    if (!rule) return null;
    return Math.max(0, int(this._state.characteristics[rule[0]]) + rule[1]);
  }

  /** A stat as it will be written: the typed number, else Auto. */
  _stat(stat) {
    const value = this._state.stats[stat];
    if (value === null || value === undefined) return this._auto(stat) ?? 0;
    return Math.max(0, int(value));
  }

  /** The rank a skill is rolled at: the group's size minus one for a minion's group skill. */
  _rankFor(key) {
    const state = this._state;
    if (state.type === "minion") return state.groupSkills.has(key) ? clamp(state.groupSize - 1, 0, SKILL_MAX) : 0;
    return clamp(int(state.ranks[key]), 0, SKILL_MAX);
  }

  /** The pool this NPC rolls for a skill, as dice symbols. */
  _poolFor(key) {
    const skill = CONFIG.FFG.skills?.[key];
    if (!skill) return "";
    return poolHTML(this._state.characteristics[skill.characteristic], this._rankFor(key));
  }

  /** What the picked, equipped armour adds to soak and defence. */
  _armourBonus() {
    const bonus = { soak: 0, defence: 0 };
    for (const entry of this._state.items) {
      if (entry.row.type !== "armour" || !entry.equipped) continue;
      bonus.soak += int(entry.row.soak);
      bonus.defence += int(entry.row.defence);
    }
    return bonus;
  }

  /** The skills on the current skill list, with type and characteristic. */
  _skills() {
    return Object.entries(CONFIG.FFG.skills ?? {}).map(([key, skill]) => ({
      key,
      label: game.i18n.localize(skill.label ?? key),
      characteristic: skill.characteristic,
      type: skill.type || "General",
    }));
  }

  _chosenSkills() {
    const state = this._state;
    if (state.type === "minion") return [...state.groupSkills].filter((key) => CONFIG.FFG.skills?.[key]);
    return Object.keys(state.ranks).filter((key) => int(state.ranks[key]) > 0 && CONFIG.FFG.skills?.[key]);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _renderHTML() {
    const root = document.createElement("div");
    root.className = "ffg-npcgen-body";
    root.innerHTML = `
      <section class="ffg-npcgen-build">
        <div data-section="identity"></div>
        <h3 class="ffg-npcgen-heading">${loc("SWFFG.NpcGen.Section.Characteristics")}</h3>
        <div data-section="characteristics"></div>
        <h3 class="ffg-npcgen-heading">${loc("SWFFG.NpcGen.Section.Derived")}</h3>
        <div data-section="derived"></div>
        <div class="ffg-npcgen-heading ffg-npcgen-skill-head">
          <h3>${loc("SWFFG.NpcGen.Section.Skills")}</h3>
          <input type="search" name="skillFilter" placeholder="${loc("SWFFG.NpcGen.SkillFilter")}" value="${escapeHTML(this._state.skillFilter)}" />
          <label class="ffg-npcgen-check"><input type="checkbox" name="chosenOnly" ${this._state.chosenOnly ? "checked" : ""} /> ${loc("SWFFG.NpcGen.ChosenOnly")}</label>
          <button type="button" class="ffg-npcgen-small" data-npc="clear-skills">${loc("SWFFG.NpcGen.ClearSkills")}</button>
        </div>
        <p class="ffg-npcgen-hint" data-section="skill-hint"></p>
        <div data-section="skills"></div>
      </section>
      <section class="ffg-npcgen-browser">
        <nav class="ffg-npcgen-tabs" data-section="tabs"></nav>
        <div class="ffg-npcgen-toolbar">
          <input type="search" name="search" placeholder="${loc("SWFFG.NpcGen.Search")}" value="${escapeHTML(this._state.search)}" />
          <select name="source" data-section="sources"></select>
          <span class="ffg-npcgen-filter" data-section="filter"></span>
          <button type="button" class="ffg-npcgen-icon" data-npc="refresh" data-tooltip="${loc("SWFFG.NpcGen.Refresh")}"><i class="fa-solid fa-rotate"></i></button>
        </div>
        <div class="ffg-npcgen-results" data-section="results"></div>
        <div class="ffg-npcgen-loadout">
          <div class="ffg-npcgen-loadout-head" data-section="loadout-head"></div>
          <div class="ffg-npcgen-loadout-list" data-section="loadout"></div>
        </div>
      </section>
      <footer class="ffg-npcgen-footer" data-section="footer"></footer>`;
    this._root = root;
    this._paint("identity", "characteristics", "derived", "skill-hint", "skills", "tabs", "sources", "filter", "results", "loadout", "footer");
    return root;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  /** Redraw some sections of the window in place. */
  _paint(...sections) {
    const root = this._root;
    if (!root) return;
    for (const section of new Set(sections)) {
      const element = root.querySelector(`[data-section="${section}"]`);
      if (!element) continue;
      switch (section) {
        case "identity":
          element.innerHTML = this._identityHTML();
          break;
        case "characteristics":
          element.innerHTML = this._characteristicsHTML();
          break;
        case "derived":
          element.innerHTML = this._derivedHTML();
          break;
        case "skill-hint":
          element.innerHTML = this._skillHintHTML();
          break;
        case "skills":
          element.innerHTML = this._skillsHTML();
          break;
        case "tabs":
          element.innerHTML = this._tabsHTML();
          break;
        case "sources":
          element.innerHTML = this._sourcesHTML();
          break;
        case "filter":
          element.innerHTML = this._filterHTML();
          break;
        case "results":
          element.innerHTML = this._resultsHTML();
          this._fillOpenDescriptions();
          break;
        case "loadout":
          root.querySelector('[data-section="loadout-head"]').innerHTML = this._loadoutHeadHTML();
          element.innerHTML = this._loadoutHTML();
          break;
        case "footer":
          element.innerHTML = this._footerHTML();
          break;
      }
    }
  }

  /** Everything that follows the characteristics, the skills, the type or the group size. */
  _paintBuild() {
    this._paint("identity", "characteristics", "derived", "skill-hint", "skills", "loadout", "footer");
    if (this._state.tab === "weapon") this._paint("results");
  }

  _identityHTML() {
    const state = this._state;
    const img = state.img || DEFAULT_IMG[state.type];
    const folders = (game.folders?.filter((folder) => folder.type === "Actor") ?? [])
      .map((folder) => {
        const path = [...(folder.ancestors ?? [])].reverse().map((parent) => parent.name);
        path.push(folder.name);
        return { id: folder.id, path: path.join(" / ") };
      })
      .sort((a, b) => compareText(a.path, b.path));
    const folderOptions = [`<option value="">${loc("SWFFG.NpcGen.NoFolder")}</option>`]
      .concat(folders.map((folder) => `<option value="${folder.id}" ${folder.id === state.folder ? "selected" : ""}>${escapeHTML(folder.path)}</option>`))
      .join("");
    const types = NPC_TYPES.map((type) => `<button type="button" class="${type === state.type ? "active" : ""}" data-npc="type" data-type="${type}">${loc(`TYPES.Actor.${type}`)}</button>`).join("");
    const group =
      state.type === "minion"
        ? `<div class="ffg-npcgen-group">
            <span>${loc("SWFFG.NpcGen.GroupSize")}</span>
            <span class="ffg-npcgen-stepper">
              <button type="button" data-npc="group-step" data-step="-1">&minus;</button>
              <b>${state.groupSize}</b>
              <button type="button" data-npc="group-step" data-step="1">+</button>
            </span>
          </div>`
        : "";
    return `
      <div class="ffg-npcgen-identity">
        <img class="ffg-npcgen-portrait" src="${escapeHTML(img)}" alt="" data-npc="image" data-tooltip="${loc("SWFFG.NpcGen.Portrait")}" />
        <div class="ffg-npcgen-identity-fields">
          <input type="text" name="name" value="${escapeHTML(state.name)}" placeholder="${loc(`SWFFG.NpcGen.DefaultName.${state.type}`)}" />
          <div class="ffg-npcgen-types">${types}</div>
          <div class="ffg-npcgen-identity-row">
            <label class="ffg-npcgen-folder"><span>${loc("SWFFG.NpcGen.Folder")}</span><select name="folder">${folderOptions}</select></label>
            ${group}
          </div>
          <p class="ffg-npcgen-hint">${loc(`SWFFG.NpcGen.TypeHint.${state.type}`)}</p>
        </div>
      </div>`;
  }

  _characteristicsHTML() {
    const values = this._state.characteristics;
    const cards = CHARACTERISTICS.map((key) => {
      const value = int(values[key]);
      const pips = Array.from({ length: CHAR_PIPS }, (_unused, index) => {
        const pip = index + 1;
        return `<button type="button" class="ffg-npcgen-pip${pip <= value ? " on" : ""}" data-npc="char-pip" data-char="${key}" data-value="${pip}" aria-label="${pip}"></button>`;
      }).join("");
      return `
        <div class="ffg-npcgen-char" data-char="${key}">
          <span class="ffg-npcgen-char-label">${escapeHTML(charLabel(key))}</span>
          <span class="ffg-npcgen-stepper">
            <button type="button" data-npc="char-step" data-char="${key}" data-step="-1">&minus;</button>
            <b class="ffg-npcgen-char-value">${value}</b>
            <button type="button" data-npc="char-step" data-char="${key}" data-step="1">+</button>
          </span>
          <span class="ffg-npcgen-pips">${pips}</span>
        </div>`;
    }).join("");
    const presets = [1, 2, 3, 4].map((value) => `<button type="button" class="ffg-npcgen-small" data-npc="char-all" data-value="${value}">${value}</button>`).join("");
    return `<div class="ffg-npcgen-chars">${cards}</div>
      <div class="ffg-npcgen-presets"><span>${loc("SWFFG.NpcGen.SetAll")}</span>${presets}</div>`;
  }

  _derivedHTML() {
    const state = this._state;
    const armour = this._armourBonus();
    const cell = (stat, label) => {
      const auto = this._auto(stat);
      const manual = state.stats[stat] !== null && state.stats[stat] !== undefined;
      const canAuto = auto !== null;
      const value = this._stat(stat);
      return `
        <div class="ffg-npcgen-stat${canAuto && !manual ? " auto" : ""}" data-stat="${stat}">
          <label>${escapeHTML(label)}</label>
          <span class="ffg-npcgen-stat-input">
            <input type="number" min="0" step="1" name="stat-${stat}" value="${value}" />
            ${canAuto ? `<button type="button" class="ffg-npcgen-icon ffg-npcgen-reset" data-npc="stat-reset" data-stat="${stat}" data-tooltip="${loc("SWFFG.NpcGen.ResetAuto")}"><i class="fa-solid fa-wand-magic-sparkles"></i></button>` : ""}
          </span>
          <small class="ffg-npcgen-stat-note">${this._statNote(stat, armour)}</small>
        </div>`;
    };
    const cells = [cell("wounds", game.i18n.localize(state.type === "minion" ? "SWFFG.NpcGen.Stat.WoundsMinion" : "SWFFG.NpcGen.Stat.Wounds"))];
    if (state.type === "nemesis") cells.push(cell("strain", game.i18n.localize("SWFFG.NpcGen.Stat.Strain")));
    cells.push(
      cell("soak", game.i18n.localize("SWFFG.NpcGen.Stat.Soak")),
      cell("melee", game.i18n.localize("SWFFG.NpcGen.Stat.MeleeDefence")),
      cell("ranged", game.i18n.localize("SWFFG.NpcGen.Stat.RangedDefence")),
      cell("force", game.i18n.localize("SWFFG.NpcGen.Stat.Force")),
    );
    return `<div class="ffg-npcgen-derived">${cells.join("")}</div>`;
  }

  /** The line under a derived stat: its Auto rule, the group's total, what armour adds. */
  _statNote(stat, armour = this._armourBonus()) {
    const state = this._state;
    const parts = [];
    const rule = AUTO[stat]?.[state.type];
    const manual = state.stats[stat] !== null && state.stats[stat] !== undefined;
    if (rule && !manual) parts.push(rule[1] ? `${charLabel(rule[0])} + ${rule[1]}` : charLabel(rule[0]));
    if (stat === "wounds" && state.type === "minion") parts.push(game.i18n.format("SWFFG.NpcGen.GroupWounds", { total: this._stat("wounds") * state.groupSize }));
    if (stat === "soak" && armour.soak) parts.push(game.i18n.format("SWFFG.NpcGen.WithArmour", { total: this._stat("soak") + armour.soak }));
    if ((stat === "melee" || stat === "ranged") && armour.defence) parts.push(game.i18n.format("SWFFG.NpcGen.WithArmour", { total: this._stat(stat) + armour.defence }));
    return escapeHTML(parts.join(" · ")) || "&nbsp;";
  }

  /** Refresh the derived stats' notes and Auto marks without redrawing their inputs (one may have focus). */
  _refreshDerivedNotes() {
    const armour = this._armourBonus();
    for (const cell of this._root?.querySelectorAll(".ffg-npcgen-stat") ?? []) {
      const stat = cell.dataset.stat;
      const manual = this._state.stats[stat] !== null && this._state.stats[stat] !== undefined;
      cell.classList.toggle("auto", this._auto(stat) !== null && !manual);
      const note = cell.querySelector(".ffg-npcgen-stat-note");
      if (note) note.innerHTML = this._statNote(stat, armour);
    }
  }

  _skillHintHTML() {
    const state = this._state;
    if (state.type === "minion") return loc("SWFFG.NpcGen.GroupSkillHint", { rank: clamp(state.groupSize - 1, 0, SKILL_MAX) });
    return loc("SWFFG.NpcGen.RankHint");
  }

  _skillsHTML() {
    const state = this._state;
    const minion = state.type === "minion";
    const terms = state.skillFilter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const groups = new Map();
    for (const skill of this._skills()) {
      const chosen = minion ? state.groupSkills.has(skill.key) : int(state.ranks[skill.key]) > 0;
      if (state.chosenOnly && !chosen) continue;
      const haystack = `${skill.label} ${charLabel(skill.characteristic)}`.toLocaleLowerCase();
      if (!terms.every((term) => haystack.includes(term))) continue;
      if (!groups.has(skill.type)) groups.set(skill.type, []);
      groups.get(skill.type).push({ ...skill, chosen });
    }
    if (!groups.size) return `<p class="ffg-npcgen-empty">${loc("SWFFG.NpcGen.NoSkills")}</p>`;
    const order = (type) => {
      const index = SKILL_TYPE_ORDER.indexOf(type);
      return index < 0 ? SKILL_TYPE_ORDER.length : index;
    };
    const blocks = [...groups.entries()]
      .sort(([a], [b]) => order(a) - order(b) || compareText(skillTypeLabel(a), skillTypeLabel(b)))
      .map(([type, skills]) => {
        const rows = skills
          .map((skill) => {
            const abbrev = `<small>(${escapeHTML(charAbbrev(skill.characteristic))})</small>`;
            const pool = `<span class="ffg-npcgen-pool">${this._poolFor(skill.key)}</span>`;
            if (minion) {
              return `<div class="ffg-npcgen-skill${skill.chosen ? " chosen" : ""}" data-skill="${escapeHTML(skill.key)}" data-npc="group-toggle">
                <i class="${skill.chosen ? "fa-solid fa-square-check" : "fa-regular fa-square"}"></i>
                <span class="ffg-npcgen-skill-name">${escapeHTML(skill.label)} ${abbrev}</span>${pool}</div>`;
            }
            const rank = int(state.ranks[skill.key]);
            const pips = Array.from({ length: SKILL_MAX }, (_unused, index) => {
              const pip = index + 1;
              return `<button type="button" class="ffg-npcgen-pip${pip <= rank ? " on" : ""}" data-npc="skill-pip" data-value="${pip}" aria-label="${pip}"></button>`;
            }).join("");
            return `<div class="ffg-npcgen-skill${skill.chosen ? " chosen" : ""}" data-skill="${escapeHTML(skill.key)}">
              <span class="ffg-npcgen-skill-name">${escapeHTML(skill.label)} ${abbrev}</span>
              <span class="ffg-npcgen-pips">${pips}</span>${pool}</div>`;
          })
          .join("");
        return `<div class="ffg-npcgen-skill-group"><h4>${escapeHTML(skillTypeLabel(type))}</h4>${rows}</div>`;
      })
      .join("");
    return `<div class="ffg-npcgen-skills${minion ? " minion" : ""}">${blocks}</div>`;
  }

  /* -------------------------------------------- */
  /*  The browser                                 */
  /* -------------------------------------------- */

  /** Rows matching the search and the source, before the tab's own filter. */
  _matching() {
    if (!this._rows) return [];
    const state = this._state;
    const terms = state.search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return this._rows.filter((row) => (state.source === "all" || row.sourceKey === state.source) && terms.every((term) => row.search.includes(term)));
  }

  _tabsHTML() {
    const counts = {};
    for (const row of this._matching()) counts[row.type] = (counts[row.type] ?? 0) + 1;
    return ITEM_TABS.map((tab) => `
      <button type="button" class="${tab === this._state.tab ? "active" : ""}" data-npc="tab" data-tab="${tab}">
        <i class="${TAB_ICONS[tab]}"></i> ${loc(`SWFFG.NpcGen.Tab.${tab}`)}${this._rows ? ` <span class="ffg-npcgen-count">${counts[tab] ?? 0}</span>` : ""}
      </button>`).join("");
  }

  _sourcesHTML() {
    const sources = new Map();
    for (const row of this._rows ?? []) if (!sources.has(row.sourceKey)) sources.set(row.sourceKey, row.sourceLabel);
    const entries = [...sources.entries()].sort(([keyA, a], [keyB, b]) => (keyA === "world" ? -1 : keyB === "world" ? 1 : compareText(a, b)));
    return [`<option value="all">${loc("SWFFG.NpcGen.AllSources")}</option>`]
      .concat(entries.map(([key, label]) => `<option value="${escapeHTML(key)}" ${key === this._state.source ? "selected" : ""}>${escapeHTML(label)}</option>`))
      .join("");
  }

  _filterHTML() {
    const state = this._state;
    const rows = (this._rows ?? []).filter((row) => row.type === state.tab);
    if (state.tab === "weapon") {
      const skills = [...new Set(rows.map((row) => row.skill).filter(Boolean))].sort((a, b) => compareText(skillLabel(a), skillLabel(b)));
      const options = skills.map((key) => `<option value="${escapeHTML(key)}" ${key === state.filter.weapon ? "selected" : ""}>${escapeHTML(skillLabel(key))}</option>`).join("");
      return `<select name="filter-weapon"><option value="">${loc("SWFFG.NpcGen.AllSkills")}</option>${options}</select>`;
    }
    if (state.tab === "talent") {
      const activations = [...new Set(rows.map((row) => row.activation).filter(Boolean))].sort((a, b) => compareText(activationLabel(a), activationLabel(b)));
      const options = activations.map((key) => `<option value="${escapeHTML(key)}" ${key === state.filter.talent ? "selected" : ""}>${escapeHTML(activationLabel(key))}</option>`).join("");
      return `<select name="filter-talent"><option value="">${loc("SWFFG.NpcGen.AllActivations")}</option>${options}</select>`;
    }
    return "";
  }

  /**
   * The columns of a tab: a header label (and its full name as a tooltip), a sort key and a cell.
   * @returns {{key: string, label: string, tip?: string, cls?: string, sort: function, cell: function, text?: boolean}[]}
   */
  _columns(tab) {
    const dash = '<span class="ffg-npcgen-dash">&ndash;</span>';
    const number = (value) => (value ? String(value) : dash);
    const col = (key, short, extra = {}) => ({ key, label: game.i18n.localize(`SWFFG.NpcGen.Col.${short}`), tip: game.i18n.localize(`SWFFG.NpcGen.ColTip.${short}`), cls: "num", sort: (row) => row[key], cell: (row) => number(row[key]), ...extra });
    const price = col("price", "Price", { cell: (row) => (row.price ? row.price.toLocaleString(game.i18n.lang) : dash) });
    const rarity = col("rarity", "Rarity", {
      cell: (row) => `${row.rarity ?? 0}${row.restricted ? ` <span class="ffg-npcgen-restricted" data-tooltip="${loc("SWFFG.NpcGen.Restricted")}">R</span>` : ""}`,
    });
    const characteristics = this._state.characteristics;
    switch (tab) {
      case "weapon":
        return [
          col("skill", "Skill", { cls: "text", text: true, sort: (row) => skillLabel(row.skill), cell: (row) => escapeHTML(skillLabel(row.skill)) || dash }),
          col("damage", "Damage", {
            cell: (row) => {
              if (!row.addChar) return String(row.damage);
              const total = row.damage + int(characteristics[row.addChar]);
              return `+${row.damage} <small data-tooltip="${escapeHTML(charLabel(row.addChar))}">(${total})</small>`;
            },
          }),
          col("crit", "Crit"),
          // sorted by distance, not by name
          col("range", "Range", { cls: "text", sort: (row) => ["Engaged", "Short", "Medium", "Long", "Extreme"].indexOf(row.range), cell: (row) => escapeHTML(rangeLabel(row.range)) || dash }),
          col("enc", "Encumbrance"),
          col("hp", "HardPoints"),
          price,
          rarity,
          col("qualities", "Qualities", {
            cls: "text qualities",
            text: true,
            sort: (row) => row.qualities.join(", "),
            cell: (row) => {
              const text = row.qualities.join(", ");
              return text ? `<span data-tooltip="${escapeHTML(text)}">${escapeHTML(text)}</span>` : dash;
            },
          }),
          col("pool", "Pool", {
            cls: "pool",
            // more dice first counts, then more of them upgraded
            sort: (row) => {
              const c = int(characteristics[CONFIG.FFG.skills?.[row.skill]?.characteristic]);
              const r = this._rankFor(row.skill);
              return Math.max(c, r) * 10 + Math.min(c, r);
            },
            cell: (row) => this._poolFor(row.skill) || dash,
          }),
        ];
      case "armour":
        return [col("defence", "Defence"), col("soak", "Soak"), col("enc", "Encumbrance"), col("hp", "HardPoints"), price, rarity];
      case "gear":
        return [col("enc", "Encumbrance"), price, rarity];
      case "talent": {
        const columns = [
          col("activation", "Activation", { cls: "text", text: true, sort: (row) => activationLabel(row.activation), cell: (row) => escapeHTML(activationLabel(row.activation)) || dash }),
          col("ranked", "Ranked", { cls: "flag", sort: (row) => (row.ranked ? 1 : 0), cell: (row) => (row.ranked ? '<i class="fa-solid fa-check"></i>' : dash) }),
          col("force", "ForceTalent", { cls: "flag", sort: (row) => (row.force ? 1 : 0), cell: (row) => (row.force ? '<i class="fa-solid fa-hand-sparkles"></i>' : dash) }),
        ];
        if (CONFIG.FFG.theme !== "starwars") columns.unshift(col("tier", "Tier"));
        return columns;
      }
      case "forcepower":
        return [col("minForce", "MinForce"), col("cost", "Cost")];
      default:
        return [];
    }
  }

  /** The current tab's rows, filtered and sorted. */
  _visibleRows() {
    const state = this._state;
    let rows = this._matching().filter((row) => row.type === state.tab);
    if (state.tab === "weapon" && state.filter.weapon) rows = rows.filter((row) => row.skill === state.filter.weapon);
    if (state.tab === "talent" && state.filter.talent) rows = rows.filter((row) => row.activation === state.filter.talent);
    const sort = state.sort[state.tab] ?? { key: "name", dir: 1 };
    const column = this._columns(state.tab).find((entry) => entry.key === sort.key);
    const compare = column ? (column.text ? compareText : compareNumber) : compareText;
    const value = column ? column.sort : (row) => row.name;
    return rows.sort((a, b) => sort.dir * compare(value(a), value(b)) || compareText(a.name, b.name) || compareText(a.sourceLabel, b.sourceLabel));
  }

  _resultsHTML() {
    if (this._loading || !this._rows) return `<p class="ffg-npcgen-empty"><i class="fa-solid fa-spinner fa-spin"></i> ${loc("SWFFG.NpcGen.Loading")}</p>`;
    const state = this._state;
    const columns = this._columns(state.tab);
    const rows = this._visibleRows();
    if (!rows.length) return `<p class="ffg-npcgen-empty">${loc("SWFFG.NpcGen.NoMatches")}</p>`;
    const sort = state.sort[state.tab] ?? { key: "name", dir: 1 };
    const header = (key, label, tip, cls = "") => {
      const sorted = sort.key === key ? ` sorted ${sort.dir > 0 ? "asc" : "desc"}` : "";
      return `<th class="${cls}${sorted}" data-npc="sort" data-sort="${key}"${tip ? ` data-tooltip="${escapeHTML(tip)}"` : ""}>${escapeHTML(label)}</th>`;
    };
    const added = new Set(state.items.map((entry) => entry.uuid));
    const span = columns.length + 2;
    const body = rows
      .slice(0, state.limit)
      .map((row) => {
        const open = state.expanded.has(row.uuid);
        const cells = columns.map((column) => `<td class="${column.cls ?? ""}">${column.cell(row)}</td>`).join("");
        const main = `<tr class="ffg-npcgen-row${added.has(row.uuid) ? " added" : ""}${open ? " open" : ""}" data-uuid="${escapeHTML(row.uuid)}" data-npc="expand">
          <td class="name"><div class="ffg-npcgen-name"><img src="${escapeHTML(row.img)}" alt="" loading="lazy" /><span><b>${escapeHTML(row.name)}</b><small>${escapeHTML(row.sourceLabel)}</small></span></div></td>
          ${cells}
          <td class="add"><button type="button" class="ffg-npcgen-icon" data-npc="add" data-uuid="${escapeHTML(row.uuid)}" data-tooltip="${loc("SWFFG.NpcGen.Add")}"><i class="fa-solid fa-plus"></i></button></td>
        </tr>`;
        return open ? main + this._detailHTML(row.uuid, span) : main;
      })
      .join("");
    const more =
      rows.length > state.limit
        ? `<button type="button" class="ffg-npcgen-more" data-npc="more">${loc("SWFFG.NpcGen.ShowMore", { shown: state.limit, total: rows.length })}</button>`
        : "";
    return `<table class="ffg-npcgen-table">
        <thead><tr>${header("name", game.i18n.localize("SWFFG.NpcGen.Col.Name"), "", "name")}${columns.map((column) => header(column.key, column.label, column.tip, column.cls)).join("")}<th></th></tr></thead>
        <tbody>${body}</tbody>
      </table>${more}`;
  }

  _detailHTML(uuid, span) {
    const html = this._descriptions.get(uuid);
    return `<tr class="ffg-npcgen-detail" data-detail="${escapeHTML(uuid)}"><td colspan="${span}"><div class="ffg-npcgen-desc">${html ?? `<i class="fa-solid fa-spinner fa-spin"></i>`}</div></td></tr>`;
  }

  /** Fetch the descriptions of opened rows that are not read yet. */
  _fillOpenDescriptions() {
    for (const uuid of this._state.expanded) {
      if (this._descriptions.has(uuid)) continue;
      this._describe(uuid).then((html) => {
        for (const detail of this._root?.querySelectorAll(".ffg-npcgen-detail") ?? []) {
          if (detail.dataset.detail === uuid) detail.querySelector(".ffg-npcgen-desc").innerHTML = html;
        }
      });
    }
  }

  async _describe(uuid) {
    if (this._descriptions.has(uuid)) return this._descriptions.get(uuid);
    let html = "";
    try {
      const doc = await fromUuid(uuid);
      const raw = doc?.system?.description ?? "";
      if (raw) {
        const editor = foundry.applications.ux.TextEditor.implementation;
        html = await editor.enrichHTML(normalizeOggDudeBreaks(raw), { secrets: Boolean(doc.isOwner), relativeTo: doc });
        html = PopoutEditor.replaceDiceSymbols(html);
      }
    } catch (err) {
      CONFIG.logger?.warn?.("NPC Generator: could not read a description", err);
    }
    if (!stripTags(html) && !/<img/i.test(html)) html = `<p class="ffg-npcgen-empty">${loc("SWFFG.NpcGen.NoDescription")}</p>`;
    this._descriptions.set(uuid, html);
    return html;
  }

  /* -------------------------------------------- */
  /*  The picked items                            */
  /* -------------------------------------------- */

  _loadoutHeadHTML() {
    const count = this._state.items.length;
    return `<h3>${loc("SWFFG.NpcGen.Loadout")} <span class="ffg-npcgen-count">${count}</span></h3>`;
  }

  /** A picked item's stats in one line. */
  _summaryHTML(row) {
    const parts = [];
    const bit = (key, value) => `<span><em>${loc(`SWFFG.NpcGen.Col.${key}`)}</em> ${escapeHTML(value)}</span>`;
    switch (row.type) {
      case "weapon": {
        parts.push(`<span>${escapeHTML(skillLabel(row.skill))}</span>`);
        const damage = row.addChar ? `+${row.damage} (${row.damage + int(this._state.characteristics[row.addChar])})` : String(row.damage);
        parts.push(bit("Damage", damage), bit("Crit", row.crit), `<span>${escapeHTML(rangeLabel(row.range))}</span>`);
        if (row.qualities.length) parts.push(`<span class="ffg-npcgen-quals">${escapeHTML(row.qualities.join(", "))}</span>`);
        const pool = this._poolFor(row.skill);
        if (pool) parts.push(`<span class="ffg-npcgen-pool">${pool}</span>`);
        break;
      }
      case "armour":
        parts.push(bit("Defence", row.defence), bit("Soak", row.soak), bit("Encumbrance", row.enc));
        break;
      case "gear":
        parts.push(bit("Encumbrance", row.enc));
        break;
      case "talent":
        parts.push(`<span>${escapeHTML(activationLabel(row.activation))}</span>`);
        if (row.ranked) parts.push(`<span>${loc("SWFFG.NpcGen.Col.Ranked")}</span>`);
        break;
      case "forcepower":
        if (row.minForce) parts.push(bit("MinForce", row.minForce));
        break;
    }
    return parts.join("");
  }

  _loadoutHTML() {
    const items = this._state.items;
    if (!items.length) return `<p class="ffg-npcgen-empty">${loc("SWFFG.NpcGen.LoadoutEmpty")}</p>`;
    const order = (entry) => ITEM_TABS.indexOf(entry.row.type);
    return items
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => order(a.entry) - order(b.entry) || a.index - b.index)
      .map(({ entry }) => {
        const row = entry.row;
        const stepper = (kind, value, label) => `
          <span class="ffg-npcgen-stepper" data-tooltip="${loc(label)}">
            <button type="button" data-npc="${kind}" data-step="-1">&minus;</button><b>${value}</b><button type="button" data-npc="${kind}" data-step="1">+</button>
          </span>`;
        let controls = "";
        if (EQUIPPABLE.has(row.type)) controls += stepper("qty-step", entry.qty, "SWFFG.NpcGen.Quantity");
        if (row.type === "talent" && row.ranked) controls += stepper("rank-step", entry.rank, "SWFFG.NpcGen.Rank");
        if (EQUIPPABLE.has(row.type)) {
          controls += `<button type="button" class="ffg-npcgen-equip${entry.equipped ? " on" : ""}" data-npc="equip">${entry.equipped ? loc("SWFFG.NpcGen.Equipped") : loc("SWFFG.NpcGen.NotEquipped")}</button>`;
        }
        return `
          <div class="ffg-npcgen-pick" data-uuid="${escapeHTML(entry.uuid)}">
            <img src="${escapeHTML(row.img)}" alt="" />
            <i class="${TAB_ICONS[row.type]} ffg-npcgen-pick-type" data-tooltip="${loc(`TYPES.Item.${row.type}`)}"></i>
            <span class="ffg-npcgen-pick-text"><b>${escapeHTML(row.name)}</b><small>${this._summaryHTML(row)}</small></span>
            <span class="ffg-npcgen-pick-controls">${controls}</span>
            <button type="button" class="ffg-npcgen-icon" data-npc="open-item" data-tooltip="${loc("SWFFG.NpcGen.OpenItem")}"><i class="fa-solid fa-eye"></i></button>
            <button type="button" class="ffg-npcgen-icon" data-npc="remove" data-tooltip="${loc("SWFFG.NpcGen.Remove")}"><i class="fa-solid fa-xmark"></i></button>
          </div>`;
      })
      .join("");
  }

  _footerHTML() {
    const state = this._state;
    const armour = this._armourBonus();
    const chars = CHARACTERISTICS.map((key) => `${escapeHTML(charAbbrev(key))} <b>${int(state.characteristics[key])}</b>`).join(" ");
    const wounds = state.type === "minion" ? `${this._stat("wounds")}×${state.groupSize}` : this._stat("wounds");
    const bits = [
      `<span class="ffg-npcgen-summary-type">${loc(`TYPES.Actor.${state.type}`)}</span>`,
      `<span>${chars}</span>`,
      `<span>${loc("SWFFG.NpcGen.Short.Wounds")} <b>${wounds}</b></span>`,
    ];
    if (state.type === "nemesis") bits.push(`<span>${loc("SWFFG.NpcGen.Short.Strain")} <b>${this._stat("strain")}</b></span>`);
    bits.push(
      `<span>${loc("SWFFG.NpcGen.Short.Soak")} <b>${this._stat("soak") + armour.soak}</b></span>`,
      `<span>${loc("SWFFG.NpcGen.Short.Defence")} <b>${this._stat("melee") + armour.defence}|${this._stat("ranged") + armour.defence}</b></span>`,
    );
    if (this._stat("force")) bits.push(`<span>${loc("SWFFG.NpcGen.Short.Force")} <b>${this._stat("force")}</b></span>`);
    bits.push(`<span>${loc("SWFFG.NpcGen.Short.Counts", { skills: this._chosenSkills().length, items: state.items.length })}</span>`);
    return `
      <div class="ffg-npcgen-summary">${bits.join("")}</div>
      <button type="button" data-npc="reset"><i class="fa-solid fa-eraser"></i> ${loc("SWFFG.NpcGen.Reset")}</button>
      <button type="button" class="ffg-npcgen-create" data-npc="create" ${this._busy ? "disabled" : ""}><i class="fa-solid fa-user-plus"></i> ${loc("SWFFG.NpcGen.Create", { type: game.i18n.localize(`TYPES.Actor.${state.type}`) })}</button>`;
  }

  /* -------------------------------------------- */
  /*  Events                                      */
  /* -------------------------------------------- */

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this._root;
    if (root && !root.dataset.bound) {
      root.dataset.bound = "1";
      root.addEventListener("click", (event) => this._onClick(event));
      root.addEventListener("dblclick", (event) => this._onDoubleClick(event));
      root.addEventListener("contextmenu", (event) => this._onContextMenu(event));
      root.addEventListener("input", (event) => this._onInput(event));
      root.addEventListener("change", (event) => this._onChange(event));
      root.addEventListener("dragover", (event) => event.preventDefault());
      root.addEventListener("drop", (event) => this._onDrop(event));
    }
    if (!this._rows && !this._loading) this._loadIndex();
    else if (NpcGenerator._indexDirty) this._loadIndex();
  }

  _onClick(event) {
    const target = event.target.closest("[data-npc]");
    if (!target || !this._root.contains(target)) return;
    const state = this._state;
    const step = int(target.dataset.step);
    switch (target.dataset.npc) {
      case "type":
        if (state.type === target.dataset.type) return;
        state.type = target.dataset.type;
        this._paintBuild();
        return;
      case "image":
        return this._pickImage();
      case "group-step":
        state.groupSize = clamp(state.groupSize + step, 1, GROUP_MAX);
        this._paintBuild();
        return;
      case "char-step": {
        const key = target.dataset.char;
        state.characteristics[key] = clamp(int(state.characteristics[key]) + step, 0, CHAR_MAX);
        this._paintBuild();
        return;
      }
      case "char-pip": {
        const key = target.dataset.char;
        const value = int(target.dataset.value);
        // clicking the top pip again takes one off, so a characteristic can be brought back down to 1
        state.characteristics[key] = int(state.characteristics[key]) === value ? Math.max(1, value - 1) : value;
        this._paintBuild();
        return;
      }
      case "char-all":
        for (const key of CHARACTERISTICS) state.characteristics[key] = int(target.dataset.value);
        this._paintBuild();
        return;
      case "stat-reset": {
        const stat = target.dataset.stat;
        state.stats[stat] = null;
        const input = this._root.querySelector(`[name="stat-${stat}"]`);
        if (input) input.value = this._stat(stat);
        this._refreshDerivedNotes();
        this._paint("footer");
        return;
      }
      case "skill-pip": {
        const key = target.closest("[data-skill]")?.dataset.skill;
        if (!key) return;
        const value = int(target.dataset.value);
        const rank = int(state.ranks[key]) === value ? value - 1 : value;
        if (rank > 0) state.ranks[key] = rank;
        else delete state.ranks[key];
        this._afterSkillChange();
        return;
      }
      case "group-toggle": {
        const key = target.dataset.skill;
        if (state.groupSkills.has(key)) state.groupSkills.delete(key);
        else state.groupSkills.add(key);
        this._afterSkillChange();
        return;
      }
      case "clear-skills":
        if (state.type === "minion") state.groupSkills.clear();
        else state.ranks = {};
        this._afterSkillChange();
        return;
      case "tab":
        if (state.tab === target.dataset.tab) return;
        state.tab = target.dataset.tab;
        state.limit = ROW_PAGE;
        this._paint("tabs", "filter", "results");
        this._root.querySelector(".ffg-npcgen-results")?.scrollTo(0, 0);
        return;
      case "sort": {
        const key = target.dataset.sort;
        const current = state.sort[state.tab] ?? { key: "name", dir: 1 };
        state.sort[state.tab] = { key, dir: current.key === key ? -current.dir : 1 };
        this._paint("results");
        return;
      }
      case "more":
        state.limit += ROW_PAGE;
        this._paint("results");
        return;
      case "refresh":
        this._descriptions.clear();
        this._loadIndex(true);
        return;
      case "add": {
        event.stopPropagation();
        const row = this._rows?.find((entry) => entry.uuid === target.dataset.uuid);
        if (row) this._addRow(row);
        return;
      }
      case "expand":
        return this._toggleRow(target);
      case "qty-step":
      case "rank-step": {
        const entry = this._entry(target);
        if (!entry) return;
        if (target.dataset.npc === "qty-step") entry.qty = clamp(entry.qty + step, 1, QTY_MAX);
        else entry.rank = clamp(entry.rank + step, 1, RANK_MAX);
        this._paint("loadout");
        return;
      }
      case "equip": {
        const entry = this._entry(target);
        if (!entry) return;
        entry.equipped = !entry.equipped;
        this._afterLoadoutChange();
        return;
      }
      case "remove": {
        const entry = this._entry(target);
        if (!entry) return;
        state.items.splice(state.items.indexOf(entry), 1);
        this._afterLoadoutChange();
        return;
      }
      case "open-item": {
        const entry = this._entry(target);
        if (entry) fromUuid(entry.uuid).then((doc) => doc?.sheet?.render(true));
        return;
      }
      case "reset":
        return this._reset();
      case "create":
        return this._create();
    }
  }

  _onDoubleClick(event) {
    const row = event.target.closest(".ffg-npcgen-row");
    if (!row || event.target.closest("button")) return;
    const found = this._rows?.find((entry) => entry.uuid === row.dataset.uuid);
    if (found) this._addRow(found);
  }

  /** Right-click a rival's or nemesis's skill to clear its rank. */
  _onContextMenu(event) {
    const skill = event.target.closest(".ffg-npcgen-skill[data-skill]");
    if (!skill || this._state.type === "minion") return;
    event.preventDefault();
    delete this._state.ranks[skill.dataset.skill];
    this._afterSkillChange();
  }

  _onInput(event) {
    const input = event.target;
    const state = this._state;
    switch (input.name) {
      case "name":
        state.name = input.value;
        return;
      case "skillFilter":
        state.skillFilter = input.value;
        this._paint("skills");
        return;
      case "search":
        state.search = input.value;
        state.limit = ROW_PAGE;
        clearTimeout(this._searchTimer);
        this._searchTimer = setTimeout(() => this._paint("tabs", "results"), 150);
        return;
    }
    if (input.name?.startsWith("stat-")) {
      const stat = input.name.slice(5);
      const raw = input.value.trim();
      // an emptied box goes back to Auto where there is one
      if (raw === "") state.stats[stat] = this._auto(stat) === null ? 0 : null;
      else state.stats[stat] = Math.max(0, int(raw));
      this._refreshDerivedNotes();
      this._paint("footer");
    }
  }

  _onChange(event) {
    const input = event.target;
    const state = this._state;
    switch (input.name) {
      case "folder":
        state.folder = input.value;
        NpcGenerator._lastFolder = input.value;
        return;
      case "chosenOnly":
        state.chosenOnly = input.checked;
        this._paint("skills");
        return;
      case "source":
        state.source = input.value;
        state.limit = ROW_PAGE;
        this._paint("tabs", "results");
        return;
      case "filter-weapon":
        state.filter.weapon = input.value;
        state.limit = ROW_PAGE;
        this._paint("results");
        return;
      case "filter-talent":
        state.filter.talent = input.value;
        state.limit = ROW_PAGE;
        this._paint("results");
        return;
    }
    if (input.name?.startsWith("stat-") && input.value.trim() === "") input.value = this._stat(input.name.slice(5));
  }

  async _onDrop(event) {
    event.preventDefault();
    let data;
    try {
      data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    } catch (err) {
      return;
    }
    if (data?.type !== "Item" || !data.uuid) return;
    let row = this._rows?.find((entry) => entry.uuid === data.uuid);
    if (!row) {
      const doc = await fromUuid(data.uuid);
      if (!doc) return;
      if (!ITEM_TABS.includes(doc.type)) {
        ui.notifications.warn(game.i18n.format("SWFFG.NpcGen.CannotAdd", { type: game.i18n.localize(`TYPES.Item.${doc.type}`) }));
        return;
      }
      const label = doc.parent?.name ?? (doc.pack ? game.packs.get(doc.pack)?.title : null) ?? game.i18n.localize("SWFFG.NpcGen.World");
      row = makeRow({ uuid: doc.uuid, name: doc.name, img: doc.img, type: doc.type, system: doc._source?.system }, { key: "drop", label });
    }
    this._addRow(row);
  }

  /** The picked entry a control belongs to. */
  _entry(target) {
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    return this._state.items.find((entry) => entry.uuid === uuid) ?? null;
  }

  _afterSkillChange() {
    this._paint("skills", "footer", "loadout");
    if (this._state.tab === "weapon") this._paint("results");
  }

  _afterLoadoutChange() {
    this._paint("loadout", "footer");
    this._refreshDerivedNotes();
    this._markAdded();
  }

  /** Mark the browser rows that are already picked, without redrawing the list. */
  _markAdded() {
    const added = new Set(this._state.items.map((entry) => entry.uuid));
    for (const row of this._root?.querySelectorAll(".ffg-npcgen-row") ?? []) row.classList.toggle("added", added.has(row.dataset.uuid));
  }

  /** Open or close a row's description in place. */
  _toggleRow(row) {
    const uuid = row.dataset.uuid;
    const expanded = this._state.expanded;
    const next = row.nextElementSibling;
    if (expanded.has(uuid)) {
      expanded.delete(uuid);
      row.classList.remove("open");
      if (next?.classList.contains("ffg-npcgen-detail")) next.remove();
      return;
    }
    expanded.add(uuid);
    row.classList.add("open");
    row.insertAdjacentHTML("afterend", this._detailHTML(uuid, row.children.length));
    this._fillOpenDescriptions();
  }

  /** Pick an item: a second pick of something with a quantity or ranks adds one more. */
  _addRow(row) {
    const items = this._state.items;
    const existing = items.find((entry) => entry.uuid === row.uuid);
    if (existing) {
      if (EQUIPPABLE.has(row.type)) existing.qty = clamp(existing.qty + 1, 1, QTY_MAX);
      else if (row.type === "talent" && row.ranked) existing.rank = clamp(existing.rank + 1, 1, RANK_MAX);
      else {
        ui.notifications.info(game.i18n.format("SWFFG.NpcGen.Already", { name: row.name }));
        return;
      }
    } else {
      items.push({ uuid: row.uuid, row, qty: 1, rank: 1, equipped: row.type === "weapon" || row.type === "armour" });
    }
    this._afterLoadoutChange();
    // keep the new pick in view
    const list = this._root?.querySelector(".ffg-npcgen-loadout-list");
    const pick = [...(list?.querySelectorAll(".ffg-npcgen-pick") ?? [])].find((element) => element.dataset.uuid === row.uuid);
    pick?.scrollIntoView({ block: "nearest" });
    pick?.classList.add("flash");
  }

  _pickImage() {
    const state = this._state;
    const picker = new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: state.img || DEFAULT_IMG[state.type],
      callback: (path) => {
        state.img = path;
        this._paint("identity");
      },
    });
    picker.render(true);
  }

  async _reset() {
    const confirmed = await DialogV2.confirm({
      window: { title: game.i18n.localize("SWFFG.NpcGen.ResetTitle") },
      content: `<p>${loc("SWFFG.NpcGen.ResetBody")}</p>`,
      rejectClose: false,
    });
    if (!confirmed) return;
    const old = this._state;
    const fresh = NpcGenerator.defaultState();
    // the browser keeps its place
    for (const key of ["tab", "search", "source", "filter", "sort", "expanded", "skillFilter", "chosenOnly"]) fresh[key] = old[key];
    fresh.type = old.type;
    this._state = fresh;
    this._paintBuild();
    this._markAdded();
  }

  /* -------------------------------------------- */
  /*  Creating the actor                          */
  /* -------------------------------------------- */

  /** The actor's create data. */
  _actorData() {
    const state = this._state;
    const type = state.type;
    const name = state.name.trim() || game.i18n.localize(`SWFFG.NpcGen.DefaultName.${type}`);

    const characteristics = {};
    for (const key of CHARACTERISTICS) characteristics[key] = { value: clamp(int(state.characteristics[key]), 0, CHAR_MAX) };

    // The whole skill list, as the Adversaries importer writes it, with this NPC's ranks or group skills.
    const skills = foundry.utils.deepClone(CONFIG.FFG.skills ?? {});
    for (const [key, skill] of Object.entries(skills)) {
      skill.careerskill = false;
      skill.groupskill = type === "minion" && state.groupSkills.has(key);
      skill.rank = type === "minion" ? 0 : clamp(int(state.ranks[key]), 0, SKILL_MAX);
    }

    const wounds = this._stat("wounds");
    const stats = {
      wounds: { value: 0, min: 0, max: type === "minion" ? wounds * state.groupSize : wounds },
      soak: { value: this._stat("soak") },
      defence: { melee: this._stat("melee"), ranged: this._stat("ranged") },
      forcePool: { value: 0, max: this._stat("force") },
    };
    if (type === "nemesis") stats.strain = { value: 0, min: 0, max: this._stat("strain") };

    const system = { characteristics, skills, stats };
    if (type === "minion") {
      system.unit_wounds = { value: wounds };
      system.quantity = { value: state.groupSize, max: state.groupSize };
    }

    // ActorFFG.create only applies its token defaults to an actor created without system data, so
    // they are given here: the same bars, links and disposition.
    const prototypeToken = {
      actorLink: type === "nemesis",
      disposition: CONST.TOKEN_DISPOSITIONS.HOSTILE,
      bar1: { attribute: "stats.wounds" },
    };
    if (type !== "minion") prototypeToken.bar2 = { attribute: "stats.strain" };
    if (type === "rival") {
      try {
        prototypeToken.prependAdjective = game.settings.get("starwarsffg", "RivalTokenPrepend");
      } catch (err) {
        /* the setting is optional */
      }
    }
    const data = { name, type, system, prototypeToken };
    if (state.img) {
      data.img = state.img;
      prototypeToken.texture = { src: state.img };
    }
    if (state.folder && game.folders.get(state.folder)) data.folder = state.folder;
    return data;
  }

  /**
   * The picked items' create data, copied the way a drop on the sheet copies them.
   * @returns {Promise<{items: object[], missing: string[]}>}
   */
  async _itemData() {
    const items = [];
    const missing = [];
    for (const entry of this._state.items) {
      let doc = null;
      try {
        doc = await fromUuid(entry.uuid);
      } catch (err) {
        doc = null;
      }
      if (!doc) {
        missing.push(entry.row.name);
        continue;
      }
      const data = doc.toObject(false);
      delete data._id;
      delete data.folder;
      delete data.sort;
      if (doc.pack) foundry.utils.setProperty(data, "_stats.compendiumSource", doc.uuid);
      if (EQUIPPABLE.has(data.type)) {
        if (data.system?.quantity) data.system.quantity.value = entry.qty;
        if (data.system?.equippable) {
          data.system.equippable.equipped = Boolean(entry.equipped);
          if (entry.equipped) data.system.equippable.carried = true;
        }
      }
      if (data.type === "talent" && data.system?.ranks?.ranked) data.system.ranks.current = entry.rank;
      if (data.type === "weapon" && data.system?.skill) {
        const key = weaponSkillKey(data.system.skill.value);
        if (CONFIG.FFG.skills?.[key]) data.system.skill.value = key;
      }
      if (data.type === "armour") armourEffectStats(data);
      for (const effect of data.effects ?? []) {
        // as ActorSheetFFG#_onDropItem: a weapon's or armour's own modifiers wait for the equip sync
        if (["armour", "weapon"].includes(data.type) && effect.name !== "(inherent)") effect.disabled = true;
        // as FFGActorSheet#_onDropItemCreate: V14 rejects a core duration with units but no value
        if (effect?.duration && !Number.isInteger(effect.duration.value)) delete effect.duration;
      }
      items.push(data);
    }
    return { items, missing };
  }

  async _create() {
    if (this._busy) return;
    if (!NpcGenerator.allowed) return ui.notifications.warn(game.i18n.localize("SWFFG.NpcGen.Errors.NoPermission"));
    this._busy = true;
    this._paint("footer");
    try {
      const data = this._actorData();
      const { items, missing } = await this._itemData();
      const actor = await Actor.implementation.create(data);
      if (!actor) throw new Error("Actor.create returned nothing");
      if (items.length) await actor.createEmbeddedDocuments("Item", items);
      ui.notifications.info(game.i18n.format("SWFFG.NpcGen.Created", { name: actor.name }));
      if (missing.length) ui.notifications.warn(game.i18n.format("SWFFG.NpcGen.Missing", { names: missing.join(", ") }));
      actor.sheet?.render(true);
    } catch (err) {
      console.error("Star Wars FFG | NPC Generator could not create the actor", err);
      ui.notifications.error(game.i18n.localize("SWFFG.NpcGen.Errors.Failed"));
    } finally {
      this._busy = false;
      this._paint("footer");
    }
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /**
   * The Actors directory button and the index's staleness. Call during init: the sidebar is drawn
   * before `ready`. Whether the tool is on is checked when the directory renders.
   */
  static register() {
    Hooks.on("renderActorDirectory", (_app, html) => {
      try {
        if (!this.enabled || !this.allowed) return;
        const root = html instanceof HTMLElement ? html : html?.[0];
        const actions = root?.querySelector(".header-actions");
        if (!actions || actions.querySelector(".ffg-npcgen-open")) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ffg-npcgen-open";
        button.innerHTML = `<i class="fa-solid fa-user-plus"></i> ${loc("SWFFG.NpcGen.Open")}`;
        button.addEventListener("click", (event) => {
          event.preventDefault();
          this.open();
        });
        actions.append(button);
      } catch (err) {
        CONFIG.logger?.warn?.("NPC Generator: could not add the directory button", err);
      }
    });
    // an item outside an actor changed: read the index again the next time it is wanted
    const stale = (item) => {
      if (!item?.parent && ITEM_TABS.includes(item?.type)) this._indexDirty = true;
    };
    Hooks.on("createItem", stale);
    Hooks.on("updateItem", stale);
    Hooks.on("deleteItem", stale);
  }
}
