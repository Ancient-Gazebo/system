/**
 * Rules an item carries in its flags (5.0.26), for the attacks and hazards it takes part in. Modules write them; the
 * Crafting Wizard's improvements and flaws are where they come from ("When this weapon scores a Critical Injury, the
 * character subtracts 10 from the critical roll", "Blast Quality may be triggered for one fewer Advantage").
 *
 *  - `flags.starwarsffg.critRollModifier` (number) on a weapon, or on the ammo loaded in it: added to the Critical
 *    Injury roll of the crits its attacks score (Apply Crit's Additional Modifier).
 *  - `flags.starwarsffg.spendCosts` ({ key: delta }) on a weapon, or its loaded ammo: changes what its attack's spends
 *    cost in advantage. Keys are the active quality keys of helpers/weapon-qualities.js (blast, guided, knockdown, ...)
 *    and Spend Results' table option ids (dropWeapon).
 *  - `flags.starwarsffg.incomingSpendCosts` ({ key: delta }) on an equipped item: the same, on attacks against its
 *    owner (Top-Heavy armour: Knockdown costs 1 less against the wearer; a Knuckle Guard: Disarm costs 1 more).
 *  - `flags.starwarsffg.fallReduction` ({ damage, strain }) on an equipped item: less from a fall (helpers/hazards.js).
 *
 *  - `flags.starwarsffg.config.smallTargetSetback` (a weapon's Sheet Option) on a weapon, or on the ammo loaded in it:
 *    setback dice against a target of silhouette 1 or smaller (an FC1's anti-vehicle rounds: Inaccurate 3).
 *
 * An advantage cost never falls below 1, and the triumph alternative is left as it is. Ammo's flags reach the attack
 * through the roll's `specialAmmo` record (integrations/special-ammo.js forRoll: `critRoll`, `spendCosts`).
 */

import TalentUses from "./talent-uses.js";
import RangeBands from "./range-bands.js";
import AttackModifiers, { CONCEALED, silhouetteOf } from "./attack-modifiers.js";
import { NEXT_CHECK, STATUS, findStatusEffect, statusLabel, strainTrack } from "./status-effects.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { currentCombatant } from "./combat-turns.js";
import { escapeHTML } from "./html.js";
import ItemDamage from "./item-damage.js";
import { characteristicDiceFields } from "../config/ffg-modifiers.js";
import { talentRanks } from "./talent-automation.js";
import GearRules from "./gear-rules.js";
import Traits from "./traits.js";
import Holsters from "./holsters.js";
import AnimalCompanion from "./animal-companion.js";
import CheckOutcome from "../dice/check-outcome.js";

const int = (v) => Math.trunc(Number(v)) || 0;
const flagsOf = (item) => item?.flags?.starwarsffg ?? {};
const equipped = (item) => Boolean(item?.system?.equippable?.equipped) && item.system.equippable.carried !== false;
// equipped, and not shut down by Ion or damaged past use (Major: system.status, or a gear's flags.starwarsffg.itemDamage)
export const working = (item) => equipped(item) && !item.flags?.starwarsffg?.ionDisabled
  && (item.system?.status ?? "None") !== "Major" && item.flags?.starwarsffg?.itemDamage !== "Major";
// gear its owner carries, equipped or not, and not destroyed: a potion's Volatile, a talisman's or tool's Brittle work
// "from any check" of the carrier. A cybernetic is not: it is in use only while installed (equipped), like its rows
const carriedGear = (item) => item?.type === "gear" && item.system?.equippable?.carried !== false
  && !item.flags?.starwarsffg?.config?.countsAsCybernetic
  && !item.flags?.starwarsffg?.ionDisabled && item.flags?.starwarsffg?.itemDamage !== "Major";

/** The same change from an effect on the actor (Unmatched Survivability's, helpers/signature-rules.js). */
const fromEffects = (actor, field) => (actor?.effects ?? []).reduce((sum, effect) => sum + (effect.disabled || effect.isSuppressed ? 0 : int(flagsOf(effect)[field])), 0);

export default class ItemRules {
  /** The ammo record's copy of an ammo item's rules, for SpecialAmmo.forRoll. */
  static ammoRecord(ammo) {
    const f = flagsOf(ammo);
    const out = {};
    if (int(f.critRollModifier)) out.critRoll = int(f.critRollModifier);
    if (f.spendCosts && typeof f.spendCosts === "object") out.spendCosts = { ...f.spendCosts };
    // the GM's spends of a roll that fires it (Nasty Recoil, Catastrophic Misfire ...)
    if (Array.isArray(f.threatOptions) && f.threatOptions.length) out.threatOptions = foundry.utils.deepClone(f.threatOptions);
    return out;
  }

  /**
   * The change to a spend's advantage cost on an attack: the weapon's and its ammo's own, and those of what the
   * target has equipped.
   * @param {object} item     the roll's weapon copy
   * @param {?object} ammo    the roll's specialAmmo record
   * @param {?Actor} target   the attack's target
   * @param {string} key      a quality key or table option id
   * @returns {number}
   */
  static costDelta(item, ammo, target, key) {
    let delta = int(flagsOf(item).spendCosts?.[key]) + int(ammo?.spendCosts?.[key]);
    // Master of Arms (Supreme): the quality it raised
    if (flagsOf(item).masterOfArms?.cheaper && flagsOf(item).masterOfArms.cheaper === String(key).toLowerCase()) delta -= 1;
    for (const it of target?.items ?? []) {
      if (equipped(it)) delta += int(flagsOf(it).incomingSpendCosts?.[key]);
    }
    return delta + GearRules.costDelta(item, target, String(key));
  }

  /** Costs with an advantage change laid on (never below 1; triumph unchanged). */
  static adjustCosts(costs, delta) {
    if (!delta || !costs?.advantage) return costs;
    return { ...costs, advantage: Math.max(1, costs.advantage + delta) };
  }

  /** What the weapon and its ammo add to the Critical Injury roll of a crit they score. */
  static critRoll(item, ammo) {
    return int(flagsOf(item).critRollModifier) + int(ammo?.critRoll);
  }

  /**
   * What an actor's equipped items take off a fall.
   * @param {Actor} actor
   * @returns {{damage: number, strain: number, names: string[]}}
   */
  static fallReduction(actor) {
    const out = { damage: 0, strain: 0, names: [] };
    for (const it of actor?.items ?? []) {
      const r = equipped(it) ? flagsOf(it).fallReduction : null;
      if (!r) continue;
      const damage = Math.max(0, int(r.damage));
      const strain = Math.max(0, int(r.strain));
      if (!damage && !strain) continue;
      out.damage += damage;
      out.strain += strain;
      out.names.push(it.name);
    }
    return out;
  }

  /* -------------------------------------------- */
  /*  Talents and Critical Injuries               */
  /* -------------------------------------------- */

  /**
   * Talents an equipped, working item gives its owner (`flags.starwarsffg.grantsTalents` { name: ranks }: a Reflex Booster's
   * rank of Rapid Reaction). Added to the actor's talentList in ActorFFG, so talent automation reads them like owned ones.
   * @returns {{name: string, rank: number, item: Item}[]}
   */
  static grantedTalents(actor) {
    const out = [];
    for (const it of actor?.items ?? []) {
      const grants = flagsOf(it).grantsTalents;
      if (!grants || typeof grants !== "object" || !working(it)) continue;
      for (const [name, rank] of Object.entries(grants)) {
        if (name && int(rank) > 0) out.push({ name, rank: int(rank), item: it });
      }
    }
    // the Quick Draw option of Integrated Holsters
    out.push(...Holsters.grantedTalents(actor));
    return out;
  }

  /** Added to every Critical Injury roll the actor suffers: its own flag (a droid's Fragile +10, Volatile Power Core +50) and its equipped items'. */
  static incomingCritRoll(actor) {
    let total = int(flagsOf(actor).incomingCritRoll);
    for (const it of actor?.items ?? []) if (working(it)) total += int(flagsOf(it).incomingCritRoll);
    return total + fromEffects(actor, "incomingCritRoll");
  }

  /** What of that lowers the roll (as a positive amount), without what raises it: Precision Strike's chosen injury. */
  static incomingCritReduction(actor) {
    let total = Math.max(0, -int(flagsOf(actor).incomingCritRoll));
    for (const it of actor?.items ?? []) if (working(it)) total += Math.max(0, -int(flagsOf(it).incomingCritRoll));
    return total + Math.max(0, -fromEffects(actor, "incomingCritRoll"));
  }

  /** The change to the Critical rating of attacks against the actor (Cybernetic Frailty: -1, never below 1 in use). */
  static incomingCritRating(actor, { melee = true } = {}) {
    let total = int(flagsOf(actor).incomingCritRating);
    for (const it of actor?.items ?? []) if (working(it)) total += int(flagsOf(it).incomingCritRating);
    total += fromEffects(actor, "incomingCritRating");
    total += AnimalCompanion.critRating(actor);
    // Center of Being without its Supreme talent is for melee attacks (helpers/talent-veterans.js)
    if (!melee) for (const effect of actor?.effects ?? []) if (!effect.disabled && !effect.isSuppressed && flagsOf(effect).critMeleeOnly) total -= int(flagsOf(effect).incomingCritRating);
    return total;
  }

  /**
   * Massive: a ship's own rating (Sheet Options, written by the importer) and Reinforced Frame, a talent of whoever has it
   * as Signature Vehicle. Read as the attack is priced, so a refunded talent is gone at once.
   */
  static massive(vehicle) {
    if (vehicle?.type !== "vehicle") return 0;
    let total = Math.max(0, int(flagsOf(vehicle).config?.massive));
    for (const effect of vehicle.effects ?? []) {
      const uuid = flagsOf(effect).signatureVehicle?.actorUuid;
      const owner = uuid ? fromUuidSync(uuid, { strict: false }) : null;
      if (owner && talentRanks(owner, "Reinforced Frame") > 0) total += 1;
    }
    return total;
  }

  /**
   * The Critical rating an attack has against this target, 1 at least.
   * @param {number} crit          the weapon's own
   * @param {?Actor} target
   * @param {object} [attack]
   * @param {?string[]} [attack.options]  the talent options ticked for the roll: Exhaust Port ignores Massive
   */
  static critRatingAgainst(crit, target, { options = null, item = null } = {}) {
    if (!(crit > 0)) return 0;
    const massive = (options ?? []).includes("exhaustPort") ? 0 : this.massive(target);
    const melee = !item || /melee|brawl|lightsaber/i.test(String(item.system?.skill?.value ?? item.system?.skill ?? ""));
    return Math.max(1, crit + massive + this.incomingCritRating(target, { melee }) + GearRules.critAgainst(item, target));
  }

  /** More difficulty on Medicine checks to heal the actor (a cybernetic's Neural Static, +1 each). */
  static healDifficulty(actor) {
    let total = int(flagsOf(actor).healDifficulty);
    for (const it of actor?.items ?? []) if (working(it)) total += int(flagsOf(it).healDifficulty);
    return Math.max(0, total);
  }

  /* -------------------------------------------- */
  /*  The roll dialog: dice the rules add         */
  /* -------------------------------------------- */

  /** The skill keys an item's own Skill rows touch (a tool's skill, a cybernetic's), or a characteristic's skills. */
  static ownSkills(actor, item) {
    // a crafted tool's / implant's chosen skills (the Crafting Wizard's choices.js), dice or not
    const keys = new Set(Array.isArray(flagsOf(item).toolSkills) ? flagsOf(item).toolSkills : []);
    const skills = actor?.system?.skills ?? {};
    for (const row of Object.values(item?.system?.attributes ?? {})) {
      if (!row?.modtype) continue;
      if (String(row.modtype).startsWith("Skill") && row.mod) keys.add(row.mod);
      if ((row.modtype === "Characteristic" || characteristicDiceFields[row.modtype]) && row.mod) {
        for (const [key, skill] of Object.entries(skills)) if (skill?.characteristic === row.mod) keys.add(key);
      }
    }
    return keys;
  }

  /** The period a first-check entry's use is stamped with: this encounter, this session, or once ever. */
  static period(scope) {
    if (scope === "always" || scope === "next") return null;
    if (scope === "once") return "once";
    try {
      return TalentUses.period(scope === "session" ? "session" : "encounter");
    } catch (err) {
      return null;
    }
  }

  /**
   * The first-check entries that apply to this check. An entry (`flags.starwarsffg.firstCheck`, an array) on:
   *  - the weapon rolled ("weapon"): Ready to Rumble, Not Zeroed-In, Hard to Break In ...
   *  - an equipped item of the roller, for its "combat" checks, "any" check, the `skills` named, the `skillTypes`, or its
   *    "own" skills (the skills its rows touch): Rattles, Offensive, Struggling to Adapt, Field-Testing, Still Adapting ...
   *  - the roller itself (a droid's Warming Up, Slow Start, It's Alive!, Slow to Engage).
   * { id, scope: "encounter" | "session" | "once", when, skills?, skillTypes?, pool: { boost, setback, difficulty,
   *   upgradeDifficulty, downgradeDifficulty, triumph, advantage, threat }, label }
   */
  static firstChecks(actor, skillKey, rolled, chosen = null, { optional = false } = {}) {
    const skill = actor?.system?.skills?.[skillKey] ?? null;
    const type = String(skill?.type ?? "").toLowerCase();
    const combat = rolled?.type === "weapon" || type === "combat";
    const out = [];
    const consider = (owner, entries, host) => {
      if (!Array.isArray(entries)) return;
      for (const e of entries) {
        if (!e?.id || !e.pool) continue;
        // an optional entry (Fit for Duty, Overclock ...) is offered as a tick box, and counts only when ticked
        if (optional) { if (!e.optional) continue; }
        else if (e.optional && !chosen?.has?.(`${owner.id}.${e.id}`)) continue;
        const used = flagsOf(owner).firstCheckUsed?.[e.id];
        const period = this.period(e.scope);
        if (period && used === period) continue;
        const when = e.when ?? "any";
        let ok = false;
        if (when === "weapon") ok = host && rolled?.uuid && host.uuid === rolled.uuid;
        else if (when === "any") ok = true;
        else if (when === "combat") ok = combat;
        else if (when === "own") ok = host ? this.ownSkills(actor, host).has(skillKey) || (rolled?.uuid && host.uuid === rolled.uuid) : false;
        else if (when === "skills") {
          const names = (e.skills ?? []).map((n) => String(n).toLowerCase());
          const types = (e.skillTypes ?? []).map((n) => String(n).toLowerCase());
          ok = names.includes(String(skillKey ?? "").toLowerCase()) || types.includes(type);
        }
        if (ok) out.push({ owner, entry: e, period });
      }
    };
    consider(actor, flagsOf(actor).firstCheck, null);
    for (const it of actor?.items ?? []) {
      const list = [...(Array.isArray(flagsOf(it).firstCheck) ? flagsOf(it).firstCheck : []), ...(["weapon", "armour", "gear"].includes(it.type) ? GearRules.firstChecks(it) : [])];
      if (!list.length) continue;
      // a weapon's entries count when it is rolled; anything else's while it is equipped and working
      if (it.type === "weapon") consider(it, list.filter((e) => (e.when ?? "weapon") === "weapon"), it);
      if (working(it)) consider(it, list.filter((e) => (e.when ?? "weapon") !== "weapon" || it.type !== "weapon"), it);
    }
    return out;
  }

  /** The setback a weapon or a round has against small targets. */
  static smallTargetSetback(item) {
    return Math.max(0, int(flagsOf(item).config?.smallTargetSetback));
  }

  /** @returns {boolean} whether a target is silhouette 1 or smaller */
  static isSmall(target) {
    return Boolean(target?.actor) && silhouetteOf(target.actor, target) <= 1;
  }

  /** Whether a token is the target's "first" target for this roll: the user's first target on the scene. */
  static _target(token) {
    return Array.from(game.user?.targets ?? []).find((t) => t?.actor && t !== token && t.document?.parent?.id === canvas?.scene?.id) ?? null;
  }

  /**
   * Everything the rules add to a check: first checks, the roller's droid rules (no skill ranks, pain, the targets' boost),
   * a droid's social drag on its friends, and a weapon's situations. Returns dice and lines for the dialog.
   */
  static extras(actor, skillKey, rolled, chosen = null) {
    const out = { boost: 0, setback: 0, remsetback: 0, difficulty: 0, upgradeDifficulty: 0, downgradeDifficulty: 0, upgradeAbility: 0, triumph: 0, despair: 0, advantage: 0, threat: 0, success: 0, failure: 0, dark: 0, light: 0, proficiency: 0, challenge: 0, ability: 0, lines: [], first: [] };
    if (!actor) return out;
    const add = (pool, label) => {
      let any = false;
      for (const k of ["boost", "setback", "remsetback", "difficulty", "upgradeDifficulty", "downgradeDifficulty", "upgradeAbility", "triumph", "despair", "advantage", "threat", "success", "failure", "dark", "light", "proficiency", "challenge", "ability"]) {
        const v = int(pool?.[k]);
        if (v) { out[k] += v; any = true; }
      }
      if (any && label) out.lines.push(label);
    };
    const f = flagsOf(actor);
    const skill = actor.system?.skills?.[skillKey];
    const type = String(skill?.type ?? "").toLowerCase();

    for (const hit of [...this.firstChecks(actor, skillKey, rolled), ...this.firstChecks(actor, skillKey, rolled, chosen).filter((h) => h.entry.optional)]) {
      add(hit.entry.pool, hit.entry.label ?? hit.entry.id);
      out.first.push(hit);
    }

    // Specialized Hardware / Limited Programming: checks without skill ranks (a minion's group skills count as ranks)
    if (skill && (int(f.unskilledSetback) || int(f.unskilledUpgrade))) {
      const ranked = int(skill.rank) > 0 || Boolean(skill.groupskill);
      if (!ranked) add({ setback: f.unskilledSetback, upgradeDifficulty: f.unskilledUpgrade }, game.i18n.localize("SWFFG.ItemRules.Unskilled"));
    }
    // Pain-Averse: once hurt, upgrade every check for the rest of the encounter (wounds taken and a combat running)
    if (f.painAverse && int(actor.system?.stats?.wounds?.value) > 0 && game.combat?.started) add({ upgradeDifficulty: 1 }, game.i18n.localize("SWFFG.ItemRules.PainAverse"));

    const token = canvas?.ready ? RangeBands.tokenFor(actor) : null;
    // a droid's Mood-Killer (friendly Charm, Negotiation, Leadership in its presence) and Inarticulate (a chosen social skill, short range)
    if (token && type === "social") {
      const side = token.document?.disposition;
      for (const other of canvas.tokens?.placeables ?? []) {
        if (other === token || !other.actor || other.document?.disposition !== side || other.document?.hidden) continue;
        const of = flagsOf(other.actor);
        if (of.moodKiller && /^(charm|negotiation|leadership)$/i.test(String(skillKey ?? ""))) add({ threat: 1 }, game.i18n.format("SWFFG.ItemRules.MoodKiller", { name: other.name }));
        if (of.inarticulate && String(of.inarticulate).toLowerCase() === String(skillKey ?? "").toLowerCase()) {
          const band = RangeBands.measure(token, other).band;
          if (band === "engaged" || band === "short") add({ threat: 1 }, game.i18n.format("SWFFG.ItemRules.Inarticulate", { name: other.name }));
        }
      }
    }

    // a weapon's situations and the target's gear (Range Finder, Poor Balance, Armor-Only, Grappling Ropes, Momentum, Parabolic Arc, Glare)
    const target = token && (rolled?.type === "weapon" || type === "combat") ? this._target(token) : null;
    const band = target ? RangeBands.measure(token, target).band : null;
    // what gear, armour and weapons say in their text (helpers/gear-rules.js)
    GearRules.situation({ actor, skillKey, live: rolled?.type === "weapon" ? GearRules.live(rolled) : null, target, band, token }, add);
    // species traits and adversaries' abilities, the character's, those close by and the target's (helpers/traits.js)
    Traits.situation({ actor, skillKey, target, token }, add);
    if (rolled?.type === "weapon") {
      const live = rolled.uuid ? fromUuidSync(rolled.uuid, { strict: false }) ?? rolled : rolled;
      const ranged = !RangeBands.isMelee?.(live);
      const tActor = target?.actor ?? null;
      const test = (when) => {
        if (when === "longRange") return band === "long" || band === "extreme";
        if (when === "longRangeRanged") return ranged && (band === "long" || band === "extreme");
        if (when === "engaged") return token ? AttackModifiers.engagedEnemies(token).length > 0 : false;
        if (when === "vsNonVehicle") return Boolean(tActor) && tActor.type !== "vehicle";
        if (when === "vsGrappled") return Boolean(tActor) && Boolean(findStatusEffect(tActor, STATUS.immobilized));
        if (when === "cover") return Boolean(tActor) && Boolean(findStatusEffect(tActor, STATUS.cover) || findStatusEffect(tActor, CONCEALED));
        if (when === "afterMove") {
          const moved = token?.document?.getFlag?.("starwarsffg", "lastMoveRound");
          return Boolean(game.combat?.started) && Number.isFinite(Number(moved)) && Number(moved) === game.combat.round - 1;
        }
        return false;
      };
      const round = game.ffg?.SpecialAmmo?.loaded(live);
      for (const one of [live, round]) for (const s of flagsOf(one).attackSituations ?? []) if (test(s.when)) add(s.pool, `${one.name}: ${s.label ?? s.when}`);
      // the weapon's setback against small targets, or its loaded round's where that is more. Through game.ffg: special ammo
      // imports this file. The size of a target needs no token of the shooter's, unlike the ranges above
      const aimed = target ?? this._target(null);
      if (aimed?.actor !== actor && this.isSmall(aimed)) {
        const source = [round, live].filter(Boolean)
          .reduce((best, one) => (this.smallTargetSetback(one) > this.smallTargetSetback(best) ? one : best));
        const count = this.smallTargetSetback(source);
        if (count) add({ setback: count }, game.i18n.format("SWFFG.ItemRules.SmallTarget", { item: source.name, count, name: aimed.name }));
      }
      // Defective Self-Preservation Routines: a boost on combat checks against the droid
      if (tActor && int(flagsOf(tActor).incomingBoost)) add({ boost: flagsOf(tActor).incomingBoost }, game.i18n.format("SWFFG.ItemRules.IncomingBoost", { name: target.name }));
      for (const it of tActor?.items ?? []) {
        if (!working(it)) continue;
        for (const s of flagsOf(it).incomingAttackSituations ?? []) if (test(s.when)) add(s.pool, `${it.name}: ${s.label ?? s.when}`);
      }
    }
    return out;
  }

  /** The rolled weapon's modes. */
  static modesOf(app) {
    const item = app?.roll?.item;
    if (!item || !["weapon", "shipweapon"].includes(item.type)) return [];
    const live = item.uuid ? fromUuidSync(item.uuid, { strict: false }) ?? item : item;
    return [...(Array.isArray(flagsOf(live).weaponModes) ? flagsOf(live).weaponModes.filter((m) => m?.id) : []), ...GearRules.modes(live)];
  }

  static _mode(app) {
    return app?._itemRulesMode ? this.modesOf(app).find((m) => m.id === app._itemRulesMode) ?? null : null;
  }

  static _modeNote(mode) {
    if (!mode) return "";
    const parts = [];
    if (int(mode.damage)) parts.push(game.i18n.format("SWFFG.ItemRules.ModeDamage", { n: int(mode.damage) > 0 ? `+${int(mode.damage)}` : String(int(mode.damage)) }));
    for (const q of mode.qualities ?? []) parts.push(q.rank ? `${q.name} ${q.rank}` : q.name);
    if (mode.selfDamage) parts.push(game.i18n.localize("SWFFG.ItemRules.ModeSelfDamage"));
    if (mode.note) parts.push(mode.note);
    return parts.length ? ` <span class="ffg-item-rules-mode-note">${escapeHTML(parts.join(", "))}</span>` : "";
  }

  /** The chosen mode's damage and qualities, laid over the attack's boosts (roll-builder, as TalentOptions.withBoosts). */
  static async withMode(app, boosts) {
    // Cat Claws count as a mode of a bare-handed attack
    const mode = this._mode(app) ?? GearRules.claws(app?.roll?.data?.document, app?.roll?.item);
    if (!mode) return boosts;
    const out = boosts ? foundry.utils.deepClone(boosts) : { damage: 0, crit: 0, qualities: [], note: "" };
    out.damage = int(out.damage) + int(mode.damage);
    out.crit = int(out.crit) + int(mode.crit);
    out.qualities = [...(out.qualities ?? []), ...(mode.qualities ?? []).map((q) => ({ name: q.name, rank: int(q.rank), description: q.description ?? "", img: null }))];
    out.note = [out.note, mode.label].filter(Boolean).join(", ");
    return out.damage || out.crit || out.qualities.length ? out : boosts;
  }

  /** Lay the rules' dice over the dialog's pool, on a copy (RollBuilderFFG#_effectivePool). */
  static layer(builder, pool) {
    try {
      const actor = builder?.roll?.data?.document;
      if (!(actor instanceof Actor)) return pool;
      const skillKey = builder._rolledSkillKey?.(actor.system?.skills ?? {}) ?? null;
      const ex = this.extras(actor, skillKey, builder.roll?.item ?? null, builder._itemRulesOptional ?? null);
      const corrupted = GearRules.forceDark(actor, pool);
      if (corrupted) {
        ex.dark += 1;
        ex.lines.push(corrupted);
      }
      if (!ex.lines.length) return pool;
      const copy = new DicePoolFFG(pool);
      copy.source = pool.source;
      copy.boost += ex.boost;
      copy.setback = Math.max(0, copy.setback + ex.setback - ex.remsetback);
      copy.difficulty = Math.max(0, copy.difficulty + ex.difficulty);
      copy.success = int(copy.success) + ex.success;
      for (const k of ["dark", "light", "failure", "proficiency", "challenge", "ability"]) if (ex[k]) copy[k] = int(copy[k]) + ex[k];
      copy.advantage += ex.advantage;
      copy.threat += ex.threat;
      copy.triumph += ex.triumph;
      copy.despair += ex.despair;
      if (ex.upgradeDifficulty) copy.upgradeDifficulty(ex.upgradeDifficulty);
      if (ex.upgradeAbility) copy.upgrade(ex.upgradeAbility);
      for (let i = 0; i < ex.downgradeDifficulty && copy.challenge > 0; i++) { copy.challenge -= 1; copy.difficulty += 1; }
      layered.set(copy, ex);
      return copy;
    } catch (err) {
      CONFIG.logger?.warn?.("Item rules: could not lay the dice on", err);
      return pool;
    }
  }

  /** What {@link layer} added to a pool, for the dialog's notice. */
  static appliedTo(pool) {
    return (pool && layered.get(pool)) ?? null;
  }

  /** What a check leaves on the next one, and which item does it: without it the status seems to come from nowhere. */
  static _nextLine(hit, actor) {
    return game.i18n.format("SWFFG.ItemRules.Next", { name: actor.name, item: hit.owner.name, rule: hit.entry.label ?? hit.entry.id, count: int(hit.entry.nextAmount) || 1, effect: statusLabel(NEXT_CHECK[hit.entry.next]) });
  }

  /** The dialog's notice: one line per rule that added dice. */
  static decorateRollBuilder(app, html) {
    const root = html?.[0] ?? html;
    if (!root?.querySelector) return;
    root.querySelector(".ffg-item-rules")?.remove();
    const actor = app?.roll?.data?.document;
    const skillKey = actor instanceof Actor ? app._rolledSkillKey?.(actor.system?.skills ?? {}) ?? null : null;
    // optional entries: once ticked, they count (Fit for Duty, Back in Action, Overclock, Enviro-Tuned ...)
    const offers = actor instanceof Actor ? this.firstChecks(actor, skillKey, app.roll?.item ?? null, null, { optional: true }) : [];
    const ex = this.appliedTo(app._effectivePool?.());
    // a weapon's modes (Secondary Mode, Beam Mode, Shaped Charge, Rapid Heating): `flags.starwarsffg.weaponModes`
    const modes = this.modesOf(app);
    // what the check leaves on the next one (Lost in Thought), said before it is rolled
    const nexts = (actor instanceof Actor ? this.firstChecks(actor, skillKey, app.roll?.item ?? null) : []).filter((hit) => hit.entry.next).map((hit) => this._nextLine(hit, actor));
    if (!ex?.lines?.length && !offers.length && !modes.length && !nexts.length) return;
    app._itemRulesOptional ??= new Set();
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-item-rules";
    const ticks = offers.map((h) => {
      const key = `${h.owner.id}.${h.entry.id}`;
      const cost = int(h.entry.strain) ? ` (${game.i18n.format("SWFFG.ItemRules.StrainCost", { n: int(h.entry.strain) })})` : "";
      return `<label class="ffg-item-rules-option"><input type="checkbox" data-key="${escapeHTML(key)}" ${app._itemRulesOptional.has(key) ? "checked" : ""}/> ${escapeHTML(`${h.entry.label ?? h.entry.id} (${h.owner.name})${cost}`)}</label>`;
    }).join("");
    const shown = [...(ex?.lines ?? []).filter((l) => !offers.some((h) => app._itemRulesOptional.has(`${h.owner.id}.${h.entry.id}`) && l === (h.entry.label ?? h.entry.id))), ...nexts];
    const modeRow = modes.length
      ? `<div class="ffg-item-rules-mode"><label>${escapeHTML(game.i18n.localize("SWFFG.ItemRules.Mode"))}</label> <select data-mode><option value="">${escapeHTML(game.i18n.localize("SWFFG.ItemRules.ModeStandard"))}</option>${modes.map((m) => `<option value="${escapeHTML(m.id)}" ${app._itemRulesMode === m.id ? "selected" : ""}>${escapeHTML(m.label)}</option>`).join("")}</select>${this._modeNote(this._mode(app))}</div>`
      : "";
    panel.innerHTML = modeRow + ticks + shown.map((l) => `<div class="ffg-quality-line"><i class="fa-solid fa-gear"></i><span>${escapeHTML(l)}</span></div>`).join("");
    panel.querySelector("select[data-mode]")?.addEventListener("change", (event) => {
      app._itemRulesMode = event.currentTarget.value || null;
      this.decorateRollBuilder(app, html);
    });
    panel.querySelectorAll("input[data-key]").forEach((input) => input.addEventListener("change", (event) => {
      const key = event.currentTarget.dataset.key;
      if (event.currentTarget.checked) app._itemRulesOptional.add(key);
      else app._itemRulesOptional.delete(key);
      app._updatePreview?.(html);
    }));
    const anchor = root.querySelector(".ffg-quality-panel, .roll-dialog .dice-pool, .dice-pool") ?? root.querySelector("form") ?? root.firstElementChild;
    anchor?.before?.(panel);
  }

  /* -------------------------------------------- */
  /*  After the roll                              */
  /* -------------------------------------------- */

  /** Strain on an actor (wounds for those that take strain that way), through the GM where needed. */
  static async strain(actor, amount) {
    if (!actor || !amount) return false;
    const track = strainTrack(actor, true);
    if (!track) return false;
    return applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: amount, floor: true });
  }

  static async _say(actor, message, lines) {
    if (lines.length) await ChatMessage.create({ speaker: message?.speaker ?? ChatMessage.getSpeaker({ actor }), whisper: message?.whisper?.map((user) => user?.id ?? user) ?? [], content: `<div class="ffg-item-rules-card">${lines.map((l) => `<p>${escapeHTML(l)}</p>`).join("")}</div>` });
  }

  /**
   * The roll is made: first checks used up, and the weapon's rules on its wielder (Jarring's miss, Hot Grip's repeat firing,
   * Back-Blast on everyone engaged).
   */
  static async afterRoll(builder, message, roll) {
    const actor = builder?.roll?.data?.document;
    if (!(actor instanceof Actor)) return;
    const skillKey = builder._rolledSkillKey?.(actor.system?.skills ?? {}) ?? null;
    const rolled = builder.roll?.item ?? null;
    // the entries the check used, stamped with their period on whoever holds them
    const used = [...this.firstChecks(actor, skillKey, rolled), ...this.firstChecks(actor, skillKey, rolled, builder._itemRulesOptional ?? null).filter((h) => h.entry.optional)];
    const lines = [];
    for (const hit of used) {
      // Finicky / Overclock: strain for using it; Lost in Thought: the next check is harder
      if (int(hit.entry.strain)) await this.strain(actor, int(hit.entry.strain));
      if (hit.entry.next) await applyToTargetActor(actor, { type: "next-check", kind: hit.entry.next, amount: int(hit.entry.nextAmount) || 1 });
      if (hit.entry.next) lines.push(this._nextLine(hit, actor));
    }
    const say = () => this._say(actor, message, lines);
    for (const hit of used) {
      if (!hit.owner?.isOwner) continue;
      if (!hit.period && hit.entry.scope !== "next") continue;
      if (hit.entry.scope === "next") {
        const left = [...(flagsOf(hit.owner).firstCheck ?? [])];
        const at = left.findIndex((e) => e.id === hit.entry.id);
        if (at < 0) continue;
        left.splice(at, 1);
        await hit.owner.update({ "flags.starwarsffg.firstCheck": left });
      } else await hit.owner.update({ [`flags.starwarsffg.firstCheckUsed.${hit.entry.id}`]: hit.period });
    }
    lines.push(...(await Traits.afterRoll(actor, skillKey)));
    if (rolled?.type !== "weapon") return void (await say());
    const weapon = rolled.uuid ? await fromUuid(rolled.uuid) : null;
    const mode = this._mode(builder);
    if (mode?.selfDamage && weapon) await ItemDamage.damage(weapon, int(mode.selfDamage));
    lines.push(...(await GearRules.modeUsed(actor, weapon, mode)));
    const rules = flagsOf(weapon ?? rolled).damageRules ?? {};
    if (rules.jarring) await CheckOutcome.settle(message, "jarring", { actorUuid: actor.uuid, weapon: weapon?.name ?? rolled.name });
    const combat = game.combat?.started ? game.combat : null;
    if (rules.hotGrip && combat && weapon?.isOwner) {
      const last = flagsOf(weapon).lastFired;
      if (last?.combat === combat.id && combat.round - int(last.round) <= 1) {
        await this.strain(actor, 1);
        lines.push(game.i18n.format("SWFFG.ItemRules.HotGrip", { name: actor.name, item: weapon.name }));
      }
      await weapon.update({ "flags.starwarsffg.lastFired": { combat: combat.id, round: combat.round } });
    }
    if (rules.backBlast && canvas?.ready) {
      const token = RangeBands.tokenFor(actor);
      const near = token ? (canvas.tokens?.placeables ?? []).filter((t) => t !== token && t.actor && !t.document?.hidden && RangeBands.measure(token, t).band === "engaged") : [];
      for (const t of near) await this.strain(t.actor, 1);
      if (near.length) lines.push(game.i18n.format("SWFFG.ItemRules.BackBlast", { item: weapon?.name ?? rolled.name, names: near.map((t) => t.name).join(", ") }));
    }
    await say();
  }

  /* -------------------------------------------- */
  /*  Spend Results: what the items let the GM do */
  /* -------------------------------------------- */

  /**
   * The roll's sources of item spends: the attack's weapon and loaded ammo ("weapon"), the roller's equipped items
   * ("any" check, "combat" checks, checks with their "own" skills), and the roller itself (a droid's directives).
   * An entry (`flags.starwarsffg.threatOptions`, an array): { id, label, desc, costs: { threat, despair, advantage },
   * when, automation: { type: "ir-...", ... }, session?: true (once a session) }.
   */
  static _spendSources(message, roller, attack) {
    const out = [];
    const skillKey = message?.flags?.starwarsffg?.check?.skill ?? null;
    const skill = roller?.system?.skills?.[skillKey];
    const combat = Boolean(attack) || String(skill?.type ?? "").toLowerCase() === "combat";
    const weaponUuid = message?.rolls?.[0]?.data?.flags?.starwarsffg?.uuid ?? message?.rolls?.[0]?.data?.flags?.starwarsffg?.ffgUuid ?? null;
    const weapon = weaponUuid ? fromUuidSync(weaponUuid, { strict: false }) : null;
    const push = (host, entries, kind) => {
      for (const e of Array.isArray(entries) ? entries : []) {
        if (!e?.id || !e.costs) continue;
        const when = e.when ?? (kind === "weapon" ? "weapon" : "any");
        let ok = false;
        if (when === "weapon") ok = kind === "weapon";
        else if (when === "any") ok = true;
        else if (when === "combat") ok = combat;
        else if (when === "own") ok = host instanceof Item && (this.ownSkills(roller, host).has(skillKey) || host.uuid === weaponUuid);
        else if (when === "brawl") ok = kind === "weapon" && /brawl/i.test(String(skillKey ?? attack?.item?.system?.skill?.value ?? ""));
        if (ok) out.push({ host, entry: e, kind });
      }
    };
    if (weapon instanceof Item) push(weapon, flagsOf(weapon).threatOptions, "weapon");
    else if (attack?.item) push(attack.item, flagsOf(attack.item).threatOptions, "weapon");
    if (attack?.ammo?.threatOptions) push(weapon ?? attack.item, attack.ammo.threatOptions, "weapon");
    for (const it of roller?.items ?? []) {
      if (it === weapon || !(working(it) || carriedGear(it))) continue;
      push(it, flagsOf(it).threatOptions, "worn");
    }
    if (roller) push(roller, flagsOf(roller).threatOptions, "actor");
    return out;
  }

  /** Spend Results options for the items' rules on this roll (group "item"). */
  static spendOptions(message, { roller = null, attack = null } = {}) {
    const out = [];
    for (const { host, entry, kind } of this._spendSources(message, roller, attack)) {
      if (entry.session) {
        const stamp = this.period("session");
        if (stamp && flagsOf(host).threatUsed?.[entry.id] === stamp) continue;
      }
      out.push({
        id: `ir-${host.id ?? "x"}-${entry.id}`,
        group: "item",
        title: `${entry.label ?? entry.id} (${host.name})`,
        description: entry.desc ?? "",
        costs: { ...entry.costs },
        target: null,
        limit: entry.limit ?? null,
        automation: { ...(entry.automation ?? { type: "ir-note" }), hostUuid: host.uuid, entryId: entry.id, session: Boolean(entry.session), source: kind },
      });
    }
    // those written only in an item's text
    out.push(...GearRules.spendOptions(message, { roller, attack }));
    return out;
  }

  /** Damage dealt straight to characters (soak applies), through the GM where needed. */
  static async _damage(actor, amount) {
    const soak = int(actor?.system?.stats?.soak?.value);
    const applied = Math.max(0, amount - soak);
    if (applied) await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: applied, floor: true });
    return applied;
  }

  /** The characters engaged with a token. */
  static _engaged(token) {
    if (!token || !canvas?.ready) return [];
    return (canvas.tokens?.placeables ?? []).filter((t) => t !== token && t.actor && !t.document?.hidden && RangeBands.measure(token, t).band === "engaged");
  }

  /** Carry out an item spend. */
  static async automate(message, automation, target, roller, rollerToken) {
    const host = automation.hostUuid ? await fromUuid(automation.hostUuid) : null;
    const name = host?.name ?? "?";
    const holder = host instanceof Item ? host.parent : host instanceof Actor ? host : roller;
    const token = rollerToken ?? (holder ? RangeBands.tokenFor(holder) : null);
    const lines = [];
    const damageHost = async (steps) => {
      if (!(host instanceof Item) || !ItemDamage) return;
      const r = await ItemDamage.damage(host, steps, { card: false });
      if (r) lines.push(...r.lines);
    };
    const t = automation.type;
    if (t === "ir-strainSelf" && holder) {
      await this.strain(holder, int(automation.amount) || 1);
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Strain", { name: holder.name, n: int(automation.amount) || 1 }));
    }
    if (t === "ir-woundsSelf" && holder) {
      await applyToTargetActor(holder, { type: "damage", path: "system.stats.wounds.value", delta: int(automation.amount), floor: true });
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Wounds", { name: holder.name, n: int(automation.amount) }));
    }
    if (t === "ir-stunStrain" && holder) {
      // Overcharged: strain equal to the weapon's Stun rating, at least 3
      const stun = (host?.system?.itemmodifier ?? []).filter((q) => /^stun\b/i.test(String(q?.name ?? "")) && !/setting|damage/i.test(String(q?.name))).reduce((a, q) => a + (Number(q?.system?.rank) || 1), 0);
      const amount = Math.max(3, stun);
      await this.strain(holder, amount);
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Strain", { name: holder.name, n: amount }));
    }
    if (t === "ir-prone" && holder) {
      await applyToTargetActor(holder, { type: "status", status: { statusId: STATUS.prone } });
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Prone", { name: holder.name }));
    }
    if (t === "ir-nextCheck" && holder) {
      await applyToTargetActor(holder, { type: "next-check", kind: automation.kind ?? "setback", amount: int(automation.amount) || 1 });
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Next", { name: holder.name }));
    }
    if (t === "ir-outOfAmmo" && host instanceof Item && (await (await import("../integrations/special-ammo.js")).default.runDry(host, message?.rolls?.[0]?.specialAmmo?.ammoId ?? null))) {
      lines.push(game.i18n.format("SWFFG.Spend.Summary.OutOfAmmo", { weapon: name }));
    }
    if (t === "ir-drop" && host instanceof Item && host.isOwner) {
      // Grip Failure, Bad Connectors: it comes off (unequipped) and has to be picked up
      await host.update({ "system.equippable.equipped": false });
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Dropped", { item: name }));
    }
    if (t === "ir-destroy" && host instanceof Item && host.isOwner) {
      // Brittle talisman, Volatile potion: one is lost
      const qty = int(host.system?.quantity?.value);
      if (qty > 1) await host.update({ "system.quantity.value": qty - 1 });
      else await host.delete();
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Destroyed", { item: name }));
    }
    // area harm: the holder and/or everyone engaged, or within short range
    const near = automation.area === "short"
      ? (canvas?.ready && token ? (canvas.tokens?.placeables ?? []).filter((o) => o !== token && o.actor && !o.document?.hidden && ["engaged", "short"].includes(RangeBands.measure(token, o).band)) : [])
      : this._engaged(token);
    const victims = [...(automation.self && holder ? [{ actor: holder, name: holder.name }] : []), ...(automation.area ? near.map((o) => ({ actor: o.actor, name: o.name })) : [])];
    if (int(automation.strain) && victims.length) {
      for (const v of victims) await this.strain(v.actor, int(automation.strain));
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.AreaStrain", { names: victims.map((v) => v.name).join(", "), n: int(automation.strain) }));
    }
    if (int(automation.wounds) && victims.length) {
      for (const v of victims) await applyToTargetActor(v.actor, { type: "damage", path: "system.stats.wounds.value", delta: int(automation.wounds), floor: true });
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.AreaWounds", { names: victims.map((v) => v.name).join(", "), n: int(automation.wounds) }));
    }
    if (int(automation.damage) && victims.length) {
      const dealt = [];
      for (const v of victims) dealt.push(`${v.name} ${await this._damage(v.actor, int(automation.damage))}`);
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.AreaDamage", { n: int(automation.damage), list: dealt.join(", ") }));
    }
    if (automation.crit && victims.length) {
      lines.push(game.i18n.format("SWFFG.ItemRules.Spend.Crits", { names: victims.map((v) => v.name).join(", ") }));
      try {
        const { ApplyCrit } = await import("./apply-crit.js");
        for (const v of victims) await ApplyCrit.openRoller(v.actor, { bonus: int(automation.critBonus) });
      } catch (err) {
        CONFIG.logger?.warn?.("Item rules: could not open the Critical roller", err);
      }
    }
    if (int(automation.itemSteps)) await damageHost(int(automation.itemSteps));
    if (automation.session && host?.isOwner) await host.update({ [`flags.starwarsffg.threatUsed.${automation.entryId}`]: this.period("session") });
    if (t === "ir-damageDown") return { summary: game.i18n.format("SWFFG.ItemRules.Spend.DamageDown", { item: name }), damageDown: 1 };
    if (t === "ir-note" && !lines.length) return { summary: null };
    return { summary: lines.join(" ") || null };
  }

  /* -------------------------------------------- */
  /*  Damage and Critical Injuries dealt          */
  /* -------------------------------------------- */

  /** A weapon's damage rules, from the attack card (its live item when there is one, else the card's copy). */
  static damageRulesOf(message, itemData) {
    const uuid = itemData?.flags?.starwarsffg?.uuid ?? message?.rolls?.[0]?.data?.flags?.starwarsffg?.uuid ?? null;
    const live = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    return { rules: flagsOf(live ?? itemData).damageRules ?? {}, weapon: live ?? null };
  }

  /** Numbing Feedback: the wielder suffers 2 strain when a Critical Injury is scored with the weapon (once a card). */
  static async numbingFeedback(message) {
    const { rules, weapon } = this.damageRulesOf(message, message?.rolls?.[0]?.data);
    if (!rules.numbing || message?.getFlag?.("starwarsffg", "numbingPaid")) return;
    const wielder = weapon?.parent instanceof Actor ? weapon.parent : null;
    if (!wielder) return;
    await this.strain(wielder, 2);
    if (message.isOwner) await message.setFlag("starwarsffg", "numbingPaid", true);
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: wielder }), content: `<div class="ffg-item-rules-card"><p>${escapeHTML(game.i18n.format("SWFFG.ItemRules.Numbing", { name: wielder.name, item: weapon.name }))}</p></div>` });
  }

  /** Trainer's Mark: once a session, strain damage dealt with the weapon gives its wielder back strain (a rank each). */
  static async trainersMark(message, itemData) {
    const { rules, weapon } = this.damageRulesOf(message, itemData);
    const ranks = int(rules.trainersMark);
    const wielder = weapon?.parent instanceof Actor ? weapon.parent : null;
    if (!ranks || !wielder || !weapon?.isOwner) return null;
    const stamp = this.period("session");
    if (stamp && flagsOf(weapon).trainersMarkUsed === stamp) return null;
    await applyToTargetActor(wielder, { type: "damage", path: "system.stats.strain.value", delta: -ranks, floor: true });
    await weapon.update({ "flags.starwarsffg.trainersMarkUsed": stamp });
    return game.i18n.format("SWFFG.ItemRules.TrainersMark", { name: wielder.name, n: ranks, item: weapon.name });
  }

  /** Momentum's "the turn after a move maneuver": a token that moves on its own turn records the round. */
  static register() {
    // Jarring: strain on a miss
    CheckOutcome.define("jarring", async ({ actorUuid, weapon }, { message, ffg }) => {
      const actor = await fromUuid(actorUuid);
      // net already: a Triumph's success and a Despair's failure are counted in it
      if (!actor || int(ffg.success) > 0) return;
      await this.strain(actor, 1);
      await this._say(actor, message, [game.i18n.format("SWFFG.ItemRules.Jarring", { name: actor.name, item: weapon })]);
    });
    Hooks.on("updateToken", (doc, change, _options, userId) => {
      if (userId !== game.user.id || (!("x" in change) && !("y" in change))) return;
      const combat = game.combat?.started ? game.combat : null;
      if (!combat || currentCombatant(combat)?.tokenId !== doc.id) return;
      if (doc.getFlag("starwarsffg", "lastMoveRound") !== combat.round) doc.setFlag("starwarsffg", "lastMoveRound", combat.round).catch(() => null);
    });
  }
}

/** Pools the dialog laid the rules on, and what they added. */
const layered = new WeakMap();
