/**
 * FFG Star Wars Enhancements' Special Ammo, as far as the system's attacks go.
 *
 * The module lets a weapon load another item as its ammunition: gear (a magazine, a box of special
 * rounds) or a weapon / vehicle weapon (a missile, a grenade). It spends the rounds and shows the ammo
 * on the roll card. What the ammo DOES is the system's business, because only the system builds the
 * dice pool and the weapon copy that Apply Damage, Apply Crit and Spend Results read:
 *
 *  - The loaded ammo's modifiers act on the weapon that fires it, like a quality installed on the
 *    weapon: Roll / Result / Dice Modifiers go into the pool (DiceHelpers.getModifiers), skill-scoped
 *    ones into the pool of the skill rolled (assemblePool / the crew roll), Weapon Stat damage and
 *    critical, and the qualities themselves, onto the attack. Gear ammo brings its own modifiers and
 *    its qualities; weapon ammo brings its qualities only (its own damage is its own, for when it is
 *    used as a weapon itself).
 *  - The attack's share is worked out when the roll is made and kept on the roll
 *    (`RollFFG#specialAmmo`), laid over the weapon copy the same way Attack Boosts are, so a card read
 *    later, a reroll or a Bond Invocation sees what the ammo was when it was fired.
 *  - Gear flagged as ammo gives its holder nothing (isSpecialAmmoGearEffect in ActiveEffectFFG#isSuppressed,
 *    kept there so that file imports nothing new). Gear turns its
 *    Roll / Result / Dice Modifiers into effects on EVERY skill (ModifierHelpers.explodeMod), which is
 *    right for a gadget and wrong for a magazine: Accurate on special rounds added a boost to Charm.
 *
 * Ammo with no round left does nothing: the module reports it out of ammo on the card. The module's
 * flags are read off the documents directly (getFlag throws for a scope that is not active), and
 * everything is a no-op unless the module is active and its Enable Special Ammo setting is on.
 */
import ModifierHelpers from "../helpers/modifiers.js";
import AttackBoosts from "../helpers/attack-boosts.js";

export const MODULE_ID = "ffg-star-wars-enhancements";

const WEAPON_TYPES = ["weapon", "shipweapon"];
const AMMO_TYPES = ["gear", "weapon", "shipweapon"];

/** Marker on a weapon copy once the ammo is on it (see AttackBoosts.applyToItemData). */
const MARK = "specialAmmoApplied";

const int = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
};

const moduleFlags = (doc) => doc?.flags?.[MODULE_ID];

export default class SpecialAmmo {
  /** @returns {boolean} whether the module is running with Special Ammo switched on */
  static get enabled() {
    if (!game.modules?.get(MODULE_ID)?.active) return false;
    try {
      return Boolean(game.settings.get(MODULE_ID, "special-ammo-enable"));
    } catch (err) {
      return false;
    }
  }

  /** @returns {boolean} whether an item is flagged "Can Be Used As Ammo" by the module */
  static isAmmo(item) {
    return moduleFlags(item)?.["ammo-data"]?.canBeUsedAsAmmo === true;
  }

  /**
   * Whether ammo has a round to fire, by the module's own rules: unlimited ammo always; a magazine
   * (Threshold above 0) while it has a round, or a spare to refill it from when Automatically Deplete
   * is on; anything else while its quantity lasts.
   * @param {Item} ammo
   */
  static hasRound(ammo) {
    const data = moduleFlags(ammo)?.["ammo-data"] ?? {};
    if (data.unlimited === true) return true;
    const quantity = Number(ammo.system?.quantity?.value ?? ammo.system?.quantity ?? 0) || 0;
    if ((Number(data.ammoMax) || 0) > 0) {
      if ((Number(data.ammoCurrent) || 0) > 0) return true;
      let deplete = false;
      try {
        deplete = Boolean(game.settings.get(MODULE_ID, "special-ammo-auto-deplete"));
      } catch (err) {
        deplete = false;
      }
      return deplete && quantity > 0;
    }
    return quantity > 0;
  }

  /**
   * The ammo loaded in a weapon, with a round left, or null.
   * @param {Item|object} weapon the weapon being fired (an Item, or a plain copy carrying `_id` / `uuid`)
   * @returns {?Item}
   */
  static loaded(weapon) {
    if (!WEAPON_TYPES.includes(weapon?.type) || !this.enabled) return null;
    const setup = moduleFlags(weapon)?.["special-ammo"];
    if (!setup?.hasSpecialAmmo || !setup.selectedAmmo) return null;
    const actor = weapon.actor ?? (weapon.parent instanceof Actor ? weapon.parent : null);
    const ammo = actor?.items?.get(setup.selectedAmmo);
    if (!ammo || ammo.id === weapon.id || !AMMO_TYPES.includes(ammo.type) || !this.isAmmo(ammo)) return null;
    return this.hasRound(ammo) ? ammo : null;
  }

  /**
   * What carries the ammo's modifiers: gear's own modifiers and its qualities, a weapon's qualities.
   * A quality applies unless it is explicitly switched off, as on a weapon.
   * @param {Item} ammo
   * @returns {object[]}
   */
  static sources(ammo) {
    const qualities = (ammo.system?.itemmodifier ?? []).filter((m) => m?.system && m.system.active !== false);
    return ammo.type === "gear" ? [ammo, ...qualities] : qualities;
  }

  /**
   * The ammo's Roll / Result / Dice Modifiers, added to a weapon's pool.
   * @param {DicePoolFFG} dicePool
   * @param {Item} weapon
   */
  static async applyToPool(dicePool, weapon) {
    const ammo = this.loaded(weapon);
    if (!ammo) return dicePool;
    for (const source of this.sources(ammo)) {
      dicePool = await ModifierHelpers.getDicePoolModifiers(dicePool, source, []);
    }
    return dicePool;
  }

  /**
   * The ammo's skill-scoped modifiers (Skill Boost: Ranged (Heavy), ...) for the skill being rolled.
   * On gear they would have reached the skill as effects; ammo gear's effects are suppressed, so the
   * attack gathers them here instead.
   * @param {DicePoolFFG} dicePool
   * @param {string} skill the skill key or name rolled
   * @param {Item} weapon
   * @param {Function} applySkillModifiers DiceHelpers.applySkillModifiers
   */
  static applySkills(dicePool, skill, weapon, applySkillModifiers) {
    const ammo = this.loaded(weapon);
    if (!ammo || !skill) return dicePool;
    for (const source of this.sources(ammo)) {
      // a bare carrier, so the helper reads these attributes and nothing installed on the ammo twice
      dicePool = applySkillModifiers(dicePool, skill, { system: { attributes: source.system?.attributes ?? {} } });
    }
    return dicePool;
  }

  /**
   * The ammo's share of one attack, to keep on the roll: its damage and Critical changes and its
   * qualities, in the shape Attack Boosts use, plus which ammo it was.
   * @param {Item} weapon
   * @returns {?{ammoId: string, name: string, img: string, damage: number, crit: number, qualities: object[], note: string}}
   */
  static forRoll(weapon) {
    const ammo = this.loaded(weapon);
    if (!ammo) return null;
    let damage = 0;
    let crit = 0;
    for (const source of this.sources(ammo)) {
      damage += int(ModifierHelpers.getCalculatedValueFromCurrentAndArray(source, [], "damage", "Weapon Stat"));
      crit += int(ModifierHelpers.getCalculatedValueFromCurrentAndArray(source, [], "critical", "Weapon Stat"));
    }
    const qualities = this.sources(ammo)
      .filter((source) => source !== ammo)
      .map((quality) => ({
        name: String(quality.name ?? ""),
        rank: Math.max(0, int(quality.system?.rank)),
        description: String(quality.system?.description ?? ""),
        img: quality.img ?? null,
      }))
      .filter((quality) => quality.name);
    return { ammoId: ammo.id, name: ammo.name, img: ammo.img, damage, crit, qualities, note: ammo.name };
  }

  /**
   * Lay the ammo over a roll's weapon copy (RollFFG#render and fromData), as Attack Boosts are.
   * @param {object|Item} data
   * @param {?object} ammo a forRoll() result
   * @returns {object|Item}
   */
  static applyToItemData(data, ammo) {
    if (!ammo) return data;
    return AttackBoosts.applyToItemData(data, ammo, { mark: MARK, flag: "specialAmmo" });
  }
}
