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

/** The Limited Ammo quality, by name as OggDude imports it ("Limited Ammo"). */
const isLimitedAmmo = (quality) => String(quality?.name ?? "").trim().toLowerCase() === "limited ammo";

const int = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
};

const moduleFlags = (doc) => doc?.flags?.[MODULE_ID];

export default class SpecialAmmo {
  /**
   * Gear ticked as ammo gives its carrier nothing while Special Ammo is on (ActiveEffectFFG#isSuppressed)
   * and is ordinary gear while it is off. The module's setting does not reload the page, so the
   * characters carrying such gear are prepared again when it changes, on every client.
   */
  static register() {
    Hooks.on("updateSetting", (setting) => {
      if (setting?.key !== `${MODULE_ID}.special-ammo-enable`) return;
      const actors = new Set(game.actors ?? []);
      for (const token of canvas?.tokens?.placeables ?? []) if (token.actor) actors.add(token.actor);
      for (const actor of actors) {
        if (!actor.items?.some((item) => item.type === "gear" && this.isAmmo(item))) continue;
        actor.reset();
        if (actor.sheet?.rendered) actor.sheet.render();
      }
    });
  }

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
   * The rounds ammo has left, by the module's own rules: unlimited ammo has no end; a magazine
   * (Threshold above 0) has its current rounds, and with Automatically Deplete on, a full magazine for
   * each further unit of quantity (an empty magazine with quantity behind it is refilled first);
   * anything else has its quantity.
   * @param {Item} ammo
   * @returns {number}
   */
  static roundsLeft(ammo) {
    const data = moduleFlags(ammo)?.["ammo-data"] ?? {};
    if (data.unlimited === true) return Infinity;
    const quantity = Number(ammo.system?.quantity?.value ?? ammo.system?.quantity ?? 0) || 0;
    const max = Number(data.ammoMax) || 0;
    if (max > 0) {
      const current = Math.max(0, Number(data.ammoCurrent) || 0);
      let deplete = false;
      try {
        deplete = Boolean(game.settings.get(MODULE_ID, "special-ammo-auto-deplete"));
      } catch (err) {
        deplete = false;
      }
      if (!deplete || quantity <= 0) return current;
      return (current > 0 ? current : max) + (quantity - 1) * max;
    }
    return Math.max(0, quantity);
  }

  /** @returns {boolean} whether ammo has a round to fire */
  static hasRound(ammo) {
    return this.roundsLeft(ammo) > 0;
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
   *
   * Limited Ammo is left out. It counts the shots of the weapon that has it, and the module counts
   * the ammo's rounds itself; a dart or a missile used as ammo has Limited Ammo 1 only because it is
   * a single shot when used as a weapon, and that 1 was added to the launcher's (4 became 5).
   * @param {Item} ammo
   * @returns {object[]}
   */
  static sources(ammo) {
    const qualities = (ammo.system?.itemmodifier ?? []).filter(
      (m) => m?.system && m.system.active !== false && !isLimitedAmmo(m)
    );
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
   * Gear ammo's skill-scoped modifiers (Skill Boost: Ranged (Heavy), ...) for the skill being rolled.
   * On gear they would have reached the skill as effects; ammo gear's effects are suppressed, so the
   * attack gathers them here instead. Weapon ammo is left out: a weapon's skill-scoped modifiers reach
   * the character through its own effects while it is equipped, and adding them here as well counted
   * them twice.
   * @param {DicePoolFFG} dicePool
   * @param {string} skill the skill key or name rolled
   * @param {Item} weapon
   * @param {Function} applySkillModifiers DiceHelpers.applySkillModifiers
   */
  static applySkills(dicePool, skill, weapon, applySkillModifiers) {
    const ammo = this.loaded(weapon);
    if (!ammo || ammo.type !== "gear" || !skill) return dicePool;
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
   * @param {object} [options]
   * @param {?string} [options.sharedWith]  the id of ammo another weapon of the same attack fires (a
   *   Two-Weapon attack's primary weapon): when it is this ammo, it needs a round for each weapon
   * @returns {?{ammoId: string, name: string, img: string, damage: number, crit: number, qualities: object[], note: string}}
   */
  static forRoll(weapon, { sharedWith = null } = {}) {
    const ammo = this.loaded(weapon);
    if (!ammo) return null;
    if (sharedWith && sharedWith === ammo.id && this.roundsLeft(ammo) < 2) return null;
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
