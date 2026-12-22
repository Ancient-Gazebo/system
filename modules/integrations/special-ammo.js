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
 *    its qualities.
 *  - Ammo with a weapon profile of its own - a weapon or vehicle weapon (a grenade, a missile), or gear
 *    switched from one (`flags.starwarsffg.weaponProfile`, helpers/item-type-switch.js) - is what the
 *    launcher fires: its damage and Critical rating REPLACE the launcher's base ones (the launcher's own
 *    modifiers and the attack's boosts still apply on top), and each of its qualities replaces the
 *    launcher's quality of the same name instead of adding to it (a Z50's Blast 6 firing a Blast 4
 *    grenade is Blast 4, not 10), in the pool as well (DiceHelpers.getModifiers). The launcher's other
 *    qualities (Cumbersome) stay. Ammo with no Critical rating ("-") leaves the attack with none.
 *    Attachments on the ammo count: a weapon's damage and Critical are read as derived, gear's are
 *    added from its attachments, and both bring their attachments' qualities and dice modifiers.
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
import { bareQualityName } from "../helpers/weapon-qualities.js";
import ItemRules from "../helpers/item-rules.js";
import { workingAttachments } from "../helpers/working-attachments.js";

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

/** A stat as the weapon card shows it: the derived value unless that is 0 (as AttackBoosts reads it). */
const shown = (stat) => {
  const adjusted = Number(stat?.adjusted) || 0;
  return adjusted !== 0 ? adjusted : Number(stat?.value) || 0;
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
    // Attachments act as they do on a weapon that is fired (DiceHelpers.getModifiers): each one, then
    // its active modifications. A weapon's own Roll / Result / Dice Modifiers are item-scoped (no effect
    // carries them), so a grenade's join the launcher's attack as they join its own when thrown.
    const attachments = [];
    for (const attachment of workingAttachments(ammo)) {
      if (!attachment?.system) continue;
      attachments.push(attachment);
      for (const mod of attachment.system.itemmodifier ?? []) {
        if (mod?.system?.active && !isLimitedAmmo(mod)) attachments.push(mod);
      }
    }
    return [ammo, ...attachments, ...qualities];
  }

  /**
   * The qualities ammo brings to the attack: its own and its attachments' active ones, Limited Ammo and
   * hidden ones left out.
   * @param {Item} ammo
   * @returns {object[]}
   */
  static qualityList(ammo) {
    const listed = (m) => m?.system && m.system.showInQualities !== false && !isLimitedAmmo(m);
    const own = (ammo.system?.itemmodifier ?? []).filter((m) => listed(m) && m.system.active !== false);
    const attached = workingAttachments(ammo).flatMap((attachment) =>
      (attachment?.system?.itemmodifier ?? []).filter((m) => listed(m) && m.system.active)
    );
    return [...own, ...attached];
  }

  /**
   * The bare names of the qualities that loaded ammo with a weapon profile replaces on the launcher
   * (see the header), for DiceHelpers.getModifiers to leave the launcher's out of the pool.
   * @param {Item} weapon
   * @returns {Set<string>}
   */
  static replacedQualityNames(weapon) {
    const ammo = this.loaded(weapon);
    if (!ammo || !this.profile(ammo)) return new Set();
    return new Set(this.qualityList(ammo).map((m) => bareQualityName(m.name)).filter(Boolean));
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
    const profile = this.profile(ammo);
    let damage = 0;
    let crit = 0;
    // a weapon's derived damage and Critical already hold its qualities' and attachments' Weapon Stat changes
    if (!profile?.derived) {
      for (const source of this.sources(ammo)) {
        damage += int(ModifierHelpers.getCalculatedValueFromCurrentAndArray(source, [], "damage", "Weapon Stat"));
        crit += int(ModifierHelpers.getCalculatedValueFromCurrentAndArray(source, [], "critical", "Weapon Stat"));
      }
    }
    // Ammo with a profile replaces the launcher's BASE damage and Critical: the difference rides as a change,
    // so the launcher's own modifiers and the attack's boosts still apply on top. Ammo with no Critical
    // rating ("-") takes the attack's away (applyToItemData).
    if (profile) {
      damage += profile.damage - int(weapon.system?.damage?.value);
      if (profile.crit > 0) crit += profile.crit - int(weapon.system?.crit?.value);
    }
    const qualities = this.qualityList(ammo)
      .map((quality) => ({
        name: String(quality.name ?? ""),
        rank: Math.max(0, int(quality.system?.rank)),
        description: String(quality.system?.description ?? ""),
        img: quality.img ?? null,
      }))
      .filter((quality) => quality.name);
    // the ammo's own rules for the attack: its Critical roll modifier and spend costs (helpers/item-rules.js)
    const result = { ammoId: ammo.id, name: ammo.name, img: ammo.img, damage, crit, qualities, note: ammo.name, ...ItemRules.ammoRecord(ammo) };
    if (profile) result.profile = { damage: profile.damage, crit: profile.crit };
    return result;
  }

  /**
   * The weapon profile ammo fires with, or null for plain ammo (a magazine adds to the weapon's profile).
   * A weapon's is its own, as derived (attachments and qualities included); gear switched from a weapon
   * keeps the weapon's in `flags.starwarsffg.weaponProfile`, and its own modifiers are added by forRoll.
   * @param {Item} ammo
   * @returns {?{damage: number, crit: number, derived: boolean}}
   */
  static profile(ammo) {
    if (WEAPON_TYPES.includes(ammo?.type)) {
      return { damage: shown(ammo.system?.damage), crit: shown(ammo.system?.crit), derived: true };
    }
    const stored = ammo?.type === "gear" ? ammo.flags?.starwarsffg?.weaponProfile : null;
    if (stored && typeof stored === "object") {
      return { damage: int(stored.damage?.value), crit: int(stored.crit?.value), derived: false };
    }
    return null;
  }

  /**
   * Take the launcher's own qualities that the ammo has as well off a weapon copy, so the ammo's replace
   * them. Ranks added by the attack's boosts (flagged `attackBoost`) are kept. Works on a plain copy.
   * @param {object} data
   * @param {object[]} qualities the ammo's, as forRoll lists them
   * @returns {object}
   */
  static _dropReplacedQualities(data, qualities) {
    const names = new Set((qualities ?? []).map((quality) => bareQualityName(quality?.name)).filter(Boolean));
    const system = data?.system;
    if (!names.size || !system) return data;
    const replaced = (mod) => names.has(bareQualityName(mod?.name));
    const boosted = (mod) => Boolean(mod?.flags?.starwarsffg?.attackBoost);
    if (Array.isArray(system.itemmodifier)) {
      system.itemmodifier = system.itemmodifier.filter((mod) => boosted(mod) || !replaced(mod));
    }
    if (Array.isArray(system.itemattachment)) {
      system.itemattachment = foundry.utils.deepClone(system.itemattachment);
      for (const attachment of system.itemattachment) {
        for (const mod of attachment?.system?.itemmodifier ?? []) {
          if (mod?.system?.active && replaced(mod)) mod.system.active = false;
        }
      }
    }
    // the summarized list the card and Apply Damage / Crit read: only the boosts' ranks are left
    const summarized = system.doNotSubmit?.qualities;
    if (Array.isArray(summarized)) {
      const boostRanks = {};
      for (const mod of system.itemmodifier ?? []) {
        if (!boosted(mod) || !replaced(mod)) continue;
        const bare = bareQualityName(mod.name);
        boostRanks[bare] = (boostRanks[bare] ?? 0) + int(mod.system?.rank);
      }
      system.doNotSubmit.qualities = summarized.filter((entry) => {
        const bare = bareQualityName(entry?.name);
        if (!names.has(bare)) return true;
        if (!(bare in boostRanks)) return false;
        entry.totalRanks = boostRanks[bare] || null;
        return true;
      });
    }
    return data;
  }

  /**
   * Lay the ammo over a roll's weapon copy (RollFFG#render and fromData), as Attack Boosts are.
   * @param {object|Item} data
   * @param {?object} ammo a forRoll() result
   * @returns {object|Item}
   */
  static applyToItemData(data, ammo) {
    if (!ammo) return data;
    // ammo with a weapon profile: its qualities replace the launcher's of the same name (see the header)
    const fresh = Boolean(ammo.profile && data && AttackBoosts.appliesTo(data) && !data.flags?.starwarsffg?.[MARK]);
    if (fresh) {
      if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
      data = this._dropReplacedQualities(data, ammo.qualities);
    }
    data = AttackBoosts.applyToItemData(data, ammo, { mark: MARK, flag: "specialAmmo" });
    if (fresh && data?.system) {
      // Attack Boosts leave a weapon's Critical rating there or not as it was: ammo with no rating ("-")
      // takes the attack's away, and a launcher with none takes the ammo's.
      if (!(ammo.profile.crit > 0)) {
        data.system.crit = { ...(data.system.crit ?? {}), value: 0, adjusted: 0 };
      } else if (shown(data.system.crit) === 0) {
        data.system.crit = { ...(data.system.crit ?? {}), value: ammo.profile.crit, adjusted: ammo.profile.crit };
      }
      // AttackBoosts marks only a copy it changed; mark this one too, so nothing above runs twice
      data.flags ??= {};
      data.flags.starwarsffg ??= {};
      data.flags.starwarsffg[MARK] = true;
    }
    return data;
  }
}
