/**
 * What a character's advances cost, and buying and refunding them: the one place both the character sheet and the
 * Character Creator go through.
 *
 * A skill rank or a characteristic is a "purchased-<id>" Active Effect that also takes the XP off, so refunding it is
 * deleting it. An item (a specialization, a Force power) comes off the stored XP, which `ActorHelpers.baseExperience`
 * reads. Every purchase is a line in the XP log (`flags.starwarsffg.xpLog`), whose newest line holds the XP as the sheet
 * shows it.
 *
 * Nothing here asks the user anything.
 */
import ActorHelpers, { logDate, purchaseCost, xpLogEarn, xpLogSpend } from "./actor-helpers.js";
import CareerPowers from "./career-powers.js";
import ItemHelpers from "./item-helpers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";

const number = (value) => Number(value) || 0;

/** How the XP log refers to an item bought whole, by type (ActorSheetFFG refunds by it). */
export const BASE_REFUND_KINDS = {
  forcepower: "forcepower-base",
  signatureability: "signatureability-base",
  specialization: "specialization-base",
};

export default class XpPurchase {
  /** The XP the sheet shows. */
  static available(actor) {
    return number(actor.system.experience?.available);
  }

  static canAfford(actor, cost) {
    return cost <= this.available(actor);
  }

  /* -------------------------------------------- */
  /*  Prices                                      */
  /* -------------------------------------------- */

  /** The next rank: 5 XP per rank, 5 more outside the career skills. */
  static skillCost(actor, skill) {
    const data = actor.system.skills[skill];
    return (number(data?.rank) + 1) * 5 + (data?.careerskill ? 0 : 5);
  }

  /** The next point: ten times the new value. */
  static characteristicCost(actor, characteristic) {
    return (number(actor.system.characteristics[characteristic]?.value) + 1) * 10;
  }

  /** House rule: a specialization outside the career costs no more than one inside it. */
  static specializationCost(actor) {
    return (actor.items.filter((item) => item.type === "specialization").length + 1) * 10;
  }

  /* -------------------------------------------- */
  /*  What may be bought                          */
  /* -------------------------------------------- */

  /** The entries of the compendiums a setting lists (comma separated), read from their indexes. */
  static async _entries(setting, type, fields) {
    const entries = [];
    for (const source of game.settings.get("starwarsffg", setting).split(",")) {
      const pack = game.packs.get(source.trim());
      if (!pack) continue;
      for (const entry of await pack.getIndex({ fields })) {
        if (entry.type === type) entries.push({ ...entry, id: entry._id, uuid: entry.uuid ?? pack.getUuid(entry._id) });
      }
    }
    return entries;
  }

  /**
   * The specializations a character may take. An Items directory copy of the same name is offered in place of the
   * compendium entry, so that a tree edited there reaches later buyers too (ItemHelpers.worldCopies).
   * @returns {Promise<{inCareer: object, outCareer: object[], universal: object[], unclear: Set<string>}|null>} null
   *          without a career
   */
  static async specializationOffers(actor) {
    const listed = actor.items.find((item) => item.type === "career")?.system?.specializations;
    if (!listed) return null;
    const names = new Set(Object.values(listed).map((entry) => entry?.name));
    const copies = ItemHelpers.worldCopies("specialization");
    const unclear = new Set();
    const copyOf = (name) => {
      const copy = copies.get(name);
      if (copy === null) unclear.add(name);
      return copy ?? null;
    };
    const inCareer = Object.fromEntries(Object.entries(listed).map(([key, entry]) => {
      const copy = copyOf(entry?.name);
      return [key, copy ? { ...entry, id: copy.id, source: copy.uuid } : entry];
    }));
    const outCareer = [];
    const universal = [];
    const seen = new Set();
    for (const entry of await this._entries("specializationCompendiums", "specialization", ["system.universal"])) {
      if (names.has(entry.name)) continue;
      const copy = copyOf(entry.name);
      // two specialization compendiums holding one name would list the same copy twice
      if (copy && seen.has(copy.id)) continue;
      if (copy) seen.add(copy.id);
      const item = copy ?? entry;
      (item.system?.universal ? universal : outCareer).push({ name: item.name, id: item.id, source: item.uuid });
    }
    const byName = (a, b) => a.name.localeCompare(b.name);
    return { inCareer, outCareer: outCareer.sort(byName), universal: universal.sort(byName), unclear };
  }

  /** The basic Force powers, a World Item taking the place of the compendium entry of its name. */
  static async forcePowerOffers(actor) {
    const offers = [];
    const add = (item) => offers.push({
      name: item.name,
      id: item.id,
      source: item.uuid,
      cost: CareerPowers.price(actor, item).cost,
      careerPower: CareerPowers.isCareerPower(actor, item.name),
      requiredForceRating: parseInt(item.system?.required_force_rating),
    });
    for (const item of game.items) if (item.type === "forcepower") add(item);
    for (const entry of await this._entries("forcePowerCompendiums", "forcepower", ["system.base_cost", "system.required_force_rating"])) {
      if (!offers.some((offer) => offer.name === entry.name)) add(entry);
    }
    return offers.sort((a, b) => a.name.localeCompare(b.name));
  }

  /* -------------------------------------------- */
  /*  Buying                                      */
  /* -------------------------------------------- */

  /**
   * The Active Effect of a bought rank, which takes its XP off as well.
   * @param {Actor} actor
   * @param {string} path    what is raised
   * @param {number} value
   * @param {number} cost
   * @returns {Promise<string>} the purchase's id, which the effect's name and the XP log hold
   */
  static async spend(actor, path, value, cost) {
    const id = foundry.utils.randomID();
    const change = (key, amount) => ({ key, type: AE_TYPES.ADD, value: amount });
    const changes = [change(path, value), change("system.experience.available", cost * -1)];
    // Brawn raises soak and the wound and encumbrance thresholds, Willpower the strain threshold (these changes are
    // written by hand, not through explodeMod)
    if (path === "system.characteristics.Brawn.value") {
      changes.push(change("system.stats.soak.value", value), change("system.stats.wounds.max", value), change("system.stats.encumbrance.max", value));
    }
    if (path === "system.characteristics.Willpower.value") changes.push(change("system.stats.strain.max", value));
    await actor.createEmbeddedDocuments("ActiveEffect", [{ name: `purchased-${id}`, changes }]);
    return id;
  }

  static async buySkill(actor, skill) {
    const cost = this.skillCost(actor, skill);
    const rank = number(actor.system.skills[skill].rank);
    const { available, total } = actor.system.experience;
    if (cost > available) return false;
    const id = await this.spend(actor, `system.skills.${skill}.rank`, 1, cost);
    await xpLogSpend(actor, `skill rank ${skill} ${rank} --> ${rank + 1}`, cost, available - cost, total, id);
    return true;
  }

  static async buyCharacteristic(actor, characteristic) {
    const cost = this.characteristicCost(actor, characteristic);
    const value = number(actor.system.characteristics[characteristic].value);
    const { available, total } = actor.system.experience;
    if (cost > available) return false;
    const id = await this.spend(actor, `system.characteristics.${characteristic}.value`, 1, cost);
    await xpLogSpend(actor, `characteristic ${characteristic} level ${value} --> ${value + 1}`, cost, available - cost, total, id);
    return true;
  }

  /**
   * Buy an item whole: a specialization, a Force power, a talent.
   * @param {Actor} actor
   * @param {Item} item
   * @param {number} price
   * @returns {Promise<Item|null>} the character's copy
   */
  static async buyItem(actor, item, price) {
    const cost = purchaseCost(price);
    const { available, total } = actor.system.experience;
    if (cost === null || cost > available) return null;
    // priced before the item lands: a power bought is not its own reason for a discount
    const discounted = item.type === "forcepower" && CareerPowers.price(actor, item).discounted;
    const [created] = await actor.createEmbeddedDocuments("Item", [item]);
    if (!created) return null;
    // an item cannot be granted by an Active Effect, so its cost comes off the stored XP
    await actor.update({ system: { experience: { available: ActorHelpers.baseExperience(actor).available - cost } } });
    const note = discounted ? ` (${game.i18n.localize("SWFFG.CareerPowers.DiscountLog")})` : "";
    const kind = BASE_REFUND_KINDS[item.type];
    await xpLogSpend(actor, `new ${item.type} ${item.name}${note}`, cost, available - cost, total, undefined, kind ? { kind, name: item.name } : undefined);
    return created;
  }

  /**
   * A species' starting XP, granted as the species is added (the deleteItem hook in swffg-main.js takes it back).
   * @param {Actor} actor
   * @param {object} species  the species' data
   */
  static async grantSpeciesXp(actor, species) {
    const amount = parseInt(species.system?.startingXP) || 0;
    // the log shows the XP as the sheet does; the grant goes on the stored XP, or the purchases would be taken off twice
    const { available, total } = actor.system.experience;
    const base = ActorHelpers.baseExperience(actor);
    await actor.update({ system: { experience: { available: base.available + amount, total: base.total + amount } } });
    await xpLogEarn(actor, amount, number(available) + amount, number(total) + amount, game.i18n.format("SWFFG.GrantXPSpecies", { species: species.name }));
  }

  /* -------------------------------------------- */
  /*  Refunding                                   */
  /* -------------------------------------------- */

  /** The effect of a purchase, by the id the XP log holds. */
  static purchase(actor, id) {
    return id ? actor.effects.find((effect) => effect.name.includes(id)) ?? null : null;
  }

  /** The newest bought rank of a path that can still be refunded: its id, or null. */
  static lastPurchase(actor, path) {
    const log = actor.getFlag("starwarsffg", "xpLog") || [];
    for (const entry of log) {
      if (entry.action !== "purchased" || !entry.id) continue;
      const effect = this.purchase(actor, entry.id);
      if (effect?.system?.changes?.some((change) => change.key === path)) return entry.id;
    }
    return null;
  }

  /**
   * Take a bought rank back.
   * @returns {Promise<boolean>}
   */
  static async refund(actor, id) {
    const effect = this.purchase(actor, id);
    if (!effect) return false;
    const log = foundry.utils.deepClone(actor.getFlag("starwarsffg", "xpLog") || []);
    let cost = 0;
    let description = "unknown";
    for (const entry of log) {
      if (entry.id !== id) continue;
      cost = entry.xp.cost;
      description = entry.description;
      // no effect stands for this purchase any more
      entry.id = undefined;
    }
    // The newest line always holds the XP after its own purchase, as the sheet shows it. The stored value is without the
    // purchases' effects, and the prepared one has not settled right after the effect is deleted.
    const newest = log[0]?.xp;
    const before = (field) => (Number.isFinite(Number(newest?.[field])) ? Number(newest[field]) : number(actor.system.experience[field]));
    const available = before("available") + number(cost);
    const total = before("total");
    await actor.deleteEmbeddedDocuments("ActiveEffect", [effect.id]);
    log.unshift({ action: "refunded", id: undefined, xp: { cost, available, total }, date: logDate(), description });
    await actor.setFlag("starwarsffg", "xpLog", log);
    return true;
  }
}
