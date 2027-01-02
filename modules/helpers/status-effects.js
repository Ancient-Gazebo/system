/**
 * Status-effect primitives shared by the table tools (Spend Results, Character Pilot, weapon
 * quality activation).
 *
 * Three things live here:
 *
 *  1. "Next check" dice statuses that STACK. The system already ships Boost / Setback / Upgrade /
 *     Upgrade Difficulty "Next Check" statuses (see swffg-main.js) and the roll builder already
 *     consumes them after one roll. Core keeps one effect per status per actor, so granting a second
 *     boost has to raise a count on the existing effect instead - ActiveEffectFFG#getStackCount
 *     multiplies the effect's additive changes by it during data preparation.
 *
 *  2. Statuses with a lifetime: "for 2 rounds" (Burn, Disorient, Ensnare, ...) or "until the end of
 *     your next turn" (Guarded Stance). The lifetime is tracked in `flags.starwarsffg.expiry` and
 *     enforced by the active GM in {@link registerStatusExpiry}; core's own duration is filled in
 *     as well, but only so the Effects tab and the token icon read correctly.
 *
 *  3. Everything here is the LOCAL write. Callers that may be acting on an actor they do not own
 *     go through gm-bridge's `applyToTargetActor` ("next-check" / "status" operations), which lands
 *     back in these functions on the GM's client.
 */
import { currentCombatant, turnKey } from "./combat-turns.js";
import { markDeleted, markRemovedKeys } from "./update-operators.js";

/** Next-check kinds -> the status effect that implements them. */
export const NEXT_CHECK = Object.freeze({
  boost: "starwarsffg-boost-once",
  setback: "starwarsffg-setback-once",
  upgradeAbility: "starwarsffg-upgrade-once",
  upgradeDifficulty: "starwarsffg-upgrade-difficulty-once",
  difficulty: "starwarsffg-difficulty-once",
  advantage: "starwarsffg-advantage-once",
});

/** Statuses the tools apply by name. Prone keeps its historical id (it was once "Staggered"). */
export const STATUS = Object.freeze({
  prone: "starwarsffg-staggered",
  disoriented: "starwarsffg-disoriented",
  immobilized: "starwarsffg-immobilized",
  cover: "starwarsffg-cover",
  guardedStance: "starwarsffg-guarded-stance",
  burning: "burning",
  blinded: "blinded",
  invisible: "invisible",
});

/**
 * Statuses that upgrade the difficulty of attacks made AT whoever carries them, once per stack: the
 * talents that make a character harder to hit (Dodge, Sense's Control upgrade, a pilot's evasive
 * flying). Keyed by the kind of attack they affect; "all" covers both and any other attack.
 */
export const ATTACK_UPGRADE = Object.freeze({
  ranged: "starwarsffg-upgrade-ranged-attacks",
  melee: "starwarsffg-upgrade-melee-attacks",
  all: "starwarsffg-upgrade-all-attacks",
});

/**
 * The starship maneuvers and actions the Vehicle Pilot applies (apps/vehicle-pilot.js), read when a
 * ship or vehicle attacks or is attacked (DiceHelpers.getDefenseUpgrades / getAbilityUpgrades):
 *   evasive          attacks at the vehicle AND by it: difficulty upgraded once
 *   stayOnTarget     attacks by the vehicle AND at it: ability upgraded once
 *   gainedAdvantage  the vehicle ignores Evasive Maneuvers, its own and that of the vehicle named in
 *                    the effect's `flags.starwarsffg.advantageOver` (a uuid)
 */
export const VEHICLE_STATUS = Object.freeze({
  evasive: "starwarsffg-evasive-maneuvers",
  stayOnTarget: "starwarsffg-stay-on-target",
  gainedAdvantage: "starwarsffg-gained-advantage",
});

/**
 * Conditions that are not registered statuses but free-form markers identified by their `tool` key
 * (see {@link applyStatusLocal}). Staggered is one: Concussive applies it, and so do the critical
 * injuries that stagger (helpers/crit-automation.js), all onto the same marker.
 */
export const MARKER = Object.freeze({
  staggered: "staggered",
});

/**
 * @param {?Actor} actor
 * @param {string} key  a {@link MARKER} key, or any other free-form marker key
 * @returns {?ActiveEffect} the actor's enabled marker effect with that key
 */
export function findMarkerEffect(actor, key) {
  if (!actor || !key) return null;
  return actor.effects.find((effect) => !effect.disabled && effect.flags?.starwarsffg?.tool === key) ?? null;
}

/**
 * The actors registered as a vehicle's crew (`flags.starwarsffg.crew`, see helpers/crew.js). Crew are
 * world actors, referenced by id.
 * @param {?Actor} vehicle
 * @returns {Actor[]}
 */
export function crewActors(vehicle) {
  if (vehicle?.type !== "vehicle") return [];
  const crew = vehicle.flags?.starwarsffg?.crew;
  if (!Array.isArray(crew)) return [];
  const actors = new Map();
  for (const member of crew) {
    const actor = game.actors.get(member?.actor_id);
    if (actor) actors.set(actor.id, actor);
  }
  return [...actors.values()];
}

/**
 * The track an actor suffers or recovers strain on.
 *
 * Characters and nemeses have a strain track. A vehicle's equivalent is system strain. Minions and
 * rivals have neither: by the rules strain they suffer is taken as wounds, and they have nothing
 * to recover.
 *
 * This is decided by actor TYPE, not by which fields exist. The minion data model declares a
 * `stats.strain` block that nothing reads and no sheet shows, so "has a strain field" sent a
 * minion's strain into a number nobody could see. A character or nemesis whose strain threshold has
 * been switched off in Sheet Options is treated like the adversaries that have none.
 *
 * @param {?Actor} actor
 * @param {boolean} suffering  whether strain is being added (true) or recovered (false)
 * @returns {?("strain"|"systemStrain"|"wounds")} the key under `system.stats`, or null
 */
export function strainTrack(actor, suffering) {
  if (!actor) return null;
  const stats = actor.system?.stats ?? {};
  if (actor.type === "vehicle") return stats.systemStrain ? "systemStrain" : null;
  const usesStrain =
    ["character", "nemesis"].includes(actor.type) &&
    !!stats.strain &&
    actor.flags?.starwarsffg?.config?.enableStrainThreshold !== false;
  if (usesStrain) return "strain";
  return suffering && stats.wounds ? "wounds" : null;
}

/**
 * @param {string} statusId
 * @returns {?object} the CONFIG.statusEffects entry
 */
export function statusDefinition(statusId) {
  return CONFIG.statusEffects?.find?.((status) => status?.id === statusId) ?? null;
}

/**
 * @param {string} statusId
 * @returns {string} the localized status name, or the id when it is not registered
 */
export function statusLabel(statusId) {
  const status = statusDefinition(statusId);
  return status ? game.i18n.localize(status.name ?? status.label ?? statusId) : statusId;
}

/**
 * @param {?Actor} actor
 * @param {string} statusId
 * @returns {?ActiveEffect} the actor's enabled effect carrying that status
 */
export function findStatusEffect(actor, statusId) {
  if (!actor || !statusId) return null;
  return actor.effects.find((effect) => !effect.disabled && effect.statuses?.has?.(statusId)) ?? null;
}

/**
 * @param {?ActiveEffect} effect
 * @returns {number} how many stacks the effect is worth; 0 for no effect
 */
export function stackCount(effect) {
  if (!effect) return 0;
  return effect.getStackCount?.() ?? 1;
}

/**
 * @param {?Actor} actor
 * @param {string} kind  a key of {@link NEXT_CHECK}
 * @returns {number} stacks of that next-check status currently on the actor
 */
export function nextCheckCount(actor, kind) {
  return stackCount(findStatusEffect(actor, NEXT_CHECK[kind]));
}

/**
 * How many times an attack at this actor has its difficulty upgraded by the actor's
 * {@link ATTACK_UPGRADE} statuses. Ranged and melee attacks add their own status to "all"; an attack
 * that is neither only meets "all".
 * @param {?Actor} actor
 * @param {("ranged"|"melee"|"other")} kind  the kind of attack (DiceHelpers.attackKind)
 * @returns {number}
 */
export function attackUpgradesAgainst(actor, kind) {
  if (!actor) return 0;
  let upgrades = stackCount(findStatusEffect(actor, ATTACK_UPGRADE.all));
  if (kind === "ranged" || kind === "melee") upgrades += stackCount(findStatusEffect(actor, ATTACK_UPGRADE[kind]));
  // the talent markers that do the same (Dodge, Body Guard: helpers/talent-combat.js)
  for (const effect of actor.effects ?? []) {
    if (effect.disabled) continue;
    const flags = effect.flags?.starwarsffg ?? {};
    upgrades += Math.max(0, Math.trunc(Number(flags.incomingUpgrades)) || 0);
    // one kind of attack only (Side Step, Heroic Charge (Improved): ranged; helpers/talent-tactics.js)
    if (kind === "ranged") upgrades += Math.max(0, Math.trunc(Number(flags.incomingUpgradesRanged)) || 0);
    if (kind === "melee") upgrades += Math.max(0, Math.trunc(Number(flags.incomingUpgradesMelee)) || 0);
  }
  return upgrades;
}

function counterModuleActive() {
  return Boolean(game.modules?.get?.("statuscounter")?.active);
}

/**
 * The effect's display name for a stack count. Without Status Icon Counters the count has nowhere
 * else to show, so it rides on the name ("Boost Next Check ×2"). With the module its badge on the
 * token icon shows the count - and a GM can change that badge by hand, which would leave a count
 * baked into the name stale - so the name is left bare.
 */
function stackedName(baseName, count) {
  return count > 1 && !counterModuleActive() ? `${baseName} ×${count}` : baseName;
}

/**
 * Write a stack count onto an existing effect, deleting it at zero. When Status Icon Counters is
 * running the count goes through the module's own counter, so its badge (and whether the badge is
 * shown at all, which is the module's setting) stays the module's business.
 */
async function writeStackCount(effect, count) {
  if (count <= 0) {
    await effect.delete();
    return 0;
  }
  const baseName = effect.flags?.starwarsffg?.baseName ?? statusLabel([...(effect.statuses ?? [])][0]);
  await effect.update({
    name: stackedName(baseName, count),
    "flags.starwarsffg.stacks": count,
    "flags.starwarsffg.baseName": baseName,
  });
  if (counterModuleActive()) {
    const counter = effect.statusCounter;
    if (typeof counter?.setValue === "function") await counter.setValue(count);
    else await effect.update({ "flags.statuscounter.value": count, "flags.statuscounter.visible": count > 1 });
  }
  return count;
}

/**
 * Add stacks of a next-check status to an actor the current client can modify.
 * @param {Actor} actor
 * @param {string} kind         a key of {@link NEXT_CHECK}
 * @param {number} [amount=1]
 * @returns {Promise<{count: number, previous: number}>}
 */
export async function applyNextCheckLocal(actor, kind, amount = 1) {
  const statusId = NEXT_CHECK[kind];
  if (!actor || !statusId) throw new Error(`Unknown next-check effect: ${kind}`);
  return applyStackedStatusLocal(actor, statusId, amount);
}

/**
 * Take one stack of a next-check status back off (an undone spend).
 * @param {Actor} actor
 * @param {string} kind  a key of {@link NEXT_CHECK}
 * @returns {Promise<boolean>} false when there is none left: a check has used it
 */
export async function removeNextCheckLocal(actor, kind) {
  const effect = findStatusEffect(actor, NEXT_CHECK[kind]);
  if (!effect) return false;
  await writeStackCount(effect, stackCount(effect) - 1);
  return true;
}

/**
 * Whether a status stacks instead of being on or off. The dice statuses ("next check" or "this
 * combat") do: their changes are all additive, so ActiveEffectFFG#getStackCount can multiply them.
 * So does any status flagged `stackable`, whose count is read directly where it matters (the
 * {@link ATTACK_UPGRADE} statuses).
 * @param {string} statusId
 */
export function isStackableStatus(statusId) {
  const flags = statusDefinition(statusId)?.flags?.starwarsffg;
  return ["once", "combat"].includes(flags?.duration) || flags?.stackable === true;
}

/**
 * Add stacks of a stacking status (see {@link isStackableStatus}) to an actor the current client can
 * modify.
 * @param {Actor} actor
 * @param {string} statusId
 * @param {number} [amount=1]
 * @returns {Promise<{count: number, previous: number}>}
 */
export async function applyStackedStatusLocal(actor, statusId, amount = 1) {
  if (!actor || !statusDefinition(statusId)) throw new Error(`Unknown status effect: ${statusId}`);
  amount = Math.max(1, Math.trunc(Number(amount) || 1));

  const existing = findStatusEffect(actor, statusId);
  if (existing) {
    const previous = stackCount(existing);
    return { count: await writeStackCount(existing, previous + amount), previous };
  }

  // Built the way Actor#toggleStatusEffect builds it, so the effect is indistinguishable from one
  // toggled on the Token HUD (same static id, same `duration: "once"` flag the roll builder reads).
  const effect = await ActiveEffect.implementation.fromStatusEffect(statusId, { parent: actor });
  const baseName = effect.name;
  effect.updateSource({ name: stackedName(baseName, amount), flags: { starwarsffg: { stacks: amount, baseName } } });
  const created = await ActiveEffect.implementation.create(effect.toObject(), { parent: actor, keepId: true });
  // Status Icon Counters gives a new effect its own default counter (a count of one) as it is
  // created; anything above one is then set through that counter like any later change.
  if (amount > 1 && created && counterModuleActive()) await writeStackCount(created, amount);
  return { count: amount, previous: 0 };
}

/**
 * Remove stacks of a stacking status (see {@link isStackableStatus}) from an actor the current client
 * can modify; the last stack removes the effect.
 * @returns {Promise<{count: number, previous: number}>}
 */
export async function removeStackedStatusLocal(actor, statusId, amount = 1) {
  const existing = findStatusEffect(actor, statusId);
  if (!existing) return { count: 0, previous: 0 };
  amount = Math.max(1, Math.trunc(Number(amount) || 1));
  const previous = stackCount(existing);
  return { count: await writeStackCount(existing, Math.max(0, previous - amount)), previous };
}

/** Core's duration model for "N rounds". */
function roundsDuration(rounds) {
  return { value: rounds, units: "rounds" };
}

/** Conditions that several things can put on somebody at once: the one that lasts longest decides when they end. */
const CONDITIONS = [MARKER.staggered, STATUS.disoriented, STATUS.immobilized, STATUS.blinded];

/** Flags that say what put a condition on somebody, and take it off again when that ends. */
const SOURCES = ["forceFx", "forceKeeps", "forceSustain", "signatureFx", "substanceHeld", "critSource"];

/** About when a lifetime ends, in rounds of its combat. */
function endsAt(expiry, round) {
  if (expiry.type === "rounds") return expiry.endRound + 0.9;
  if (expiry.type === "afterNextTurn") return round + (expiry.armed ? 0 : 1) + (Number(expiry.extra) || 0) + 0.5;
  return expiry.type === "untilTurnStart" ? round + 1 : round + 0.4;
}

/** Whether a condition somebody has outlasts a new one: nothing ends it by itself (held, until healed, by hand), or only later. */
function outlasts(effect, expiry, combat) {
  const own = effect.flags?.starwarsffg?.expiry;
  if (!own) return true;
  return own.combatId === combat.id && endsAt(own, combat.round) > endsAt(expiry, combat.round);
}

/**
 * Apply a status to an actor the current client can modify, optionally with a lifetime. A condition (Staggered, Immobilized ...)
 * somebody already has for longer keeps its lifetime.
 *
 * @param {Actor} actor
 * @param {object} spec
 * @param {?string} [spec.statusId]  a registered status id. Omit for a free-form marker effect.
 * @param {?string} [spec.key]       identity for a free-form effect, so re-applying refreshes it
 *                                   instead of stacking a duplicate
 * @param {?string} [spec.name]      overrides the status name (e.g. "Burn 2 (6 damage per round)")
 * @param {?string} [spec.img]
 * @param {?number} [spec.rounds]    remove after this many full rounds of the current combat
 * @param {boolean} [spec.untilEndOfNextTurn]  remove when the actor's next turn ends
 * @param {boolean} [spec.untilNextTurnStart]  remove when the actor's next turn begins (Body Guard)
 * @param {boolean} [spec.untilEndOfTurn]  remove when the turn now running ends (Precise Aim)
 * @param {boolean} [spec.thisRound]  remove when the round now running ends (Empty the Self)
 * @param {number} [spec.extraTurns]  with untilEndOfNextTurn: that many more of those turns (Pin's triumph)
 * @param {?string} [spec.turnOf]    with the turn lifetimes: whose turn counts, by actor uuid. A
 *                                   vehicle's crew are held "until the end of the pilot's next turn",
 *                                   which is the vehicle's turn, not their own.
 * @param {boolean} [spec.untilEndOfEncounter]  remove when the combat ends - the system's own
 *                                   combat-length marker, cleared by CombatFFG#delete
 * @param {?object[]} [spec.changes] changes for a free-form marker (a registered status brings its own)
 * @param {?object} [spec.flags]     further `flags.starwarsffg` keys for the effect
 * @returns {Promise<?ActiveEffect>}
 */
export async function applyStatusLocal(actor, { statusId = null, key = null, name = null, img = null, rounds = null, untilEndOfNextTurn = false, untilNextTurnStart = false, untilEndOfTurn = false, thisRound = false, extraTurns = 0, turnOf = null, untilEndOfEncounter = false, changes = null, flags = null } = {}) {
  if (!actor) return null;
  // Staggered is a marker, whichever way it is asked for (the Force powers name it like a status)
  if (statusId === MARKER.staggered) [key, statusId] = [statusId, null];
  if (key === MARKER.staggered) {
    name ??= game.i18n.localize("SWFFG.Status.Staggered");
    img ??= "icons/svg/daze.svg";
  }
  const combat = game.combat;
  const data = {};
  if (name) data.name = name;
  if (img) data.img = img;

  let expiry = null;
  rounds = Math.trunc(Number(rounds));
  if (Number.isFinite(rounds) && rounds > 0) {
    data.duration = roundsDuration(rounds);
    // No running combat means nothing ever advances the round: leave the lifetime to the GM.
    if (combat?.started) expiry = { type: "rounds", combatId: combat.id, endRound: combat.round + rounds };
  } else if (thisRound && combat?.started) {
    expiry = { type: "rounds", combatId: combat.id, endRound: combat.round };
  } else if (untilEndOfNextTurn && combat?.started) {
    expiry = { type: "afterNextTurn", combatId: combat.id, createdTurnKey: turnKey(combat), armed: false };
    if (turnOf && turnOf !== actor.uuid) expiry.turnOf = turnOf;
    const extra = Math.max(0, Math.trunc(Number(extraTurns)) || 0);
    if (extra) expiry.extra = extra;
  } else if ((untilNextTurnStart || untilEndOfTurn) && combat?.started) {
    expiry = { type: untilNextTurnStart ? "untilTurnStart" : "endOfTurn", combatId: combat.id, createdTurnKey: turnKey(combat) };
    if (turnOf && turnOf !== actor.uuid) expiry.turnOf = turnOf;
  }

  const toolFlags = { ...(flags ?? {}), tool: key ?? statusId };
  if (expiry) toolFlags.expiry = expiry;
  if (untilEndOfEncounter) toolFlags.duration = "combat";

  const existing = statusId
    ? findStatusEffect(actor, statusId)
    : actor.effects.find((effect) => effect.flags?.starwarsffg?.tool === key) ?? null;
  if (existing) {
    // a shorter stagger never ends a longer one, nor does it become its own: what put the longer one on takes it off
    if (expiry && !existing.disabled && CONDITIONS.includes(key ?? statusId) && outlasts(existing, expiry, combat)) return existing;
    const update = { ...data };
    // a marker re-applied with new changes (Willbreaker's growing penalty) takes the new list
    if (!statusId && Array.isArray(changes)) update.changes = changes;
    // updates merge: what only the old lifetime had (`extra` turns, whose turn it counted) must not stay in the new one
    if (expiry) markRemovedKeys(existing.flags?.starwarsffg?.expiry, expiry);
    for (const [flag, value] of Object.entries(toolFlags)) update[`flags.starwarsffg.${flag}`] = value;
    // a condition taken over is the new one's: what put the old one on no longer takes it off
    if (CONDITIONS.includes(key ?? statusId)) {
      for (const flag of SOURCES) if (!(flag in toolFlags) && existing.flags?.starwarsffg?.[flag] !== undefined) markDeleted(update, `flags.starwarsffg.${flag}`);
    }
    await existing.update(update);
    // An effect re-applied WITHOUT a lifetime must stop expiring on the old one.
    if (!expiry && existing.flags?.starwarsffg?.expiry) await existing.unsetFlag("starwarsffg", "expiry");
    // Likewise for "until the end of the encounter" - unless the status itself is combat-length.
    const intrinsic = statusDefinition(statusId)?.flags?.starwarsffg?.duration;
    if (!untilEndOfEncounter && existing.flags?.starwarsffg?.duration === "combat" && intrinsic !== "combat") {
      await existing.unsetFlag("starwarsffg", "duration");
    }
    return existing;
  }

  if (statusId && statusDefinition(statusId)) {
    const effect = await ActiveEffect.implementation.fromStatusEffect(statusId, { parent: actor });
    effect.updateSource({ ...data, flags: { starwarsffg: toolFlags } });
    return ActiveEffect.implementation.create(effect.toObject(), { parent: actor, keepId: true });
  }

  const marker = {
    name: name ?? key ?? "Effect",
    img: img ?? "icons/svg/aura.svg",
    disabled: false,
    changes: changes ?? [],
    flags: { starwarsffg: toolFlags },
  };
  if (data.duration) marker.duration = data.duration;
  // V14 only draws the token icon of a non-status effect while it is "temporary"; a marker with no
  // lifetime (applied outside combat) would otherwise be invisible.
  const showAlways = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
  if (showAlways !== undefined) marker.showIcon = showAlways;
  const [created] = await actor.createEmbeddedDocuments("ActiveEffect", [marker]);
  return created ?? null;
}

/**
 * Remove a status from an actor the current client can modify.
 * @returns {Promise<boolean>} whether anything was removed
 */
export async function removeStatusLocal(actor, statusId) {
  const effect = findStatusEffect(actor, statusId) ?? (statusId === MARKER.staggered ? findMarkerEffect(actor, statusId) : null);
  if (!effect) return false;
  await effect.delete();
  return true;
}

/**
 * The effects the tools are allowed to sweep away: statuses and tool-created markers. Never the
 * actor's other effects - XP purchases, species and talent modifiers are Active Effects too, and
 * deleting those would silently rewrite the character.
 * @param {Actor} actor
 * @returns {ActiveEffect[]}
 */
export function temporaryStatusEffects(actor) {
  return actor?.effects?.filter?.((effect) => (effect.statuses?.size ?? 0) > 0 || !!effect.flags?.starwarsffg?.tool) ?? [];
}

/**
 * An icon FFG Star Wars Enhancements draws to show a count (stimpacks and patches used, Adversary ranks): no condition,
 * so nothing that ends conditions may offer it or take it off.
 * @param {ActiveEffect} effect
 */
export const isCounterIcon = (effect) => effect?.flags?.["ffg-star-wars-enhancements"]?.statusIcon !== undefined;

/* -------------------------------------------- */
/*  Expiry                                      */
/* -------------------------------------------- */

function expiringEffects(actor, predicate) {
  return actor?.effects?.filter?.((effect) => {
    const expiry = effect.flags?.starwarsffg?.expiry;
    return !!expiry && predicate(expiry, effect);
  }) ?? [];
}

async function deleteEffects(actor, effects) {
  const ids = effects.map((effect) => effect.id).filter((id) => actor.effects.has(id));
  if (!ids.length) return;
  // something else may end one of them at the same moment: that must not leave everybody else's in place
  await actor.deleteEmbeddedDocuments("ActiveEffect", ids).catch((err) => CONFIG.logger?.warn?.(`Could not end effects on ${actor.name}`, err));
}

/** The combat's actors, the crew of any vehicle in it, and bystanders holding effects timed by it. */
function combatActors(combat) {
  const actors = new Map();
  for (const combatant of combat.combatants) {
    const actor = combatant.actor;
    if (!actor) continue;
    actors.set(actor.uuid, actor);
    for (const member of crewActors(actor)) actors.set(member.uuid, member);
  }
  for (const actor of timedBystanders(combat)) actors.set(actor.uuid, actor);
  return [...actors.values()];
}

/** Actors outside the tracker holding an effect this combat times (an ally guarded with Body Guard who rolled no initiative). */
function timedBystanders(combat) {
  const timed = (actor) => actor?.effects?.some?.((effect) => effect.flags?.starwarsffg?.expiry?.combatId === combat.id);
  const found = game.actors.filter(timed);
  const scenes = new Set([combat.scene?.id, ...combat.combatants.map((combatant) => combatant.sceneId)]);
  for (const id of scenes) {
    for (const token of game.scenes.get(id)?.tokens ?? []) {
      if (token.actorLink || !token.delta?._source?.effects?.length) continue;
      if (timed(token.actor)) found.push(token.actor);
    }
  }
  return found;
}

/** The actors whose turn lifetimes an actor's turn can move: its own, its crew's, and every combatant's (for `turnOf`). */
function turnHolders(combat, actor) {
  const holders = new Map([[actor.uuid, actor]]);
  for (const member of crewActors(actor)) holders.set(member.uuid, member);
  for (const other of combatActors(combat)) holders.set(other.uuid, other);
  return [...holders.values()];
}

/**
 * Whether a turn lifetime should have ended by now. Everybody has a turn in every round, so "the end of your next turn" is over
 * with the round after this one, whether that turn was seen or not: the GM may run an NPC without claiming its slot, and
 * whoever's turn it waits for may be dead or not in the tracker at all.
 */
function overdue(expiry, combat) {
  if (expiry.combatId !== combat.id || !["afterNextTurn", "untilTurnStart", "endOfTurn"].includes(expiry.type)) return false;
  const made = Number(String(expiry.createdTurnKey ?? "").split(":")[1]);
  if (!Number.isFinite(made)) return false;
  return combat.round > made + (expiry.type === "endOfTurn" ? 0 : 1) + (Number(expiry.extra) || 0);
}

/** Whose turn an "afterNextTurn" lifetime is counted on: its own `turnOf`, else the holder's. */
function turnOwner(expiry, holder) {
  return expiry.turnOf ?? holder.uuid;
}

/**
 * Enforce status lifetimes as a combat advances. Safe to call on every client: only the active GM
 * acts, so an effect is never deleted twice.
 *
 *  - "rounds": removed once the combat has moved past the round the effect was due to end in.
 *  - "afterNextTurn": armed when its actor's next turn begins and removed when that turn ends. An
 *    effect created during the actor's own turn (Guarded Stance) is not armed by that same turn, so
 *    it survives until the end of the FOLLOWING one, as the rule reads. An effect with a `turnOf`
 *    follows that actor's turn instead (a vehicle's crew; Pin or Hunter's Quarry on the foe, timed to
 *    the talent user's turn), so a turn looks at every combatant's effects and its crew's.
 */
export function registerStatusExpiry() {
  // combat id -> { key, actorUuid } of the turn last seen; in memory only, so a GM reload simply
  // misses one "turn ended" edge rather than expiring something early.
  const lastTurn = new Map();

  const onCombatChange = async (combat) => {
    if (!game.users.activeGM?.isSelf) return;
    if (!combat?.started) return;

    const acting = currentCombatant(combat);
    const current = { key: turnKey(combat), actorUuid: acting?.actor?.uuid ?? null };
    const previous = lastTurn.get(combat.id) ?? null;
    if (previous?.key === current.key) return;
    lastTurn.set(combat.id, current);

    try {
      // the turn that just ended
      const leftUuid = previous?.actorUuid ?? null;
      if (leftUuid) {
        // it may have been taken out of the combat, or off the scene, during its turn
        const leaving = fromUuidSync(leftUuid, { strict: false });
        // the actor's own effects and its crew's, and anyone's held with a `turnOf` naming it (Pin on the foe)
        for (const holder of leaving ? turnHolders(combat, leaving) : combatActors(combat)) {
          const ending = expiringEffects(
            holder,
            (expiry) =>
              turnOwner(expiry, holder) === leftUuid &&
              ((expiry.type === "afterNextTurn" && expiry.armed) || (expiry.type === "endOfTurn" && expiry.createdTurnKey === previous.key))
          );
          // an "afterNextTurn" lifetime with turns to spare (Pin's triumph) waits for the next one
          const spared = ending.filter((effect) => effect.flags.starwarsffg.expiry.type === "afterNextTurn" && Number(effect.flags.starwarsffg.expiry.extra) > 0);
          for (const effect of spared) {
            await effect.update({ "flags.starwarsffg.expiry.armed": false, "flags.starwarsffg.expiry.extra": Number(effect.flags.starwarsffg.expiry.extra) - 1, "flags.starwarsffg.expiry.createdTurnKey": previous.key });
          }
          await deleteEffects(holder, ending.filter((effect) => !spared.includes(effect)));
        }
      }

      // the turn that just began
      const entering = acting?.actor;
      if (entering) {
        for (const holder of turnHolders(combat, entering)) {
          const toArm = expiringEffects(
            holder,
            (expiry) =>
              expiry.type === "afterNextTurn" &&
              !expiry.armed &&
              expiry.createdTurnKey !== current.key &&
              turnOwner(expiry, holder) === entering.uuid
          );
          for (const effect of toArm) await effect.update({ "flags.starwarsffg.expiry.armed": true });
        }
        // held by anyone until this actor's next turn begins (Body Guard on the guarded ally)
        for (const holder of combatActors(combat)) {
          await deleteEffects(
            holder,
            expiringEffects(holder, (expiry) => expiry.type === "untilTurnStart" && expiry.createdTurnKey !== current.key && turnOwner(expiry, holder) === entering.uuid)
          );
        }
      }

      // round-based lifetimes, and turns that never came
      for (const actor of combatActors(combat)) {
        await deleteEffects(
          actor,
          expiringEffects(actor, (expiry) => overdue(expiry, combat) || (expiry.type === "rounds" && expiry.combatId === combat.id && combat.round > expiry.endRound))
        );
      }
    } catch (err) {
      CONFIG.logger?.warn?.("Status expiry failed", err);
    }
  };

  Hooks.on("updateCombat", (combat) => onCombatChange(combat));

  // The encounter is over: anything that was counting its rounds or turns has nothing left to count.
  Hooks.on("deleteCombat", async (combat) => {
    lastTurn.delete(combat.id);
    if (!game.users.activeGM?.isSelf) return;
    try {
      for (const actor of combatActors(combat)) {
        await deleteEffects(actor, expiringEffects(actor, (expiry) => expiry.combatId === combat.id));
      }
    } catch (err) {
      CONFIG.logger?.warn?.("Status cleanup on combat end failed", err);
    }
  });
}
