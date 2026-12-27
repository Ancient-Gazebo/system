/**
 * Martial Prowess: a Melee attack with Athletics, a Ranged (Light / Heavy) one with Coordination. The tick box
 * itself is one of the roll dialog's talent options (helpers/talent-options.js); what it does to a weapon is here,
 * since a two-weapon check (helpers/two-weapon.js) uses it on each of its weapons.
 *
 * The check is treated as the original one (`countsAs`): what applies to Melee or Ranged checks applies, what applies to
 * Athletics or Coordination checks does not. Table ruling: a two-weapon attack pays the strain for each weapon the
 * talent is used on (Custom Arsenal's weapons are free, helpers/pc-abilities.js).
 */
import { skillKeyIn } from "./skill-keys.js";

export const MARTIAL_PROWESS = "martialProwess";
export const MARTIAL_PROWESS_STRAIN = 2;

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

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
   * The attack a swapped check still is: the skill whose dice, upgrades and symbols go with it. The rank and the
   * characteristic are Athletics' or Coordination's; whatever adds to checks with those two stays out of it.
   * @param {RollBuilderFFG} app
   * @param {?string} skill  the skill the dialog is about to roll with
   * @returns {?string} null when Martial Prowess is not ticked, or another skill was picked since
   */
  static countsAs(app, skill) {
    if (!skill || !this.ticked(app)) return null;
    const actor = app.roll?.data?.document;
    const second = app._twoWeapon && !app._twoWeapon.locked ? actor?.items?.get(app._twoWeapon.id) : null;
    const weapon = [app.roll?.item, second].find((item) => this.target(actor, item) === skill);
    return weapon ? skillKeyIn(actor?.system?.skills ?? {}, weapon.system?.skill?.value ?? weapon.system?.skill) ?? null : null;
  }
}
