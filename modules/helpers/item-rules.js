/**
 * Rules an item carries in its flags (5.0.26), for the attacks and hazards it takes part in. Modules write them; the
 * Crafting Wizard's improvements and flaws are where they come from ("When this weapon scores a Critical Injury, the
 * character subtracts 10 from the critical roll", "Blast Quality may be triggered for one fewer Advantage").
 *
 *  - `flags.starwarsffg.critRollModifier` (number) on a weapon, or on the ammo loaded in it: added to the Critical
 *    Injury roll of the crits its attacks score (Apply Crit's Additional Modifier).
 *  - `flags.starwarsffg.spendCosts` ({ key: delta }) on a weapon, or its loaded ammo: changes what its attack's spends
 *    cost in advantage. Keys are the active quality keys of helpers/weapon-qualities.js (blast, guided, knockdown, ...)
 *    and Spend Results' table option ids (dropWeapon).
 *  - `flags.starwarsffg.incomingSpendCosts` ({ key: delta }) on an equipped item: the same, on attacks against its
 *    owner (Top-Heavy armour: Knockdown costs 1 less against the wearer; a Knuckle Guard: Disarm costs 1 more).
 *  - `flags.starwarsffg.fallReduction` ({ damage, strain }) on an equipped item: less from a fall (helpers/hazards.js).
 *
 * An advantage cost never falls below 1, and the triumph alternative is left as it is. Ammo's flags reach the attack
 * through the roll's `specialAmmo` record (integrations/special-ammo.js forRoll: `critRoll`, `spendCosts`).
 */

const int = (v) => Math.trunc(Number(v)) || 0;
const flagsOf = (item) => item?.flags?.starwarsffg ?? {};
const equipped = (item) => Boolean(item?.system?.equippable?.equipped) && item.system.equippable.carried !== false;

export default class ItemRules {
  /** The ammo record's copy of an ammo item's rules, for SpecialAmmo.forRoll. */
  static ammoRecord(ammo) {
    const f = flagsOf(ammo);
    const out = {};
    if (int(f.critRollModifier)) out.critRoll = int(f.critRollModifier);
    if (f.spendCosts && typeof f.spendCosts === "object") out.spendCosts = { ...f.spendCosts };
    return out;
  }

  /**
   * The change to a spend's advantage cost on an attack: the weapon's and its ammo's own, and those of what the
   * target has equipped.
   * @param {object} item     the roll's weapon copy
   * @param {?object} ammo    the roll's specialAmmo record
   * @param {?Actor} target   the attack's target
   * @param {string} key      a quality key or table option id
   * @returns {number}
   */
  static costDelta(item, ammo, target, key) {
    let delta = int(flagsOf(item).spendCosts?.[key]) + int(ammo?.spendCosts?.[key]);
    for (const it of target?.items ?? []) {
      if (equipped(it)) delta += int(flagsOf(it).incomingSpendCosts?.[key]);
    }
    return delta;
  }

  /** Costs with an advantage change laid on (never below 1; triumph unchanged). */
  static adjustCosts(costs, delta) {
    if (!delta || !costs?.advantage) return costs;
    return { ...costs, advantage: Math.max(1, costs.advantage + delta) };
  }

  /** What the weapon and its ammo add to the Critical Injury roll of a crit they score. */
  static critRoll(item, ammo) {
    return int(flagsOf(item).critRollModifier) + int(ammo?.critRoll);
  }

  /**
   * What an actor's equipped items take off a fall.
   * @param {Actor} actor
   * @returns {{damage: number, strain: number, names: string[]}}
   */
  static fallReduction(actor) {
    const out = { damage: 0, strain: 0, names: [] };
    for (const it of actor?.items ?? []) {
      const r = equipped(it) ? flagsOf(it).fallReduction : null;
      if (!r) continue;
      const damage = Math.max(0, int(r.damage));
      const strain = Math.max(0, int(r.strain));
      if (!damage && !strain) continue;
      out.damage += damage;
      out.strain += strain;
      out.names.push(it.name);
    }
    return out;
  }
}
