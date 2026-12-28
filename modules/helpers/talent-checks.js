/**
 * Talent Automation, tier A of the compendium survey (same toggle as helpers/talent-automation.js): the
 * talents that change a single check, for talents no Zyraitix PC had when the first tiers were built.
 *
 * Roll dialog Talents panel options (helpers/talent-options.js draws, charges and stamps them):
 *   Characteristic swaps   Force of Will, Quick Fix, Stroke of Genius, Works Like A Charm (once per
 *                          session); Finesse, Renegade Form, Studious Plotting (free); Imposing Leader,
 *                          Righteous Anger, Suave And Sophisticated (2 strain); Sly As A Tooka (once per
 *                          encounter); Wise Warrior (a Destiny Point, any characteristic)
 *   Skill swaps            Need to Know, Voice of Reason (once per encounter); Tactical Planning (once per
 *                          session); Talk the Talk (a Destiny Point); Hotwire; Natural Camouflage
 *                          (2 strain); Natural Remedy (+1 difficulty)
 *   "Master" talents       2 strain, once per round, the difficulty one less: Master Doctor / Leader /
 *                          Slicer / Artisan / Starhopper / Cyberneticist, Master of Dealing, Spymaster
 *   Dice for strain / DP   Frenzied Attack, Jack of All Trades, Quick Study, Gang Up (+ Improved),
 *                          Trigger Discipline, Raise the Stakes (+ Improved), Showboat, Idealist,
 *                          Escape Clause, Make An Offer..., Subject Matter Expert, Touch of Fate, Sense
 *                          Danger, Vaapad Control, Falling Avalanche, More Machine Than Man (Improved)
 *   Tick boxes             Opportunist, Retribution, Master of None, Sincerest Flattery
 *
 * Read automatically around an attack (TalentCombat.situation, through {@link TalentChecks.passives}):
 *   Point Blank            Ranged (Light / Heavy) with every target engaged or at short range: +ranks
 *                          damage to every hit (Attack Boosts)
 *   Prey on the Weak       every target disoriented: +ranks damage to every hit
 *   Persistent Targeting   a boost against a target the character has hit this encounter; with
 *                          (Improved), allies within short range of the character get it too
 *   Multiple Opponents     Brawl / Melee while engaged with two or more enemies: a boost
 *
 * Raise the Stakes, Showboat, Devil May Care and Transmogrify (Improved) change the result once it is rolled ({@link TalentChecks.afterEffects}):
 * the stored roll is rewritten, as Eye for Detail does, and the added symbols are marked so a reroll
 * does not carry them.
 */
import { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import RangeBands from "./range-bands.js";
import { STATUS, findStatusEffect } from "./status-effects.js";
import { skillKeyIn } from "./skill-keys.js";

const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const VEHICLE_SKILLS = ["pilotingplanetary", "pilotingspace", "gunnery"];

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentChecks.${key}`, data) : game.i18n.localize(`SWFFG.TalentChecks.${key}`));
const characteristicLabel = (key) => game.i18n.localize(CONFIG.FFG?.characteristics?.[key]?.label ?? key);

/** Take a difficulty die away, never below `floor` dice in all. */
function decrease(pool, floor = 0) {
  if (pool.difficulty > 0 && pool.difficulty + pool.challenge > floor) pool.difficulty -= 1;
}

/** Downgrade the difficulty once: a challenge die to a difficulty die. */
function downgrade(pool) {
  if (pool.challenge > 0) {
    pool.challenge -= 1;
    pool.difficulty += 1;
  }
}

/** The "Master" talents: 2 strain, once per round, one difficulty die less. */
const MASTERS = [
  { key: "masterDoctor", talent: "Master Doctor", skills: (kind) => kind === "medicine", floor: 0 },
  { key: "masterLeader", talent: "Master Leader", skills: (kind) => kind === "leadership", floor: 1 },
  { key: "masterSlicer", talent: "Master Slicer", skills: (kind) => kind.startsWith("computers"), floor: 1 },
  { key: "masterArtisan", talent: "Master Artisan", skills: (kind) => kind === "mechanics", floor: 1 },
  { key: "masterStarhopper", talent: "Master Starhopper", skills: (kind) => kind === "knowledgescience", floor: 1 },
  { key: "masterCyberneticist", talent: "Master Cyberneticist", skills: (kind) => ["medicine", "mechanics"].includes(kind), floor: 0, condition: true },
  { key: "masterOfDealing", talent: "Master of Dealing", skills: (kind) => ["streetwise", "negotiation", "skulduggery"].includes(kind), floor: 0, condition: true },
  { key: "spymaster", talent: "Spymaster", skills: () => true, floor: 0, condition: true },
];

/** Once-per-period characteristic swaps for any check. */
const ANY_SKILL_SWAPS = [
  { key: "forceOfWill", talent: "Force of Will", characteristic: "Willpower" },
  { key: "quickFix", talent: "Quick Fix", characteristic: "Agility" },
  { key: "strokeOfGenius", talent: "Stroke of Genius", characteristic: "Intellect" },
  { key: "worksLikeACharm", talent: "Works Like A Charm", characteristic: "Presence" },
];

export default class TalentChecks {
  /**
   * The tier-A options a check offers. Called by TalentOptions.optionsFor, which owns the panel.
   * @param {object} context
   * @param {RollBuilderFFG} context.app
   * @param {Actor} context.actor
   * @param {?Item} context.item
   * @param {?string} context.skill   the dialog's base skill key
   * @param {Function} context.add    TalentOptions' option collector
   */
  static options({ app, actor, item, skill, add }) {
    const kind = normalize(skill);
    const ranks = (name) => talentRanks(actor, name);
    const skills = actor.system?.skills ?? {};
    const rank = (name) => Math.max(0, Number(skills[skillKeyIn(skills, name) ?? name]?.rank) || 0);
    const characteristic = (name) => Math.max(0, Number(actor.system?.characteristics?.[name]?.value) || 0);
    const weapon = ["weapon", "shipweapon"].includes(item?.type) ? item : null;
    const swaps = Boolean(app.profile?.rebuild) && Boolean(skill);
    const ownSkill = (name) => skillKeyIn(skills, name);
    const social = SOCIAL.includes(kind);
    const melee = ["melee", "brawl"].includes(kind);
    const ranged = ["rangedlight", "rangedheavy", "gunnery"].includes(kind);

    /* ---------- characteristic and skill swaps ---------- */
    if (swaps) {
      for (const entry of ANY_SKILL_SWAPS) {
        if (ranks(entry.talent) > 0) add({ key: entry.key, talent: entry.talent, label: t("Swap.Characteristic", { characteristic: characteristicLabel(entry.characteristic) }), period: "session", swap: { skill, characteristic: entry.characteristic } });
      }
      if (melee && weapon && ranks("Finesse") > 0) add({ key: "finesse", talent: "Finesse", label: t("Swap.Characteristic", { characteristic: characteristicLabel("Agility") }), swap: { skill, characteristic: "Agility" } });
      if (kind === "melee" && ranks("Renegade Form") > 0) {
        const modes = CHARACTERISTICS.filter((key) => key !== "Brawn").map((key) => ({ value: key, label: characteristicLabel(key) }));
        add({ key: "renegadeForm", talent: "Renegade Form", label: t("Swap.Pick"), modes, swap: (mode) => ({ skill, characteristic: mode }) });
      }
      if (["streetwise", "survival"].includes(kind) && ranks("Studious Plotting") > 0) add({ key: "studiousPlotting", talent: "Studious Plotting", label: t("Swap.StudiousPlotting"), swap: { skill, characteristic: "Intellect" } });
      if (kind === "leadership") {
        for (const talent of ["Imposing Leader", "Righteous Anger"]) {
          if (ranks(talent) > 0) add({ key: normalize(talent), talent, label: t("Swap.Characteristic", { characteristic: characteristicLabel("Willpower") }), strain: 2, swap: { skill, characteristic: "Willpower" } });
        }
      }
      if (kind === "deception" && ranks("Suave And Sophisticated") > 0) add({ key: "suave", talent: "Suave And Sophisticated", label: t("Swap.Characteristic", { characteristic: characteristicLabel("Presence") }), strain: 2, swap: { skill, characteristic: "Presence" } });
      if (["charm", "negotiation"].includes(kind) && ranks("Sly As A Tooka") > 0) add({ key: "slyAsATooka", talent: "Sly As A Tooka", label: t("Swap.Characteristic", { characteristic: characteristicLabel("Cunning") }), period: "encounter", swap: { skill, characteristic: "Cunning" } });
      if (weapon && ranks("Wise Warrior") > 0) {
        const modes = CHARACTERISTICS.map((key) => ({ value: key, label: characteristicLabel(key) }));
        add({ key: "wiseWarrior", talent: "Wise Warrior", label: t("Swap.Pick"), destiny: true, modes, swap: (mode) => ({ skill, characteristic: mode }) });
      }

      const deception = ownSkill("Deception");
      if (kind === "leadership" && deception && ranks("Need to Know") > 0) add({ key: "needToKnow", talent: "Need to Know", label: t("Swap.Skill", { skill: this._label(actor, deception) }), period: "encounter", swap: { skill: deception, characteristic: "Presence" } });
      const knowledge = Object.keys(skills).filter((key) => normalize(key).startsWith("knowledge"));
      if (["leadership", "negotiation"].includes(kind) && knowledge.length && ranks("Voice of Reason") > 0) {
        add({ key: "voiceOfReason", talent: "Voice of Reason", label: t("Swap.SkillPick"), period: "encounter", modes: knowledge.map((key) => ({ value: key, label: this._label(actor, key) })), swap: (mode) => ({ skill: mode, characteristic: "Presence" }) });
      }
      const warfare = ownSkill("Knowledge (Warfare)") ?? knowledge.find((key) => normalize(key).includes("warfare"));
      if (warfare && warfare !== skill && ranks("Tactical Planning") > 0) add({ key: "tacticalPlanning", talent: "Tactical Planning", label: t("Swap.Skill", { skill: this._label(actor, warfare) }), period: "session", swap: { skill: warfare, characteristic: null } });
      if (kind.startsWith("knowledge") && ranks("Talk the Talk") > 0) {
        const choices = [ownSkill("Knowledge (Society)") ?? knowledge.find((key) => normalize(key).includes("society")), ownSkill("Streetwise")].filter((key) => key && key !== skill);
        if (choices.length) add({ key: "talkTheTalk", talent: "Talk the Talk", label: t("Swap.SkillPick"), destiny: true, modes: choices.map((key) => ({ value: key, label: this._label(actor, key) })), swap: (mode) => ({ skill: mode, characteristic: null }) });
      }
      const skulduggery = ownSkill("Skulduggery");
      if (kind === "mechanics" && skulduggery && ranks("Hotwire") > 0) add({ key: "hotwire", talent: "Hotwire", label: t("Swap.Hotwire", { skill: this._label(actor, skulduggery) }), swap: { skill: skulduggery, characteristic: null } });
      const survival = ownSkill("Survival");
      if (kind === "stealth" && survival && ranks("Natural Camouflage") > 0) add({ key: "naturalCamouflage", talent: "Natural Camouflage", label: t("Swap.NaturalCamouflage", { skill: this._label(actor, survival) }), strain: 2, swap: { skill: survival, characteristic: null } });
      if (kind === "medicine" && survival && ranks("Natural Remedy") > 0) add({ key: "naturalRemedy", talent: "Natural Remedy", label: t("Swap.NaturalRemedy", { skill: this._label(actor, survival) }), swap: { skill: survival, characteristic: null }, apply: (pool) => (pool.difficulty += 1) });
    }

    /* ---------- the "Master" talents ---------- */
    for (const master of MASTERS) {
      if (!master.skills(kind) || ranks(master.talent) <= 0) continue;
      // the Crafting Wizard has its own box for it on a cybernetics craft
      if (master.key === "masterCyberneticist" && item?.type === "crafting") continue;
      const label = t(master.condition ? `Master.${master.key}` : (master.floor ? "Master.DecreaseEasy" : "Master.Decrease"));
      add({ key: master.key, talent: master.talent, label, strain: 2, period: "round", apply: (pool) => decrease(pool, master.floor) });
    }

    /* ---------- dice for strain or a Destiny Point ---------- */
    if (weapon && melee && ranks("Frenzied Attack") > 0) {
      add({ key: "frenziedAttack", talent: "Frenzied Attack", label: t("Dice.Upgrade"), kind: "count", max: ranks("Frenzied Attack"), strainPer: 1, apply: (pool, count) => pool.upgrade(count) });
    }
    const jack = ranks("Jack of All Trades") - rank(skill);
    if (skill && jack > 0) add({ key: "jackOfAllTrades", talent: "Jack of All Trades", label: t("Dice.Upgrade"), kind: "count", max: jack, strainPer: 1, apply: (pool, count) => pool.upgrade(count) });
    if (skill && rank(skill) === 0 && ranks("Quick Study") > 0) add({ key: "quickStudy", talent: "Quick Study", label: t("Dice.Boost"), kind: "count", max: ranks("Quick Study"), strainPer: 1, apply: (pool, count) => (pool.boost += count) });
    if (social && ranks("Gang Up") > 0) {
      const max = Math.min(this._alliesNear(actor, "short"), characteristic("Cunning"));
      if (max > 0) add({ key: "gangUp", talent: "Gang Up", label: t("Dice.GangUp"), kind: "count", max, strainPer: 1, apply: (pool, count) => (pool.boost += count) });
    }
    if (weapon && ranks("Gang Up (Improved)") > 0 && characteristic("Cunning") > 0) {
      add({ key: "gangUpImproved", talent: "Gang Up (Improved)", label: t("Dice.GangUpImproved"), kind: "count", max: characteristic("Cunning"), strainPer: 0, apply: (pool, count) => (pool.boost += count) });
    }
    if (weapon && ranged && ranks("Trigger Discipline") > 0 && rank("Discipline") > 0) {
      add({ key: "triggerDiscipline", talent: "Trigger Discipline", label: t("Dice.TriggerDiscipline"), kind: "count", max: rank("Discipline"), strainPer: 0, strainFlat: 2, limit: (pool) => pool.boost, apply: (pool, count) => {
        const moved = Math.min(count, pool.boost);
        pool.boost -= moved;
        pool.advantage = (Number(pool.advantage) || 0) + moved;
      } });
    }
    if (skill && ranks("Raise The Stakes") > 0) {
      add({ key: "raiseTheStakes", talent: "Raise The Stakes", label: t(ranks("Raise The Stakes (Improved)") > 0 ? "Dice.RaiseTheStakesImproved" : "Dice.RaiseTheStakes"), strain: 2, after: "raiseTheStakes", improved: ranks("Raise The Stakes (Improved)") > 0, apply: (pool) => {
        pool.difficulty += 1;
        pool.upgradeDifficulty(1);
      } });
    }
    if ((VEHICLE_SKILLS.includes(kind) || item?.type === "shipweapon") && ranks("Showboat") > 0) add({ key: "showboat", talent: "Showboat", label: t("Dice.Showboat"), strain: 2, after: "showboat" });
    if (skill && ranks("Idealist") > 0) add({ key: "idealist", talent: "Idealist", label: t("Dice.Advantage"), kind: "count", max: ranks("Idealist"), strainPer: 1, apply: (pool, count) => (pool.advantage = (Number(pool.advantage) || 0) + count) });
    if (social && ranks("Escape Clause") > 0 && rank("Knowledge (Society)") > 0) {
      add({ key: "escapeClause", talent: "Escape Clause", label: t("Dice.EscapeClause"), kind: "count", max: rank("Knowledge (Society)"), strainPer: 1, period: "encounter", apply: (pool, count) => (pool.boost += count) });
    }
    if (social && ranks("Make An Offer...") > 0 && rank("Knowledge (Society)") > 0) {
      const boost = rank("Knowledge (Society)");
      add({ key: "makeAnOffer", talent: "Make An Offer...", label: t("Dice.MakeAnOffer", { count: boost }), destiny: true, period: "encounter", apply: (pool) => (pool.boost += boost) });
    }
    if (skill && ranks("Subject Matter Expert") > 0) add({ key: "subjectMatterExpert", talent: "Subject Matter Expert", label: t("Dice.SubjectMatterExpert"), destiny: true, period: "encounter", apply: (pool) => (pool.boost += 3) });
    if (skill && ranks("Touch of Fate") > 0) add({ key: "touchOfFate", talent: "Touch of Fate", label: t("Dice.TouchOfFate"), period: "session", apply: (pool) => (pool.boost += 2) });
    if (skill && ranks("Sense Danger") > 0) add({ key: "senseDanger", talent: "Sense Danger", label: t("Dice.SenseDanger"), period: "session", apply: (pool) => (pool.setback = Math.max(0, pool.setback - 2)) });
    if (weapon && kind === "melee" && ranks("Vaapad Control") > 0) {
      const light = DestinySession.pool().light;
      if (light > 0) add({ key: "vaapadControl", talent: "Vaapad Control", label: t("Dice.VaapadControl", { count: light }), strain: 1, apply: (pool) => {
        for (let i = 0; i < light; i++) downgrade(pool);
      } });
    }
    if (weapon && kind === "melee" && ranks("Falling Avalanche") > 0) {
      const damage = characteristic("Brawn");
      if (damage > 0) add({ key: "fallingAvalanche", talent: "Falling Avalanche", label: t("Dice.FallingAvalanche", { damage }), strain: 2, damage });
    }
    if (skill && ranks("More Machine Than Man (Improved)") > 0) {
      const max = Math.ceil((Number(actor.system?.stats?.cybernetics?.value) || 0) / 2);
      if (max > 0) add({ key: "moreMachine", talent: "More Machine Than Man (Improved)", label: t("Dice.Boost"), kind: "count", max, strainPer: 1, apply: (pool, count) => (pool.boost += count) });
    }

    /* ---------- tick boxes for what the table has to judge ---------- */
    if (weapon && ranks("Opportunist") > 0) add({ key: "opportunist", talent: "Opportunist", label: t("Tick.Opportunist", { count: ranks("Opportunist") }), apply: (pool) => (pool.boost += ranks("Opportunist")) });
    if (weapon && ranks("Retribution") > 0) add({ key: "retribution", talent: "Retribution", label: t("Tick.Retribution", { count: ranks("Retribution") }), apply: (pool) => (pool.boost += ranks("Retribution")) });
    if (skill && rank(skill) < 2 && ranks("Master of None") > 0) add({ key: "masterOfNone", talent: "Master of None", label: t("Tick.MasterOfNone"), period: "round", apply: (pool) => (pool.success = (Number(pool.success) || 0) + 1) });
    if (skill && ranks("Sincerest Flattery") > 0) add({ key: "sincerestFlattery", talent: "Sincerest Flattery", label: t("Tick.SincerestFlattery"), period: "encounter", apply: (pool) => (pool.boost += 2) });
  }

  static _label(actor, key) {
    const raw = actor?.system?.skills?.[key]?.label;
    const label = raw ? game.i18n.localize(raw) : key;
    // the sheet groups the Knowledge skills under one heading and labels them "Lore", "Warfare"...
    return normalize(key).startsWith("knowledge") && !normalize(label).startsWith("knowledge") ? `Knowledge (${label})` : label;
  }

  /** Allies of the actor's token on the scene within a band. */
  static _alliesNear(actor, band) {
    const own = RangeBands.tokenFor(actor) ?? actor?.getActiveTokens?.()[0];
    if (!own) return 0;
    const bands = ["engaged", "short", "medium", "long", "extreme"];
    return (canvas?.tokens?.placeables ?? []).filter((other) => {
      if (other === own || !other.actor || other.document.disposition !== own.document.disposition) return false;
      const measured = bands.indexOf(RangeBands.measure(own, other)?.band);
      return measured >= 0 && measured <= bands.indexOf(band);
    }).length;
  }

  /* -------------------------------------------- */
  /*  Read automatically around an attack         */
  /* -------------------------------------------- */

  /**
   * Point Blank, Prey on the Weak, Persistent Targeting and Multiple Opponents, laid into
   * TalentCombat.situation's extras (`boost`, `damage`, `persistent`, `lines`).
   * @param {Actor} actor
   * @param {Item} weapon
   * @param {Token[]} targets
   * @param {object} out
   */
  static passives(actor, weapon, targets, out) {
    const kind = normalize(weapon.system?.skill?.value ?? weapon.system?.skill);
    const own = RangeBands.tokenFor(actor) ?? actor.getActiveTokens?.()[0] ?? null;
    const band = (target) => (own ? RangeBands.measure(own, target)?.band : null);

    const pointBlank = talentRanks(actor, "Point Blank");
    if (pointBlank > 0 && ["rangedlight", "rangedheavy"].includes(kind) && targets.length && targets.every((target) => ["engaged", "short"].includes(band(target)))) {
      out.damage = (out.damage ?? 0) + pointBlank;
      out.damageFrom = [...(out.damageFrom ?? []), "Point Blank"];
      out.lines.push(t("Lines.PointBlank", { count: pointBlank }));
    }

    const prey = talentRanks(actor, "Prey on the Weak");
    if (prey > 0 && targets.length && targets.every((target) => findStatusEffect(target.actor, STATUS.disoriented))) {
      out.damage = (out.damage ?? 0) + prey;
      out.damageFrom = [...(out.damageFrom ?? []), "Prey on the Weak"];
      out.lines.push(t("Lines.PreyOnTheWeak", { count: prey }));
    }

    // Persistent Targeting: a record of who the character has hit this encounter
    const period = TalentUses.period("encounter");
    const hitBefore = (holder, target) => {
      const record = holder?.flags?.starwarsffg?.persistentTargets;
      return record?.period === period && Array.isArray(record.uuids) && record.uuids.includes(target.document?.uuid);
    };
    if (talentRanks(actor, "Persistent Targeting") > 0) out.persistent = { period };
    if (targets.length) {
      let source = null;
      if (talentRanks(actor, "Persistent Targeting") > 0 && targets.every((target) => hitBefore(actor, target))) source = actor.name;
      if (!source && own) {
        const bands = ["engaged", "short"];
        const helper = (canvas?.tokens?.placeables ?? []).find((other) => other !== own && other.actor && other.document.disposition === own.document.disposition
          && talentRanks(other.actor, "Persistent Targeting (Improved)") > 0 && bands.includes(RangeBands.measure(own, other)?.band) && targets.every((target) => hitBefore(other.actor, target)));
        if (helper) source = helper.name;
      }
      if (source) {
        out.boost += 1;
        out.lines.push(t("Lines.PersistentTargeting", { name: source }));
      }
    }

    // Multiple Opponents: engaged with two or more enemies
    if (["brawl", "melee"].includes(kind) && talentRanks(actor, "Multiple Opponents") > 0 && own) {
      const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
      const mine = own.document.disposition;
      const enemies = (canvas?.tokens?.placeables ?? []).filter((other) => {
        const theirs = other.document.disposition;
        const opposed = (mine === FRIENDLY && theirs === HOSTILE) || (mine === HOSTILE && theirs === FRIENDLY);
        return other !== own && other.actor && opposed && RangeBands.measure(own, other)?.band === "engaged";
      });
      if (enemies.length >= 2) {
        out.boost += 1;
        out.lines.push(t("Lines.MultipleOpponents"));
      }
    }
  }

  /** After the attack: a hit target joins the Persistent Targeting record. */
  static async recordHit(actor, extras, hit) {
    if (!hit || !extras?.persistent || !actor?.isOwner || !extras.targets?.length) return;
    const record = actor.flags?.starwarsffg?.persistentTargets;
    const uuids = record?.period === extras.persistent.period && Array.isArray(record.uuids) ? record.uuids : [];
    const added = extras.targets.filter((uuid) => !uuids.includes(uuid));
    if (added.length) await actor.update({ "flags.starwarsffg.persistentTargets": { period: extras.persistent.period, uuids: [...uuids, ...added] } });
  }

  /* -------------------------------------------- */
  /*  Results changed after the roll              */
  /* -------------------------------------------- */

  /** Whether a roll shows no light side or no dark side pips (Transmogrify (Improved)). */
  static oneSided(message) {
    const ffg = message?.rolls?.find?.((roll) => roll?.hasFFG)?.ffg ?? {};
    return !(Number(ffg.light) > 0) || !(Number(ffg.dark) > 0);
  }

  /**
   * Raise the Stakes, Showboat and Transmogrify (Improved), once the dice are known: their symbols written
   * into the stored roll.
   * @param {ChatMessage} message
   * @param {object[]} chosen  TalentOptions.chosen
   * @returns {Promise<string[]>} lines for the talent card
   */
  static async afterEffects(message, chosen) {
    const effects = chosen.filter((choice) => choice.after);
    if (!effects.length || !message?.isOwner) return [];
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) return [];
    const data = JSON.parse(rolls[index]);
    const ffg = data.ffg ?? {};
    const lines = [];
    const added = [];
    const net = (plus, minus, delta) => {
      const value = (Math.trunc(Number(ffg[plus])) || 0) - (Math.trunc(Number(ffg[minus])) || 0) + delta;
      ffg[plus] = Math.max(0, value);
      ffg[minus] = Math.max(0, -value);
    };
    const add = (type, count) => {
      if (!(count > 0)) return;
      if (type === "Advantage") net("advantage", "threat", count);
      if (type === "Triumph") {
        ffg.triumph = (Math.trunc(Number(ffg.triumph)) || 0) + count;
        net("success", "failure", count);
      }
      if (type === "Despair") {
        ffg.despair = (Math.trunc(Number(ffg.despair)) || 0) + count;
        net("failure", "success", count);
      }
      if (type === "Success") net("success", "failure", count);
      const symbol = { Success: "[SU]", Advantage: "[AD]", Triumph: "[TR]", Despair: "[DE]" }[type];
      added.push({ type, symbol, value: count, negative: false, source: "talent", postRoll: true });
    };

    /** A triumph or despair whose success or failure was counted already. */
    const addBare = (type) => {
      const field = type.toLowerCase();
      ffg[field] = (Math.trunc(Number(ffg[field])) || 0) + 1;
      added.push({ type, symbol: { Triumph: "[TR]", Despair: "[DE]" }[type], value: 1, negative: false, source: "talent", postRoll: true });
    };

    // the dice the check was rolled against, for Raise the Stakes' "final difficulty"
    let difficulty = 0;
    const live = message.rolls?.find?.((roll) => roll?.hasFFG) ?? null;
    for (const term of live?.terms ?? []) {
      if (["i", "c"].includes(term?.constructor?.DENOMINATION)) difficulty += Math.max(0, Math.trunc(Number(term.number)) || 0);
    }

    for (const choice of effects) {
      const success = (Math.trunc(Number(ffg.success)) || 0) > 0;
      if (choice.after === "raiseTheStakes") {
        if (choice.improved) {
          const triumph = Math.trunc(Number(ffg.triumph)) || 0;
          const despair = Math.trunc(Number(ffg.despair)) || 0;
          add("Triumph", triumph);
          add("Despair", despair);
          if (triumph || despair) lines.push(t("Done.RaiseTheStakesDoubled", { triumph, despair }));
        }
        if ((Math.trunc(Number(ffg.success)) || 0) > 0 && difficulty > 0) {
          add("Advantage", difficulty);
          lines.push(t("Done.RaiseTheStakes", { count: difficulty }));
        } else lines.push(t("Done.RaiseTheStakesFailed"));
      } else if (choice.after === "showboat") {
        add(success ? "Triumph" : "Despair", 1);
        lines.push(t(success ? "Done.ShowboatTriumph" : "Done.ShowboatDespair"));
      } else if (choice.after === "doubleOrNothing") {
        // helpers/talent-upgrades.js: level 1 the successes too, 2 everything, 3 triumph and despair without the successes
        const level = Math.trunc(Number(choice.data?.level)) || 0;
        const doubled = { Advantage: ffg.advantage, ...([1, 2].includes(level) ? { Success: ffg.success } : {}), ...(level >= 2 ? { Triumph: ffg.triumph, Despair: ffg.despair } : {}) };
        // the triumphs' and despairs' own successes and failures are not doubled twice
        if (doubled.Success) add("Success", Math.max(0, Math.trunc(Number(ffg.success)) || 0));
        add("Advantage", Math.max(0, Math.trunc(Number(doubled.Advantage)) || 0));
        for (const type of ["Triumph", "Despair"]) for (let left = Math.trunc(Number(doubled[type])) || 0; left > 0; left--) addBare(type);
        if (added.length) lines.push(game.i18n.localize("SWFFG.TalentUpgrades.Done.doubled"));
      } else if (choice.after === "devilMayCare") {
        // helpers/talent-swashbuckler.js
        const count = Math.max(0, Math.trunc(Number(choice.data?.count)) || 0);
        if (success) add("Advantage", count);
        lines.push(game.i18n.format(success ? "SWFFG.TalentSwashbuckler.Done.DevilMayCare" : "SWFFG.TalentSwashbuckler.Done.DevilMayCareFailed", { count }));
      } else if (choice.after === "loom") {
        // helpers/talent-misc.js
        const count = Math.max(0, Math.trunc(Number(choice.data?.count)) || 0);
        if (success) add("Advantage", count);
        if (success && count) lines.push(game.i18n.format("SWFFG.TalentMisc.Done.Loom", { name: choice.data?.name ?? "", count }));
      } else if (choice.after === "transmogrify") {
        // "only adds the special effects of the triumph, but not the additional success"
        const triumph = this.oneSided(message);
        if (triumph) {
          ffg.triumph = (Math.trunc(Number(ffg.triumph)) || 0) + 1;
          added.push({ type: "Triumph", symbol: "[TR]", value: 1, negative: false, source: "talent", postRoll: true });
        }
        lines.push(t(triumph ? "Done.Transmogrify" : "Done.TransmogrifyBoth"));
      }
    }
    if (!added.length) return lines;
    data.ffg = ffg;
    data.addedResults = [...(Array.isArray(data.addedResults) ? data.addedResults : []), ...added];
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls });
    return lines;
  }
}
