/**
 * Talent Automation: the Improved and Supreme versions whose base talent another file runs, and the talents with rules of
 * their own that helpers/text-talents.js cannot read off the wording (same toggle as helpers/talent-automation.js).
 * Found by name; keys "tu-...", markers "talent-tu-...".
 *
 *   Improved / Supreme
 *   Assassinate (I)       the Talents panel: strain, boosts traded for advantage; Spend Results: a rival's Critical kills it
 *   Body Guard (S)        several allies at once (talent-combat.js asks {@link TalentUpgrades.guardLimit})
 *   Calming Aura (I)      Pilot: a maneuver, 2 strain; allies near have it until the next turn
 *   Confidence (I)        Spend Results on a fear check: allies near add successes to theirs
 *   Double or Nothing     the Talents panel; the result is doubled once rolled (talent-checks.js afterEffects)
 *   Exceed Specs (I / S)  the ability upgraded instead of a boost; "Use a Talent on This Roll": one more die
 *   Empty The Self (I/S)  the Talents panel, while its marker is on (the Supreme's Force dice: force-talents.js)
 *   Healing Trance (I)    a button once it healed: Resilience against the injury's severity
 *   Hunter (I / S)        a maneuver granted after a Critical or a defeated foe; Pilot: strain off the Critical rating
 *   Low Blow (I)          the Talents panel: a Destiny Point, boosts traded for advantage
 *   Machine Mender (I)    Spend Results on a droid's repair: defence, soak
 *   Nowhere is Safe (I)   "Use a Talent on This Roll": 3 strain, a triumph against a target without defence
 *   Overwhelming Aura (I) fear checks near its user (apps/fear-check.js asks {@link TalentUpgrades.fear})
 *   Personal Body Guard (I)  a Destiny Point: attacks on the ally are the guard's to take (a warning in the roll dialog)
 *   Rebuke (I / S)        the foe is knocked prone too; Pilot: a Destiny Point, before the attack is rolled
 *   Repair Patch Spec. (I)   a success and an advantage on the patched droid's next check
 *   Wise Warrior (I)      an ally may use the same characteristic
 *   Know Their Weakness, Master of Arms, Negative Reinforcement, Nobody's Fool, Sage Advice, Secret Lore, Stand Firm!, Sunder
 *   and Target Acquired are where their base talent is.
 *
 *   Talents of their own
 *   Resolve, Bound Together   strain a character did not choose to suffer ({@link involuntaryStrain})
 *   Defensive Training    melee defence while a melee weapon is equipped ({@link TalentUpgrades.applyDerived})
 *   Brace, Grapple, Iron-Willed, Power of Darkness, To The Last, Contingency Plan, Energy Transfer, Inner Peace, Fortune
 *   Favors the Bold, Will of the Force, Ambush, Ambusher, Speaks Binary, Tinkerer: the Character Pilot
 *   Bring It Down, Embrace Your Hate, Drive By, Ride Down, Ambush, Ambusher, Pressure Point: Apply Damage
 *   Blending In, Clever Solution, Cutting Question, Knowledge In Action, More Machine Than Man (I), Overcharged Battery,
 *   Rapid Fire: the Talents panel
 *   Disciplined Soul, Smooth Operator: "Use a Talent on This Roll"
 *   Full Tilt             Pierce by the mount's speed; Combined Arms: setback up to the vehicle's defence
 *   Sound Investments     a button when a session starts
 *   Freerunning (S), Meditative Trance: helpers/hazards.js; Crash Through: helpers/collisions.js; Corellian Slip, Form On
 *   Me: apps/vehicle-pilot.js; Bolstered Armor, Fortified Vacuum Seal, Sweet Ride: helpers/talent-automation.js;
 *   Circle of Protection: helpers/pc-abilities.js; Wily Rider: helpers/attack-modifiers.js; Armor Master (S): helpers/talent-attacks.js
 *
 * Tokens are moved by hand.
 */
import RangeBands from "./range-bands.js";
import CurrencyManager from "./currency.js";
import DestinySession from "./destiny-session.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import GearRules from "./gear-rules.js";
import Medicine from "./medicine.js";
import Collisions from "./collisions.js";
import ForceTalents from "./force-talents.js";
import CreatureSize from "./creature-size.js";
import { ANTIQUE } from "./ion.js";
import { askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, tokenOf, tokensNear } from "./talent-combat.js";
import { TMARK, charOf, encounterCounter, mark, oneTarget, rankOf, recover, rollTalentCheck, skillChanges, skillKeyOf, warnBand } from "./talent-tactics.js";
import { equippedWeapons, vehiclePilots } from "./talent-reactions.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { STATUS } from "./status-effects.js";
import { activeCombat, isActorsTurn } from "./combat-turns.js";
import { applyToTargetActor } from "./gm-bridge.js";
import CheckOutcome from "../dice/check-outcome.js";

const improved = (talent) => `${talent} (Improved)`;
const supreme = (talent) => `${talent} (Supreme)`;
const FLIP_QUERY = "starwarsffg.talentFlip";

/** The markers' `tool` keys. */
export const UMARK = Object.freeze({
  ambush: "talent-tu-ambush",
  boundTogether: "talent-tu-bound-together",
  brace: "talent-tu-brace",
  calming: "talent-tu-calming-aura",
  confidence: "talent-tu-confidence",
  darkness: "talent-tu-power-of-darkness",
  grapple: "talent-tu-grapple",
  hunter: "talent-tu-hunter",
  mended: "talent-tu-machine-mender",
  mendedSoak: "talent-tu-machine-mender-soak",
  patched: "talent-tu-repair-patch",
  speaksBinary: "talent-tu-speaks-binary",
  tinkered: "talent-tu-tinkerer",
  toTheLast: "talent-tu-to-the-last",
  willed: "talent-tu-iron-willed",
  wise: "talent-tu-wise-warrior",
});

const MELEE = ["melee", "brawl", "lightsaber"];
const RANGED = ["rangedlight", "rangedheavy"];
const TECHNICAL = ["mechanics", "computers", "computershacking", "computerssysops", "skulduggery"];
const PALE = "icons/svg/aura.svg";
const UP = "icons/svg/upgrade.svg";

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentUpgrades.${key}`, data) : game.i18n.localize(`SWFFG.TalentUpgrades.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
const nameOf = (actor) => tokenOf(actor)?.name ?? actor?.token?.name ?? actor?.name ?? "";
const itemSkill = (item) => normalize(item?.system?.skill?.value ?? item?.system?.skill);
const ffgOf = (message) => message?.rolls?.find?.((roll) => roll?.ffg)?.ffg ?? {};
const change = (key, value) => ({ key, type: AE_TYPES.ADD, value: String(value) });
const flagOf = (actor, key, field) => nat(marker(actor, key)?.flags?.starwarsffg?.[field]);
const targetTokens = (message) => (message?.flags?.starwarsffg?.attack?.targets ?? []).map((uuid) => fromUuidSync(uuid, { strict: false })).filter((token) => token?.actor);
const darkPoints = () => Math.max(0, DestinySession.pool().dark);
const isDroid = (token) => {
  const actor = token?.actor ?? token;
  return Medicine.isDroid(actor) || [actor?.name, token?.name].some((name) => /\bdroids?\b/i.test(name ?? "") || ANTIQUE.test(name ?? ""));
};

/**
 * Strain a character suffers without choosing to: Resolve takes its ranks off, Bound Together the light side Destiny Points,
 * never below 1.
 * @param {?Actor} actor
 * @param {number} amount
 * @returns {{amount: number, note: ?string}}
 */
export function involuntaryStrain(actor, amount) {
  const before = nat(amount);
  if (!actor || actor.type === "vehicle" || before <= 1) return { amount: before, note: null };
  const parts = [];
  let less = 0;
  // Yaladai Spice (helpers/substances.js)
  const spice = [...(actor.effects ?? [])].find((effect) => !effect.disabled && effect.flags?.starwarsffg?.strainLess);
  if (spice) {
    less += nat(spice.flags.starwarsffg.strainLess);
    parts.push(spice.name);
  }
  // Physiological Enhancement (helpers/gear-rules.js)
  const worn = GearRules.strainLess(actor);
  if (worn) {
    less += worn.less;
    parts.push(worn.name);
  }
  const resolve = TalentAutomation.enabled ? talentRanks(actor, "Resolve") : 0;
  if (resolve) {
    less += resolve;
    parts.push("Resolve");
  }
  if (TalentAutomation.enabled && marker(actor, UMARK.boundTogether)) {
    const light = Math.max(0, DestinySession.pool().light);
    if (light) {
      less += light;
      parts.push("Bound Together");
    }
  }
  const after = Math.max(1, before - less);
  return { amount: after, note: after < before ? t("Lines.Resolve", { name: nameOf(actor), talents: parts.join(", "), from: before, to: after }) : null };
}

/** Whoever carries or drives an actor: its vehicle, or the mount it is engaged with. @returns {?{name: string, speed: number, actor: Actor}} */
export function ridden(actor) {
  const vehicle = Collisions.vehicleOf(actor);
  if (vehicle) return { name: vehicle.name, speed: nat(vehicle.system?.stats?.speed?.value), actor: vehicle };
  const own = tokenOf(actor);
  const mounts = own ? tokensNear(own, { side: "ally", band: "engaged" }).filter((token) => token.actor?.flags?.starwarsffg?.config?.enableMount) : [];
  const best = mounts.map((token) => ({ name: token.name, speed: nat(CreatureSize.sheetData(token.actor)?.speed), actor: token.actor })).sort((a, b) => b.speed - a.speed)[0];
  return best ?? null;
}

/** Turn dark side Destiny Points to light: by the GM, or through one. */
async function flipToLight(actor, count) {
  if (game.user.isGM) return DestinySession.spend("dark", count);
  const gm = game.users.activeGM;
  if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
  return gm.query(FLIP_QUERY, { actorUuid: actor.uuid, count }, { timeout: 10000 });
}

export default class TalentUpgrades {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("tu-");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor || !["character", "nemesis", "rival"].includes(actor.type)) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => has(actor, talent) && out.push({ key: `tu-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    entry("ambush", "Ambush", "fa-solid fa-user-ninja", { maneuver: true, used: used(actor, "Ambush", "round"), active: !!marker(actor, UMARK.ambush) });
    entry("ambusher", "Ambusher", "fa-solid fa-user-ninja", { maneuver: true, used: used(actor, "Ambusher", "round"), active: !!marker(actor, UMARK.ambush) });
    entry("boundTogether", "Bound Together", "fa-solid fa-link", { maneuver: true, active: !!marker(actor, UMARK.boundTogether) });
    entry("brace", "Brace", "fa-solid fa-anchor", { maneuver: true, active: !!marker(actor, UMARK.brace) });
    if (has(actor, "Calming Aura")) entry("calmingAura", improved("Calming Aura"), "fa-solid fa-dove", { maneuver: true });
    entry("contingencyPlan", "Contingency Plan", "fa-solid fa-lightbulb");
    entry("energyTransfer", "Energy Transfer", "fa-solid fa-bolt", { maneuver: true });
    entry("fortuneFavors", "Fortune Favors the Bold", "fa-solid fa-yin-yang", { used: used(actor, "Fortune Favors the Bold", "session") });
    entry("grapple", "Grapple", "fa-solid fa-hands", { maneuver: true, used: used(actor, "Grapple", "round"), active: !!marker(actor, UMARK.grapple) });
    if (has(actor, "Hunter")) entry("hunterSupreme", supreme("Hunter"), "fa-solid fa-paw", { maneuver: true, active: !!marker(actor, UMARK.hunter) });
    entry("innerPeace", "Inner Peace", "fa-solid fa-yin-yang", { used: used(actor, "Inner Peace", "encounter") });
    entry("ironWilled", "Iron-Willed", "fa-solid fa-brain", { used: used(actor, "Iron-Willed", "session"), active: !!marker(actor, UMARK.willed) });
    entry("powerOfDarkness", "Power of Darkness", "fa-solid fa-moon", { maneuver: true, used: used(actor, "Power of Darkness", "session"), active: !!marker(actor, UMARK.darkness) });
    if (has(actor, "Rebuke")) entry("rebuke", supreme("Rebuke"), "fa-solid fa-hand", { used: used(actor, supreme("Rebuke"), "session") });
    entry("speaksBinary", "Speaks Binary", "fa-solid fa-robot");
    if (has(actor, "Tinkerer")) entry("tinkerer", improved("Tinkerer"), "fa-solid fa-screwdriver-wrench", { used: used(actor, improved("Tinkerer"), "session") });
    entry("sweetRide", "Sweet Ride", "fa-solid fa-car-side", { active: !!actor.flags?.starwarsffg?.sweetRide });
    entry("toTheLast", "To The Last", "fa-solid fa-heart-pulse", { used: used(actor, "To The Last", "session"), active: !!marker(actor, UMARK.toTheLast) });
    entry("willOfTheForce", "Will of the Force", "fa-solid fa-yin-yang", { used: used(actor, "Will of the Force", "round") });
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    const name = nameOf(actor);
    const say = (lines, icon) => postLines([lines].flat().filter(Boolean), { speaker: speakerOf(actor), icon });
    const own = tokenOf(actor);
    const point = async () => {
      const paid = await payDestiny(actor);
      return DestinySession.spentText(paid.side, paid.pool);
    };
    switch (String(fullKey).replace(/^tu-/, "")) {
      case "ambush":
      case "ambusher": {
        const talent = fullKey.endsWith("er") ? "Ambusher" : "Ambush";
        const count = rankOf(actor, "Stealth");
        if (!count) return ui.notifications.warn(t("Errors.NoRanks", { name, skill: "Stealth" }));
        if (!(await mayUse(actor, talent, "round")) || !(await spendManeuver())) return;
        await mark(actor, { key: UMARK.ambush, name: t("Marker.ambush", { count }), img: "icons/svg/cowled.svg", flags: { ambush: count, ambushTalent: talent }, life: { untilEndOfTurn: true } });
        await stampUse(actor, talent, "round");
        return say(t("Done.ambush", { name, talent, count, band: talent === "Ambush" ? "short" : "medium" }), "fa-solid fa-user-ninja");
      }
      case "boundTogether": {
        if (!(await spendManeuver())) return;
        const allies = own ? tokensNear(own, { side: "ally", band: "short" }).filter((token) => token.actor && token.actor.type !== "vehicle") : [];
        for (const target of [actor, ...allies.map((token) => token.actor)]) await mark(target, { key: UMARK.boundTogether, name: t("Marker.boundTogether"), img: PALE, life: { untilNextTurnStart: true, turnOf: actor.uuid } });
        return say(t("Done.boundTogether", { name, count: Math.max(0, DestinySession.pool().light) }), "fa-solid fa-link");
      }
      case "brace": {
        if (!(await spendManeuver())) return;
        const count = talentRanks(actor, "Brace");
        const long = has(actor, improved("Brace"));
        const allies = own && has(actor, supreme("Brace")) ? tokensNear(own, { side: "ally", band: "short" }).filter((token) => token.actor && token.actor.type !== "vehicle") : [];
        for (const target of [actor, ...allies.map((token) => token.actor)]) {
          await mark(target, { key: UMARK.brace, name: t(long ? "Marker.braceLong" : "Marker.brace", { count }), img: "icons/svg/anchor.svg", flags: { brace: count, braceLong: long }, life: long ? { encounter: true } : { untilEndOfNextTurn: true, turnOf: actor.uuid } });
        }
        return say(t(long ? "Done.braceLong" : "Done.brace", { name, count, allies: allies.length ? `, ${allies.map((token) => token.name).join(", ")}` : "" }), "fa-solid fa-anchor");
      }
      case "calmingAura": {
        const max = charOf(actor, "Willpower");
        const allies = own ? tokensNear(own, { side: "ally", band: "short" }).filter((token) => token.actor && token.actor.type !== "vehicle" && !has(token.actor, "Calming Aura")) : [];
        const chosen = await this._pick(improved("Calming Aura"), t("Ask.calmingAura", { max }), allies, max);
        if (!chosen || !(await spendManeuver())) return;
        await chargeStrain(actor, 2);
        for (const token of chosen) await mark(token.actor, { key: UMARK.calming, name: t("Marker.calmingAura", { name }), img: PALE, flags: { forceCalm: 1 }, life: { untilNextTurnStart: true, turnOf: actor.uuid } });
        return say(t("Done.calmingAura", { name, allies: chosen.map((token) => token.name).join(", ") }), "fa-solid fa-dove");
      }
      case "contingencyPlan": {
        const paid = await point();
        const count = await recover(actor, "strain", charOf(actor, "Cunning"));
        return say([t("Done.recovered", { name, talent: "Contingency Plan", count }), paid], "fa-solid fa-lightbulb");
      }
      case "energyTransfer":
        return this._energyTransfer(actor, own, spendManeuver, say);
      case "fortuneFavors": {
        if (!(await mayUse(actor, "Fortune Favors the Bold", "session"))) return;
        if (!darkPoints()) return ui.notifications.warn(DestinySession.emptyReason("dark"));
        await flipToLight(actor, 1);
        await chargeStrain(actor, 2);
        await stampUse(actor, "Fortune Favors the Bold", "session");
        return say(t("Done.flipped", { name, talent: "Fortune Favors the Bold", count: 1 }), "fa-solid fa-yin-yang");
      }
      case "grapple": {
        if (!(await mayUse(actor, "Grapple", "round")) || !(await spendManeuver())) return;
        await mark(actor, { key: UMARK.grapple, name: t("Marker.grapple"), img: "icons/svg/net.svg", life: { untilNextTurnStart: true } });
        await stampUse(actor, "Grapple", "round");
        return say(t("Done.grapple", { name }), "fa-solid fa-hands");
      }
      case "hunterSupreme": {
        const target = oneTarget(actor);
        if (!target) return;
        const max = Math.max(0, CreatureSize.recorded(target.actor) ?? Math.max(1, Math.round(Number(target.document?.width) || 1)));
        if (!max) return ui.notifications.warn(t("Errors.NoSilhouette", { name: target.name }));
        const count = await askCount(supreme("Hunter"), t("Ask.hunterSupreme", { name: target.name, max }), max);
        if (!count || !(await spendManeuver())) return;
        await chargeStrain(actor, count);
        await mark(actor, { key: UMARK.hunter, name: t("Marker.hunter", { name: target.name, count }), img: "icons/svg/pawprint.svg", flags: { hunterCrit: count, against: target.actor.uuid }, life: { once: true, untilEndOfTurn: true } });
        return say(t("Done.hunterSupreme", { name, foe: target.name, count }), "fa-solid fa-paw");
      }
      case "innerPeace": {
        if (!(await mayUse(actor, "Inner Peace", "encounter"))) return;
        const max = Math.min(talentRanks(actor, "Inner Peace"), darkPoints());
        if (!max) return ui.notifications.warn(DestinySession.emptyReason("dark"));
        const count = max > 1 ? await askCount("Inner Peace", t("Ask.innerPeace", { max }), max) : 1;
        if (!count) return;
        await flipToLight(actor, count);
        // "and reduce Conflict gained this session": by as many
        const conflict = Math.min(count, nat(actor.system?.conflict?.value));
        if (conflict) await applyToTargetActor(actor, { type: "damage", path: "system.conflict.value", delta: -conflict });
        await stampUse(actor, "Inner Peace", "encounter");
        return say([t("Done.flipped", { name, talent: "Inner Peace", count }), conflict ? t("Done.lessConflict", { name, count: conflict }) : null], "fa-solid fa-yin-yang");
      }
      case "ironWilled": {
        if (!(await mayUse(actor, "Iron-Willed", "session"))) return;
        await chargeStrain(actor, 2);
        await mark(actor, { key: UMARK.willed, name: t("Marker.ironWilled"), img: UP, changes: [change("system.characteristics.Willpower.value", 1)], life: { encounter: true } });
        await stampUse(actor, "Iron-Willed", "session");
        return say(t("Done.ironWilled", { name }), "fa-solid fa-brain");
      }
      case "powerOfDarkness": {
        if (!(await mayUse(actor, "Power of Darkness", "session"))) return;
        const count = darkPoints();
        if (!count) return ui.notifications.warn(DestinySession.emptyReason("dark"));
        if (!(await spendManeuver())) return;
        await mark(actor, { key: UMARK.darkness, name: t("Marker.powerOfDarkness", { count }), img: UP, changes: [change("system.stats.wounds.max", count), change("system.stats.strain.max", count)], life: { encounter: true } });
        await stampUse(actor, "Power of Darkness", "session");
        return say(t("Done.powerOfDarkness", { name, count }), "fa-solid fa-moon");
      }
      case "rebuke":
        return this._rebuke(actor, say, point);
      case "speaksBinary": {
        const ranks = talentRanks(actor, "Speaks Binary");
        const count = ranks + (has(actor, improved("Speaks Binary")) ? 1 : 0);
        const droids = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor && token !== own && !token.actor.hasPlayerOwner && token.actor.type !== "vehicle" && token.document.disposition === own?.document?.disposition && isDroid(token));
        const chosen = await this._pick("Speaks Binary", t("Ask.speaksBinary", { count }), droids, Infinity);
        if (!chosen) return;
        for (const token of chosen) await mark(token.actor, { key: UMARK.speaksBinary, name: t("Marker.speaksBinary", { name, count }), img: UP, changes: skillChanges(token.actor, "boost", count), life: { once: true, encounter: true } });
        return say(t("Done.speaksBinary", { name, droids: chosen.map((token) => token.name).join(", "), count }), "fa-solid fa-robot");
      }
      case "tinkerer": {
        const talent = improved("Tinkerer");
        if (!(await mayUse(actor, talent, "session"))) return;
        const items = this.tinkered(actor);
        if (!items.length) return ui.notifications.warn(t("Errors.NothingTinkered", { name }));
        const paid = await point();
        const count = talentRanks(actor, "Tinkerer");
        for (const item of items) await mark(actor, { key: `${UMARK.tinkered}-${slug(item.id)}`, name: t("Marker.tinkerer", { item: item.name, count }), img: item.img, flags: { tinkeredItem: item.id, advantage: count }, life: { session: true } });
        await stampUse(actor, talent, "session");
        return say([t("Done.tinkerer", { name, items: items.map((item) => item.name).join(", "), count }), paid], "fa-solid fa-screwdriver-wrench");
      }
      case "sweetRide":
        return this._sweetRide(actor, say);
      case "toTheLast": {
        if (!(await mayUse(actor, "To The Last", "session"))) return;
        const count = charOf(actor, "Presence");
        const picked = await askChoices({ title: "To The Last", hint: t("Ask.toTheLast", { count }), one: true, choices: ["wounds", "strain"].map((value, index) => ({ value, label: game.i18n.localize(value === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain"), checked: !index })) });
        const track = picked?.values?.[0];
        if (!track) return;
        const paid = await point();
        await mark(actor, { key: UMARK.toTheLast, name: t("Marker.toTheLast", { count }), img: UP, changes: [change(`system.stats.${track}.max`, count)], life: { encounter: true } });
        await stampUse(actor, "To The Last", "session");
        return say([t("Done.toTheLast", { name, track: game.i18n.localize(track === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain"), count }), paid], "fa-solid fa-heart-pulse");
      }
      case "willOfTheForce": {
        if (!(await mayUse(actor, "Will of the Force", "round"))) return;
        if (!darkPoints()) return ui.notifications.warn(DestinySession.emptyReason("dark"));
        await flipToLight(actor, 1);
        await stampUse(actor, "Will of the Force", "round");
        return say(t("Done.flipped", { name, talent: "Will of the Force", count: 1 }), "fa-solid fa-yin-yang");
      }
    }
  }

  /** Choose among tokens. @returns {Promise<?Token[]>} null when nobody is there or nobody was chosen */
  static async _pick(title, hint, tokens, max = 1, checked = true) {
    if (!tokens.length) {
      ui.notifications.warn(t("Errors.Nobody"));
      return null;
    }
    const picked = await askChoices({ title, hint, max, one: max === 1, choices: tokens.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: checked && index < max })) });
    const chosen = tokens.filter((token) => picked?.values?.includes(token.document.uuid));
    return chosen.length ? chosen : null;
  }

  /** Energy Transfer: a weapon that ran dry or is not full, the character's own or an engaged ally's, is loaded again. */
  static async _energyTransfer(actor, own, spendManeuver, say) {
    const { default: SpecialAmmo } = await import("../integrations/special-ammo.js");
    const holders = [actor, ...(own ? tokensNear(own, { side: "ally", band: "engaged" }).map((token) => token.actor) : [])].filter((holder) => holder.isOwner);
    const weapons = SpecialAmmo.reloadable(holders);
    let weapon = null;
    if (weapons.length) {
      const picked = await askChoices({ title: "Energy Transfer", hint: t("Ask.energyTransfer"), one: true, choices: [...weapons.map((item, index) => ({ value: item.uuid, label: `${item.parent.name}: ${SpecialAmmo.nameWithRounds(item)}`, checked: !index })), { value: "device", label: t("Ask.energyDevice") }] });
      if (!picked?.values?.length) return;
      weapon = weapons.find((item) => item.uuid === picked.values[0]) ?? null;
    }
    const pay = async () => {
      if (!(await spendManeuver())) return false;
      await chargeStrain(actor, 1);
      return true;
    };
    // paid for once the weapon is sure to be reloaded
    if (!(await (weapon ? SpecialAmmo.reload(weapon, { pay, announce: false }) : pay()))) return;
    return say(t(weapon ? "Done.energyTransfer" : "Done.energyDevice", { name: nameOf(actor), weapon: weapon?.name ?? "" }), "fa-solid fa-bolt");
  }

  /* -------------------------------------------- */
  /*  Rebuke                                      */
  /* -------------------------------------------- */

  /** What Rebuke (Improved) adds to the strain. @returns {Promise<?string>} a line */
  static async rebuked(holder, foe) {
    if (!this.enabled || !holder || !foe || !has(holder, improved("Rebuke"))) return null;
    await mark(foe, { statusId: STATUS.prone, life: {} });
    return t("Done.rebuked", { name: nameOf(foe) });
  }

  static async _rebuke(actor, say, point) {
    const talent = supreme("Rebuke");
    if (!(await mayUse(actor, talent, "session"))) return;
    const target = oneTarget(actor);
    if (!target) return;
    warnBand(actor, target, "medium");
    const count = rankOf(actor, "Coercion");
    if (!count) return ui.notifications.warn(t("Errors.NoRanks", { name: nameOf(actor), skill: "Coercion" }));
    const paid = await point();
    const suffered = involuntaryStrain(target.actor, count);
    await chargeStrain(target.actor, suffered.amount);
    const pushed = await this.rebuked(actor, target.actor);
    await stampUse(actor, talent, "session");
    return say([t("Done.rebuke", { name: nameOf(actor), foe: target.name, count: suffered.amount }), pushed, suffered.note, paid], "fa-solid fa-hand");
  }

  /* -------------------------------------------- */
  /*  Body Guard                                  */
  /* -------------------------------------------- */

  /** How many engaged allies one Body Guard maneuver covers. */
  static guardLimit(actor) {
    return this.enabled && has(actor, supreme("Body Guard")) ? Math.max(1, rankOf(actor, "Resilience")) : 1;
  }

  /**
   * Personal Body Guard (Improved): asked when the character guards someone.
   * @returns {Promise<{flags: object, lines: string[]}>} flags for the ally's marker
   */
  static async takesAttacks(actor, ally) {
    const talent = improved("Personal Body Guard");
    if (!this.enabled || !has(actor, talent) || used(actor, talent, "session") || DestinySession.emptyReason(DestinySession.side(actor))) return { flags: {}, lines: [] };
    const picked = await askChoices({ title: talent, hint: t("Ask.takesAttacks", { ally: ally.name }), choices: [{ value: "yes", label: t("Ask.takesAttacksYes") }] });
    if (!picked?.values?.length) return { flags: {}, lines: [] };
    try {
      const paid = await payDestiny(actor);
      await stampUse(actor, talent, "session");
      return { flags: { takesAttacks: nameOf(actor) }, lines: [t("Done.takesAttacks", { name: nameOf(actor), ally: ally.name }), DestinySession.spentText(paid.side, paid.pool)] };
    } catch (err) {
      ui.notifications.warn(err?.message ?? String(err));
      return { flags: {}, lines: [] };
    }
  }

  /* -------------------------------------------- */
  /*  Read around a check                         */
  /* -------------------------------------------- */

  /** TalentCombat.situation's part for these talents; `skill` is the normalized key. */
  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !actor) return;
    const personal = weapon?.type === "weapon";
    for (const target of targets) {
      const by = marker(target.actor, "talent-body-guard")?.flags?.starwarsffg?.takesAttacks;
      if (weapon && by) out.warnings.push(t("Lines.takesAttacks", { name: target.name, guard: by }));
    }
    if (personal) {
      const hunter = marker(actor, UMARK.hunter);
      if (hunter && targets.some((token) => token.actor.uuid === hunter.flags.starwarsffg.against)) {
        const count = nat(hunter.flags.starwarsffg.hunterCrit);
        out.crit = (out.crit ?? 0) - count;
        out.critFrom = [out.critFrom, supreme("Hunter")].filter(Boolean).join(", ");
        out.consumeOwn.push(UMARK.hunter);
        out.lines.push(t("Lines.hunter", { count }));
      }
      if (MELEE.includes(skill) && has(actor, "Full Tilt")) {
        const mount = ridden(actor);
        if (mount?.speed) {
          out.pierce = (out.pierce ?? 0) + mount.speed;
          out.pierceFrom = [...(out.pierceFrom ?? []), "Full Tilt"];
          out.lines.push(t("Lines.fullTilt", { count: mount.speed, mount: mount.name }));
        }
      }
      if (kind === "ranged") this._combinedArms(targets, out);
    }
    const tinkered = weapon?.id ? marker(actor, `${UMARK.tinkered}-${slug(weapon.id)}`) : null;
    if (tinkered) {
      const count = nat(tinkered.flags.starwarsffg.advantage);
      out.advantage = nat(out.advantage) + count;
      out.consumeOwn.push(`${UMARK.tinkered}-${slug(weapon.id)}`);
      out.lines.push(t("Lines.tinkerer", { count }));
    }
  }

  /** Combined Arms: beside a vehicle its pilot shares, a target's ranged defence is at least the vehicle's best zone. */
  static _combinedArms(targets, out) {
    let best = null;
    for (const target of targets) {
      const own = nat(target.actor?.system?.stats?.defence?.ranged);
      for (const near of tokensNear(target, { side: "ally", band: "short" })) {
        if (near.actor?.type !== "vehicle" || near.actor.uuid === target.actor.uuid || !vehiclePilots(near.actor).some((pilot) => has(pilot, "Combined Arms"))) continue;
        const zones = Object.values(near.actor.system?.stats?.shields ?? {}).map(nat);
        const more = Math.min(4, Math.max(0, ...zones)) - own;
        if (more > (best?.more ?? 0)) best = { more, name: near.name };
      }
    }
    if (!best) return;
    out.setback = nat(out.setback) + best.more;
    out.lines.push(t("Lines.combinedArms", { name: best.name, count: best.more }));
  }

  /* -------------------------------------------- */
  /*  The roll dialog's Talents panel             */
  /* -------------------------------------------- */

  static options({ app, actor, item, skill, add: offer }) {
    if (!this.enabled || !actor || !skill) return;
    const kind = normalize(skill);
    const weapon = item?.type === "weapon" ? item : null;
    const ship = item?.type === "shipweapon" ? item : null;
    const attack = Boolean(weapon || ship);
    const swaps = Boolean(app.profile?.rebuild);
    const label = (key, data) => t(`Option.${key}`, data);
    const trade = (pool, count) => {
      const traded = Math.min(count, nat(pool.boost));
      pool.boost -= traded;
      pool.advantage = nat(pool.advantage) + traded;
    };

    // Brace: only what the environment added, so the player says whether it applies
    const braced = marker(actor, UMARK.brace)?.flags?.starwarsffg;
    if (braced) offer({ key: "brace", talent: "Brace", label: label("brace", { count: nat(braced.brace) }), quiet: true, apply: (pool) => (pool.remsetback = nat(pool.remsetback) + nat(braced.brace)), ...(braced.braceLong ? {} : { consumeMarker: UMARK.brace }) });
    if (attack && has(actor, improved("Assassinate"))) offer({ key: "assassinateImproved", talent: improved("Assassinate"), label: label("assassinate"), kind: "count", max: 6, strainPer: 1, limit: (pool) => pool.boost, apply: trade });
    if (attack && has(actor, improved("Low Blow"))) offer({ key: "lowBlowImproved", talent: improved("Low Blow"), label: label("lowBlow"), kind: "count", max: 6, strainPer: 0, destiny: true, period: "encounter", limit: (pool) => pool.boost, apply: trade });
    if (has(actor, improved("Empty The Self")) && marker(actor, TMARK.emptyTheSelf)) {
      offer({ key: "emptyTheSelfImproved", talent: improved("Empty The Self"), label: label("emptyTheSelf"), period: "encounter", apply: (pool) => {
        if (nat(pool.difficulty)) pool.difficulty -= 1;
        else if (nat(pool.challenge)) pool.challenge -= 1;
      } });
    }
    if (has(actor, "Double or Nothing")) {
      const level = has(actor, supreme("Double or Nothing")) ? 2 : has(actor, improved("Double or Nothing")) ? 1 : 0;
      offer({ key: "doubleOrNothing", talent: "Double or Nothing", label: label(`doubleOrNothing${level}`), strain: 2, after: "doubleOrNothing", data: { level: has(actor, improved("Double or Nothing")) ? level : level ? 3 : 0 }, apply: (pool) => (pool.difficulty = nat(pool.difficulty) + 1) });
    }
    if (has(actor, improved("More Machine Than Man"))) {
      const installed = (actor.items ?? []).filter((entry) => entry.flags?.starwarsffg?.config?.countsAsCybernetic && entry.system?.equippable?.equipped).length;
      const max = Math.ceil(installed / 2);
      if (max) offer({ key: "moreMachine", talent: improved("More Machine Than Man"), label: label("moreMachine"), kind: "count", max, strainPer: 1, apply: (pool, count) => (pool.boost = nat(pool.boost) + count) });
    }
    if (swaps) {
      if (has(actor, "Clever Solution")) offer({ key: "cleverSolution", talent: "Clever Solution", label: label("characteristic", { name: this._characteristic("Cunning") }), period: "session", swap: { skill, characteristic: "Cunning" } });
      if (kind === "stealth" && has(actor, "Blending In")) offer({ key: "blendingIn", talent: "Blending In", label: label("characteristic", { name: this._characteristic("Cunning") }), strain: 2, swap: { skill, characteristic: "Cunning" } });
      const deception = kind === "coercion" && has(actor, "Cutting Question") ? skillKeyOf(actor, "Deception") : null;
      if (deception) offer({ key: "cuttingQuestion", talent: "Cutting Question", label: label("skill", { name: this._skill(actor, deception) }), period: "encounter", swap: { skill: deception, characteristic: null } });
      if (TECHNICAL.includes(kind) && has(actor, "Knowledge In Action")) {
        const modes = Object.keys(actor.system?.skills ?? {}).filter((key) => actor.system.skills[key]?.type === "Knowledge").map((key) => ({ value: key, label: this._skill(actor, key) }));
        if (modes.length) offer({ key: "knowledgeInAction", talent: "Knowledge In Action", label: label("knowledge"), destiny: true, modes, swap: (mode) => ({ skill: mode, characteristic: null }) });
      }
      const wise = weapon ? marker(actor, UMARK.wise) : null;
      const characteristic = wise?.flags?.starwarsffg?.characteristic;
      if (characteristic) offer({ key: "wiseWarriorAlly", talent: improved("Wise Warrior"), label: label("characteristic", { name: this._characteristic(characteristic) }), quiet: true, swap: { skill, characteristic }, consumeMarker: UMARK.wise });
    }
    if (weapon && kind === "rangedlight" && has(actor, "Rapid Fire") && !this._quality(weapon, "limitedammo") && !this._quality(weapon, "autofire") && !weapon.flags?.starwarsffg?.noAutoFire) {
      offer({ key: "rapidFire", talent: "Rapid Fire", label: label("rapidFire"), quality: "Auto-fire", after: "rapidFire", data: { itemUuid: weapon.uuid }, apply: (pool) => (pool.difficulty = nat(pool.difficulty) + 1) });
    }
    if (ship && has(actor, "Overcharged Battery")) {
      const other = { overchargedDamage: "overchargedCrit", overchargedCrit: "overchargedDamage" };
      for (const key of ["overchargedDamage", "overchargedCrit"]) {
        offer({ key, talent: "Overcharged Battery", label: label(key), period: "round", after: "overcharged", ...(key === "overchargedDamage" ? { damage: 2 } : {}), refuse: () => (app._talentChoices?.[other[key]] ? t("Errors.OneOrTheOther", { talent: "Overcharged Battery" }) : null) });
      }
    }
  }

  static _characteristic(key) {
    return game.i18n.localize(CONFIG.FFG.characteristics?.[key]?.label ?? key);
  }

  static _skill(actor, key) {
    return game.i18n.localize(actor?.system?.skills?.[key]?.label ?? key);
  }

  static _quality(weapon, key) {
    // with the special ammo loaded in it (integrations/special-ammo.js)
    weapon = game.ffg?.SpecialAmmo?.withAmmo(weapon) ?? weapon;
    return (weapon?.system?.doNotSubmit?.qualities ?? weapon?.system?.itemmodifier ?? []).some((entry) => normalize(String(entry?.name ?? "").replace(/<[^>]*>/g, "").replace(/\d+/g, "").replace(/quality/i, "")) === key);
  }

  /** Overcharged Battery's Critical rating, for FirstStrike.forRoll. */
  static critReduction(app) {
    return "overchargedCrit" in (app?._talentChoices ?? {}) ? "Overcharged Battery" : null;
  }

  /** What the ticked options do once the check is rolled (TalentOptions.afterRoll). @returns {Promise<string[]>} */
  static async afterOptions(message, chosen) {
    const lines = [];
    for (const choice of chosen) {
      const actor = ["rapidFire", "overcharged"].includes(choice.after) || choice.key === "wiseWarrior" ? await fromUuid(choice.actorUuid).catch(() => null) : null;
      if (!actor) continue;
      if (choice.after === "rapidFire") {
        const weapon = await fromUuid(choice.data?.itemUuid ?? "").catch(() => null);
        const { default: SpecialAmmo } = await import("../integrations/special-ammo.js");
        if (weapon?.isOwner && (await SpecialAmmo.runDry(weapon))) lines.push(t("Done.rapidFire", { weapon: weapon.name }));
      } else if (choice.after === "overcharged") {
        const vehicle = Collisions.vehicleOf(actor);
        if (vehicle) await applyToTargetActor(vehicle, { type: "damage", path: "system.stats.systemStrain.value", delta: 2 });
        lines.push(t(vehicle ? "Done.overcharged" : "Done.overchargedByHand", { vehicle: vehicle?.name ?? "" }));
      } else lines.push(...(await this._shareWisdom(actor, choice.mode)));
    }
    return lines;
  }

  /** Wise Warrior (Improved). */
  static async _shareWisdom(actor, characteristic) {
    const own = tokenOf(actor);
    if (!characteristic || !own || !has(actor, improved("Wise Warrior"))) return [];
    const allies = tokensNear(own, { side: "ally", band: "short" }).filter((token) => token.actor && token.actor.type !== "vehicle");
    if (!allies.length) return [];
    const chosen = await this._pick(improved("Wise Warrior"), t("Ask.wiseWarrior", { characteristic: this._characteristic(characteristic) }), allies, 1);
    if (!chosen) return [];
    await mark(chosen[0].actor, { key: UMARK.wise, name: t("Marker.wiseWarrior", { characteristic: this._characteristic(characteristic) }), img: UP, flags: { characteristic }, life: { untilEndOfNextTurn: true, turnOf: actor.uuid } });
    return [t("Done.wiseWarrior", { ally: chosen[0].name, characteristic: this._characteristic(characteristic) })];
  }

  /* -------------------------------------------- */
  /*  "Use a Talent on This Roll"                 */
  /* -------------------------------------------- */

  /**
   * What the roller's own talents do to a check already rolled, with exact numbers (TextTalents.changers shows them).
   * @returns {{name: string, text: string, price: {strain?: number, destiny?: number, period?: string}, max?: number, strainPer?: number, changes?: Function, act?: Function}[]}
   */
  static changers(message, roller, skill) {
    if (!this.enabled || !roller) return [];
    const ffg = ffgOf(message);
    const kind = normalize(skill);
    const success = nat(ffg.success);
    const out = [];
    const targets = targetTokens(message);
    const attack = message.rolls?.find?.((roll) => roll?.data?.type)?.data;
    if (attack?.type === "weapon" && success && targets.length && has(roller, improved("Nowhere is Safe"))) {
      const field = RangeBands.isMelee(attack) ? "melee" : "ranged";
      if (targets.every((token) => !nat(token.actor.system?.stats?.defence?.[field]))) out.push({ name: improved("Nowhere is Safe"), text: t("Changer.nowhereIsSafe"), price: { strain: 3 }, changes: () => ({ triumph: 1 }) });
    }
    if (kind === "gunnery" && success > 1 && has(roller, "Smooth Operator")) out.push({ name: "Smooth Operator", text: t("Changer.smoothOperator"), price: { destiny: 1 }, max: success - 1, strainPer: 1, changes: (count) => ({ success: -count, advantage: count }) });
    if (kind === "discipline" && nat(ffg.threat) && has(roller, "Disciplined Soul")) {
      const max = Math.min(nat(ffg.threat), rankOf(roller, "Knowledge (Lore)") || rankOf(roller, "Lore"));
      // a threat spent as an advantage is gone and gives one back
      if (max) out.push({ name: "Disciplined Soul", text: t("Changer.disciplinedSoul"), price: { destiny: 1 }, max, changes: (count) => ({ threat: -2 * count }) });
    }
    const pushed = message.flags?.starwarsffg?.exceedSpecs?.itemUuid;
    if (pushed && has(roller, supreme("Exceed Specifications"))) {
      const done = message.flags.starwarsffg.exceedMore ?? {};
      if (nat(ffg.triumph) && !done.triumph) out.push({ name: supreme("Exceed Specifications"), text: t("Changer.exceedTriumph"), price: {}, act: () => this._exceedMore(message, roller, pushed, "triumph") });
      if (nat(ffg.despair) && !done.despair) out.push({ name: supreme("Exceed Specifications"), text: t("Changer.exceedDespair"), price: {}, act: () => this._exceedMore(message, roller, pushed, "despair") });
    }
    return out;
  }

  /** One more proficiency (the item damaged a step) or challenge die, added to the check. */
  static async _exceedMore(message, roller, itemUuid, which) {
    if (which === "triumph") {
      const item = await fromUuid(itemUuid).catch(() => null);
      const { default: ItemDamage } = await import("./item-damage.js");
      if (!item || !(await ItemDamage.damage(item, 1))) throw new Error(game.i18n.localize("SWFFG.ItemDamage.NoItem"));
    }
    const { RollFFG } = await import("../dice/roll.js");
    const roll = await new RollFFG(which === "triumph" ? "1dp" : "1dc").evaluate();
    await roll.toMessage({ speaker: speakerOf(roller), flavor: supreme("Exceed Specifications") });
    const more = roll.ffg ?? {};
    const { default: TextTalents } = await import("./text-talents.js");
    const changes = { success: nat(more.success) - nat(more.triumph), failure: nat(more.failure) - nat(more.despair), advantage: nat(more.advantage), threat: nat(more.threat), triumph: nat(more.triumph), despair: nat(more.despair) };
    await TextTalents._changeRoll(message, changes, roller);
    if (message.isOwner) await message.update({ [`flags.starwarsffg.exceedMore.${which}`]: true });
    return t("Done.exceedMore", { name: nameOf(roller) });
  }

  /* -------------------------------------------- */
  /*  Apply Damage                                */
  /* -------------------------------------------- */

  /** The attacker's rows for one hit (TalentAttacks.damageTalents). */
  static damageRows(message, attacker, itemData) {
    if (!this.enabled || !attacker) return [];
    const kind = itemSkill(itemData);
    const ship = itemData?.type === "shipweapon";
    const target = targetTokens(message)[0]?.actor ?? null;
    const rows = [];
    const row = (key, talent, damage, extra = {}) => damage > 0 && rows.push({ key, talent, damage, label: t("Damage.OneHit", { count: damage }), free: true, upgrade: true, ...extra });
    if (has(attacker, "Bring It Down") && target && target.type !== "vehicle") row("bringItDown", "Bring It Down", charOf(target, "Brawn"), { free: false, upgrade: false });
    if (["melee", "brawl"].includes(kind) && has(attacker, "Embrace Your Hate") && this._hateLeft(attacker) > 0 && !DestinySession.emptyReason(DestinySession.side(attacker))) {
      const count = DestinySession.afterSpend(DestinySession.side(attacker)).dark;
      row("embraceYourHate", "Embrace Your Hate", count, { label: t("Damage.EmbraceYourHate", { count }) });
    }
    if (!ship && RANGED.concat("gunnery").includes(kind)) {
      const vehicle = Collisions.vehicleOf(attacker);
      const driver = vehicle && nat(vehicle.system?.stats?.speed?.value) ? vehiclePilots(vehicle).find((pilot) => has(pilot, "Drive By") && !used(pilot, "Drive By", "round")) : null;
      if (driver) row("driveBy", "Drive By", rankOf(driver, "Piloting (Planetary)") || rankOf(driver, "Piloting: Planetary"), { payer: driver.uuid, checked: true });
    }
    if (!ship && MELEE.includes(kind)) {
      const mount = has(attacker, "Ride Down") ? ridden(attacker) : null;
      // the mount's own Brawl attacks too, with a rider that has it
      const beast = kind === "brawl" && attacker.flags?.starwarsffg?.config?.enableMount && tokenOf(attacker) ? tokensNear(tokenOf(attacker), { side: "ally", band: "engaged" }).some((token) => has(token.actor, "Ride Down")) : false;
      const speed = mount?.speed || (beast ? nat(CreatureSize.sheetData(attacker)?.speed) : 0);
      if (speed) row("rideDown", "Ride Down", speed, { checked: true });
    }
    const ambush = marker(attacker, UMARK.ambush)?.flags?.starwarsffg;
    if (ambush && !ship) row("ambush", ambush.ambushTalent ?? "Ambush", nat(ambush.ambush), { checked: true });
    if (kind === "brawl" && has(attacker, "Pressure Point") && target && !isDroid(target) && target.type !== "vehicle") {
      const ranks = rankOf(attacker, "Medicine");
      rows.push({ key: "pressurePoint", talent: "Pressure Point", damage: ranks, label: t("Damage.PressurePoint", { count: ranks }), free: true, upgrade: true, pressure: true });
    }
    return rows;
  }

  static _hateLeft(actor) {
    const record = actor.flags?.starwarsffg?.embraceYourHate;
    const spent = record?.period === encounterCounter() ? nat(record.count) : 0;
    return talentRanks(actor, "Embrace Your Hate") - spent;
  }

  /** A row was used. @returns {Promise<string>} the line to post */
  static async damageRowUsed(attacker, entry) {
    const line = t("Done.oneHit", { name: nameOf(attacker), talent: entry.talent, count: entry.damage });
    if (entry.key === "ambush") await applyToTargetActor(attacker, { type: "remove-marker", key: UMARK.ambush });
    if (entry.key === "pressurePoint") return t("Done.pressurePoint", { name: nameOf(attacker), count: entry.damage });
    if (entry.key === "driveBy" && entry.payer) {
      const driver = await fromUuid(entry.payer).catch(() => null);
      if (driver) await stampUse(driver, "Drive By", "round");
    }
    if (entry.key === "embraceYourHate") {
      const paid = await payDestiny(attacker);
      const count = talentRanks(attacker, "Embrace Your Hate") - this._hateLeft(attacker) + 1;
      if (attacker.isOwner) await attacker.update({ "flags.starwarsffg.embraceYourHate": { period: encounterCounter(), count } });
      if (attacker.system?.conflict !== undefined) await applyToTargetActor(attacker, { type: "damage", path: "system.conflict.value", delta: entry.damage });
      return `${line} ${t("Done.conflict", { count: entry.damage })} ${DestinySession.spentText(paid.side, paid.pool)}`;
    }
    return line;
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { attack, roller, targetActor, critBought = false }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const offer = (id, costs, automation, data = {}, extra = {}) => out.push({ id: `talent-tu-${id}`, group: "talent", title: t(`Spend.${id}.Title`, data), description: t(`Spend.${id}.Description`, data), costs, max: 1, automation: { ...automation, type: `tu-${id}` }, ...extra });
    if (attack?.hit && critBought && targetActor?.type === "rival" && has(roller, improved("Assassinate"))) offer("assassinate", { advantage: 3, triumph: 1 }, {}, {}, { target: "target" });
    const flags = message.flags?.starwarsffg ?? {};
    // Nobody's Fool (Improved): the target of a Charm, Coercion or Deception check
    for (const uuid of flags.nobodysFool ?? []) {
      const fool = fromUuidSync(uuid, { strict: false });
      const count = talentRanks(fool, "Nobody's Fool");
      if (count) out.push({ id: `talent-tu-fool-${fool.id}`, by: [fool], group: "talent", title: `${t("NobodysFool.Title")}: ${nameOf(fool)}`, description: t("NobodysFool.Description", { name: nameOf(fool), count }), costs: { threat: 3, despair: 1 }, max: 1, automation: { type: "tu-fool", count } });
    }
    const ranks = talentRanks(roller, "Confidence");
    if (flags.fearRoll && ranks && has(roller, improved("Confidence"))) offer("confidence", { triumph: 1 }, { count: ranks }, { count: ranks });
    const patient = flags.medicine?.patientUuid && has(roller, improved("Machine Mender")) ? fromUuidSync(flags.medicine.patientUuid, { strict: false }) : null;
    if (patient && Medicine.isDroid(patient)) {
      // once per droid per session: a droid mended on another card is not offered again
      const open = !marker(patient, UMARK.mended) || marker(patient, UMARK.mended).flags.starwarsffg.mendedBy === message.id;
      const openSoak = !marker(patient, UMARK.mendedSoak);
      if (open) for (const field of ["melee", "ranged"]) offer(`mended-${field}`, { advantage: 2 }, { field, patientUuid: patient.uuid }, { name: patient.name }, { max: 4 });
      if (openSoak) offer("mended-soak", { triumph: 1 }, { patientUuid: patient.uuid }, { name: patient.name });
    }
    return out;
  }

  static async automate(message, automation, target, roller) {
    switch (automation.type) {
      case "tu-assassinate": {
        const actor = target?.actor;
        if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
        const wounds = actor.system?.stats?.wounds ?? {};
        const more = nat(wounds.max) + 1 - nat(wounds.value);
        if (more > 0) await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: more });
        return { summary: t("Done.assassinated", { name: target.name }) };
      }
      case "tu-fool": {
        const suffered = involuntaryStrain(roller, automation.count).amount;
        await chargeStrain(roller, suffered);
        return { summary: t("Done.fool", { name: nameOf(roller), count: suffered }) };
      }
      case "tu-confidence": {
        const own = tokenOf(roller);
        const allies = own ? tokensNear(own, { side: "ally", band: "short" }).filter((token) => token.actor && token.actor.type !== "vehicle") : [];
        for (const token of allies) await mark(token.actor, { key: UMARK.confidence, name: t("Marker.confidence", { count: automation.count }), img: UP, flags: { fearSuccess: automation.count }, life: { encounter: true } });
        return { summary: t("Done.confidence", { count: automation.count, names: allies.map((token) => token.name).join(", ") || "-" }) };
      }
      case "tu-mended-melee":
      case "tu-mended-ranged": {
        const patient = await fromUuid(automation.patientUuid).catch(() => null);
        if (!patient) throw new Error(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        const before = marker(patient, UMARK.mended)?.flags?.starwarsffg?.mended ?? {};
        const now = { melee: nat(before.melee), ranged: nat(before.ranged) };
        now[automation.field] += 1;
        const changes = Object.entries(now).filter(([, count]) => count).map(([field, count]) => change(`system.stats.defence.${field}`, count));
        await mark(patient, { key: UMARK.mended, name: t("Marker.mended", now), img: "icons/svg/shield.svg", changes, flags: { mended: now, mendedBy: message.id }, life: { session: true } });
        return { summary: t("Done.mended", { name: patient.name, ...now }) };
      }
      case "tu-mended-soak": {
        const patient = await fromUuid(automation.patientUuid).catch(() => null);
        if (!patient) throw new Error(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        await mark(patient, { key: UMARK.mendedSoak, name: t("Marker.mendedSoak"), img: "icons/svg/shield.svg", changes: [change("system.stats.soak.value", 1)], life: { session: true } });
        return { summary: t("Done.mendedSoak", { name: patient.name }) };
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Fear, patches, defeated foes                */
  /* -------------------------------------------- */

  /**
   * What Confidence (Improved) and Overwhelming Aura (Improved) add to an actor's fear check.
   * @param {Actor} actor
   * @param {string} source  what the check is against, as the GM typed it
   * @returns {{success: number, failure: number, names: string[], used: ?string}}
   */
  static fear(actor, source = "") {
    const out = { success: 0, failure: 0, names: [], used: null };
    if (!this.enabled) return out;
    const steady = flagOf(actor, UMARK.confidence, "fearSuccess");
    if (steady) {
      out.success += steady;
      out.names.push(improved("Confidence"));
      out.used = UMARK.confidence;
    }
    const own = tokenOf(actor);
    for (const token of own ? tokensNear(own, { side: "any", band: "short", includeSelf: false }) : []) {
      if (!has(token.actor, improved("Overwhelming Aura")) || !ForceTalents.commitment(token.actor, "Overwhelming Aura")) continue;
      const theirs = String(source).toLowerCase().includes(token.name.toLowerCase());
      out[theirs ? "failure" : "success"] += 1;
      out.names.push(`${improved("Overwhelming Aura")} (${token.name})`);
    }
    return out;
  }

  /** A repair patch was used on a droid by someone with Repair Patch Specialization (Improved). */
  static async patched(droid, healer) {
    const talent = improved("Repair Patch Specialization");
    if (!this.enabled || !has(healer, talent) || !isDroid(droid)) return;
    const period = encounterCounter();
    if (droid.flags?.starwarsffg?.patchedEncounter === period) return;
    await mark(droid, { key: UMARK.patched, name: t("Marker.patched"), img: UP, changes: [...skillChanges(droid, "success", 1), ...skillChanges(droid, "advantage", 1)], life: { once: true, encounter: true } });
    if (droid.isOwner) await droid.setFlag("starwarsffg", "patchedEncounter", period);
    await postLines([t("Done.patched", { name: nameOf(droid), healer: nameOf(healer) })], { speaker: speakerOf(droid), icon: "fa-solid fa-bandage" });
  }

  /** The last attack each hunter was rewarded for: a Critical and a defeat from one attack are one maneuver. */
  static _hunts = new Map();

  /** Hunter (Improved): a foe was hurt critically or went down. */
  static async felled(message, attacker) {
    if (!this.enabled || !attacker || !has(attacker, improved("Hunter")) || this._hunts.get(attacker.uuid) === message.id) return;
    this._hunts.set(attacker.uuid, message.id);
    const { default: CharacterPilot } = await import("../apps/character-pilot.js");
    if (!CharacterPilot.enabled || !activeCombat()?.started) return;
    const mine = isActorsTurn(attacker);
    if (mine && CharacterPilot.atManeuverLimit(attacker)) return;
    if (attacker.isOwner) await CharacterPilot.grantManeuver(attacker, { withinLimit: mine });
    else await applyToTargetActor(attacker, { type: "grant-maneuver", withinLimit: mine });
    await postLines([t("Done.hunter", { name: nameOf(attacker) })], { speaker: speakerOf(attacker), icon: "fa-solid fa-paw" });
  }

  /* -------------------------------------------- */
  /*  Cards with a button                         */
  /* -------------------------------------------- */

  /** Healing Trance (Improved), once the trance healed wounds. */
  static tranceRow(actor) {
    if (!this.enabled || !has(actor, improved("Healing Trance"))) return null;
    if (!actor.items.some((item) => item.type === "criticalinjury")) return null;
    return { reaction: "tu-trance", actorUuid: actor.uuid, label: t("Card.trance", { name: nameOf(actor) }) };
  }

  /** Sound Investments, on the new session's card. */
  static sessionRows(session) {
    if (!this.enabled) return [];
    return game.actors
      .filter((actor) => actor.type === "character" && has(actor, "Sound Investments") && actor.flags?.starwarsffg?.soundInvestments !== session)
      .map((actor) => ({ reaction: "tu-invest", actorUuid: actor.uuid, label: t("Card.invest", { name: actor.name, money: CurrencyManager.format(100 * talentRanks(actor, "Sound Investments")) }) }));
  }

  /** @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async react(row, actor) {
    if (row.reaction === "tu-trance") return this._healInTrance(actor);
    if (row.reaction === "tu-invest") return this._invest(actor);
    return false;
  }

  static async _healInTrance(actor) {
    const crits = actor.items.filter((item) => item.type === "criticalinjury");
    if (!crits.length) return false;
    const picked = crits.length > 1 ? await askChoices({ title: improved("Healing Trance"), hint: t("Ask.trance"), one: true, choices: crits.map((item, index) => ({ value: item.id, label: item.name, checked: !index })) }) : { values: [crits[0].id] };
    const crit = crits.find((item) => item.id === picked?.values?.[0]);
    if (!crit) return false;
    await rollTalentCheck(actor, {
      key: "tu-trance",
      talent: improved("Healing Trance"),
      skills: ["Resilience"],
      difficulty: nat(crit.system?.severity?.value ?? crit.system?.severity) || 1,
      data: { done: true },
      pilot: { spendAction: async () => {} },
      outcome: { type: "healingTrance", data: { actorUuid: actor.uuid, critId: crit.id } },
    });
    return [];
  }

  static async _invest(actor) {
    const ranks = talentRanks(actor, "Sound Investments");
    const base = 100 * ranks;
    const session = DestinySession.state().session ?? "first";
    if (actor.flags?.starwarsffg?.soundInvestments === session) return false;
    let invest = false;
    if (has(actor, improved("Sound Investments"))) {
      const picked = await askChoices({ title: "Sound Investments", hint: t("Ask.invest", { money: CurrencyManager.format(base) }), one: true, choices: [{ value: "keep", label: t("Ask.investKeep"), checked: true }, { value: "invest", label: t("Ask.investRisk", { count: Math.max(0, 5 - ranks) }) }] });
      if (!picked?.values?.length) return false;
      invest = picked.values[0] === "invest";
    }
    const stamp = () => actor.setFlag("starwarsffg", "soundInvestments", session);
    if (!invest) {
      await CurrencyManager.add(actor, base);
      await stamp();
      return [t("Done.invest", { name: actor.name, money: CurrencyManager.format(base) })];
    }
    await rollTalentCheck(actor, {
      key: "tu-invest",
      talent: improved("Sound Investments"),
      skills: ["Knowledge (Science)", "Science", "Knowledge (Society)", "Society"],
      difficulty: Math.max(0, 5 - ranks),
      data: { done: true },
      pilot: { spendAction: async () => {} },
      after: stamp,
      outcome: { type: "soundInvestments", data: { actorUuid: actor.uuid, base } },
    });
    return [];
  }

  /* -------------------------------------------- */
  /*  Derived data                                */
  /* -------------------------------------------- */

  /**
   * Defensive Training: Defensive equal to its ranks on an equipped Melee or Brawl weapon. Left alone when the talent's own
   * copy carries a melee defence modifier already.
   */
  static applyDerived(actor) {
    if (!this.enabled) return;
    const ranks = talentRanks(actor, "Defensive Training");
    const defence = actor.system?.stats?.defence;
    if (!ranks || !defence || !equippedWeapons(actor, MELEE).length || this._carries(actor, "Defensive Training", /defence|defense/i)) return;
    defence.melee = nat(defence.melee) + ranks;
  }

  /** Whether the actor's own copies of a talent hold a modifier whose stat matches. */
  static _carries(actor, talent, pattern) {
    const wanted = normalize(talent);
    const holds = (attributes) => Object.values(attributes ?? {}).some((attr) => pattern.test(`${attr?.modtype ?? ""} ${attr?.mod ?? ""}`) && Number(attr?.value) !== 0);
    for (const item of actor.items ?? []) {
      if (item.type === "talent" && normalize(item.name) === wanted && holds(item.system?.attributes)) return true;
      if (item.type === "specialization") for (const entry of Object.values(item.system?.talents ?? {})) if (entry?.islearned && normalize(entry.name) === wanted && holds(entry.attributes)) return true;
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  Tinkerer                                    */
  /* -------------------------------------------- */

  /** The items on an actor that its Tinkerer gave a hard point. */
  static tinkered(actor) {
    return (actor?.items ?? []).filter((item) => item.flags?.starwarsffg?.tinkerer);
  }

  /** @returns {boolean} whether an actor's Tinkerer can still give an item of its own a hard point */
  static canTinker(actor, item) {
    if (!this.enabled || !["weapon", "armour"].includes(item?.type) || !item.isOwner || item.parent?.uuid !== actor?.uuid || item.flags?.starwarsffg?.tinkerer) return false;
    return this.tinkered(actor).length < talentRanks(actor, "Tinkerer");
  }

  static async tinker(item) {
    const actor = item.parent;
    if (!this.canTinker(actor, item)) return;
    if ((Number(item.system?.quantity?.value) || 1) > 1) return ui.notifications.warn(game.i18n.format("SWFFG.Ingenuity.Stack", { item: item.name }));
    const points = Math.trunc(Number(item.system?.hardpoints?.value)) || 0;
    await item.update({ "system.hardpoints.value": points + 1, "flags.starwarsffg.tinkerer": { by: actor.id, name: actor.name } });
    return postLines([t("Done.tinkered", { name: actor.name, item: item.name, left: talentRanks(actor, "Tinkerer") - this.tinkered(actor).length })], { speaker: speakerOf(actor), icon: "fa-solid fa-screwdriver-wrench" });
  }

  static async untinker(item) {
    if (!item?.isOwner || !item.flags?.starwarsffg?.tinkerer) return;
    const points = Math.trunc(Number(item.system?.hardpoints?.value)) || 0;
    await item.update({ "system.hardpoints.value": Math.max(0, points - 1) });
    await item.unsetFlag("starwarsffg", "tinkerer");
  }

  /** The item sheet's header menu. */
  static headerControls(sheet) {
    const item = sheet?.item ?? sheet?.document;
    if (!sheet?.isEditable) return [];
    if (this.canTinker(item?.actor, item)) return [{ action: "ffgTinkerer", icon: "fa-solid fa-screwdriver-wrench", label: "SWFFG.TalentUpgrades.Control.Tinker", onClick: () => this.tinker(item) }];
    if (this.enabled && item?.flags?.starwarsffg?.tinkerer) return [{ action: "ffgTinkerer", icon: "fa-solid fa-rotate-left", label: "SWFFG.TalentUpgrades.Control.Untinker", onClick: () => this.untinker(item) }];
    return [];
  }

  /* -------------------------------------------- */
  /*  Vehicles                                    */
  /* -------------------------------------------- */

  /**
   * Allied vehicles within close range that share a maneuver of the pilot's: Corellian Slip (Evasive Maneuvers, Vigilance)
   * and Form On Me (Gain the Advantage, Leadership).
   * @returns {Promise<Token[]>}
   */
  static async wingmen(vehicle, talent, skill) {
    if (!this.enabled) return [];
    const pilot = vehiclePilots(vehicle).find((actor) => has(actor, talent));
    const own = pilot ? tokenOf(vehicle) : null;
    const max = pilot ? rankOf(pilot, skill) : 0;
    if (!own || !max) return [];
    // planetary close range has no band of its own on a personal scene: the GM sees every allied vehicle there
    const allies = (canvas?.tokens?.placeables ?? []).filter((token) => token !== own && token.actor?.type === "vehicle" && token.document.disposition === own.document.disposition);
    if (!allies.length) return [];
    return (await this._pick(talent, t("Ask.wingmen", { max }), allies, max)) ?? [];
  }

  /** Sweet Ride: one vehicle of silhouette 2 or less gets 3 more on both thresholds. */
  static async _sweetRide(actor, say) {
    const current = actor.flags?.starwarsffg?.sweetRide ?? null;
    const vehicles = game.actors.filter((vehicle) => vehicle.type === "vehicle" && vehicle.isOwner && nat(vehicle.system?.stats?.silhouette?.value) <= 2);
    if (!vehicles.length) return ui.notifications.warn(t("Errors.NoRide"));
    const picked = await askChoices({ title: "Sweet Ride", hint: t("Ask.sweetRide"), one: true, choices: [...vehicles.map((vehicle) => ({ value: vehicle.uuid, label: vehicle.name, checked: vehicle.uuid === current })), { value: "none", label: t("Ask.sweetRideNone"), checked: !current }] });
    const uuid = picked?.values?.[0];
    if (!uuid || uuid === current || (uuid === "none" && !current)) return;
    const old = current ? await fromUuid(current).catch(() => null) : null;
    const effect = old?.isOwner ? old.effects.find((entry) => entry.flags?.starwarsffg?.sweetRide === actor.uuid) : null;
    if (effect) await effect.delete();
    if (uuid === "none") return actor.unsetFlag("starwarsffg", "sweetRide");
    const vehicle = await fromUuid(uuid);
    await vehicle.createEmbeddedDocuments("ActiveEffect", [{ name: `Sweet Ride (${actor.name})`, img: UP, changes: ["hullTrauma", "systemStrain"].map((track) => change(`system.stats.${track}.max`, 3)), transfer: false, flags: { starwarsffg: { sweetRide: actor.uuid } } }]);
    await actor.setFlag("starwarsffg", "sweetRide", uuid);
    return say(t("Done.sweetRide", { name: nameOf(actor), vehicle: vehicle.name }), "fa-solid fa-car-side");
  }

  /** Wily Rider: a ridden animal is attacked as one silhouette smaller. */
  static wily(token) {
    if (!this.enabled || !token?.actor?.flags?.starwarsffg?.config?.enableMount) return 0;
    return tokensNear(token, { side: "ally", band: "engaged" }).some((near) => has(near.actor, "Wily Rider")) ? 1 : 0;
  }

  /** Crash Through: what the other vehicle's Critical Hit gets from this one's armor. */
  static crashThrough(vehicle) {
    if (!this.enabled || !vehicle || !vehiclePilots(vehicle).some((pilot) => has(pilot, "Crash Through"))) return 0;
    return 10 * nat(vehicle.system?.stats?.armour?.value);
  }

  /* -------------------------------------------- */
  /*  Grapple                                     */
  /* -------------------------------------------- */

  /** Where a token stood beside a grappler, before it moved. */
  static _held = new Map();

  static _grapplers(document) {
    const token = document.object;
    if (!token || !document.actor) return [];
    return tokensNear(token, { side: "enemy", band: "engaged" }).filter((near) => marker(near.actor, UMARK.grapple));
  }

  static async _onMoved(document) {
    const before = this._held.get(document.uuid) ?? [];
    this._held.delete(document.uuid);
    const broken = before.filter((near) => {
      try {
        return RangeBands.measure(near, document.object)?.band !== "engaged";
      } catch (err) {
        return false;
      }
    });
    if (broken.length) await postLines([t("Done.grappleLeft", { name: document.name, grappler: broken.map((token) => token.name).join(", ") })], { speaker: ChatMessage.getSpeaker({ token: document }), icon: "fa-solid fa-hands" });
  }

  static register() {
    CheckOutcome.define("healingTrance", async ({ actorUuid, critId }, { ffg }) => {
      const actor = await fromUuid(actorUuid);
      const crit = actor?.items.get(critId);
      if (!crit) return;
      if (nat(ffg.success)) await applyToTargetActor(actor, { type: "heal-crit", itemIds: [critId] });
      await postLines([t(nat(ffg.success) ? "Done.trance" : "Done.tranceFailed", { name: nameOf(actor), crit: crit.name })], { speaker: speakerOf(actor), icon: "fa-solid fa-bed-pulse" });
    });
    CheckOutcome.define("soundInvestments", async ({ actorUuid, base }, { ffg }) => {
      const actor = await fromUuid(actorUuid);
      if (!actor) return;
      const triumph = nat(ffg.triumph) > 0;
      const success = nat(ffg.success) * (triumph ? 2 : 1);
      const total = success ? base + 100 + Math.round((base * (success - 1)) / 10) : Math.round(base * (triumph ? 0.75 : 0.5));
      await CurrencyManager.add(actor, total);
      await postLines([t(success ? "Done.investWon" : "Done.investLost", { name: actor.name, money: CurrencyManager.format(total) })], { speaker: speakerOf(actor), icon: "fa-solid fa-chart-line" });
    });
    if (CONFIG.queries) {
      CONFIG.queries[FLIP_QUERY] = async ({ actorUuid, count } = {}, { user } = {}) => {
        const actor = await fromUuid(actorUuid);
        if (!actor?.testUserPermission?.(user, "OWNER") || !["Fortune Favors the Bold", "Will of the Force", "Inner Peace"].some((name) => has(actor, name))) throw new Error("Not allowed");
        const wanted = Math.clamp(Math.trunc(Number(count)) || 1, 1, Math.max(1, talentRanks(actor, "Inner Peace")));
        const empty = DestinySession.emptyReason("dark", wanted);
        if (empty) throw new Error(empty);
        return DestinySession.spend("dark", wanted);
      };
    }
    if (!this.enabled) return;
    const quietly = (work) => Promise.resolve(work).catch((err) => CONFIG.logger?.warn?.("Grapple failed", err));
    Hooks.on("preUpdateToken", (document, changes, _options, userId) => {
      if (userId !== game.user.id || !("x" in changes || "y" in changes) || !activeCombat()?.started) return;
      const held = this._grapplers(document);
      if (held.length) this._held.set(document.uuid, held);
    });
    Hooks.on("updateToken", (document, changes, _options, userId) => {
      if (userId === game.user.id && this._held.has(document.uuid) && ("x" in changes || "y" in changes)) quietly(this._onMoved(document));
    });
  }
}

export { isDroid };
