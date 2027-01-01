/**
 * Talent Automation, tier 3 (same toggle as helpers/talent-automation.js): defensive and turn-based
 * talents. Most are markers (Active Effects with `flags.starwarsffg.tool` "talent-...") put on by the
 * Character Pilot's Talent Actions and read when a check is assembled:
 *
 *   Dodge               Pilot: strain up to ranks; the next combat check targeting the character has its
 *                       difficulty upgraded as often (`incomingUpgrades`, read by attackUpgradesAgainst),
 *                       and that check uses the Dodge up (an unused Dodge ends with the round, or out of
 *                       combat with the encounter; Coordination Dodge too).
 *   Tactical Dodge      a Dodged attack that misses: the character's next attack against that attacker
 *                       has its ability upgraded as often as the Dodge's strain.
 *   Coordination Dodge  Pilot: a Destiny Point; the next combat check targeting the character adds
 *                       failures equal to its Coordination ranks.
 *   Body Guard          Pilot maneuver, once per round: strain up to ranks; an engaged ally's incoming
 *                       combat checks are upgraded as often until the guard's next turn begins (outside
 *                       combat, until the encounter ends).
 *   Precise Aim         Pilot maneuver, once per round: strain up to ranks; the target's melee and ranged
 *                       defence count as much lower against the character's next attack, which uses it up
 *                       (at the latest, the encounter's end). With Improved, a second marker gives the
 *                       character's non-Gunnery attacks Pierce for the rest of the round (helpers/talent-attacks.js).
 *   Low Blow            a successful combat check made with the Pilot's Aim boost: each target suffers
 *                       1 + ranks strain.
 *   Finish the Fight    Pilot, after being hit: 2 strain; until the end of the character's next turn its
 *                       attacks add Resilience ranks damage (Attack Boosts), and with Improved its Critical
 *                       Injuries add 10 x Resilience ranks (Apply Crit).
 *   Precision Strike    the crit card of a Brawl / Melee attack: 1 strain to change the result to an Easy
 *                       one; Improved: 2 strain, Average or easier, once per round.
 *   Assassinate         Spend Results, once a Critical has been bought against a minion group: 1 advantage
 *                       per further member killed (undetected is the GM's call).
 *   Hot Swap            the first attack with a weapon not used yet this encounter, once another one has
 *                       been: a boost die per rank.
 *   Strong Arm          a thrown weapon's range one band longer (TalentAutomation.applyDerived).
 *
 * Point Blank, Prey on the Weak, Persistent Targeting and Multiple Opponents are read here too (helpers/
 * talent-checks.js), their damage merged into the Attack Boosts with Finish the Fight's.
 *
 * Read with them on social checks: Nobody's Fool (Charm / Coercion / Deception at the character upgraded
 * per rank) and Know Their Weakness (helpers/talent-actions.js: the user's checks at its target downgraded).
 *
 * DiceHelpers.rollSkill / rollItem call {@link TalentCombat.situation} once per dialog; the result rides on
 * the roll dialog as `talentCombat`, is laid over every rebuild of its pool (assemblePool's `talentExtras`),
 * and is used up by {@link TalentCombat.afterRoll}.
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import RangeBands from "./range-bands.js";
import CriticalRollerFFG from "./critical-roller.js";
import TalentChecks from "./talent-checks.js";
import TalentAttacks from "./talent-attacks.js";
import TalentTactics from "./talent-tactics.js";
import TalentReactions from "./talent-reactions.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import PcAbilities from "./pc-abilities.js";
import TalentMystic from "./talent-mystic.js";
import TalentMisc from "./talent-misc.js";
import TalentVeterans from "./talent-veterans.js";
import TalentSeeker from "./talent-seeker.js";
import AnimalCompanion from "./animal-companion.js";
import TalentUpgrades, { involuntaryStrain } from "./talent-upgrades.js";
import Substances from "./substances.js";
import CrewActions from "./crew-actions.js";
import SceneConditions from "./scene-conditions.js";
import TextTalents from "./text-talents.js";
import ForceEffects from "./force-effects.js";
import ForceTalents from "./force-talents.js";
import SignatureRules from "./signature-rules.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { NEXT_CHECK, findStatusEffect, strainTrack } from "./status-effects.js";
import { activeCombat } from "./combat-turns.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

const { DialogV2 } = foundry.applications.api;

/** The talent markers' `tool` keys. */
export const MARK = Object.freeze({
  dodge: "talent-dodge",
  coordinationDodge: "talent-coordination-dodge",
  bodyGuard: "talent-body-guard",
  preciseAim: "talent-precise-aim",
  preciseAimPierce: "talent-precise-aim-pierce",
  tacticalDodge: "talent-tactical-dodge",
  finishTheFight: "talent-finish-the-fight",
  // put on by helpers/talent-actions.js, read here
  knowTheirWeakness: "talent-know-their-weakness",
  doNoHarm: "talent-do-no-harm",
  // put on by helpers/talent-reactions.js after a miss, read here
  fadeAway: "talent-fade-away",
});

const IMG = {
  dodge: "icons/svg/wingfoot.svg",
  coordinationDodge: "icons/svg/thrust.svg",
  bodyGuard: "icons/svg/holy-shield.svg",
  preciseAim: "icons/svg/target.svg",
  tacticalDodge: "icons/svg/direction.svg",
  finishTheFight: "icons/svg/combat.svg",
};

const DESTINY_QUERY = "starwarsffg.talentDestiny";
const CHOICES_QUERY = "starwarsffg.talentChoices";
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const NOBODYS_FOOL = ["charm", "coercion", "deception"];

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const slug = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentCombat.${key}`, data) : game.i18n.localize(`SWFFG.TalentCombat.${key}`));

/** @returns {?("ranged"|"melee")} */
export function skillKind(skill) {
  const key = normalize(skill);
  if (["rangedlight", "rangedheavy", "gunnery"].includes(key)) return "ranged";
  if (["melee", "brawl", "lightsaber"].includes(key)) return "melee";
  return null;
}

/** An actor's enabled marker with this key. */
export function marker(actor, key) {
  return actor?.effects?.find?.((effect) => !effect.disabled && effect.flags?.starwarsffg?.tool === key) ?? null;
}

/** Precision Strike: the injuries an actor has chosen with it this encounter, `{period, names}` (house rule: each once). */
const PRECISION_FLAG = "precisionStrikes";

/** The user's targets other than the roller itself. */
export function targetsOf(actor) {
  return Array.from(game.user.targets ?? []).filter((token) => token?.actor && token.actor.uuid !== actor?.uuid);
}

/** The roller's token in view. */
export function tokenOf(actor) {
  return RangeBands.tokenFor(actor) ?? actor?.getActiveTokens?.()[0] ?? null;
}

/** Tokens on the scene on the same / the other side as a token, within a band (inclusive). */
export function tokensNear(token, { side = "ally", band = "engaged", includeSelf = false } = {}) {
  const bands = ["engaged", "short", "medium", "long", "extreme"];
  const reach = bands.indexOf(band);
  const own = token?.document?.disposition;
  const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
  return (canvas?.tokens?.placeables ?? []).filter((other) => {
    if (!other.actor || (other === token && !includeSelf)) return false;
    if (other.document.hidden && !game.user.isGM) return false;
    const theirs = other.document.disposition;
    if (side === "ally" && theirs !== own) return false;
    if (side === "enemy" && !((own === FRIENDLY && theirs === HOSTILE) || (own === HOSTILE && theirs === FRIENDLY))) return false;
    if (other === token) return true;
    const measured = RangeBands.measure(token, other)?.band;
    return bands.indexOf(measured) >= 0 && bands.indexOf(measured) <= reach;
  });
}

/**
 * A turn-long marker put on outside combat has no turn to end it: it lasts until the encounter does (the
 * Encounter Recovery counter, swept by helpers/talent-actions.js). In combat the turn lifetime ends it.
 * @returns {object} further marker flags
 */
export function outOfCombatLifetime() {
  if (activeCombat()?.started) return {};
  return encounterLifetime();
}

/** A marker that lasts at most the encounter (the Encounter Recovery counter). @returns {object} further marker flags */
export function encounterLifetime() {
  let counter = 1;
  try {
    counter = Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", "recoveryEncounter"))) || 1);
  } catch (err) {
    counter = 1;
  }
  return { talentEncounter: counter };
}

/** Charge strain to an actor (wounds for the adversaries without a strain track). @returns {?string} the track */
export async function chargeStrain(actor, amount) {
  const track = strainTrack(actor, true);
  if (!track || !(amount > 0)) return track;
  await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: amount });
  return track;
}

/** Mark a limited talent used for its period (Talent Use Tracking). */
export async function stampUse(actor, talent, kind) {
  if (!TalentUses.enabled || !actor?.isOwner) return;
  const period = TalentUses.period(kind);
  if (period) await actor.update({ [`flags.starwarsffg.talentUses.${slug(talent)}`]: period });
}

/**
 * Whether a limited talent may be used now: unused, or a GM confirming a second use.
 * @returns {Promise<boolean>}
 */
export async function mayUse(actor, talent, kind) {
  if (!TalentUses.enabled || !TalentUses.used(actor, slug(talent), kind)) return true;
  const period = game.i18n.localize(`SWFFG.TalentUses.Period.${kind}`);
  if (!game.user.isGM) {
    ui.notifications.warn(game.i18n.format("SWFFG.TalentUses.AlreadyUsed", { talent, period }));
    return false;
  }
  return (await DialogV2.confirm({ window: { title: talent }, content: `<p>${escapeHTML(game.i18n.format("SWFFG.TalentUses.UseAgain", { talent, period }))}</p>`, rejectClose: false })) === true;
}

/** A dialog asking for a number from 1 to max. @returns {Promise<?number>} */
export async function askCount(title, label, max, { initial = max } = {}) {
  if (!(max >= 1)) return null;
  const value = await DialogV2.prompt({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content: `<div class="form-group"><label>${escapeHTML(label)}</label><input type="number" name="count" min="1" max="${max}" value="${Math.clamp(initial, 1, max)}" autofocus /></div>`,
    ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => Number(button.form.elements.count.value) },
    rejectClose: false,
  });
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.clamp(Math.trunc(value), 1, max);
}

/**
 * A dialog of tick boxes, for choosing tokens (or anything else).
 * @param {object} spec
 * @param {{value: string, label: string, checked?: boolean}[]} spec.choices
 * @param {number} [spec.max]  how many may be ticked
 * @param {boolean} [spec.one]  exactly one is chosen: ticking another takes the first one's place
 * @param {string} [spec.extra]  further form HTML (selects), read back by name
 * @param {?User} [spec.asker]  whose choice it is, when this runs on the GM's client for a player (`extra` is not sent)
 * @returns {Promise<?{values: string[], form: object}>}
 */
export async function askChoices({ title, hint = "", choices, max = Infinity, extra = "", one = false, asker = null }) {
  if (!choices?.length && !extra) return null;
  if (asker?.active && asker.id !== game.user.id) {
    const plain = choices.map(({ value, label, checked }) => ({ value, label, checked: !!checked }));
    return asker.query(CHOICES_QUERY, { title, hint, choices: plain, max: Number.isFinite(max) ? max : null, one }, { timeout: 60000 }).catch((err) => {
      CONFIG.logger?.warn?.("A player did not answer a choice", err);
      return null;
    });
  }
  const boxes = choices
    .map((choice) => `<label class="ffg-talent-choice" style="display:flex;gap:0.4em;align-items:center;"><input type="${one ? "radio" : "checkbox"}" name="choice" value="${escapeHTML(choice.value)}" ${choice.checked ? "checked" : ""} /> ${escapeHTML(choice.label)}</label>`)
    .join("");
  const result = await DialogV2.prompt({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content: `${hint ? `<p class="notes">${escapeHTML(hint)}</p>` : ""}<div style="display:flex;flex-direction:column;gap:0.2em;max-height:18em;overflow:auto;">${boxes}</div>${extra}`,
    ok: {
      label: game.i18n.localize("SWFFG.TalentCombat.Confirm"),
      callback: (_event, button) => {
        const form = button.form;
        const values = [...form.querySelectorAll("input[name=choice]:checked")].map((input) => input.value);
        const fields = {};
        for (const element of form.elements) if (element.name && element.name !== "choice") fields[element.name] = element.type === "checkbox" ? (element.checked ? element.value : "") : element.value;
        return { values, form: fields };
      },
    },
    rejectClose: false,
  });
  if (!result) return null;
  if (result.values.length > max) {
    ui.notifications.warn(game.i18n.format("SWFFG.TalentCombat.TooMany", { max }));
    return null;
  }
  return result;
}

/**
 * Pay one Destiny Point for an actor: a character a player owns from the light side, any other from the
 * dark (helpers/destiny-session.js). The pool is a world setting, so a player asks the active GM.
 * @returns {Promise<{side: string, pool: object}>}
 */
export async function payDestiny(actor) {
  if (game.user.isGM) return TalentCombat._payLocal(actor);
  const gm = game.users.activeGM;
  if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
  return gm.query(DESTINY_QUERY, { actorUuid: actor.uuid }, { timeout: 10000 });
}

/** The extras of a check ({@link TalentCombat.situation}) whose talents wait for its result. */
const RESULT_EXTRAS = ["dodges", "lowBlow", "persistent", "testOfMettle", "fadeAway", "roots", "loom", "bladeslinger"];

/** A chat card of one or more lines, in the roll's visibility. */
export async function postLines(lines, { speaker = null, whisperLike = null, icon = "fa-solid fa-star" } = {}) {
  if (!lines?.length) return null;
  const data = {
    speaker: speaker ?? ChatMessage.getSpeaker(),
    content: `<div class="ffg-spend-card">${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="${icon}"></i> ${escapeHTML(line)}</div>`).join("")}</div>`,
  };
  const whisper = (whisperLike?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
  if (whisper.length) data.whisper = whisper;
  return ChatMessage.create(data);
}

export default class TalentCombat {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /* -------------------------------------------- */
  /*  Reading a check                             */
  /* -------------------------------------------- */

  /**
   * What the markers and talents around a check do to it. Read once, when the roll dialog opens.
   * @param {?Actor} actor      the roller
   * @param {?Item} item        what is rolled
   * @param {?string} skillKey  the skill (for a skill row)
   * @returns {?object} the extras, or null when nothing applies
   */
  static situation(actor, item, skillKey) {
    try {
      if (!(this.enabled || ForceEffects.enabled) || !actor) return null;
      const targets = targetsOf(actor);
      const out = this._blankExtras(actor, targets);
      const weapon = item?.type === "weapon" ? item : null;

      // a ship weapon fired from the vehicle's own sheet, with no crew registered (helpers/crew-actions.js)
      if (item?.type === "shipweapon") CrewActions.lay(item.actor, "gunnery", out, item);

      const kind = weapon ? skillKind(weapon.system?.skill?.value ?? weapon.system?.skill) : null;
      const skill = normalize(weapon ? weapon.system?.skill?.value ?? weapon.system?.skill : skillKey);
      if (this.enabled) {
        if (weapon) {
          if (targets.length) this._attack(actor, weapon, kind, targets, out);
          this._ownAttack(actor, weapon, targets, out);
        } else if (SOCIAL.includes(skill) && targets.length) this._social(actor, skill, targets, out);
        // tiers C and D: markers and passives around any check (helpers/talent-tactics.js, talent-reactions.js)
        TalentTactics.situation(actor, weapon, kind, targets, skill, out);
        TalentReactions.situation(actor, weapon, kind, targets, skill, out);
        // the player characters' unique abilities (helpers/pc-abilities.js)
        PcAbilities.situation(actor, weapon, kind, targets, skill, out);
        // the Mystic folios' talents (helpers/talent-mystic.js)
        TalentMystic.situation(actor, weapon, kind, targets, skill, out);
        // Duelist's Training, Nexus Search, Loom (helpers/talent-misc.js)
        TalentMisc.situation(actor, weapon, kind, targets, skill, out);
        // Encouraging Words, Clanker Killer (Improved) (helpers/talent-veterans.js)
        TalentVeterans.situation(actor, weapon, kind, targets, skill, out);
        // Animal Companion (helpers/talent-seeker.js)
        TalentSeeker.situation(actor, weapon, kind, targets, skill, out);
        TalentUpgrades.situation(actor, weapon ?? item, kind, targets, skill, out);
        ForceTalents.situation(actor, weapon, skill, out);
        // effects placed from a talent's text (helpers/text-talents.js)
        TextTalents.situation(actor, targets, skill, out);
      }
      // what Force powers and committed dice have put on those involved (helpers/force-effects.js)
      ForceEffects.situation(actor, weapon, kind, targets, skill, out);
      // the scene's gravity and concealment (helpers/scene-conditions.js)
      SceneConditions.situation(actor, weapon, skill, out);
      // drugs that make somebody easier to talk round, or steady the hand (helpers/substances.js)
      Substances.situation(actor, weapon, kind, targets, skill, out);
      // signature abilities' duels and Unmatched Vigilance (helpers/signature-rules.js)
      if (this.enabled) SignatureRules.situation(actor, weapon, targets, out);

      const empty = !ForceEffects.anything(out) && !TalentTactics.anything(out) && !TalentMystic.anything(out) && !out.testOfMettle && !out.upgrade && !out.upgradeDifficulty && !out.downgrade && !out.failure && !out.boost && !out.defence && !out.lowBlow && !out.hotSwap && !out.finishTheFight && !out.damage && !out.persistent && !out.pierce && !out.dodges.length && !out.consumeTargets.length && !out.consumeOwn.length && !out.lines.length && !out.warnings.length;
      return empty ? null : out;
    } catch (err) {
      CONFIG.logger?.warn?.("Talent Automation: could not read the talents around a check", err);
      return null;
    }
  }

  static _blankExtras(actor, targets) {
    return {
      attackerUuid: actor.uuid,
      targets: targets.map((token) => token.document?.uuid).filter(Boolean),
      upgrade: 0,
      upgradeDifficulty: 0,
      downgrade: 0,
      failure: 0,
      boost: 0,
      // of those, the ones that may go over the limit of boost dice (helpers/boost-cap.js)
      boostOver: 0,
      defence: 0,
      lowBlow: 0,
      hotSwap: null,
      finishTheFight: null,
      damage: 0,
      damageFrom: [],
      persistent: null,
      pierce: 0,
      pierceFrom: [],
      dodges: [],
      consumeTargets: [],
      consumeOwn: [],
      lines: [],
      warnings: [],
    };
  }

  /**
   * The same for a ship weapon fired by a crew member, whose pool the vehicle's sheet builds itself: what signature
   * abilities do to it (Full Salvo's further attacks, Ignore Defenses, Violent Consequences, a duel between ships). The
   * talents are about personal weapons and stay out of it.
   * @returns {?object} the extras, or null when nothing applies
   */
  static gunnery(gunner, weapon, skillName) {
    try {
      if (!this.enabled || !gunner || !weapon) return null;
      const targets = targetsOf(gunner).filter((token) => token.actor.uuid !== weapon.actor?.uuid);
      const out = this._blankExtras(gunner, targets);
      ForceEffects.situation(gunner, weapon, "ranged", targets, normalize(skillName), out, (effect) => effect.flags?.starwarsffg?.signatureFx);
      SignatureRules.situation(gunner, weapon, targets, out);
      return out.lines.length || out.warnings.length ? out : null;
    } catch (err) {
      CONFIG.logger?.warn?.("Talent Automation: could not read the abilities around a ship weapon", err);
      return null;
    }
  }

  /** What the crew's actions and the vehicle's Next Check statuses add to a check made aboard it. */
  static crewExtras(roller, vehicle, kind, weapon = null, extras = null) {
    const out = extras ?? this._blankExtras(roller ?? vehicle, []);
    CrewActions.lay(vehicle, kind, out, weapon);
    return out.lines.length || out.warnings.length ? out : null;
  }

  /** The targets' defensive talents, and the attacker's markers against them. */
  static _attack(actor, weapon, kind, targets, out) {
    for (const target of targets) {
      const dodge = marker(target.actor, MARK.dodge);
      if (dodge) {
        const count = Math.max(0, Number(dodge.flags.starwarsffg.incomingUpgrades) || 0);
        out.dodges.push({ actorUuid: target.actor.uuid, name: target.name, count });
        out.lines.push(t("Lines.Dodge", { name: target.name, count }));
      }
      const guard = marker(target.actor, MARK.bodyGuard);
      if (guard) {
        out.lines.push(t("Lines.BodyGuard", { name: target.name, guard: guard.flags.starwarsffg.guardName ?? "", count: Number(guard.flags.starwarsffg.incomingUpgrades) || 0 }));
      }
      const coordination = marker(target.actor, MARK.coordinationDodge);
      if (coordination) {
        const failures = Math.max(0, Number(coordination.flags.starwarsffg.failures) || 0);
        out.failure = Math.max(out.failure, failures);
        out.consumeTargets.push({ actorUuid: target.actor.uuid, key: MARK.coordinationDodge });
        out.lines.push(t("Lines.CoordinationDodge", { name: target.name, count: failures }));
      }
      if (marker(target.actor, MARK.doNoHarm)) out.warnings.push(t("Lines.DoNoHarm", { name: target.name }));
      if (marker(target.actor, MARK.fadeAway)) out.warnings.push(t("Lines.FadeAway", { name: target.name }));
    }
    // Feint: the target feinted this attacker (helpers/talent-attacks.js)
    TalentAttacks.targetSide(actor, targets, out);

    // Tactical Dodge: the next attack at the one whose attack missed
    const tactical = marker(actor, MARK.tacticalDodge);
    const against = tactical?.flags?.starwarsffg?.against;
    if (tactical && targets.some((target) => target.actor.uuid === against)) {
      const upgrades = Math.max(0, Number(tactical.flags.starwarsffg.upgrades) || 0);
      out.upgrade += upgrades;
      out.consumeOwn.push(MARK.tacticalDodge);
      out.lines.push(t("Lines.TacticalDodge", { count: upgrades }));
    }

    // Precise Aim: the aimed-at target's defence counts lower for the character's next attack, which
    // uses it up; Nowhere is Safe: the target's counts lower against everyone (helpers/talent-attacks.js)
    if ((kind === "ranged" || kind === "melee") && marker(actor, MARK.preciseAim)) out.consumeOwn.push(MARK.preciseAim);
    if ((kind === "ranged" || kind === "melee") && game.settings.get("starwarsffg", "useDefense")) {
      const aim = marker(actor, MARK.preciseAim);
      const aimedAt = aim?.flags?.starwarsffg?.targetUuid;
      const amount = aim ? Math.max(0, Number(aim.flags.starwarsffg.amount) || 0) : 0;
      const defence = (target) => Math.max(0, Number(target.actor.system?.stats?.defence?.[kind]) || 0) + AnimalCompanion.defence(target.actor, target);
      const aimed = (target) => (target.document?.uuid === aimedAt ? amount : 0);
      const highest = (lower) => Math.max(0, ...targets.map((target) => Math.max(0, defence(target) - lower(target))));
      const before = highest(() => 0);
      const afterAim = highest(aimed);
      const after = highest((target) => aimed(target) + TalentAttacks.defenceDown(target.actor));
      if (before > after) {
        out.defence = before - after;
        if (before > afterAim) out.lines.push(t("Lines.PreciseAim", { count: before - afterAim }));
        if (afterAim > after) out.lines.push(game.i18n.format("SWFFG.TalentAttacks.Lines.NowhereIsSafe", { count: afterAim - after }));
      }
    }

    // Low Blow: attacking with the Aim maneuver's boost
    const lowBlow = talentRanks(actor, "Low Blow");
    if (lowBlow > 0 && findStatusEffect(actor, NEXT_CHECK.boost)?.flags?.starwarsffg?.aim) {
      out.lowBlow = 1 + lowBlow;
      out.lines.push(t("Lines.LowBlow", { count: out.lowBlow }));
    }
  }

  /** The talents that count aims, for those made in the roll dialog (helpers/aim-maneuver.js). */
  static addAims(app, actor, count) {
    const weapon = app?.roll?.item;
    if (!this.enabled || !actor || weapon?.type !== "weapon") return;
    const targets = targetsOf(actor);
    const extras = (app.talentCombat ??= this._blankExtras(actor, targets));
    const lowBlow = talentRanks(actor, "Low Blow");
    if (lowBlow > 0 && targets.length) extras.lowBlow = 1 + lowBlow;
    TalentAttacks.addAims(actor, weapon, count, extras);
  }

  /** The attacker's own talents that do not depend on the target. */
  static _ownAttack(actor, weapon, targets, out) {
    // Hot Swap: a weapon not yet used this encounter, after another one was
    const hotSwap = talentRanks(actor, "Hot Swap");
    if (hotSwap > 0 && weapon.id) {
      const period = TalentUses.period("encounter");
      const record = actor.flags?.starwarsffg?.hotSwap;
      const used = record?.period === period && Array.isArray(record.used) ? record.used : [];
      out.hotSwap = { period, itemId: weapon.id };
      if (used.length && !used.includes(weapon.id)) {
        out.boost += hotSwap;
        out.lines.push(t("Lines.HotSwap", { count: hotSwap }));
      }
    }

    // Finish the Fight: more damage, and with Improved worse Critical Injuries
    const fight = marker(actor, MARK.finishTheFight);
    if (fight) {
      const damage = Math.max(0, Number(fight.flags.starwarsffg.damage) || 0);
      const crit = Math.max(0, Number(fight.flags.starwarsffg.crit) || 0);
      out.finishTheFight = { damage, crit };
      out.lines.push(t(crit ? "Lines.FinishTheFightImproved" : "Lines.FinishTheFight", { damage, crit }));
    }

    // Point Blank, Prey on the Weak, Persistent Targeting, Multiple Opponents (helpers/talent-checks.js)
    TalentChecks.passives(actor, weapon, targets, out);
    // One Shot, One Kill, Precise Aim (Improved), Where It Hurts: Pierce (helpers/talent-attacks.js)
    TalentAttacks.passives(actor, weapon, targets, out);
  }

  /** The targets that turn a social check around, for Spend Results (Nobody's Fool (Improved)). */
  static foolFlags(app) {
    const uuids = app?.talentCombat?.fools ?? [];
    return uuids.length ? { nobodysFool: uuids } : {};
  }

  /** Social checks: Nobody's Fool on the targets, the roller's Know Their Weakness. */
  static _social(actor, skill, targets, out) {
    if (NOBODYS_FOOL.includes(skill)) {
      let best = null;
      for (const target of targets) {
        const ranks = talentRanks(target.actor, "Nobody's Fool");
        if (ranks > (best?.ranks ?? 0)) best = { ranks, name: target.name };
        if (ranks && talentRanks(target.actor, "Nobody's Fool (Improved)") > 0) (out.fools ??= []).push(target.actor.uuid);
      }
      if (best) {
        out.upgradeDifficulty += best.ranks;
        out.lines.push(t("Lines.NobodysFool", { name: best.name, count: best.ranks }));
      }
    }
    const session = DestinySession.state().session ?? "first";
    let downgrades = 0;
    for (const target of targets) {
      const weakness = marker(target.actor, MARK.knowTheirWeakness);
      const flags = weakness?.flags?.starwarsffg ?? {};
      if (weakness && flags.from === actor.uuid && (flags.talentSession ?? flags.session ?? "first") === session) downgrades = Math.max(downgrades, Number(flags.downgrades) || 0);
    }
    if (downgrades) {
      out.downgrade += downgrades;
      out.lines.push(t("Lines.KnowTheirWeakness", { count: downgrades }));
    }
  }

  /**
   * Lay the extras over a pool (DiceHelpers.assemblePool, after the targets' upgrades). Precise Aim's
   * defence is taken off there, with the defence dice.
   * @param {DicePoolFFG} pool
   * @param {?object} extras
   */
  static applyExtras(pool, extras) {
    if (!extras) return;
    ForceEffects.applyDifficulty(pool, extras);
    if (extras.boost) pool.boost += extras.boost;
    if (extras.failure) pool.failure = (Number(pool.failure) || 0) + extras.failure;
    if (extras.upgrade) pool.upgrade(extras.upgrade);
    if (extras.upgradeDifficulty) pool.upgradeDifficulty(extras.upgradeDifficulty);
    for (let i = 0; i < (extras.downgrade ?? 0); i++) {
      if (pool.challenge <= 0) break;
      pool.challenge -= 1;
      pool.difficulty += 1;
    }
    TalentTactics.applyExtras(pool, extras);
    TalentMystic.applyExtras(pool, extras);
    ForceEffects.applyExtras(pool, extras);
  }

  /** The roll dialog's notice for the extras. */
  static notice(extras) {
    if (!extras?.lines?.length && !extras?.warnings?.length) return null;
    return { lines: extras.lines ?? [], warnings: extras.warnings ?? [] };
  }

  /**
   * Do No Harm, Fade Away: an attack at someone under it. A player is stopped; the GM is warned and may go on.
   * @returns {Promise<boolean>} whether the attack may be made
   */
  static async mayAttack(actor, item, skillName = null) {
    // Antique Safeguards, Get Away From da Boss!, Harmless, Hunter-Killer Training (helpers/pc-abilities.js)
    if (!(await PcAbilities.mayAttack(actor, item, skillName))) return false;
    if (!this.enabled || item?.type !== "weapon") return true;
    for (const [key, talent, text] of [[MARK.doNoHarm, "Do No Harm", "DoNoHarm"], [MARK.fadeAway, "Fade Away", "FadeAway"]]) {
      const protectedTargets = targetsOf(actor).filter((token) => marker(token.actor, key));
      if (!protectedTargets.length) continue;
      const names = protectedTargets.map((token) => token.name).join(", ");
      if (!game.user.isGM) {
        ui.notifications.warn(t(`${text}Refused`, { names }));
        return false;
      }
      if ((await DialogV2.confirm({ window: { title: talent }, content: `<p>${escapeHTML(t(`${text}GM`, { names }))}</p>`, rejectClose: false })) !== true) return false;
    }
    return true;
  }

  /* -------------------------------------------- */
  /*  The roll                                    */
  /* -------------------------------------------- */

  /** Finish the Fight's damage, and Point Blank's / Prey on the Weak's, merged into the roll's Attack Boosts. */
  static async withBoosts(app, boosts) {
    const fight = app?.talentCombat?.finishTheFight?.damage ?? 0;
    const passive = app?.talentCombat?.damage ?? 0;
    const damage = fight + passive;
    // One Shot, One Kill / Precise Aim (Improved) / Where It Hurts (helpers/talent-attacks.js)
    const pierce = app?.talentCombat?.pierce ?? 0;
    // Eye of the Storm's Blast, Saber Swarm's Linked (helpers/talent-tactics.js)
    const added = app?.talentCombat?.qualities ?? [];
    // Clanker Killer (Improved)
    const crit = app?.talentCombat?.crit ?? 0;
    if (!damage && !pierce && !added.length && !crit) return boosts;
    const { default: AttackBoosts } = await import("./attack-boosts.js");
    const qualities = [...(boosts?.qualities ?? [])];
    for (const entry of added) {
      const found = await AttackBoosts.lookupQuality(entry.name);
      qualities.push({ name: entry.name, rank: entry.rank, description: found?.description ?? "", img: found?.img ?? null });
    }
    if (pierce) {
      const found = await AttackBoosts.lookupQuality("Pierce");
      qualities.push({ name: "Pierce", rank: pierce, description: found?.description ?? "", img: found?.img ?? null });
    }
    const note = [boosts?.note, fight ? "Finish the Fight" : null, ...added.map((entry) => (entry.rank ? `${entry.name} ${entry.rank}` : entry.name)), ...(passive ? app.talentCombat.damageFrom ?? [] : []), ...(pierce ? app.talentCombat.pierceFrom ?? [] : []), ...(crit ? [app.talentCombat.critFrom] : [])].filter(Boolean).join(", ");
    return AttackBoosts.normalize({ damage: (boosts?.damage ?? 0) + damage, crit: (boosts?.crit ?? 0) + crit, qualities, note });
  }

  /** Extra message flags: Finish the Fight (Improved)'s Critical bonus, for Apply Crit. */
  static messageFlags(app) {
    const crit = app?.talentCombat?.finishTheFight?.crit ?? 0;
    return { ...(crit ? { finishTheFight: { crit } } : {}), ...this.foolFlags(app), ...TalentMystic.messageFlags(app), ...TalentMisc.messageFlags(app), ...TalentVeterans.messageFlags(app) };
  }

  /** Apply Crit: the bonus the attack carries (Finish the Fight (Improved)). */
  static critBonus(message) {
    return Math.max(0, Number(message?.flags?.starwarsffg?.finishTheFight?.crit) || 0);
  }

  /**
   * Once the check is rolled: Dodges used up (and Tactical Dodge earned on a miss), the markers it used,
   * Low Blow's strain, the weapon Hot Swap remembers.
   */
  static async afterRoll(app, message, roll) {
    const extras = app?.talentCombat;
    if (!extras) return;
    const attacker = await fromUuid(extras.attackerUuid).catch(() => null);
    const lines = [];
    await ForceEffects.afterRoll(extras).catch((err) => CONFIG.logger?.warn?.("Force effects: could not count a use", err));

    for (const dodge of extras.dodges ?? []) {
      const target = await fromUuid(dodge.actorUuid).catch(() => null);
      if (!target) continue;
      await applyToTargetActor(target, { type: "remove-marker", key: MARK.dodge });
      // one made at the prompt was announced when it was paid for (helpers/defense-prompt.js)
      if (!dodge.asked) lines.push(t("Done.Dodge", { name: dodge.name }));
      const move = TalentVeterans.dodgeLine(target, dodge.name);
      if (move) lines.push(move);
    }
    await CrewActions.afterRoll(extras);
    for (const entry of extras.consumeTargets ?? []) {
      const target = await fromUuid(entry.actorUuid).catch(() => null);
      if (target) await applyToTargetActor(target, { type: "remove-marker", key: entry.key });
    }
    if (attacker) {
      for (const key of extras.consumeOwn ?? []) await applyToTargetActor(attacker, { type: "remove-marker", key });
    }

    if (extras.hotSwap && attacker?.isOwner) {
      const record = attacker.flags?.starwarsffg?.hotSwap;
      const used = record?.period === extras.hotSwap.period && Array.isArray(record.used) ? record.used : [];
      if (!used.includes(extras.hotSwap.itemId)) await attacker.update({ "flags.starwarsffg.hotSwap": { period: extras.hotSwap.period, used: [...used, extras.hotSwap.itemId] } });
    }

    // tier C: Honorbound counted down, Fearless Diversion's strain
    lines.push(...(await TalentTactics.afterRoll(extras, attacker, message).catch(() => [])));
    if (lines.length) await postLines(lines, { speaker: message?.speaker, whisperLike: message, icon: "fa-solid fa-shield-halved" });

    // what hangs on the attack hitting or missing, and so changes with a reroll
    const after = Object.fromEntries(RESULT_EXTRAS.filter((key) => (Array.isArray(extras[key]) ? extras[key].length : extras[key])).map((key) => [key, extras[key]]));
    if (!foundry.utils.isEmpty(after)) await CheckOutcome.settle(message, "attackTalents", { attackerUuid: attacker?.uuid ?? null, extras: { ...after, targets: extras.targets ?? [] } });
  }

  /** The talents around a check that depend on its result. */
  static async _afterResult({ attackerUuid, extras }, { message, ffg, symbolsKept }) {
    const attacker = attackerUuid ? await fromUuid(attackerUuid).catch(() => null) : null;
    const lines = [];
    // Test of Mettle writes its success into the roll further down (TalentReactions.afterRoll): the attack
    // is a hit already, so no Tactical Dodge for a "miss", and Low Blow / Persistent Targeting count it
    const hit = Number(ffg.success) > 0 || Boolean(extras.testOfMettle);
    for (const dodge of extras.dodges ?? []) {
      const target = await fromUuid(dodge.actorUuid).catch(() => null);
      if (!target || hit || !attacker || talentRanks(target, "Tactical Dodge") <= 0 || !(dodge.count > 0)) continue;
      await applyToTargetActor(target, {
        type: "status",
        status: { key: MARK.tacticalDodge, name: t("Marker.TacticalDodge", { name: attacker.name, count: dodge.count }), img: IMG.tacticalDodge, flags: { against: attacker.uuid, upgrades: dodge.count, ...encounterLifetime() } },
      });
      lines.push(t("Done.TacticalDodge", { name: dodge.name, attacker: attacker.name, count: dodge.count }));
    }
    if (extras.lowBlow && hit) {
      for (const uuid of extras.targets) {
        const token = await fromUuid(uuid).catch(() => null);
        if (!token?.actor) continue;
        const suffered = involuntaryStrain(token.actor, extras.lowBlow).amount;
        const track = await chargeStrain(token.actor, suffered);
        if (track) lines.push(t("Done.LowBlow", { name: token.name, count: suffered }));
      }
    }
    // a hit target joins Persistent Targeting's record
    await TalentChecks.recordHit(attacker, extras, hit);
    // tier D: Test of Mettle's success, Fade Away
    lines.push(...(await TalentReactions.afterRoll(extras, attacker, message).catch(() => [])));
    lines.push(...(await TalentMystic.afterRoll(extras, attacker, message).catch(() => [])));
    // the symbols it added are still there when only single dice were changed
    if (!symbolsKept) lines.push(...(await TalentMisc.afterRoll(extras, message).catch(() => [])));
    // Bladeslinger (Improved): the opposed attack missed
    await TalentSwashbuckler.afterRoll(extras, attacker, message).catch((err) => CONFIG.logger?.warn?.("Bladeslinger: could not offer the hit", err));
    if (lines.length) await postLines(lines, { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-shield-halved" });
  }

  /* -------------------------------------------- */
  /*  Spend Results: Assassinate                  */
  /* -------------------------------------------- */

  /**
   * @param {ChatMessage} message
   * @param {{critBought: boolean, targetActor: ?Actor, roller: ?Actor, hit: boolean}} context
   */
  static spendOptions(message, { critBought, targetActor, roller, hit }) {
    if (!this.enabled || !hit || !critBought || targetActor?.type !== "minion") return [];
    if (talentRanks(roller, "Assassinate") <= 0) return [];
    return [{ id: "talent-assassinate", group: "weapon", title: t("Spend.Assassinate"), description: t("Spend.AssassinateDescription"), costs: { advantage: 1 }, target: "target", automation: { type: "assassinate" } }];
  }

  static async automate(message, automation, target) {
    if (automation.type !== "assassinate") return null;
    const actor = target?.actor;
    if (actor?.type !== "minion") throw new Error(t("Spend.NotMinion"));
    const applied = await applyToTargetActor(actor, { type: "kill-minion" });
    if (!applied) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return { summary: t("Spend.Assassinated", { name: target.name }) };
  }

  /* -------------------------------------------- */
  /*  Precision Strike on the crit card           */
  /* -------------------------------------------- */

  /** What Precision Strike offers on a crit card, or null. */
  static _precision(message) {
    const data = message?.flags?.starwarsffg?.criticalRoller;
    if (!this.enabled || !data?.applied || data.critType !== "criticalinjury" || data.precisionUsed) return null;
    const source = game.messages.get(data.sourceMessageId);
    if (!source) return null;
    const attacker = TalentAutomation.attacker(source);
    if (!attacker) return null;
    const skill = normalize(source.rolls?.[0]?.data?.system?.skill?.value ?? source.rolls?.[0]?.data?.system?.skill);
    const melee = ["brawl", "melee"].includes(skill);
    const base = melee && talentRanks(attacker, "Precision Strike") > 0;
    const improved = melee && talentRanks(attacker, "Precision Strike (Improved)") > 0;
    // tier B: a Hard result for 3 strain, once per session (helpers/talent-attacks.js). Unarmed is any
    // Brawl weapon, as Killer Instincts reads it.
    const supreme = skill === "brawl" && talentRanks(attacker, "Precision Strike (Supreme)") > 0;
    const million = talentRanks(attacker, "One in a Million") > 0;
    if (!base && !improved && !supreme && !million) return null;
    if (!(game.user.isGM || attacker.isOwner)) return null;
    return { data, source, attacker, base, improved, supreme, million };
  }

  static decorateCritCard(message, html) {
    const offer = this._precision(message);
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!offer || !root || root.querySelector(".ffg-precision-strike")) return;
    const card = root.querySelector(".ffg-critical-card") ?? root.querySelector(".message-content");
    if (!card) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ffg-precision-strike";
    button.innerHTML = `<i class="fa-solid fa-crosshairs"></i> ${escapeHTML(offer.base || offer.improved || offer.supreme ? t("Precision.Button") : "One in a Million")}`;
    // clicked through the page-wide listener in register(): a redraw of the card drops bound listeners
    card.append(button);
  }

  /** The injuries (slugs) an actor has already chosen with Precision Strike this encounter. */
  static _precisionUsed(actor) {
    const record = actor?.flags?.starwarsffg?.[PRECISION_FLAG];
    if (!TalentUses.enabled || record?.period !== TalentUses.period("encounter")) return [];
    return Array.isArray(record.names) ? record.names : [];
  }

  /**
   * Change an applied Critical Injury to an Easy (or Average, Hard) one for strain.
   *
   * House rules for Precision Strike: each injury can be chosen once per encounter, and the target's Durable and the
   * like come off the chosen injury's highest number afterwards, which may make it a lesser one. One in a Million is
   * its own talent and has neither.
   */
  static async precisionStrike(message) {
    const offer = this._precision(message);
    if (!offer) return;
    const { data, attacker } = offer;
    const target = await fromUuid(data.target?.actorUuid).catch(() => null);
    if (!target) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
    // Improved once per round
    const improvedFree = offer.improved && !(TalentUses.enabled && TalentUses.used(attacker, slug("Precision Strike (Improved)"), "round"));
    const tiers = [];
    if (offer.base) tiers.push({ value: "easy", severity: [1], strain: 1, label: t("Precision.Easy") });
    if (offer.improved && (improvedFree || game.user.isGM)) tiers.push({ value: "average", severity: [1, 2], strain: 2, label: t(improvedFree ? "Precision.Average" : "Precision.AverageUsed") });
    // Precision Strike (Supreme) / One in a Million: any Hard result, 3 strain, once per session each
    for (const [flag, talent] of [["supreme", "Precision Strike (Supreme)"], ["million", "One in a Million"]]) {
      if (!offer[flag]) continue;
      const free = !(TalentUses.enabled && TalentUses.used(attacker, slug(talent), "session"));
      if (free || game.user.isGM) tiers.push({ value: flag, talent, severity: [3], strain: 3, label: game.i18n.format(free ? "SWFFG.TalentAttacks.Precision.Hard" : "SWFFG.TalentAttacks.Precision.HardUsed", { talent }) });
    }
    if (!tiers.length) return ui.notifications.warn(game.i18n.format("SWFFG.TalentUses.AlreadyUsed", { talent: "Precision Strike (Improved)", period: game.i18n.localize("SWFFG.TalentUses.Period.round") }));
    const crits = game.items.filter((item) => item.type === "criticalinjury").sort((a, b) => (Number(a.system?.min) || 0) - (Number(b.system?.min) || 0));
    const optionsFor = (tier) => crits.filter((item) => tier.severity.includes(Number(item.system?.severity) || 0));
    const tierSelect = `<div class="form-group"><label>${escapeHTML(t("Precision.Tier"))}</label><select name="tier">${tiers.map((tier) => `<option value="${tier.value}">${escapeHTML(tier.label)}</option>`).join("")}</select></div>`;
    const all = new Map();
    for (const tier of tiers) for (const item of optionsFor(tier)) all.set(item.uuid, item);
    if (!all.size) return ui.notifications.warn(t("Precision.NoCrits"));
    const chosenBefore = this._precisionUsed(attacker);
    const spent = (item) => chosenBefore.includes(slug(item.name));
    // One in a Million may still pick any of them
    const closed = (item) => spent(item) && !game.user.isGM && !tiers.some((tier) => tier.value === "million");
    if ([...all.values()].every(closed)) return ui.notifications.warn(t("Precision.AllUsed"));
    const critSelect = `<div class="form-group"><label>${escapeHTML(t("Precision.Result"))}</label><select name="crit">${[...all.values()].map((item) => `<option value="${escapeHTML(item.uuid)}" ${closed(item) ? "disabled" : ""}>${escapeHTML(item.name)} (${"[DI]".repeat(Number(item.system?.severity) || 0) || "-"})${spent(item) ? ` - ${escapeHTML(t("Precision.ChosenBefore"))}` : ""}</option>`).join("")}</select></div>`;
    const chosen = await DialogV2.prompt({
      window: { title: t("Precision.Title", { name: data.target?.targetName ?? target.name }) },
      classes: ["dialog", "starwarsffg"],
      content: `<p class="notes">${escapeHTML(t("Precision.Hint", { crit: data.applied.name }))}</p>${tierSelect}${critSelect}`,
      ok: { label: t("Precision.Apply"), callback: (_event, button) => ({ tier: button.form.elements.tier.value, crit: button.form.elements.crit.value }) },
      rejectClose: false,
    });
    if (!chosen) return;
    const tier = tiers.find((entry) => entry.value === chosen.tier);
    const item = all.get(chosen.crit);
    if (!tier || !item || !tier.severity.includes(Number(item.system?.severity) || 0)) return ui.notifications.warn(t("Precision.WrongTier"));
    const precision = tier.value !== "million";
    if (precision && spent(item) && !game.user.isGM) return ui.notifications.warn(t("Precision.OncePerEncounter", { crit: item.name }));

    // what the target takes off, from the chosen injury's highest number
    const { ApplyCrit } = await import("./apply-crit.js");
    const highest = Number(item.system?.max) || 0;
    const reduction = precision && highest > 0 ? ApplyCrit.critReduction(target) : 0;
    const total = Math.max(1, highest - reduction);
    let final = item;
    let stopped = false;
    if (reduction > 0) {
      stopped = TalentAttacks.unstoppable(target, total);
      const roller = await TalentAttacks._roller("criticalinjury");
      const table = roller._resolveApplyTable();
      final = (table ? await roller._resolveTableCritical(table, total) : null) ?? item;
    }

    // the crit the roll applied comes off, the chosen one goes on
    const applied = target.items.filter((owned) => owned.type === "criticalinjury" && owned.flags?.starwarsffg?.critContext?.sourceMessageId === data.sourceMessageId && owned.name === data.applied.name);
    const old = applied.at(-1);
    if (old) await applyToTargetActor(target, { type: "heal-crit", itemIds: [old.id], undone: true });
    if (!stopped && !(await CriticalRollerFFG.applyCriticalTo(target.uuid, final, data.sourceMessageId))) return;
    const track = await chargeStrain(attacker, tier.strain);
    if (tier.value === "average") await stampUse(attacker, "Precision Strike (Improved)", "round");
    if (tier.talent) await stampUse(attacker, tier.talent, "session");
    if (precision && TalentUses.enabled && attacker.isOwner) {
      await attacker.update({ [`flags.starwarsffg.${PRECISION_FLAG}`]: { period: TalentUses.period("encounter"), names: [...new Set([...chosenBefore, slug(item.name)])] } });
    }
    if (message.isOwner) await message.update({ "flags.starwarsffg.criticalRoller.precisionUsed": true });
    const lines = [t(track === "wounds" ? "Precision.DoneWounds" : "Precision.Done", { name: attacker.name, target: target.name, from: data.applied.name, to: item.name, count: tier.strain })];
    if (reduction > 0) lines.push(t(stopped ? "Precision.ReducedToNothing" : final.name === item.name ? "Precision.ReducedSame" : "Precision.Reduced", { target: target.name, count: reduction, from: highest, to: total, crit: final.name }));
    await postLines(lines, { speaker: ChatMessage.getSpeaker({ actor: attacker }), icon: "fa-solid fa-crosshairs" });
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  /** The tier-3 buttons the Pilot shows for an actor. */
  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const ranks = (name) => talentRanks(actor, name);
    const used = (talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
    if (ranks("Dodge") > 0) out.push({ key: "dodge", talent: "Dodge", label: t("Pilot.Dodge"), icon: "fa-solid fa-person-running", active: !!marker(actor, MARK.dodge), tooltip: t("Pilot.DodgeHint") });
    if (ranks("Coordination Dodge") > 0) out.push({ key: "coordinationDodge", talent: "Coordination Dodge", label: t("Pilot.CoordinationDodge"), icon: "fa-solid fa-feather", active: !!marker(actor, MARK.coordinationDodge), tooltip: t("Pilot.CoordinationDodgeHint") });
    if (PcAbilities.bodyGuardRanks(actor) > 0) out.push({ key: "bodyGuard", talent: "Body Guard", label: t("Pilot.BodyGuard"), icon: "fa-solid fa-user-shield", used: used("Body Guard", "round"), maneuver: true, tooltip: t("Pilot.BodyGuardHint") });
    if (ranks("Precise Aim") > 0) out.push({ key: "preciseAim", talent: "Precise Aim", label: t("Pilot.PreciseAim"), icon: "fa-solid fa-bullseye", used: used("Precise Aim", "round"), maneuver: true, active: !!marker(actor, MARK.preciseAim), tooltip: t("Pilot.PreciseAimHint") });
    if (ranks("Finish the Fight") > 0) out.push({ key: "finishTheFight", talent: "Finish the Fight", label: t("Pilot.FinishTheFight"), icon: "fa-solid fa-hand-fist", active: !!marker(actor, MARK.finishTheFight), tooltip: t("Pilot.FinishTheFightHint") });
    return out;
  }

  /**
   * Run a tier-3 Pilot entry.
   * @param {Actor} actor
   * @param {string} key
   * @param {{spendManeuver?: Function}} pilot  the Pilot's turn bookkeeping
   */
  static async run(actor, key, pilot = {}) {
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    switch (key) {
      case "dodge": {
        const max = talentRanks(actor, "Dodge");
        const count = await askCount("Dodge", t("Ask.Strain", { max }), max);
        if (!count) return;
        const track = await chargeStrain(actor, count);
        await applyToTargetActor(actor, { type: "status", status: { key: MARK.dodge, name: t("Marker.Dodge", { count }), img: IMG.dodge, thisRound: true, flags: { incomingUpgrades: count, ...outOfCombatLifetime() } } });
        return postLines([t(track === "wounds" ? "Done.DodgingWounds" : "Done.Dodging", { name: actor.name, count })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-person-running" });
      }
      case "coordinationDodge": {
        const failures = this._skillRank(actor, "Coordination");
        if (!failures) return ui.notifications.warn(t("Errors.NoCoordination"));
        const paid = await payDestiny(actor);
        await applyToTargetActor(actor, { type: "status", status: { key: MARK.coordinationDodge, name: t("Marker.CoordinationDodge", { count: failures }), img: IMG.coordinationDodge, thisRound: true, flags: { failures, ...outOfCombatLifetime() } } });
        return postLines([t("Done.CoordinationDodge", { name: actor.name, count: failures }), DestinySession.spentText(paid.side, paid.pool)], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-feather" });
      }
      case "bodyGuard": {
        if (!(await mayUse(actor, "Body Guard", "round"))) return;
        const own = tokenOf(actor);
        // a person to stand in front of: never a vehicle token
        const allies = own ? tokensNear(own, { side: "ally", band: "engaged" }).filter((token) => token.actor && token.actor.type !== "vehicle") : [];
        if (!allies.length) return ui.notifications.warn(t("Errors.NoEngagedAlly"));
        const max = PcAbilities.bodyGuardRanks(actor);
        const picked = await askChoices({
          title: "Body Guard",
          hint: t("Ask.BodyGuard"),
          choices: allies.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index === 0 })),
          // Supreme: any number of them, up to the ranks in Resilience
          ...(TalentUpgrades.guardLimit(actor) > 1 ? { max: TalentUpgrades.guardLimit(actor) } : { one: true }),
          extra: `<div class="form-group"><label>${escapeHTML(t("Ask.Strain", { max }))}</label><input type="number" name="count" min="1" max="${max}" value="${max}" /></div>`,
        });
        const guarded = allies.filter((token) => picked?.values?.includes(token.document.uuid));
        const ally = guarded[0] ?? null;
        const count = Math.clamp(Math.trunc(Number(picked?.form?.count) || 0), 0, max);
        if (!ally || !count) return;
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, count);
        const takes = await TalentUpgrades.takesAttacks(actor, ally);
        for (const token of guarded) await applyToTargetActor(token.actor, {
          type: "status",
          status: { key: MARK.bodyGuard, name: t("Marker.BodyGuard", { name: actor.name, count }), img: IMG.bodyGuard, untilNextTurnStart: true, turnOf: actor.uuid, flags: { incomingUpgrades: count, guard: actor.uuid, guardName: actor.name, ...PcAbilities.guardFlags(actor, token.actor), ...(token === ally ? takes.flags : {}), ...outOfCombatLifetime() } },
        });
        await stampUse(actor, "Body Guard", "round");
        return postLines([t(track === "wounds" ? "Done.BodyGuardWounds" : "Done.BodyGuard", { name: actor.name, ally: guarded.map((token) => token.name).join(", "), count }), ...takes.lines], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-user-shield" });
      }
      case "preciseAim": {
        if (!(await mayUse(actor, "Precise Aim", "round"))) return;
        const targets = targetsOf(actor);
        if (targets.length !== 1) return ui.notifications.warn(t("Errors.OneTarget"));
        const max = talentRanks(actor, "Precise Aim");
        const count = await askCount("Precise Aim", t("Ask.Strain", { max }), max);
        if (!count) return;
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, count);
        const target = targets[0];
        await applyToTargetActor(actor, {
          type: "status",
          status: { key: MARK.preciseAim, name: t("Marker.PreciseAim", { name: target.name, count }), img: IMG.preciseAim, flags: { targetUuid: target.document.uuid, amount: count, ...encounterLifetime() } },
        });
        // Precise Aim (Improved): "all non-Gunnery attacks made by the character this round" - outlives the
        // aim itself, which the next attack uses up
        if (talentRanks(actor, "Precise Aim (Improved)") > 0) {
          await applyToTargetActor(actor, {
            type: "status",
            status: { key: MARK.preciseAimPierce, name: t("Marker.PreciseAimPierce", { count: max }), img: IMG.preciseAim, thisRound: true, flags: { amount: max, ...outOfCombatLifetime() } },
          });
        }
        await stampUse(actor, "Precise Aim", "round");
        return postLines([t(track === "wounds" ? "Done.PreciseAimWounds" : "Done.PreciseAim", { name: actor.name, target: target.name, count })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-bullseye" });
      }
      case "finishTheFight": {
        const resilience = this._skillRank(actor, "Resilience");
        if (!resilience) return ui.notifications.warn(t("Errors.NoResilience"));
        const improved = talentRanks(actor, "Finish the Fight (Improved)") > 0;
        const track = await chargeStrain(actor, 2);
        const flags = { damage: resilience, crit: improved ? 10 * resilience : 0 };
        await applyToTargetActor(actor, {
          type: "status",
          status: { key: MARK.finishTheFight, name: t("Marker.FinishTheFight", { damage: resilience }), img: IMG.finishTheFight, untilEndOfNextTurn: true, flags },
        });
        return postLines([t(track === "wounds" ? "Done.FinishTheFightWounds" : "Done.FinishTheFight", { name: actor.name, damage: resilience }), ...(improved ? [t("Done.FinishTheFightImproved", { crit: flags.crit })] : [])], {
          speaker: ChatMessage.getSpeaker({ actor }),
          icon: "fa-solid fa-hand-fist",
        });
      }
    }
  }

  static _skillRank(actor, name) {
    const skills = actor?.system?.skills ?? {};
    const key = Object.keys(skills).find((entry) => normalize(entry) === normalize(name) || normalize(skills[entry]?.label) === normalize(name));
    return Math.max(0, Number(skills[key]?.rank) || 0);
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** The GM's half of a Destiny Point paid by a player. */
  static async _payLocal(actor) {
    if (!actor) throw new Error(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
    const side = DestinySession.side(actor);
    const empty = DestinySession.emptyReason(side);
    if (empty) throw new Error(empty);
    const pool = await DestinySession.spend(side);
    return { side, pool };
  }

  /** Call once at ready. */
  static register() {
    CheckOutcome.define("attackTalents", (data, ctx) => this._afterResult(data, ctx));
    if (CONFIG.queries) {
      // a choice the GM's client needs from the player it is carrying something out for
      CONFIG.queries[CHOICES_QUERY] = async ({ title, hint, choices, max, one } = {}, { user } = {}) => {
        if (!user?.isGM || !Array.isArray(choices)) throw new Error("Not allowed");
        const answer = await askChoices({ title, hint, choices, max: max ?? Infinity, one });
        return answer ? { values: answer.values, form: {} } : null;
      };
      CONFIG.queries[DESTINY_QUERY] = async ({ actorUuid } = {}, { user } = {}) => {
        const actor = actorUuid ? await fromUuid(actorUuid) : null;
        // only for a character the asking player owns
        if (!actor || !user || !actor.testUserPermission?.(user, "OWNER")) throw new Error("Not allowed");
        return this._payLocal(actor);
      };
    }
    if (!this.enabled) return;
    // the crit card's Precision Strike button (decorateCritCard, called from the system's chat render hook)
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-precision-strike") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this.precisionStrike(message)
        .catch((err) => {
          console.error("Star Wars FFG | Precision Strike failed", err);
          ui.notifications.error(err?.message || t("Precision.Failed"));
        })
        .finally(() => {
          button.disabled = false;
        });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
