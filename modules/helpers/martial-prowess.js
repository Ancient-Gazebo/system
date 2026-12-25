/**
 * Martial Prowess: a Melee attack with Athletics, a Ranged (Light / Heavy) one with Coordination. The tick box
 * itself is one of the roll dialog's talent options (helpers/talent-options.js); what it does to a weapon is here,
 * since a two-weapon check (helpers/two-weapon.js) uses it on each of its weapons.
 *
 * Table rulings: these checks get no boost dice from Stalker or Physical Training, and a two-weapon attack pays the
 * strain for each weapon the talent is used on (Custom Arsenal's weapons are free, helpers/pc-abilities.js).
 */
import { skillKeyIn } from "./skill-keys.js";

export const MARTIAL_PROWESS = "martialProwess";
export const MARTIAL_PROWESS_STRAIN = 2;

/** Talents whose boost dice stay out of it, though they add to the skill it uses. */
const BARRED = ["stalker", "physicaltraining"];

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const barred = (name) => BARRED.includes(normalize(name).replace(/\d+$/, ""));

export default class MartialProwess {
  /** Whether it is ticked in a roll dialog. */
  static ticked(app) {
    return Boolean(app?._talentChoices?.[MARTIAL_PROWESS]);
  }

  /** The skill it swaps in for a weapon, as the actor's list keys it; null when it does nothing for that weapon. */
  static target(actor, weapon) {
    if (weapon?.type !== "weapon") return null;
    const kind = normalize(weapon.system?.skill?.value ?? weapon.system?.skill);
    const to = kind === "melee" ? "Athletics" : ["rangedlight", "rangedheavy"].includes(kind) ? "Coordination" : null;
    return to ? skillKeyIn(actor?.system?.skills ?? {}, to) ?? null : null;
  }

  /**
   * Boost dice a skill has from Stalker and Physical Training. Read from the effects in force (a talent item's, or a
   * learned box's of a specialization tree), not from the ranks: a copy without modifiers adds nothing to take away.
   */
  static barredBoost(actor, skill) {
    const path = `system.skills.${skill}.boost`.toLowerCase();
    let count = 0;
    for (const item of actor?.items ?? []) {
      if (item.type !== "specialization" && !(item.type === "talent" && barred(item.name))) continue;
      // a tree's effects are named after the modifier keys of the boxes they come from
      const keys = item.type === "talent" ? null : new Set(Object.values(item.system?.talents ?? {}).flatMap((box) => (barred(box?.name) ? Object.keys(box.attributes ?? {}) : [])));
      for (const effect of item.effects ?? []) {
        if (!effect.active || (keys && !keys.has(effect.name))) continue;
        for (const change of effect.changes) {
          if (String(change.key).toLowerCase() === path) count += Math.trunc(Number(effect.scaleChangeValue?.(change) ?? change.value)) || 0;
        }
      }
    }
    return Math.max(0, count);
  }
}
