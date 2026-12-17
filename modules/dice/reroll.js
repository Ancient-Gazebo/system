import { RollFFG } from "./roll.js";
import { DicePoolFFG } from "./pool.js";

/**
 * Rebuild an FFG roll's dice pool as a fresh, unevaluated roll. Shared by the chat log's Reroll and
 * Escalate entries and by the Destiny Reroll table tool.
 * @param {RollFFG} original
 * @param {object} [options]
 * @param {boolean} [options.escalate=false]  upgrade the check and the difficulty once each
 * @param {?Function} [options.adjust]  change the rebuilt dice pool before it is rolled
 * @returns {RollFFG}
 */
export function buildReroll(original, { escalate = false, adjust = null } = {}) {
  // Rebuild the fixed symbols that were layered on top of the dice (talents,
  // equipment, manual pool additions) so the reroll carries identical modifiers.
  const added = {};
  for (const result of original.addedResults ?? []) {
    // A bond was paid for with a Destiny Point on that roll; the reroll does not get it for free. Symbols
    // added once the dice were known (Eye for Detail, Raise the Stakes, Showboat) belonged to that result.
    if (result.source === "bond" || result.source === "eyeForDetail" || result.postRoll) continue;
    const key = result.type.toLowerCase();
    added[key] = (added[key] ?? 0) + (result.negative ? -result.value : result.value);
  }

  // Count the FFG dice back into a DicePoolFFG so Escalate can upgrade them.
  // Non-FFG terms (standard dice, numeric modifiers) are carried over verbatim
  // using their `expression` ("2d20") rather than `formula`, because the FFG dice
  // override the latter with a display shorthand ("5p") the parser cannot read.
  const denomToPool = { p: "proficiency", a: "ability", c: "challenge", i: "difficulty", b: "boost", s: "setback", f: "force" };
  const poolCounts = {};
  const extraParts = [];
  let lastOperator = "+";
  for (const t of original.terms) {
    if (t instanceof foundry.dice.terms.OperatorTerm) {
      lastOperator = t.operator;
    } else if (game.ffg.diceterms.includes(t.constructor)) {
      const key = denomToPool[t.constructor.DENOMINATION];
      poolCounts[key] = (poolCounts[key] ?? 0) + t.number;
    } else {
      extraParts.push({ op: lastOperator, expr: t.expression });
    }
  }

  const pool = new DicePoolFFG(poolCounts);
  if (escalate) {
    pool.upgrade(1);
    pool.upgradeDifficulty(1);
  }
  // a reroll with another skill (Talent Rerolls: Quick Witted, The Sum of All Knowledge)
  if (adjust) adjust(pool);

  let formula = pool.renderDiceExpression();
  for (const part of extraParts) {
    formula = formula ? `${formula} ${part.op} ${part.expr}` : part.op === "-" ? `-${part.expr}` : part.expr;
  }

  const reroll = new RollFFG(formula, original.data, added, original.flavorText);
  // the attack's boosts are part of the attack, not of the dice (helpers/attack-boosts.js)
  if (original.attackBoosts) reroll.attackBoosts = original.attackBoosts;
  // so is the special ammo it fired; the reroll is the same shot, so no round is spent on it
  if (original.specialAmmo) reroll.specialAmmo = original.specialAmmo;
  // and a two-weapon attack's second weapon (helpers/two-weapon.js), which used to drop off the reroll
  if (original.twoWeapon) reroll.twoWeapon = original.twoWeapon;
  reroll.rerolled = true;
  return reroll;
}
