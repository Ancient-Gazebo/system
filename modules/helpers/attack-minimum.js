/**
 * Minimum attack difficulty (house rule, setting `enableAttackMinimum`): an attack on a character, an adversary or a
 * vehicle always has at least one difficulty die, whatever lowers it (a big target, talents, attachments, dice taken out
 * by hand). A die upgraded to a challenge die counts.
 *
 * The rule travels as `DicePoolFFG#minDifficulty`: `upgradeDifficulty` then upgrades the die the rule brings instead of
 * adding a first one, and the roll dialog lays the die itself over the finished pool (RollBuilderFFG#_effectivePool),
 * never into the pool being edited, so taking a reduction back does not leave an extra die behind.
 */
const SETTING = "enableAttackMinimum";
const TARGET_TYPES = ["character", "nemesis", "rival", "minion", "vehicle"];

export default class AttackMinimum {
  static get enabled() {
    return game.settings.get("starwarsffg", SETTING);
  }

  /**
   * The fewest difficulty dice a check may have against the user's targets.
   * @param {?string} kind      what kind of attack it is (DiceHelpers.attackKind), null for none
   * @param {?Actor} [attacker] left out of the targets
   * @returns {0|1}
   */
  static forAttack(kind, attacker = null) {
    if (!kind || !this.enabled) return 0;
    const someone = Array.from(game.user?.targets ?? []).some(({ actor }) => actor && TARGET_TYPES.includes(actor.type) && actor.uuid !== attacker?.uuid);
    return someone ? 1 : 0;
  }

  /** @returns {boolean} whether the pool has fewer difficulty dice than its minimum */
  static short(pool) {
    return (Number(pool.difficulty) || 0) + (Number(pool.challenge) || 0) < (Number(pool.minDifficulty) || 0);
  }

  /** The line in the roll dialog that says where the die comes from. */
  static paint(poolDiv, shown) {
    const line = poolDiv?.parentElement?.querySelector(".ffg-attack-minimum");
    if (!shown) return line?.remove();
    if (line || !poolDiv) return;
    const note = document.createElement("div");
    note.className = "ffg-attack-minimum";
    note.textContent = game.i18n.localize("SWFFG.AttackMinimum.Notice");
    poolDiv.after(note);
  }
}
