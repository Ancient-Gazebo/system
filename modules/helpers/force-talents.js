/**
 * Talents that touch the Force (Talent Automation), beside those helpers/talent-mystic.js already carries.
 *
 *   Roll dialog   tick boxes for talents that let Force dice join a check (JOIN), change the Force Rating for one check,
 *                 or give symbols (Harmonious Being, The Stars Align); Empty Soul, Font of Power and the like by themselves
 *   Roll card     what a talent makes of Force points is a power of its own on the card, "Force Talents": its chips are
 *                 charged as an upgrade's are (helpers/force-powers.js). What each one may spend is in SPENDS, worded so
 *                 force-power-text.js reads it. Channel Agony, Overwhelm Emotions, One With The Universe (Supreme) and
 *                 Coven are buttons, since they change the pips themselves
 *   Pilot         actions, maneuvers and checks (keys "tf-..."); a check's card gets an Apply button like any talent's
 *   Dice          commitments go through ForcePowers._commit, so they end when the dice are taken back on the sheet
 *
 * Left to the table: Now the Master, The Perfect Crime's plan, Secret Lore's borrowed power, Portent (the Destiny pool is
 * set by hand), Animal and Mental Bond's senses, what an imbued item gains.
 */
import DiceHelpers from "./dice-helpers.js";
import ForceEffects, { BANDS, asGM, askForm, flagsOf, forceFree, forceMax, gainConflict, harm, holding, namesOf, nat, norm, pick, skillOptions, t as effectText, targetOf } from "./force-effects.js";
import ForcePoints from "./force-points.js";
import ForcePowers from "./force-powers.js";
import RangeBands from "./range-bands.js";
import { endStatuses, pickCrits, stillness } from "./force-rules.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import { askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { TMARK, charOf, encounterCounter, mark, oneTarget, rankOf, rollTalentCheck, skillChanges, skillKeyOf, spendForcePips, warnBand } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { STATUS } from "./status-effects.js";
import { activeCombat } from "./combat-turns.js";
import { CONCEALED } from "./attack-modifiers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { DicePoolFFG } from "../dice/pool.js";
import TalentUpgrades from "./talent-upgrades.js";
import { postReactions } from "./talent-reactions.js";
import CheckOutcome from "../dice/check-outcome.js";

const ID = "talents";
const IMG = "icons/svg/aura.svg";
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.ForceTalents.${key}`, data) : game.i18n.localize(`SWFFG.ForceTalents.${key}`));
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, name, period) => TalentUses.enabled && TalentUses.used(actor, slug(name), period);
const add = (key, value) => ({ key, type: AE_TYPES.ADD, value: String(value) });
const speakerOf = (actor) => ({ speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-jedi" });
const say = (actor, key, data) => postLines([t(`Done.${key}`, { name: actor.name, ...data })], speakerOf(actor));
const textOf = (actor, name) => (actor?.talentList ?? []).find((talent) => norm(talent?.name) === norm(name))?.description ?? "";
/** The combat skill a saber talent works with: Lightsaber, or Melee where the data set has done away with it. */
const saberSkills = (actor, name) => (/\bmelee\b/i.test(textOf(actor, name)) || !skillKeyOf(actor, "Lightsaber") ? ["melee", "lightsaber"] : ["lightsaber"]);

/** Talents whose Force dice join a check: `when` reads the check, `swap` the characteristic it is made with. */
const JOIN = {
  "Enhanced Leader": { when: ({ kind, weapon }) => !weapon && kind === "leadership" },
  "Force Connection": { when: ({ kind, weapon }) => !weapon && ["survival", "knowledgexenology", "xenology", "knowledgescience", "science"].includes(kind) },
  "Intuitive Navigation": { when: ({ kind, weapon }) => !weapon && ["astrogation", "knowledgeouterrim", "outerrim", "knowledgescience", "science", "knowledgesociety", "society"].includes(kind) },
  "Overwhelm Emotions": { when: ({ kind, weapon }) => !weapon && ["charm", "coercion", "deception"].includes(kind) },
  "Animal Empathy": { when: ({ kind, weapon }) => !weapon && ["survival", "charm"].includes(kind) },
  "Exemplar of the Republic": { when: ({ kind, weapon }) => !weapon && kind === "leadership" },
  "Intuitive Improvements": { when: ({ kind, weapon }) => !weapon && kind === "mechanics" },
  Transmogrify: { when: ({ weapon, forcePower }) => !weapon && !forcePower, quiet: true },
  "Intuitive Shot": { when: ({ kind, weapon }) => weapon && ["rangedheavy", "rangedlight"].includes(kind) },
  "Essential Kill": { when: ({ kind, weapon }) => weapon && kind !== "gunnery" },
  "Intuitive Strike": { when: ({ item }) => item?.type === "shipweapon" },
  "Empty The Self (Supreme)": { when: ({ actor }) => !!marker(actor, TMARK.emptyTheSelf), period: "session" },
  Ravage: { when: ({ weapon, engaged }) => weapon && engaged, strain: 3, period: "encounter" },
  "Quick Movement": { when: () => true, strain: 2 },
  "Sapith Sundering": { when: ({ kind, weapon }) => weapon && kind === "brawl" },
  "Far Strike": { when: ({ kind, weapon }) => weapon && kind === "brawl", ranged: true },
  "Saber Throw": { when: ({ kind, weapon, actor }) => weapon && saberSkills(actor, "Saber Throw").includes(kind), ranged: true },
  "Makashi Finish": { when: ({ kind, weapon, actor }) => weapon && saberSkills(actor, "Makashi Finish").includes(kind), swap: "Presence" },
  "Hawk Bat Swoop": { when: ({ kind, weapon, actor }) => weapon && saberSkills(actor, "Hawk Bat Swoop").includes(kind), swap: "Agility" },
  "Draw Closer": { when: ({ kind, weapon, actor }) => weapon && saberSkills(actor, "Draw Closer").includes(kind), swap: "Willpower" },
  "Disruptive Strike": { when: ({ kind, weapon, actor }) => weapon && saberSkills(actor, "Disruptive Strike").includes(kind), swap: "Cunning" },
};

const MANY = "The user may activate this multiple times.";
const EACH = "Spend [FP] to add [SU] to the result.[P]Spend [FP] to add [AD] to the result.";
const EITHER = `Spend [FP] to add [SU] or [AD] to the result. ${MANY}`;
/** What each talent's Force points buy. Rules text, so English like the talents themselves. */
const SPENDS = {
  "Enhanced Leader": EITHER,
  "Force Connection": EITHER,
  "Intuitive Navigation": EITHER,
  "Animal Empathy": EITHER,
  "Exemplar of the Republic": EITHER,
  "Intuitive Shot": EITHER,
  Ravage: EITHER,
  "Intuitive Strike": `Spend [FP][FP] to add [SU] or [AD] to the result. ${MANY}`,
  "Essential Kill": `Spend [FP] to add [AD] to the result. ${MANY}[P]Spend [FP][FP][FP] to add [TR] to the result.`,
  Transmogrify: `Spend [FP] to add [SU] to the result. ${MANY}[P]Spend [FP][FP] to add [AD] to the result. ${MANY}`,
  "Intuitive Improvements": `Spend [FP][FP] to increase the item's hard points by 1, to a maximum of +2. ${MANY}`,
  "Sapith Sundering": `Spend [FP] to add [AD] to the result, for the Sunder quality only. ${MANY}`,
  "Quick Movement": "Spend [FP][FP] to perform one additional Move maneuver after the action.",
  "Far Strike": `Spend [FP] to increase the range of the attack by one band, to a maximum of long. ${MANY}`,
  "Saber Throw": "Spend [FP] to hit the target, if the check succeeds.[P]Spend [FP] to have the weapon return to hand ([FP][FP] from long range).",
  "Makashi Finish": `Spend [FP] to add +10 to any resulting Critical Injury roll. ${MANY}`,
  "Hawk Bat Swoop": `Spend [FP] to engage the target.[P]Spend [FP] to add [AD] to the result. ${MANY}`,
  "Draw Closer": `Spend [FP] to move the target one range band closer. ${MANY}[P]Spend [FP] to add [SU] to the result. ${MANY}`,
  "Disruptive Strike": `Spend [FP] to add [FA] to the next combat check the target makes. ${MANY}`,
  "Empty The Self (Supreme)": EACH,
  "Against All Odds": `Spend [FP] to add [SU] to the result. ${MANY}`,
  "Sense the Scene": `Spend [FP] to identify the emotional characteristics of one person involved in the crime. ${MANY}`,
  "Identify Ingredients": "Spend [FP][FP] to immediately identify the substance's composition and effects.",
  "Impossible Fall": `Spend [FP][FP] to decrease the fall by one range band and land somewhere safe.[P]Spend [FP] to decrease the distance by one additional range band. ${MANY}`,
};
/** A talent by its slug. Looked up when asked: slug() may not be there yet while the modules load. */
const nameOf = (key) => Object.keys(SPENDS).find((name) => slug(name) === key) ?? null;

/** Checks a talent has the Pilot roll: [talent, skills, difficulty or opposing skill, period, Force dice, extra]. */
const CHECKS = {
  oneUniverse: ["One With The Universe", ["Astrogation", "Knowledge (Science)", "Science"], 2, "session", false],
  slipperyMinded: ["Slippery Minded", ["Deception"], 3, null, false],
  strategicForm: ["Strategic Form", ["Lightsaber", "Melee"], 3, null, true],
  condemnation: ["Condemnation", ["Perception"], "Cool", "encounter", true],
  fogOfWar: ["Fog of War", ["Perception"], 3, "encounter", true],
  tearAsunder: ["Tear Asunder", ["Mechanics"], "Resilience", null, true],
  stabilize: ["Stabilize", ["Medicine"], 4, "encounter", true, { target: true }],
  purification: ["Purification", ["Knowledge (Xenology)", "Xenology", "Knowledge (Science)", "Science"], 2, null, true],
  comprehendTechnology: ["Comprehend Technology", ["Knowledge (Education)", "Education", "Knowledge (Science)", "Science"], 2, null, false],
  improvisedConcoction: ["Improvised Concoction", ["Knowledge (Xenology)", "Xenology", "Knowledge (Science)", "Science"], 3, "session", true],
  senseTheScene: ["Sense the Scene", ["Perception"], 3, null, true],
  cavalry: ["Here Comes The Cavalry", ["Piloting: Planetary", "Survival"], 3, "session", false],
  againstAllOdds: ["Against All Odds", ["Resilience"], 3, null, true],
  secretLore: ["Secret Lore (Improved)", ["Knowledge (Lore)", "Lore"], 4, "session", false],
  perfectCrime: ["The Perfect Crime", ["Skulduggery"], 3, "session", false],
};
/** Rolls of Force dice alone. */
const ROLLS = {
  livingHolocron: ["Living Holocron", "session", { apply: true }],
  inspiringKill: ["Inspiring Kill", null, { apply: true, destiny: true }],
  terrifyingKill: ["Terrifying Kill", null, { apply: true, destiny: true }],
  identifyIngredients: ["Identify Ingredients", null, {}],
  impossibleFall: ["Impossible Fall", "session", {}],
};
/** Dice committed to a talent: most dice (ranks, "rating" or a number), strain to start, strain each turn. */
const COMMITS = {
  forceProtection: { talent: "Force Protection", max: "ranks", strain: 1, tick: 1 },
  indomitableWill: { talent: "Indomitable Will", max: "rating", strain: 3, tick: 1, period: "encounter" },
  dreadPresence: { talent: "Dread Presence", max: "rating", strain: "dice" },
  overwhelmingAura: { talent: "Overwhelming Aura", max: "rating", free: true },
  intuitiveEvasion: { talent: "Intuitive Evasion", max: "ranks", strain: 1, tick: 1 },
  markedForDeath: { talent: "Marked for Death", max: 1 },
  imbueItem: { talent: "Imbue Item", max: 1, strain: 1, tick: 1 },
  reinforceItem: { talent: "Reinforce Item", max: 2, min: 2, tick: 3 },
  healingTrance: { talent: "Healing Trance", max: 1, free: true },
  mentalBond: { talent: "Mental Bond", max: 1, action: true },
  cloaked: { talent: "Cloaked in the Force", max: "stealth" },
  starsAlign: { talent: "The Stars Align", max: "rating", period: "encounter" },
};

export default class ForceTalents {
  static ID = ID;

  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("tf-");
  }

  /* -------------------------------------------- */
  /*  The roll dialog                             */
  /* -------------------------------------------- */

  static options({ app, actor, item, skill, add: offer }) {
    if (!this.enabled) return;
    const kind = norm(skill);
    const weapon = item?.type === "weapon" ? item : null;
    const forcePower = item?.type === "forcepower" || !!app?.messageFlags?.forceCheck;
    if (weapon?.flags?.starwarsffg?.forceAttack) return this._forceOptions(app, actor, true, offer);
    // a talent's roll of Force dice alone has no skill for the others to join
    if (item?.type === "talent") return this._forceOptions(app, actor, true, offer);
    const own = tokenOf(actor);
    const targets = targetsOf(actor);
    const engaged = !own || !targets.length || targets.some((target) => tokensNear(own, { side: "any", band: "engaged" }).includes(target));
    const check = { app, actor, item, weapon, kind, forcePower, engaged };
    const free = forceFree(actor);
    // dice the data set already gives the skill need no box
    const given = nat(actor.system?.skills?.[skill]?.force) > 0;
    for (const [name, spec] of Object.entries(JOIN)) {
      if (!free || !(skill || weapon) || !has(actor, name) || !spec.when(check) || (given && !spec.swap && !spec.strain && !spec.ranged)) continue;
      if (spec.swap && !app.profile?.rebuild) continue;
      offer({
        key: `tf-${slug(name)}`,
        talent: name,
        label: t(spec.swap ? "Option.Swap" : "Option.Dice", { count: free, characteristic: spec.swap ? game.i18n.localize(CONFIG.FFG.characteristics?.[spec.swap]?.label ?? spec.swap) : "" }),
        strain: spec.strain ?? 0,
        period: spec.period ?? null,
        ...(spec.swap ? { swap: { skill, characteristic: spec.swap } } : {}),
        force: free,
        ...(spec.ranged ? { apply: (pool) => this._asRanged(pool, own, targets) } : {}),
      });
    }
    if (skill && !weapon && has(actor, "Swindler") && ["deception", "skulduggery", "stealth"].includes(kind)) {
      const ranks = talentRanks(actor, "Swindler");
      offer({ key: "tf-swindler", talent: "Swindler", label: t("Option.Swindler", { count: ranks }), modes: [{ value: "boost", label: t("Option.Boost") }, { value: "setback", label: t("Option.Setback") }], apply: (pool, _count, mode) => {
        if (mode === "setback") pool.setback = Math.max(0, nat(pool.setback) - ranks);
        else pool.boost = nat(pool.boost) + ranks;
      } });
    }
    if (weapon && kind === "rangedlight" && has(actor, "Prescient Shot") && !nat(actor.system?.skills?.[skill]?.boost)) offer({ key: "tf-prescient-shot", talent: "Prescient Shot", label: t("Option.Prescient"), apply: (pool) => (pool.boost = nat(pool.boost) + 1) });
    if (skill && !weapon && !forcePower && has(actor, "Alchemical Arts")) {
      offer({ key: "tf-alchemical-arts", talent: "Alchemical Arts", label: t("Option.Alchemy"), kind: "count", max: talentRanks(actor, "Alchemical Arts"), strainPer: 2, modes: this._sides(), apply: (pool, count, mode) => (pool[mode] = nat(pool[mode]) + count) });
    }
    if (skill && !weapon && has(actor, "Transmogrify (Improved)") && !forcePower) offer({ key: "tf-transmogrify-improved", talent: "Transmogrify (Improved)", label: t("Option.TransmogrifyImproved"), period: "session", after: "transmogrify", quiet: true });
    this._forceOptions(app, actor, forcePower, offer);

    // allies': Invigorate, The Stars Align
    const near = own ? tokensNear(own, { side: "ally", band: "medium", includeSelf: false }) : [];
    const characteristic = app._profileSelection?.characteristic || actor.system?.skills?.[skill]?.characteristic;
    for (const token of near) {
      const ally = token.actor;
      if (["Brawn", "Agility"].includes(characteristic) && has(ally, "Invigorate") && forceFree(ally) && !used(ally, "Invigorate", "encounter") && tokensNear(own, { side: "ally", band: "short" }).includes(token)) {
        offer({ key: `tf-invigorate-${ally.id}`, talent: "Invigorate", label: t("Option.Invigorate", { name: token.name, count: forceFree(ally) }), period: "encounter", actorUuid: ally.uuid, data: { invigorate: forceFree(ally) } });
      }
      const stars = this.commitment(ally, "The Stars Align");
      if (stars) this._starOptions(app, ally, token.name, stars, offer);
    }
  }

  static _starOptions(app, ally, name, effect, offer) {
    const dice = nat(flagsOf(effect).dice);
    const { tool } = flagsOf(effect);
    // the ticked options together take no more dice than are committed
    const refuse = (cost) => () => {
      const taken = Object.keys(app._talentChoices ?? {}).reduce((sum, key) => {
        const stars = app._talentOptionList?.find((entry) => entry.key === key)?.data?.stars;
        return sum + (stars?.tool === tool ? stars.dice : 0);
      }, 0);
      return taken + cost > dice ? t("Errors.StarsSpent", { name, count: dice }) : null;
    };
    const put = (key, cost, fields) => cost <= dice && offer({ key: `tf-stars-${key}-${ally.id}`, refuse: refuse(cost), talent: "The Stars Align", label: t(`Option.Stars.${key}`, { name, count: cost }), data: { stars: { actorUuid: ally.uuid, tool, dice: cost } }, apply: (pool) => Object.entries(fields).forEach(([field, value]) => (pool[field] = nat(pool[field]) + value)) });
    put("success", 1, { success: 1 });
    put("advantage", 1, { advantage: 2 });
    put("light", 1, { light: 1 });
    put("dark", 1, { dark: 1 });
    if (has(ally, "The Stars Align (Improved)")) put("triumph", 3, { triumph: 1 });
  }

  /** What changes the Force side of any roll with Force dice. */
  static _forceOptions(app, actor, forcePower, offer) {
    if (forcePower && has(actor, "Harmonious Being")) {
      offer({ key: "tf-harmonious-being", talent: "Harmonious Being", label: t("Option.Harmonious"), strain: 2, period: "round", modes: this._sides(), apply: (pool, _count, mode) => (pool[mode] = nat(pool[mode]) + 1) });
    }
    if (!forcePower && !(actor.talentList ?? []).some((talent) => JOIN[talent.name]) && !nat(app?.dicePool?.force)) return;
    const rating = forceMax(actor);
    const swapRating = (name, skillName) => {
      const more = Math.max(...skillName.map((wanted) => rankOf(actor, wanted)), 0);
      const gain = name === "Knowledge is Strength" ? more : more - rating;
      if (has(actor, name) && gain > 0) offer({ key: `tf-rating-${slug(name)}`, talent: name, label: t("Option.Rating", { count: gain }), period: "session", forceMore: gain });
    };
    swapRating("Knowledge is Power", ["Knowledge (Lore)", "Lore"]);
    swapRating("Knowledge is Strength", ["Knowledge (Warfare)", "Warfare"]);
    swapRating("Survival of the Fittest", ["Survival"]);
  }

  static _sides() {
    return ["light", "dark"].map((value) => ({ value, label: t(`Option.${value}`) }));
  }

  /** A melee weapon thrown: the difficulty of the range, and the target's ranged defence in place of its melee one. */
  static _asRanged(pool, own, targets) {
    const [target] = targets;
    if (!own || !target) return;
    const band = RangeBands.measure(own, target)?.band;
    const change = { short: -1, medium: 0, long: 1 }[band] ?? 0;
    if (change > 0) pool.difficulty = nat(pool.difficulty) + 1;
    else if (change < 0 && nat(pool.difficulty)) pool.difficulty -= 1;
    try {
      if (!game.settings.get("starwarsffg", "useDefense")) return;
    } catch (err) {
      return;
    }
    const defence = target.actor.system?.stats?.defence ?? {};
    pool.setback = Math.max(0, nat(pool.setback) + nat(defence.ranged) - nat(defence.melee));
  }

  /** Symbols from standing talents and markers (ForceEffects.layer). */
  static layer(actor, _app, { isCheck }) {
    const out = [];
    if (!this.enabled) return out;
    if (isCheck && has(actor, "Empty Soul") && this.burden(actor) <= 2) out.push([{ light: 1, dark: 1 }, "Empty Soul"]);
    return out;
  }

  /** The encumbrance of what a character carries. */
  static burden(actor) {
    return nat(actor?.system?.stats?.encumbrance?.value);
  }

  /** Dice around a check that come from the roller's own talents (TalentCombat.situation). */
  static situation(actor, weapon, skill, out) {
    if (!this.enabled || !weapon || weapon.flags?.starwarsffg?.forceAttack) return;
    const rating = forceMax(actor);
    if (rating && skill === "brawl" && has(actor, "Acklay's Scything Strike")) {
      out.pierce = nat(out.pierce) + rating;
      (out.pierceFrom ??= []).push("Acklay's Scything Strike");
      out.lines.push(t("Lines.Acklay", { count: rating }));
    }
  }

  /** Before the roll: what the ticked options do once it is made. */
  static beforeRoll(app) {
    const choices = Object.values(app?._talentChoices ?? {}).map((choice) => ({ choice, option: app._talentOptionList?.find((entry) => entry.key === choice.key) })).filter(({ option }) => option);
    return {
      conflict: choices.filter(({ choice }) => choice.key === "tf-alchemical-arts" && choice.mode === "dark").reduce((sum, { choice }) => sum + nat(choice.count), 0),
      stars: choices.map(({ option }) => option.data?.stars).filter(Boolean),
      invigorate: choices.map(({ option }) => option.data?.invigorate && { dice: option.data.invigorate, actorUuid: option.actorUuid }).filter(Boolean),
    };
  }

  static async afterAnyRoll(actor, plan, message) {
    if (!plan) return;
    await gainConflict(actor, plan.conflict);
    const holders = new Map();
    for (const entry of plan.stars) holders.set(entry.tool, { ...entry, dice: entry.dice + (holders.get(entry.tool)?.dice ?? 0) });
    for (const entry of holders.values()) await asGM("release", entry);
    for (const { actorUuid } of plan.invigorate) {
      const ally = await fromUuid(actorUuid);
      if (ally && !ally.isOwner) await asGM("invigorated", { actorUuid }, false);
    }
    if (plan.invigorate.length) await CheckOutcome.settle(message, "invigorate", { invigorate: plan.invigorate.map(({ dice, actorUuid }) => ({ dice, actorUuid })) });
  }

  /** The Force dice allies add to a check, rolled again with it. */
  static async _invigorate({ invigorate }, { message, symbolsKept }) {
    if (symbolsKept) return;
    for (const { dice, actorUuid } of invigorate) {
      const die = await new Roll(`${dice}df`).evaluate().catch(() => null);
      const ally = await fromUuid(actorUuid);
      const pips = { light: 0, dark: 0 };
      for (const result of die?.dice?.[0]?.results ?? []) {
        const face = CONFIG.FFG.FORCE_RESULTS?.[result.result];
        pips.light += nat(face?.light);
        pips.dark += nat(face?.dark);
      }
      await this.rewrite(message, { success: pips.light, threat: pips.dark }, "invigorate");
      await postLines([t("Done.invigorate", { name: ally?.name ?? "", light: pips.light, dark: pips.dark })], { speaker: ChatMessage.getSpeaker({ actor: ally }), whisperLike: message, icon: "fa-solid fa-jedi" });
    }
  }

  /* -------------------------------------------- */
  /*  Roll cards                                  */
  /* -------------------------------------------- */

  /** The talents whose Force points this card can buy something with, as a power of its own. */
  static virtualPower(message, actor) {
    if (!this.enabled || !actor || !ForcePoints.enabled) return null;
    const flags = message.flags?.starwarsffg ?? {};
    const names = new Set();
    for (const key of flags.talentOptions ?? []) if (String(key).startsWith("tf-") && nameOf(key.slice(3))) names.add(nameOf(key.slice(3)));
    const action = flags.talentAction;
    if (this.handles(action?.key) && SPENDS[action.talent]) names.add(action.talent);
    // the data set's own dice: every talent that names the skill
    const skill = flags.check?.skill;
    const data = ForcePoints.roll(message)?.data;
    if (skill && nat(actor.system?.skills?.[skill]?.force) > 0 && !flags.forceCheck) {
      const check = { actor, kind: norm(skill), item: data, weapon: data?.type === "weapon" ? data : null, engaged: false, forcePower: false };
      for (const [name, spec] of Object.entries(JOIN)) if (SPENDS[name] && !spec.swap && !spec.strain && !spec.ranged && !spec.quiet && has(actor, name) && spec.when(check)) names.add(name);
    }
    if (!names.size) return null;
    const upgrades = {};
    [...names].forEach((name, index) => (upgrades[`upgrade${index}`] = { name, description: SPENDS[name], islearned: true, visible: true }));
    return { id: ID, name: t("PowerName"), img: IMG, system: { description: "", upgrades } };
  }

  /** An activated spend that does something at once. */
  static async afterActivate(message, actor, record) {
    if (record.name !== "Disruptive Strike" || !record.points && !(record.light + record.dark)) return;
    const count = 1 + ForcePowers.record(message).list.filter((entry) => entry.itemId === ID && entry.name === record.name && entry.id !== record.id).length;
    await this._disrupt(message, actor, count);
  }

  static async afterUndo(message, actor, record) {
    if (record.itemId !== ID || record.name !== "Disruptive Strike") return;
    await this._disrupt(message, actor, ForcePowers.record(message).list.filter((entry) => entry.itemId === ID && entry.name === record.name && entry.id !== record.id).length);
  }

  static async _disrupt(message, actor, count) {
    for (const uuid of message.flags?.starwarsffg?.attack?.targets ?? []) {
      const token = await fromUuid(uuid).catch(() => null);
      const target = token?.actor ?? token;
      if (!(target instanceof Actor)) continue;
      await applyToTargetActor(target, { type: "remove-marker", key: "talent-tf-disrupted" });
      if (count) await mark(target, { key: "talent-tf-disrupted", name: t("Mark.disrupted", { name: actor.name }), img: IMG, flags: { forceSituation: [{ side: "own", attack: true, add: { failure: count }, use: "once" }] }, life: { encounter: true } });
    }
  }

  /** Makashi Finish: +10 for each Force point, on the Critical of this very attack. */
  static critBonus(message) {
    return 10 * ForcePowers.record(message).list.filter((record) => record.itemId === ID && norm(record.name) === "makashifinish").length;
  }

  /** Pips a card has left, less what its targets' Calming Aura and Total Suppression take. */
  static calmed(message, left) {
    if (!left.light && !left.dark) return left;
    const flags = message?.flags?.starwarsffg ?? {};
    const calm = nat(flags.forceCalm);
    if (!calm) return left;
    // what was used came off the top; only what is still there can be lost
    const rolled = ForcePoints.rolled(message);
    const usable = Math.max(0, rolled.light + rolled.dark - calm);
    const spent = rolled.light + rolled.dark - left.light - left.dark;
    let over = left.light + left.dark - Math.max(0, usable - spent);
    // the roller keeps the pips of their own side as long as they can
    const own = ForcePoints.isDarkSide(ForcePoints.rollerActor(message)) ? "dark" : "light";
    const other = own === "dark" ? "light" : "dark";
    const out = { ...left };
    for (const side of [other, own]) {
      const lost = Math.min(over, out[side]);
      out[side] -= lost;
      over -= lost;
    }
    return out;
  }

  /** What the targets of a Force roll take off its Force points, for the message's flags. */
  static calm(actor, app, pool) {
    if (!(nat(pool?.force) > 0) || !ForceEffects.isForceCheck(app, pool)) return {};
    const own = tokenOf(actor)?.document?.disposition;
    let calm = 0;
    let constrain = 0;
    let corrupt = null;
    for (const target of targetsOf(actor)) {
      if (own !== undefined && target.document.disposition === own) continue;
      let count = this.enabled && has(target.actor, "Calming Aura") ? 1 : 0;
      for (const effect of holding(target.actor, "forceCalm")) count += nat(flagsOf(effect).forceCalm);
      calm = Math.max(calm, count);
      for (const effect of holding(target.actor, "forceSuppress")) {
        const { constrain: strain, corrupt: max } = flagsOf(effect).forceSuppress;
        constrain = Math.max(constrain, nat(strain));
        if (nat(max) > nat(corrupt?.max)) corrupt = { by: flagsOf(effect).forceFx?.user ?? null, max: nat(max) };
      }
    }
    return { ...(calm ? { forceCalm: calm } : {}), ...(constrain ? { forceConstrain: constrain } : {}), ...(corrupt?.by ? { forceCorrupt: corrupt } : {}) };
  }

  /** Suppress's Constrain: the first dark side pip used against someone protected costs its user strain. */
  static async constrain(message, actor, dark) {
    const strain = nat(message?.flags?.starwarsffg?.forceConstrain);
    if (!strain || !dark || message.flags.starwarsffg.forceConstrained) return;
    await message.update({ "flags.starwarsffg.forceConstrained": true });
    await chargeStrain(actor, strain);
    await postLines([t("Done.constrain", { name: actor.name, count: strain })], { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-jedi" });
  }

  /** Suppress's Corrupt: its user turns light side pips of the card dark. */
  static async _corrupt(message) {
    const { by, max } = message.flags.starwarsffg.forceCorrupt;
    const actor = await fromUuid(by).catch(() => null);
    const { light } = ForcePoints.remaining(message);
    if (!actor?.isOwner || !light) return;
    const count = await askCount("Suppress", t("Ask.corrupt"), Math.min(light, nat(max)));
    if (!count) return;
    await chargeStrain(actor, 2);
    await gainConflict(actor, 2);
    await this.rewrite(message, { light: -count, dark: count }, "corrupt");
    await postLines([t("Done.corrupt", { name: actor.name, count })], { speaker: ChatMessage.getSpeaker({ actor }), whisperLike: message, icon: "fa-solid fa-jedi" });
  }

  /** Symbols (or pips) written into a roll after it was made. */
  static async rewrite(message, change, from) {
    if (!message.isOwner) return asGM("rewrite", { messageId: message.id, change, from });
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => JSON.parse(source)?.hasFFG);
    if (index < 0) return false;
    const data = JSON.parse(rolls[index]);
    const ffg = data.ffg;
    const types = { success: ["Success", "[SU]"], failure: ["Failure", "[FA]"], advantage: ["Advantage", "[AD]"], threat: ["Threat", "[TH]"], light: ["Light", "[LI]"], dark: ["Dark", "[DA]"] };
    const opposite = { success: "failure", failure: "success", advantage: "threat", threat: "advantage" };
    data.addedResults = Array.isArray(data.addedResults) ? data.addedResults : [];
    for (const [field, value] of Object.entries(change)) {
      if (!value || !types[field]) continue;
      if (opposite[field]) {
        const net = nat(ffg[field]) - nat(ffg[opposite[field]]) + value;
        ffg[field] = Math.max(0, net);
        ffg[opposite[field]] = Math.max(0, -net);
      } else ffg[field] = Math.max(0, nat(ffg[field]) + value);
      data.addedResults.push({ type: types[field][0], symbol: types[field][1], value: Math.abs(value), negative: value < 0, source: "talent", postRoll: true });
    }
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls, [`flags.starwarsffg.forceTalents.${from}`]: true });
    return true;
  }

  static _card(message) {
    if (!this.enabled || !message || message.isContentVisible === false || message.flags?.starwarsffg?.destinyRerolledAs || message.flags?.core?.initiativeRoll) return null;
    if (!(ForcePoints.roll(message)?.terms ?? []).some((term) => term?.constructor?.DENOMINATION === "f")) return null;
    const actor = ForcePoints.rollerActor(message);
    if (!actor || !(game.user.isGM || actor.isOwner)) return null;
    return { actor, done: message.flags?.starwarsffg?.forceTalents ?? {}, rolled: ForcePoints.rolled(message), left: ForcePoints.remaining(message) };
  }

  /** The buttons a card gets (talent-actions.js draws them and catches their clicks). */
  static cardButtons(message) {
    const out = [];
    const flags = message?.flags?.starwarsffg ?? {};
    if (flags.forceCorrupt && !flags.forceTalents?.corrupt && ForcePoints.remaining(message).light) {
      const by = fromUuidSync(flags.forceCorrupt.by, { strict: false });
      if (by?.isOwner) out.push({ key: "tf-corrupt", icon: "fa-solid fa-circle-half-stroke", label: t("Card.corrupt", { name: by.name }) });
    }
    const card = this._card(message);
    if (!card) return out;
    const { actor, done, rolled, left } = card;
    const button = (key, icon, label) => out.push({ key: `tf-${key}`, icon: `fa-solid fa-${icon}`, label });
    if (has(actor, "Channel Agony") && !done.channelAgony) button("channelAgony", "droplet", t("Card.channelAgony", { max: talentRanks(actor, "Channel Agony") }));
    const skill = norm(message.flags?.starwarsffg?.check?.skill);
    if (has(actor, "Overwhelm Emotions") && !done.overwhelmEmotions && ["charm", "coercion", "deception"].includes(skill) && rolled.light + rolled.dark && ForcePowers._combined(message) && !message.flags?.starwarsffg?.forceCheck) button("overwhelmEmotions", "masks-theater", t("Card.overwhelmEmotions"));
    if (has(actor, "One With The Universe (Supreme)") && !done.universe && left.light + left.dark && this._universeRanks(actor) && !used(actor, "One With The Universe (Supreme)", "session")) button("universe", "yin-yang", t("Card.universe"));
    const coven = marker(actor, "talent-tf-coven");
    if (coven && !done.coven) button("coven", "people-group", t("Card.coven", { count: nat(flagsOf(coven).count) }));
    return out;
  }

  static async onCardButton(message, key) {
    if (key === "tf-corrupt") return message.flags?.starwarsffg?.forceTalents?.corrupt ? null : this._corrupt(message);
    const card = this._card(message);
    if (!card) return;
    const { actor, done, rolled, left } = card;
    const from = String(key).replace(/^tf-/, "");
    if (done[from]) return;
    const lines = [];
    if (from === "channelAgony") {
      const count = await askCount("Channel Agony", t("Ask.channelAgony"), talentRanks(actor, "Channel Agony"), { initial: 1 });
      if (!count) return;
      await harm([targetOf(actor)], "wounds", 2 * count);
      await this.rewrite(message, { dark: count }, from);
      lines.push(t("Done.channelAgony", { name: actor.name, wounds: 2 * count, count }));
    } else if (from === "overwhelmEmotions") {
      const good = norm(message.flags?.starwarsffg?.check?.skill) === "charm" ? "light" : "dark";
      const success = rolled[good];
      const failure = rolled[good === "light" ? "dark" : "light"];
      await this.rewrite(message, { success, failure }, from);
      lines.push(t("Done.overwhelmEmotions", { name: actor.name, success, failure }));
    } else if (from === "universe") {
      const ranks = this._universeRanks(actor);
      if (!ranks) return ui.notifications.warn(t("Errors.NoRanks"));
      const answer = await askForm("One With The Universe (Supreme)", t("Ask.universe"), [
        { name: "side", label: t("Field.Turn"), options: [{ value: "dark", label: t("Option.dark") }, { value: "light", label: t("Option.light") }].filter((option) => left[option.value]), value: left.dark ? "dark" : "light" },
        { name: "count", label: t("Field.Count"), min: 1, max: Math.min(ranks, Math.max(left.light, left.dark)), value: 1 },
      ]);
      const side = answer?.side === "light" ? "light" : "dark";
      const count = Math.min(nat(answer?.count), ranks, left[side]);
      if (!count) return;
      await chargeStrain(actor, count);
      await stampUse(actor, "One With The Universe (Supreme)", "session");
      await this.rewrite(message, side === "dark" ? { dark: -count, light: count } : { light: -count, dark: count }, from);
      lines.push(t(side === "dark" ? "Done.universeLight" : "Done.universeDark", { name: actor.name, count }));
    } else if (from === "coven") {
      const result = await this._coven(message, actor);
      if (!result) return;
      lines.push(result);
    }
    if (lines.length) await postLines(lines, { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-jedi" });
  }

  /** "Light Side 2": a Force die's face in words. */
  static _faceText(face) {
    return ["light", "dark"].filter((side) => nat(face?.[side])).map((side) => `${t(`Option.${side}`)} ${nat(face[side])}`).join(", ") || "-";
  }

  static _universeRanks(actor) {
    return Math.max(rankOf(actor, "Astrogation"), rankOf(actor, "Knowledge (Science)"), rankOf(actor, "Science"));
  }

  /** Coven: some Force dice of the card rolled again. */
  static async _coven(message, actor) {
    const effect = marker(actor, "talent-tf-coven");
    const { used: spent } = ForcePoints.state(message);
    if (!effect || !message.isOwner || spent.light || spent.dark) return ui.notifications.warn(t("Errors.CardSpent")) && null;
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => JSON.parse(source)?.hasFFG);
    const data = JSON.parse(rolls[index] ?? "{}");
    const term = data.terms?.find((candidate) => candidate.class === "ForceDie");
    if (!term) return null;
    const faceOf = (result) => CONFIG.FFG.FORCE_RESULTS?.[result] ?? {};
    const max = Math.min(nat(flagsOf(effect).count), term.results.length);
    const answer = await askChoices({ title: "Coven", hint: t("Ask.coven", { max }), max, choices: term.results.map((result, position) => ({ value: String(position), label: this._faceText(faceOf(result.result)) })) });
    if (!answer?.values.length) return null;
    const cls = game.ffg.diceterms.find((candidate) => candidate.name === "ForceDie");
    for (const value of answer.values) {
      const position = Number(value);
      const fresh = new cls({ number: 1 });
      await fresh.evaluate();
      const [rolled] = fresh.results;
      const before = faceOf(term.results[position].result);
      const after = faceOf(rolled.result);
      for (const side of ["light", "dark"]) data.ffg[side] = Math.max(0, nat(data.ffg[side]) + nat(after[side]) - nat(before[side]));
      term.results[position] = { ...term.results[position], result: rolled.result, ffg: rolled.ffg ?? after };
      if (term.ffg) for (const side of ["light", "dark"]) term.ffg[side] = Math.max(0, nat(term.ffg[side]) + nat(after[side]) - nat(before[side]));
    }
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls, "flags.starwarsffg.forceTalents.coven": true });
    await applyToTargetActor(actor, { type: "remove-marker", key: "talent-tf-coven" });
    return t("Done.covenReroll", { name: actor.name, count: answer.values.length });
  }

  /** What a missed attack's Triumph or advantage buys. */
  static spendOptions(message, { attack, roller }) {
    if (!this.enabled || !attack || attack.hit || !roller) return [];
    const skill = norm(message.flags?.starwarsffg?.check?.skill);
    const out = [];
    const offer = (name, fits) => fits && has(roller, name) && out.push({ id: `talent-tf-${slug(name)}`, group: "talent", title: name, description: t(`Spend.${slug(name)}`), costs: { advantage: 3, triumph: 1 }, max: 1, target: "self", automation: null });
    offer("Force Assault", saberSkills(roller, "Force Assault").includes(skill));
    offer("Unity Assault", true);
    return out;
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  /** The marker holding the dice of a talent. */
  static commitment(actor, talent) {
    return (actor?.effects ?? []).find((effect) => !effect.disabled && flagsOf(effect).forcePower?.key === `tf:${slug(talent)}`) ?? null;
  }

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => out.push({ key: `tf-${key}`, talent, label: talent, icon: `fa-solid fa-${icon}`, tooltip: t(`Pilot.${key}`), ...extra });
    for (const [key, [talent, , , period]] of Object.entries(CHECKS)) if (has(actor, talent)) entry(key, talent, "dice-d20", { action: true, ...(period ? { used: used(actor, talent, period) } : {}) });
    for (const [key, [talent, period]] of Object.entries(ROLLS)) if (has(actor, talent)) entry(key, talent, "jedi", { ...(key === "livingHolocron" ? { action: true } : {}), ...(period ? { used: used(actor, talent, period) } : {}) });
    for (const [key, spec] of Object.entries(COMMITS)) {
      if (!has(actor, spec.talent)) continue;
      const held = this.commitment(actor, spec.talent);
      if (held) entry(`${key}End`, spec.talent, "hand-holding", { label: t("End", { talent: spec.talent }), tooltip: t("Pilot.end"), active: true });
      else entry(key, spec.talent, "hand-fist", { ...(spec.action ? { action: true } : spec.free ? {} : { maneuver: true }), ...(spec.period ? { used: used(actor, spec.talent, spec.period) } : {}) });
    }
    const simple = (key, talent, icon, period, extra = {}) => has(actor, talent) && entry(key, talent, icon, { ...(period ? { used: used(actor, talent, period) } : {}), ...extra });
    simple("fontOfPower", "Font of Power", "sun", "session", { action: true, active: !!marker(actor, "talent-tf-font") });
    simple("ichorReserve", "Ichor Reserve", "flask", "session", { maneuver: true });
    simple("powerFromPain", "Power From Pain", "heart-crack", "session");
    simple("onceALearner", "Once A Learner", "graduation-cap", null, { action: true });
    simple("forewarning", "Forewarning", "shield-halved", null, { action: true });
    simple("coven", "Coven", "people-group", null, { maneuver: true, active: !!marker(actor, "talent-tf-coven") });
    simple("shroud", "Shroud", "eye-slash", null, { active: !!marker(actor, "talent-tf-shroud") });
    simple("forceAlly", "The Force Is My Ally", "jedi", "session");
    simple("onlyForce", "There Is Only The Force", "jedi", "session");
    simple("disarming", "Disarming Personality (Supreme)", "dove", "session");
    simple("nowTheMaster", "Now the Master", "crown", "session");
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const key = String(fullKey).replace(/^tf-/, "");
    const maneuver = async () => (await (pilot.spendManeuver ?? (async () => true))()) !== false;
    if (CHECKS[key]) return this._check(actor, key, pilot);
    if (ROLLS[key]) return this._rollForce(actor, key, pilot);
    if (COMMITS[key]) return this._commit(actor, key, pilot, maneuver);
    if (key.endsWith("End") && COMMITS[key.slice(0, -3)]) {
      const { talent } = COMMITS[key.slice(0, -3)];
      const dice = await ForcePowers._release(actor, flagsOf(this.commitment(actor, talent)).tool);
      return say(actor, "released", { talent, count: dice });
    }
    const pseudo = this._context(actor, key);
    const once = async (talent, period) => {
      if (!(await mayUse(actor, talent, period))) return false;
      return true;
    };
    switch (key) {
      case "fontOfPower": {
        if (!(await once("Font of Power", "session"))) return;
        const dark = ForcePoints.isDarkSide(actor);
        await mark(actor, { key: "talent-tf-font", name: "Font of Power", img: IMG, flags: { forceArea: { band: "medium", light: dark ? 0 : 1, dark: dark ? 1 : 0, any: true } }, life: { encounter: true } });
        await stampUse(actor, "Font of Power", "session");
        await pilot.spendAction?.();
        return say(actor, dark ? "fontDark" : "fontLight");
      }
      case "ichorReserve":
        if (!(await once("Ichor Reserve", "session")) || !(await maneuver())) return;
        await chargeStrain(actor, 2);
        await mark(actor, { key: "talent-tf-ichor", name: "Ichor Reserve", img: IMG, changes: [add("system.stats.forcePool.max", 1)], life: { encounter: true } });
        await stampUse(actor, "Ichor Reserve", "session");
        return say(actor, "ichorReserve");
      case "powerFromPain": {
        const crits = actor.items.filter((item) => item.type === "criticalinjury").length;
        if (!crits) return ui.notifications.warn(t("Errors.NoInjury"));
        if (!(await once("Power From Pain", "session"))) return;
        await payDestiny(actor);
        await mark(actor, { key: "talent-tf-pain", name: "Power From Pain", img: IMG, changes: [add("system.stats.forcePool.max", crits)], life: { encounter: true } });
        await stampUse(actor, "Power From Pain", "session");
        return say(actor, "powerFromPain", { count: crits });
      }
      case "onceALearner": {
        const [token] = targetsOf(actor);
        if (!token) return ui.notifications.warn(effectText("Errors.NoTarget"));
        warnBand(actor, token, "short");
        await chargeStrain(actor, 4);
        const rating = forceMax(actor);
        await mark(token.actor, { key: "talent-tf-learner", name: "Once A Learner", img: IMG, changes: [add("system.stats.forcePool.max", rating)], life: { thisRound: true } });
        await pilot.spendAction?.();
        return say(actor, "onceALearner", { target: token.name, count: rating });
      }
      case "forewarning": {
        const targets = await pick(pseudo, { max: Infinity, band: "medium", side: "ally", area: true, title: "Forewarning" });
        if (!targets) return;
        const rating = forceMax(actor);
        // "until they act": to the start of each one's next turn
        for (const target of targets) await mark(target.actor, { key: "talent-tf-forewarning", name: "Forewarning", img: IMG, changes: [add("system.stats.defence.melee", rating), add("system.stats.defence.ranged", rating)], life: { untilNextTurnStart: true, turnOf: target.actor.uuid } });
        await pilot.spendAction?.();
        return say(actor, "forewarning", { names: namesOf(targets), count: rating });
      }
      case "coven": {
        const own = tokenOf(actor);
        const count = own ? tokensNear(own, { side: "ally", band: "short" }).filter((token) => has(token.actor, "Coven")).length : 0;
        if (!count) return ui.notifications.warn(t("Errors.NoCoven"));
        if (!(await maneuver())) return;
        await mark(actor, { key: "talent-tf-coven", name: "Coven", img: IMG, flags: { count }, life: { encounter: true } });
        return say(actor, "coven", { count });
      }
      case "shroud":
        await payDestiny(actor);
        await mark(actor, { key: "talent-tf-shroud", name: "Shroud", img: IMG, life: { encounter: true } });
        return say(actor, "shroud");
      case "forceAlly":
        if (!(await once("The Force Is My Ally", "session"))) return;
        await chargeStrain(actor, 2);
        await stampUse(actor, "The Force Is My Ally", "session");
        return say(actor, "forceAlly");
      case "onlyForce":
        if (!(await once("There Is Only The Force", "session"))) return;
        await payDestiny(actor);
        await stampUse(actor, "There Is Only The Force", "session");
        return say(actor, "onlyForce");
      case "disarming": {
        if (!(await once("Disarming Personality (Supreme)", "session"))) return;
        const targets = await pick(pseudo, { max: 2 * forceMax(actor), side: "enemy", area: true, title: "Disarming Personality (Supreme)" });
        if (!targets) return;
        await payDestiny(actor);
        for (const target of targets) await mark(target.actor, { key: "talent-tf-disarmed", name: t("Mark.disarmed", { name: actor.name }), img: IMG, life: { encounter: true } });
        await stampUse(actor, "Disarming Personality (Supreme)", "session");
        return say(actor, "disarming", { names: namesOf(targets) });
      }
      case "nowTheMaster":
        if (!(await once("Now the Master", "session"))) return;
        await stampUse(actor, "Now the Master", "session");
        return say(actor, "nowTheMaster");
    }
  }

  /** A talent as force-effects.js' pick() and put() know a power. */
  static _context(actor, name) {
    return { message: null, actor, power: { id: null, name, img: IMG }, kind: "", list: [], applied: [] };
  }

  static async _check(actor, key, pilot) {
    const [talent, skills, difficulty, period, force, extra = {}] = CHECKS[key];
    if (period && !(await mayUse(actor, talent, period))) return;
    if (key === "againstAllOdds" && /once per session/i.test(textOf(actor, talent)) && !(await mayUse(actor, talent, "session"))) return;
    const opposed = typeof difficulty === "string";
    let target = null;
    if (opposed || extra.target) {
      target = oneTarget(actor);
      if (!target) return;
      warnBand(actor, target, key === "tearAsunder" ? "medium" : "short");
    }
    if (key === "tearAsunder" && marker(target.actor, "talent-tf-asunder")) return ui.notifications.warn(t("Errors.OncePerFoe", { name: target.name }));
    if (key === "slipperyMinded" && !actor.effects.some((effect) => flagsOf(effect).forceFx && flagsOf(effect).forceFx.user !== actor.uuid)) ui.notifications.info(t("Errors.NoPowerOnYou"));
    const names = key === "strategicForm" ? saberSkills(actor, talent).map((name) => (name === "melee" ? "Melee" : "Lightsaber")).slice(0, 1) : skills;
    // the data set names one of a talent's possible skills
    const named = names.filter((name) => textOf(actor, talent).toLowerCase().includes(name.replace(/^Knowledge \((.*)\)$/, "$1").toLowerCase()));
    return rollTalentCheck(actor, {
      key: `tf-${key}`,
      talent,
      skills: named.length && key !== "strategicForm" ? named : names,
      difficulty: opposed ? 2 : difficulty,
      opposed: opposed ? { actor: target.actor, skill: difficulty } : null,
      force: force ? forceFree(actor) : 0,
      asManeuver: key === "secretLore" && has(actor, "Secret Lore (Supreme)") && Boolean(await askCount("Secret Lore (Supreme)", game.i18n.localize("SWFFG.TalentUpgrades.SecretLoreManeuver"), 1)),
      period: period ?? (key === "againstAllOdds" && /once per session/i.test(textOf(actor, talent)) ? "session" : null),
      pilot,
      data: target ? { targetUuid: target.document.uuid, targetName: target.name } : {},
    });
  }

  /** A roll of the free Force dice alone. */
  static async _rollForce(actor, key, pilot) {
    const [talent, period, { apply, destiny }] = ROLLS[key];
    if (period && !(await mayUse(actor, talent, period))) return;
    const force = forceFree(actor);
    if (!force) return ui.notifications.warn(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
    if (key === "terrifyingKill" && !targetsOf(actor).length) return ui.notifications.warn(effectText("Errors.NoTarget"));
    if (destiny) await payDestiny(actor);
    return DiceHelpers.displayRollDialog(await actor.sheet.getData(), new DicePoolFFG({ force }), `${game.i18n.localize("SWFFG.Rolling")} ${talent}`, talent, { name: talent, type: "talent" }, talent, undefined, {
      messageFlags: { talentAction: { key: `tf-${key}`, talent, actorUuid: actor.uuid, pips: true, ...(apply ? {} : { done: true }), targetUuid: targetsOf(actor)[0]?.document.uuid ?? null } },
      onRolled: async () => {
        if (period) await stampUse(actor, talent, period);
        if (key === "livingHolocron") {
          if (has(actor, "Living Holocron (Improved)") && (await askCount("Living Holocron (Improved)", t("Ask.asManeuver"), 1))) {
            await chargeStrain(actor, 2);
            await pilot.spendManeuver?.();
          } else await pilot.spendAction?.();
        } else if (destiny) await pilot.spendManeuver?.();
      },
    });
  }

  static async _commit(actor, key, pilot, maneuver) {
    const spec = COMMITS[key];
    const { talent } = spec;
    if (spec.period && !(await mayUse(actor, talent, spec.period))) return;
    const free = forceFree(actor);
    const max = Math.min(free, spec.max === "ranks" ? talentRanks(actor, talent) : spec.max === "rating" ? forceMax(actor) : spec.max === "stealth" ? rankOf(actor, "Stealth") : spec.max);
    if (max < (spec.min ?? 1)) return ui.notifications.warn(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
    let target = null;
    if (key === "markedForDeath") {
      target = oneTarget(actor);
      if (!target) return;
      // "cannot use this talent again until the original target is incapacitated or the session ends"
      const last = await fromUuid(flagsOf(actor).markedForDeath ?? "").catch(() => null);
      const stat = last?.system?.stats?.wounds;
      const down = !last || (nat(stat?.max) && nat(stat?.value) > nat(stat?.max)) || last.effects.some((effect) => effect.statuses?.has("dead") || effect.statuses?.has("unconscious"));
      if (!down && !(await mayUse(actor, talent, "session"))) return;
    }
    let vehicle = null;
    if (key === "intuitiveEvasion") {
      vehicle = this.vehicleOf(actor);
      if (!vehicle) return ui.notifications.warn(t("Errors.NoVehicle"));
    }
    let item = null;
    if (["reinforceItem", "imbueItem"].includes(key)) {
      const items = actor.items.filter((entry) => ["weapon", "armour", ...(key === "imbueItem" ? ["gear"] : [])].includes(entry.type));
      if (!items.length) return ui.notifications.warn(t("Errors.NoItem"));
      const answer = await askForm(talent, "", [{ name: "item", label: effectText("Field.Item"), options: items.map((entry) => ({ value: entry.id, label: entry.name })), value: items[0].id }]);
      item = actor.items.get(answer?.item);
      if (!item) return;
    }
    // Cloaked in the Force asks where the character is too
    const cloak = key === "cloaked" ? await askForm(talent, t("Ask.cloaked"), [
      { name: "dice", label: t("Ask.dice"), min: 1, max, value: max },
      { name: "where", label: t("Field.Where"), options: [{ value: "", label: t("Option.Anywhere") }, { value: "wild", label: t("Option.Wilderness") }], value: "" },
    ]) : null;
    if (key === "cloaked" && !cloak) return;
    const dice = cloak ? Math.clamp(nat(cloak.dice), 0, max) : max > (spec.min ?? 1) ? await askCount(talent, t("Ask.dice"), max, { initial: 1 }) : spec.min ?? 1;
    if (!dice) return;
    if (!spec.free && !spec.action && !(await maneuver())) return;
    if (spec.action) await pilot.spendAction?.();
    const strain = spec.strain === "dice" ? dice : nat(spec.strain);
    if (strain) await chargeStrain(actor, strain);
    const flags = spec.tick ? { forceTick: { strain: spec.tick } } : {};
    let changes = [];
    if (key === "forceProtection") changes = [add("system.stats.soak.value", dice)];
    if (key === "indomitableWill") flags.forceReduction = dice;
    if (key === "dreadPresence") flags.forceSituation = [{ side: "aura", band: "short", attack: true, add: { threat: dice } }];
    if (cloak) {
      flags.cloakedInTheForce = { failure: dice, ...(cloak.where === "wild" ? { threat: dice } : {}) };
      flags.forceSituation = [{ side: "against", skills: ["perception", "vigilance"], add: flags.cloakedInTheForce }];
    }
    if (key === "overwhelmingAura") {
      changes = skillChanges(actor, "advantage", dice, SOCIAL);
      flags.forceSituation = [{ side: "aura", band: "short", skills: SOCIAL, add: { threat: dice } }];
    }
    // "every full encounter": the one already being fought does not count
    if (key === "healingTrance") flags.forceTrance = { encounter: encounterCounter() + (activeCombat()?.started ? 1 : 0), ranks: talentRanks(actor, talent) };
    if (key === "reinforceItem") {
      const { default: ImprovisedWeapons } = await import("./improvised-weapons.js");
      const quality = await ImprovisedWeapons._qualityEntry("Cortosis", null, item.type === "weapon" ? "weapon" : "armour");
      quality._id ??= foundry.utils.randomID();
      await item.update({ "system.itemmodifier": [...(item._source.system?.itemmodifier ?? []), quality] });
      flags.forceQuality = { uuid: item.uuid, id: quality._id, name: quality.name };
    }
    const tool = await ForcePowers._commit(actor, { itemId: null, power: t("PowerName"), img: IMG, key: `tf:${slug(talent)}`, name: item ? `${talent} (${item.name})` : talent, dice, text: "", held: { changes, flags } });
    if (target) await mark(target.actor, { key: "talent-tf-marked", name: t("Mark.marked", { name: actor.name }), img: IMG, flags: { forceSustain: tool, forceFx: { power: talent, item: null, user: actor.uuid }, forceSituation: [{ side: "against", by: actor.uuid, attack: true, add: { advantage: 2 } }] } });
    if (vehicle) await mark(vehicle, { key: "talent-tf-evasion", name: talent, img: IMG, flags: { forceSustain: tool, forceFx: { power: talent, item: null, user: actor.uuid }, incomingUpgrades: dice } });
    if (key === "markedForDeath") {
      await actor.update({ "flags.starwarsffg.markedForDeath": target.actor.uuid });
      await stampUse(actor, talent, "session");
    }
    if (spec.period) await stampUse(actor, talent, spec.period);
    return say(actor, "committed", { talent, count: dice, target: target?.name ?? item?.name ?? "" });
  }

  /** The vehicle a character crews: the one on this scene first. */
  static vehicleOf(actor) {
    const crewed = (vehicle) => vehicle?.type === "vehicle" && (vehicle.flags?.starwarsffg?.crew ?? []).some?.((member) => member?.actor_id === actor.id);
    return (canvas?.tokens?.placeables ?? []).map((token) => token.actor).find(crewed) ?? game.actors.find(crewed) ?? null;
  }

  /* -------------------------------------------- */
  /*  Apply on a talent's card                    */
  /* -------------------------------------------- */

  static async apply(message, actor, flag, ffg) {
    const key = String(flag.key).replace(/^tf-/, "");
    const talent = flag.talent;
    const net = nat(ffg.success);
    const left = ForcePoints.remaining(message);
    const pips = left.light + left.dark;
    const token = flag.targetUuid ? await fromUuid(flag.targetUuid).catch(() => null) : null;
    const target = token?.actor ? targetOf(token.actor, token.object ?? null) : null;
    const ctx = this._context(actor, talent);
    const line = (name, data) => ({ lines: [t(`Done.${name}`, { name: actor.name, ...data })] });
    /** Ask how many Force points to use, and charge them. */
    const points = async (label, max, least = 0) => {
      if (max < Math.max(1, least)) return 0;
      const answer = await askForm(talent, label, [{ name: "count", label: t("Field.Points"), min: least, max, value: max }]);
      if (!answer) return null;
      const count = Math.clamp(nat(answer.count), least, max);
      if (count) await spendForcePips(message, actor, left, count);
      return count;
    };
    switch (key) {
      case "oneUniverse": {
        const dark = nat(ffg.threat) > 0;
        const improved = has(actor, "One With The Universe (Improved)") && (nat(ffg.advantage) >= 3 || nat(ffg.triumph));
        await mark(actor, { key: "talent-tf-universe", name: "One With The Universe", img: IMG, flags: { forceCheck: { [dark ? "dark" : "light"]: 1, ...(improved ? { combined: { success: 1 } } : {}) } }, life: { encounter: true } });
        return line(dark ? "oneUniverseDark" : "oneUniverse");
      }
      case "slipperyMinded": {
        const count = await asGM("freeOf", { actorUuid: actor.uuid }, actor.isOwner);
        return line(count ? "slipperyMinded" : "slipperyNothing");
      }
      case "strategicForm": {
        const more = await points(t("Ask.strategicForm"), pips);
        if (more === null) return null;
        const targets = await pick(ctx, { max: 1 + more, band: "short", side: "enemy", area: true, title: talent });
        if (!targets) return null;
        for (const entry of targets) await mark(entry.actor, { key: "talent-tf-strategic", name: t("Mark.strategic", { name: actor.name }), img: IMG, life: { rounds: 1 } });
        return line("strategicForm", { names: namesOf(targets) });
      }
      case "condemnation": {
        if (!target) return null;
        const strain = await points(t("Ask.condemnation"), pips);
        if (strain === null) return null;
        const threat = 1 + Math.max(0, Math.floor((net - 1) / 2));
        const failure = Math.floor(nat(ffg.advantage) / 2) + nat(ffg.triumph) > 0 ? 1 : 0;
        const changes = [...skillChanges(target.actor, "threat", threat, SOCIAL), ...(failure ? skillChanges(target.actor, "failure", failure, SOCIAL) : [])];
        await mark(target.actor, { key: "talent-tf-condemned", name: talent, img: IMG, changes, life: { encounter: true } });
        if (strain) await harm([target], "strain", strain);
        return line("condemnation", { target: target.name, threat, failure, strain });
      }
      case "fogOfWar": {
        // medium range for the first point, then long and extreme
        const count = await points(t("Ask.fogOfWar"), Math.min(pips, 3), 1);
        if (!count) return pips ? null : ui.notifications.warn(t("Errors.NoPoints")) && null;
        const targets = await pick(ctx, { max: Infinity, band: BANDS[count + 1], side: "ally", self: true, area: "self", title: talent });
        if (!targets) return null;
        const concealment = Math.floor(nat(ffg.advantage) / 2);
        for (const entry of targets) {
          await mark(entry.actor, { statusId: STATUS.cover, life: { encounter: true } });
          for (let i = 0; i < concealment; i++) await applyToTargetActor(entry.actor, { type: "status", status: { statusId: CONCEALED } });
        }
        return line("fogOfWar", { names: namesOf(targets), count: concealment });
      }
      case "tearAsunder": {
        if (!target) return null;
        const soak = nat(target.actor.system?.stats?.soak?.value);
        const lines = [];
        if (pips >= 2) {
          const spend = await points(t("Ask.tearAsunder", { count: soak }), 2);
          if (spend === null) return null;
          if (spend >= 2) lines.push(t("Done.tearAsunder", { name: actor.name, target: target.name, wounds: (await harm([target], "wounds", soak), soak) }));
        }
        const down = Math.min(soak, Math.floor(nat(ffg.advantage) / 2) + (nat(ffg.advantage) < 2 ? nat(ffg.triumph) : 0));
        await mark(target.actor, { key: "talent-tf-asunder", name: talent, img: IMG, changes: down ? [add("system.stats.soak.value", -down)] : [], life: { encounter: true } });
        if (down) lines.push(t("Done.tearAsunderSoak", { target: target.name, count: down }));
        return { lines: lines.length ? lines : [t("Done.nothing", { name: actor.name, talent })] };
      }
      case "stabilize": {
        if (!target) return null;
        const below = nat(ffg.advantage) >= 4 || nat(ffg.triumph) ? Math.max(1, rankOf(actor, "Medicine")) : 1;
        for (const track of ["wounds", "strain"]) {
          const stat = target.actor.system?.stats?.[track];
          const over = nat(stat?.value) - (nat(stat?.max) - below);
          if (nat(stat?.max) && over > 0) await harm([target], track, -over);
        }
        const lines = [t("Done.stabilize", { name: actor.name, target: target.name, count: below })];
        if (pips) {
          const crits = target.actor.items.some((item) => item.type === "criticalinjury" && nat(item.system?.severity) <= pips) ? await pickCrits(target.actor, pips, 1, talent) : null;
          if (crits) {
            await spendForcePips(message, actor, left, Math.max(1, nat(crits[0].system?.severity)));
            await applyToTargetActor(target.actor, { type: "heal-crit", itemIds: [crits[0].id] });
            lines.push(t("Done.stabilizeCrit", { target: target.name, crit: crits[0].name }));
          }
        }
        return { lines };
      }
      case "purification": {
        const targets = await pick(ctx, { max: 1, band: "short", self: true, title: talent });
        if (!targets) return null;
        if (!pips) return ui.notifications.warn(t("Errors.NoPoints")) && null;
        const names = await endStatuses(targets[0], pips, talent);
        if (!names?.length) return null;
        await spendForcePips(message, actor, left, names.length);
        return line("purification", { target: targets[0].name, names: names.join(", ") });
      }
      case "comprehendTechnology": {
        const answer = await askForm(talent, t("Ask.comprehend"), [{ name: "skill", label: effectText("Field.Skill"), options: skillOptions(actor) }]);
        if (!answer) return null;
        const gain = Math.max(0, forceMax(actor) - rankOf(actor, answer.skill));
        await mark(actor, { key: "talent-tf-technology", name: talent, img: IMG, changes: gain ? [add(`system.skills.${answer.skill}.rank`, gain)] : [], life: { encounter: true } });
        return line("comprehend", { skill: game.i18n.localize(actor.system.skills[answer.skill]?.label ?? answer.skill), count: forceMax(actor) });
      }
      case "improvisedConcoction": {
        const count = await points(t("Ask.concoction"), pips);
        if (count === null) return null;
        return line("concoction", { count: charOf(actor, "Intellect") + net + count });
      }
      case "cavalry": {
        const vehicle = this.vehicleOf(actor);
        const rating = forceMax(actor);
        const better = nat(ffg.advantage) >= 4 || nat(ffg.triumph) > 0;
        const handling = Math.trunc(Number(vehicle?.system?.stats?.handling?.value) || 0);
        if (vehicle) await mark(vehicle, { key: "talent-tf-cavalry", name: talent, img: IMG, changes: rating !== handling ? [add("system.stats.handling.value", rating - handling)] : [], life: { encounter: true } });
        if (better) await mark(actor, { key: "talent-tf-cavalry", name: talent, img: IMG, changes: skillChanges(actor, "success", 1), life: { encounter: true } });
        return line(better ? "cavalryBetter" : "cavalry", { count: rating, vehicle: vehicle?.name ?? "" });
      }
      case "againstAllOdds": {
        const healed = await harm([targetOf(actor)], "wounds", -net);
        return line("againstAllOdds", { count: healed.length ? net : 0 });
      }
      case "livingHolocron": {
        const better = has(actor, "Living Holocron (Improved)") && pips >= 3;
        const count = await points(t(better ? "Ask.holocronImproved" : "Ask.holocron"), better ? 3 : Math.min(1, pips), 1);
        if (!count) return null;
        const skills = Object.entries(actor.system?.skills ?? {}).filter(([skillKey, skill]) => /knowledge/i.test(`${skillKey} ${skill.type ?? ""}`)).map(([skillKey]) => norm(skillKey));
        await mark(actor, { key: "talent-tf-holocron", name: talent, img: IMG, flags: { forceSituation: [{ side: "own", skills, add: { lessDifficulty: count >= 3 ? 2 : 1 } }] }, life: { encounter: true } });
        return line("livingHolocron", { count: count >= 3 ? 2 : 1 });
      }
      case "inspiringKill": {
        const count = await points(t("Ask.inspiringKill"), pips, 1);
        if (!count) return null;
        const targets = await pick(ctx, { max: Infinity, band: "medium", side: "ally", area: true, title: talent });
        if (!targets) return null;
        return line("inspiringKill", { names: (await harm(targets, "strain", -2 * count)).join(", ") || "-" });
      }
      case "terrifyingKill": {
        const count = await points(t("Ask.terrifyingKill"), pips, 1);
        if (!count || !token?.object) return null;
        const targets = tokensNear(token.object, { side: "any", band: "short" }).filter((other) => other.actor.uuid !== actor.uuid && other.actor.type !== "vehicle").map((other) => targetOf(other.actor, other));
        return line("terrifyingKill", { names: (await harm(targets, "strain", count)).join(", ") || "-" });
      }
      case "perfectCrime":
      case "secretLore":
      case "senseTheScene":
        return line(key);
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Soothing Presence                           */
  /* -------------------------------------------- */

  /** Force dice in a strain recovery check. */
  static soothingDice(actor) {
    return this.enabled && has(actor, "Soothing Presence") ? forceFree(actor) : 0;
  }

  /** After the recovery: light side pips as strain, with Improved Force points as wounds, for oneself or allies. */
  static async afterStrainRecovery(actor, message, ffg) {
    if (!this.enabled || !has(actor, "Soothing Presence")) return;
    const light = nat(ffg?.light);
    const dark = nat(ffg?.dark);
    const improved = has(actor, "Soothing Presence (Improved)");
    if (!light && !(improved && dark)) return;
    const answer = await askForm("Soothing Presence", t(improved ? "Ask.soothingImproved" : "Ask.soothing", { light, dark }), [
      { name: "strain", label: t("Field.Strain"), min: 0, max: light, value: light },
      ...(improved ? [{ name: "wounds", label: t("Field.WoundsLight"), min: 0, max: light, value: 0 }, { name: "dark", label: t("Field.WoundsDark"), min: 0, max: dark, value: 0 }] : []),
    ]);
    if (!answer) return;
    const wounds = Math.min(nat(answer.wounds), light);
    const strain = Math.min(nat(answer.strain), light - wounds);
    const darkUsed = Math.min(nat(answer.dark), dark);
    if (!strain && !wounds && !darkUsed) return;
    const max = has(actor, "Soothing Presence (Supreme)") ? Math.max(1, charOf(actor, "Willpower")) : 1;
    const targets = await pick(this._context(actor, "Soothing Presence"), { max, side: "ally", self: true, area: max > 1 && "self", foes: false, title: "Soothing Presence" });
    if (!targets) return;
    const lines = [];
    const healedWounds = await harm(targets, "wounds", -(wounds + darkUsed));
    const healedStrain = await harm(targets, "strain", -strain);
    if (healedStrain.length) lines.push(effectText("Done.strainHealed", { names: healedStrain.join(", ") }));
    if (healedWounds.length) lines.push(effectText("Done.woundsHealed", { names: healedWounds.join(", ") }));
    if (darkUsed) lines.push(effectText("Done.strainSuffered", { names: (await harm(targets, "strain", darkUsed)).join(", ") }));
    await postLines(lines.length ? lines : [t("Done.nothing", { name: actor.name, talent: "Soothing Presence" })], { ...speakerOf(actor), whisperLike: message });
  }

  /* -------------------------------------------- */
  /*  The active GM's part                        */
  /* -------------------------------------------- */

  /** Primal Wellspring: one more Force Rating while any die is committed. */
  static async _wellspring(actor) {
    if (!this.enabled) return;
    const key = "talent-tf-wellspring";
    const committed = nat(actor.system?.stats?.forcePool?.value) > 0 && has(actor, "Primal Wellspring");
    const present = marker(actor, key);
    if (committed && !present) await mark(actor, { key, name: "Primal Wellspring", img: IMG, changes: [add("system.stats.forcePool.max", 1)] });
    else if (!committed && present) await applyToTargetActor(actor, { type: "remove-marker", key });
  }

  /** Suppress: Stillness, every check of the user's upgraded once while every Force die is committed. */
  static async _stillness(actor) {
    const key = "talent-fx-stillness";
    const still = stillness(actor);
    const present = marker(actor, key);
    if (still && !present) await mark(actor, { key, name: t("Mark.stillness"), img: IMG, flags: { forceFx: { power: "Suppress", item: null, user: actor.uuid }, forceKeeps: true, forceSituation: [{ side: "own", add: { upgrade: 1 } }] } });
    else if (!still && present) await applyToTargetActor(actor, { type: "remove-marker", key });
  }

  /** An encounter ended: Healing Trance heals, if it held through all of it. */
  static async _encounterOver() {
    const now = encounterCounter();
    for (const actor of game.actors) {
      for (const effect of holding(actor, "forceTrance")) {
        const { encounter, ranks } = flagsOf(effect).forceTrance;
        if (nat(encounter) >= now) continue;
        const healed = await harm([targetOf(actor, null)], "wounds", -nat(ranks));
        await effect.update({ "flags.starwarsffg.forceTrance.encounter": now });
        if (healed.length) await postLines([t("Done.healingTrance", { names: healed.join(", ") })], speakerOf(actor));
        // Improved: a Resilience check for a Critical Injury (helpers/talent-upgrades.js)
        const row = healed.length ? TalentUpgrades.tranceRow(actor) : null;
        if (row) await postReactions([row], { speaker: ChatMessage.getSpeaker({ actor }) });
      }
    }
  }

  static register() {
    CheckOutcome.define("invigorate", (data, ctx) => this._invigorate(data, ctx));
    const guard = (work) => work.catch((err) => CONFIG.logger?.warn?.("Force talents failed", err));
    Hooks.on("updateActor", (actor, changes) => {
      if (!game.users.activeGM?.isSelf || !foundry.utils.hasProperty(changes, "system.stats.forcePool")) return;
      guard(this._wellspring(actor).then(() => this._stillness(actor)));
    });
    Hooks.on("updateSetting", (setting) => {
      if (game.users.activeGM?.isSelf && setting?.key === "starwarsffg.recoveryEncounter") guard(this._encounterOver());
    });
  }
}
