/**
 * Animal Companion (the Hermit folio, same toggle as helpers/talent-automation.js): who a character's companions are, and what
 * the talent does for them wherever an attack or a treatment reads it. Kept apart from helpers/talent-seeker.js, which the
 * readers of those (item-rules.js, dice-helpers.js, medicine.js) could not import without a circle.
 *
 * The companions are chosen in the Character Pilot and kept on the character, `flags.starwarsffg.animalCompanions` (actor
 * uuids: a world actor's for a linked token, the token's own otherwise).
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import RangeBands from "./range-bands.js";
import CreatureSize from "./creature-size.js";

export const COMPANION = "Animal Companion";
const IMPROVED = `${COMPANION} (Improved)`;
const SUPREME = `${COMPANION} (Supreme)`;
const FLAG = "animalCompanions";
const SUPREME_DEFENCE = 2;
const NEAR = ["engaged", "short", "medium"];

const has = (actor, name) => talentRanks(actor, name) > 0;

export default class AnimalCompanion {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /** @returns {string[]} the uuids a character's companions are kept under */
  static uuids(actor) {
    const stored = actor?.flags?.starwarsffg?.[FLAG];
    return Array.isArray(stored) ? stored : [];
  }

  /** A character's companions that still exist. @returns {Actor[]} */
  static list(actor) {
    if (!this.enabled || !has(actor, COMPANION)) return [];
    return this.uuids(actor).map((uuid) => fromUuidSync(uuid, { strict: false })).filter((found) => found instanceof Actor);
  }

  static choose(actor, uuids) {
    return actor.update({ [`flags.starwarsffg.${FLAG}`]: uuids });
  }

  /** The characters an actor is the companion of. @returns {Actor[]} */
  static owners(creature) {
    if (!this.enabled || !creature) return [];
    return game.actors.filter((actor) => this.uuids(actor).includes(creature.uuid) && has(actor, COMPANION));
  }

  /** Improved: how much higher the Critical rating of attacks at it counts. */
  static critRating(creature) {
    return this.owners(creature).some((actor) => has(actor, IMPROVED)) ? 1 : 0;
  }

  /** Supreme: defense while it is within medium range of its character. */
  static defence(creature, token = null) {
    const own = token?.object ?? token ?? RangeBands.tokenFor(creature);
    if (!own) return 0;
    return this.owners(creature).some((actor) => {
      if (!has(actor, SUPREME)) return false;
      const master = RangeBands.tokenFor(actor);
      return !!master && NEAR.includes(RangeBands.measure(own, master)?.band);
    }) ? SUPREME_DEFENCE : 0;
  }

  /** The silhouette a creature counts as. Supreme: 0 is 1, and a minion group is one higher. */
  static size(creature, supreme) {
    const size = CreatureSize.recorded(creature) ?? Math.max(1, Math.trunc(Number(creature?.token?.width ?? creature?.prototypeToken?.width)) || 1);
    return supreme ? Math.max(1, size) + (creature?.type === "minion" ? 1 : 0) : size;
  }

  /** What a character may have as companions: the largest silhouette, in all with Supreme. */
  static limits(actor) {
    const supreme = has(actor, SUPREME);
    return { supreme, silhouette: supreme || has(actor, IMPROVED) ? 3 : 2 };
  }
}
