/**
 * Career Powers (reSpecialized Project, with the table's own rulings): Force-sensitive careers and
 * specializations list Force powers the way they list career skills.
 *
 * Rules as built (5.0.27):
 *   - A Force career gives the basic power of one of its two career powers at no cost.
 *   - A specialization does the same with its two bonus career powers when it is the character's FIRST
 *     specialization, or when it is what makes the character a Force user: no Force career and no other
 *     Force specialization. Bought on top of either, it only adds to the discounted powers.
 *   - Picking a power the character already has gives one upgrade it could buy next, at no cost.
 *   - Every listed power costs 5 XP less (basic power only, never under 5), like the Mentor discount and
 *     never on top of it. Existing characters get the discounts too, but no pick: a GM opens one from the
 *     career or specialization on the character.
 *   - Padawan and Master list no powers but a choice: one power of any kind, or two. Such a pick never
 *     gives a Mastery upgrade. Master's are free whenever it is bought (`always`); a Padawan's, bought as an
 *     additional specialization, is discounted instead ("Free Picks as an Additional Specialization" on
 *     the specialization's sheet is that switch).
 *   - A character with Force Rating 0 who gains a Force specialization gets Force Rating 1: an effect on
 *     that specialization, off while the character has a Force career (which brings its own).
 *
 * Where it lives:
 *   - What a career or specialization lists: CAREERS / SPECIALIZATIONS below by name, unless the item
 *     carries `flags.starwarsffg.careerPowers` ({powers: [names], any, always}), written by its sheet.
 *     Powers are kept by NAME and compared without "(Respec)" and punctuation, so an import with new ids,
 *     or a data set with other version suffixes, changes nothing.
 *   - A character's pick: `flags.starwarsffg.careerPowerPick` on the owned career / specialization,
 *     {mode: "free" | "discount", count, chosen: [{name, kind: "basic" | "upgrade" | "discount", itemId, nodeId}]}.
 *     It is open while `chosen` is shorter than `count`. Deleting or refunding what was chosen reopens it.
 */
import ItemHelpers from "./item-helpers.js";
import TalentTree from "./talent-tree.js";
import { xpLogSpend } from "./actor-helpers.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";

const SCOPE = "starwarsffg";
const SETTING = "enableCareerPowers";
const LIST_FLAG = "careerPowers";
const PICK_FLAG = "careerPowerPick";
/** Flag on the effect that gives a new Force user their Force Rating (read by ActiveEffectFFG#isSuppressed). */
const RATING_FLAG = "careerPowerRating";
const DISCOUNT = 5;
const MINIMUM = 5;
const MAX_ANY = 5;

const CAREERS = {
  Jedi: ["Enhance", "Sense"],
  Consular: ["Influence", "Move"],
  Guardian: ["Enhance", "Protect/Unleash"],
  Mystic: ["Foresee", "Sense"],
  Seeker: ["Farsight", "Seek"],
  Sentinel: ["Misdirect", "Move"],
  Warrior: ["Enhance", "Sense"],
};

/** `any`: a choice of that many powers of any kind; `always`: free as an additional specialization too. */
const SPECIALIZATIONS = {
  "Ataru Striker": ["Enhance", "Seek"],
  "Juyo Berserker": ["Enhance", "Valor/Horrify"],
  "Makashi Duelist": ["Influence", "Insight"],
  "Niman Disciple": ["Move", "Influence"],
  "Shien Expert": ["Misdirect", "Sense"],
  "Shii-Cho Knight": ["Enhance", "Endure"],
  "Soresu Defender": ["Endure", "Sense"],
  // Jedi
  Padawan: { any: 1 },
  General: ["Endure", "Battle Meditation"],
  Knight: ["Influence", "Move"],
  Master: { any: 2, always: true },
  "Temple Guardian": ["Bind", "Suppress"],
  Wayseeker: ["Ebb/Flow", "Foresee"],
  // Consular
  Arbiter: ["Bind", "Insight"],
  Archivist: ["Manipulate", "Psychometry"],
  Ascetic: ["Ebb/Flow", "Endure"],
  Healer: ["Heal/Harm", "Protect/Unleash"],
  Sage: ["Foresee", "Sense"],
  Teacher: ["Valor/Horrify", "Imbue/Exhaust"],
  // Guardian
  Armorer: ["Manipulate", "Endure"],
  Lancer: ["Manipulate", "Commune"],
  Peacekeeper: ["Influence", "Valor/Horrify"],
  Protector: ["Heal/Harm", "Move"],
  Warden: ["Bind", "Valor/Horrify"],
  Warleader: ["Battle Meditation", "Foresee"],
  // Mystic
  Advisor: ["Imbue/Exhaust", "Influence"],
  Alchemist: ["Heal/Harm", "Conjure"],
  Magus: ["Heal/Harm", "Protect/Unleash"],
  Prophet: ["Influence", "Valor/Horrify"],
  Seer: ["Ebb/Flow", "Seek"],
  Shaman: ["Alter", "Psychometry"],
  // Seeker
  Executioner: ["Bind", "Enhance"],
  Hermit: ["Alter", "Commune"],
  Hunter: ["Alter", "Insight"],
  Navigator: ["Ebb/Flow", "Foresee"],
  Pathfinder: ["Commune", "Endure"],
  Reclaimer: ["Manipulate", "Psychometry"],
  // Sentinel
  Artisan: ["Manipulate", "Psychometry"],
  Investigator: ["Psychometry", "Sense"],
  Racer: ["Enhance", "Foresee"],
  Sentry: ["Enhance", "Insight"],
  Shadow: ["Farsight", "Suppress"],
  Trickster: ["Influence", "Sense"],
  // Warrior
  Aggressor: ["Endure", "Valor/Horrify"],
  Champion: ["Battle Meditation", "Influence"],
  Colossus: ["Bind", "Endure"],
  Slayer: ["Farsight", "Seek"],
  "Starfighter Ace": ["Manipulate", "Seek"],
  "Steel Hand Adept": ["Move", "Suppress"],
};

/** Force specializations the rules give no powers to (yet): they still make a character a Force user. */
const UNLISTED_FORCE = ["Force Sensitive Emergent", "Force Sensitive Exile", "Force Sensitive Outcast", "Padawan Survivor"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.CareerPowers.${key}`, data) : game.i18n.localize(`SWFFG.CareerPowers.${key}`));

/** "Ebb / Flow (Respec)", "Ebb/Flow" and "Ebb/Flow (reSpecialized) 1.12" are one power. */
function nameKey(name) {
  return String(name ?? "").toLowerCase().replace(/\((?:re)?spec[^)]*\)/g, "").replace(/[^\p{L}]/gu, "");
}

const byKey = (table) => new Map(Object.entries(table).map(([name, value]) => [nameKey(name), value]));
const TABLES = { career: byKey(CAREERS), specialization: byKey(SPECIALIZATIONS) };
const UNLISTED = new Set(UNLISTED_FORCE.map(nameKey));

const isSource = (item) => item?.type === "career" || item?.type === "specialization";
const learned = (node) => TalentTree._bool(node?.islearned);

/** Picks are asked one after the other: a career and a specialization can land in one drop. */
let queue = Promise.resolve();
/** Force Ratings are given one after the other: two specializations in one drop would each see a rating of 0. */
let ratingQueue = Promise.resolve();

export default class CareerPowers {
  static get enabled() {
    return game.settings.get(SCOPE, SETTING);
  }

  /* -------------------------------------------- */
  /*  What careers and specializations list       */
  /* -------------------------------------------- */

  /**
   * @param {Item} item  a career or specialization
   * @returns {{powers: string[], any: number, always: boolean, custom: boolean}} `any`: how many powers of
   *   any kind it lets the character choose in place of listed ones; `custom`: edited on the item's sheet
   */
  static listFor(item) {
    const none = { powers: [], any: 0, always: false, custom: false };
    if (!isSource(item)) return none;
    const own = item.flags?.[SCOPE]?.[LIST_FLAG];
    if (own) {
      return {
        powers: Array.isArray(own.powers) ? own.powers.filter((name) => typeof name === "string" && name) : [],
        any: Math.clamp(Math.trunc(Number(own.any)) || 0, 0, MAX_ANY),
        always: own.always === true,
        custom: true,
      };
    }
    const listed = TABLES[item.type].get(nameKey(item.name));
    if (!listed) return none;
    return Array.isArray(listed) ? { ...none, powers: [...listed] } : { ...none, ...listed };
  }

  /** @returns {boolean} whether a career or specialization makes its owner a Force user */
  static isForce(item) {
    if (!isSource(item)) return false;
    const list = CareerPowers.listFor(item);
    if (list.powers.length || list.any) return true;
    if (item.type === "specialization") return UNLISTED.has(nameKey(item.name)) || TABLES.specialization.has(nameKey(item.name));
    return Object.values(item.system?.attributes ?? {}).some((attr) => attr?.mod === "ForcePool" && Number(attr.value) > 0);
  }

  /** @returns {boolean} whether the actor has a career that brings its own Force Rating */
  static hasForceCareer(actor) {
    return !!actor?.items?.some((item) => item.type === "career" && CareerPowers.isForce(item));
  }

  /** Write an item's own list (its sheet). */
  static async setList(item, changes) {
    const { powers, any, always } = { ...CareerPowers.listFor(item), ...changes };
    return item.update({ [`flags.${SCOPE}.${LIST_FLAG}`]: { powers, any, always } });
  }

  /** Go back to the built-in list for the item's name. */
  static async resetList(item) {
    return item.unsetFlag(SCOPE, LIST_FLAG);
  }

  /** Add a Force power dropped on the item's sheet. */
  static async addPower(item, power) {
    if (power?.type !== "forcepower") return;
    const { powers } = CareerPowers.listFor(item);
    if (powers.some((name) => nameKey(name) === nameKey(power.name))) return;
    return CareerPowers.setList(item, { powers: [...powers, power.name] });
  }

  /* -------------------------------------------- */
  /*  Discounts                                   */
  /* -------------------------------------------- */

  /** @returns {boolean} whether a power is one of the character's career powers */
  static isCareerPower(actor, powerName) {
    if (!CareerPowers.enabled || actor?.type !== "character") return false;
    const key = nameKey(powerName);
    return actor.items.some((item) => {
      if (!isSource(item)) return false;
      const chosen = item.flags?.[SCOPE]?.[PICK_FLAG]?.chosen ?? [];
      return CareerPowers.listFor(item).powers.some((name) => nameKey(name) === key) || chosen.some((entry) => nameKey(entry.name) === key);
    });
  }

  /**
   * What the basic power costs this character.
   * @returns {{cost: number, discounted: boolean}}
   */
  static price(actor, power) {
    const cost = parseInt(power?.system?.base_cost, 10);
    if (!(cost > MINIMUM) || !CareerPowers.isCareerPower(actor, power.name)) return { cost: power?.system?.base_cost, discounted: false };
    return { cost: Math.max(cost - DISCOUNT, MINIMUM), discounted: true };
  }

  /* -------------------------------------------- */
  /*  Picks                                       */
  /* -------------------------------------------- */

  /** @returns {?{mode: string, count: number, chosen: object[]}} */
  static pickOf(item) {
    const pick = isSource(item) ? item.flags?.[SCOPE]?.[PICK_FLAG] : null;
    if (!pick) return null;
    return { mode: pick.mode === "discount" ? "discount" : "free", count: Number(pick.count) || 0, chosen: Array.isArray(pick.chosen) ? pick.chosen : [] };
  }

  static isOpen(item) {
    const pick = CareerPowers.pickOf(item);
    return !!pick && pick.chosen.length < pick.count;
  }

  /** The character's open picks, for the sheet header. */
  static openPicks(actor) {
    if (!CareerPowers.enabled || actor?.type !== "character") return [];
    return actor.items.filter((item) => CareerPowers.isOpen(item)).map((item) => {
      const { mode } = CareerPowers.pickOf(item);
      return {
        id: item.id,
        label: t(mode === "free" ? "Claim.Free" : "Claim.Discount"),
        title: t(mode === "free" ? "Claim.FreeHint" : "Claim.DiscountHint", { source: item.name }),
      };
    });
  }

  /** What picks a career or specialization brings a character who has just gained it. */
  static _newPick(actor, item) {
    const list = CareerPowers.listFor(item);
    if (!list.powers.length && !list.any) return null;
    const count = list.any || 1;
    if (item.type === "career") return { mode: "free", count, chosen: [] };
    const others = actor.items.filter((other) => other.type === "specialization" && other.id !== item.id);
    const first = !others.length || (!CareerPowers.hasForceCareer(actor) && !others.some((other) => CareerPowers.isForce(other)));
    if (first || list.always) return { mode: "free", count, chosen: [] };
    return list.any ? { mode: "discount", count, chosen: [] } : null;
  }

  /** GM: give a character a pick they did not get (one who had the career before these rules), or take it back. */
  static async togglePick(item) {
    if (!game.user.isGM || !item?.actor) return;
    const pick = CareerPowers.pickOf(item);
    if (CareerPowers.isOpen(item)) {
      if (pick.chosen.length) return item.update({ [`flags.${SCOPE}.${PICK_FLAG}`]: { ...pick, count: pick.chosen.length } });
      return item.unsetFlag(SCOPE, PICK_FLAG);
    }
    const chosen = pick?.chosen ?? [];
    return item.update({ [`flags.${SCOPE}.${PICK_FLAG}`]: { mode: "free", count: chosen.length + 1, chosen } });
  }

  /** Record a choice against a pick. Reads the pick again, since a dialog may have sat open meanwhile. */
  static async _record(item, entry) {
    const pick = CareerPowers.pickOf(item);
    if (!pick) return;
    await item.update({ [`flags.${SCOPE}.${PICK_FLAG}`]: { ...pick, chosen: [...pick.chosen, entry] } });
  }

  /** What was chosen free through a career or specialization and is still on the character. */
  static heldChoices(item) {
    const actor = item?.actor;
    if (!actor) return [];
    return (CareerPowers.pickOf(item)?.chosen ?? []).flatMap((entry) => {
      const power = actor.items.get(entry.itemId);
      if (!power) return [];
      if (entry.kind === "basic") return [power.name];
      const node = power.system?.upgrades?.[entry.nodeId];
      return entry.kind === "upgrade" && learned(node) ? [`${power.name}: ${node.name}`] : [];
    });
  }

  /**
   * Every Force power that can be learned: the Items directory's copy of a power, else a compendium's.
   * Where a data set holds both the original power and its reSpecialized version, that one is offered.
   * @returns {Promise<Map<string, Item>>} by nameKey
   */
  static async _powers() {
    const found = new Map();
    const add = (item, rank) => {
      const key = nameKey(item.name);
      const score = rank + (/\((?:re)?spec/i.test(item.name) ? 2 : 0);
      if (!found.has(key) || found.get(key).score < score) found.set(key, { item, score });
    };
    for (const item of game.items) if (item.type === "forcepower") add(item, 1);
    for (const id of game.settings.get(SCOPE, "forcePowerCompendiums").split(",")) {
      const pack = game.packs.get(id.trim());
      if (pack?.documentName !== "Item") continue;
      for (const item of await pack.getDocuments()) if (item.type === "forcepower") add(item, 0);
    }
    return new Map([...found].map(([key, { item }]) => [key, item]));
  }

  /**
   * The upgrades a character could buy next: unlearned, and joined to the basic power or a learned one.
   * Many powers have first-row upgrades that hang off a neighbour only. A hand-built power with no links
   * drawn to its basic power at all has its whole first row open.
   * @returns {{id: string, name: string, cost: number}[]}
   */
  static nextUpgrades(power, { mastery = true } = {}) {
    const nodes = power?.system?.upgrades ?? {};
    const links = TalentTree._buildAdjacency(nodes, "forcepower");
    const toBasic = (id) => [1, 2, 3, 4].slice(0, TalentTree._size(nodes, id, "forcepower")).some((n) => TalentTree._bool(nodes[id][`links-top-${n}`]));
    const firstRow = Object.keys(nodes).filter((id) => TalentTree._index(id) < TalentTree.GRID_WIDTH && TalentTree._isRealNode(nodes[id]));
    const drawn = firstRow.some(toBasic);
    return Object.keys(nodes)
      .sort((a, b) => TalentTree._index(a) - TalentTree._index(b))
      .filter((id) => {
        const node = nodes[id];
        const index = TalentTree._index(id);
        if (!TalentTree._isRealNode(node) || !node.name || learned(node)) return false;
        if (!mastery && /\bmastery\b/i.test(node.name)) return false;
        return (firstRow.includes(id) && (!drawn || toBasic(id))) || [...(links[index] ?? [])].some((next) => learned(nodes[`upgrade${next}`]));
      })
      .map((id) => ({ id, name: nodes[id].name, cost: parseInt(nodes[id].cost, 10) || 0 }));
  }

  /** The choices a pick has right now. */
  static async _options(actor, item) {
    const pick = CareerPowers.pickOf(item);
    const list = CareerPowers.listFor(item);
    const powers = await CareerPowers._powers();
    const owned = new Map(actor.items.filter((i) => i.type === "forcepower").map((i) => [nameKey(i.name), i]));
    const rating = parseInt(actor.system.stats?.forcePool?.max, 10) || 0;
    let keys = list.powers.map((name) => [nameKey(name), name]);
    if (list.any || !keys.length) {
      const all = new Map([...powers].map(([key, power]) => [key, power.name]));
      for (const [key, power] of owned) all.set(key, power.name);
      keys = [...all].sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang));
    }
    // "two powers of your choice" are two different ones
    const taken = new Set(list.any ? pick.chosen.map((entry) => nameKey(entry.name)) : []);
    const options = [];
    for (const [key, name] of keys) {
      if (taken.has(key)) continue;
      const have = owned.get(key);
      const source = powers.get(key);
      if (pick.mode === "discount") {
        if (!have && source && !CareerPowers.isCareerPower(actor, name)) options.push({ kind: "discount", name: source.name, source });
      } else if (have) {
        const upgrades = CareerPowers.nextUpgrades(have, { mastery: !list.any });
        if (upgrades.length) options.push({ kind: "upgrade", name: have.name, power: have, upgrades });
      } else if (!source) {
        if (!list.any) options.push({ kind: "missing", name });
      } else if (!list.any || (parseInt(source.system.required_force_rating, 10) || 1) <= rating) {
        options.push({ kind: "basic", name: source.name, source });
      }
    }
    return options;
  }

  /** Ask for a career or specialization's open picks, after any others being asked. */
  static claim(item) {
    queue = queue.then(() => CareerPowers._claim(item)).catch((err) => {
      CONFIG.logger.error("Career Powers: the pick failed", err);
      ui.notifications.error(t("Failed"));
    });
    return queue;
  }

  static async _claim(item) {
    const actor = item?.actor;
    while (actor?.items.get(item.id) && actor.isOwner && CareerPowers.enabled && CareerPowers.isOpen(item)) {
      if (!actor.verifyEditModeIsNotEnabled()) return;
      const options = await CareerPowers._options(actor, item);
      if (!options.some((option) => option.kind !== "missing")) {
        ui.notifications.warn(t("NothingToPick", { source: item.name }));
        return;
      }
      const choice = await CareerPowers._ask(actor, item, options);
      if (!choice) return;
      // the character may have changed while the dialog was open
      if (!actor.items.get(item.id) || !CareerPowers.isOpen(item) || !actor.verifyEditModeIsNotEnabled()) return;
      await CareerPowers._grant(actor, item, choice);
    }
  }

  /** @returns {Promise<?{option: object, nodeId: ?string}>} null when it is left for later */
  static async _ask(actor, item, options) {
    const pick = CareerPowers.pickOf(item);
    const left = pick.count - pick.chosen.length;
    const firstUsable = options.findIndex((option) => option.kind !== "missing");
    const rows = options.map((option, index) => {
      const missing = option.kind === "missing";
      const upgrades = option.kind === "upgrade"
        ? `<select name="upgrade${index}">${option.upgrades.map((u) => `<option value="${u.id}">${escapeHTML(u.name)} (${u.cost} XP)</option>`).join("")}</select>`
        : "";
      return `<label class="ffg-career-power-option">
        <input type="radio" name="power" value="${index}" ${index === firstUsable ? "checked" : ""} ${missing ? "disabled" : ""}>
        <span class="ffg-career-power-name">${escapeHTML(option.name)}</span>
        <span class="ffg-career-power-note">${escapeHTML(t(`Option.${option.kind}`))}</span>${upgrades}
      </label>`;
    }).join("");
    const content = `<p>${escapeHTML(t(pick.mode === "free" ? "Ask.Free" : "Ask.Discount", { actor: actor.name, source: item.name }))}</p>
      ${left > 1 ? `<p>${escapeHTML(t("Ask.Left", { count: left }))}</p>` : ""}
      <div class="ffg-career-power-options">${rows}</div>`;
    const result = await DialogV2.wait({
      window: { title: t("Ask.Title", { source: item.name }) },
      classes: ["dialog", SCOPE, "ffg-career-powers"],
      position: { width: 460 },
      content,
      buttons: [
        {
          action: "choose",
          icon: "fa-solid fa-check",
          label: t("Ask.Choose"),
          default: true,
          callback: (_event, button) => {
            const form = button.form;
            const index = Number(form.elements.power?.value);
            return { index, nodeId: form.elements[`upgrade${index}`]?.value ?? null };
          },
        },
        { action: "later", icon: "fa-solid fa-clock", label: t("Ask.Later") },
      ],
      rejectClose: false,
    });
    const option = options[result?.index];
    return option ? { option, nodeId: result.nodeId } : null;
  }

  static async _grant(actor, item, { option, nodeId }) {
    if (option.kind === "discount") {
      return CareerPowers._record(item, { name: option.name, kind: "discount" });
    }
    if (option.kind === "basic") {
      const data = option.source.toObject();
      // as FFGActorSheet#_onDropItemCreate: V14 rejects a core duration with units but no value
      for (const effect of data.effects ?? []) {
        if (effect?.duration && !Number.isInteger(effect.duration.value)) delete effect.duration;
      }
      const [created] = await actor.createEmbeddedDocuments("Item", [data]);
      if (created) await CareerPowers.recordBasic(item, created);
      return;
    }
    const power = actor.items.get(option.power.id);
    const node = power?.system?.upgrades?.[nodeId];
    if (!node || learned(node)) return;
    await power.update({ system: { upgrades: { [nodeId]: { islearned: true } } } });
    await ItemHelpers.syncAEStatus(power, power.getEmbeddedCollection("ActiveEffect"));
    await CareerPowers._record(item, { name: power.name, kind: "upgrade", itemId: power.id, nodeId });
    // worded and marked as a bought upgrade is, so the sheet and the XP log can refund it
    await CareerPowers._log(actor, item, `force power ${power.name} upgrade ${node.name}`, { kind: "tree", type: "forcepower", itemId: power.id, nodeId });
  }

  /** Settle a pick with a basic power that is on the character already (also a dropped one). */
  static async recordBasic(item, power) {
    await CareerPowers._record(item, { name: power.name, kind: "basic", itemId: power.id });
    await CareerPowers._log(power.actor, item, `forcepower ${power.name}`, { kind: "forcepower-base", name: power.name });
  }

  /** The open free pick a dropped power could settle, if the character does not have the power. */
  static openPickFor(actor, powerName) {
    if (!CareerPowers.enabled || actor?.type !== "character") return null;
    const key = nameKey(powerName);
    if (actor.items.some((i) => i.type === "forcepower" && nameKey(i.name) === key)) return null;
    return actor.items.find((item) => {
      if (!CareerPowers.isOpen(item) || CareerPowers.pickOf(item).mode !== "free") return false;
      const list = CareerPowers.listFor(item);
      return list.any > 0 || list.powers.some((name) => nameKey(name) === key);
    }) ?? null;
  }

  static async _log(actor, item, what, refund) {
    const xp = actor.system.experience;
    await xpLogSpend(actor, `${what} (${t("LogNote", { source: item.name })})`, 0, xp.available, xp.total, undefined, refund);
  }

  /* -------------------------------------------- */
  /*  Force Rating                                */
  /* -------------------------------------------- */

  /** Give a character whose only Force source is a specialization their Force Rating of 1. */
  static _ensureRating(actor) {
    ratingQueue = ratingQueue.then(() => CareerPowers._giveRating(actor)).catch((err) => CONFIG.logger.error("Career Powers: could not give a Force Rating", err));
    return ratingQueue;
  }

  static async _giveRating(actor) {
    if (actor?.type !== "character" || CareerPowers.hasForceCareer(actor)) return;
    if ((parseInt(actor.system.stats?.forcePool?.max, 10) || 0) > 0) return;
    const specialization = actor.items.find((item) => item.type === "specialization" && CareerPowers.isForce(item));
    if (!specialization || specialization.effects.some((effect) => effect.flags?.[SCOPE]?.[RATING_FLAG])) return;
    await specialization.createEmbeddedDocuments("ActiveEffect", [{
      name: t("RatingEffect"),
      img: specialization.img,
      changes: [{ key: "system.stats.forcePool.max", mode: AE_MODES.ADD, value: 1 }],
      flags: { [SCOPE]: { [RATING_FLAG]: true } },
    }]);
    ui.notifications.info(t("RatingGained", { actor: actor.name, source: specialization.name }));
  }

  /** The Force Rating effect does nothing beside a Force career, which gives a rating of its own. */
  static suppresses(effect) {
    if (!effect.flags?.[SCOPE]?.[RATING_FLAG]) return false;
    return CareerPowers.hasForceCareer(effect.parent?.actor);
  }

  /* -------------------------------------------- */
  /*  Hooks                                       */
  /* -------------------------------------------- */

  static registerHooks() {
    Hooks.on("createItem", async (item, _options, userId) => {
      if (userId !== game.user.id || !isSource(item) || item.actor?.type !== "character" || item.pack) return;
      const actor = item.actor;
      const carried = item.flags?.[SCOPE]?.[PICK_FLAG];
      const pick = CareerPowers.enabled ? CareerPowers._newPick(actor, item) : null;
      // a copy taken from another character's sheet arrives with that character's pick and rating
      const stale = item.effects.filter((effect) => effect.flags?.[SCOPE]?.[RATING_FLAG]).map((effect) => effect.id);
      if (stale.length) await item.deleteEmbeddedDocuments("ActiveEffect", stale);
      if (pick) await item.update({ [`flags.${SCOPE}.${PICK_FLAG}`]: pick });
      else if (carried) await item.unsetFlag(SCOPE, PICK_FLAG);
      if (!CareerPowers.enabled) return;
      if (item.type === "specialization") await CareerPowers._ensureRating(actor);
      if (pick) await CareerPowers.claim(item);
    });

    Hooks.on("deleteItem", async (item, _options, userId) => {
      const actor = item.parent;
      if (userId !== game.user.id || !(actor instanceof Actor) || actor.type !== "character") return;
      if (item.type === "forcepower") return CareerPowers._reopen(actor, (entry) => entry.itemId === item.id);
      if (!isSource(item) || !CareerPowers.enabled) return;
      const held = CareerPowers.heldChoices(item);
      if (held.length) ui.notifications.warn(t("StillHeld", { source: item.name, powers: held.join(", ") }), { permanent: true });
      await CareerPowers._ensureRating(actor);
    });

    Hooks.on("updateItem", async (item, changed, _options, userId) => {
      if (userId !== game.user.id || item.type !== "forcepower" || item.actor?.type !== "character") return;
      if (!foundry.utils.hasProperty(changed, "system.upgrades")) return;
      await CareerPowers._reopen(item.actor, (entry) => entry.kind === "upgrade" && entry.itemId === item.id && !learned(item.system.upgrades?.[entry.nodeId]));
    });
  }

  /** Free the picks whose choice is gone (refunded or deleted). */
  static async _reopen(actor, gone) {
    for (const item of actor.items.filter(isSource)) {
      const pick = CareerPowers.pickOf(item);
      if (!pick?.chosen.some((entry) => entry.kind !== "discount" && gone(entry))) continue;
      const chosen = pick.chosen.filter((entry) => entry.kind === "discount" || !gone(entry));
      await item.update({ [`flags.${SCOPE}.${PICK_FLAG}`]: { ...pick, chosen } });
    }
  }

  /* -------------------------------------------- */
  /*  Career and specialization sheets            */
  /* -------------------------------------------- */

  /** Context for templates/parts/item/ffg-career-powers.html, or null while the rules are off. */
  static sheetContext(item) {
    if (!isSource(item) || !CareerPowers.enabled) return null;
    const pick = CareerPowers.pickOf(item);
    return {
      ...CareerPowers.listFor(item),
      isSpecialization: item.type === "specialization",
      canPick: game.user.isGM && item.actor?.type === "character",
      isOpen: CareerPowers.isOpen(item),
      chosen: (pick?.chosen ?? []).map((entry) => ({ name: entry.name, note: t(`Chosen.${entry.kind}`) })),
    };
  }

  static activateSheet(sheet, html) {
    const item = sheet.object;
    const root = html.find(".ffg-career-power-list");
    if (!root.length) return;
    root.find(".career-power-pill").on("click", async (event) => {
      event.stopPropagation();
      const power = (await CareerPowers._powers()).get(nameKey(event.currentTarget.dataset.power));
      if (power) power.sheet.render(true);
      else ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.LinkedItemMissing"));
    });
    if (!html[0]?.classList.contains("editable")) return;
    root.find(".career-power-remove").on("click", async (event) => {
      event.stopPropagation();
      const name = event.currentTarget.closest("[data-power]").dataset.power;
      await CareerPowers.setList(item, { powers: CareerPowers.listFor(item).powers.filter((power) => power !== name) });
    });
    root.find("[data-career-power='any']").on("change", (event) => {
      event.stopPropagation();
      return CareerPowers.setList(item, { any: Math.clamp(parseInt(event.currentTarget.value, 10) || 0, 0, MAX_ANY) });
    });
    root.find("[data-career-power='always']").on("change", (event) => {
      event.stopPropagation();
      return CareerPowers.setList(item, { always: event.currentTarget.checked });
    });
    root.find("[data-career-power='reset']").on("click", () => CareerPowers.resetList(item));
    root.find("[data-career-power='pick']").on("click", () => CareerPowers.togglePick(item));
  }
}
