/**
 * GM bridge for privileged writes to targets a player does not own.
 *
 * Applying damage or a critical injury from an attack chat card writes to the
 * TARGET actor (wounds/strain, or an embedded crit item). That write runs on
 * the attacking player's client, but players are not owners of the NPC/vehicle
 * they are shooting at, so Foundry rejects it ("lacks permission to update
 * ActorDelta ... in parent Token ..."). Foundry has NO built-in forwarding that
 * retries the write as a GM, so we forward it ourselves over the system socket
 * and let the active GM apply it.
 *
 * Note that `game.socket.emit` does not deliver back to the sender, so anyone
 * who CAN modify the target (the GM, or a player who happens to own it) must
 * still perform the write locally -- otherwise a GM clicking the button would
 * emit an event no one processes.
 */

import { destroyShip, killMinion } from "./minions.js";
import { applyNextCheckLocal, applyStatusLocal, removeStatusLocal } from "./status-effects.js";
import { chargeActionStrain } from "./crit-automation.js";
import CheckOutcome from "../dice/check-outcome.js";

const FFG_SOCKET = "system.starwarsffg";

/**
 * The actor's one-time statuses (Boost / Setback Next Check and the like), which the next roll uses up.
 * The marker moved to flags under V14; the old `system.duration` is still read for older effects.
 * @param {Actor} actor
 * @returns {string[]}
 */
export function onceEffectIds(actor) {
  return (actor?.effects?.contents ?? [])
    .filter((effect) => (effect?.flags?.starwarsffg?.duration ?? effect?.system?.duration) === "once")
    .map((effect) => effect.id);
}

/**
 * The actor's statuses that wait for a check with Force dice (Flyn's Echo, helpers/flyns-echo.js). One
 * switched off adds nothing to the check, so it is not used up by it either.
 * @param {Actor} actor
 * @returns {string[]}
 */
export function forcePowerEffectIds(actor) {
  return (actor?.effects?.contents ?? [])
    .filter((effect) => !effect.disabled && effect?.flags?.starwarsffg?.duration === "forcePower")
    .map((effect) => effect.id);
}

/**
 * What a roll uses up (dice/roll-builder.js): the roller's one-time statuses (and Flyn's Echo, on a check
 * with Force dice), At the Brink's strain for
 * the action (only when it is due, checked again here), and one round of a weapon's ammo. Nothing else
 * can be changed this way.
 * @param {Actor} actor
 * @param {{onceEffects?: boolean, forcePowerEffects?: boolean, actionStrain?: boolean, ammoItemId?: string}} op
 */
async function spendRollCosts(actor, op) {
  // the roller is told; the GM charging it for them is not
  if (op.actionStrain) await chargeActionStrain(actor, { notify: false });
  const ids = [...(op.onceEffects ? onceEffectIds(actor) : []), ...(op.forcePowerEffects ? forcePowerEffectIds(actor) : [])];
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  const item = op.ammoItemId ? actor.items.get(op.ammoItemId) : null;
  if (item) {
    const { default: SpecialAmmo } = await import("../integrations/special-ammo.js");
    if (SpecialAmmo.countsShots(item)) await SpecialAmmo.spendRound(item);
  }
}
const APPLY_EVENT = "ffgApplyToTarget";

/**
 * Perform the actual privileged operation against an actor the current client
 * is allowed to modify.
 * @param {Actor} actor
 * @param {object} op
 * @param {"damage"|"crit"|"heal-crit"|"crit-attempt"|"medicine"|"kill-minion"|"destroy-ship"|"next-check"|"status"|"remove-status"|"remove-marker"|"vehicle-pilot"|"roll-costs"|"ion-item"|"improvised-broken"|"weapon-timing"|"drop-weapon"|"grant-maneuver"|"take-maneuvers"} op.type
 * @param {string} [op.path]    For "damage": the numeric system path to bump.
 * @param {number} [op.delta]   For "damage": the amount to add to the current value.
 * @param {{path: string, delta: number}[]} [op.deltas] For "damage": several paths to bump in a
 *   single update. Used when one application touches two tracks at once (wounds from the hit plus
 *   strain paid for Block / Deflect). Takes precedence over path/delta when present.
 * @param {boolean} [op.floor]  For "damage": clamp the result at zero. Recovering strain is a
 *   negative delta, and a track never reads below zero.
 * @param {object[]} [op.items] For "crit": item data objects to embed.
 * @param {string[]} [op.itemIds] For "heal-crit": ids of the healed crit items to remove. Anything
 *   that is not a Critical Injury / Critical Damage item is ignored, so the socket cannot be used to
 *   delete arbitrary items off actors the sender does not own.
 * @param {boolean} [op.withinLimit]  For "grant-maneuver": the turn's maneuver limit still applies (apps/character-pilot.js).
 * @param {number} [op.count]  For "take-maneuvers": maneuvers taken along with a roll (`op.free`, `op.beyondLimit`, `op.before`:
 *   see CharacterPilot.planManeuvers).
 * @param {boolean} [op.undone]  For "heal-crit": a talent replaced or cancelled the injury, it was never suffered
 *   (the Death Tracker takes its dot back, helpers/last-stand.js).
 * @param {string} [op.itemId]  For "crit-attempt": the crit item a failed Medicine check was made on.
 *   Its `flags.starwarsffg.treatmentAttempt` is set to `op.time` (world time); nothing else is touched,
 *   and anything that is not a crit item is ignored.
 * @param {number} [op.time]    For "crit-attempt": the world time of the attempt.
 * @param {number} [op.wounds]  For "medicine": wounds healed (never below zero).
 * @param {number} [op.strain]  For "medicine": strain healed (never below zero).
 * @param {?number} [op.encounter] For "medicine": the encounter the patient was treated in, recorded
 *   in `flags.starwarsffg.recovery.medicine` with the healing (see encounter-recovery.js).
 * @param {?string} [op.healer] For "medicine": the healer's key, when the treatment healed something; added
 *   to `flags.starwarsffg.recovery.healedBy` for the encounter (Caretaker, helpers/caretaker.js).
 * @param {boolean} [op.caretaker] For "medicine": an out-of-combat Caretaker repeat, recorded in
 *   `flags.starwarsffg.recovery.caretaker` for the encounter.
 * @param {string} [op.kind]    For "next-check": boost / setback / upgradeAbility / upgradeDifficulty.
 * @param {number} [op.amount]  For "next-check": how many stacks to add.
 * @param {object} [op.status]  For "status": the spec handed to applyStatusLocal.
 * @param {string} [op.statusId] For "remove-status": a registered status to take off (statuses only, so
 *   nothing else on the actor can be deleted this way).
 * @param {string} [op.key]     For "remove-marker": a talent marker's tool key ("talent-..." only). For "daily-use": the medicine.
 * @param {number} [op.count]   For "daily-use": how often it was taken since the last rest.
 * @param {object} [op.state]   For "vehicle-pilot": a vehicle's turn record (`flags.starwarsffg.vehiclePilot`,
 *   apps/vehicle-pilot.js). Ignored for anything but a vehicle.
 * @param {boolean} [op.onceEffects] For "roll-costs": delete the actor's one-time statuses.
 * @param {boolean} [op.forcePowerEffects] For "roll-costs": delete the statuses waiting for a check
 *   with Force dice (Flyn's Echo), for a roll that used them.
 * @param {boolean} [op.actionStrain] For "roll-costs": charge At the Brink's strain, if it is due.
 * @param {string} [op.ammoItemId]   For "roll-costs": the weapon (on this actor) that fired one round.
 * @param {string} [op.itemId]       For "ion-item": a weapon, armour or gear item on this actor; for "drop-weapon": the weapon.
 * @param {?object} [op.state]       For "ion-item": `{encounter, time}` to shut it down, null to bring it back.
 *   For "improvised-broken": `{reason, messageId, time}` to break an improvised weapon, null to mend it.
 * @returns {Promise<void>}
 */
async function performApply(actor, op) {
  if (op.type === "damage") {
    const deltas = Array.isArray(op.deltas) ? op.deltas : [{ path: op.path, delta: op.delta }];
    const update = {};
    for (const entry of deltas) {
      const path = entry?.path;
      const delta = Number(entry?.delta) || 0;
      if (!path || !delta) continue;
      // Two deltas can name the same path (damage applied to strain plus the Block / Deflect
      // strain cost), so accumulate onto the pending value rather than re-reading the actor.
      // a shield zone is read as stored: effects raise and lower it (Defensive Driving, a Critical Hit), and writing the
      // shown value back would make theirs permanent. It may go below zero: a point an effect gives can be angled away
      const zone = path.startsWith("system.stats.shields.");
      const base = path in update ? update[path] : Number(foundry.utils.getProperty(zone ? actor._source : actor, path)) || 0;
      update[path] = op.floor && !zone ? Math.max(0, base + delta) : base + delta;
    }
    if (Object.keys(update).length) await actor.update(update);
  } else if (op.type === "crit") {
    await actor.createEmbeddedDocuments("Item", op.items);
  } else if (op.type === "heal-crit") {
    const ids = (op.itemIds ?? []).filter((id) => ["criticalinjury", "criticaldamage"].includes(actor.items.get(id)?.type));
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids, op.undone ? { ffgCritUndone: true } : {});
  } else if (op.type === "crit-attempt") {
    const item = actor.items.get(op.itemId);
    if (item && ["criticalinjury", "criticaldamage"].includes(item.type)) {
      await item.update({ "flags.starwarsffg.treatmentAttempt": Number(op.time) || 0 });
    }
  } else if (op.type === "medicine") {
    // Healed from the values here, on the writing client, so a change made since the roll is kept.
    const stats = actor.system?.stats ?? {};
    const update = {};
    const heal = (key, amount) => {
      amount = Math.max(0, Math.trunc(Number(amount)) || 0);
      if (!amount || !stats[key]) return;
      update[`system.stats.${key}.value`] = Math.max(0, (Number(stats[key].value) || 0) - amount);
    };
    heal("wounds", op.wounds);
    heal("strain", op.strain);
    if (op.encounter !== undefined && op.encounter !== null) {
      const encounter = Number(op.encounter);
      update["flags.starwarsffg.recovery.medicine"] = encounter;
      // Caretaker (helpers/caretaker.js): who healed the patient this encounter, and its out-of-combat repeat
      if (op.healer) {
        const record = actor.flags?.starwarsffg?.recovery?.healedBy;
        const healers = Number(record?.encounter) === encounter && Array.isArray(record?.healers) ? record.healers : [];
        update["flags.starwarsffg.recovery.healedBy"] = { encounter, healers: [...new Set([...healers, String(op.healer)])] };
      }
      if (op.caretaker) update["flags.starwarsffg.recovery.caretaker"] = encounter;
    }
    if (Object.keys(update).length) await actor.update(update);
  } else if (op.type === "daily-use") {
    // how often a medicine was taken since the last night's rest (helpers/substances.js); only that count
    const key = String(op.key ?? "");
    if (/^[a-z-]+$/.test(key)) await actor.update({ [`flags.starwarsffg.dailyUses.${key}`]: Math.max(0, Math.trunc(Number(op.count)) || 0) });
  } else if (op.type === "grant-maneuver") {
    // looked up at call time: the Pilot imports this file
    await game.ffg.CharacterPilot?.grantManeuver(actor, { withinLimit: !!op.withinLimit });
  } else if (op.type === "take-maneuvers") {
    const count = Math.min(3, Math.max(0, Math.trunc(Number(op.count)) || 0));
    if (count) await game.ffg.CharacterPilot?.takeManeuvers(actor, count, { free: !!op.free, beyondLimit: Number(op.beyondLimit) || 0, before: Math.min(3, Math.max(0, Math.trunc(Number(op.before)) || 0)) });
  } else if (op.type === "kill-minion") {
    await killMinion(actor);
  } else if (op.type === "destroy-ship") {
    await destroyShip(actor);
  } else if (op.type === "next-check") {
    await applyNextCheckLocal(actor, op.kind, op.amount);
  } else if (op.type === "status") {
    await applyStatusLocal(actor, op.status);
  } else if (op.type === "remove-status") {
    if (op.statusId) await removeStatusLocal(actor, op.statusId);
  } else if (op.type === "remove-marker") {
    // a talent's marker (helpers/talent-combat.js, talent-actions.js): only "talent-..." tool keys
    const key = String(op.key ?? "");
    if (key.startsWith("talent-")) {
      const ids = actor.effects.filter((effect) => effect.flags?.starwarsffg?.tool === key).map((effect) => effect.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    }
  } else if (op.type === "vehicle-pilot") {
    if (actor.type === "vehicle" && op.state && typeof op.state === "object") await actor.setFlag("starwarsffg", "vehiclePilot", op.state);
  } else if (op.type === "roll-costs") {
    await spendRollCosts(actor, op);
  } else if (op.type === "ion-item") {
    // an Ion hit shutting an item down, or a repair bringing it back (helpers/ion.js); only that flag
    const item = actor.items.get(op.itemId);
    if (item && ["weapon", "armour", "gear"].includes(item.type)) {
      const state = op.state && typeof op.state === "object" ? { encounter: Number(op.state.encounter) || 1, time: Number(op.state.time) || Date.now() } : null;
      await item.update({ "flags.starwarsffg.ionDisabled": state });
    }
  } else if (op.type === "weapon-timing") {
    // when a weapon was fired and how far it is set up (helpers/weapon-timing.js); only that record
    const item = actor.items.get(op.itemId);
    if (item && ["weapon", "shipweapon"].includes(item.type) && op.timing && typeof op.timing === "object") {
      const count = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
      const { encounter, prepared, combat, fired, slow } = op.timing;
      await item.update({ "flags.starwarsffg.timing": { encounter: count(encounter), prepared: count(prepared), combat: String(combat ?? ""), fired: count(fired), slow: count(slow) } });
    }
  } else if (op.type === "drop-weapon") {
    // a disarmed weapon (helpers/talent-swashbuckler.js): no longer in hand, nothing else changes
    const item = actor.items.get(op.itemId);
    if (item?.type === "weapon") await item.update({ "system.equippable.equipped": false });
  } else if (op.type === "next-dice") {
    // symbols on the actor's next check (helpers/item-rules.js first-check entries, scope "next"): a potion's or talisman's
    const pool = {};
    for (const key of ["boost", "setback", "advantage", "threat", "triumph", "despair", "upgradeAbility", "upgradeDifficulty"]) {
      const value = Math.trunc(Number(op.pool?.[key]) || 0);
      if (value > 0) pool[key] = Math.min(value, 5);
    }
    if (Object.keys(pool).length) {
      const list = Array.isArray(actor.flags?.starwarsffg?.firstCheck) ? [...actor.flags.starwarsffg.firstCheck] : [];
      list.push({ id: `next-${foundry.utils.randomID(8)}`, scope: "next", when: "any", pool, label: String(op.label ?? "").slice(0, 80) });
      await actor.update({ "flags.starwarsffg.firstCheck": list });
    }
  } else if (op.type === "item-damage") {
    // an item damaged or repaired (helpers/item-damage.js); only its damage fields
    const item = actor.items.get(op.itemId);
    if (item && ["weapon", "shipweapon", "armour", "gear"].includes(item.type) && op.update && typeof op.update === "object") {
      const allowed = ["system.status", "flags.starwarsffg.itemDamage", "system.itemmodifier", "flags.starwarsffg.qualitiesOff", "flags.swffg-crafting.toolDamage", "name"];
      const update = Object.fromEntries(Object.entries(op.update).filter(([key]) => allowed.includes(key)));
      // qualities: only `active` changes, on the entries the item already has (same order and names)
      if ("system.itemmodifier" in update) {
        const mine = Array.isArray(item.system?.itemmodifier) ? item.system.itemmodifier : [];
        const theirs = Array.isArray(update["system.itemmodifier"]) ? update["system.itemmodifier"] : [];
        if (theirs.length !== mine.length || theirs.some((q, i) => q?.name !== mine[i]?.name)) delete update["system.itemmodifier"];
        else update["system.itemmodifier"] = mine.map((q, i) => ({ ...q, system: { ...(q.system ?? {}), active: theirs[i]?.system?.active !== false } }));
      }
      // the name: only the old "(Minor Damage)" tag taken off
      if ("name" in update && update.name !== String(item.name ?? "").replace(/\s*\((?:Minor|Moderate|Major) Damage\)\s*$/, "")) delete update.name;
      if (Object.keys(update).length) await item.update(update);
    }
  } else if (op.type === "improvised-broken") {
    // an improvised weapon broken by the roll made with it (helpers/improvised-weapons.js); only that flag
    const item = actor.items.get(op.itemId);
    if (item?.type === "weapon" && item.flags?.starwarsffg?.improvised?.size) {
      const state = op.state && typeof op.state === "object" ? { reason: String(op.state.reason ?? "despair"), messageId: op.state.messageId ?? null, time: Number(op.state.time) || Date.now() } : null;
      await item.update({ "flags.starwarsffg.improvised.broken": state });
    }
  }
}

/**
 * Apply a privileged write to a (possibly unowned) target actor. Writes locally
 * when the current user can modify the actor, otherwise forwards the request to
 * the active GM over the system socket.
 *
 * An optional `op.gmChat` (a ChatMessage.create payload) is posted by whoever
 * performs the write -- so a GM-only whisper is authored by the GM rather than
 * by a non-owning player, who would otherwise be able to see their own whisper.
 *
 * @param {Actor} actor  The resolved target actor (synthetic token actor is fine).
 * @param {object} op     See {@link performApply}; may also carry `gmChat`.
 * @returns {Promise<"local"|"forwarded"|false>} "local" if applied on this
 *   client, "forwarded" if handed to the active GM, false if it could not be
 *   applied (no GM connected). The caller uses this to avoid double-posting
 *   `gmChat` (the GM posts it on the forwarded path).
 */
export async function applyToTargetActor(actor, op) {
  if (actor?.isOwner) {
    await performApply(actor, op);
    return "local";
  }
  if (!game.users.activeGM) {
    ui.notifications.warn(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return false;
  }
  // part of a check's result: written down on the check's card, so a reroll can take it back
  game.socket.emit(FFG_SOCKET, { event: APPLY_EVENT, actorUuid: actor.uuid, ...op, outcomeOf: CheckOutcome.recordingId(actor), outcomePart: CheckOutcome.recordingPart(actor) });
  return "forwarded";
}

/** The last request still being worked on, by actor. */
const queues = new Map();

/**
 * Register the GM-side listener. Safe to call on every client; only the single
 * active GM acts on a forwarded request.
 */
export function registerGMBridge() {
  game.socket.on(FFG_SOCKET, async (data) => {
    if (data?.event !== APPLY_EVENT) return;
    if (game.user.id !== game.users.activeGM?.id) return;
    // One request at a time for each actor: two that arrive together would both start from the same figures, or one would
    // change an effect the other is just replacing. A request that hangs holds the next one up for five seconds at most.
    const before = queues.get(data.actorUuid);
    let finished;
    const turn = new Promise((resolve) => (finished = resolve));
    queues.set(data.actorUuid, turn);
    if (before) await Promise.race([before, new Promise((resolve) => setTimeout(resolve, 5000))]);
    try {
      const actor = await fromUuid(data.actorUuid);
      if (!actor) return;
      await CheckOutcome.extend(data.outcomeOf, () => performApply(actor, data), data.outcomePart ?? null);
      // Posted GM-side so a GM-only whisper is authored by the GM, not the
      // forwarding player (who would otherwise see their own whisper).
      if (data.gmChat) {
        await ChatMessage.create(data.gmChat);
      }
    } catch (err) {
      CONFIG.logger?.warn?.("FFG GM bridge: failed to apply forwarded request", err);
    } finally {
      finished();
      if (queues.get(data.actorUuid) === turn) queues.delete(data.actorUuid);
    }
  });
}
