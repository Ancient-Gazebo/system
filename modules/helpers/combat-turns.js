/**
 * Slot-aware "whose turn is it" helpers.
 *
 * With generic initiative slots (the default) the Combatant at `combat.turns[combat.turn]` is only
 * the SLOT - the unit that rolled that initiative value. The unit actually acting is whichever
 * combatant claimed the slot this round, and an unclaimed slot belongs to nobody yet. Anything that
 * asks "is it this actor's turn" has to go through the claim, or it answers for the wrong unit.
 *
 * With generic slots switched off the stock Combat document is in use, there are no claims, and the
 * turn's combatant is the one acting. Every helper here handles both.
 */

/**
 * The viewed combat, but only once it is actually running.
 * @returns {?Combat}
 */
export function activeCombat() {
  const combat = game.combat;
  if (!combat) return null;
  if (!(combat.started === true || Number(combat.round) > 0)) return null;
  return combat;
}

/**
 * @param {?Combat} combat
 * @returns {boolean} whether this combat tracks initiative as claimable slots
 */
export function usesSlots(combat) {
  return typeof combat?.getSlotClaims === "function";
}

/**
 * The combatant acting in a given turn entry: the slot's claimant in slot mode (null while the slot
 * is unclaimed), the entry itself otherwise.
 * @param {Combat} combat
 * @param {?Combatant} turn   an entry of `combat.turns`
 * @param {number} [round]
 * @returns {?Combatant}
 */
export function slotClaimant(combat, turn, round = combat?.round) {
  if (!combat || !turn) return null;
  if (!usesSlots(combat)) return turn;
  const claimantId = combat.getSlotClaims(round, turn.id);
  return claimantId ? combat.combatants.get(claimantId) ?? null : null;
}

/**
 * @param {?Combat} [combat]
 * @returns {?Combatant} the combatant whose turn it currently is, if anyone's
 */
export function currentCombatant(combat = activeCombat()) {
  if (!combat) return null;
  return slotClaimant(combat, combat.turns?.[combat.turn]);
}

/**
 * What names a place in the initiative order for as long as it exists. Never its index: that moves as soon as somebody
 * joins or leaves above it. A slot made in the place of a removed unit's answers to the old one's name (CombatFFG).
 * @param {?Combatant} turn   an entry of `combat.turns`
 * @returns {?string}
 */
export function slotKey(turn) {
  return turn?.flags?.starwarsffg?.slotOf ?? turn?.id ?? null;
}

/** Where a slot stands now, by the name {@link slotKey} gave it. @returns {number} its index, -1 when it is gone */
export function slotIndex(combat, key) {
  return key ? (combat?.turns ?? []).findIndex((turn) => turn.id === key || slotKey(turn) === key) : -1;
}

/**
 * A string that changes whenever the acting unit changes: a new round, a new turn, or the current
 * slot being claimed. Used to tell "still the same turn" apart from "a new one began".
 * @param {?Combat} [combat]
 * @returns {?string}
 */
export function turnKey(combat = activeCombat()) {
  if (!combat) return null;
  const acting = currentCombatant(combat);
  // by actor: a unit moved to another place by a removal is a new Combatant
  return `${combat.id}:${combat.round}:${slotKey(combat.turns?.[combat.turn]) ?? "none"}:${acting?.actor?.uuid ?? acting?.id ?? "open"}`;
}

/**
 * Says once that a turn has begun, however many updates the combat gets during it and wherever the GM steps back to. The
 * turn already running when it is made (a reload) counts as begun. Ask it on every client, before asking whose job it is:
 * the client that takes over from a GM who leaves then knows what has been done. Make it at ready.
 */
export class TurnWatch {
  constructor() {
    this._seen = new WeakMap();
    for (const combat of game.combats ?? []) this.begins(combat);
  }

  /** @returns {?Actor} who begins a turn with this update, null when nobody does */
  begins(combat) {
    if (!combat?.started) return null;
    const key = turnKey(combat);
    const seen = this._seen.get(combat) ?? new Set();
    this._seen.set(combat, seen);
    if (seen.has(key)) return null;
    seen.add(key);
    return currentCombatant(combat)?.actor ?? null;
  }
}

/**
 * @param {?Actor} actor
 * @param {?Combat} [combat]
 * @returns {boolean} whether the acting combatant is this actor. Compared by uuid, so an unlinked
 *   token's actor only matches its own token and not its siblings.
 */
export function isActorsTurn(actor, combat = activeCombat()) {
  if (!actor || !combat) return false;
  const acting = currentCombatant(combat)?.actor;
  return !!acting && acting.uuid === actor.uuid;
}

let turnQueue = Promise.resolve();
/** How long one thing that happens at the start of a turn may hold up the next (it may have asked somebody something). */
const TURN_WAIT = 4000;

/**
 * Do something that happens at the start of a turn, after what else does. Fire, poison, bleeding and the rest all begin with the
 * same update; side by side, each would add to the wounds it read before the others had written theirs.
 * @param {() => Promise<any>} work
 * @returns {Promise<any>} what the work gives; an error is the caller's to catch
 */
export function atTurnStart(work) {
  const done = turnQueue.then(work);
  turnQueue = Promise.race([done.catch(() => null), new Promise((resolve) => setTimeout(resolve, TURN_WAIT))]);
  return done;
}

/**
 * Token disposition of a combatant. CombatantFFG exposes it directly (it also covers extra slots
 * that have no token behind them); the stock Combatant only has it on its token.
 * @param {?Combatant} combatant
 * @returns {?number}
 */
export function combatantDisposition(combatant) {
  const raw = combatant?.disposition ?? combatant?.token?.disposition ?? combatant?.actor?.prototypeToken?.disposition;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * Whether a combatant's token is hidden from players on its scene.
 * @param {?Combatant} combatant
 * @returns {boolean}
 */
export function combatantHidden(combatant) {
  return Boolean(combatant?.token?.hidden ?? combatant?.hidden ?? false);
}
