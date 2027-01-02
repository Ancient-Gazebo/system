/**
 * Talent Automation, tier 4 (same toggle as helpers/talent-automation.js): action talents, card buttons,
 * and the markers they leave for an encounter or a session.
 *
 * Checks rolled from the Character Pilot's Talent Actions (their card gets an Apply button on a success;
 * the roll carries `flags.starwarsffg.talentAction`):
 *   Master of Arms          once per encounter, Hard Mechanics: a weapon within engaged range (own or an
 *                           ally's) gets one rated quality (not Breach, Concussive, Linked) +2 until the
 *                           encounter ends. Spend Results: Improved's extra action (2 advantage / a triumph,
 *                           once per encounter) and the GM's despair: the weapon malfunctions at the end.
 *   Stim Application        Average Medicine (Improved: Hard): an engaged ally +1 to a characteristic for the
 *                           encounter, suffering 4 strain (Improved: 1); Supreme: a triumph adds a second one.
 *   Negative Reinforcement  Hard Coercion / Leadership: up to Willpower characters suffer 1 strain; allies add
 *                           an advantage to their next check, foes a threat.
 *   Veiled Threats          Hard Coercion / Deception: up to Cunning foes within medium range have their next
 *                           check's difficulty upgraded; a triumph upgrades one of them for the encounter.
 *   Know Their Weakness     once per session, Hard Perception on a target within short range: the character's
 *                           social checks against it are downgraded per rank for the session (read by
 *                           helpers/talent-combat.js).
 *   Dirty Secrets           once per session, Hard Knowledge (Society) on a target: a failure on its social
 *                           checks for the encounter, and a threat per 2 advantage spent.
 *   Do No Harm              once per session, Hard Cool: combat checks may not target the character until the
 *                           encounter ends or it makes one itself.
 * Without a check:
 *   A Step Ahead            once per session, 2 strain: Cunning +1 for the encounter.
 *   Of Many Faces           once per session: an unranked skill +2 ranks, or two +1, until the next session.
 *   Directive               maneuver, once per round: strain up to ranks, an allied droid within short range
 *                           has its next check's ability upgraded as often (Improved, once per encounter:
 *                           one more droid per rank, medium range).
 *   Eye for Detail          a button on a successful Mechanics / Computers check: strain to turn successes into
 *                           advantage, up to ranks (all of them if the player likes: the check may then fail).
 * Spend Results:
 *   Willbreaker             melee attacks and Coercion checks: 3 advantage or a triumph, the target's Willpower
 *                           -1 for the encounter (to 1); another triumph makes it -2. Improved, once per
 *                           encounter: a target already at 1 is incapacitated for a Destiny Point.
 *
 * Encounter markers carry `flags.starwarsffg.talentEncounter` (the Encounter Recovery counter) and session
 * markers `talentSession`; the active GM sweeps them when the counter or the session moves on.
 */
import DiceHelpers from "./dice-helpers.js";
import DestinySession from "./destiny-session.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentCombat, { MARK, askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import TalentUses from "./talent-uses.js";
import TalentAttacks from "./talent-attacks.js";
import TalentTactics from "./talent-tactics.js";
import TalentReactions from "./talent-reactions.js";
import CharacteristicAbilities from "./characteristic-abilities.js";
import PcAbilities from "./pc-abilities.js";
import TalentMystic from "./talent-mystic.js";
import TalentSpy from "./talent-spy.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentMisc from "./talent-misc.js";
import TalentVeterans from "./talent-veterans.js";
import TalentSeeker from "./talent-seeker.js";
import TalentUpgrades from "./talent-upgrades.js";
import Traits from "./traits.js";
import GearRules from "./gear-rules.js";
import Substances from "./substances.js";
import ForceTalents from "./force-talents.js";
import SignatureAbilities from "./signature-abilities.js";
import { hasAbility } from "./unique-abilities.js";
import TextTalents from "./text-talents.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { markDeleted } from "./update-operators.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

const { DialogV2 } = foundry.applications.api;

const FLAG = "talentAction";
/** The part of a check's result its Apply button makes (dice/check-outcome.js). */
const APPLIED = "talentAction.applied";
const COUNTER = "recoveryEncounter";
const ITEM_QUERY = "starwarsffg.talentItem";
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const MASTER_SUPREME = "Master of Arms (Supreme)";
const NO_MASTER_OF_ARMS = ["breach", "concussive", "linked"];
/** Qualities without a rating, which imports still store as rank 1: nothing for Master of Arms to raise. */
const UNRATED = ["autofire", "cortosis", "inferior", "ion", "knockdown", "stundamage", "stunsetting", "sunder", "superior"];
const ITEM_STEPS = ["None", "Minor", "Moderate", "Major"];

const KEYS = Object.freeze({
  stim: "talent-stim",
  negativeReinforcement: "talent-negative-reinforcement",
  veiledThreats: "talent-veiled-threats",
  dirtySecrets: "talent-dirty-secrets",
  aStepAhead: "talent-a-step-ahead",
  ofManyFaces: "talent-of-many-faces",
  willbreaker: "talent-willbreaker",
});

const IMG = {
  stim: "icons/svg/regen.svg",
  negativeReinforcement: "icons/svg/terror.svg",
  veiledThreats: "icons/svg/hazard.svg",
  knowTheirWeakness: "icons/svg/eye.svg",
  dirtySecrets: "icons/svg/silenced.svg",
  doNoHarm: "icons/svg/angel.svg",
  aStepAhead: "icons/svg/upgrade.svg",
  ofManyFaces: "icons/svg/mystery-man.svg",
  willbreaker: "icons/svg/downgrade.svg",
};

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentActions.${key}`, data) : game.i18n.localize(`SWFFG.TalentActions.${key}`));

/** The Encounter Recovery counter: what encounter markers are stamped with. */
function encounter() {
  try {
    return Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", COUNTER))) || 1);
  } catch (err) {
    return 1;
  }
}

const session = () => DestinySession.state().session ?? "first";

/** A skill's key on an actor, by name or label. */
function skillKey(actor, name) {
  const skills = actor?.system?.skills ?? {};
  const wanted = normalize(name);
  return Object.keys(skills).find((key) => normalize(key) === wanted || normalize(game.i18n.localize(skills[key]?.label ?? "")) === wanted) ?? null;
}

function skillLabel(actor, key) {
  const label = actor?.system?.skills?.[key]?.label;
  return label ? game.i18n.localize(label) : key;
}

/** One change per skill of the actor, adding to a pool field (`advantage`, `threat`, `upgradeDifficulty`, ...). */
function skillChanges(actor, field, value = 1, only = null) {
  return Object.keys(actor?.system?.skills ?? {})
    .filter((key) => !only || only.includes(normalize(key)))
    .map((key) => ({ key: `system.skills.${key}.${field}`, type: AE_TYPES.ADD, value: String(value) }));
}

/** The FFG roll of a message. */
function ffgOf(message) {
  return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object")?.ffg ?? null;
}

/** An actor's characteristic value as prepared (Active Effects included). */
function characteristic(actor, name) {
  return Math.max(0, Number(actor?.system?.characteristics?.[name]?.value) || 0);
}

export default class TalentActions {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  /** Every automated talent button the Pilot shows for an actor (tiers 3 and 4). */
  static entries(actor) {
    // a grabbed minion may still try to break free (Swing 'Em Right Round)
    if (this.enabled && actor?.type === "minion") return PcAbilities.pilotEntries(actor);
    if (!this.enabled || !actor || !["character", "nemesis", "rival"].includes(actor.type)) return [];
    return [...TalentCombat.pilotEntries(actor), ...TalentUpgrades.pilotEntries(actor), ...Substances.pilotEntries(actor), ...TalentAttacks.pilotEntries(actor), ...this.pilotEntries(actor), ...TalentTactics.pilotEntries(actor), ...TalentReactions.pilotEntries(actor), ...PcAbilities.pilotEntries(actor), ...CharacteristicAbilities.pilotEntries(actor), ...TalentMystic.pilotEntries(actor), ...TalentSpy.pilotEntries(actor), ...TalentSwashbuckler.pilotEntries(actor), ...TalentMisc.pilotEntries(actor), ...TalentVeterans.pilotEntries(actor), ...TalentSeeker.pilotEntries(actor), ...ForceTalents.pilotEntries(actor), ...SignatureAbilities.pilotEntries(actor), ...GearRules.pilotEntries(actor), ...Traits.pilotEntries(actor), ...TextTalents.pilotEntries(actor)];
  }

  static pilotEntries(actor) {
    const out = [];
    const has = (name) => talentRanks(actor, name) > 0;
    const used = (talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
    const entry = (key, talent, icon, extra = {}) => out.push({ key, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    if (has("Master of Arms")) entry("masterOfArms", "Master of Arms", "fa-solid fa-screwdriver-wrench", { used: used("Master of Arms", "encounter"), action: true });
    if (has("Stim Application")) entry("stimApplication", "Stim Application", "fa-solid fa-syringe", { action: true });
    if (has("Negative Reinforcement")) entry("negativeReinforcement", "Negative Reinforcement", "fa-solid fa-hand-back-fist", { action: true });
    if (has("Veiled Threats")) entry("veiledThreats", "Veiled Threats", "fa-solid fa-mask", { action: true });
    if (has("Know Their Weakness")) entry("knowTheirWeakness", "Know Their Weakness", "fa-solid fa-magnifying-glass", { used: used("Know Their Weakness", "session"), action: true });
    if (has("Dirty Secrets")) entry("dirtySecrets", "Dirty Secrets", "fa-solid fa-user-secret", { used: used("Dirty Secrets", "session"), action: true });
    if (has("Do No Harm")) entry("doNoHarm", "Do No Harm", "fa-solid fa-dove", { used: used("Do No Harm", "session"), action: true, active: !!marker(actor, MARK.doNoHarm) });
    if (has("A Step Ahead")) entry("aStepAhead", "A Step Ahead", "fa-solid fa-chess-knight", { used: used("A Step Ahead", "session"), active: !!marker(actor, KEYS.aStepAhead) });
    if (has("Of Many Faces")) entry("ofManyFaces", "Of Many Faces", "fa-solid fa-masks-theater", { used: used("Of Many Faces", "session"), active: !!marker(actor, KEYS.ofManyFaces) });
    if (has("Directive")) entry("directive", "Directive", "fa-solid fa-robot", { used: used("Directive", "round"), maneuver: true });
    return out;
  }

  /**
   * Run an entry.
   * @param {Actor} actor
   * @param {string} key
   * @param {{spendManeuver?: Function, spendAction?: Function}} [pilot]  the Pilot's turn bookkeeping
   */
  static async run(actor, key, pilot = {}) {
    if (!actor?.isOwner) return;
    if (TalentCombat.pilotEntries(actor).some((entry) => entry.key === key)) return TalentCombat.run(actor, key, pilot);
    if (TalentAttacks.pilotEntries(actor).some((entry) => entry.key === key)) return TalentAttacks.run(actor, key, pilot);
    // tiers C and D (helpers/talent-tactics.js, talent-reactions.js)
    if (TalentTactics.handles(key)) return TalentTactics.run(actor, key, pilot);
    if (TalentReactions.handles(key)) return TalentReactions.run(actor, key, pilot);
    if (PcAbilities.handles(key)) return PcAbilities.run(actor, key, pilot);
    if (CharacteristicAbilities.handles(key)) return CharacteristicAbilities.run(actor, key, pilot);
    if (TalentMystic.handles(key)) return TalentMystic.run(actor, key, pilot);
    if (TalentSpy.handles(key)) return TalentSpy.run(actor, key);
    if (TalentSwashbuckler.handles(key)) return TalentSwashbuckler.run(actor, key, pilot);
    if (TalentMisc.handles(key)) return TalentMisc.run(actor, key, pilot);
    if (TalentVeterans.handles(key)) return TalentVeterans.run(actor, key, pilot);
    if (TalentSeeker.handles(key)) return TalentSeeker.run(actor, key, pilot);
    if (TalentUpgrades.handles(key)) return TalentUpgrades.run(actor, key, pilot);
    if (Traits.handles(key)) return Traits.run(actor, key);
    if (GearRules.handles(key)) return GearRules.run(actor, key, pilot);
    if (Substances.handles(key)) return Substances.run(actor, key, pilot);
    if (ForceTalents.handles(key)) return ForceTalents.run(actor, key, pilot);
    if (SignatureAbilities.handles(key)) return SignatureAbilities.run(actor, key, pilot);
    if (TextTalents.handles(key)) return TextTalents.run(actor, key, pilot);
    switch (key) {
      case "masterOfArms":
        if (!(await mayUse(actor, "Master of Arms", "encounter"))) return;
        // Supreme: any number of weapons, the difficulty upgraded once for each beyond the first
        if (talentRanks(actor, MASTER_SUPREME) > 0) {
          const weapons = await askCount(MASTER_SUPREME, game.i18n.localize("SWFFG.TalentUpgrades.MasterOfArms.Count"), 10, { initial: 1 });
          if (!weapons) return;
          return this._roll(actor, { key, talent: "Master of Arms", skills: ["Mechanics"], difficulty: 3, upgrades: weapons - 1, data: { weapons }, period: "encounter", pilot });
        }
        return this._roll(actor, { key, talent: "Master of Arms", skills: ["Mechanics"], difficulty: 3, period: "encounter", pilot });
      case "stimApplication":
        return this._stimRoll(actor, pilot);
      case "negativeReinforcement":
        return this._roll(actor, { key, talent: "Negative Reinforcement", skills: ["Coercion", "Leadership"], difficulty: talentRanks(actor, "Negative Reinforcement (Improved)") > 0 ? 2 : 3, pilot });
      case "veiledThreats":
        return this._roll(actor, { key, talent: "Veiled Threats", skills: ["Coercion", "Deception"], difficulty: 3, pilot });
      case "knowTheirWeakness": {
        if (!(await mayUse(actor, "Know Their Weakness", "session"))) return;
        const targets = targetsOf(actor);
        if (targets.length !== 1) return ui.notifications.warn(t("Errors.OneTarget"));
        const own = tokenOf(actor);
        if (own && !tokensNear(own, { side: "any", band: "short" }).includes(targets[0])) ui.notifications.warn(t("Errors.NotShort", { name: targets[0].name }));
        return this._roll(actor, { key, talent: "Know Their Weakness", skills: ["Perception"], difficulty: 3, period: "session", pilot, data: { targetUuid: targets[0].document.uuid, targetName: targets[0].name } });
      }
      case "dirtySecrets": {
        if (!(await mayUse(actor, "Dirty Secrets", "session"))) return;
        const targets = targetsOf(actor);
        if (targets.length !== 1) return ui.notifications.warn(t("Errors.OneTarget"));
        return this._roll(actor, { key, talent: "Dirty Secrets", skills: ["Knowledge (Society)", "Society"], firstFound: true, difficulty: 3, period: "session", pilot, data: { targetUuid: targets[0].document.uuid, targetName: targets[0].name } });
      }
      case "doNoHarm":
        if (!(await mayUse(actor, "Do No Harm", "session"))) return;
        return this._roll(actor, { key, talent: "Do No Harm", skills: ["Cool"], difficulty: 3, period: "session", pilot });
      case "aStepAhead": {
        if (!(await mayUse(actor, "A Step Ahead", "session"))) return;
        const track = await chargeStrain(actor, 2);
        await this._mark(actor, { key: KEYS.aStepAhead, name: t("Marker.AStepAhead"), img: IMG.aStepAhead, changes: [{ key: "system.characteristics.Cunning.value", type: AE_TYPES.ADD, value: "1" }], encounterLong: true });
        await stampUse(actor, "A Step Ahead", "session");
        return postLines([t(track === "wounds" ? "Done.AStepAheadWounds" : "Done.AStepAhead", { name: actor.name })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-chess-knight" });
      }
      case "ofManyFaces":
        return this._ofManyFaces(actor);
      case "directive":
        return this._directive(actor, pilot);
    }
  }

  /**
   * Roll a talent's check through the ordinary roll dialog. The card carries the talent; its Apply button
   * does the rest. The action (in a fight) and the use are spent when the check is rolled.
   */
  static async _roll(actor, { key, talent, skills, difficulty, upgrades = 0, period = null, pilot = {}, data = {}, firstFound = false }) {
    // alternatives may name the same skill ("Knowledge (Science)" and "Science"): offer it once
    const keys = [...new Set(skills.map((name) => skillKey(actor, name)).filter(Boolean))];
    let chosen = keys[0] ?? null;
    if (!firstFound && keys.length > 1) {
      chosen = await DialogV2.prompt({
        window: { title: talent },
        classes: ["dialog", "starwarsffg"],
        content: `<div class="form-group"><label>${escapeHTML(t("Ask.Skill"))}</label><select name="skill">${keys.map((entry) => `<option value="${escapeHTML(entry)}">${escapeHTML(skillLabel(actor, entry))}</option>`).join("")}</select></div>`,
        ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.skill.value },
        rejectClose: false,
      });
      if (!chosen) return;
    }
    if (!chosen) return ui.notifications.warn(t("Errors.NoSkill", { skill: skills[0] }));
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: chosen, baseDifficulty: difficulty });
    if (upgrades > 0) rolled.dicePool.upgradeDifficulty(upgrades);
    const label = game.i18n.localize(rolled.label);
    const sheetData = await actor.sheet.getData();
    await DiceHelpers.displayRollDialog(sheetData, rolled.dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${label}`, rolled.label, { name: label, type: "skill" }, talent, undefined, {
      messageFlags: { [FLAG]: { key, talent, actorUuid: actor.uuid, ...data } },
      onRolled: async () => {
        if (period) await stampUse(actor, talent, period);
        await pilot.spendAction?.();
      },
    });
  }

  static async _stimRoll(actor, pilot) {
    const own = tokenOf(actor);
    const allies = own ? tokensNear(own, { side: "ally", band: "engaged" }) : [];
    if (!allies.length) return ui.notifications.warn(t("Errors.NoEngagedAlly"));
    const improved = talentRanks(actor, "Stim Application (Improved)") > 0;
    const characteristics = CHARACTERISTICS.map((name) => `<option value="${name}">${escapeHTML(game.i18n.localize(CONFIG.FFG.characteristics?.[name]?.label ?? name))}</option>`).join("");
    const picked = await askChoices({
      title: "Stim Application",
      hint: t("Ask.Stim"),
      choices: allies.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index === 0 })),
      max: 1,
      extra: `<div class="form-group"><label>${escapeHTML(t("Ask.Characteristic"))}</label><select name="characteristic">${characteristics}</select></div>${
        improved ? `<label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="improved" value="1" onchange="this.value=this.checked?'1':''" /> ${escapeHTML(t("Ask.StimImproved"))}</label>` : ""
      }`,
    });
    const ally = picked?.values?.length ? allies.find((token) => token.document.uuid === picked.values[0]) : null;
    if (!ally) return;
    const useImproved = improved && picked.form.improved === "1";
    return this._roll(actor, {
      key: "stimApplication",
      talent: "Stim Application",
      skills: ["Medicine"],
      difficulty: useImproved ? 3 : 2,
      pilot,
      data: { targetUuid: ally.document.uuid, targetName: ally.name, characteristic: picked.form.characteristic, improved: useImproved },
    });
  }

  static async _ofManyFaces(actor) {
    if (!(await mayUse(actor, "Of Many Faces", "session"))) return;
    const skills = Object.entries(actor.system?.skills ?? {}).filter(([, skill]) => !(Number(skill?.rank) > 0));
    if (!skills.length) return ui.notifications.warn(t("Errors.NoUnranked"));
    const options = skills
      .map(([key]) => [key, skillLabel(actor, key)])
      .sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang))
      .map(([key, label]) => `<option value="${escapeHTML(key)}">${escapeHTML(label)}</option>`)
      .join("");
    const chosen = await DialogV2.prompt({
      window: { title: "Of Many Faces" },
      classes: ["dialog", "starwarsffg"],
      content: `<p class="notes">${escapeHTML(t("Ask.OfManyFaces"))}</p>
        <div class="form-group"><label>${escapeHTML(t("Ask.FirstSkill"))}</label><select name="first">${options}</select></div>
        <div class="form-group"><label>${escapeHTML(t("Ask.SecondSkill"))}</label><select name="second"><option value="">${escapeHTML(t("Ask.NoSecond"))}</option>${options}</select></div>`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => ({ first: button.form.elements.first.value, second: button.form.elements.second.value }) },
      rejectClose: false,
    });
    if (!chosen?.first) return;
    const picks = chosen.second && chosen.second !== chosen.first ? [chosen.first, chosen.second] : [chosen.first];
    const ranks = picks.length === 2 ? 1 : 2;
    const names = picks.map((key) => skillLabel(actor, key));
    await this._mark(actor, {
      key: KEYS.ofManyFaces,
      name: t("Marker.OfManyFaces", { skills: names.join(", "), count: ranks }),
      img: IMG.ofManyFaces,
      changes: picks.map((key) => ({ key: `system.skills.${key}.rank`, type: AE_TYPES.ADD, value: String(ranks) })),
      sessionLong: true,
    });
    await stampUse(actor, "Of Many Faces", "session");
    return postLines([t("Done.OfManyFaces", { name: actor.name, skills: names.join(", "), count: ranks })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-masks-theater" });
  }

  static async _directive(actor, pilot) {
    if (!(await mayUse(actor, "Directive", "round"))) return;
    const own = tokenOf(actor);
    const ranks = talentRanks(actor, "Directive");
    const improvedFree = talentRanks(actor, "Directive (Improved)") > 0 && !(TalentUses.enabled && TalentUses.used(actor, slug("Directive (Improved)"), "encounter"));
    // Analyze Target: anyone, for 1 strain more (however many of them are not droids)
    const analyze = hasAbility(actor, "Analyze Target");
    const droids = own ? tokensNear(own, { side: "ally", band: improvedFree ? "medium" : "short" }).filter((token) => token.actor.type !== "vehicle" && (analyze || TalentAutomation.isDroid(token.actor))) : [];
    if (!droids.length) return ui.notifications.warn(t("Errors.NoDroid"));
    const max = improvedFree ? 1 + ranks : 1;
    const picked = await askChoices({
      title: "Directive",
      hint: `${improvedFree ? t("Ask.DirectiveImproved", { count: max }) : t("Ask.Directive")}${analyze ? ` ${game.i18n.localize("SWFFG.UniqueAbilities.Ask.Analyze")}` : ""}`,
      choices: droids.map((token, index) => ({ value: token.document.uuid, label: `${token.name} (${t(`Band.${tokensNear(own, { side: "ally", band: "short" }).includes(token) ? "short" : "medium"}`)})`, checked: index === 0 })),
      max,
      extra: `<div class="form-group"><label>${escapeHTML(game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max: ranks }))}</label><input type="number" name="count" min="1" max="${ranks}" value="${ranks}" /></div>`,
    });
    const chosen = droids.filter((token) => picked?.values?.includes(token.document.uuid));
    const count = Math.clamp(Math.trunc(Number(picked?.form?.count) || 0), 0, ranks);
    if (!chosen.length || !count) return;
    // beyond one droid, or a droid past short range, is Directive (Improved)
    const short = tokensNear(own, { side: "ally", band: "short" });
    const usedImproved = chosen.length > 1 || chosen.some((token) => !short.includes(token));
    if (!(await (pilot.spendManeuver ?? (async () => true))())) return;
    const cost = count + (chosen.some((token) => !TalentAutomation.isDroid(token.actor)) ? 1 : 0);
    const track = await chargeStrain(actor, cost);
    for (const token of chosen) await applyToTargetActor(token.actor, { type: "next-check", kind: "upgradeAbility", amount: count });
    await stampUse(actor, "Directive", "round");
    if (usedImproved) await stampUse(actor, "Directive (Improved)", "encounter");
    return postLines([t(track === "wounds" ? "Done.DirectiveWounds" : "Done.Directive", { name: actor.name, droids: chosen.map((token) => token.name).join(", "), count }), ...(cost > count ? [game.i18n.format("SWFFG.UniqueAbilities.Done.Analyze", { count: cost })] : [])], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-robot" });
  }

  /** Put a talent marker on an actor (through the GM for one this user does not own). */
  static async _mark(actor, { key, name, img, changes = [], flags = {}, encounterLong = false, sessionLong = false, duration = null }) {
    const own = { ...flags };
    if (encounterLong) own.talentEncounter = encounter();
    if (sessionLong) own.talentSession = session();
    if (duration) own.duration = duration;
    return applyToTargetActor(actor, { type: "status", status: { key, name, img, changes, flags: own } });
  }

  /* -------------------------------------------- */
  /*  The cards                                   */
  /* -------------------------------------------- */

  /** The talent check a card is, and whether its Apply button is still due. */
  static _cardAction(message) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    if (!this.enabled || !flag || flag.done || message.flags?.starwarsffg?.destinyRerolledAs || CheckOutcome.replaced(message)) return null;
    // a talent whose check gives nothing the system could put on anybody: its card shows the text
    if (flag.place === false) return null;
    if (message.isContentVisible === false) return null;
    // a roll of Force dice alone (Nature's Balance) is read from its pips, not from successes
    const ffg = ffgOf(message);
    if (!(flag.pips ? (Number(ffg?.light) || 0) + (Number(ffg?.dark) || 0) > 0 : Number(ffg?.success) > 0)) return null;
    const actor = fromUuidSync(flag.actorUuid, { strict: false });
    if (!(game.user.isGM || actor?.isOwner)) return null;
    return { flag, actor };
  }

  /** Eye for Detail: a successful Mechanics / Computers check by a character with the talent. */
  static _eyeForDetail(message) {
    if (!this.enabled || message?.flags?.starwarsffg?.eyeForDetail || message?.flags?.starwarsffg?.destinyRerolledAs) return null;
    if (message.isContentVisible === false || message.flags?.core?.initiativeRoll) return null;
    // the Crafting Wizard converts its own check's successes, on its Results step
    if (message.flags?.starwarsffg?.craftingCheck) return null;
    const roll = message.rolls?.find?.((entry) => entry?.ffg && typeof entry.ffg === "object");
    const success = Number(roll?.ffg?.success) || 0;
    if (success <= 0) return null;
    const name = normalize(roll?.data?.name ?? "");
    const flavor = normalize(message.flavor ?? "");
    if (!["mechanics", "computers"].some((skill) => name.startsWith(skill) || flavor.includes(`rolling${skill}`))) return null;
    const actor = TalentAutomation.attacker(message);
    const ranks = talentRanks(actor, "Eye for Detail");
    if (!ranks || !(game.user.isGM || actor?.isOwner)) return null;
    return { actor, ranks, success };
  }

  /** Called from the system's chat render hook, after the card's content is rewritten. */
  static bindChatMessage(message, html) {
    const root = html?.[0] ?? html;
    const content = root?.querySelector?.(".message-content");
    if (!content || content.querySelector(".ffg-talent-actions")) return;
    const buttons = [];
    const action = this._cardAction(message);
    if (action) buttons.push(`<button type="button" class="ffg-talent-action-button" data-talent-action="apply"><i class="fa-solid fa-star"></i> ${escapeHTML(t("Card.Apply", { talent: action.flag.talent }))}</button>`);
    if (this._eyeForDetail(message)) buttons.push(`<button type="button" class="ffg-talent-action-button" data-talent-action="eyeForDetail"><i class="fa-solid fa-eye"></i> ${escapeHTML(t("Card.EyeForDetail"))}</button>`);
    for (const entry of [...TalentMystic.cardButtons(message), ...TalentSpy.cardButtons(message), ...TalentMisc.cardButtons(message), ...TalentVeterans.cardButtons(message), ...ForceTalents.cardButtons(message)]) buttons.push(`<button type="button" class="ffg-talent-action-button" data-talent-action="${escapeHTML(entry.key)}"><i class="${entry.icon}"></i> ${escapeHTML(entry.label)}</button>`);
    if (!buttons.length) return;
    const actions = document.createElement("div");
    actions.className = "ffg-chat-actions ffg-talent-actions";
    actions.innerHTML = buttons.join("");
    content.append(actions);
  }

  static async _onCardButton(message, which) {
    if (which === "eyeForDetail") return this._applyEyeForDetail(message);
    if (TalentMystic.handles(which)) return TalentMystic.onCardButton(message, which);
    if (TalentSpy.handles(which)) return TalentSpy.onCardButton(message, which);
    if (TalentMisc.handles(which)) return TalentMisc.onCardButton(message, which);
    if (TalentVeterans.handles(which)) return TalentVeterans.onCardButton(message, which);
    if (ForceTalents.handles(which)) return ForceTalents.onCardButton(message, which);
    const action = this._cardAction(message);
    if (!action) return;
    const { flag, actor } = action;
    // written down on the card, so a reroll takes it back (dice/check-outcome.js)
    const done = await CheckOutcome.extend(message.id, async () => {
      const result = await this._applyAction(message, flag, actor, ffgOf(message) ?? {});
      if (result) await postLines(result.lines, { speaker: ChatMessage.getSpeaker({ actor }), whisperLike: message });
      return result;
    }, APPLIED, { follows: true });
    if (done && message.isOwner) await message.update({ [`flags.starwarsffg.${FLAG}.done`]: true, ...(done.flags ?? {}) });
  }

  /** What a talent check's Apply button does. @returns {Promise<?{lines: string[], flags?: object}>} null when it came to nothing */
  static async _applyAction(message, flag, actor, ffg) {
    let done = null;
    switch (flag.key) {
      case "masterOfArms":
        done = await this._applyMasterOfArms(message, actor, Math.max(1, Number(flag.weapons) || 1));
        break;
      case "stimApplication":
        done = await this._applyStim(message, actor, flag, ffg);
        break;
      case "negativeReinforcement":
        done = await this._applyNegativeReinforcement(actor, ffg);
        break;
      case "veiledThreats":
        done = await this._applyVeiledThreats(actor, ffg);
        break;
      case "knowTheirWeakness":
        done = await this._applyKnowTheirWeakness(actor, flag);
        break;
      case "dirtySecrets":
        done = await this._applyDirtySecrets(actor, flag, ffg);
        break;
      case "doNoHarm":
        await this._mark(actor, { key: MARK.doNoHarm, name: t("Marker.DoNoHarm"), img: IMG.doNoHarm, encounterLong: true });
        done = { lines: [t("Done.DoNoHarm", { name: actor.name })] };
        break;
      default:
        if (TalentTactics.handles(flag.key)) done = await TalentTactics.apply(message, actor, flag, ffg);
        else if (TalentReactions.handles(flag.key)) done = await TalentReactions.apply(message, actor, flag, ffg);
        else if (PcAbilities.handles(flag.key)) done = await PcAbilities.apply(message, actor, flag, ffg);
        else if (TalentMystic.handles(flag.key)) done = await TalentMystic.apply(message, actor, flag, ffg);
        else if (TalentSpy.handles(flag.key)) done = await TalentSpy.apply(message, actor, flag);
        else if (TalentSwashbuckler.handles(flag.key)) done = await TalentSwashbuckler.apply(message, actor, flag);
        else if (TalentMisc.handles(flag.key)) done = await TalentMisc.apply(message, actor, flag);
        else if (TextTalents.handles(flag.key)) done = await TextTalents.apply(message, actor, flag);
        else if (TalentVeterans.handles(flag.key)) done = await TalentVeterans.apply(message, actor, flag);
        else if (TalentSeeker.handles(flag.key)) done = await TalentSeeker.apply(message, actor, flag, ffg);
        else if (Substances.handles(flag.key)) done = { lines: await Substances.applyCheck(actor, Number(ffg.success) > 0) };
        else if (ForceTalents.handles(flag.key)) done = await ForceTalents.apply(message, actor, flag, ffg);
    }
    return done;
  }

  /** Pick a weapon within engaged range and one of its rated qualities; +2 until the encounter ends. */
  static async _applyMasterOfArms(message, actor, count = 1) {
    const own = tokenOf(actor);
    const holders = [actor, ...(own ? tokensNear(own, { side: "ally", band: "engaged" }).map((token) => token.actor) : [])];
    const choices = [];
    for (const holder of holders) {
      for (const item of holder.items ?? []) {
        if (item.type !== "weapon" || item.flags?.starwarsffg?.masterOfArms) continue;
        (item.system?.itemmodifier ?? []).forEach((mod, index) => {
          const rank = Number(mod?.system?.rank);
          const name = String(mod?.name ?? "").replace(/<[^>]*>/g, "").trim();
          const key = normalize(name.replace(/\s*\d+\s*$/, "").replace(/\s*quality\s*$/i, ""));
          if (!(rank > 0) || NO_MASTER_OF_ARMS.includes(key) || UNRATED.includes(key)) return;
          choices.push({ value: `${item.uuid}|${index}`, label: `${holder.name}: ${item.name} - ${name} ${rank} → ${rank + 2}` });
        });
      }
    }
    if (!choices.length) {
      ui.notifications.warn(t("Errors.NoQuality"));
      return null;
    }
    if (count > 1) {
      // Supreme: one quality on each weapon, each costing 1 less to activate
      const picked = await askChoices({ title: MASTER_SUPREME, hint: game.i18n.format("SWFFG.TalentUpgrades.MasterOfArms.Pick", { count }), choices, max: count });
      const lines = [];
      const seen = new Set();
      for (const value of picked?.values ?? []) {
        const [itemUuid, index] = value.split("|");
        if (seen.has(itemUuid)) continue;
        seen.add(itemUuid);
        const result = await this._itemChange({ op: "masterOfArms", itemUuid, index: Number(index), encounter: encounter(), actorUuid: actor.uuid, cheaper: true });
        lines.push(t("Done.MasterOfArms", { name: actor.name, item: result.item, quality: result.quality, from: result.from, to: result.to }));
      }
      return lines.length ? { lines, flags: { [`flags.starwarsffg.${FLAG}.itemUuid`]: [...seen][0] } } : null;
    }
    const chosen = await DialogV2.prompt({
      window: { title: "Master of Arms" },
      classes: ["dialog", "starwarsffg"],
      content: `<p class="notes">${escapeHTML(t("Ask.MasterOfArms"))}</p><div class="form-group"><select name="choice" style="width:100%;">${choices.map((choice) => `<option value="${escapeHTML(choice.value)}">${escapeHTML(choice.label)}</option>`).join("")}</select></div>`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.choice.value },
      rejectClose: false,
    });
    if (!chosen) return null;
    const [itemUuid, index] = chosen.split("|");
    const result = await this._itemChange({ op: "masterOfArms", itemUuid, index: Number(index), encounter: encounter(), actorUuid: actor.uuid, cheaper: talentRanks(actor, MASTER_SUPREME) > 0 });
    return { lines: [t("Done.MasterOfArms", { name: actor.name, item: result.item, quality: result.quality, from: result.from, to: result.to })], flags: { [`flags.starwarsffg.${FLAG}.itemUuid`]: itemUuid } };
  }

  /** A weapon change for Master of Arms, on the GM's client when this user cannot write the item. */
  static async _itemChange(request) {
    const item = await fromUuid(request.itemUuid);
    if (!item) throw new Error(t("Errors.ItemGone"));
    if (item.isOwner) return this._itemChangeLocal(request);
    const gm = game.users.activeGM;
    if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return gm.query(ITEM_QUERY, request, { timeout: 10000 });
  }

  static async _itemChangeLocal({ op, itemUuid, index, encounter: stamp, actorUuid, cheaper = false }) {
    const item = await fromUuid(itemUuid);
    if (item?.type !== "weapon") throw new Error(t("Errors.ItemGone"));
    if (op === "masterOfArms") {
      if (item.flags?.starwarsffg?.masterOfArms) throw new Error(t("Errors.AlreadyMastered", { item: item.name }));
      const mods = foundry.utils.deepClone(item._source.system?.itemmodifier ?? []);
      const mod = mods[index];
      const from = Number(mod?.system?.rank);
      if (!mod || !(from > 0)) throw new Error(t("Errors.NoQuality"));
      mod.system.rank = from + 2;
      const quality = String(mod.name ?? "").replace(/<[^>]*>/g, "").trim();
      await item.update({ "system.itemmodifier": mods, "flags.starwarsffg.masterOfArms": { index, name: mod.name, added: 2, encounter: stamp, actorUuid, malfunction: false, ...(cheaper ? { cheaper: normalize(quality.replace(/\s*\d+\s*$/, "").replace(/\s*quality\s*$/i, "")) } : {}) } });
      return { item: item.name, quality, from, to: from + 2 };
    }
    if (op === "malfunction") {
      if (!item.flags?.starwarsffg?.masterOfArms) throw new Error(t("Errors.NotMastered"));
      await item.update({ "flags.starwarsffg.masterOfArms.malfunction": true });
      return { item: item.name };
    }
    throw new Error("Unknown item change");
  }

  /** Stim Application: +1 to a characteristic for the encounter, and the strain it costs. */
  static async _applyStim(message, actor, flag, ffg) {
    const token = await fromUuid(flag.targetUuid).catch(() => null);
    const ally = token?.actor;
    if (!ally) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      return null;
    }
    const picks = [flag.characteristic];
    if (Number(ffg.triumph) > 0 && talentRanks(actor, "Stim Application (Supreme)") > 0) {
      const others = CHARACTERISTICS.filter((name) => name !== flag.characteristic);
      const second = await DialogV2.prompt({
        window: { title: "Stim Application (Supreme)" },
        classes: ["dialog", "starwarsffg"],
        content: `<div class="form-group"><label>${escapeHTML(t("Ask.StimSupreme"))}</label><select name="second"><option value="">${escapeHTML(t("Ask.NoSecond"))}</option>${others.map((name) => `<option value="${name}">${escapeHTML(game.i18n.localize(CONFIG.FFG.characteristics?.[name]?.label ?? name))}</option>`).join("")}</select></div>`,
        ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.second.value },
        rejectClose: false,
      });
      if (second) picks.push(second);
    }
    const strain = flag.improved ? 1 : 4;
    for (const name of picks) {
      await this._mark(ally, { key: `${KEYS.stim}-${normalize(name)}`, name: t("Marker.Stim", { characteristic: name }), img: IMG.stim, changes: [{ key: `system.characteristics.${name}.value`, type: AE_TYPES.ADD, value: "1" }], encounterLong: true });
    }
    const track = await chargeStrain(ally, strain);
    return { lines: [t(track === "wounds" ? "Done.StimWounds" : "Done.Stim", { name: token.name, characteristics: picks.join(", "), count: strain })] };
  }

  /** Negative Reinforcement: up to Willpower characters, 1 strain each, advantage for allies and threat for foes. */
  static async _applyNegativeReinforcement(actor, ffg = {}) {
    const own = tokenOf(actor);
    const max = characteristic(actor, "Willpower");
    const tokens = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor && token !== own && (!token.document.hidden || game.user.isGM) && ["character", "nemesis", "rival", "minion"].includes(token.actor.type));
    const side = own?.document?.disposition;
    const picked = await askChoices({
      title: "Negative Reinforcement",
      hint: t("Ask.NegativeReinforcement", { max }),
      choices: tokens.map((token) => ({ value: token.document.uuid, label: `${token.name} (${t(token.document.disposition === side ? "Side.Ally" : "Side.Foe")})` })),
      max,
    });
    const chosen = tokens.filter((token) => picked?.values?.includes(token.document.uuid));
    if (!chosen.length) return null;
    const lines = [];
    // Improved: a triumph doubles the advantage or threat
    const each = Number(ffg.triumph) > 0 && talentRanks(actor, "Negative Reinforcement (Improved)") > 0 ? 2 : 1;
    for (const token of chosen) {
      const ally = token.document.disposition === side;
      await chargeStrain(token.actor, 1);
      await this._mark(token.actor, {
        key: KEYS.negativeReinforcement,
        name: t(ally ? "Marker.NegativeReinforcementAlly" : "Marker.NegativeReinforcementFoe", { count: each }),
        img: IMG.negativeReinforcement,
        changes: skillChanges(token.actor, ally ? "advantage" : "threat", each),
        duration: "once",
      });
      lines.push(t(ally ? "Done.NegativeReinforcementAlly" : "Done.NegativeReinforcementFoe", { name: token.name, count: each }));
    }
    return { lines };
  }

  /** Veiled Threats: up to Cunning foes within medium range, next check upgraded; a triumph for the encounter. */
  static async _applyVeiledThreats(actor, ffg) {
    const own = tokenOf(actor);
    const foes = own ? tokensNear(own, { side: "enemy", band: "medium" }) : [];
    if (!foes.length) {
      ui.notifications.warn(t("Errors.NoFoes"));
      return null;
    }
    const max = characteristic(actor, "Cunning");
    const triumph = Number(ffg.triumph) > 0;
    const picked = await askChoices({
      title: "Veiled Threats",
      hint: t("Ask.VeiledThreats", { max }),
      choices: foes.map((token) => ({ value: token.document.uuid, label: token.name })),
      max,
      extra: triumph ? `<div class="form-group"><label>${escapeHTML(t("Ask.VeiledThreatsTriumph"))}</label><select name="encounter"><option value="">${escapeHTML(t("Ask.NoSecond"))}</option>${foes.map((token) => `<option value="${escapeHTML(token.document.uuid)}">${escapeHTML(token.name)}</option>`).join("")}</select></div>` : "",
    });
    const chosen = foes.filter((token) => picked?.values?.includes(token.document.uuid));
    if (!chosen.length) return null;
    const lines = [];
    const longOne = triumph ? foes.find((token) => token.document.uuid === picked.form.encounter) : null;
    for (const token of chosen) {
      if (token === longOne) continue;
      await applyToTargetActor(token.actor, { type: "next-check", kind: "upgradeDifficulty", amount: 1 });
      lines.push(t("Done.VeiledThreats", { name: token.name }));
    }
    if (longOne) {
      await this._mark(longOne.actor, { key: KEYS.veiledThreats, name: t("Marker.VeiledThreats"), img: IMG.veiledThreats, changes: skillChanges(longOne.actor, "upgradeDifficulty"), encounterLong: true });
      lines.push(t("Done.VeiledThreatsEncounter", { name: longOne.name }));
    }
    return { lines };
  }

  static async _applyKnowTheirWeakness(actor, flag) {
    const token = await fromUuid(flag.targetUuid).catch(() => null);
    if (!token?.actor) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      return null;
    }
    const downgrades = talentRanks(actor, "Know Their Weakness");
    const known = [token];
    // Improved: other enemies within short range as well, up to Presence
    if (talentRanks(actor, "Know Their Weakness (Improved)") > 0) {
      const own = tokenOf(actor);
      const max = characteristic(actor, "Presence");
      const others = own ? tokensNear(own, { side: "enemy", band: "short" }).filter((near) => near.document.uuid !== flag.targetUuid) : [];
      if (max && others.length) {
        const picked = await askChoices({ title: "Know Their Weakness (Improved)", hint: t("Ask.VeiledThreats", { max }), choices: others.map((near, index) => ({ value: near.document.uuid, label: near.name, checked: index < max })), max });
        known.push(...others.filter((near) => picked?.values?.includes(near.document.uuid)));
      }
    }
    for (const foe of known) await this._mark(foe.actor, { key: MARK.knowTheirWeakness, name: t("Marker.KnowTheirWeakness", { name: actor.name, count: downgrades }), img: IMG.knowTheirWeakness, flags: { from: actor.uuid, downgrades }, sessionLong: true });
    return { lines: [t("Done.KnowTheirWeakness", { name: actor.name, target: known.map((foe) => foe.name).join(", "), count: downgrades })] };
  }

  static async _applyDirtySecrets(actor, flag, ffg) {
    const token = await fromUuid(flag.targetUuid).catch(() => null);
    if (!token?.actor) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      return null;
    }
    const most = Math.floor((Number(ffg.advantage) || 0) / 2);
    let threat = 0;
    if (most > 0) {
      threat = await DialogV2.prompt({
        window: { title: "Dirty Secrets" },
        classes: ["dialog", "starwarsffg"],
        content: `<div class="form-group"><label>${escapeHTML(t("Ask.DirtySecrets", { max: most }))}</label><input type="number" name="count" min="0" max="${most}" value="${most}" /></div>`,
        ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => Math.clamp(Math.trunc(Number(button.form.elements.count.value) || 0), 0, most) },
        rejectClose: false,
      });
      if (threat === null || threat === undefined) return null;
    }
    const changes = [...skillChanges(token.actor, "failure", 1, SOCIAL), ...(threat ? skillChanges(token.actor, "threat", threat, SOCIAL) : [])];
    await this._mark(token.actor, { key: KEYS.dirtySecrets, name: t("Marker.DirtySecrets", { count: threat }), img: IMG.dirtySecrets, changes, encounterLong: true });
    return { lines: [t(threat ? "Done.DirtySecretsThreat" : "Done.DirtySecrets", { name: token.name, count: threat })] };
  }

  /** Eye for Detail: strain, and that many successes become advantage on the card. */
  static async _applyEyeForDetail(message) {
    const offer = this._eyeForDetail(message);
    if (!offer) return;
    if (!message.isOwner) return ui.notifications.warn(t("Errors.NotYourCard"));
    const max = Math.min(offer.ranks, offer.success);
    const count = await askCount("Eye for Detail", t("Ask.EyeForDetail", { max }), max);
    if (!count) return;
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    let changed = false;
    for (let index = 0; index < rolls.length && !changed; index++) {
      let data;
      try {
        data = JSON.parse(rolls[index]);
      } catch (err) {
        continue;
      }
      if (!data?.hasFFG || !data.ffg) continue;
      const success = Math.trunc(Number(data.ffg.success)) || 0;
      const moved = Math.min(count, success);
      if (moved <= 0) continue;
      data.ffg.success = success - moved;
      const advantages = (Math.trunc(Number(data.ffg.advantage)) || 0) - (Math.trunc(Number(data.ffg.threat)) || 0) + moved;
      data.ffg.advantage = Math.max(0, advantages);
      data.ffg.threat = Math.max(0, -advantages);
      data.addedResults = [
        ...(Array.isArray(data.addedResults) ? data.addedResults : []),
        { type: "Success", symbol: "[SU]", value: moved, negative: true, source: "eyeForDetail" },
        { type: "Advantage", symbol: "[AD]", value: moved, negative: false, source: "eyeForDetail" },
      ];
      rolls[index] = JSON.stringify(data);
      changed = true;
    }
    if (!changed) return;
    const track = await chargeStrain(offer.actor, count);
    await message.update({ rolls, "flags.starwarsffg.eyeForDetail": count });
    await postLines([t(track === "wounds" ? "Done.EyeForDetailWounds" : "Done.EyeForDetail", { name: offer.actor.name, count })], { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-eye" });
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  /**
   * Willbreaker on melee attacks and Coercion checks, and Master of Arms' spends.
   * @param {ChatMessage} message
   * @param {{roller: ?Actor, targetActor: ?Actor, history: string[], attack: ?object}} context
   */
  static spendOptions(message, { roller, targetActor, history = [], attack = null }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const ffg = ffgOf(message) ?? {};
    // a once-per-encounter spend already used this encounter (by this card or another) is not offered again
    const spentNow = (id) => history.includes(id);
    const usedUp = (talent, id) => !spentNow(id) && TalentUses.enabled && TalentUses.used(roller, slug(talent), "encounter");
    const rollName = normalize(message.rolls?.[0]?.data?.name ?? "");
    const melee = attack && ["melee", "brawl", "lightsaber"].includes(normalize(attack.item?.system?.skill?.value ?? attack.item?.system?.skill));
    const coercion = !attack && (rollName.startsWith("coercion") || normalize(message.flavor ?? "").includes("rollingcoercion"));
    if ((melee || coercion) && targetActor && talentRanks(roller, "Willbreaker") > 0 && Number(ffg.success) > 0) {
      out.push({ id: "talent-willbreaker", group: "weapon", title: t("Spend.Willbreaker"), description: t("Spend.WillbreakerDescription"), costs: { advantage: 3, triumph: 1 }, max: 1, target: "target", automation: { type: "willbreaker", amount: 1 } });
      if (history.includes("talent-willbreaker")) {
        out.push({ id: "talent-willbreaker-more", group: "weapon", title: t("Spend.WillbreakerMore"), description: t("Spend.WillbreakerMoreDescription"), costs: { triumph: 1 }, max: 1, target: "target", automation: { type: "willbreaker", amount: 1 } });
      }
      const atOne = characteristic(targetActor, "Willpower") <= 1;
      if (atOne && ["minion", "rival", "nemesis"].includes(targetActor.type) && talentRanks(roller, "Willbreaker (Improved)") > 0 && !usedUp("Willbreaker (Improved)", "talent-willbreaker-improved")) {
        out.push({ id: "talent-willbreaker-improved", group: "weapon", title: t("Spend.WillbreakerImproved"), description: t("Spend.WillbreakerImprovedDescription"), costs: { advantage: 3, triumph: 1 }, max: 1, target: "target", automation: { type: "willbreakerImproved" } });
      }
    }
    const flag = message.flags?.starwarsffg?.[FLAG];
    if (flag?.key === "masterOfArms" && Number(ffg.success) > 0) {
      if (talentRanks(roller, "Master of Arms (Improved)") > 0 && !usedUp("Master of Arms (Improved)", "talent-master-of-arms-action")) {
        out.push({ id: "talent-master-of-arms-action", group: "custom", title: t("Spend.MasterOfArmsAction"), description: t("Spend.MasterOfArmsActionDescription"), costs: { advantage: 2, triumph: 1 }, max: 1, automation: { type: "masterOfArmsAction" } });
      }
      if (flag.itemUuid) out.push({ id: "talent-master-of-arms-malfunction", group: "custom", title: t("Spend.Malfunction"), description: t("Spend.MalfunctionDescription"), costs: { despair: 1 }, max: 1, automation: { type: "masterOfArmsMalfunction" } });
    }
    return out;
  }

  static async automate(message, automation, target, roller) {
    if (automation.type === "willbreaker") {
      const actor = target?.actor;
      if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
      const existing = marker(actor, KEYS.willbreaker);
      const before = Math.max(0, -Number(existing?._source.system?.changes?.[0]?.value ?? 0) || 0);
      const current = characteristic(actor, "Willpower");
      const amount = Math.max(0, Math.min(Number(automation.amount) || 1, current - 1));
      if (!amount) throw new Error(t("Spend.WillbreakerFloor", { name: target.name }));
      const total = before + amount;
      await this._mark(actor, { key: KEYS.willbreaker, name: t("Marker.Willbreaker", { count: total }), img: IMG.willbreaker, changes: [{ key: "system.characteristics.Willpower.value", type: AE_TYPES.ADD, value: String(-total) }], encounterLong: true });
      return { summary: t("Spend.WillbreakerDone", { name: target.name, from: current, to: current - amount }) };
    }
    if (automation.type === "willbreakerImproved") {
      const actor = target?.actor;
      if (!actor || !roller) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
      if (TalentUses.enabled && TalentUses.used(roller, slug("Willbreaker (Improved)"), "encounter") && !game.user.isGM) throw new Error(game.i18n.format("SWFFG.TalentUses.AlreadyUsed", { talent: "Willbreaker (Improved)", period: game.i18n.localize("SWFFG.TalentUses.Period.encounter") }));
      const paid = await payDestiny(roller);
      if (actor.type === "minion") await applyToTargetActor(actor, { type: "kill-minion" });
      else await applyToTargetActor(actor, { type: "status", status: { statusId: "unconscious" } });
      if (TalentUses.enabled) {
        const period = TalentUses.period("encounter");
        if (period) await roller.update({ [`flags.starwarsffg.talentUses.${slug("Willbreaker (Improved)")}`]: period });
      }
      return { summary: `${t("Spend.WillbreakerImprovedDone", { name: target.name })} ${DestinySession.spentText(paid.side, paid.pool)}` };
    }
    if (automation.type === "masterOfArmsAction") {
      if (!roller) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoRoller"));
      const { default: CharacterPilot } = await import("../apps/character-pilot.js");
      const state = CharacterPilot.turnState(roller);
      state.actionUsed = false;
      state.actionConverted = false;
      await CharacterPilot.saveTurn(roller, state);
      if (TalentUses.enabled) {
        const period = TalentUses.period("encounter");
        if (period) await roller.update({ [`flags.starwarsffg.talentUses.${slug("Master of Arms (Improved)")}`]: period });
      }
      return { summary: t("Spend.MasterOfArmsActionDone", { name: roller.name }) };
    }
    if (automation.type === "masterOfArmsMalfunction") {
      const uuid = message.flags?.starwarsffg?.[FLAG]?.itemUuid;
      const result = await this._itemChangeLocal({ op: "malfunction", itemUuid: uuid });
      return { summary: t("Spend.MalfunctionDone", { item: result.item }) };
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  After a roll, and the sweeps                */
  /* -------------------------------------------- */

  /** Do No Harm ends when the character makes a combat check. */
  static async afterRoll(app, message) {
    if (!this.enabled || app?.roll?.item?.type !== "weapon") return;
    const roller = app.roll.data?.document instanceof Actor ? app.roll.data.document : await fromUuid(app.talentCombat?.attackerUuid ?? "").catch(() => null);
    if (!(roller instanceof Actor) || !marker(roller, MARK.doNoHarm)) return;
    await applyToTargetActor(roller, { type: "remove-marker", key: MARK.doNoHarm });
    await postLines([t("Done.DoNoHarmEnded", { name: roller.name })], { speaker: message?.speaker, whisperLike: message, icon: "fa-solid fa-dove" });
  }

  /**
   * Encounter and session markers that are over, and Master of Arms' weapons. Active GM only.
   * @param {boolean} [allEncounter=false]  every encounter marker (a combat's end, the counter not kept)
   */
  static async _sweep(allEncounter = false) {
    if (!game.users.activeGM?.isSelf) return;
    const current = encounter();
    const currentSession = session();
    const effectOver = (effect) => {
      const flags = effect.flags?.starwarsffg ?? {};
      if (flags.talentEncounter !== undefined && (allEncounter || Number(flags.talentEncounter) < current)) return true;
      return flags.talentSession !== undefined && flags.talentSession !== currentSession;
    };
    const itemOver = (item) => {
      const state = item.flags?.starwarsffg?.masterOfArms;
      return Boolean(state) && (allEncounter || Number(state.encounter) < current);
    };
    const actors = new Map();
    for (const actor of game.actors) actors.set(actor.uuid, actor);
    for (const scene of game.scenes) {
      for (const token of scene.tokens) {
        if (token.actorLink) continue;
        const delta = token.delta;
        if (!delta?.effects?.some?.(effectOver) && !delta?.items?.some?.(itemOver)) continue;
        if (token.actor) actors.set(token.actor.uuid, token.actor);
      }
    }
    const lines = [];
    for (const actor of actors.values()) {
      const ids = actor.effects.filter(effectOver).map((effect) => effect.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids).catch(() => null);
      for (const item of actor.items.filter(itemOver)) {
        const state = item.flags.starwarsffg.masterOfArms;
        const mods = foundry.utils.deepClone(item._source.system?.itemmodifier ?? []);
        const mod = mods[state.index]?.name === state.name ? mods[state.index] : mods.find((entry) => entry?.name === state.name);
        if (mod?.system) mod.system.rank = Math.max(1, (Number(mod.system.rank) || 0) - (Number(state.added) || 2));
        const update = { "system.itemmodifier": mods };
        markDeleted(update, "flags.starwarsffg.masterOfArms");
        if (state.malfunction) {
          update["system.status"] = ITEM_STEPS[3];
          lines.push(t("Done.Malfunctioned", { item: item.name, name: actor.name }));
        }
        await item.update(update).catch(() => null);
        // V14 merges can keep a "-=" key: make sure the flag is gone
        if (item.flags?.starwarsffg?.masterOfArms) await item.unsetFlag("starwarsffg", "masterOfArms").catch(() => null);
      }
    }
    if (lines.length) await postLines(lines, { speaker: { alias: "Master of Arms" }, icon: "fa-solid fa-screwdriver-wrench" });
  }

  /** Hooks, the card buttons' page-wide listener and the GM query. Call once at ready. */
  static register() {
    // symbols changed on the card after Apply: what it did is taken back by then, and the button is offered again
    CheckOutcome.define(APPLIED, async (_data, { message, rerolled }) => {
      if (!rerolled || !message.isOwner || !message.flags?.starwarsffg?.[FLAG]?.done) return;
      const update = {};
      for (const key of ["done", "itemUuid"]) markDeleted(update, key);
      await message.update({ flags: { starwarsffg: { [FLAG]: update } } });
    });
    if (CONFIG.queries) {
      CONFIG.queries[ITEM_QUERY] = async (request = {}, { user } = {}) => {
        // only Master of Arms by a character the asking player owns
        const actor = request.actorUuid ? await fromUuid(request.actorUuid) : null;
        if (request.op !== "masterOfArms" || !actor?.testUserPermission?.(user, "OWNER") || talentRanks(actor, "Master of Arms") <= 0) throw new Error("Not allowed");
        return this._itemChangeLocal(request);
      };
    }
    if (!this.enabled) return;
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-talent-action-button") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this._onCardButton(message, button.dataset.talentAction)
        .catch((err) => {
          console.error("Star Wars FFG | Talent action failed", err);
          ui.notifications.error(err?.message || t("Errors.Failed"));
        })
        .finally(() => {
          button.disabled = false;
        });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));

    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if ([`starwarsffg.${COUNTER}`, "starwarsffg.destinySession"].includes(setting?.key)) this._sweep().catch((err) => CONFIG.logger?.warn?.("Talent Automation: sweep failed", err));
      });
    }
    // without the encounter counter (Encounter Recovery and Medicine both off), a combat's end is the encounter's
    Hooks.on("deleteCombat", () => {
      let tracked = false;
      try {
        tracked = game.settings.get("starwarsffg", "enableEncounterRecovery") || game.settings.get("starwarsffg", "enableMedicine");
      } catch (err) {
        tracked = false;
      }
      if (!tracked) this._sweep(true).catch((err) => CONFIG.logger?.warn?.("Talent Automation: sweep failed", err));
    });
  }
}
