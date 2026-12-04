/**
 * Talents that reward striking a target that has not acted yet this encounter (matched by name):
 *   - Quick Strike: a boost die per rank on combat checks against such targets. Added to the pool when
 *     the roll dialog opens, with the situational attack modifiers (helpers/attack-modifiers.js).
 *   - Sorry About the Mess: the weapon's Critical rating -1 (minimum 1) against such targets, on both
 *     weapons of a two-weapon attack. Decided when the roll is made and kept on the roll
 *     (`RollFFG#critReduction`), then laid over the weapon copies the roll embeds whenever they are
 *     built, as Attack Boosts are, so the card, Spend Results and Apply Crit all follow.
 *   - Shoot First: its out-of-turn attack treats the foe as not having acted. A tick box in the roll
 *     dialog (offered when the targets have acted) that turns the two talents above on for the attack.
 *
 * "Has acted" (table rulings): nobody has acted while no combat is running (an ambush before initiative
 * is rolled), and neither has a token that is not in the running combat. In one, a combatant has acted
 * once it has claimed an initiative slot in any round (generic slots - its turn starts at the claim), or,
 * without slots, once its turn has come up. With several targets, every one has to be fresh.
 */
import { activeCombat, usesSlots } from "./combat-turns.js";

const MARK = "critReductionApplied";
const WEAPON_TYPES = ["weapon", "shipweapon"];
export const QUICK_STRIKE = "Quick Strike";
export const SORRY_ABOUT_THE_MESS = "Sorry About the Mess";
export const SHOOT_FIRST = "Shoot First";
/** The roll dialog's Shoot First tick box (an attack option, see AttackModifiers). */
export const SHOOT_FIRST_OPTION = "shootFirst";

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const shown = (stat) => {
  const adjusted = Number(stat?.adjusted) || 0;
  return adjusted !== 0 ? adjusted : Number(stat?.value) || 0;
};

/** Ranks of a talent an actor has, from every specialization tree and talent item (by name). */
export function talentRanks(actor, name) {
  const wanted = normalize(name);
  let ranks = 0;
  for (const talent of actor?.talentList ?? []) {
    if (normalize(talent?.name) !== wanted) continue;
    const rank = Number(talent.rank);
    ranks += Number.isFinite(rank) ? Math.max(0, rank) : 1;
  }
  return ranks;
}

/**
 * Whether a token has acted yet this encounter.
 * @param {Token|TokenDocument} token
 * @param {?Combat} [combat]
 * @returns {boolean}
 */
export function hasActed(token, combat = activeCombat()) {
  const doc = token?.document ?? token;
  if (!combat || !doc) return false;
  const sceneId = doc.parent?.id;
  const combatants = combat.combatants.filter((combatant) => combatant.tokenId === doc.id && (!combatant.sceneId || !sceneId || combatant.sceneId === sceneId));
  if (!combatants.length) return false;
  if (usesSlots(combat)) {
    const ids = new Set(combatants.map((combatant) => combatant.id));
    const claims = combat.getFlag("starwarsffg", "combatClaims") ?? {};
    return Object.values(claims).some((round) => Object.values(round ?? {}).some((id) => ids.has(id)));
  }
  if (Number(combat.round) > 1) return true;
  return combatants.some((combatant) => {
    const index = combat.turns.findIndex((turn) => turn.id === combatant.id);
    return index >= 0 && index <= combat.turn;
  });
}

/** @returns {boolean} whether there are targets and none of them has acted yet */
export function allFresh(targets, combat = activeCombat()) {
  const list = Array.from(targets ?? []);
  return list.length > 0 && list.every((target) => !hasActed(target, combat));
}

export default class FirstStrike {
  /**
   * The Critical reduction for an attack about to be rolled from the roll dialog, or null.
   * @param {RollBuilderFFG} app
   * @returns {?{amount: number, source: string}}
   */
  static forRoll(app) {
    const item = app?.roll?.item;
    // a vehicle's ram (helpers/ramming.js) has no Critical rating to lower
    if (!WEAPON_TYPES.includes(item?.type) || item?.flags?.starwarsffg?.ram) return null;
    const actor = app.roll.data?.document instanceof Actor ? app.roll.data.document : item.parent;
    if (!(actor instanceof Actor) || talentRanks(actor, SORRY_ABOUT_THE_MESS) <= 0) return null;
    const shootFirst = SHOOT_FIRST_OPTION in (app._attackChoices ?? {});
    if (!shootFirst && !allFresh(game.user.targets)) return null;
    return { amount: 1, source: SORRY_ABOUT_THE_MESS };
  }

  /**
   * Lay the reduction over a weapon copy the roll embeds. Returns the copy to use: the same object,
   * changed, or a plain copy when it was given a live document (which must never be changed). A copy
   * that already has it is left alone.
   * @param {object|Item} data
   * @param {?{amount: number, source: string}} reduction
   */
  static applyToItemData(data, reduction) {
    const amount = Math.trunc(Number(reduction?.amount) || 0);
    if (!amount || !data || !WEAPON_TYPES.includes(data.type)) return data;
    if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
    data.flags ??= {};
    data.flags.starwarsffg ??= {};
    if (data.flags.starwarsffg[MARK]) return data;
    data.flags.starwarsffg[MARK] = true;
    const system = (data.system ??= {});
    const crit = shown(system.crit);
    // a weapon without a Critical rating stays without one; one with a rating never goes below 1
    if (crit <= 0) return data;
    const next = Math.max(1, crit - amount);
    system.crit = { ...(system.crit ?? {}), value: next, adjusted: next };
    data.flags.starwarsffg.critReduction = {
      summary: game.i18n.format("SWFFG.FirstStrike.CardLine", { source: reduction.source ?? SORRY_ABOUT_THE_MESS, from: crit, to: next }),
    };
    return data;
  }
}
