/**
 * Talent Automation for the Executioner and Hermit folios (reSpecialized beta, December 2026; same toggle as
 * helpers/talent-automation.js). Talents are found by name; Character Pilot keys "se-...", markers "talent-se-...".
 *
 *   Executioner
 *   Marked for Death (Improved)  the roll dialog of whoever is marked: a tick box, 1 strain of the character's for a failure.
 *                         Or beforehand, in the Pilot: it waits for the target's next check
 *   Relentless Focus      Pilot: once per session, a Destiny Point; immobilized and staggered end and cannot come back until
 *                         the character's next turn ends (`forceImmune`, helpers/force-effects.js)
 *   Sudden Death          Pilot: once per session, one foe targeted, a Hard Vigilance check; a success hits it with an equipped
 *                         weapon: a melee one within short range, or a ranged one that reaches it
 *   Hermit
 *   Animal Companion      Pilot: who it is (helpers/animal-companion.js). A check to heal it is upgraded once by itself
 *                         (Medicine, helpers/medicine.js too), any other check at it has a tick box. Improved: the Critical rating of attacks at it is 1
 *                         higher. Supreme: 2 more defense within medium range of the character
 *   Animal Handler        Pilot: a maneuver, once per round, strain up to its ranks; the next check of a friendly creature is
 *                         upgraded as often. Improved: 1 more strain for an incidental, a use of its own. Supreme: the first
 *                         use each round heals the creature 2 strain. Short / medium / long range
 *   Empowered Companion   Pilot: once per session, a Destiny Point; until the character's next turn ends the companions have a
 *                         copy of every effect in play a Force power, talent or ability has on the character, later ones too
 *   Nature's Fury         Pilot: once per encounter, a Hard Survival check; for as many rounds as successes, whoever starts a
 *                         turn engaged with the character, or comes to be, suffers the Force rating in wounds, once a round
 *   Soothing Tone         Pilot: once per encounter, an Average Knowledge check; the beast ridden (or targeted) recovers strain
 *   Cloaked in the Force commits dice, so it is in helpers/force-talents.js; its tick box for Force power checks is here.
 *
 * Empowered Companion's copies and Nature's Fury's wounds are the active GM's. Tokens are moved by hand.
 */
import AnimalCompanion, { COMPANION } from "./animal-companion.js";
import RangeBands from "./range-bands.js";
import Medicine from "./medicine.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentUses from "./talent-uses.js";
import { equippedWeapons, hitWith, pickWeapon } from "./talent-reactions.js";
import { askChoices, askCount, chargeStrain, encounterLifetime, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { forceRating, mark, oneTarget, recover, rollTalentCheck, skillChanges, warnBand } from "./talent-tactics.js";
import { ridden } from "./talent-upgrades.js";
import { harm, holding, targetOf } from "./force-effects.js";
import { activeCombat, atTurnStart, currentCombatant, turnKey } from "./combat-turns.js";
import { MARKER, STATUS, strainTrack } from "./status-effects.js";
import { applyToTargetActor } from "./gm-bridge.js";

const EMPOWERED = "Empowered Companion";
const FOCUS = "Relentless Focus";
const FURY = "Nature's Fury";
const HANDLER = "Animal Handler";
const MARKED = "Marked for Death";
const SUDDEN = "Sudden Death";
const TONE = "Soothing Tone";
const CLOAKED = "Cloaked in the Force";
const improved = (talent) => `${talent} (Improved)`;
const supreme = (talent) => `${talent} (Supreme)`;

/** The markers' `tool` keys. Marked for Death's own is force-talents.js'. */
export const SEMARK = Object.freeze({
  empowered: "talent-se-empowered",
  copy: "talent-se-copy",
  focus: "talent-se-relentless-focus",
  fury: "talent-se-natures-fury",
  faltering: "talent-se-faltering",
});
const MARKED_TOOL = "talent-tf-marked";

const MELEE = ["melee", "brawl", "lightsaber"];
const RANGED = ["rangedlight", "rangedheavy", "gunnery"];
const BANDS = ["engaged", "short", "medium", "long", "extreme"];
/** What belongs to the one effect a copy is made of: its dice, its lifetime, the items it is about. */
const OWN_FLAGS = ["tool", "dice", "forcePower", "forceSustain", "forceFx", "forceTick", "forceItem", "forceQuality", "forceMended", "forceCrits", "forceEnds", "forceWith", "forceUsed", "expiry", "talentEncounter", "talentSession", "duration"];
/** Flags that do nothing by themselves. */
const LABELS = ["stacks", "baseName", "signatureFx"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentSeeker.${key}`, data) : game.i18n.localize(`SWFFG.TalentSeeker.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const flagsOf = (effect) => effect?.flags?.starwarsffg ?? {};
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
const nameOf = (actor) => tokenOf(actor)?.name ?? actor?.token?.name ?? actor?.name ?? "";
const say = (actor, line, icon) => postLines([line], { speaker: speakerOf(actor), icon });
const textOf = (actor, name) => (actor?.talentList ?? []).find((talent) => slug(talent?.name) === slug(name))?.description ?? "";

export default class TalentSeeker {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("se-");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => has(actor, talent) && out.push({ key: `se-${key}`, talent, label: talent, icon: `fa-solid fa-${icon}`, tooltip: t(`Pilot.${key}`), ...extra });
    entry("marked", improved(MARKED), "crosshairs");
    entry("relentlessFocus", FOCUS, "bullseye", { used: used(actor, FOCUS, "session"), active: !!marker(actor, SEMARK.focus) });
    entry("suddenDeath", SUDDEN, "skull", { used: used(actor, SUDDEN, "session") });
    const companions = AnimalCompanion.list(actor);
    entry("companion", COMPANION, "paw", { label: t("Pilot.CompanionLabel", { names: companions.map(nameOf).join(", ") || t("Pilot.NoCompanion") }) });
    entry("animalHandler", HANDLER, "horse-head", { maneuver: true, used: used(actor, HANDLER, "round") });
    if (has(actor, HANDLER)) entry("animalHandlerQuick", improved(HANDLER), "horse-head", { used: used(actor, improved(HANDLER), "round") });
    entry("empoweredCompanion", EMPOWERED, "link", { used: used(actor, EMPOWERED, "session"), active: !!marker(actor, SEMARK.empowered) });
    entry("naturesFury", FURY, "cloud-bolt", { action: true, used: used(actor, FURY, "encounter"), active: !!marker(actor, SEMARK.fury) });
    entry("soothingTone", TONE, "music", { action: true, used: used(actor, TONE, "encounter") });
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    switch (String(fullKey).replace(/^se-/, "")) {
      case "marked":
        return this._falter(actor);
      case "relentlessFocus":
        return this._focus(actor);
      case "suddenDeath":
        return this._suddenDeath(actor, fullKey);
      case "companion":
        return this._chooseCompanions(actor);
      case "animalHandler":
        return this._handle(actor, false, pilot);
      case "animalHandlerQuick":
        return this._handle(actor, true, pilot);
      case "empoweredCompanion":
        return this._empower(actor);
      case "naturesFury":
        if (!activeCombat()?.started) return ui.notifications.warn(t("Errors.NoTurns"));
        if (!(await mayUse(actor, FURY, "encounter"))) return;
        return rollTalentCheck(actor, { key: fullKey, talent: FURY, skills: ["Survival"], difficulty: 3, period: "encounter", pilot });
      case "soothingTone":
        return this._soothe(actor, fullKey, pilot);
    }
    return null;
  }

  /** The Apply button of a talent's check (talent-actions.js). */
  static async apply(_message, actor, flag, ffg) {
    const net = nat(ffg?.success);
    if (!net) return null;
    switch (flag.key) {
      case "se-suddenDeath":
        return this._strike(actor, flag);
      case "se-naturesFury": {
        if (!activeCombat()?.started) return void ui.notifications.warn(t("Errors.NoTurns")) ?? null;
        await mark(actor, { key: SEMARK.fury, name: t("Marker.Fury", { count: forceRating(actor) }), img: "icons/svg/lightning.svg", flags: { naturesFury: true }, life: { untilEndOfNextTurn: true, turnOf: actor.uuid, extraTurns: net - 1 } });
        return { lines: [t("Done.Fury", { name: nameOf(actor), rounds: net, count: forceRating(actor) })] };
      }
      case "se-soothingTone": {
        const beast = await fromUuid(flag.beastUuid ?? "").catch(() => null);
        if (!beast) return void ui.notifications.warn(t("Errors.NoBeast")) ?? null;
        const track = strainTrack(beast, false) === "strain" ? "strain" : "wounds";
        const count = await recover(beast, track, net);
        return { lines: [t(track === "strain" ? "Done.Soothed" : "Done.SoothedWounds", { name: nameOf(actor), beast: nameOf(beast), count })] };
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Executioner                                 */
  /* -------------------------------------------- */

  /** Whom an actor's Marked for Death is on. @returns {Actor[]} */
  static _quarries(actor) {
    const marked = (foe) => (foe?.effects ?? []).some((effect) => !effect.disabled && flagsOf(effect).tool === MARKED_TOOL && flagsOf(effect).forceFx?.user === actor.uuid);
    const last = fromUuidSync(actor.flags?.starwarsffg?.markedForDeath ?? "", { strict: false });
    return [...new Set([last, ...(canvas?.tokens?.placeables ?? []).map((token) => token.actor)])].filter((foe) => foe instanceof Actor && marked(foe));
  }

  static _falterKey(actor) {
    return `${SEMARK.faltering}-${slug(actor.id)}`;
  }

  /** Marked for Death (Improved) before the check: it waits on the target. */
  static async _falter(actor) {
    const [foe] = this._quarries(actor);
    if (!foe) return ui.notifications.warn(t("Errors.NobodyMarked", { name: nameOf(actor) }));
    const key = this._falterKey(actor);
    if (marker(foe, key)) return ui.notifications.warn(t("Errors.AlreadyFaltering", { name: nameOf(foe) }));
    await chargeStrain(actor, 1);
    await mark(foe, { key, name: t("Marker.Faltering", { name: nameOf(actor) }), img: "icons/svg/downgrade.svg", changes: skillChanges(foe, "failure", 1), life: { once: true, encounter: true } });
    return say(actor, t("Done.Faltering", { name: nameOf(actor), foe: nameOf(foe) }), "fa-solid fa-crosshairs");
  }

  static async _focus(actor) {
    if (!(await mayUse(actor, FOCUS, "session"))) return;
    await payDestiny(actor);
    await stampUse(actor, FOCUS, "session");
    const held = actor.effects.filter((effect) => flagsOf(effect).tool === MARKER.staggered || effect.statuses?.has?.(STATUS.immobilized));
    const names = held.map((effect) => effect.name);
    if (held.length) await actor.deleteEmbeddedDocuments("ActiveEffect", held.map((effect) => effect.id));
    await mark(actor, { key: SEMARK.focus, name: t("Marker.Focus"), img: "icons/svg/statue.svg", flags: { forceImmune: [STATUS.immobilized, MARKER.staggered] }, life: { untilEndOfNextTurn: true } });
    return say(actor, t(names.length ? "Done.FocusEnded" : "Done.Focus", { name: nameOf(actor), effects: names.join(", ") }), "fa-solid fa-bullseye");
  }

  /** The equipped weapons Sudden Death may hit this foe with. Without tokens to measure, all of them. */
  static _strikeWeapons(actor, token) {
    const own = tokenOf(actor);
    const at = own && token?.object ? BANDS.indexOf(RangeBands.measure(own, token.object)?.band) : 0;
    const ready = (item) => !game.ffg?.SpecialAmmo?.problem?.(item);
    const melee = at >= 0 && at <= BANDS.indexOf("short") ? equippedWeapons(actor, MELEE) : [];
    const ranged = at < 0 ? [] : equippedWeapons(actor, RANGED).filter((item) => {
      const reach = RangeBands.weaponReach(item);
      return (!reach || BANDS.indexOf(reach) >= at) && ready(item);
    });
    return [...melee, ...ranged];
  }

  static async _suddenDeath(actor, key) {
    const target = oneTarget(actor);
    if (!target || !(await mayUse(actor, SUDDEN, "session"))) return;
    if (!this._strikeWeapons(actor, target.document).length) return ui.notifications.warn(t("Errors.NoWeaponReaches", { foe: target.name }));
    // an out-of-turn incidental: no action of the Pilot's
    return rollTalentCheck(actor, { key, talent: SUDDEN, skills: ["Vigilance"], difficulty: 3, period: "session", data: { targetUuid: target.document.uuid, targetName: target.name } });
  }

  static async _strike(actor, flag) {
    const token = await fromUuid(flag.targetUuid ?? "").catch(() => null);
    const foe = token?.actor;
    if (!foe) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone")) ?? null;
    const weapons = this._strikeWeapons(actor, token);
    if (!weapons.length) return void ui.notifications.warn(t("Errors.NoWeaponReaches", { foe: token.name })) ?? null;
    const weapon = await pickWeapon(SUDDEN, weapons);
    if (!weapon) return null;
    const melee = RangeBands.isMelee(weapon);
    const track = foe.system?.stats?.[foe.type === "vehicle" ? "hullTrauma" : "wounds"];
    const before = nat(track?.value);
    const limit = nat(track?.max);
    const hit = await hitWith(weapon, foe, TalentSwashbuckler._talentDamage(actor, weapon, token.object ?? token));
    if (!melee) await game.ffg?.SpecialAmmo?.takeRound?.(weapon);
    const lines = [t(melee ? "Done.SuddenDeathMelee" : "Done.SuddenDeathRanged", { name: nameOf(actor), foe: token.name, weapon: weapon.name, damage: hit.damage, count: hit.applied })];
    if (limit && before + hit.applied > limit) lines.push(t("Done.SuddenDeathDown", { foe: token.name }));
    return { lines };
  }

  /* -------------------------------------------- */
  /*  Hermit                                      */
  /* -------------------------------------------- */

  /** Whether a token is an animal as far as the system can tell: no character, vehicle or droid. */
  static _isCreature(token) {
    const actor = token?.actor;
    return ["rival", "nemesis", "minion"].includes(actor?.type) && !Medicine.isDroid(actor);
  }

  /** The Pilot's choice of companions: those there are, the targets, and the friendly creatures on the scene. */
  static async _chooseCompanions(actor) {
    const own = tokenOf(actor);
    const now = AnimalCompanion.list(actor);
    const candidates = new Map(now.map((creature) => [creature.uuid, nameOf(creature)]));
    const targeted = targetsOf(actor).filter((token) => token.actor.type !== "vehicle");
    const near = own ? tokensNear(own, { side: "ally", band: "extreme" }).filter((token) => this._isCreature(token)) : [];
    for (const token of [...targeted, ...near]) if (!candidates.has(token.actor.uuid)) candidates.set(token.actor.uuid, token.name);
    if (!candidates.size) return ui.notifications.warn(t("Errors.NoCreatureToChoose"));
    const limits = AnimalCompanion.limits(actor);
    const fresh = targeted.map((token) => token.actor.uuid);
    // with one companion at most, a targeted creature takes the last one's place
    const wanted = limits.supreme ? [...now.map((creature) => creature.uuid), ...fresh] : [...fresh, ...now.map((creature) => creature.uuid)].slice(0, 1);
    const picked = await askChoices({
      title: COMPANION,
      hint: t(limits.supreme ? "Ask.Companions" : "Ask.Companion", { count: limits.silhouette }),
      choices: [...candidates].map(([value, label]) => ({ value, label, checked: wanted.includes(value) })),
      max: limits.supreme ? Infinity : 1,
    });
    if (!picked) return;
    const chosen = picked.values.map((uuid) => fromUuidSync(uuid, { strict: false })).filter(Boolean);
    const total = chosen.reduce((sum, creature) => sum + AnimalCompanion.size(creature, limits.supreme), 0);
    // the table knows better than a token's size does
    if (total > limits.silhouette) ui.notifications.warn(t("Errors.TooLarge", { total, count: limits.silhouette }));
    if (chosen.filter((creature) => creature.type === "minion").length > 1) ui.notifications.warn(t("Errors.OneGroup"));
    await AnimalCompanion.choose(actor, chosen.map((creature) => creature.uuid));
    return say(actor, t(chosen.length ? "Done.Companion" : "Done.CompanionNone", { name: nameOf(actor), creatures: chosen.map((creature) => candidates.get(creature.uuid)).join(", ") }), "fa-solid fa-paw");
  }

  static async _handle(actor, quick, pilot) {
    const talent = quick ? improved(HANDLER) : HANDLER;
    const ranks = talentRanks(actor, HANDLER);
    if (!ranks || !(await mayUse(actor, talent, "round"))) return;
    const own = tokenOf(actor);
    const band = has(actor, supreme(HANDLER)) ? "long" : has(actor, improved(HANDLER)) ? "medium" : "short";
    const companions = AnimalCompanion.list(actor).map((creature) => creature.uuid);
    const isCompanion = (token) => companions.includes(token.actor.uuid);
    const targeted = targetsOf(actor).filter((token) => token.actor.type !== "vehicle");
    const creatures = targeted.length ? targeted : own ? tokensNear(own, { side: "ally", band }).filter((token) => this._isCreature(token) || isCompanion(token)).sort((a, b) => isCompanion(b) - isCompanion(a)) : [];
    if (!creatures.length) return ui.notifications.warn(t("Errors.NoCreature", { band: game.i18n.localize(`SWFFG.RangeBands.Band.${band}`) }));
    let creature = creatures[0];
    if (creatures.length > 1) {
      const picked = await askChoices({ title: talent, hint: t("Ask.Creature"), choices: creatures.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: !index })), one: true });
      creature = creatures.find((token) => picked?.values?.includes(token.document.uuid));
      if (!creature) return;
    }
    if (targeted.length) warnBand(actor, creature, band);
    const count = ranks > 1 ? await askCount(talent, t("Ask.HandlerStrain"), ranks) : 1;
    if (!count) return;
    if (!quick && !(await (pilot.spendManeuver ?? (async () => true))())) return;
    await chargeStrain(actor, count + (quick ? 1 : 0));
    await applyToTargetActor(creature.actor, { type: "next-check", kind: "upgradeAbility", amount: count });
    const lines = [t("Done.Handler", { name: nameOf(actor), creature: creature.name, count, strain: count + (quick ? 1 : 0) })];
    if (has(actor, supreme(HANDLER)) && !used(actor, supreme(HANDLER), "round")) {
      const healed = strainTrack(creature.actor, false) ? await recover(creature.actor, "strain", 2) : 0;
      await stampUse(actor, supreme(HANDLER), "round");
      if (healed) lines.push(t("Done.HandlerHealed", { creature: creature.name, count: healed }));
    }
    await stampUse(actor, talent, "round");
    return postLines(lines, { speaker: speakerOf(actor), icon: "fa-solid fa-horse-head" });
  }

  static async _soothe(actor, key, pilot) {
    const [target] = targetsOf(actor);
    const beast = target && target.actor.type !== "vehicle" ? target.actor : ridden(actor)?.actor;
    if (!beast || beast.type === "vehicle") return ui.notifications.warn(t("Errors.NoBeast"));
    if (!(await mayUse(actor, TONE, "encounter"))) return;
    // the data sets name different skills: the one the character's own copy asks for, where the list has it
    const known = [["Knowledge (Xenology)", "Xenology"], ["Knowledge (Science)", "Science"]];
    const wanted = /\bscience\b/i.test(textOf(actor, TONE)) ? known.reverse() : known;
    const skills = wanted.find((names) => names.some((name) => Object.entries(actor.system?.skills ?? {}).some(([skill, data]) => [skill, game.i18n.localize(data?.label ?? "")].includes(name)))) ?? wanted[0];
    const companion = AnimalCompanion.owners(beast).length > 0;
    return rollTalentCheck(actor, { key, talent: TONE, skills, difficulty: 2, period: "encounter", pilot, upgrade: companion ? 1 : 0, data: { beastUuid: beast.uuid } });
  }

  /* -------------------------------------------- */
  /*  Around a check                              */
  /* -------------------------------------------- */

  /** TalentCombat.situation's part: what the dialog should say of a companion's talents, and the upgrade to heal it. */
  static situation(_actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !targets.length) return;
    for (const target of targets) {
      if (weapon) {
        const defence = ["ranged", "melee"].includes(kind) ? AnimalCompanion.defence(target.actor, target) : 0;
        if (defence) out.lines.push(t("Lines.Defence", { name: target.name, count: defence }));
        if (AnimalCompanion.critRating(target.actor)) out.lines.push(t("Lines.CritRating", { name: target.name }));
      } else if (skill === "medicine" && AnimalCompanion.owners(target.actor).length) {
        out.upgrade = nat(out.upgrade) + 1;
        out.lines.push(t("Lines.Heal", { name: target.name }));
        return;
      }
    }
  }

  static options({ app, actor, item, skill, add }) {
    if (!this.enabled || !skill) return;
    // the roller is somebody's mark
    for (const effect of actor.effects ?? []) {
      const by = !effect.disabled && flagsOf(effect).tool === MARKED_TOOL ? fromUuidSync(flagsOf(effect).forceFx?.user ?? "", { strict: false }) : null;
      if (!by || !has(by, improved(MARKED)) || marker(actor, this._falterKey(by))) continue;
      add({ key: `se-marked-${by.id}`, talent: improved(MARKED), label: t("Option.Marked", { name: nameOf(by) }), strain: 1, actorUuid: by.uuid, apply: (pool) => (pool.failure = nat(pool.failure) + 1) });
    }
    if (["weapon", "shipweapon"].includes(item?.type)) return;
    const kind = String(skill).toLowerCase();
    for (const target of targetsOf(actor)) {
      if (kind !== "medicine" && AnimalCompanion.owners(target.actor).length) add({ key: `se-soothe-${target.id}`, talent: COMPANION, label: t("Option.Soothe", { name: target.name }), quiet: true, apply: (pool) => pool.upgrade(1) });
      // Perception and Vigilance have the failures already
      const cloak = ["perception", "vigilance"].includes(kind) || !(app?.messageFlags?.forceCheck || item?.type === "forcepower") ? null : holding(target.actor, "cloakedInTheForce")[0];
      const dice = flagsOf(cloak).cloakedInTheForce;
      if (dice) add({ key: `se-cloaked-${target.id}`, talent: CLOAKED, label: t(dice.threat ? "Option.CloakedWild" : "Option.Cloaked", { name: target.name, count: nat(dice.failure) }), quiet: true, apply: (pool) => {
        for (const field of ["failure", "threat"]) pool[field] = nat(pool[field]) + nat(dice[field]);
      } });
    }
  }

  /* -------------------------------------------- */
  /*  Empowered Companion                         */
  /* -------------------------------------------- */

  static async _empower(actor) {
    const companions = AnimalCompanion.list(actor);
    if (!companions.length) return ui.notifications.warn(t("Errors.NoCompanion", { name: nameOf(actor) }));
    if (!(await mayUse(actor, EMPOWERED, "session"))) return;
    await payDestiny(actor);
    await stampUse(actor, EMPOWERED, "session");
    const names = actor.effects.filter((effect) => this._shared(actor, effect)).map((effect) => effect.name);
    // the active GM copies what there is, and what comes while the marker lasts (see _onEffect)
    await mark(actor, { key: SEMARK.empowered, name: EMPOWERED, img: "icons/svg/upgrade.svg", flags: { companions: companions.map((creature) => creature.uuid) }, life: { untilEndOfNextTurn: true } });
    return postLines([t(names.length ? "Done.Empowered" : "Done.EmpoweredNothing", { name: nameOf(actor), creatures: companions.map(nameOf).join(", "), effects: names.join(", ") }), t("Done.EmpoweredPowers", { name: nameOf(actor) })], { speaker: speakerOf(actor), icon: "fa-solid fa-link" });
  }

  /** What a companion gets of one of its character's effects, or null: only what a power, talent or ability has put in play. */
  static _shared(actor, effect) {
    const flags = flagsOf(effect);
    const tool = String(flags.tool ?? "");
    if (effect.disabled || effect.isSuppressed || !(tool.startsWith("talent-") || flags.forceFx) || tool.startsWith("talent-se-")) return null;
    // what a foe has done to the character is not theirs to share
    const by = flags.forceFx?.user && flags.forceFx.user !== actor.uuid ? fromUuidSync(flags.forceFx.user, { strict: false }) : null;
    if (by && by.hasPlayerOwner !== actor.hasPlayerOwner) return null;
    const kept = Object.fromEntries(Object.entries(flags).filter(([key]) => !OWN_FLAGS.includes(key)));
    const changes = (effect._source.system?.changes ?? []).filter((change) => !String(change.key).startsWith("system.stats.forcePool"));
    if (!changes.length && !effect.statuses?.size && !Object.keys(kept).some((key) => !LABELS.includes(key))) return null;
    return { changes, flags: kept };
  }

  static async _copyTo(creature, actor, effect) {
    const shared = this._shared(actor, effect);
    const tool = `${SEMARK.copy}-${effect.id}`;
    if (!shared || creature.effects.some((held) => flagsOf(held).tool === tool)) return;
    const once = flagsOf(effect).duration === "once";
    await creature.createEmbeddedDocuments("ActiveEffect", [{
      name: effect.name,
      img: effect.img,
      disabled: false,
      transfer: false,
      statuses: [...(effect.statuses ?? [])],
      // "system.skills.Charm", "system.stats.soak": what the creature has
      changes: foundry.utils.deepClone(shared.changes).filter((change) => foundry.utils.hasProperty(creature, String(change.key).split(".").slice(0, 3).join("."))),
      showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS,
      flags: { starwarsffg: { ...foundry.utils.deepClone(shared.flags), ...(once ? { duration: "once" } : {}), tool, empoweredBy: actor.uuid, ...encounterLifetime() } },
    }]);
  }

  /** The companions an actor's Empowered Companion is on. */
  static async _empowered(effect) {
    const found = await Promise.all((flagsOf(effect).companions ?? []).map((uuid) => fromUuid(uuid).catch(() => null)));
    return found.filter((creature) => creature instanceof Actor);
  }

  /** An effect came or went (active GM): the companions' copies follow. */
  static async _onEffect(effect, gone) {
    const actor = effect.parent;
    if (!(actor instanceof Actor)) return;
    if (flagsOf(effect).tool === SEMARK.empowered) {
      for (const creature of await this._empowered(effect)) {
        if (!gone) for (const own of [...actor.effects]) await this._copyTo(creature, actor, own);
        else {
          const ids = creature.effects.filter((held) => flagsOf(held).empoweredBy === actor.uuid).map((held) => held.id);
          if (ids.length) await creature.deleteEmbeddedDocuments("ActiveEffect", ids);
        }
      }
      return;
    }
    const empowered = marker(actor, SEMARK.empowered);
    if (!empowered) return;
    for (const creature of await this._empowered(empowered)) {
      if (!gone) await this._copyTo(creature, actor, effect);
      // the companion's next check is its own
      else if (flagsOf(effect).duration !== "once") {
        const ids = creature.effects.filter((held) => flagsOf(held).tool === `${SEMARK.copy}-${effect.id}`).map((held) => held.id);
        if (ids.length) await creature.deleteEmbeddedDocuments("ActiveEffect", ids);
      }
    }
  }

  /* -------------------------------------------- */
  /*  Nature's Fury                               */
  /* -------------------------------------------- */

  /** Who was engaged with each raging character when last looked, by token uuid. Active GM only. */
  static _near = new Map();
  /** Who has suffered it this round. */
  static _hurt = new Set();
  static _turn = null;

  /** The raging characters' tokens on the scene, each with the tokens engaged with it. */
  static _raging() {
    const tokens = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor);
    return tokens.filter((token) => marker(token.actor, SEMARK.fury)).map((token) => ({
      token,
      engaged: tokens.filter((other) => other !== token && other.actor.type !== "vehicle" && other.actor.uuid !== token.actor.uuid && RangeBands.measure(token, other).band === "engaged"),
    }));
  }

  static _look() {
    this._near = new Map(this._raging().map(({ token, engaged }) => [token.document.uuid, new Set(engaged.map((other) => other.document.uuid))]));
  }

  static async _rage(holder, victims) {
    const combat = activeCombat();
    if (!combat?.started) return;
    const count = forceRating(holder.actor);
    for (const victim of victims) {
      const key = `${combat.id}:${combat.round}:${holder.document.uuid}:${victim.document.uuid}`;
      if (!count || this._hurt.has(key)) continue;
      this._hurt.add(key);
      await harm([targetOf(victim.actor, victim)], "wounds", count);
      await postLines([t("Done.FuryHurts", { name: holder.name, victim: victim.name, count })], { speaker: ChatMessage.getSpeaker({ token: holder.document }), whisperLike: victim.document.hidden ? { whisper: ChatMessage.getWhisperRecipients("GM") } : null, icon: "fa-solid fa-cloud-bolt" });
    }
  }

  /** A token moved: whoever has come to be engaged with a raging character. */
  static async _onMoved() {
    const before = this._near;
    const raging = this._raging();
    this._look();
    for (const { token, engaged } of raging) {
      const was = before.get(token.document.uuid);
      if (was) await this._rage(token, engaged.filter((other) => !was.has(other.document.uuid)));
    }
  }

  /** A turn began: whoever starts it engaged with a raging character. */
  static async _onTurn(combat) {
    const key = turnKey(combat);
    if (this._turn === key) return;
    this._turn = key;
    const uuid = currentCombatant(combat)?.token?.uuid;
    if (!uuid) return;
    await atTurnStart(async () => {
      for (const { token, engaged } of this._raging()) await this._rage(token, engaged.filter((other) => other.document.uuid === uuid));
    });
  }

  /* -------------------------------------------- */

  /** Call once, at ready. */
  static register() {
    if (!this.enabled) return;
    const asGM = (work, what) => {
      if (game.users.activeGM?.isSelf) Promise.resolve(work()).catch((err) => CONFIG.logger?.warn?.(`${what} failed`, err));
    };
    // one at a time, in the order they came
    let queue = Promise.resolve();
    const inOrder = (work) => () => (queue = queue.catch(() => null).then(work));
    Hooks.on("createActiveEffect", (effect) => {
      asGM(inOrder(() => this._onEffect(effect, false)), EMPOWERED);
      if (flagsOf(effect).tool === SEMARK.fury) this._look();
    });
    Hooks.on("deleteActiveEffect", (effect) => asGM(inOrder(() => this._onEffect(effect, true)), EMPOWERED));
    Hooks.on("updateToken", (_document, changes) => {
      if (["x", "y", "elevation", "width", "height"].some((field) => field in changes)) asGM(() => this._onMoved(), FURY);
    });
    Hooks.on("drawToken", () => this._near.size && this._look());
    Hooks.on("canvasReady", () => this._look());
    Hooks.on("updateCombat", (combat) => {
      if (combat?.started && combat === activeCombat()) asGM(() => this._onTurn(combat), FURY);
    });
    if (canvas?.ready) this._look();
    // after a reload the turn under way has begun already
    if (activeCombat()?.started) this._turn = turnKey();
  }
}
