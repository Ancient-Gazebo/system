/**
 * What Force powers DO: the engine behind the effect buttons of a Force power's roll card.
 *
 *   force-powers.js   charges and records the upgrades activated on a card (`flags.starwarsffg.forceActivations.list`)
 *   force-effects.js  (this file) reads that record into a context, runs the effect the player presses, and keeps it
 *   force-rules.js    which effects each power offers, by the power's and its upgrades' names
 *   force-checks.js   the checks a power is combined with, Unleash's and Move's attacks as made-up weapons
 *   force-talents.js  the talents that touch Force dice and Force powers
 *
 * An effect is markers (Active Effects whose tool starts with "talent-fx-", put on through gm-bridge like the talents'
 * markers) on whoever was targeted. What a marker's plain changes cannot say is in its flags:
 *   forceFx         {power, item, user}: whose power put it there
 *   forceSustain    the "talent-fp-..." marker holding the committed dice that keep it: it goes when that one does
 *   forceSituation  dice for checks that depend on who is involved (see situation())
 *   forceCheck      symbols on the bearer's own Force power checks (see layer())
 *   forceProtect    Protect's damage reduction (Apply Damage, Blast); forceReduction: off every hit
 *   forceTick       strain or healing at the start of the bearer's turn
 *   strainPerAction strain the bearer suffers for taking an action
 *   forceItem       {uuid}: a conjured item that goes with the marker
 *   forceCrits      Critical Injuries ignored while the marker lasts (Endure)
 *   forceMended     {uuid, step}: an item whose damage is gone while the marker lasts (Manipulate)
 *   forceQuality    {uuid, id}: a quality an item has while the marker lasts (Reinforce Item)
 *   forceOption     a tick box in the bearer's roll dialog; forceDestiny: Ebb / Flow's (both in force-checks.js)
 *   forceEnds       {release}: when the marker goes, so does the rest of its power, and the dice others committed to it
 *                   (Battle Meditation's Mastery)
 *   forceWith       uuid of the conjured item the marker goes with
 *   forceCalm       pips taken from others' Force power checks at the bearer (Total Suppression, Calming Aura)
 * What was applied is written on the card (`forceActivations.applied`), where End takes it off again. The Force tab lists
 * it too (activeList(), read from the markers themselves), so it can be ended when the card is long gone.
 */
import ForcePoints from "./force-points.js";
import ForcePowers from "./force-powers.js";
import ForceTalents from "./force-talents.js";
import TalentAutomation from "./talent-automation.js";
import RangeBands from "./range-bands.js";
import DestinySession from "./destiny-session.js";
import { askChoices, chargeStrain, postLines, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, mark } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { activeCombat, atTurnStart, isActorsTurn, turnKey, TurnWatch } from "./combat-turns.js";
import { CONCEALED } from "./attack-modifiers.js";
import { findStatusEffect, stackCount, temporaryStatusEffects } from "./status-effects.js";
import { DicePoolFFG } from "../dice/pool.js";
import { escapeHTML } from "./html.js";
import { powerKind } from "./force-power-text.js";

export const FX = "talent-fx-";
const HOLD = "talent-fp-";
const FLAG = "forceActivations";
const QUERY = "starwarsffg.forceEffect";
export const BANDS = ["engaged", "short", "medium", "long", "extreme"];

export const nat = (value) => Math.max(0, Math.trunc(Number(value) || 0));
export const norm = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const t = (key, data) => (data ? game.i18n.format(`SWFFG.ForceEffects.${key}`, data) : game.i18n.localize(`SWFFG.ForceEffects.${key}`));
export const namesOf = (targets) => targets.map((target) => target.name).join(", ");
export const forceMax = (actor) => nat(actor?.system?.stats?.forcePool?.max);
export const forceFree = (actor) => Math.max(0, forceMax(actor) - nat(actor?.system?.stats?.forcePool?.value));
export { powerKind };

export const flagsOf = (effect) => effect?.flags?.starwarsffg ?? {};
/** Whether an effect is about a conjured item: waiting for its first use, or gone with it. */
const isAbout = (effect, uuid) => flagsOf(effect).forceWith === uuid || flagsOf(effect).forceSituation?.some?.((entry) => entry.item === uuid) === true;
/** An actor's enabled effects that carry a flag. */
export const holding = (actor, flag) => (actor?.effects ?? []).filter((effect) => !effect.disabled && !effect.isSuppressed && flagsOf(effect)[flag] !== undefined);

/** Whether a skill (by its key, or the key as {@link norm} leaves it) is one of the actor's career skills. */
export const isCareerSkill = (actor, name) => Object.entries(actor?.system?.skills ?? {}).some(([key, skill]) => norm(key) === norm(name) && Boolean(skill?.careerskill));

/** An actor's token as the engine passes targets around. */
export function targetOf(actor, token = tokenOf(actor)) {
  return { actor, token: token ?? null, name: token?.name ?? actor?.name ?? "" };
}

const asTarget = (token) => ({ actor: token.actor, token, name: token.name });

/** Every actor that could hold an effect: the world's, and unlinked tokens' on any scene. */
function everyActor() {
  const actors = new Map(game.actors.map((actor) => [actor.uuid, actor]));
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens) {
      if (token.actorLink || !(token.delta?.effects?.size || token.delta?.items?.size)) continue;
      if (token.actor) actors.set(token.actor.uuid, token.actor);
    }
  }
  return [...actors.values()];
}

/* -------------------------------------------- */
/*  Targets                                     */
/* -------------------------------------------- */

/**
 * Who an effect is for. The user's targets; for an area nobody was targeted in, everyone in it, to be picked from; with
 * `self` and no targets, the user. Distance only warns: the table may know better than the map. An area of allies leaves
 * out a foe still targeted from the attack before (`foes: true` keeps them: a prisoner may be healed).
 * @returns {Promise<?{actor: Actor, token: Token, name: string}[]>} null when there is nobody, or the dialog was closed
 */
export async function pick(ctx, { max = 1, band = null, side = "any", self = false, area = false, title = null, hint = null, filter = null, foes = !(side === "ally" && area) } = {}) {
  const own = tokenOf(ctx.actor);
  const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
  const sides = [FRIENDLY, HOSTILE];
  const opposed = (token) => own && own.document.disposition !== token.document.disposition && sides.includes(own.document.disposition) && sides.includes(token.document.disposition);
  const fits = (token) => token?.actor && (!filter || filter(token.actor));
  let tokens = Array.from(game.user.targets ?? []).filter((token) => fits(token) && (self || token.actor.uuid !== ctx.actor.uuid) && (foes || !opposed(token)));
  let ask = tokens.length > max;
  if (!tokens.length && area && own) {
    tokens = tokensNear(own, { side, band: band ?? "extreme", includeSelf: area === "self" }).filter(fits);
    ask = tokens.length > 0;
  } else if (!tokens.length && self && fits({ actor: ctx.actor })) return [targetOf(ctx.actor)];
  if (!tokens.length) {
    ui.notifications.warn(t("Errors.NoTarget"));
    return null;
  }
  if (ask) {
    const answer = await askChoices({
      title: title ?? ctx.power?.name ?? "",
      hint: hint ?? (Number.isFinite(max) ? t("Ask.Who", { max }) : t("Ask.WhoAll")),
      choices: tokens.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index < max })),
      max,
    });
    if (!answer) return null;
    tokens = tokens.filter((token) => answer.values.includes(token.document.uuid)).slice(0, max);
    if (!tokens.length) return null;
  }
  if (band && own) {
    const far = tokens.filter((token) => token !== own && BANDS.indexOf(RangeBands.measure(own, token)?.band) > BANDS.indexOf(band));
    if (far.length) ui.notifications.warn(t("Errors.Range", { names: namesOf(far), band: game.i18n.localize(`SWFFG.TalentActions.Band.${band}`) }));
  }
  return tokens.map(asTarget);
}

/** A dialog of named selects and numbers. @returns {Promise<?object>} the form's values */
export async function askForm(title, hint, fields) {
  const extra = fields
    .map((field) => {
      const input = field.options
        ? `<select name="${field.name}">${field.options.map((option) => `<option value="${escapeHTML(option.value)}" ${option.value === field.value ? "selected" : ""}>${escapeHTML(option.label)}</option>`).join("")}</select>`
        : field.text !== undefined
          ? `<input type="text" name="${field.name}" value="${escapeHTML(field.text)}" />`
          : `<input type="number" name="${field.name}" min="${field.min ?? 0}" ${field.max !== undefined ? `max="${field.max}"` : ""} step="1" value="${field.value ?? 0}" />`;
      return `<div class="form-group"><label>${escapeHTML(field.label)}</label>${input}</div>`;
    })
    .join("");
  const answer = await askChoices({ title, hint: hint ?? "", choices: [], extra });
  return answer?.form ?? null;
}

/** The skills of an actor as select options, optionally only those of some characteristics. */
export function skillOptions(actor, characteristics = null) {
  return Object.entries(actor?.system?.skills ?? {})
    .filter(([, skill]) => !characteristics || characteristics.includes(skill.characteristic))
    .map(([key, skill]) => ({ value: key, label: game.i18n.localize(skill.label ?? key) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/* -------------------------------------------- */
/*  Putting effects on                          */
/* -------------------------------------------- */

/** The committed "Duration" dice of a card that still hold, the ones not yet keeping something first. */
function sustainTool(ctx) {
  const live = (ctx.list ?? []).filter((record) => record.tool && isDuration(record.name, ctx.kind) && ctx.actor.effects.some((effect) => flagsOf(effect).tool === record.tool)).map((record) => record.tool);
  if (!live.length) return null;
  if (!EACH.includes(ctx.kind)) return live.at(-1);
  // read off the markers: dice committed after an effect was applied keep it too
  const taken = new Set(everyActor().flatMap((holder) => holder.effects.map((effect) => flagsOf(effect).forceSustain)));
  return live.find((tool) => !taken.has(tool)) ?? null;
}
const lifeless = ["expiry", "talentEncounter", "duration"];
/** Powers whose Duration keeps one target or item for each time it is committed. */
const EACH = ["imbueexhaust", "conjure"];
const isDuration = (name, kind = null) => /^duration|^trailingnexus/.test(norm(name)) || (kind === "burstofspeed" && norm(name) === "mastery");

/** The condition of that id somebody has, and whether a power or a signature ability put it there as it stands now. */
const conditionOf = (actor, statusId) => [...actor.effects].find((effect) => flagsOf(effect).tool === statusId || effect.statuses?.has(statusId)) ?? null;
const isOurs = (effect) => Boolean(flagsOf(effect).forceFx || flagsOf(effect).signatureFx);

/**
 * Put an effect on a target, until the end of the user's next turn unless `life` says otherwise, or for as long as the
 * dice committed to the power's Duration stay committed.
 * @returns {Promise<object>} what the card keeps to take it off again
 */
export async function put(ctx, target, { key, statusId = null, name, img = null, changes = [], flags = {}, life = null, sustain = true }) {
  const hold = sustain ? sustainTool(ctx) : null;
  const tool = statusId ? null : `${FX}${key}`;
  if (tool && target.actor.effects.some((effect) => flagsOf(effect).tool === tool)) await applyToTargetActor(target.actor, { type: "remove-marker", key: tool });
  const done = await mark(target.actor, {
    key: tool,
    statusId,
    name,
    img: img ?? ctx.power?.img ?? "icons/svg/aura.svg",
    changes,
    flags: { ...flags, forceFx: { power: ctx.power?.name ?? "", item: ctx.power?.id ?? null, user: ctx.actor.uuid }, ...(hold ? { forceSustain: hold } : {}), ...(sustain ? {} : { forceKeeps: true }) },
    life: hold ? {} : life ?? { untilEndOfNextTurn: true, turnOf: ctx.actor.uuid },
  });
  if (!done) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
  // a condition they already had for longer (applyStatusLocal) is not this power's to take off again
  const held = statusId ? conditionOf(target.actor, statusId) : null;
  if (held && !isOurs(held)) return null;
  return { uuid: target.actor.uuid, ...(statusId ? { statusId } : { key: tool }), ...(hold ? { sustain: hold } : {}) };
}

/** The same effect on several targets. @returns {Promise<object[]>} the marks that are this power's to end */
export async function putAll(ctx, targets, spec) {
  const marks = [];
  for (const target of targets) marks.push(await put(ctx, target, typeof spec === "function" ? spec(target) : spec));
  return marks.filter(Boolean);
}

/** Take marks off again. */
export async function takeBack(marks) {
  // last on, first off: a marker that hangs on an earlier one is gone before that one takes it along
  for (const entry of [...(marks ?? [])].reverse()) {
    const actor = await fromUuid(entry.uuid).catch(() => null);
    if (!actor) continue;
    if (entry.statusId) {
      // something else may have put the condition on for longer since: then it is not the power's any more
      const held = conditionOf(actor, entry.statusId);
      if (!held || isOurs(held)) await applyToTargetActor(actor, { type: "remove-status", statusId: entry.statusId });
    }
    else if (entry.key) await applyToTargetActor(actor, { type: "remove-marker", key: entry.key });
  }
}

/** Wounds or strain on (or off) targets. @returns {Promise<string[]>} "Name (3)" for each that changed */
export async function harm(targets, track, amount) {
  const out = [];
  for (const target of targets) {
    const count = Math.trunc(typeof amount === "function" ? amount(target) : amount) || 0;
    if (!count) continue;
    const stats = target.actor.system?.stats ?? {};
    let path = track;
    if (target.actor.type === "vehicle") path = track === "wounds" ? "hullTrauma" : "systemStrain";
    // adversaries without a strain track take it as wounds, and recover none
    else if (track === "strain" && !(Number(stats.strain?.max) > 0)) path = count > 0 ? "wounds" : null;
    if (!path || (count < 0 && !nat(stats[path]?.value))) continue;
    const real = count < 0 ? -Math.min(-count, nat(stats[path].value)) : count;
    await applyToTargetActor(target.actor, { type: "damage", path: `system.stats.${path}.value`, delta: real, floor: count < 0 });
    out.push(`${target.name} (${Math.abs(real)})`);
  }
  return out;
}

export async function gainConflict(actor, amount) {
  if (amount && actor?.system?.conflict !== undefined) await applyToTargetActor(actor, { type: "damage", path: "system.conflict.value", delta: amount });
}

/**
 * Let Automated Animations play what is set up for the power (on the item, or by its name) at the targets. The roll of a
 * power itself, or of an attack made with it, has already played it when it had targets.
 */
export function animate(ctx, targets) {
  try {
    const api = globalThis.AutomatedAnimations;
    if (!game.modules.get("autoanimations")?.active || typeof api?.playAnimation !== "function" || !ctx.power) return;
    const id = ctx.message?.id;
    const data = ctx.message ? ForcePoints.roll(ctx.message)?.data : null;
    const played = data?.type === "forcepower" || (data?.type === "weapon" && ctx.check);
    if (id && (animated.has(id) || (played && ctx.message.flags?.starwarsffg?.attack?.targets?.length))) return;
    const source = tokenOf(ctx.actor);
    const tokens = (targets ?? []).map((target) => target.token).filter(Boolean);
    if (!source || !tokens.length) return;
    if (id) animated.add(id);
    const item = ctx.actor.items?.get?.(ctx.power.id) ?? ctx.power;
    Promise.resolve(api.playAnimation(source, item, { targets: tokens })).catch((err) => CONFIG.logger?.debug?.("Force effects: no animation", err));
  } catch (err) {
    CONFIG.logger?.debug?.("Force effects: no animation", err);
  }
}
const animated = new Set();

/* -------------------------------------------- */
/*  What only the GM may write                  */
/* -------------------------------------------- */

const forceEffect = async (actorUuid, effectId) => {
  const effect = (await fromUuid(actorUuid))?.effects?.get(effectId);
  const flags = flagsOf(effect);
  return flags.forceFx || flags.signatureFx || String(flags.tool ?? "").startsWith(HOLD) ? effect : null;
};

const GM_WORK = {
  /** Committed dice keep an effect from now on: its own lifetime goes. */
  sustain: async ({ actorUuid, effectId, tool }) => {
    const effect = await forceEffect(actorUuid, effectId);
    if (!effect) return false;
    for (const key of lifeless) if (flagsOf(effect)[key] !== undefined) await effect.unsetFlag("starwarsffg", key);
    await effect.update({ "flags.starwarsffg.forceSustain": String(tool) });
    return true;
  },
  used: async ({ actorUuid, effectId, used }) => {
    const effect = await forceEffect(actorUuid, effectId);
    if (effect) await effect.update({ "flags.starwarsffg.forceUsed": { round: String(used?.round), count: nat(used?.count), ...(Array.isArray(used?.kinds) ? { kinds: used.kinds.map(String) } : {}) } });
    return !!effect;
  },
  /** End one status or temporary effect (Overcome Weakness, Convalesce, Purification). */
  endEffect: async ({ actorUuid, effectId }) => {
    const actor = await fromUuid(actorUuid);
    const effect = temporaryStatusEffects(actor).find((candidate) => candidate.id === effectId);
    if (!effect || String(flagsOf(effect).tool ?? "").startsWith(HOLD)) return false;
    await effect.delete();
    return true;
  },
  /** Command Creature: friendlier by one step, or from hostile to friendly. */
  disposition: async ({ tokenUuid, steps }) => {
    const token = await fromUuid(tokenUuid);
    if (!token || token.actor?.hasPlayerOwner) return null;
    const value = Math.min(CONST.TOKEN_DISPOSITIONS.FRIENDLY, Math.max(token.disposition, CONST.TOKEN_DISPOSITIONS.HOSTILE) + (nat(steps) || 1));
    await token.update({ disposition: value });
    return value;
  },
  /** Qualities, damage or encumbrance added to a conjured item. */
  imbueItem: async ({ itemUuid, qualities, damage, encumbrance }) => {
    const item = await fromUuid(itemUuid);
    if (!item?.flags?.starwarsffg?.forceItem) return false;
    const system = item._source.system ?? {};
    const update = {};
    const added = (Array.isArray(qualities) ? qualities : []).filter((entry) => entry?.type === "itemmodifier");
    if (added.length) update["system.itemmodifier"] = [...(system.itemmodifier ?? []), ...added];
    for (const [field, count] of Object.entries({ damage, encumbrance })) if (nat(count) && system[field]) Object.assign(update, { [`system.${field}.value`]: nat(system[field].value) + nat(count), [`system.${field}.adjusted`]: nat(system[field].value) + nat(count) });
    if (!foundry.utils.isEmpty(update)) await item.update(update);
    if (added.length) {
      // what a quality does to the wielder (Defensive, Deflection) is an effect of its own
      const { default: ItemHelpers } = await import("./item-helpers.js");
      await ItemHelpers.createMissingModifierEffects(item, added);
      await ItemHelpers.syncAEStatus(item, item.effects);
    }
    return true;
  },
  /** Create a conjured item on an ally. */
  createItem: async ({ actorUuid, data }) => {
    const actor = await fromUuid(actorUuid);
    if (!actor || !["weapon", "gear"].includes(data?.type) || !data.flags?.starwarsffg?.forceItem) return null;
    const [item] = await actor.createEmbeddedDocuments("Item", [data]);
    return item?.uuid ?? null;
  },
  fear: async ({ actors, options }) => {
    const { default: FearCheck } = await import("../apps/fear-check.js");
    const list = (await Promise.all((actors ?? []).map((uuid) => fromUuid(uuid)))).filter(Boolean);
    // not awaited: the GM's own fear checks wait for their dialogs
    if (list.length) FearCheck.start(list, options ?? {}).catch((err) => CONFIG.logger?.warn?.("Force effects: the fear check failed", err));
    return list.length;
  },
  corrosive: async ({ actorUuid, rating }) => {
    const { default: Hazards } = await import("./hazards.js");
    const actor = await fromUuid(actorUuid);
    if (actor && Hazards.enabled) await Hazards.apply(actor, { kind: "corrosive", rating: nat(rating) || 1 });
    return !!actor && Hazards.enabled;
  },
  /** Suppress's Mastery: every committed die back, with the effects they hold. */
  uncommit: async ({ actorUuid }) => {
    const actor = await fromUuid(actorUuid);
    const dice = nat(actor?.system?.stats?.forcePool?.value);
    if (dice) await actor.update({ "system.stats.forcePool.value": 0 });
    return dice;
  },
  /** End what Force powers have put on an actor (Slippery Minded). */
  freeOf: async ({ actorUuid }) => {
    const actor = await fromUuid(actorUuid);
    const ids = (actor?.effects ?? []).filter((effect) => flagsOf(effect).forceFx && flagsOf(effect).forceFx.user !== actor.uuid).map((effect) => effect.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    return ids.length;
  },
  /** Dice given up out of a talent's commitment (The Stars Align). */
  release: async ({ actorUuid, tool, dice }) => {
    const actor = await fromUuid(actorUuid);
    const effect = actor?.effects?.find((candidate) => flagsOf(candidate).tool === tool);
    if (!effect || !String(tool).startsWith(HOLD)) return 0;
    const held = nat(flagsOf(effect).dice);
    const count = Math.min(nat(dice), held);
    if (count >= held) return ForcePowers._release(actor, tool);
    await actor.update({ "system.stats.forcePool.value": Math.max(0, nat(actor.system?.stats?.forcePool?.value) - count) });
    await effect.update({ "flags.starwarsffg.dice": held - count, name: effect.name.replace(/\d+(?=\D*$)/, String(held - count)) });
    return count;
  },
  /** Symbols written into a card the user does not own (Corrupt). */
  rewrite: async ({ messageId, change, from }) => {
    const message = game.messages.get(messageId);
    if (!message || !/^[a-zA-Z]+$/.test(String(from)) || message.flags?.starwarsffg?.forceTalents?.[from]) return false;
    const clean = Object.fromEntries(Object.entries(change ?? {}).map(([field, value]) => [field, Math.clamp(Math.trunc(Number(value) || 0), -20, 20)]));
    const { default: ForceTalents } = await import("./force-talents.js");
    return ForceTalents.rewrite(message, clean, from);
  },
  /** An ally's Invigorate used by someone who cannot write to them. */
  invigorated: async ({ actorUuid }) => {
    const actor = await fromUuid(actorUuid);
    if (actor instanceof Actor) await stampUse(actor, "Invigorate", "encounter");
    return true;
  },
  initiative: async ({ combatantId, amount }) => {
    const combatant = game.combat?.combatants?.get(combatantId);
    if (!combatant || combatant.initiative === null) return null;
    await game.combat.setInitiative(combatantId, combatant.initiative + Math.trunc(Number(amount) || 0));
    return combatant.name;
  },
};

/** Do something on this client when it may, on the active GM's otherwise. */
export async function asGM(kind, data, allowed = game.user.isGM) {
  if (allowed) return GM_WORK[kind](data);
  const gm = game.users.activeGM;
  if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
  return gm.query(QUERY, { kind, data }, { timeout: 15000 });
}

/* -------------------------------------------- */
/*  The engine                                  */
/* -------------------------------------------- */

export default class ForceEffects {
  /** The powers' effects belong to the Force Points table tool. */
  static get enabled() {
    return ForcePoints.enabled;
  }

  /** Cards an effect is being applied from. */
  static _running = new Set();

  /** What a card says about one power, ready for the rules to read. */
  static context(message, actor, power, own = null) {
    const flag = message?.flags?.starwarsffg ?? {};
    const all = own ?? ForcePowers.record(message).list;
    const list = all.filter((record) => record.itemId === power.id);
    const entries = ForcePowers.entries(power);
    const ffg = (message ? ForcePoints.roll(message)?.ffg : null) ?? {};
    const combined = !!message && ForcePowers._combined(message);
    const net = nat(ffg.success) - nat(ffg.failure);
    const matches = (record, name, label) => norm(record.name) === norm(name) && (label === undefined || norm(record.label) === norm(label));
    const sum = (field) => list.reduce((total, record) => total + nat(record[field]), 0);
    const ctx = {
      message,
      actor,
      power,
      kind: powerKind(power.name),
      list,
      applied: Array.isArray(flag[FLAG]?.applied) ? flag[FLAG].applied : [],
      entries,
      ffg,
      net: Math.max(0, net),
      combined,
      failed: combined && net <= 0,
      adv: nat(ffg.advantage) - nat(ffg.threat),
      initiative: !!message?.flags?.core?.initiativeRoll,
      check: flag.forceCheck?.itemId === power.id ? flag.forceCheck : null,
      fr: forceMax(actor),
      light: sum("light"),
      dark: sum("dark"),
      points: sum("light") + sum("dark"),
      basics: list.filter((record) => record.key === "basic"),
      has: (name) => entries.some((entry) => norm(entry.name) === norm(name)),
      records: (name, label) => list.filter((record) => matches(record, name, label)),
      count: (name, label) => list.filter((record) => matches(record, name, label)).length,
      char: (name) => charOf(actor, name),
    };
    // a use of the basic power, by its label or the first words of its text
    ctx.mode = (name) => ctx.basics.filter((record) => norm(record.label) === norm(name) || new RegExp(`^[/\\s]*${name}\\b`, "i").test(record.text ?? "")).length;
    /** The basic range, one band further for each Range activated (two with Range (Improved)). */
    ctx.band = (base = "short") => BANDS[Math.min(BANDS.length - 1, BANDS.indexOf(base) + ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))];
    return ctx;
  }

  /** The effects a card offers for a power. */
  static actions(ctx) {
    const rules = this._rules?.[ctx.kind];
    if (!rules) return [];
    try {
      return rules(ctx).filter(Boolean);
    } catch (err) {
      CONFIG.logger?.warn?.(`Force effects: could not read ${ctx.power.name}`, err);
      return [];
    }
  }

  /** Whether the rules cover a power, so its plain Apply buttons (force-powers.js) are not drawn as well. */
  static covers(name) {
    return this.enabled && !!this._rules?.[powerKind(name)];
  }

  /** force-rules.js hands its table in: it imports this file. */
  static connect(rules) {
    this._rules = rules;
  }

  /** The effect part of a card's strip. */
  static cardHTML(message, actor, power, canUse) {
    const flag = message.flags?.starwarsffg?.[FLAG] ?? {};
    const applied = Array.isArray(flag.applied) ? flag.applied : [];
    const parts = [];
    if (canUse && power && this.enabled) {
      const ctx = this.context(message, actor, power);
      const done = new Set(applied.filter((entry) => entry.itemId === power.id).map((entry) => entry.key));
      const buttons = this.actions(ctx)
        .filter((action) => action.again || !done.has(action.key))
        .map((action) => `<button type="button" class="ffg-force-effect" data-effect-key="${escapeHTML(action.key)}" ${action.hint ? `data-tooltip="${escapeHTML(action.hint)}"` : ""}><i class="${action.icon ?? "fa-solid fa-bolt"}"></i> ${escapeHTML(action.label)}</button>`);
      if (buttons.length) {
        parts.push(`<div class="ffg-force-effects"><span class="ffg-spend-label">${escapeHTML(t("Card.Effects"))}</span>${ctx.failed ? `<span class="ffg-force-failed">${escapeHTML(t("Card.Failed"))}</span>` : ""}<div class="ffg-force-buttons">${buttons.join("")}</div></div>`);
      }
    }
    for (const entry of applied) {
      const end = canUse && entry.marks?.length ? `<a class="ffg-force-effect-end" role="button" tabindex="0" data-applied="${escapeHTML(entry.id)}" data-tooltip="${escapeHTML(t("Card.EndTip"))}"><i class="fa-solid fa-xmark"></i> ${escapeHTML(t("Card.End"))}</a>` : "";
      parts.push(`<div class="ffg-force-done"><i class="fa-solid fa-check"></i> <span>${escapeHTML(entry.line)}</span> ${end}</div>`);
    }
    return parts.join("");
  }

  /** A click inside the strip. @returns {boolean} whether it was ours */
  static onClick(event, message) {
    const button = event.target.closest(".ffg-force-effect");
    const end = event.target.closest(".ffg-force-effect-end");
    if (!button && !end) return false;
    if (this._running.has(message.id)) return true;
    this._running.add(message.id);
    const work = button ? this.run(message, button.dataset.effectKey) : this.end(message, end.dataset.applied);
    work
      .catch((err) => {
        console.error("Star Wars FFG | Applying a Force power's effect failed", err);
        ui.notifications.error(err?.message || t("Errors.Failed"));
      })
      .finally(() => this._running.delete(message.id));
    return true;
  }

  /** Apply an effect and write it on the card. */
  static async run(message, key) {
    const actor = ForcePoints.rollerActor(message);
    const power = ForcePowers.powerFor(message, actor);
    if (!actor || !power || !ForcePoints.canUse(game.user, message)) return;
    return this._run(this.context(message, actor, power), key);
  }

  static async _run(ctx, key) {
    const { message, actor, power } = ctx;
    const action = this.actions(ctx).find((candidate) => candidate.key === key);
    if (!action) return ui.notifications.warn(t("Errors.Gone"));
    // the GM may let a failed check stand
    if (ctx.failed && !action.anyway && !game.user.isGM) return ui.notifications.warn(t("Card.Failed"));
    const done = await action.run(ctx);
    if (!done) return;
    if (done.targets?.length) animate(ctx, done.targets);
    if (!done.line) return;
    if (!message) return postLines([done.line], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-jedi" });
    return ForcePoints.request({
      messageId: message.id,
      applied: { id: foundry.utils.randomID(8), itemId: power.id, key, line: String(done.line).slice(0, 600), marks: done.marks ?? [], ...(done.spent ? { spent: done.spent } : {}), to: (done.targets ?? []).map((target) => target.actor.uuid) },
    });
  }

  /** Take an applied effect off its targets, and off the card. */
  static async end(message, id) {
    if (!ForcePoints.canUse(game.user, message)) return;
    const applied = message.flags?.starwarsffg?.[FLAG]?.applied ?? [];
    const entry = applied.find((candidate) => candidate.id === id);
    if (!entry) return;
    await takeBack(entry.marks);
    return ForcePoints.request({ messageId: message.id, ended: id });
  }

  /** ForcePoints.process: the card's own record, with the message locked. */
  static async process(request, message) {
    const applied = message.flags?.starwarsffg?.[FLAG]?.applied ?? [];
    if (request.ended) return message.update({ [`flags.starwarsffg.${FLAG}.applied`]: applied.filter((entry) => entry.id !== request.ended) });
    const { id, itemId, key, line, marks, to, spent } = request.applied ?? {};
    if (!id || !line) return;
    const entry = { id: String(id), itemId: itemId ?? null, key: String(key), line: String(line), marks: Array.isArray(marks) ? marks.map(({ uuid, key: tool, statusId, sustain }) => ({ uuid, ...(tool ? { key: tool } : {}), ...(statusId ? { statusId } : {}), ...(sustain ? { sustain } : {}) })) : [], to: Array.isArray(to) ? to.map(String).slice(0, 60) : [], ...(spent ? { spent: Object.fromEntries(Object.entries(spent).slice(0, 10).map(([name, count]) => [name, nat(count)])) } : {}) };
    return message.update({ [`flags.starwarsffg.${FLAG}.applied`]: [...applied, entry] });
  }

  /* -------------------------------------------- */
  /*  The Force tab's list                        */
  /* -------------------------------------------- */

  /** What an effect lasts as long as. */
  static _lifetime(effect, holder) {
    const { forceSustain, expiry, talentEncounter, talentSession, duration } = flagsOf(effect);
    if (forceSustain) return t("Active.Committed");
    if (duration === "once") return t("Active.Once");
    if (expiry) {
      if (expiry.type === "rounds") return t("Active.Round", { round: expiry.endRound });
      const owner = expiry.turnOf ? fromUuidSync(expiry.turnOf, { strict: false }) : holder;
      return t(expiry.type === "untilTurnStart" ? "Active.TurnStart" : "Active.TurnEnd", { name: owner?.name ?? holder.name });
    }
    if (talentSession !== undefined) return t("Active.Session");
    if (talentEncounter !== undefined) return t("Active.Encounter");
    return "";
  }

  /**
   * Everything an actor's powers keep up: what they put on anybody, one row for all who have the same effect, and the
   * committed dice that hold nothing listed. Read from the markers, so it does not need the chat card.
   * @returns {{key: string, name: string, power: string, img: string, who: string, lasts: string, dice: number, marks: object[], tools: string[]}[]}
   */
  static activeList(actor) {
    if (!this.enabled || !actor) return [];
    const rows = new Map();
    const holds = new Map(ForcePowers.commitments(actor).map((effect) => [flagsOf(effect).tool, effect]));
    const listed = new Set();
    for (const holder of everyActor()) {
      for (const effect of holder.effects) {
        const flags = flagsOf(effect);
        // the markers of an unlinked token's actor keep the uuid of whoever made them, whether token or sheet
        if (!flags.forceFx || flags.forceFx.user !== actor.uuid) continue;
        // comes and goes with the committed dice by itself (ForceTalents._stillness)
        if (flags.tool === `${FX}stillness`) continue;
        const key = [flags.forceFx.item, flags.tool, flags.forceSustain ?? ""].join("|");
        const row = rows.get(key) ?? { key, name: effect.name, power: flags.forceFx.power, img: effect.img, names: [], lasts: this._lifetime(effect, holder), dice: 0, marks: [], tools: [] };
        if (!rows.has(key)) rows.set(key, row);
        row.names.push(holder.token?.name ?? holder.name);
        row.marks.push({ uuid: holder.uuid, ...(String(flags.tool ?? "").startsWith("talent-") ? { key: flags.tool } : { statusId: flags.tool }) });
        const hold = holds.get(flags.forceSustain);
        if (hold && !row.tools.includes(flags.forceSustain)) {
          listed.add(flags.forceSustain);
          row.tools.push(flags.forceSustain);
          row.dice = nat(flagsOf(hold).dice);
        }
      }
    }
    for (const [tool, effect] of holds) {
      if (listed.has(tool)) continue;
      rows.set(tool, { key: tool, name: effect.name, power: "", img: effect.img, names: [actor.name], lasts: t("Active.Committed"), dice: nat(flagsOf(effect).dice), marks: [], tools: [tool] });
    }
    return [...rows.values()]
      .map(({ names, ...row }) => ({ ...row, who: [...new Set(names)].join(", "), diamonds: Array.from({ length: Math.min(row.dice, 12) }) }))
      .sort((a, b) => String(a.power).localeCompare(String(b.power)) || a.name.localeCompare(b.name));
  }

  /** End a row of the list: its effects, the item conjured with it, and the dice that then hold nothing. */
  static async endActive(actor, key) {
    const row = actor?.isOwner ? this.activeList(actor).find((entry) => entry.key === key) : null;
    if (!row) return;
    // what waits for the first use of a conjured item goes with it
    const items = new Set();
    for (const { uuid, key: tool } of row.marks) {
      const holder = fromUuidSync(uuid, { strict: false });
      const item = flagsOf(holder?.effects?.find?.((effect) => flagsOf(effect).tool === tool)).forceItem?.uuid;
      if (item) items.add(item);
    }
    const about = [];
    if (items.size) for (const other of this.activeList(actor)) for (const mark of other.marks) {
      const effect = fromUuidSync(mark.uuid, { strict: false })?.effects?.find?.((candidate) => flagsOf(candidate).tool === mark.key);
      if (effect && [...items].some((uuid) => isAbout(effect, uuid))) about.push(mark);
    }
    // the active GM's client takes off what hung on released dice and on a conjured item (_onDeleted): asking for it as
    // well would have it delete the same effect twice
    const freed = row.tools.filter((tool) => !this._holdsMore(actor, tool, row.marks));
    if (!game.users.activeGM) await takeBack([...row.marks, ...about]);
    else if (!freed.length) await takeBack(row.marks);
    let dice = 0;
    for (const tool of freed) dice += await ForcePowers._release(actor, tool);
    await postLines([t(dice ? "Active.EndedDice" : "Active.Ended", { name: row.name, power: row.power || actor.name, dice })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-hand-holding" });
    await this._tidyCards([...row.marks, ...about]);
  }

  /** Whether committed dice still keep an effect, other than the marks just taken off (they may be on their way out yet). */
  static _holdsMore(actor, tool, except = []) {
    const gone = new Set(except.map((entry) => `${entry.uuid}|${entry.key ?? entry.statusId}`));
    return everyActor().some((holder) => holder.effects.some((effect) => flagsOf(effect).forceSustain === tool && !gone.has(`${holder.uuid}|${flagsOf(effect).tool}`)));
  }

  /** The cards those marks came from say so too: an entry with nothing left to end goes. */
  static async _tidyCards(marks) {
    const same = (a, b) => a.uuid === b.uuid && (a.key ?? a.statusId) === (b.key ?? b.statusId);
    for (const message of game.messages) {
      const applied = message.flags?.starwarsffg?.[FLAG]?.applied;
      if (!Array.isArray(applied) || !ForcePoints.canUse(game.user, message)) continue;
      for (const entry of applied) {
        if (!entry.marks?.some((mark) => marks.some((gone) => same(mark, gone)))) continue;
        const left = entry.marks.some((mark) => !marks.some((gone) => same(mark, gone)) && fromUuidSync(mark.uuid, { strict: false })?.effects?.some?.((effect) => flagsOf(effect).tool === (mark.key ?? mark.statusId)));
        if (!left) await ForcePoints.request({ messageId: message.id, ended: entry.id });
      }
    }
  }

  /** Whose open sheets list an effect: the one whose power put it there. */
  static _refresh = foundry.utils.debounce((uuid) => {
    const sheet = fromUuidSync(uuid, { strict: false })?.sheet;
    if (sheet?.rendered && sheet.element?.querySelector?.(".ffg-force-tab")) sheet.render(false);
  }, 150);

  /**
   * The cards an item was conjured from: what they offer for it goes by its marker, which the GM's client puts on for a
   * player. On the player's own client it lands only after the card was drawn.
   */
  static _redrawItemCards = foundry.utils.debounce(() => {
    for (const message of game.messages.contents.slice(-50)) {
      const applied = message.flags?.starwarsffg?.[FLAG]?.applied;
      if (Array.isArray(applied) && applied.some((entry) => entry.key === "conjure")) ui.chat?.updateMessage?.(message);
    }
  }, 100);

  /* -------------------------------------------- */
  /*  Committed dice                              */
  /* -------------------------------------------- */

  /** What a power has put on others for this user: the committed dice of its Duration now keep it. */
  static async sustain(actor, power, name, tool) {
    if (!this.enabled || !isDuration(name, powerKind(power.name)) || powerKind(power.name) === "healharm") return 0;
    let kept = 0;
    for (const holder of everyActor()) {
      for (const effect of [...holder.effects]) {
        const flags = flagsOf(effect);
        if (flags.forceFx?.user !== actor.uuid || flags.forceFx.item !== power.id || flags.forceSustain || flags.forceKeeps) continue;
        if (EACH.includes(powerKind(power.name)) && kept) return kept;
        await asGM("sustain", { actorUuid: holder.uuid, effectId: effect.id, tool }, holder.isOwner);
        kept += 1;
      }
    }
    return kept;
  }

  /** Active GM: everything one use of a power has put on anybody, but what lasts by itself (a drained Willpower). */
  static async _endPower({ user, item } = {}) {
    if (!user || !item) return;
    for (const actor of everyActor()) {
      const ids = actor.effects.filter((effect) => flagsOf(effect).forceFx?.user === user && flagsOf(effect).forceFx.item === item && !flagsOf(effect).forceKeeps).map((effect) => effect.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    }
  }

  /**
   * Active GM: somebody was taken off the scene or out of the world. Their effects go without a word, so what they kept up on
   * others is ended here, and dice others had committed for an effect that ends with theirs are given back.
   */
  static async _onGone(actor) {
    for (const effect of [...(actor?.effects ?? [])]) await this._letGo(effect);
  }

  /**
   * Active GM: an adversary was defeated, or its last token taken away, and its actor is still there: the dice it had committed
   * come back, which ends what they kept up. Player characters keep theirs, since their tokens go from scene to scene.
   */
  static async _outOfTheFight(actor) {
    if (!actor || actor.type === "character" || actor.hasPlayerOwner) return;
    for (const effect of ForcePowers.commitments(actor)) await ForcePowers._release(actor, flagsOf(effect).tool);
  }

  /** What an effect held up elsewhere: everything sustained by its committed dice, and the rest of its power. */
  static async _letGo(effect) {
    const flags = flagsOf(effect);
    const tool = String(flags.tool ?? "");
    if (tool.startsWith(HOLD)) {
      for (const actor of everyActor()) {
        const ids = actor.effects.filter((other) => flagsOf(other).forceSustain === tool).map((other) => other.id);
        if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
      }
    }
    if (flags.forceEnds) {
      for (const entry of flags.forceEnds.release ?? []) await GM_WORK.release({ ...entry, dice: 1 });
      await this._endPower(flags.forceFx);
    }
  }

  /** Active GM: committed dice were taken back, or a marker went: what hung on it goes too. */
  static async _onDeleted(effect) {
    const flags = flagsOf(effect);
    await this._letGo(effect);
    if (flags.forceHazard && effect.parent instanceof Actor && !effect.parent.effects.some((other) => flagsOf(other).forceHazard === flags.forceHazard)) {
      const ids = effect.parent.effects.filter((other) => flagsOf(other).tool === `ffgHazard-${flags.forceHazard}`).map((other) => other.id);
      if (ids.length) await effect.parent.deleteEmbeddedDocuments("ActiveEffect", ids);
    }
    if (flags.forceItem?.uuid && !flags.forceItem.moving) {
      const item = await fromUuid(flags.forceItem.uuid).catch(() => null);
      // the marker may only have been put on again with a new lifetime
      const again = effect.parent?.effects?.some?.((other) => flagsOf(other).forceItem?.uuid === flags.forceItem.uuid);
      if (item?.flags?.starwarsffg?.forceItem && !again) await item.delete();
      // with what was waiting for its first use
      const waiting = again ? [] : (effect.parent?.effects ?? []).filter((other) => isAbout(other, flags.forceItem.uuid)).map((other) => other.id);
      if (waiting.length) await effect.parent.deleteEmbeddedDocuments("ActiveEffect", waiting);
    }
    if (flags.forceMended?.uuid) {
      const item = await fromUuid(flags.forceMended.uuid).catch(() => null);
      const { default: ItemDamage } = await import("./item-damage.js");
      if (item && ItemDamage.step(item) === "None") await item.update(ItemDamage._update(item, flags.forceMended.step));
    }
    if (flags.forceQuality?.uuid) {
      const item = await fromUuid(flags.forceQuality.uuid).catch(() => null);
      const list = item?._source.system?.itemmodifier ?? [];
      if (list.some((entry) => entry._id === flags.forceQuality.id)) await item.update({ "system.itemmodifier": list.filter((entry) => entry._id !== flags.forceQuality.id) });
    }
    if (Array.isArray(flags.forceCrits) && effect.parent instanceof Actor) {
      const updates = flags.forceCrits.filter((id) => effect.parent.items.get(id)).map((id) => ({ _id: id, "flags.starwarsffg.critSuppressed": false, "flags.starwarsffg.forceIgnored": false }));
      if (updates.length) await effect.parent.updateEmbeddedDocuments("Item", updates);
    }
  }

  /* -------------------------------------------- */
  /*  Around a check                              */
  /* -------------------------------------------- */

  /**
   * Dice the markers around a check add, written into TalentCombat.situation's extras. An entry of a marker's
   * `forceSituation`:
   *   side    "own": the bearer's checks; "against": checks at the bearer; "for": attacks at an engaged ally of the bearer;
   *           "aura": checks of the bearer's foes within `band`
   *   attack / noAttack / skills / career / melee / ranged   which checks (none: every check)
   *   vs      own checks only against this actor; `by`: against only from this actor
   *   add     fields of the extras: boost, setback, advantage, threat, success, failure, triumph, despair, upgrade,
   *           upgradeDifficulty, removeSetback, defence, pierce, difficulty (up to `cap` dice), reduceDifficulty (down to
   *           `floor`), noChallenge, ...
   *   use     "once": the marker is used up; "round": `uses` times a round
   * `only` narrows the markers read down (a vehicle's gunnery, TalentCombat.gunnery).
   */
  static situation(actor, weapon, kind, targets, skill, out, only = () => true) {
    if (!actor) return;
    const seen = new Set();
    const held = (bearer) => holding(bearer, "forceSituation").filter(only);
    const apply = (effect, entry, holder) => {
      const label = `${effect.name}${holder && holder.uuid !== actor.uuid ? ` (${holder.name})` : ""}`;
      // one effect on several targets (an aura) counts once
      const once = `${flagsOf(effect).tool}|${JSON.stringify(entry.add)}`;
      if (seen.has(once)) return;
      seen.add(once);
      for (const [field, value] of Object.entries(entry.add ?? {})) out[field] = (Number(out[field]) || 0) + (Number(value) || 0);
      if (entry.add?.boost > 0 && flagsOf(effect).signatureFx) out.boostOver = (Number(out.boostOver) || 0) + Number(entry.add.boost);
      if (entry.floor !== undefined) out.difficultyFloor = Math.max(out.difficultyFloor ?? 0, nat(entry.floor));
      if (entry.cap !== undefined) out.difficultyCap = Math.min(out.difficultyCap ?? Infinity, nat(entry.cap));
      if (entry.surplus) out.forceSurplus = true;
      if (entry.sees) out.removeSetback = (Number(out.removeSetback) || 0) + Math.max(0, ...targets.map((target) => this.concealment(target.actor)));
      if (entry.add?.pierce) (out.pierceFrom ??= []).push(effect.name);
      out.lines.push(label);
      if (entry.use === "once") {
        if (holder.uuid === actor.uuid) out.consumeOwn.push(flagsOf(effect).tool);
        else out.consumeTargets.push({ actorUuid: holder.uuid, key: flagsOf(effect).tool });
      } else if (entry.use === "round") (out.forceUses ??= []).push({ actorUuid: holder.uuid, key: flagsOf(effect).tool });
    };
    const fits = (effect, entry, other) => {
      if (entry.attack && !weapon) return false;
      if (entry.noAttack && weapon) return false;
      if (entry.career && !isCareerSkill(actor, skill)) return false;
      if (entry.item && entry.item !== weapon?.uuid) return false;
      if (entry.ranged && kind !== "ranged") return false;
      if (entry.melee && kind !== "melee") return false;
      if (entry.skills && !entry.skills.includes(skill) && !(entry.orAttack && weapon)) return false;
      if (entry.vs && !targets.some((token) => token.actor.uuid === entry.vs)) return false;
      if (entry.by && entry.by !== other) return false;
      if (entry.use === "round" && !this._usesLeft(effect, entry)) return false;
      return true;
    };
    for (const effect of held(actor)) {
      for (const entry of flagsOf(effect).forceSituation) if (entry.side === "own" && fits(effect, entry, null)) apply(effect, entry, actor);
    }
    for (const target of targets) {
      for (const effect of held(target.actor)) {
        for (const entry of flagsOf(effect).forceSituation) if (entry.side === "against" && fits(effect, entry, actor.uuid)) apply(effect, entry, target.actor);
      }
      // Protective Instincts: the one engaged with the target
      if (!weapon) continue;
      for (const near of tokensNear(target, { side: "ally", band: "engaged" })) {
        for (const effect of held(near.actor)) {
          for (const entry of flagsOf(effect).forceSituation) if (entry.side === "for" && fits(effect, entry, actor.uuid)) apply(effect, entry, near.actor);
        }
      }
    }
    // auras: those of the foes around the roller (Dread Presence, Overwhelming Aura)
    const own = tokenOf(actor);
    for (const near of own ? tokensNear(own, { side: "enemy", band: "extreme" }) : []) {
      for (const effect of held(near.actor)) {
        for (const entry of flagsOf(effect).forceSituation) {
          if (entry.side !== "aura" || !fits(effect, entry, actor.uuid)) continue;
          if (BANDS.indexOf(RangeBands.measure(own, near)?.band) <= BANDS.indexOf(entry.band ?? "short")) apply(effect, entry, near.actor);
        }
      }
    }
  }

  /** Setback an actor's concealment puts on attacks at it: the status, and Alter's. */
  static concealment(actor) {
    const status = findStatusEffect(actor, CONCEALED);
    const alter = holding(actor, "forceConceal").reduce((sum, effect) => Math.max(sum, nat(flagsOf(effect).forceConceal)), 0);
    return (status ? stackCount(status) : 0) + alter;
  }

  static _roundKey() {
    const combat = activeCombat();
    return combat?.started ? `${combat.id}:${combat.round}` : null;
  }

  static _usesLeft(effect, entry) {
    const round = this._roundKey();
    const used = flagsOf(effect).forceUsed;
    if (!round || used?.round !== round) return true;
    return nat(used.count) < (nat(entry.uses) || 1);
  }

  /** More or fewer difficulty dice, before anything is upgraded. */
  static applyDifficulty(pool, extras) {
    const dice = () => nat(pool.difficulty) + nat(pool.challenge);
    if (extras.difficulty) pool.difficulty = nat(pool.difficulty) + Math.max(0, Math.min(extras.difficulty, (extras.difficultyCap ?? Infinity) - dice()));
    for (let left = nat(extras.reduceDifficulty); left > 0 && dice() > nat(extras.difficultyFloor); left--) {
      if (nat(pool.difficulty)) pool.difficulty -= 1;
      else pool.challenge -= 1;
    }
  }

  /** What the talents' extras have no place for. */
  static applyExtras(pool, extras) {
    if (extras.noChallenge && nat(pool.challenge)) {
      pool.difficulty = nat(pool.difficulty) + nat(pool.challenge);
      pool.challenge = 0;
    }
    if (extras.forceClear) {
      const cleared = Math.min(extras.forceClear, nat(pool.setback));
      pool.setback = nat(pool.setback) - cleared;
      if (extras.forceSurplus) pool.boost = nat(pool.boost) + extras.forceClear - cleared;
    }
    if (extras.despair) pool.despair = nat(pool.despair) + extras.despair;
  }

  static anything(extras) {
    return Boolean(extras.despair || extras.difficulty || extras.reduceDifficulty || extras.noChallenge || extras.forceClear || extras.forceUses?.length);
  }

  /** Write a marker's uses this round. */
  static countUse(holder, effect, used) {
    return asGM("used", { actorUuid: holder.uuid, effectId: effect.id, used }, holder.isOwner);
  }

  /** Once the check is rolled: a use of the round gone. */
  static async afterRoll(extras) {
    const round = this._roundKey();
    if (!round) return;
    for (const { actorUuid, key } of extras?.forceUses ?? []) {
      const holder = await fromUuid(actorUuid).catch(() => null);
      const effect = holder?.effects?.find((candidate) => flagsOf(candidate).tool === key);
      if (!effect) continue;
      const used = flagsOf(effect).forceUsed;
      await this.countUse(holder, effect, { round, count: used?.round === round ? nat(used.count) + 1 : 1 });
    }
  }

  /**
   * Whether a dialog's check is a Force power check: a power's own roll, or one combined with a power. Force dice a talent
   * adds to a check do not make it one.
   */
  static isForceCheck(app, pool) {
    if (!(nat(pool?.force) > 0)) return false;
    if (app?.messageFlags?.forceCheck || app?.roll?.item?.type === "forcepower") return true;
    if ([...Object.values(app?._talentChoices ?? {}), ...(app?._talentSent ?? [])].some((choice) => String(choice.key).startsWith("fp-dice-"))) return true;
    // of the talents that roll Force dice alone, only Impossible Fall calls it a Force power check
    if (app?.roll?.item?.type === "talent") return app.roll.item.name === "Impossible Fall";
    // Force dice alone, rolled from the Force tab's bar
    return !["ability", "proficiency", "difficulty", "challenge"].some((field) => nat(pool[field])) && !("strainRecovery" in (app?.messageFlags ?? {}));
  }

  /** Symbols on a Force power check, from the roller's own effects and from others' (RollBuilderFFG#_effectivePool). */
  static layer(app, pool) {
    try {
      const actor = app?.roll?.data?.document;
      if (!(actor instanceof Actor) || !(nat(pool?.force) > 0)) return pool;
      const add = { light: 0, dark: 0, success: 0, failure: 0, advantage: 0, force: 0, despair: 0, triumph: 0 };
      const lines = [];
      const once = [];
      const put = (values, line) => {
        let any = false;
        for (const [field, value] of Object.entries(values)) {
          if (!(field in add) || !(Number(value) > 0)) continue;
          add[field] += nat(value);
          any = true;
        }
        if (any) lines.push(line);
      };
      const isCheck = this.isForceCheck(app, pool);
      const combined = nat(pool.ability) + nat(pool.proficiency) + nat(pool.difficulty) + nat(pool.challenge) > 0;
      if (this.enabled && isCheck) {
        for (const effect of holding(actor, "forceCheck")) {
          const { combined: onCombined, once: single, pool: side, ...values } = flagsOf(effect).forceCheck;
          // Attunement: only while that side of the Destiny Pool is ahead (Ebb also on a tie)
          if (side) {
            const points = DestinySession.pool();
            if (side === "dark" ? points.light > points.dark : points.dark >= points.light) continue;
          }
          put({ ...values, ...(combined ? onCombined ?? {} : {}) }, effect.name);
          if (single) once.push(flagsOf(effect).tool);
        }
        for (const [values, line] of this._suppressed(actor)) put(values, line);
      }
      if (this.enabled) for (const [values, line] of this._areas(actor, isCheck)) put(values, line);
      for (const [values, line] of ForceTalents.layer(actor, app, { isCheck, combined })) put(values, line);
      app._forceLayer = null;
      if (!lines.length) return pool;
      const copy = new DicePoolFFG(pool);
      copy.source = pool.source;
      for (const [field, value] of Object.entries(add)) if (value) copy[field] = nat(copy[field]) + value;
      app._forceLayer = { lines, once };
      return copy;
    } catch (err) {
      CONFIG.logger?.warn?.("Force effects: could not lay the symbols on", err);
      return pool;
    }
  }

  /** Suppress: failures on a foe's Force power check at someone protected, or with Nullification on any near its user. */
  static _suppressed(actor) {
    const own = tokenOf(actor);
    const side = own?.document?.disposition ?? actor.prototypeToken?.disposition;
    let best = null;
    const consider = (effect) => {
      const failure = nat(flagsOf(effect).forceSuppress?.failure);
      if (failure > (best?.failure ?? 0)) best = { failure, name: effect.name };
    };
    for (const target of targetsOf(actor)) if (target.document.disposition !== side) for (const effect of holding(target.actor, "forceSuppress")) consider(effect);
    for (const token of own ? canvas?.tokens?.placeables ?? [] : []) {
      if (!token.actor || token.document.disposition === side || token === own) continue;
      for (const effect of holding(token.actor, "forceSuppress")) {
        const band = flagsOf(effect).forceSuppress.aura;
        if (band && BANDS.indexOf(RangeBands.measure(own, token)?.band) <= BANDS.indexOf(band)) consider(effect);
      }
    }
    return best ? [[{ failure: best.failure }, best.name]] : [];
  }

  /** Alter's Mastery: pips on every Force power check in the area. Font of Power: on any other's roll with Force dice. */
  static _areas(actor, isCheck) {
    const own = tokenOf(actor);
    const out = [];
    for (const effect of isCheck ? holding(actor, "forceArea") : []) {
      const { light, dark, any } = flagsOf(effect).forceArea;
      if (!any) out.push([{ light, dark }, effect.name]);
    }
    for (const token of own ? canvas?.tokens?.placeables ?? [] : []) {
      if (!token.actor || token.actor.uuid === actor.uuid) continue;
      for (const effect of holding(token.actor, "forceArea")) {
        const { band, light, dark, any } = flagsOf(effect).forceArea;
        if (!isCheck && !any) continue;
        if (BANDS.indexOf(RangeBands.measure(own, token)?.band) <= BANDS.indexOf(band)) out.push([{ light, dark }, `${effect.name} (${token.name})`]);
      }
    }
    return out;
  }

  /** The roll dialog's lines for {@link layer}. */
  static decorateRollBuilder(app, html) {
    const root = html?.[0] ?? html;
    root?.querySelector?.(".ffg-force-layer")?.remove();
    app._effectivePool?.();
    const found = app._forceLayer;
    if (!found?.lines.length || !root?.querySelector) return;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-force-layer";
    panel.innerHTML = found.lines.map((line) => `<div class="ffg-quality-line"><i class="fa-solid fa-jedi"></i><span>${escapeHTML(line)}</span></div>`).join("");
    const anchor = root.querySelector(".ffg-quality-panel, .roll-dialog .dice-pool, .dice-pool") ?? root.querySelector("form") ?? root.firstElementChild;
    anchor?.before?.(panel);
  }

  /** Before the dialog rolls: what the roll will use up. */
  static beforeRoll(app) {
    const actor = app?.roll?.data?.document;
    if (!(actor instanceof Actor)) return null;
    app._effectivePool?.();
    return { actor, flags: app.messageFlags ?? {}, once: app._forceLayer?.once ?? [], talents: ForceTalents.enabled ? ForceTalents.beforeRoll(app) : null };
  }

  static async afterAnyRoll(before, message) {
    if (!before) return;
    await ForceTalents.afterAnyRoll(before.actor, before.talents, message);
    for (const key of before?.once ?? []) await applyToTargetActor(before.actor, { type: "remove-marker", key });
    // checks that are not an action: strain recovery, fear, a hazard's check, a check made as a maneuver
    if (["strainRecovery", "fearRoll", "hazardRoll"].some((key) => key in before.flags) || before.flags.talentAction?.asManeuver) return;
    await this.onAction(before.actor, message);
  }

  /* -------------------------------------------- */
  /*  Damage                                      */
  /* -------------------------------------------- */

  /** Protect on an actor, the strongest first. */
  static protections(actor) {
    return holding(actor, "forceProtect")
      .map((effect) => ({ effect, key: flagsOf(effect).tool, name: effect.name, ...flagsOf(effect).forceProtect }))
      .sort((a, b) => nat(b.amount) - nat(a.amount));
  }

  /** Damage taken off every hit (Indomitable Will). */
  static reduction(actor) {
    return holding(actor, "forceReduction").reduce((sum, effect) => sum + nat(flagsOf(effect).forceReduction), 0);
  }

  /** Apply Damage's row for Protect. */
  static protectHTML(list) {
    if (!list.length) return "";
    return `<div class="ffg-force-protect">${list
      .map((entry, index) => `<label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="forceProtect" value="${index}" ${index ? "" : "checked"} /> <span><i class="fa-solid fa-shield-halved"></i> ${escapeHTML(t(entry.reflect ? "Damage.ProtectReflect" : "Damage.Protect", { name: entry.name, count: entry.amount }))}</span></label>`)
      .join("")}</div>`;
  }

  static readProtect(root, list) {
    const box = [...root.querySelectorAll('[name="forceProtect"]:checked')].map((input) => list[Number(input.value)]).filter(Boolean);
    return box.sort((a, b) => nat(b.amount) - nat(a.amount))[0] ?? null;
  }

  /**
   * A hit was reduced: Protect is used up (for everyone it was shared with), or with Duration ends at the start of the
   * target's next turn; with Mastery a hit reduced to nothing before soak goes back at the attacker.
   * @returns {Promise<string[]>} lines for the damage card
   */
  static async useProtect(target, protect, { incoming, attacker }) {
    const lines = [t("Damage.Reduced", { name: protect.name, count: protect.amount })];
    if (!protect.lasting) {
      const holders = protect.group ? everyActor().filter((actor) => holding(actor, "forceProtect").some((effect) => flagsOf(effect).forceProtect.group === protect.group)) : [target];
      for (const holder of holders) await applyToTargetActor(holder, { type: "remove-marker", key: protect.key });
    } else {
      const effect = target.effects.find((candidate) => flagsOf(candidate).tool === protect.key);
      if (effect && !flagsOf(effect).forceProtect.hit) {
        const flags = foundry.utils.deepClone(flagsOf(effect));
        for (const key of ["expiry", "talentEncounter"]) delete flags[key];
        flags.forceProtect.hit = true;
        const { name, img } = effect;
        const inCombat = activeCombat()?.started;
        await applyToTargetActor(target, { type: "remove-marker", key: protect.key });
        await mark(target, { key: protect.key, name, img, flags, life: inCombat ? { untilNextTurnStart: true } : { encounter: true } });
      }
    }
    if (protect.reflect && attacker && incoming > 0 && incoming <= nat(protect.amount)) {
      const vehicle = attacker.type === "vehicle";
      const soak = nat(vehicle ? attacker.system?.stats?.armour?.value : attacker.system?.stats?.soak?.value);
      const taken = vehicle ? Math.max(0, Math.floor((incoming - soak * 10) / 10)) : Math.max(0, incoming - soak);
      await harm([targetOf(attacker)], "wounds", taken);
      lines.push(t("Damage.Reflected", { name: attacker.name, damage: incoming, taken }));
    }
    return lines;
  }

  /* -------------------------------------------- */
  /*  Turns                                       */
  /* -------------------------------------------- */

  static _acted = new Map();

  /** The actor takes an action: strain for the effects that ask it. */
  static async onAction(actor, message = null) {
    const list = holding(actor, "strainPerAction");
    if (!list.length) return;
    const combat = activeCombat();
    if (combat) {
      if (!isActorsTurn(actor, combat)) return;
      const key = turnKey(combat);
      if (this._acted.get(actor.uuid) === key) return;
      this._acted.set(actor.uuid, key);
    } else if (!message) return;
    for (const effect of list) {
      const count = nat(flagsOf(effect).strainPerAction);
      const track = await chargeStrain(actor, count);
      await postLines([t(track === "wounds" ? "Turn.ActionWounds" : "Turn.Action", { name: actor.name, count, effect: effect.name })], { speaker: ChatMessage.getSpeaker({ actor }), whisperLike: message, icon: "fa-solid fa-jedi" });
    }
  }

  /** The start of a turn (active GM). */
  static async _turnStart(actor) {
    const own = tokenOf(actor);
    const lines = [];
    for (const effect of holding(actor, "forceTick")) {
      const tick = flagsOf(effect).forceTick;
      if (tick.strain) {
        await chargeStrain(actor, nat(tick.strain));
        lines.push(t("Turn.Strain", { name: actor.name, count: nat(tick.strain), effect: effect.name }));
      }
      if (tick.wounds && own) {
        const targets = tokensNear(own, { side: tick.wounds < 0 ? "ally" : "enemy", band: tick.band ?? "engaged" }).filter((token) => token.actor.type !== "vehicle").map(asTarget);
        const changed = await harm(targets, "wounds", Math.trunc(tick.wounds));
        if (changed.length) lines.push(t(tick.wounds < 0 ? "Turn.Heal" : "Turn.Harm", { effect: effect.name, names: changed.join(", ") }));
      }
    }
    if (lines.length) await postLines(lines, { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-jedi" });
  }

  /** Force effects for the first round only (Foresee's Protective Portent). */
  static async _sweepFirstRound(combat) {
    if (!(combat.round > 1)) return;
    for (const { actor } of combat.combatants) {
      const ids = holding(actor, "forceFirstRound").map((effect) => effect.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    }
  }

  static async _itemGone(actor, effects) {
    const marks = [...actor.effects].filter((effect) => effects.includes(effect) || effects.some((other) => isAbout(effect, flagsOf(other).forceItem.uuid))).map((effect) => ({ uuid: actor.uuid, key: flagsOf(effect).tool }));
    const held = effects.map((effect) => ({ user: flagsOf(effect).forceFx?.user, tool: flagsOf(effect).forceSustain })).filter((entry) => entry.user && entry.tool);
    await actor.deleteEmbeddedDocuments("ActiveEffect", effects.map((effect) => effect.id));
    for (const { user, tool } of held) {
      const caster = await fromUuid(user);
      if (caster && !this._holdsMore(caster, tool)) await ForcePowers._release(caster, tool);
    }
    await this._tidyCards(marks);
  }

  static register() {
    if (CONFIG.queries) {
      CONFIG.queries[QUERY] = async ({ kind, data } = {}) => {
        if (!game.user.isGM || !Object.hasOwn(GM_WORK, kind)) return null;
        return GM_WORK[kind](data ?? {});
      };
    }
    const guard = (work) => work.catch((err) => CONFIG.logger?.warn?.("Force effects failed", err));
    Hooks.on("deleteActiveEffect", (effect) => {
      if (game.users.activeGM?.isSelf) guard(this._onDeleted(effect));
    });
    Hooks.on("deleteToken", (token) => {
      if (!game.users.activeGM?.isSelf) return;
      if (!token.actorLink) return guard(this._onGone(token.actor));
      if (!game.scenes.some((scene) => scene.tokens.some((other) => other.actorLink && other.actorId === token.actorId && other.id !== token.id))) guard(this._outOfTheFight(token.actor));
    });
    Hooks.on("createActiveEffect", (effect) => {
      if (game.users.activeGM?.isSelf && effect.parent instanceof Actor && effect.statuses?.has(CONFIG.specialStatusEffects.DEFEATED)) guard(this._outOfTheFight(effect.parent));
    });
    Hooks.on("deleteActor", (actor) => {
      if (game.users.activeGM?.isSelf && !actor.token) guard(this._onGone(actor));
    });
    Hooks.on("deleteScene", (scene) => {
      if (game.users.activeGM?.isSelf) for (const token of scene.tokens) if (!token.actorLink && token.delta?.effects?.size) guard(this._onGone(token.actor));
    });
    // Automated Animations finds who attacks by the weapon's id, which a power's attack does not have
    Hooks.on("aa.getRequiredData", (data) => {
      const uuid = data?.item?.flags?.starwarsffg?.forceActor;
      const actor = uuid ? fromUuidSync(uuid, { strict: false }) : null;
      const token = actor ? tokenOf(actor) : null;
      if (token) data.token = token;
    });
    // Burst of Speed's Evasion: no Immobilized while it is active; Relentless Focus: no Staggered either
    Hooks.on("preCreateActiveEffect", (effect) => {
      const actor = effect.parent;
      if (!(actor instanceof Actor)) return;
      const immune = holding(actor, "forceImmune").find((held) => flagsOf(held).forceImmune.some((id) => effect.statuses?.has(id) || flagsOf(effect).tool === id));
      if (!immune) return;
      ui.notifications.info(t("Errors.Immune", { name: actor.name, effect: immune.name }));
      return false;
    });
    // the Force tab of whoever keeps an effect up on somebody else
    for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(hook, (effect) => {
        const user = flagsOf(effect).forceFx?.user;
        if (user && user !== effect.parent?.uuid) this._refresh(user);
        if (hook !== "updateActiveEffect" && flagsOf(effect).forceItem?.uuid) this._redrawItemCards();
      });
    }
    // a conjured item given up ends the effect that kept it, and frees the dice committed to it
    Hooks.on("deleteItem", (item) => {
      if (!game.users.activeGM?.isSelf || !item.flags?.starwarsffg?.forceItem || !item.actor) return;
      for (const actor of everyActor()) {
        const effects = holding(actor, "forceItem").filter((effect) => flagsOf(effect).forceItem.uuid === item.uuid);
        if (effects.length) guard(this._itemGone(actor, effects));
      }
    });
    const turns = new TurnWatch();
    Hooks.on("updateCombat", (combat) => {
      const actor = turns.begins(combat);
      if (!game.users.activeGM?.isSelf || !combat?.started || combat !== activeCombat()) return;
      if (actor) guard(atTurnStart(() => this._turnStart(actor)));
      guard(this._sweepFirstRound(combat));
    });
  }
}

export { TalentAutomation };
