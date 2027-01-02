/**
 * Talent Automation, tier C of the compendium survey (same toggle as helpers/talent-automation.js): Pilot
 * check actions that leave markers, maneuvers, self-recovery and the passives read around a check.
 *
 * Check actions (the Character Pilot's Talent Actions; the card gets an Apply button on a success, through
 * helpers/talent-actions.js, which hands any key it does not know to {@link TalentTactics.apply}):
 *   Inspiring Rhetoric / Scathing Tirade   Average Leadership / Coercion: one ally (foe) within short range per
 *                       success recovers (suffers) 1 strain, an advantage 1 more each; Improved: a boost (setback)
 *                       on all their checks for rounds = Leadership (Coercion) ranks; Supreme: a maneuver for 1 strain.
 *   Field Commander     Average Leadership: a notice of who may take the free maneuver (or action) - table ruling.
 *   Inspiring Leadership  Average Leadership: up to Presence allies within short add a success to their next check.
 *   Sage Advice         once per encounter, Average Charm: an ally within medium decreases its next check's difficulty.
 *   Stern Mentor        once per encounter, Hard Coercion: up to Willpower allies suffer 2 strain to decrease theirs.
 *   One For All         once per round, Hard Leadership: 1 ally within medium (+1 per 2 more successes) decreases
 *                       its next check's difficulty; 3 advantage or a triumph also downgrades it.
 *   Stand Firm!         once per encounter, Hard Leadership: an ally within medium per success, wound threshold
 *                       + Presence until the encounter ends (not cumulative: one marker key).
 *   Trust the Captain   Hard Leadership: allies within short add ranks to Discipline for the encounter.
 *   Valuable Facts      once per encounter, Average Knowledge: an ally may add a triumph to one check this
 *                       encounter (a Talents panel tick box while its marker lasts).
 *   Saw it Coming       once per encounter, Hard Perception: attacks at the character or an ally within short of
 *                       it add 2 threat (a triumph: and a failure) until the character's next turn.
 *   Pin                 opposed Athletics, an engaged foe: immobilized until the end of the character's next turn
 *                       (a triumph: one turn more).
 *   Terrify             Hard Coercion (Improved: Average) with Force dice: a target within medium disoriented per
 *                       success, 2 advantage a round longer, a Force point immobilizes, Improved's triumph staggers.
 *   Target Acquired     opposed Coercion vs Discipline: immobilized until the end of the next round, 2 advantage
 *                       for another foe.
 *   Reach For the Sky   once per encounter, Hard Coercion / Leadership: up to Willpower characters suffer 1 strain
 *                       per maneuver this encounter (charged by the Pilot's maneuver buttons).
 *   Know Your Prey      once per encounter, Hard Knowledge (Science): checks targeting the character (and an ally
 *                       per advantage) add 2 setback this encounter, a triumph upgrades their difficulty.
 *   Hunter's Quarry     Hard Survival on a target: attacks at it have their ability upgraded until the end of the
 *                       character's next turn; Improved: a maneuver for 2 strain.
 *   Honorbound          once per encounter, opposed Negotiation vs Cool: the target's next combat or Deception
 *                       check adds a failure and a threat (2 advantage: one more check, a triumph: another target).
 *   Ultimatum           once per encounter, opposed Negotiation vs Cool: attacks at the target add a success this
 *                       encounter (3 advantage or a triumph: another target).
 *   Penance             once per session, opposed Knowledge (Society) vs Deception: the character's checks at the
 *                       target add an advantage (+1 per 2 more successes) this encounter.
 *   Subterfuge          once per session, opposed Deception: a triumph on the character's next combat check at the
 *                       foe before the end of its next turn.
 *   Fearless Diversion  once per session, Hard Cool: a foe within medium per success suffers 3 strain to attack
 *                       anyone else until the end of the next round; 3 advantage or a triumph: a failure on each
 *                       attack at the character.
 *   Makashi Flourish    once per encounter, Average Melee (Presence): an engaged foe suffers strain = successes,
 *                       the character recovers as much.
 *   Hard Headed         Daunting Discipline less a rank per rank: staggered / disoriented end; Improved: out of
 *                       strain incapacitation, Formidable less a rank per further rank, strain to threshold - 1.
 * Maneuvers and incidentals without a check:
 *   Side Step           once per round, strain up to ranks: incoming ranged attacks upgraded as often until the
 *                       character's next turn (user ruling). Improved: a Spend Results hit back (talent-reactions.js).
 *   True Aim, Intense Focus, Empty The Self, Eye of the Storm (Blast on the next Brawl attack this turn), Saber
 *   Swarm (Linked on the next Melee / Lightsaber attack this turn), Rain of Death (Auto-fire adds no difficulty this
 *   turn), Sniper Shot (difficulty upgraded per extra band), Heroic Charge (+ Improved).
 *   Heavy Stance        2 strain, until ended (an incidental) or the encounter is over: 1 advantage on the character's
 *                       attacks the round it is taken and 2 from the next, weapon qualities and Criticals against it cost
 *                       an advantage more (`stanceCost`), and moving asks to end it first (`mayMove`).
 *   No Time To Bleed / No Time to Die, Mind Over Matter, Intense Presence, Flows Through All Things, Toughened
 *   (Improved), Ichor Transfusion; Heroic Fortitude / Mental Fortress / Steely Nerves (a Destiny Point: Critical
 *   Injuries' dice and characteristic losses left out of those characteristics' checks this encounter).
 * Passives read around a check: Moving Target, Tactical Evasion (the Pilot's Move button counts), Got You Covered.
 */
import DiceHelpers from "./dice-helpers.js";
import DestinySession from "./destiny-session.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import TalentAttacks from "./talent-attacks.js";
import TalentMystic from "./talent-mystic.js";
import TalentSpy from "./talent-spy.js";
import { askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { MARKER, NEXT_CHECK, STATUS, applyNextCheckLocal, findMarkerEffect, findStatusEffect, strainTrack } from "./status-effects.js";
import { activeCombat, usesSlots } from "./combat-turns.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { escapeHTML } from "./html.js";
import ForcePoints from "./force-points.js";
import { involuntaryStrain } from "./talent-upgrades.js";

const { DialogV2 } = foundry.applications.api;
const FLAG = "talentAction";

/** The markers' `tool` keys. */
export const TMARK = Object.freeze({
  inspiringRhetoric: "talent-inspiring-rhetoric",
  scathingTirade: "talent-scathing-tirade",
  inspiringLeadership: "talent-inspiring-leadership",
  sageAdvice: "talent-sage-advice",
  sternMentor: "talent-stern-mentor",
  oneForAll: "talent-one-for-all",
  standFirm: "talent-stand-firm",
  trustTheCaptain: "talent-trust-the-captain",
  valuableFacts: "talent-valuable-facts",
  sawItComing: "talent-saw-it-coming",
  reachForTheSky: "talent-reach-for-the-sky",
  knowYourPrey: "talent-know-your-prey",
  huntersQuarry: "talent-hunters-quarry",
  honorbound: "talent-honorbound",
  ultimatum: "talent-ultimatum",
  penance: "talent-penance",
  subterfuge: "talent-subterfuge",
  diversion: "talent-fearless-diversion",
  diversionFailure: "talent-fearless-diversion-self",
  sideStep: "talent-side-step",
  intenseFocus: "talent-intense-focus",
  emptyTheSelf: "talent-empty-the-self",
  eyeOfTheStorm: "talent-eye-of-the-storm",
  saberSwarm: "talent-saber-swarm",
  rainOfDeath: "talent-rain-of-death",
  sniperShot: "talent-sniper-shot",
  heroicCharge: "talent-heroic-charge",
  critIgnore: "talent-crit-ignore",
  heavyStance: "talent-heavy-stance",
});

const IMG = {
  boost: "icons/svg/upgrade.svg",
  setback: "icons/svg/downgrade.svg",
  next: "icons/svg/dice-target.svg",
  shield: "icons/svg/shield.svg",
  eye: "icons/svg/eye.svg",
  terror: "icons/svg/terror.svg",
  target: "icons/svg/target.svg",
  chain: "icons/svg/net.svg",
  stagger: "icons/svg/daze.svg",
  run: "icons/svg/wingfoot.svg",
  sword: "icons/svg/sword.svg",
  heal: "icons/svg/regen.svg",
};

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentTactics.${key}`, data) : game.i18n.localize(`SWFFG.TalentTactics.${key}`));

/** The Encounter Recovery counter. */
export function encounterCounter() {
  try {
    return Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", "recoveryEncounter"))) || 1);
  } catch (err) {
    return 1;
  }
}

const sessionId = () => DestinySession.state().session ?? "first";

/** A skill's key on an actor, by key, name or label. */
export function skillKeyOf(actor, name) {
  const skills = actor?.system?.skills ?? {};
  if (skills[name]) return name;
  const wanted = normalize(name);
  return Object.keys(skills).find((key) => normalize(key) === wanted || normalize(game.i18n.localize(skills[key]?.label ?? "")) === wanted) ?? null;
}

/** Every skill a name stands for: "Computers" is both Computers skills where the list splits it. */
export function skillKeysOf(actor, name) {
  const key = skillKeyOf(actor, name);
  if (key) return [key];
  return normalize(name) === "computers" ? Object.keys(actor?.system?.skills ?? {}).filter((entry) => normalize(entry).startsWith("computers")) : [];
}

export function rankOf(actor, name) {
  const key = skillKeyOf(actor, name);
  return Math.max(0, Number(actor?.system?.skills?.[key]?.rank) || 0);
}

export function charOf(actor, name) {
  return Math.max(0, Number(actor?.system?.characteristics?.[name]?.value) || 0);
}

/** No Time to Die as the Executioner folio words it: an incidental that costs no Destiny Point. Read off the character's own copy. */
function diesFree(actor) {
  const text = (actor?.talentList ?? []).find((talent) => normalize(talent?.name) === "notimetodie")?.description ?? "";
  return /\bincidental\b/i.test(text) && !/\bdestiny\b/i.test(text);
}

export function forceRating(actor) {
  return Math.max(0, Math.trunc(Number(actor?.system?.stats?.forcePool?.max)) || 0);
}

/** One change per skill of the actor on a pool field, optionally only the named skills. */
export function skillChanges(actor, field, value = 1, only = null) {
  return Object.keys(actor?.system?.skills ?? {})
    .filter((key) => !only || only.includes(normalize(key)))
    .map((key) => ({ key: `system.skills.${key}.${field}`, type: AE_TYPES.ADD, value: String(value) }));
}

/**
 * Put a talent marker on an actor (through the GM when this user does not own it), with a lifetime:
 * `once` (the next check), `encounter`, `session`, `rounds`, `thisRound`, or a turn lifetime
 * (`untilNextTurnStart`, `untilEndOfNextTurn` + `extraTurns`, `untilEndOfTurn`) with `turnOf`. Out of combat a
 * round or turn lifetime has nothing to count it, so the marker lasts until the encounter ends.
 */
export async function mark(actor, { key = null, statusId = null, name = null, img = null, changes = [], flags = {}, life = {} }) {
  if (!actor) return null;
  const own = { ...flags };
  const status = { key, statusId, name, img, flags: own };
  if (!statusId) status.changes = changes;
  if (life.once) own.duration = "once";
  if (life.encounter) own.talentEncounter = encounterCounter();
  if (life.session) own.talentSession = sessionId();
  const timed = ["rounds", "thisRound", "untilNextTurnStart", "untilEndOfNextTurn", "untilEndOfTurn"].some((field) => life[field]);
  if (timed) {
    if (activeCombat()?.started) {
      for (const field of ["rounds", "thisRound", "untilNextTurnStart", "untilEndOfNextTurn", "untilEndOfTurn", "extraTurns", "turnOf"]) if (life[field] !== undefined) status[field] = life[field];
    } else own.talentEncounter ??= encounterCounter();
  }
  return applyToTargetActor(actor, { type: "status", status });
}

/** Recover strain or wounds (never below 0). @returns {Promise<number>} how much */
export async function recover(actor, track, amount) {
  const value = Math.max(0, Number(actor?.system?.stats?.[track]?.value) || 0);
  const heal = Math.min(value, Math.max(0, Math.trunc(amount) || 0));
  if (heal > 0) await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: -heal });
  return heal;
}

/** Whether a token's combatant has acted in the round now running (slot claims, else turn order). */
export function actedThisRound(token, combat = activeCombat()) {
  const doc = token?.document ?? token;
  if (!combat?.started || !doc) return false;
  const ids = new Set(combat.combatants.filter((combatant) => combatant.tokenId === doc.id).map((combatant) => combatant.id));
  if (!ids.size) return false;
  if (usesSlots(combat)) {
    const claims = combat.getFlag("starwarsffg", "combatClaims") ?? {};
    return Object.values(claims[combat.round] ?? claims[String(combat.round)] ?? {}).some((id) => ids.has(id));
  }
  return combat.turns.some((turn, index) => ids.has(turn.id) && index <= combat.turn);
}

/** The key of the round now running, for "this round" records. */
function roundKey() {
  const combat = activeCombat();
  return combat?.started ? `${combat.id}:${combat.round}` : null;
}

/**
 * A dialog of tokens, each with a number: how much each gets. `rows` caps how many may get any, `extra` how
 * much may go beyond 1 in total (Inspiring Rhetoric's successes and advantage).
 * @returns {Promise<?Map<string, number>>}
 */
export async function askAmounts({ title, hint = "", tokens, rows, extra = 0, extraLabel = "" }) {
  if (!tokens?.length) return null;
  const list = tokens
    .map((token, index) => `<div class="form-group"><label>${escapeHTML(token.name)}</label><input type="number" name="amount-${index}" min="0" max="${1 + extra}" value="${index < rows ? 1 : 0}" style="flex:0 0 4em;" /></div>`)
    .join("");
  const values = await DialogV2.prompt({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content: `${hint ? `<p class="notes">${escapeHTML(hint)}</p>` : ""}${extraLabel ? `<p class="notes">${escapeHTML(extraLabel)}</p>` : ""}<div style="max-height:18em;overflow:auto;">${list}</div>`,
    ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => tokens.map((_token, index) => Math.max(0, Math.trunc(Number(button.form.elements[`amount-${index}`]?.value)) || 0)) },
    rejectClose: false,
  });
  if (!values) return null;
  const given = values.filter((value) => value > 0).length;
  const beyond = values.reduce((sum, value) => sum + Math.max(0, value - 1), 0);
  if (given > rows || beyond > extra) {
    ui.notifications.warn(t("Errors.TooMuch", { rows, extra }));
    return null;
  }
  return new Map(tokens.map((token, index) => [token.document.uuid, values[index]]).filter(([, value]) => value > 0));
}

/**
 * Roll a talent's check through the roll dialog, flagged so its card gets the Apply button. An opposed check
 * takes its difficulty from the opponent's characteristic and ranks. `swap` lets the dialog change the skill or
 * characteristic (Force of Personality), `after` runs once the check is rolled, `outcome` (dice/check-outcome.js) is
 * what its result does, applied again to a reroll.
 */
export async function rollTalentCheck(actor, { key, talent, skills, difficulty = 2, opposed = null, characteristic = null, force = 0, period = null, pilot = {}, data = {}, asManeuver = false, swap = false, after = null, outcome = null, downgrade = 0, upgrade = 0, boost = 0 }) {
  // alternatives may name the same skill ("Knowledge (Science)" and "Science"): offer it once
  const keys = [...new Set(skills.flatMap((name) => skillKeysOf(actor, name)))];
  let chosen = keys[0] ?? null;
  if (keys.length > 1) {
    chosen = await DialogV2.prompt({
      window: { title: talent },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="form-group"><label>${escapeHTML(game.i18n.localize("SWFFG.TalentActions.Ask.Skill"))}</label><select name="skill">${keys.map((entry) => `<option value="${escapeHTML(entry)}">${escapeHTML(game.i18n.localize(actor.system.skills[entry]?.label ?? entry))}</option>`).join("")}</select></div>`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.skill.value },
      rejectClose: false,
    });
    if (!chosen) return null;
  }
  if (!chosen) return ui.notifications.warn(game.i18n.format("SWFFG.TalentActions.Errors.NoSkill", { skill: skills[0] }));
  let base = difficulty;
  let upgrades = 0;
  if (opposed?.actor) {
    // `sameSkill`: by their ranks in whichever skill was chosen (Bad Info)
    const theirs = skillKeyOf(opposed.actor, opposed.sameSkill ? chosen : opposed.skill);
    const which = opposed.characteristic ?? opposed.actor.system?.skills?.[theirs]?.characteristic ?? (opposed.sameSkill ? actor.system.skills[chosen]?.characteristic : undefined);
    const c = charOf(opposed.actor, which);
    const r = Math.max(0, Number(opposed.actor.system?.skills?.[theirs]?.rank) || 0);
    base = Math.max(c, r);
    upgrades = Math.min(c, r);
  }
  if (asManeuver && !(await (pilot.spendManeuver ?? (async () => true))())) return null;
  // Sphere of Influence and Close Confidant on a talent's own social check (helpers/talent-mystic.js)
  const talentExtras = TalentMystic.checkExtras(actor, chosen);
  const assemble = async (overrides) => {
    const assembled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: chosen, baseDifficulty: base, overrides: overrides?.skill || overrides?.characteristic ? overrides : characteristic ? { characteristic } : null, talentExtras });
    if (upgrades) assembled.dicePool.upgradeDifficulty(upgrades);
    for (let left = downgrade; left > 0 && assembled.dicePool.challenge > 0; left--) {
      assembled.dicePool.challenge -= 1;
      assembled.dicePool.difficulty += 1;
    }
    if (upgrade) assembled.dicePool.upgrade(upgrade);
    if (boost) assembled.dicePool.boost += boost;
    // the same dice a talent of the data set may have put on the skill already
    if (force) assembled.dicePool.force = Math.max(Number(assembled.dicePool.force) || 0, force);
    return assembled;
  };
  const rolled = await assemble(null);
  const label = game.i18n.localize(rolled.label);
  const sheetData = await actor.sheet.getData();
  return DiceHelpers.displayRollDialog(sheetData, rolled.dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${label}`, rolled.label, { name: label, type: "skill" }, talent, undefined, {
    // Under The Gun may roll a talent's own social check with a weapon's skill (helpers/talent-spy.js)
    ...(swap || TalentSpy.swapsSocial(actor, chosen) ? { profile: DiceHelpers.buildProfileOptions(actor.system, null, rolled, assemble) } : {}),
    talentCombat: talentExtras,
    rangeNotice: TalentMystic.notice(talentExtras),
    messageFlags: { [FLAG]: { key, talent, actorUuid: actor.uuid, ...(asManeuver ? { asManeuver: true } : {}), ...data } },
    outcome,
    onRolled: async (message, roll) => {
      if (period) await stampUse(actor, talent, period);
      if (after) await after(message, roll);
      if (!asManeuver) await pilot.spendAction?.();
    },
  });
}

/** Target Acquired (Improved): how many of the conditions it names a foe suffers. */
function conditions(foe) {
  const statuses = [STATUS.disoriented, STATUS.prone, STATUS.immobilized, "burning"];
  const marks = [MARKER.staggered, "talent-tv-crippling-blow"];
  const burning = [...(foe?.effects ?? [])].some((effect) => !effect.disabled && effect.flags?.starwarsffg?.hazard?.kind === "fire");
  return statuses.filter((status) => foe?.statuses?.has?.(status)).length + marks.filter((key) => marker(foe, key) || findMarkerEffect(foe, key)).length + (burning && !foe.statuses?.has?.("burning") ? 1 : 0);
}

/** Ask whether a talent with a Supreme / Improved maneuver form is used as one. */
async function askManeuver(talent, label) {
  const pick = await DialogV2.wait({
    window: { title: talent },
    content: `<p>${escapeHTML(label)}</p>`,
    buttons: [
      { action: "action", label: t("Ask.AsAction"), default: true },
      { action: "maneuver", label: t("Ask.AsManeuver") },
    ],
    rejectClose: false,
  });
  return pick ?? null;
}

/** The single targeted token, warned about when there is not exactly one. */
export function oneTarget(actor) {
  const targets = targetsOf(actor);
  if (targets.length !== 1) {
    ui.notifications.warn(game.i18n.localize("SWFFG.TalentActions.Errors.OneTarget"));
    return null;
  }
  return targets[0];
}

/** Warn (not refuse) when a target is beyond a band. */
export function warnBand(actor, token, band) {
  const own = tokenOf(actor);
  if (own && token && !tokensNear(own, { side: "any", band }).includes(token)) ui.notifications.warn(t("Errors.Range", { name: token.name, band: game.i18n.localize(`SWFFG.TalentActions.Band.${band}`) }));
}

/** House rule: Inspiring Rhetoric once per encounter out of combat, freely in a fight. */
const rhetoricPeriod = () => (activeCombat()?.started ? null : "encounter");

const CHECKS = {
  // key: [talent, skills, difficulty, period]
  inspiringRhetoric: ["Inspiring Rhetoric", ["Leadership"], 2, null],
  scathingTirade: ["Scathing Tirade", ["Coercion"], 2, null],
  fieldCommander: ["Field Commander", ["Leadership"], 2, null],
  inspiringLeadership: ["Inspiring Leadership", ["Leadership"], 2, null],
  sageAdvice: ["Sage Advice", ["Charm"], 2, "encounter"],
  sternMentor: ["Stern Mentor", ["Coercion"], 3, "encounter"],
  oneForAll: ["One For All", ["Leadership"], 3, "round"],
  standFirm: ["Stand Firm!", ["Leadership"], 3, "encounter"],
  trustTheCaptain: ["Trust the Captain", ["Leadership"], 3, null],
  sawItComing: ["Saw it Coming", ["Perception"], 3, "encounter"],
  reachForTheSky: ["Reach For the Sky", ["Coercion", "Leadership"], 3, "encounter"],
  knowYourPrey: ["Know Your Prey", ["Knowledge (Science)", "Science"], 3, "encounter"],
  fearlessDiversion: ["Fearless Diversion", ["Cool"], 3, "session"],
};

/** "X recovers 3 strain (Talent).": only what was recovered is named. */
function recovered(actor, talent, strain = 0, wounds = 0) {
  return t(strain && wounds ? "Done.Recovered" : wounds ? "Done.RecoveredWounds" : "Done.RecoveredStrain", { name: actor.name, talent, strain, wounds });
}

/**
 * Use `count` Force points of a talent check's pips: the user's own side first (light, or dark for a
 * dark side Force user), then the other, charged as the card's Use Force Points charges them (strain /
 * Conflict for the "wrong" pips; no Destiny Point) and recorded on the card so they cannot be used twice.
 * Only with the Force Points tool on: without it the pips are simply counted.
 * @returns {Promise<string[]>} chat lines
 */
export async function spendForcePips(message, actor, pips, count) {
  if (!ForcePoints.enabled || !message || count <= 0) return [];
  const darkSide = ForcePoints.isDarkSide(actor);
  const ownSide = darkSide ? "dark" : "light";
  const otherSide = darkSide ? "light" : "dark";
  const used = { light: 0, dark: 0 };
  used[ownSide] = Math.min(count, pips[ownSide]);
  used[otherSide] = Math.min(count - used[ownSide], pips[otherSide]);
  const cost = ForcePoints.cost(actor, used.light, used.dark, darkSide);
  const lines = [];
  if (cost.strain) {
    const track = await chargeStrain(actor, cost.strain);
    lines.push(game.i18n.format(track === "wounds" ? "SWFFG.ForcePoints.Card.Wounds" : "SWFFG.ForcePoints.Card.Strain", { count: cost.strain }));
  }
  if (cost.conflict && actor.system?.conflict !== undefined) {
    await applyToTargetActor(actor, { type: "damage", path: "system.conflict.value", delta: cost.conflict });
    lines.push(game.i18n.format("SWFFG.ForcePoints.Card.Conflict", { count: cost.conflict }));
  }
  if (message.isOwner) {
    const state = ForcePoints.state(message);
    state.used.light += used.light;
    state.used.dark += used.dark;
    state.history.push({ user: game.user.id, light: used.light, dark: used.dark, strain: cost.strain, conflict: cost.conflict, time: Date.now() });
    await message.update({ "flags.starwarsffg.forcePoints": state });
  }
  return lines.length ? [`${actor.name}: ${lines.join(" ")}`] : [];
}

export default class TalentTactics {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const has = (name) => talentRanks(actor, name) > 0;
    const used = (talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
    const entry = (key, talent, icon, extra = {}) => out.push({ key: `tc-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    const action = (key, talent, icon, period = null, extra = {}) => has(talent) && entry(key, talent, icon, { action: true, ...(period ? { used: used(talent, period) } : {}), ...extra });
    const maneuver = (key, talent, icon, period = null, extra = {}) => has(talent) && entry(key, talent, icon, { maneuver: true, ...(period ? { used: used(talent, period) } : {}), ...extra });

    action("inspiringRhetoric", "Inspiring Rhetoric", "fa-solid fa-bullhorn", rhetoricPeriod());
    action("scathingTirade", "Scathing Tirade", "fa-solid fa-comment-slash");
    action("fieldCommander", "Field Commander", "fa-solid fa-flag");
    action("inspiringLeadership", "Inspiring Leadership", "fa-solid fa-star-of-life");
    action("sageAdvice", "Sage Advice", "fa-solid fa-scroll", "encounter");
    action("sternMentor", "Stern Mentor", "fa-solid fa-person-chalkboard", "encounter");
    action("oneForAll", "One For All", "fa-solid fa-people-group", "round");
    action("standFirm", "Stand Firm!", "fa-solid fa-shield", "encounter");
    action("trustTheCaptain", "Trust the Captain", "fa-solid fa-anchor");
    action("valuableFacts", "Valuable Facts", "fa-solid fa-book-open", "encounter");
    action("sawItComing", "Saw it Coming", "fa-solid fa-eye", "encounter", { active: !!marker(actor, TMARK.sawItComing) });
    action("pin", "Pin", "fa-solid fa-hand", null);
    action("terrify", "Terrify", "fa-solid fa-ghost");
    action("targetAcquired", "Target Acquired", "fa-solid fa-crosshairs");
    action("reachForTheSky", "Reach For the Sky", "fa-solid fa-hands", "encounter");
    action("knowYourPrey", "Know Your Prey", "fa-solid fa-paw", "encounter", { active: !!marker(actor, TMARK.knowYourPrey) });
    action("huntersQuarry", "Hunter's Quarry", "fa-solid fa-binoculars");
    action("honorbound", "Honorbound", "fa-solid fa-handshake", "encounter");
    action("ultimatum", "Ultimatum", "fa-solid fa-gavel", "encounter");
    action("penance", "Penance", "fa-solid fa-scale-balanced", "session");
    action("subterfuge", "Subterfuge", "fa-solid fa-user-ninja", "session", { active: !!marker(actor, TMARK.subterfuge) });
    action("fearlessDiversion", "Fearless Diversion", "fa-solid fa-person-rays", "session");
    action("makashiFlourish", "Makashi Flourish", "fa-solid fa-feather-pointed", "encounter");
    const staggered = !!findMarkerEffect(actor, MARKER.staggered) || !!findStatusEffect(actor, STATUS.disoriented);
    const strainOut = Number(actor.system?.stats?.strain?.value) > Number(actor.system?.stats?.strain?.max) && Number(actor.system?.stats?.strain?.max) > 0;
    if (has("Hard Headed") && (staggered || (strainOut && has("Hard Headed (Improved)")))) entry("hardHeaded", "Hard Headed", "fa-solid fa-head-side-virus", { action: true });

    maneuver("sideStep", "Side Step", "fa-solid fa-person-walking-arrow-right", "round", { active: !!marker(actor, TMARK.sideStep) });
    maneuver("trueAim", "True Aim", "fa-solid fa-bullseye", "round");
    maneuver("intenseFocus", "Intense Focus", "fa-solid fa-brain", null, { active: !!marker(actor, TMARK.intenseFocus) });
    maneuver("emptyTheSelf", "Empty The Self", "fa-solid fa-yin-yang", "round", { active: !!marker(actor, TMARK.emptyTheSelf) });
    maneuver("eyeOfTheStorm", "Eye of the Storm", "fa-solid fa-hurricane", null, { active: !!marker(actor, TMARK.eyeOfTheStorm) });
    maneuver("saberSwarm", "Saber Swarm", "fa-solid fa-wand-sparkles", null, { active: !!marker(actor, TMARK.saberSwarm) });
    maneuver("rainOfDeath", "Rain of Death", "fa-solid fa-cloud-showers-heavy", null, { active: !!marker(actor, TMARK.rainOfDeath) });
    maneuver("sniperShot", "Sniper Shot", "fa-solid fa-ruler-horizontal", null, { active: !!marker(actor, TMARK.sniperShot) });
    maneuver("heroicCharge", "Heroic Charge", "fa-solid fa-person-running", "round");
    if (marker(actor, TMARK.heavyStance)) entry("heavyStance", "Heavy Stance", "fa-solid fa-anchor", { label: t("EndHeavyStance"), active: true });
    else maneuver("heavyStance", "Heavy Stance", "fa-solid fa-anchor");
    maneuver("noTimeToBleed", "No Time To Bleed", "fa-solid fa-droplet-slash", "session");
    // an incidental without a Destiny Point since the Executioner folio; a copy from before still says otherwise
    if (has("No Time to Die") && diesFree(actor)) entry("noTimeToDie", "No Time to Die", "fa-solid fa-heart-pulse", { tooltip: t("Pilot.noTimeToDieFree"), used: used("No Time to Die", "session") });
    else maneuver("noTimeToDie", "No Time to Die", "fa-solid fa-heart-pulse", "session");
    maneuver("flowsThroughAllThings", "Flows Through All Things", "fa-solid fa-water", "round");
    maneuver("ichorTransfusion", "Ichor Transfusion", "fa-solid fa-flask", "encounter");
    if (has("Mind Over Matter")) entry("mindOverMatter", "Mind Over Matter", "fa-solid fa-brain");
    if (has("Intense Presence")) entry("intensePresence", "Intense Presence", "fa-solid fa-sun");
    if (has("Toughened (Improved)")) entry("toughenedImproved", "Toughened (Improved)", "fa-solid fa-heart", { used: used("Toughened (Improved)", "session") });
    for (const [key, talent] of [["heroicFortitude", "Heroic Fortitude"], ["mentalFortress", "Mental Fortress"], ["steelyNerves", "Steely Nerves"]]) {
      if (has(talent)) entry(key, talent, "fa-solid fa-user-injured", { active: (marker(actor, TMARK.critIgnore)?.flags?.starwarsffg?.talents ?? []).includes(talent) });
    }
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const key = String(fullKey).replace(/^tc-/, "");
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    let check = CHECKS[key];
    if (key === "inspiringRhetoric") check = [...check.slice(0, 3), rhetoricPeriod()];
    const roll = (extra = {}) => rollTalentCheck(actor, { key: fullKey, talent: check[0], skills: check[1], difficulty: check[2], period: check[3], pilot, ...extra });

    if (check) {
      if (check[3] && !(await mayUse(actor, check[0], check[3]))) return;
      if (key === "inspiringRhetoric" || key === "scathingTirade") {
        if (talentRanks(actor, `${check[0]} (Supreme)`) > 0) {
          const how = await askManeuver(check[0], t("Ask.Supreme"));
          if (!how) return;
          if (how === "maneuver") {
            const rolled = await roll({ asManeuver: true, data: { supreme: true } });
            if (rolled) await chargeStrain(actor, 1);
            return rolled;
          }
        }
      }
      return roll();
    }

    switch (key) {
      case "valuableFacts": {
        if (!(await mayUse(actor, "Valuable Facts", "encounter"))) return;
        const knowledge = Object.keys(actor.system?.skills ?? {}).filter((entry) => normalize(entry).startsWith("knowledge") || normalize(game.i18n.localize(actor.system.skills[entry]?.label ?? "")).startsWith("knowledge"));
        return rollTalentCheck(actor, { key: fullKey, talent: "Valuable Facts", skills: knowledge.length ? knowledge : ["Knowledge (Education)"], difficulty: 2, period: "encounter", pilot });
      }
      case "pin": {
        const target = oneTarget(actor);
        if (!target) return;
        warnBand(actor, target, "engaged");
        return rollTalentCheck(actor, { key: fullKey, talent: "Pin", skills: ["Athletics"], opposed: { actor: target.actor, skill: "Athletics" }, pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "terrify":
        return rollTalentCheck(actor, { key: fullKey, talent: "Terrify", skills: ["Coercion"], difficulty: talentRanks(actor, "Terrify (Improved)") > 0 ? 2 : 3, force: forceRating(actor), pilot });
      case "targetAcquired": {
        const target = oneTarget(actor);
        if (!target) return;
        warnBand(actor, target, "medium");
        return rollTalentCheck(actor, { key: fullKey, talent: "Target Acquired", skills: ["Coercion"], opposed: { actor: target.actor, skill: "Discipline" }, boost: talentRanks(actor, "Target Acquired (Improved)") > 0 ? conditions(target.actor) : 0, pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "huntersQuarry": {
        const target = oneTarget(actor);
        if (!target) return;
        let asManeuver = false;
        if (talentRanks(actor, "Hunter's Quarry (Improved)") > 0) {
          const how = await askManeuver("Hunter's Quarry", t("Ask.HuntersQuarryImproved"));
          if (!how) return;
          asManeuver = how === "maneuver";
        }
        const rolled = await rollTalentCheck(actor, { key: fullKey, talent: "Hunter's Quarry", skills: ["Survival"], difficulty: 3, pilot, asManeuver, data: { targetUuid: target.document.uuid, targetName: target.name } });
        if (rolled && asManeuver) await chargeStrain(actor, 2);
        return rolled;
      }
      case "honorbound":
      case "ultimatum": {
        const talent = key === "honorbound" ? "Honorbound" : "Ultimatum";
        if (!(await mayUse(actor, talent, "encounter"))) return;
        const target = oneTarget(actor);
        if (!target) return;
        if (key === "honorbound") warnBand(actor, target, "medium");
        return rollTalentCheck(actor, { key: fullKey, talent, skills: ["Negotiation"], opposed: { actor: target.actor, skill: "Cool" }, period: "encounter", pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "penance": {
        if (!(await mayUse(actor, "Penance", "session"))) return;
        const target = oneTarget(actor);
        if (!target) return;
        warnBand(actor, target, "medium");
        return rollTalentCheck(actor, { key: fullKey, talent: "Penance", skills: ["Knowledge (Society)", "Society"], opposed: { actor: target.actor, skill: "Deception" }, period: "session", pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "subterfuge": {
        if (!(await mayUse(actor, "Subterfuge", "session"))) return;
        const target = oneTarget(actor);
        if (!target) return;
        warnBand(actor, target, "short");
        return rollTalentCheck(actor, { key: fullKey, talent: "Subterfuge", skills: ["Deception"], opposed: { actor: target.actor, skill: "Deception" }, period: "session", pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "makashiFlourish": {
        if (!(await mayUse(actor, "Makashi Flourish", "encounter"))) return;
        const target = oneTarget(actor);
        if (!target) return;
        warnBand(actor, target, "engaged");
        return rollTalentCheck(actor, { key: fullKey, talent: "Makashi Flourish", skills: ["Melee", "Lightsaber"], characteristic: "Presence", difficulty: 2, period: "encounter", pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "hardHeaded": {
        const ranks = talentRanks(actor, "Hard Headed");
        const strainOut = Number(actor.system?.stats?.strain?.value) > Number(actor.system?.stats?.strain?.max);
        const improved = strainOut && talentRanks(actor, "Hard Headed (Improved)") > 0;
        // Daunting less a rank per rank (at least Easy); Improved: Formidable less a rank per rank after the first
        const difficulty = improved ? Math.max(1, 5 - Math.max(0, ranks - 1)) : Math.max(1, 4 - ranks);
        return rollTalentCheck(actor, { key: fullKey, talent: "Hard Headed", skills: ["Discipline"], difficulty, pilot, data: { improved } });
      }
    }
    return this._runManeuver(actor, key, fullKey, spendManeuver);
  }

  /** The maneuvers and incidentals that need no check. */
  static async _runManeuver(actor, key, fullKey, spendManeuver) {
    const speaker = ChatMessage.getSpeaker({ actor });
    const say = (lines, icon = "fa-solid fa-star") => postLines(lines.filter(Boolean), { speaker, icon });
    const strainLine = (track, keyName, data) => t(track === "wounds" ? `${keyName}Wounds` : keyName, data);
    const self = { turnOf: actor.uuid };
    switch (key) {
      case "sideStep": {
        if (!(await mayUse(actor, "Side Step", "round"))) return;
        const max = talentRanks(actor, "Side Step");
        const count = await askCount("Side Step", game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max }), max);
        if (!count || !(await spendManeuver())) return;
        const track = await chargeStrain(actor, count);
        // user ruling: until the character's next turn
        await mark(actor, { key: TMARK.sideStep, name: t("Marker.SideStep", { count }), img: IMG.run, flags: { incomingUpgradesRanged: count, sideStepImproved: talentRanks(actor, "Side Step (Improved)") > 0 }, life: { untilNextTurnStart: true, ...self } });
        await stampUse(actor, "Side Step", "round");
        return say([strainLine(track, "Done.SideStep", { name: actor.name, count })], "fa-solid fa-person-walking-arrow-right");
      }
      case "trueAim": {
        if (!(await mayUse(actor, "True Aim", "round"))) return;
        if (!(await spendManeuver())) return;
        const ranks = talentRanks(actor, "True Aim");
        await applyNextCheckLocal(actor, "boost", 1);
        await TalentAttacks.countAim(findStatusEffect(actor, NEXT_CHECK.boost));
        await applyNextCheckLocal(actor, "upgradeAbility", ranks);
        await stampUse(actor, "True Aim", "round");
        return say([t("Done.TrueAim", { name: actor.name, count: ranks })], "fa-solid fa-bullseye");
      }
      case "intenseFocus": {
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, 1);
        await applyNextCheckLocal(actor, "upgradeAbility", 1);
        return say([strainLine(track, "Done.IntenseFocus", { name: actor.name })], "fa-solid fa-brain");
      }
      case "emptyTheSelf": {
        if (!(await mayUse(actor, "Empty The Self", "round"))) return;
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, 2);
        await mark(actor, { key: TMARK.emptyTheSelf, name: t("Marker.EmptyTheSelf"), img: IMG.next, changes: skillChanges(actor, "remsetback", 2), life: { once: true, thisRound: true } });
        await stampUse(actor, "Empty The Self", "round");
        return say([strainLine(track, "Done.EmptyTheSelf", { name: actor.name })], "fa-solid fa-yin-yang");
      }
      case "eyeOfTheStorm":
      case "saberSwarm": {
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, 1);
        const storm = key === "eyeOfTheStorm";
        const rank = storm ? charOf(actor, "Brawn") + rankOf(actor, "Discipline") : forceRating(actor);
        await mark(actor, { key: storm ? TMARK.eyeOfTheStorm : TMARK.saberSwarm, name: t(storm ? "Marker.EyeOfTheStorm" : "Marker.SaberSwarm", { count: rank }), img: IMG.sword, flags: { quality: storm ? "Blast" : "Linked", rank }, life: { untilEndOfTurn: true } });
        return say([strainLine(track, storm ? "Done.EyeOfTheStorm" : "Done.SaberSwarm", { name: actor.name, count: rank })], "fa-solid fa-hurricane");
      }
      case "rainOfDeath": {
        if (!(await spendManeuver())) return;
        await mark(actor, { key: TMARK.rainOfDeath, name: t("Marker.RainOfDeath"), img: IMG.target, life: { untilEndOfTurn: true } });
        return say([t("Done.RainOfDeath", { name: actor.name })], "fa-solid fa-cloud-showers-heavy");
      }
      case "sniperShot": {
        const max = talentRanks(actor, "Sniper Shot");
        const count = await askCount("Sniper Shot", t("Ask.SniperShot", { max }), max);
        if (!count || !(await spendManeuver())) return;
        await mark(actor, { key: TMARK.sniperShot, name: t("Marker.SniperShot", { count }), img: IMG.target, flags: { bands: count }, life: { untilEndOfTurn: true } });
        return say([t("Done.SniperShot", { name: actor.name, count })], "fa-solid fa-ruler-horizontal");
      }
      case "heavyStance": {
        if (marker(actor, TMARK.heavyStance)) return this.endStance(actor);
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, 2);
        await mark(actor, { key: TMARK.heavyStance, name: "Heavy Stance", img: IMG.shield, flags: { stanceRound: roundKey() }, life: { encounter: true } });
        return say([strainLine(track, "Done.HeavyStance", { name: actor.name })], "fa-solid fa-anchor");
      }
      case "heroicCharge": {
        if (!(await mayUse(actor, "Heroic Charge", "round"))) return;
        if (!(await spendManeuver())) return;
        const track = await chargeStrain(actor, 2);
        const improved = talentRanks(actor, "Heroic Charge (Improved)") > 0;
        if (improved) await mark(actor, { key: TMARK.heroicCharge, name: t("Marker.HeroicCharge"), img: IMG.run, flags: { incomingUpgradesRanged: 1 }, life: { untilNextTurnStart: true, ...self } });
        await stampUse(actor, "Heroic Charge", "round");
        return say([strainLine(track, "Done.HeroicCharge", { name: actor.name }), improved ? t("Done.HeroicChargeImproved") : null], "fa-solid fa-person-running");
      }
      case "noTimeToBleed":
      case "noTimeToDie": {
        const talent = key === "noTimeToBleed" ? "No Time To Bleed" : "No Time to Die";
        if (!(await mayUse(actor, talent, "session"))) return;
        const max = key === "noTimeToBleed" ? rankOf(actor, "Discipline") : Math.max(rankOf(actor, "Cool"), rankOf(actor, "Discipline"));
        if (!max) return ui.notifications.warn(t("Errors.NoRanks"));
        const free = key === "noTimeToDie" && diesFree(actor);
        // the maneuver is spent before the Destiny Point is paid: an empty pool must stop it first
        const empty = free ? null : DestinySession.emptyReason(DestinySession.side(actor));
        if (empty) return ui.notifications.warn(empty);
        const split = await DialogV2.prompt({
          window: { title: talent },
          classes: ["dialog", "starwarsffg"],
          content: `<p class="notes">${escapeHTML(t("Ask.Recover", { max }))}</p>
            <div class="form-group"><label>${escapeHTML(game.i18n.localize("SWFFG.Strain"))}</label><input type="number" name="strain" min="0" max="${max}" value="${max}" /></div>
            <div class="form-group"><label>${escapeHTML(game.i18n.localize("SWFFG.Wounds"))}</label><input type="number" name="wounds" min="0" max="${max}" value="0" /></div>`,
          ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => ({ strain: Math.max(0, Math.trunc(Number(button.form.elements.strain.value)) || 0), wounds: Math.max(0, Math.trunc(Number(button.form.elements.wounds.value)) || 0) }) },
          rejectClose: false,
        });
        if (!split || split.strain + split.wounds < 1) return;
        if (split.strain + split.wounds > max) return ui.notifications.warn(t("Errors.TooMuch", { rows: max, extra: 0 }));
        if (!free && !(await spendManeuver())) return;
        const paid = free ? null : await payDestiny(actor);
        const strain = await recover(actor, "strain", split.strain);
        const wounds = await recover(actor, "wounds", split.wounds);
        await stampUse(actor, talent, "session");
        return say([recovered(actor, talent, strain, wounds), paid && DestinySession.spentText(paid.side, paid.pool)], "fa-solid fa-heart-pulse");
      }
      case "mindOverMatter":
      case "intensePresence": {
        const talent = key === "mindOverMatter" ? "Mind Over Matter" : "Intense Presence";
        const amount = charOf(actor, key === "mindOverMatter" ? "Willpower" : "Presence");
        if (!(Number(actor.system?.stats?.strain?.value) > 0)) return ui.notifications.warn(t("Errors.NoStrain", { name: actor.name }));
        const paid = await payDestiny(actor);
        const strain = await recover(actor, "strain", amount);
        return say([recovered(actor, talent, strain), DestinySession.spentText(paid.side, paid.pool)], "fa-solid fa-brain");
      }
      case "flowsThroughAllThings": {
        if (!(await mayUse(actor, "Flows Through All Things", "round"))) return;
        if (!(Number(actor.system?.stats?.strain?.value) > 0)) return ui.notifications.warn(t("Errors.NoStrain", { name: actor.name }));
        if (!(await spendManeuver())) return;
        const strain = await recover(actor, "strain", forceRating(actor));
        await stampUse(actor, "Flows Through All Things", "round");
        return say([recovered(actor, "Flows Through All Things", strain)], "fa-solid fa-water");
      }
      case "toughenedImproved": {
        if (!(await mayUse(actor, "Toughened (Improved)", "session"))) return;
        if (!(Number(actor.system?.stats?.wounds?.value) > 0)) return ui.notifications.warn(t("Errors.NoWounds", { name: actor.name }));
        const wounds = await recover(actor, "wounds", talentRanks(actor, "Toughened"));
        await stampUse(actor, "Toughened (Improved)", "session");
        return say([recovered(actor, "Toughened (Improved)", 0, wounds)], "fa-solid fa-heart");
      }
      case "ichorTransfusion": {
        if (!(await mayUse(actor, "Ichor Transfusion", "encounter"))) return;
        const result = await DialogV2.prompt({
          window: { title: "Ichor Transfusion" },
          classes: ["dialog", "starwarsffg"],
          content: `<div class="form-group"><label>${escapeHTML(t("Ask.IchorWay"))}</label><select name="way"><option value="wounds">${escapeHTML(t("Ask.IchorWounds"))}</option><option value="strain">${escapeHTML(t("Ask.IchorStrain"))}</option></select></div>
            <div class="form-group"><label>${escapeHTML(t("Ask.IchorAmount"))}</label><input type="number" name="count" min="1" value="1" /></div>`,
          ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => ({ way: button.form.elements.way.value, count: Math.max(0, Math.trunc(Number(button.form.elements.count.value)) || 0) }) },
          rejectClose: false,
        });
        if (!result?.count || !(await spendManeuver())) return;
        const healed = await recover(actor, result.way, result.count);
        if (!healed) return;
        const other = result.way === "wounds" ? "strain" : "wounds";
        await applyToTargetActor(actor, { type: "damage", path: `system.stats.${other}.value`, delta: healed + 1 });
        await stampUse(actor, "Ichor Transfusion", "encounter");
        return say([t(result.way === "wounds" ? "Done.IchorWounds" : "Done.IchorStrain", { name: actor.name, count: healed, cost: healed + 1 })], "fa-solid fa-flask");
      }
      case "heroicFortitude":
      case "mentalFortress":
      case "steelyNerves": {
        const talent = { heroicFortitude: "Heroic Fortitude", mentalFortress: "Mental Fortress", steelyNerves: "Steely Nerves" }[key];
        const pair = { heroicFortitude: ["Brawn", "Agility"], mentalFortress: ["Intellect", "Cunning"], steelyNerves: ["Willpower", "Presence"] }[key];
        const existing = marker(actor, TMARK.critIgnore)?.flags?.starwarsffg ?? {};
        if ((existing.talents ?? []).includes(talent)) return ui.notifications.info(t("Errors.Already", { talent }));
        const paid = await payDestiny(actor);
        const characteristics = [...new Set([...(existing.characteristics ?? []), ...pair])];
        const talents = [...(existing.talents ?? []), talent];
        await mark(actor, { key: TMARK.critIgnore, name: t("Marker.CritIgnore", { list: characteristics.map((name) => game.i18n.localize(CONFIG.FFG.characteristics?.[name]?.label ?? name)).join(", ") }), img: IMG.shield, flags: { characteristics, talents }, life: { encounter: true } });
        return say([t("Done.CritIgnore", { name: actor.name, talent, list: pair.join(", ") }), DestinySession.spentText(paid.side, paid.pool)], "fa-solid fa-user-injured");
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  The card's Apply button                     */
  /* -------------------------------------------- */

  static handles(key) {
    return String(key ?? "").startsWith("tc-");
  }

  /**
   * Apply a successful check's talent. @returns {Promise<?{lines: string[]}>} null when nothing was done
   */
  static async apply(message, actor, flag, ffg) {
    const key = String(flag.key).replace(/^tc-/, "");
    const success = Math.max(0, Number(ffg.success) || 0);
    const advantage = Math.max(0, Number(ffg.advantage) || 0);
    const triumph = Math.max(0, Number(ffg.triumph) || 0);
    const own = tokenOf(actor);
    const near = (side, band) => (own ? tokensNear(own, { side, band }) : []);
    const target = flag.targetUuid ? await fromUuid(flag.targetUuid).catch(() => null) : null;
    const lines = [];
    const pickTokens = async (title, hint, tokens, max, checked = max) => {
      if (!tokens.length) {
        ui.notifications.warn(t("Errors.Nobody"));
        return null;
      }
      const picked = await askChoices({ title, hint, choices: tokens.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index < checked })), max });
      const chosen = tokens.filter((token) => picked?.values?.includes(token.document.uuid));
      return chosen.length ? chosen : null;
    };

    switch (key) {
      case "inspiringRhetoric":
      case "scathingTirade": {
        const rhetoric = key === "inspiringRhetoric";
        const tokens = near(rhetoric ? "ally" : "enemy", "short");
        if (!tokens.length) return void ui.notifications.warn(t("Errors.Nobody"));
        const amounts = await askAmounts({ title: flag.talent, hint: t(rhetoric ? "Ask.Rhetoric" : "Ask.Tirade", { count: success, advantage }), tokens, rows: success, extra: advantage });
        if (!amounts?.size) return null;
        const improved = talentRanks(actor, `${flag.talent} (Improved)`) > 0;
        const rounds = rankOf(actor, rhetoric ? "Leadership" : "Coercion");
        for (const token of tokens) {
          const amount = amounts.get(token.document.uuid);
          if (!amount) continue;
          if (rhetoric) {
            const healed = await recover(token.actor, strainTrack(token.actor, false) ?? "strain", amount);
            lines.push(t("Done.RhetoricHealed", { name: token.name, count: healed }));
          } else {
            const suffered = involuntaryStrain(token.actor, amount).amount;
            const track = await chargeStrain(token.actor, suffered);
            lines.push(t(track === "wounds" ? "Done.TiradeWounds" : "Done.Tirade", { name: token.name, count: suffered }));
          }
          if (improved && rounds > 0) {
            await mark(token.actor, { key: rhetoric ? TMARK.inspiringRhetoric : TMARK.scathingTirade, name: t(rhetoric ? "Marker.Rhetoric" : "Marker.Tirade", { count: rounds }), img: rhetoric ? IMG.boost : IMG.setback, changes: skillChanges(token.actor, rhetoric ? "boost" : "setback", 1), life: { rounds } });
          }
        }
        if (improved && rounds > 0) lines.push(t(rhetoric ? "Done.RhetoricImproved" : "Done.TiradeImproved", { count: rounds }));
        return { lines };
      }
      case "fieldCommander": {
        // user ruling: a notice only
        const improved = talentRanks(actor, "Field Commander (Improved)") > 0;
        const count = charOf(actor, "Presence") * (improved ? 2 : 1);
        lines.push(t("Done.FieldCommander", { name: actor.name, count }));
        if (improved && triumph) lines.push(t("Done.FieldCommanderAction"));
        return { lines };
      }
      case "inspiringLeadership": {
        const chosen = await pickTokens(flag.talent, t("Ask.Allies", { count: charOf(actor, "Presence") }), near("ally", "short"), charOf(actor, "Presence"));
        if (!chosen) return null;
        for (const token of chosen) await mark(token.actor, { key: TMARK.inspiringLeadership, name: t("Marker.InspiringLeadership"), img: IMG.next, changes: skillChanges(token.actor, "success", 1), life: { once: true } });
        return { lines: [t("Done.NextSuccess", { names: chosen.map((token) => token.name).join(", ") })] };
      }
      case "sageAdvice": {
        // Improved: one more for two advantage or a triumph
        const sage = 1 + (talentRanks(actor, "Sage Advice (Improved)") > 0 ? Math.floor(advantage / 2) + triumph : 0);
        const chosen = await pickTokens(flag.talent, t("Ask.Allies", { count: sage }), near("ally", "medium"), sage);
        if (!chosen) return null;
        for (const token of chosen) await mark(token.actor, { key: TMARK.sageAdvice, name: t("Marker.Decrease"), img: IMG.next, changes: skillChanges(token.actor, "decreaseDifficulty", 1), life: { once: true } });
        return { lines: [t("Done.NextDecrease", { names: chosen.map((token) => token.name).join(", ") })] };
      }
      case "sternMentor": {
        const max = charOf(actor, "Willpower");
        const chosen = await pickTokens(flag.talent, t("Ask.SternMentor", { count: max }), near("ally", "extreme"), max, 0);
        if (!chosen) return null;
        for (const token of chosen) {
          await chargeStrain(token.actor, 2);
          await mark(token.actor, { key: TMARK.sternMentor, name: t("Marker.Decrease"), img: IMG.next, changes: skillChanges(token.actor, "decreaseDifficulty", 1), life: { once: true } });
        }
        return { lines: [t("Done.SternMentor", { names: chosen.map((token) => token.name).join(", ") })] };
      }
      case "oneForAll": {
        const max = 1 + Math.floor(Math.max(0, success - 1) / 2);
        const downgrade = advantage >= 3 || triumph > 0;
        const chosen = await pickTokens(flag.talent, t(downgrade ? "Ask.OneForAllDowngrade" : "Ask.Allies", { count: max }), near("ally", "medium"), max);
        if (!chosen) return null;
        for (const token of chosen) {
          const changes = skillChanges(token.actor, "decreaseDifficulty", 1);
          if (downgrade) changes.push(...skillChanges(token.actor, "downgradeDifficulty", 1));
          await mark(token.actor, { key: TMARK.oneForAll, name: t(downgrade ? "Marker.DecreaseDowngrade" : "Marker.Decrease"), img: IMG.next, changes, life: { once: true } });
        }
        return { lines: [t(downgrade ? "Done.NextDecreaseDowngrade" : "Done.NextDecrease", { names: chosen.map((token) => token.name).join(", ") })] };
      }
      case "standFirm": {
        const presence = charOf(actor, "Presence");
        const thresholds = talentRanks(actor, "Stand Firm! (Improved)") > 0 ? ["wounds", "strain"] : ["wounds"];
        const chosen = await pickTokens(flag.talent, t("Ask.Allies", { count: success }), near("ally", "medium"), success);
        if (!chosen) return null;
        for (const token of chosen) await mark(token.actor, { key: TMARK.standFirm, name: t("Marker.StandFirm", { count: presence }), img: IMG.shield, changes: thresholds.map((track) => ({ key: `system.stats.${track}.max`, type: AE_TYPES.ADD, value: String(presence) })), life: { encounter: true } });
        return { lines: [t(thresholds.length > 1 ? "Done.StandFirmImproved" : "Done.StandFirm", { names: chosen.map((token) => token.name).join(", "), count: presence })] };
      }
      case "trustTheCaptain": {
        const ranks = talentRanks(actor, "Trust the Captain");
        const tokens = near("ally", "short");
        if (!tokens.length) return void ui.notifications.warn(t("Errors.Nobody"));
        for (const token of tokens) {
          const discipline = skillKeyOf(token.actor, "Discipline");
          if (!discipline) continue;
          await mark(token.actor, { key: TMARK.trustTheCaptain, name: t("Marker.TrustTheCaptain", { count: ranks }), img: IMG.shield, changes: [{ key: `system.skills.${discipline}.rank`, type: AE_TYPES.ADD, value: String(ranks) }], life: { encounter: true } });
        }
        return { lines: [t("Done.TrustTheCaptain", { names: tokens.map((token) => token.name).join(", "), count: ranks })] };
      }
      case "valuableFacts": {
        const allies = own ? tokensNear(own, { side: "ally", band: "extreme" }) : [];
        const chosen = await pickTokens(flag.talent, t("Ask.Allies", { count: 1 }), allies, 1);
        if (!chosen) return null;
        await mark(chosen[0].actor, { key: TMARK.valuableFacts, name: t("Marker.ValuableFacts"), img: IMG.next, flags: { from: actor.name }, life: { encounter: true } });
        return { lines: [t("Done.ValuableFacts", { name: chosen[0].name })] };
      }
      case "sawItComing": {
        const failure = triumph > 0 ? 1 : 0;
        await mark(actor, { key: TMARK.sawItComing, name: t("Marker.SawItComing"), img: IMG.eye, flags: { threat: 2, failure }, life: { untilNextTurnStart: true, turnOf: actor.uuid } });
        return { lines: [t(failure ? "Done.SawItComingTriumph" : "Done.SawItComing", { name: actor.name })] };
      }
      case "pin": {
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        await mark(target.actor, { statusId: STATUS.immobilized, flags: { talentPin: actor.uuid }, life: { untilEndOfNextTurn: true, turnOf: actor.uuid, extraTurns: triumph > 0 ? 1 : 0 } });
        return { lines: [t(triumph ? "Done.PinLonger" : "Done.Pin", { name: target.name, actor: actor.name })] };
      }
      case "terrify": {
        const improved = talentRanks(actor, "Terrify (Improved)") > 0;
        // Force points from either side's pips (those the card's Use Force Points has not used already)
        const pips = ForcePoints.enabled ? ForcePoints.remaining(message) : { light: Math.max(0, Number(ffg.light) || 0), dark: Math.max(0, Number(ffg.dark) || 0) };
        const force = pips.light + pips.dark;
        const chosen = await pickTokens(flag.talent, t("Ask.Terrify", { count: success }), near("enemy", "medium"), success);
        if (!chosen) return null;
        const rounds = 1 + Math.floor(advantage / 2);
        for (const token of chosen) await mark(token.actor, { statusId: STATUS.disoriented, life: { rounds } });
        lines.push(t("Done.Terrify", { names: chosen.map((token) => token.name).join(", "), count: rounds }));
        if (force > 0) {
          const held = await pickTokens(flag.talent, t("Ask.TerrifyForce", { count: force }), chosen, force, 0);
          for (const token of held ?? []) await mark(token.actor, { statusId: STATUS.immobilized, life: { rounds } });
          if (held?.length) {
            lines.push(t("Done.TerrifyImmobilized", { names: held.map((token) => token.name).join(", ") }));
            lines.push(...(await spendForcePips(message, actor, pips, held.length)));
          }
        }
        if (improved && triumph > 0) {
          const staggered = await pickTokens(flag.talent, t("Ask.TerrifyTriumph", { count: triumph }), chosen, triumph, 0);
          for (const token of staggered ?? []) await mark(token.actor, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: IMG.stagger, life: { rounds: 1 } });
          if (staggered?.length) lines.push(t("Done.TerrifyStaggered", { names: staggered.map((token) => token.name).join(", ") }));
        }
        return { lines };
      }
      case "targetAcquired": {
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        const extra = Math.floor(advantage / 2);
        let foes = [target];
        if (extra > 0) {
          const others = near("enemy", "medium").filter((token) => token.document.uuid !== target.uuid);
          const more = others.length ? await pickTokens(flag.talent, t("Ask.MoreFoes", { count: extra }), others, extra, 0) : null;
          foes = [target, ...(more ?? [])];
        }
        for (const foe of foes) await mark(foe.actor, { statusId: STATUS.immobilized, life: { rounds: 1 } });
        const lines = [t("Done.TargetAcquired", { names: foes.map((foe) => foe.name).join(", ") })];
        if (triumph > 0 && talentRanks(actor, "Target Acquired (Improved)") > 0) {
          await mark(target.actor, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: IMG.stagger, life: { rounds: 1 } });
          lines.push(t("Done.TerrifyStaggered", { names: target.name }));
        }
        return { lines };
      }
      case "reachForTheSky": {
        const max = charOf(actor, "Willpower");
        const tokens = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor && token !== own && (!token.document.hidden || game.user.isGM) && ["character", "nemesis", "rival", "minion"].includes(token.actor.type));
        const chosen = await pickTokens(flag.talent, t("Ask.ReachForTheSky", { count: max }), tokens, max, 0);
        if (!chosen) return null;
        for (const token of chosen) await mark(token.actor, { key: TMARK.reachForTheSky, name: t("Marker.ReachForTheSky"), img: IMG.terror, life: { encounter: true } });
        lines.push(t("Done.ReachForTheSky", { names: chosen.map((token) => token.name).join(", ") }));
        if (triumph) lines.push(t("Done.ReachForTheSkyTriumph"));
        return { lines };
      }
      case "knowYourPrey": {
        const upgrade = triumph > 0 ? 1 : 0;
        const flags = { setback: 2, upgrade };
        await mark(actor, { key: TMARK.knowYourPrey, name: t("Marker.KnowYourPrey"), img: IMG.eye, flags, life: { encounter: true } });
        const names = [actor.name];
        if (advantage > 0) {
          const allies = own ? tokensNear(own, { side: "ally", band: "extreme" }) : [];
          const more = allies.length ? await pickTokens(flag.talent, t("Ask.Allies", { count: advantage }), allies, advantage, 0) : null;
          for (const token of more ?? []) {
            await mark(token.actor, { key: TMARK.knowYourPrey, name: t("Marker.KnowYourPrey"), img: IMG.eye, flags, life: { encounter: true } });
            names.push(token.name);
          }
        }
        return { lines: [t(upgrade ? "Done.KnowYourPreyTriumph" : "Done.KnowYourPrey", { names: names.join(", ") })] };
      }
      case "huntersQuarry": {
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        await mark(target.actor, { key: TMARK.huntersQuarry, name: t("Marker.HuntersQuarry"), img: IMG.target, flags: { incomingAbility: 1 }, life: { untilEndOfNextTurn: true, turnOf: actor.uuid } });
        return { lines: [t("Done.HuntersQuarry", { name: target.name, actor: actor.name })] };
      }
      case "honorbound":
      case "ultimatum":
      case "penance": {
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        const extraTargets = key === "ultimatum" ? Math.floor(advantage / 3) + triumph : triumph;
        let marked = [target];
        if (extraTargets > 0) {
          const others = near("any", key === "ultimatum" ? "extreme" : "medium").filter((token) => token.document.uuid !== target.uuid && token.actor);
          const more = others.length ? await pickTokens(flag.talent, t("Ask.MoreTargets", { count: extraTargets }), others, extraTargets, 0) : null;
          marked = [target, ...(more ?? [])];
        }
        for (const token of marked) {
          if (key === "honorbound") {
            const count = 1 + Math.floor(advantage / 2);
            await mark(token.actor, { key: TMARK.honorbound, name: t("Marker.Honorbound", { count }), img: IMG.chain, flags: { count }, life: { encounter: true } });
          } else if (key === "ultimatum") {
            await mark(token.actor, { key: TMARK.ultimatum, name: t("Marker.Ultimatum"), img: IMG.target, flags: { incomingSuccess: 1 }, life: { encounter: true } });
          } else {
            const count = 1 + Math.floor(Math.max(0, success - 1) / 2);
            await mark(token.actor, { key: `${TMARK.penance}-${slug(actor.id)}`, name: t("Marker.Penance", { name: actor.name, count }), img: IMG.eye, flags: { penanceFrom: actor.uuid, advantage: count }, life: { encounter: true } });
          }
        }
        const names = marked.map((token) => token.name).join(", ");
        if (key === "honorbound") lines.push(t("Done.Honorbound", { names, count: 1 + Math.floor(advantage / 2) }));
        else if (key === "ultimatum") lines.push(t("Done.Ultimatum", { names }));
        else lines.push(t("Done.Penance", { names, actor: actor.name, count: 1 + Math.floor(Math.max(0, success - 1) / 2) }));
        return { lines };
      }
      case "subterfuge": {
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        await mark(actor, { key: TMARK.subterfuge, name: t("Marker.Subterfuge", { name: target.name }), img: IMG.target, flags: { against: target.actor.uuid }, life: { untilEndOfNextTurn: true, turnOf: actor.uuid } });
        return { lines: [t("Done.Subterfuge", { name: actor.name, target: target.name })] };
      }
      case "fearlessDiversion": {
        const chosen = await pickTokens(flag.talent, t("Ask.Foes", { count: success }), near("enemy", "medium"), success);
        if (!chosen) return null;
        for (const token of chosen) await mark(token.actor, { key: TMARK.diversion, name: t("Marker.Diversion", { name: actor.name }), img: IMG.terror, flags: { from: actor.uuid, fromName: actor.name }, life: { rounds: 1 } });
        lines.push(t("Done.Diversion", { names: chosen.map((token) => token.name).join(", "), actor: actor.name }));
        const failures = Math.floor(advantage / 3) + triumph;
        if (failures > 0) {
          await mark(actor, { key: TMARK.diversionFailure, name: t("Marker.DiversionFailure", { count: failures }), img: IMG.shield, flags: { incomingFailure: failures }, life: { rounds: 1 } });
          lines.push(t("Done.DiversionFailure", { count: failures }));
        }
        return { lines };
      }
      case "makashiFlourish": {
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        const suffered = involuntaryStrain(target.actor, success).amount;
        const track = await chargeStrain(target.actor, suffered);
        const healed = await recover(actor, "strain", success);
        return { lines: [t(track === "wounds" ? "Done.MakashiWounds" : "Done.Makashi", { name: target.name, count: suffered, actor: actor.name, healed })] };
      }
      case "hardHeaded": {
        if (flag.improved) {
          const max = Math.max(0, Number(actor.system?.stats?.strain?.max) || 0);
          await applyToTargetActor(actor, { type: "damage", path: "system.stats.strain.value", delta: Math.max(0, max - 1) - (Number(actor.system?.stats?.strain?.value) || 0) });
          return { lines: [t("Done.HardHeadedImproved", { name: actor.name, count: Math.max(0, max - 1) })] };
        }
        await applyToTargetActor(actor, { type: "remove-status", statusId: STATUS.disoriented });
        const staggered = findMarkerEffect(actor, MARKER.staggered);
        if (staggered && actor.isOwner) await staggered.delete();
        return { lines: [t("Done.HardHeaded", { name: actor.name })] };
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Read around a check                         */
  /* -------------------------------------------- */

  /**
   * The tier-C markers and passives around a check, written into TalentCombat.situation's extras.
   * @param {Actor} actor      the roller
   * @param {?Item} weapon     the weapon, for an attack
   * @param {?string} kind     "ranged" / "melee" for an attack
   * @param {Token[]} targets
   * @param {string} skill     the skill's normalized key
   * @param {object} out       the extras
   */
  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !actor) return;
    const ranged = kind === "ranged";
    const attack = Boolean(weapon);
    out.threat ??= 0;
    out.success ??= 0;
    out.advantage ??= 0;
    out.triumph ??= 0;
    out.setback ??= 0;
    out.qualities ??= [];
    out.decrementOwn ??= [];

    const stance = attack ? marker(actor, TMARK.heavyStance) : null;
    if (stance) {
      const count = (stance.flags.starwarsffg.stanceRound ?? null) === roundKey() ? 1 : 2;
      out.advantage += count;
      out.lines.push(t("Lines.HeavyStance", { count }));
    }

    // checks targeting someone: Saw it Coming (attacks), Know Your Prey, Ultimatum (attacks), Penance,
    // Hunter's Quarry (attacks), Fearless Diversion (attacks), Moving Target / Tactical Evasion / Got You Covered (ranged)
    let threat = 0;
    let failure = 0;
    let prey = null;
    for (const target of targets) {
      const tActor = target.actor;
      if (!tActor) continue;
      if (attack) {
        // Saw it Coming on the target, or on an ally of the target within short range of it
        const seers = [target, ...tokensNear(target, { side: "ally", band: "short" })].map((token) => marker(token.actor, TMARK.sawItComing)).filter(Boolean);
        for (const seer of seers) {
          threat = Math.max(threat, Number(seer.flags.starwarsffg.threat) || 0);
          failure = Math.max(failure, Number(seer.flags.starwarsffg.failure) || 0);
        }
        if (marker(tActor, TMARK.ultimatum)) {
          out.success = Math.max(out.success, 1);
          out.lines.push(t("Lines.Ultimatum", { name: target.name }));
        }
        if (marker(tActor, TMARK.huntersQuarry)) {
          out.upgrade += 1;
          out.lines.push(t("Lines.HuntersQuarry", { name: target.name }));
        }
        const diversionSelf = marker(tActor, TMARK.diversionFailure);
        if (diversionSelf) {
          const count = Math.max(0, Number(diversionSelf.flags.starwarsffg.incomingFailure) || 0);
          // a different talent from Saw it Coming: the failures add up
          out.failure += count;
          out.lines.push(t("Lines.DiversionFailure", { name: target.name, count }));
        }
        if (ranged && game.settings.get("starwarsffg", "useDefense")) {
          const moving = talentRanks(tActor, "Moving Target");
          if (moving > 0 && actedThisRound(target)) {
            out.setback += moving;
            out.lines.push(t("Lines.MovingTarget", { name: target.name, count: moving }));
          }
          const covered = tokensNear(target, { side: "ally", band: "short" }).find((ally) => talentRanks(ally.actor, "Got You Covered") > 0 && ally.actor.flags?.starwarsffg?.attackedRound === roundKey() && roundKey());
          if (covered) {
            out.setback += 1;
            out.lines.push(t("Lines.GotYouCovered", { name: target.name, ally: covered.name }));
          }
        }
        if (ranged) {
          const evasion = talentRanks(tActor, "Tactical Evasion");
          const moves = tActor.flags?.starwarsffg?.pilotMoves;
          const count = evasion > 0 && moves?.round === roundKey() && roundKey() ? Math.max(0, Number(moves.count) || 0) : 0;
          if (count > 0) {
            out.upgradeDifficulty += count;
            out.lines.push(t("Lines.TacticalEvasion", { name: target.name, count }));
          }
        }
      }
      const preyMark = marker(tActor, TMARK.knowYourPrey);
      if (preyMark && (!prey || (Number(preyMark.flags.starwarsffg.upgrade) || 0) > prey.upgrade)) prey = { name: target.name, setback: Number(preyMark.flags.starwarsffg.setback) || 0, upgrade: Number(preyMark.flags.starwarsffg.upgrade) || 0 };
      const penance = tActor.effects?.find?.((effect) => !effect.disabled && effect.flags?.starwarsffg?.penanceFrom === actor.uuid);
      if (penance) {
        const count = Math.max(0, Number(penance.flags.starwarsffg.advantage) || 0);
        out.advantage += count;
        out.lines.push(t("Lines.Penance", { name: target.name, count }));
      }
    }
    if (threat || failure) {
      out.threat += threat;
      out.failure += failure;
      out.lines.push(t(failure ? "Lines.SawItComingTriumph" : "Lines.SawItComing", { count: threat }));
    }
    if (prey) {
      out.setback += prey.setback;
      out.upgradeDifficulty += prey.upgrade;
      out.lines.push(t(prey.upgrade ? "Lines.KnowYourPreyTriumph" : "Lines.KnowYourPrey", { name: prey.name, count: prey.setback }));
    }

    // the roller's own markers
    const honor = marker(actor, TMARK.honorbound);
    if (honor && (attack || skill === "deception")) {
      out.failure += 1;
      out.threat += 1;
      out.decrementOwn.push(TMARK.honorbound);
      out.lines.push(t("Lines.Honorbound"));
    }
    if (attack) {
      const subterfuge = marker(actor, TMARK.subterfuge);
      if (subterfuge && targets.some((target) => target.actor?.uuid === subterfuge.flags.starwarsffg.against)) {
        out.triumph += 1;
        out.consumeOwn.push(TMARK.subterfuge);
        out.lines.push(t("Lines.Subterfuge"));
      }
      const diversion = marker(actor, TMARK.diversion);
      if (diversion && targets.some((target) => target.actor?.uuid !== diversion.flags.starwarsffg.from)) {
        out.diversionStrain = 3;
        out.warnings.push(t("Lines.Diversion", { name: diversion.flags.starwarsffg.fromName ?? "" }));
      }
      const weaponSkill = normalize(weapon.system?.skill?.value ?? weapon.system?.skill);
      for (const [key, skills] of [[TMARK.eyeOfTheStorm, ["brawl"]], [TMARK.saberSwarm, ["melee", "lightsaber"]]]) {
        const effect = marker(actor, key);
        if (!effect || !skills.includes(weaponSkill)) continue;
        const rank = Math.max(0, Number(effect.flags.starwarsffg.rank) || 0);
        if (!rank) continue;
        out.qualities.push({ name: effect.flags.starwarsffg.quality, rank });
        out.consumeOwn.push(key);
        out.lines.push(t("Lines.Quality", { quality: effect.flags.starwarsffg.quality, count: rank }));
      }
      const sniper = marker(actor, TMARK.sniperShot);
      if (sniper && ranged) {
        const bands = Math.max(0, Number(sniper.flags.starwarsffg.bands) || 0);
        out.upgradeDifficulty += bands;
        out.consumeOwn.push(TMARK.sniperShot);
        out.lines.push(t("Lines.SniperShot", { count: bands }));
      }
      out.recordAttack = true;
    }

    // Heroic Fortitude / Mental Fortress / Steely Nerves: Critical Injuries left out of the check
    this._critIgnore(actor, weapon, skill, out);
  }

  /** The dice the roller's Critical Injuries add to this check, taken back off by its crit-ignoring talents. */
  static _critIgnore(actor, weapon, skill, out) {
    const ignore = marker(actor, TMARK.critIgnore)?.flags?.starwarsffg?.characteristics ?? [];
    if (!ignore.length) return;
    const skills = actor.system?.skills ?? {};
    const key = skillKeyOf(actor, weapon ? weapon.system?.skill?.value ?? weapon.system?.skill : skill);
    const characteristic = skills[key]?.characteristic;
    if (!key || !ignore.includes(characteristic)) return;
    const sums = {};
    for (const effect of actor.appliedEffects ?? actor.effects ?? []) {
      if (effect.disabled || effect.isSuppressed) continue;
      const parent = effect.parent;
      const crit = ["criticalinjury", "criticaldamage"].includes(parent?.type) || effect.flags?.starwarsffg?.critSource;
      if (!crit) continue;
      for (const change of effect.changes ?? effect.system?.changes ?? []) {
        if (effect.isConditionalChange?.(change)) continue;
        const value = Number(change.value) || 0;
        if (change.key === `system.characteristics.${characteristic}.value`) sums.characteristic = (sums.characteristic ?? 0) + value;
        const match = /^system\.skills\.([^.]+)\.([a-zA-Z]+)$/.exec(change.key ?? "");
        if (match && match[1] === key) sums[match[2]] = (sums[match[2]] ?? 0) + value;
      }
    }
    let any = false;
    if (sums.characteristic < 0) {
      const rank = Math.max(0, Number(skills[key]?.rank) || 0);
      const now = charOf(actor, characteristic);
      const was = now - sums.characteristic;
      out.proficiency = (out.proficiency ?? 0) + (Math.min(was, rank) - Math.min(now, rank));
      out.ability = (out.ability ?? 0) + (Math.max(was, rank) - Math.min(was, rank) - (Math.max(now, rank) - Math.min(now, rank)));
      any = true;
    }
    if (sums.setback > 0) {
      out.removeSetback = (out.removeSetback ?? 0) + sums.setback;
      any = true;
    }
    if (sums.difficulty > 0) {
      out.lessDifficulty = (out.lessDifficulty ?? 0) + sums.difficulty;
      any = true;
    }
    if (sums.upgradeDifficulty > 0) {
      out.downgrade += sums.upgradeDifficulty;
      any = true;
    }
    for (const field of ["threat", "failure"]) {
      if (sums[field] > 0) {
        out[`less${field[0].toUpperCase()}${field.slice(1)}`] = sums[field];
        any = true;
      }
    }
    if (any) out.lines.push(t("Lines.CritIgnore"));
  }

  /** Lay the tier-C extras over a pool (from TalentCombat.applyExtras). */
  static applyExtras(pool, extras) {
    const add = (field, value) => value && (pool[field] = Math.max(0, (Number(pool[field]) || 0) + value));
    add("threat", extras.threat);
    add("success", extras.success);
    add("advantage", extras.advantage);
    add("triumph", extras.triumph);
    add("setback", extras.setback);
    add("ability", extras.ability);
    add("proficiency", extras.proficiency);
    if (extras.removeSetback) pool.setback = Math.max(0, pool.setback - extras.removeSetback);
    if (extras.lessDifficulty) pool.difficulty = Math.max(0, pool.difficulty - extras.lessDifficulty);
    if (extras.lessThreat) pool.threat = Math.max(0, (Number(pool.threat) || 0) - extras.lessThreat);
    if (extras.lessFailure) pool.failure = Math.max(0, (Number(pool.failure) || 0) - extras.lessFailure);
  }

  /** Whether the extras carry anything of tier C's. */
  static anything(extras) {
    return ["threat", "success", "advantage", "triumph", "setback", "ability", "proficiency", "removeSetback", "lessDifficulty", "lessThreat", "lessFailure", "diversionStrain"].some((field) => extras[field]) || extras.qualities?.length > 0 || extras.decrementOwn?.length > 0;
  }

  /** Once the check is rolled: Honorbound counted down, Fearless Diversion's strain, Got You Covered's record. */
  static async afterRoll(extras, attacker, message) {
    if (!attacker) return [];
    const lines = [];
    for (const key of extras.decrementOwn ?? []) {
      const effect = marker(attacker, key);
      const count = Math.max(0, Number(effect?.flags?.starwarsffg?.count) || 0);
      if (!effect) continue;
      if (count > 1) await mark(attacker, { key, name: t("Marker.Honorbound", { count: count - 1 }), img: IMG.chain, flags: { count: count - 1, talentEncounter: effect.flags.starwarsffg.talentEncounter } });
      else await applyToTargetActor(attacker, { type: "remove-marker", key });
    }
    if (extras.diversionStrain) {
      const track = await chargeStrain(attacker, extras.diversionStrain);
      lines.push(t(track === "wounds" ? "Done.DiversionPaidWounds" : "Done.DiversionPaid", { name: attacker.name, count: extras.diversionStrain }));
    }
    if (extras.recordAttack && roundKey() && attacker.isOwner) await attacker.update({ "flags.starwarsffg.attackedRound": roundKey() });
    return lines;
  }

  /** Heavy Stance: what each weapon quality and Critical against the character costs on top. */
  static stanceCost(targetActor) {
    return this.enabled && targetActor && marker(targetActor, TMARK.heavyStance) ? 1 : 0;
  }

  static async endStance(actor) {
    await applyToTargetActor(actor, { type: "remove-marker", key: TMARK.heavyStance });
    await postLines([t("Done.HeavyStanceEnds", { name: actor.name })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-anchor" });
  }

  /** Whether a character may take the Move maneuver: one in Heavy Stance ends it first, or stays. */
  static async mayMove(actor) {
    if (!this.enabled || !marker(actor, TMARK.heavyStance)) return true;
    const end = await DialogV2.confirm({ window: { title: "Heavy Stance" }, content: `<p>${escapeHTML(t("Ask.HeavyStanceMove", { name: actor.name }))}</p>`, rejectClose: false });
    if (end !== true) return false;
    await this.endStance(actor);
    return true;
  }

  /** The Pilot's Move button: Tactical Evasion counts the moves made this round. */
  static async recordMove(actor) {
    const key = roundKey();
    if (!this.enabled || !key || !actor?.isOwner || talentRanks(actor, "Tactical Evasion") <= 0) return;
    const moves = actor.flags?.starwarsffg?.pilotMoves;
    const count = moves?.round === key ? (Number(moves.count) || 0) + 1 : 1;
    await actor.update({ "flags.starwarsffg.pilotMoves": { round: key, count } });
  }

  /** Any maneuver spent on the Pilot: Reach For the Sky's strain. */
  static async onManeuver(actor) {
    if (!this.enabled || !marker(actor, TMARK.reachForTheSky)) return;
    const track = await chargeStrain(actor, 1);
    await postLines([t(track === "wounds" ? "Done.ReachPaidWounds" : "Done.ReachPaid", { name: actor.name })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-hands" });
  }

  /** Rain of Death: declared Auto-fire adds no difficulty this turn. */
  static ignoresAutoFire(actor) {
    return this.enabled && !!marker(actor, TMARK.rainOfDeath);
  }

  /** The Talents panel's Valuable Facts tick box, while the ally's marker lasts. */
  static options({ actor, skill, add }) {
    if (!this.enabled || !skill) return;
    const facts = marker(actor, TMARK.valuableFacts);
    if (facts) add({ key: "valuableFacts", talent: "Valuable Facts", label: t("Option.ValuableFacts", { name: facts.flags.starwarsffg.from ?? "" }), consumeMarker: TMARK.valuableFacts, apply: (pool) => (pool.triumph = (Number(pool.triumph) || 0) + 1) });
  }
}

