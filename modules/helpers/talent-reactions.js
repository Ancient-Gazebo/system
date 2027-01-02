/**
 * Talent Automation, tier D of the compendium survey (same toggle as helpers/talent-automation.js): reactions
 * to someone else's roll, initiative, recovery and vehicle talents.
 *
 * Defender reactions:
 *   Personal Body Guard   Pilot, once per encounter: Body Guard on an ally within short range, out of turn.
 *   Unnatural Reflexes    Pilot, once per round, a Destiny Point: the next combat check at the character has its
 *                         difficulty upgraded per Vigilance rank (used up by that check).
 *   Test of Mettle        Pilot, once per encounter, a Destiny Point: the next combat check at the character succeeds
 *                         with at least one success (written into the stored roll); the character's next melee check at
 *                         that foe this encounter adds a triumph.
 *   Heroic Resilience / Stronger Than Flesh (Supreme) / Hold Together   Apply Damage tick boxes (a Destiny Point each).
 *   Barrel Roll           an Apply Damage tick box for a vehicle of silhouette 3 or less: 3 system strain take the pilot's
 *                         Piloting ranks off one hit (Improved: every hit), once per attack.
 *   Unyielding, Hit The Deck   also Pilot entries; asked for on a hit by helpers/block-prompt.js.
 *   Stronger Than Flesh, Savage Response, Return Fire!   crit card buttons (helpers/talent-attacks.js draws them).
 *   Mind Bleed, Martyrdom, Return Fire! on an incapacitation   a reactions card posted after Apply Damage. Martyrdom is a
 *                         Pilot entry too: the GM may allow it for a soaked hit, or an injury from something else.
 *   Don't Shoot The Messenger   on the same card, for a hit that was soaked as well: 3 strain adds a despair (without its
 *                         failure) to the attack's roll, once per encounter.
 *   Lateral Thinking      a Talent Reroll entry for the defender (helpers/talent-rerolls.js).
 * Spend Results, from an enemy's roll: Block (Improved) / Deflect (Improved) (an attack on the character, hit or miss: 3 threat, 2
 *   with Supreme, or a despair; Block hits back with a melee weapon or unarmed, Deflect sends the shot at a foe within medium
 *   range), Overbalance, Unarmed Block (Improved), Rebuke, Side Step (Improved), Twisted
 *   Words, Respond In Kind.
 * Initiative (combat-ffg.js): Know the Enemy / Hyperspace Assault (helpers/talent-automation.js lists the skills), Get
 *   The Drop, On The Lookout, Ready for Anything (+ Improved).
 * Recovery: Hard-Boiled (helpers/strain-recovery.js), Iron Soul (the end of an encounter), Lighten the Mood (Pilot),
 *   Knowledgeable Healing (helpers/medicine.js).
 * Vehicles (the Vehicle Pilot's Pilot Talents section): Full Throttle (+ Improved, Supreme), Push the Specs, Koiogran
 *   Turn, Mustafar Special, Fire Control, Offensive Driving; High-G Training when the Vehicle Pilot charges system
 *   strain; Tricky Target and Fire Control in the ship weapons' silhouette difficulty (helpers/attack-modifiers.js).
 */
import DestinySession from "./destiny-session.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import { MARK, askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, skillKind, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { TMARK, askAmounts, charOf, encounterCounter, mark, rankOf, recover, rollTalentCheck, skillChanges } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { activeCombat } from "./combat-turns.js";
import { MARKER, VEHICLE_STATUS, crewActors, findStatusEffect, strainTrack } from "./status-effects.js";
import { pilotSkillKey } from "./crew.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { countsAsCybernetic } from "../config/ffg-cosmetic-cybernetics.js";
import { escapeHTML } from "./html.js";
import CharacteristicAbilities from "./characteristic-abilities.js";
import PcAbilities from "./pc-abilities.js";
import TalentMystic from "./talent-mystic.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentMisc from "./talent-misc.js";
import TalentVeterans from "./talent-veterans.js";
import TalentUpgrades, { involuntaryStrain } from "./talent-upgrades.js";
import Traits from "./traits.js";
import GearRules from "./gear-rules.js";
import Substances from "./substances.js";
import { resolveHitDamage, scaleProfile } from "./apply-damage.js";
import { shownStat } from "./shown-stat.js";
import { hasFixedDamage } from "./weapon-qualities.js";
import HitTalents, { DECK, UNYIELDING } from "./hit-talents.js";

const { DialogV2 } = foundry.applications.api;
const UNARMED_IMPROVED = ["Unarmed Block (Improved)", "Unarmed Parry (Improved)"];
const REWRITE_QUERY = "starwarsffg.talentRollRewrite";
const CARD_FLAG = "talentReactions";
const MESSENGER = "Don't Shoot The Messenger";
const BARREL = "Barrel Roll";
const BARREL_STRAIN = 3;
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const MELEE = ["melee", "brawl", "lightsaber"];
const RANGED = ["rangedlight", "rangedheavy"];

export const RMARK = Object.freeze({
  unnaturalReflexes: "talent-unnatural-reflexes",
  testOfMettle: "talent-test-of-mettle",
  testOfMettleTriumph: "talent-test-of-mettle-triumph",
  respondInKind: "talent-respond-in-kind",
  getTheDrop: "talent-get-the-drop",
  onTheLookout: "talent-on-the-lookout",
  lightenTheMood: "talent-lighten-the-mood",
  fullThrottle: "talent-full-throttle",
  pushTheSpecs: "talent-push-the-specs",
  fireControl: "talent-fire-control",
  offensiveDriving: "talent-offensive-driving",
});

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentReactions.${key}`, data) : game.i18n.localize(`SWFFG.TalentReactions.${key}`));

function ffgOf(message) {
  return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object")?.ffg ?? null;
}

/** Equipped weapons of an actor using one of the skills. */
export function equippedWeapons(actor, skills) {
  return (actor?.items ?? []).filter((item) => item.type === "weapon" && item.system?.equippable?.equipped !== false && skills.includes(normalize(item.system?.skill?.value ?? item.system?.skill)));
}

/** The unarmed profile, for a talent that may be used with bare hands. */
function unarmed(actor) {
  return { id: "unarmed", type: "weapon", name: t("Unarmed"), flags: {}, system: { damage: { value: charOf(actor, "Brawn") } } };
}

/** Whether an actor is past a threshold. */
export function incapacitated(actor) {
  const stats = actor?.system?.stats ?? {};
  const over = (track) => Number(stats[track]?.max) > 0 && Number(stats[track]?.value) > Number(stats[track]?.max);
  return over("wounds") || over("strain");
}

/** A vehicle's crew member in the Pilot role, else any crew member with the talent. */
export function vehiclePilots(vehicle) {
  const crew = Array.isArray(vehicle?.flags?.starwarsffg?.crew) ? vehicle.flags.starwarsffg.crew : [];
  // a role that flies with the vehicle's handling, whatever the world named it ("Driver / Pilot", "Space
  // Pilot") - as the Vehicle Pilot reads it; only an exact "Pilot" used to count
  const roles = game.settings.get("starwarsffg", "arrayCrewRoles") ?? [];
  const pilots = crew.filter((member) => roles.find((role) => role.role_name === member?.role)?.use_handling || /pilot|driv/i.test(String(member?.role ?? "")));
  return [...new Set(pilots.map((member) => game.actors.get(member.actor_id)).filter(Boolean))];
}

/** The crew of a vehicle with a talent (the pilot first). */
function crewWith(vehicle, talent) {
  const pilots = vehiclePilots(vehicle);
  const all = [...pilots, ...crewActors(vehicle).filter((actor) => !pilots.includes(actor))];
  return all.filter((actor) => talentRanks(actor, talent) > 0);
}

/**
 * One hit from a weapon: its base damage, soaked by the foe, less the weapon's Pierce / Breach - with the
 * same scale rules as Apply Damage (a vehicle's armour, ship weapons against people).
 * @param {number} [extra]  damage talents add to it
 * @returns {Promise<{damage: number, applied: number, pierce: number}>}
 */
export async function hitWith(weapon, foe, extra = 0) {
  // with the special ammo loaded in it (integrations/special-ammo.js)
  const shot = game.ffg?.SpecialAmmo?.fired(weapon) ?? weapon;
  return hitFor(shownStat(shot?.system?.damage) + extra, { type: weapon?.type, name: weapon?.name, flags: shot?.flags, system: { doNotSubmit: shot === weapon ? summarizedQualities(weapon) : shot.system.doNotSubmit } }, foe);
}

/** One hit for a given damage, with the qualities of a weapon as a chat card carries them. As {@link hitWith}. */
async function hitFor(damage, itemData, foe) {
  const isVehicle = foe?.type === "vehicle";
  const profile = scaleProfile(itemData, isVehicle);
  const soak = Number(isVehicle ? foe?.system?.stats?.armour?.value : foe?.system?.stats?.soak?.value) || 0;
  const { applied } = resolveHitDamage(damage, soak, profile.autoPierce, profile);
  const path = isVehicle ? "system.stats.hullTrauma.value" : "system.stats.wounds.value";
  if (applied > 0) await applyToTargetActor(foe, { type: "damage", path, delta: applied });
  return { damage, applied, pierce: profile.autoPierce };
}

/** A weapon's qualities summed with its attachments' (what its chat card carries as doNotSubmit). */
function summarizedQualities(weapon) {
  const system = weapon?.system ?? {};
  const lists = {};
  if (system.itemmodifier) lists.itemmodifier = system.itemmodifier;
  if (system.itemattachment) lists.itemattachment = system.itemattachment;
  try {
    return weapon.sheet._getSummarizedQualities({ data: lists }).data.doNotSubmit ?? {};
  } catch (err) {
    CONFIG.logger?.warn?.("Talent hit: could not read the weapon's qualities", err);
    return {};
  }
}

/** Pick one weapon of a list (none asked when there is one). */
export async function pickWeapon(title, weapons, asker = null) {
  if (weapons.length <= 1) return weapons[0] ?? null;
  if (asker?.active && asker.id !== game.user.id) {
    const picked = await askChoices({ title, hint: t("Ask.Weapon"), choices: weapons.map((item, index) => ({ value: item.id, label: item.name, checked: !index })), one: true, asker });
    return weapons.find((item) => picked?.values?.includes(item.id)) ?? null;
  }
  const id = await DialogV2.prompt({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content: `<div class="form-group"><label>${escapeHTML(t("Ask.Weapon"))}</label><select name="weapon">${weapons.map((item) => `<option value="${item.id}">${escapeHTML(item.name)}</option>`).join("")}</select></div>`,
    ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.weapon.value },
    rejectClose: false,
  });
  return weapons.find((item) => item.id === id) ?? null;
}

/**
 * Change a stored roll's result: here when the user owns the card, else through the active GM.
 * @param {ChatMessage} message
 * @param {"testOfMettle"|"agilityMiss"|"messenger"} op
 * @returns {Promise<boolean>} false when the card holds no roll to change
 */
export async function rewriteRoll(message, op, actorUuid) {
  if (message.isOwner) return TalentReactions._rewriteLocal(message, op);
  const gm = game.users.activeGM;
  if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
  return gm.query(REWRITE_QUERY, { messageId: message.id, op, actorUuid }, { timeout: 10000 });
}

/**
 * A card of answers, each a button its row's actor may press once. Rows of one `group` are alternatives.
 * @param {{reaction: string, actorUuid: string, label: string, group?: string}[]} rows
 * @param {{speaker: object, sourceMessageId?: ?string, attackerUuid?: ?string, wounds?: number, pool?: string, intro?: string}} context
 */
export async function postReactions(rows, { speaker, sourceMessageId = null, attackerUuid = null, wounds = 0, pool = "wounds", intro = "" }) {
  if (!rows.length) return null;
  const content = `<div class="ffg-spend-card ffg-talent-reactions">${intro ? `<div class="ffg-spend-card-auto">${escapeHTML(intro)}</div>` : ""}${rows
    .map((row, index) => `<button type="button" class="ffg-talent-reaction" data-index="${index}"><i class="fa-solid fa-reply"></i> ${escapeHTML(row.label)}</button>`)
    .join("")}</div>`;
  return ChatMessage.create({ speaker, content, flags: { starwarsffg: { [CARD_FLAG]: { sourceMessageId, attackerUuid, wounds, pool, rows, done: [] } } } });
}

export default class TalentReactions {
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
    const entry = (key, talent, icon, extra = {}) => out.push({ key: `tr-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    if (has("Personal Body Guard") && PcAbilities.bodyGuardRanks(actor) > 0) entry("personalBodyGuard", "Personal Body Guard", "fa-solid fa-user-shield", { used: used("Personal Body Guard", "encounter") });
    if (has("Unnatural Reflexes")) entry("unnaturalReflexes", "Unnatural Reflexes", "fa-solid fa-bolt", { used: used("Unnatural Reflexes", "round"), active: !!marker(actor, RMARK.unnaturalReflexes) });
    if (has("Test of Mettle")) entry("testOfMettle", "Test of Mettle", "fa-solid fa-hand-fist", { used: used("Test of Mettle", "encounter"), active: !!marker(actor, RMARK.testOfMettle) });
    if (has(UNYIELDING)) entry("unyielding", UNYIELDING, "fa-solid fa-person-running");
    if (has(DECK)) entry("hitTheDeck", DECK, "fa-solid fa-person-falling-burst");
    if (has("Martyrdom")) entry("martyrdom", "Martyrdom", "fa-solid fa-heart-crack");
    if (has("Lighten the Mood")) entry("lightenTheMood", "Lighten the Mood", "fa-solid fa-face-laugh-beam");
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const key = String(fullKey).replace(/^tr-/, "");
    const speaker = ChatMessage.getSpeaker({ actor });
    switch (key) {
      case "personalBodyGuard": {
        if (!(await mayUse(actor, "Personal Body Guard", "encounter"))) return;
        const own = tokenOf(actor);
        // a person to stand in front of: never a vehicle token
        const allies = own ? tokensNear(own, { side: "ally", band: "short" }).filter((token) => token.actor && token.actor.type !== "vehicle") : [];
        if (!allies.length) return ui.notifications.warn(t("Errors.NoAlly"));
        const max = PcAbilities.bodyGuardRanks(actor);
        const picked = await askChoices({
          title: "Personal Body Guard",
          hint: t("Ask.PersonalBodyGuard"),
          choices: allies.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index === 0 })),
          max: 1,
          extra: `<div class="form-group"><label>${escapeHTML(game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max }))}</label><input type="number" name="count" min="1" max="${max}" value="${max}" /></div>`,
        });
        const ally = picked?.values?.length ? allies.find((token) => token.document.uuid === picked.values[0]) : null;
        const count = Math.clamp(Math.trunc(Number(picked?.form?.count) || 0), 0, max);
        if (!ally || !count) return;
        const track = await chargeStrain(actor, count);
        const takes = await TalentUpgrades.takesAttacks(actor, ally);
        const guard = PcAbilities.guardMarker(actor, ally.actor, count);
        await mark(ally.actor, { ...guard, flags: { ...guard.flags, ...takes.flags } });
        await stampUse(actor, "Personal Body Guard", "encounter");
        return postLines([game.i18n.format(track === "wounds" ? "SWFFG.TalentCombat.Done.BodyGuardWounds" : "SWFFG.TalentCombat.Done.BodyGuard", { name: actor.name, ally: ally.name, count }), ...takes.lines], { speaker, icon: "fa-solid fa-user-shield" });
      }
      case "unnaturalReflexes": {
        if (!(await mayUse(actor, "Unnatural Reflexes", "round"))) return;
        const count = rankOf(actor, "Vigilance");
        if (!count) return ui.notifications.warn(t("Errors.NoVigilance"));
        const paid = await payDestiny(actor);
        await mark(actor, { key: RMARK.unnaturalReflexes, name: t("Marker.UnnaturalReflexes", { count }), img: "icons/svg/lightning.svg", flags: { incomingUpgrades: count }, life: { thisRound: true } });
        await stampUse(actor, "Unnatural Reflexes", "round");
        return postLines([t("Done.UnnaturalReflexes", { name: actor.name, count }), DestinySession.spentText(paid.side, paid.pool)], { speaker, icon: "fa-solid fa-bolt" });
      }
      case "testOfMettle": {
        if (!(await mayUse(actor, "Test of Mettle", "encounter"))) return;
        const paid = await payDestiny(actor);
        await mark(actor, { key: RMARK.testOfMettle, name: t("Marker.TestOfMettle"), img: "icons/svg/combat.svg", life: { encounter: true } });
        await stampUse(actor, "Test of Mettle", "encounter");
        return postLines([t("Done.TestOfMettle", { name: actor.name }), DestinySession.spentText(paid.side, paid.pool)], { speaker, icon: "fa-solid fa-hand-fist" });
      }
      case "unyielding":
        return HitTalents.unyielding(actor);
      case "hitTheDeck":
        return HitTalents.askTheDeck(actor);
      case "martyrdom": {
        const line = await this._martyrdom(actor);
        return line ? postLines([line], { speaker, icon: "fa-solid fa-heart-crack" }) : null;
      }
      case "lightenTheMood":
        return rollTalentCheck(actor, { key: fullKey, talent: "Lighten the Mood", skills: ["Charm"], difficulty: 2, pilot: {} });
    }
    return null;
  }

  static handles(key) {
    return String(key ?? "").startsWith("tr-");
  }

  /**
   * Martyrdom (reSpecialized): 3 strain, and every ally within medium range upgrades the ability of their next check.
   * @returns {Promise<?string>} the line for the chat, or null when there was nobody to help (nothing is paid)
   */
  static async _martyrdom(actor) {
    const own = tokenOf(actor);
    const allies = own ? tokensNear(own, { side: "ally", band: "medium" }).filter((token) => token.actor.type !== "vehicle") : [];
    if (!allies.length) {
      ui.notifications.warn(t("Errors.NoAllyMedium"));
      return null;
    }
    const track = await chargeStrain(actor, 3);
    for (const token of allies) await applyToTargetActor(token.actor, { type: "next-check", kind: "upgradeAbility", amount: 1 });
    return t(track === "wounds" ? "Done.MartyrdomWounds" : "Done.Martyrdom", { name: actor.name, allies: allies.map((token) => token.name).join(", ") });
  }

  /** A successful check's Apply button (Lighten the Mood, Full Throttle, Push the Specs, Mustafar Special). */
  static async apply(message, actor, flag, ffg) {
    const key = String(flag.key).replace(/^tr-/, "");
    const success = Math.max(0, Number(ffg.success) || 0);
    const advantage = Math.max(0, Number(ffg.advantage) || 0);
    const triumph = Math.max(0, Number(ffg.triumph) || 0);
    const vehicle = flag.vehicleUuid ? await fromUuid(flag.vehicleUuid).catch(() => null) : null;
    switch (key) {
      case "lightenTheMood": {
        const own = tokenOf(actor);
        const allies = own ? tokensNear(own, { side: "ally", band: "extreme" }) : [];
        const rows = charOf(actor, "Presence");
        const amounts = await askAmounts({ title: "Lighten the Mood", hint: t("Ask.LightenTheMood", { count: rows, extra: Math.floor(advantage / 2) }), tokens: allies, rows, extra: Math.floor(advantage / 2) });
        if (!amounts?.size) return null;
        const lines = [];
        // the recovery at the end of this encounter: rolled during a combat, the successes wait past the counter's move
        const recoveryEncounter = encounterCounter() + (activeCombat()?.started ? 1 : 0);
        for (const token of allies) {
          const count = amounts.get(token.document.uuid);
          if (!count) continue;
          const only = ["cool", "discipline", "survival"];
          await mark(token.actor, { key: RMARK.lightenTheMood, name: t("Marker.LightenTheMood", { count }), img: "icons/svg/sun.svg", changes: skillChanges(token.actor, "success", count, only), flags: { talentEncounter: recoveryEncounter }, life: { once: true } });
          lines.push(t("Done.LightenTheMood", { name: token.name, count }));
        }
        // the check is the character's own recovery this encounter
        try {
          const { default: EncounterRecovery } = await import("./encounter-recovery.js");
          if (actor.isOwner) await actor.update(EncounterRecovery.markUpdate("strain"));
        } catch (err) {
          CONFIG.logger?.warn?.("Lighten the Mood: could not record the recovery", err);
        }
        if (triumph) lines.push(t("Done.LightenTheMoodTriumph"));
        return { lines };
      }
      case "fullThrottle":
      case "pushTheSpecs": {
        if (!vehicle) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        const throttle = key === "fullThrottle";
        const amount = throttle && talentRanks(actor, "Full Throttle (Supreme)") > 0 ? 2 : 1;
        const rounds = Math.max(1, charOf(actor, throttle ? "Cunning" : "Intellect"));
        await mark(vehicle, { key: throttle ? RMARK.fullThrottle : RMARK.pushTheSpecs, name: t(throttle ? "Marker.FullThrottle" : "Marker.PushTheSpecs", { count: amount }), img: "icons/svg/wingfoot.svg", changes: [{ key: "system.stats.speed.max", type: AE_TYPES.ADD, value: String(amount) }], life: { rounds } });
        return { lines: [t("Done.TopSpeed", { vehicle: vehicle.name, count: amount, rounds })] };
      }
      case "mustafarSpecial": {
        const target = flag.targetUuid ? await fromUuid(flag.targetUuid).catch(() => null) : null;
        if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
        const strain = charOf(actor, "Cunning") + success;
        const hit = [target];
        const extra = Math.floor(advantage / 2);
        const own = vehicle ? tokenOf(vehicle) : null;
        if (extra > 0 && own) {
          const others = tokensNear(own, { side: "enemy", band: "short" }).filter((token) => token.actor?.type === "vehicle" && token.document.uuid !== target.uuid);
          if (others.length) {
            const picked = await askChoices({ title: "Mustafar Special", hint: t("Ask.MoreCraft", { count: extra }), choices: others.map((token) => ({ value: token.document.uuid, label: token.name })), max: extra });
            hit.push(...others.filter((token) => picked?.values?.includes(token.document.uuid)));
          }
        }
        for (const token of hit) await applyToTargetActor(token.actor, { type: "damage", path: "system.stats.systemStrain.value", delta: strain });
        return { lines: [t("Done.Mustafar", { names: hit.map((token) => token.name).join(", "), count: strain })] };
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Around a check                              */
  /* -------------------------------------------- */

  /** Unnatural Reflexes and Test of Mettle on the targets; Test of Mettle's triumph; Respond In Kind. */
  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !actor) return;
    if (weapon) {
      for (const target of targets) {
        const reflexes = marker(target.actor, RMARK.unnaturalReflexes);
        if (reflexes) {
          out.consumeTargets.push({ actorUuid: target.actor.uuid, key: RMARK.unnaturalReflexes });
          out.lines.push(t("Lines.UnnaturalReflexes", { name: target.name, count: Number(reflexes.flags.starwarsffg.incomingUpgrades) || 0 }));
        }
        if (marker(target.actor, RMARK.testOfMettle) && !out.testOfMettle) {
          out.testOfMettle = { actorUuid: target.actor.uuid, name: target.name };
          out.consumeTargets.push({ actorUuid: target.actor.uuid, key: RMARK.testOfMettle });
          out.lines.push(t("Lines.TestOfMettle", { name: target.name }));
        }
      }
      const earned = marker(actor, RMARK.testOfMettleTriumph);
      if (earned && MELEE.includes(normalize(weapon.system?.skill?.value ?? weapon.system?.skill)) && targets.some((target) => target.actor?.uuid === earned.flags.starwarsffg.against)) {
        out.triumph = (out.triumph ?? 0) + 1;
        out.consumeOwn.push(RMARK.testOfMettleTriumph);
        out.lines.push(t("Lines.TestOfMettleTriumph"));
      }
    }
    if (["charm", "negotiation", "leadership"].includes(skill)) {
      const own = tokenOf(actor);
      for (const target of targets) {
        const effect = marker(target.actor, RMARK.respondInKind);
        if (!effect || (own && effect.flags.starwarsffg.side !== own.document.disposition)) continue;
        out.success = (out.success ?? 0) + 1;
        out.advantage = (out.advantage ?? 0) + 1;
        out.consumeTargets.push({ actorUuid: target.actor.uuid, key: RMARK.respondInKind });
        out.lines.push(t("Lines.RespondInKind", { name: target.name }));
        break;
      }
    }
  }

  /** After the check: Test of Mettle's success written in, and the triumph it earns. */
  static async afterRoll(extras, attacker, message) {
    const lines = [];
    if (extras?.testOfMettle && message) {
      const defender = await fromUuid(extras.testOfMettle.actorUuid).catch(() => null);
      try {
        await rewriteRoll(message, "testOfMettle", extras.testOfMettle.actorUuid);
        lines.push(t("Done.TestOfMettleHit", { name: extras.testOfMettle.name }));
      } catch (err) {
        CONFIG.logger?.warn?.("Test of Mettle: could not change the roll", err);
      }
      if (defender && attacker) await mark(defender, { key: RMARK.testOfMettleTriumph, name: t("Marker.TestOfMettleTriumph", { name: attacker.name }), img: "icons/svg/combat.svg", flags: { against: attacker.uuid }, life: { encounter: true } });
    }
    // Fade Away, bought at the Dodge prompt: the attack missed, so nobody may attack the character until its next turn
    if (extras?.fadeAway?.length && !extras.testOfMettle && !(Number(ffgOf(message)?.success) > 0)) {
      for (const entry of extras.fadeAway) {
        const defender = await fromUuid(entry.actorUuid).catch(() => null);
        if (!defender) continue;
        await mark(defender, { key: MARK.fadeAway, name: "Fade Away", img: "icons/svg/invisible.svg", life: { untilNextTurnStart: true, turnOf: defender.uuid } });
        lines.push(t("Done.FadeAway", { name: entry.name }));
      }
    }
    return lines;
  }

  /** The GM / owner side of {@link rewriteRoll}. */
  static async _rewriteLocal(message, op) {
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) return false;
    const data = JSON.parse(rolls[index]);
    const ffg = data.ffg ?? {};
    const added = [];
    if (op === "messenger") {
      // the despair's own failure is left out
      ffg.despair = (Math.trunc(Number(ffg.despair)) || 0) + 1;
      added.push({ type: "Despair", symbol: "[DE]", value: 1, negative: false, source: "talent", postRoll: true });
    } else if (op === "testOfMettle") {
      const net = (Math.trunc(Number(ffg.success)) || 0) - (Math.trunc(Number(ffg.failure)) || 0);
      if (net >= 1) return true;
      added.push({ type: "Success", symbol: "[SU]", value: 1 - net, negative: false, source: "talent", postRoll: true });
      ffg.success = 1;
      ffg.failure = 0;
    } else if (op === "agilityMiss") {
      // Agility's special ability: the attack misses (helpers/characteristic-abilities.js)
      const net = (Math.trunc(Number(ffg.success)) || 0) - (Math.trunc(Number(ffg.failure)) || 0);
      if (net <= 0) return true;
      added.push({ type: "Failure", symbol: "[FA]", value: net, negative: false, source: "talent", postRoll: true });
      ffg.success = 0;
      ffg.failure = 0;
    } else if (op === "badInfo") {
      // a whole despair, its failure with it (helpers/talent-misc.js)
      const net = (Math.trunc(Number(ffg.success)) || 0) - (Math.trunc(Number(ffg.failure)) || 0) - 1;
      ffg.despair = (Math.trunc(Number(ffg.despair)) || 0) + 1;
      ffg.success = Math.max(0, net);
      ffg.failure = Math.max(0, -net);
      added.push({ type: "Despair", symbol: "[DE]", value: 1, negative: false, source: "talent", postRoll: true });
    } else return false;
    data.ffg = ffg;
    data.addedResults = [...(Array.isArray(data.addedResults) ? data.addedResults : []), ...added];
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls });
    return true;
  }

  /* -------------------------------------------- */
  /*  Spend Results from an enemy's roll          */
  /* -------------------------------------------- */

  static spendOptions(message, { attack, roller, rollerToken, targetActor, history = [] }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const ffg = ffgOf(message) ?? {};
    const skill = normalize(message.flags?.starwarsffg?.check?.skill ?? message.rolls?.[0]?.data?.system?.skill?.value ?? "");
    const placeable = rollerToken?.object ?? null;
    // `by`: the actors whose talent it is, for SpendResults.mayPick
    const add = (by, id, name, costs, automation, data = {}) =>
      out.push({ id: `talent-tr-${id}`, by, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, max: 1, target: "self", automation });
    const negative = (threat) => ({ threat, despair: 1 });

    if (attack && placeable) {
      const engaged = tokensNear(placeable, { side: "enemy", band: "engaged" });
      const short = tokensNear(placeable, { side: "enemy", band: "short" });
      for (const token of engaged) {
        if (talentRanks(token.actor, "Overbalance") > 0) add([token.actor], `overbalance-${token.id}`, "Overbalance", negative(3), { type: "tr-overbalance", from: token.name }, { name: token.name });
        // the same talent under the name it has now, or the one it had
        const unarmed = UNARMED_IMPROVED.find((name) => talentRanks(token.actor, name) > 0);
        if (unarmed && !incapacitated(token.actor)) add([token.actor], `unarmed-block-${token.id}`, "UnarmedBlock", negative(3), { type: "tr-disarm", from: token.name, talent: unarmed }, { name: token.name, talent: unarmed });
      }
      for (const token of short) {
        const coercion = rankOf(token.actor, "Coercion");
        if (talentRanks(token.actor, "Rebuke") > 0 && coercion > 0 && !(TalentUses.enabled && TalentUses.used(token.actor, slug("Rebuke"), "turn") && !history.includes(`talent-tr-rebuke-${token.id}`))) {
          add([token.actor], `rebuke-${token.id}`, "Rebuke", negative(2), { type: "tr-strain", amount: coercion, from: token.name, stamp: token.actor.uuid, talent: "Rebuke" }, { name: token.name, count: coercion });
        }
      }
      // Side Step (Improved): a target that side-stepped hits back with an equipped Ranged (Light / Heavy) weapon
      for (const uuid of message.flags?.starwarsffg?.attack?.targets ?? []) {
        const token = fromUuidSync(uuid, { strict: false });
        const step = marker(token?.actor, TMARK.sideStep);
        if (step?.flags?.starwarsffg?.sideStepImproved && equippedWeapons(token.actor, RANGED).length) add([token.actor], `side-step-${token.id}`, "SideStep", negative(3), { type: "tr-hitBack", actorUuid: token.actor.uuid, from: token.name }, { name: token.name });
      }
    }
    if (attack) {
      // Block (Improved), Deflect (Improved): an attack on the character, blocked or not, hit or miss (table ruling)
      const kind = skillKind(message.rolls?.[0]?.data?.system?.skill?.value ?? skill);
      const talent = kind === "melee" ? "Block" : kind === "ranged" ? "Deflect" : null;
      for (const uuid of talent ? message.flags?.starwarsffg?.attack?.targets ?? [] : []) {
        const token = fromUuidSync(uuid, { strict: false });
        if (!token?.actor || talentRanks(token.actor, `${talent} (Improved)`) <= 0 || incapacitated(token.actor)) continue;
        const cost = (talentRanks(token.actor, `${talent} (Supreme)`) > 0 ? 2 : 3) - (talent === "Deflect" && GearRules.saber(token.actor).reflectStrain ? 1 : 0) + Traits.dearerBlock(TalentAutomation.attacker(message), talent, message.rolls?.[0]?.data);
        add([token.actor], `${talent.toLowerCase()}-${token.id}`, `${talent}Improved`, negative(cost), { type: talent === "Block" ? "tr-blockBack" : "tr-deflectBack", tokenUuid: uuid, from: token.name }, { name: token.name });
      }
      // Barrel Roll (Supreme): the vehicle rolled away from an Auto-fire, Blast or Guided weapon's hit
      const spray = (message.rolls?.[0]?.data?.system?.doNotSubmit?.qualities ?? []).some((quality) => /auto-?\s?fire|\bblast\b|\bguided\b/i.test(quality?.name ?? ""));
      for (const uuid of spray ? message.flags?.starwarsffg?.barrelRoll ?? [] : []) {
        const token = fromUuidSync(uuid, { strict: false });
        const crew = token?.actor ? crewWith(token.actor, `${BARREL} (Supreme)`) : [];
        if (crew.length) add(crew, `barrel-${token.id}`, "BarrelRoll", negative(3), { type: "tr-barrelBack", tokenUuid: uuid, from: token.name }, { name: token.name });
      }
    }
    if (!attack && SOCIAL.includes(skill) && targetActor && (Number(ffg.threat) >= 2 || Number(ffg.despair) >= 1)) {
      const coercion = rankOf(targetActor, "Coercion");
      if (talentRanks(targetActor, "Twisted Words") > 0 && coercion > 0) add([targetActor], "twisted-words", "TwistedWords", negative(2), { type: "tr-twistedWords", actorUuid: targetActor.uuid, amount: coercion }, { name: targetActor.name, count: coercion });
      // Respond In Kind: the target or an ally of it with the talent
      const targetToken = targetActor.getActiveTokens?.()[0] ?? null;
      const responders = targetToken ? [targetToken, ...tokensNear(targetToken, { side: "ally", band: "extreme" })].filter((token) => talentRanks(token.actor, "Respond In Kind") > 0) : talentRanks(targetActor, "Respond In Kind") > 0 ? [{ name: targetActor.name, actor: targetActor, document: { disposition: null } }] : [];
      if (responders.length) add(responders.map((token) => token.actor), "respond-in-kind", "RespondInKind", negative(3), { type: "tr-respondInKind", side: targetToken?.document?.disposition ?? null, from: responders[0].name }, { name: responders[0].name });
    }
    return out;
  }

  static async automate(message, automation, target, roller) {
    const foe = roller;
    if (!foe) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
    switch (automation.type) {
      case "tr-overbalance":
        await mark(foe, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg", life: { untilEndOfNextTurn: true, turnOf: foe.uuid } });
        return { summary: t("Done.Overbalance", { name: foe.name, from: automation.from }) };
      case "tr-disarm": {
        const weapon = await TalentSwashbuckler.attackWeapon(message, foe);
        if (weapon) await applyToTargetActor(foe, { type: "drop-weapon", itemId: weapon.id });
        return { summary: t(weapon ? "Done.Disarmed" : "Done.DisarmedByHand", { name: foe.name, from: automation.from, talent: automation.talent, weapon: weapon?.name ?? "" }) };
      }
      case "tr-strain": {
        const suffered = involuntaryStrain(foe, automation.amount).amount;
        const track = await chargeStrain(foe, suffered);
        let pushed = null;
        if (automation.stamp) {
          const source = await fromUuid(automation.stamp).catch(() => null);
          if (source) await stampUse(source, automation.talent, "turn");
          if (automation.talent === "Rebuke") pushed = await TalentUpgrades.rebuked(source, foe);
        }
        return { summary: [t(track === "wounds" ? "Done.StrainWounds" : "Done.Strain", { name: foe.name, count: suffered, from: automation.from }), pushed].filter(Boolean).join(" ") };
      }
      case "tr-twistedWords": {
        const defender = await fromUuid(automation.actorUuid).catch(() => null);
        if (defender) await chargeStrain(defender, 1);
        const suffered = involuntaryStrain(foe, automation.amount).amount;
        const track = await chargeStrain(foe, suffered);
        return { summary: t(track === "wounds" ? "Done.TwistedWordsWounds" : "Done.TwistedWords", { name: foe.name, count: suffered, from: defender?.name ?? "" }) };
      }
      case "tr-respondInKind":
        await mark(foe, { key: RMARK.respondInKind, name: t("Marker.RespondInKind", { name: automation.from }), img: "icons/svg/sound.svg", flags: { side: automation.side }, life: { encounter: true } });
        return { summary: t("Done.RespondInKind", { name: foe.name, from: automation.from }) };
      case "tr-hitBack": {
        const defender = await fromUuid(automation.actorUuid).catch(() => null);
        const weapon = await pickWeapon("Side Step (Improved)", equippedWeapons(defender, RANGED), automation.asker);
        if (!weapon) throw new Error(t("Errors.NoWeapon"));
        const hit = await hitWith(weapon, foe);
        return { summary: t("Done.HitBack", { name: foe.name, from: defender.name, weapon: weapon.name, damage: hit.damage, count: hit.applied }) };
      }
      case "tr-blockBack": {
        const defender = (await fromUuid(automation.tokenUuid).catch(() => null))?.actor;
        const weapons = equippedWeapons(defender, MELEE);
        const weapon = await pickWeapon("Block (Improved)", [...weapons, unarmed(defender)], automation.asker);
        if (!weapon) throw new Error(t("Errors.NoWeapon"));
        const hit = await hitWith(weapon, foe);
        return { summary: t("Done.HitBack", { name: foe.name, from: automation.from, weapon: weapon.name, damage: hit.damage, count: hit.applied }) };
      }
      case "tr-deflectBack": {
        const defender = await fromUuid(automation.tokenUuid).catch(() => null);
        const own = defender?.object ?? null;
        // the attacker is offered first, when it is close enough
        const foes = own ? tokensNear(own, { side: "enemy", band: "medium" }).sort((a, b) => (b.actor.uuid === foe.uuid) - (a.actor.uuid === foe.uuid)) : [];
        if (!foes.length) throw new Error(t("Errors.NoFoeMedium"));
        const picked = await this._pickFoe("Deflect (Improved)", foes, foe, automation.asker);
        if (!picked) throw new Error(t("Errors.NoFoeMedium"));
        // "the same damage as the initial hit"
        const itemData = message.rolls?.[0]?.data;
        const success = hasFixedDamage(itemData) ? 0 : Math.max(0, Number(ffgOf(message)?.success) || 0) + GearRules.saber(defender?.actor).reflectDamage;
        const hit = await hitFor(shownStat(itemData?.system?.damage) + success, itemData, picked.actor);
        return { summary: t("Done.Deflected", { name: picked.name, from: automation.from, damage: hit.damage, count: hit.applied }) };
      }
      case "tr-barrelBack": {
        const vehicle = await fromUuid(automation.tokenUuid).catch(() => null);
        const own = vehicle?.object ?? null;
        // vehicles are neutral unless someone set their disposition, so only those plainly on its own side are left out
        const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
        const same = (token) => token.document.disposition === own.document.disposition && [FRIENDLY, HOSTILE].includes(own.document.disposition);
        const foes = own ? tokensNear(own, { side: "any", band: "extreme" }).filter((token) => token.actor.type === "vehicle" && !same(token)) : [];
        if (!foes.length) throw new Error(t("Errors.NoFoeVehicle"));
        const picked = await this._pickFoe(`${BARREL} (Supreme)`, foes, foe, automation.asker);
        if (!picked) throw new Error(t("Errors.NoFoeVehicle"));
        const itemData = message.rolls?.[0]?.data;
        const hit = await hitFor(shownStat(itemData?.system?.damage), itemData, picked.actor);
        return { summary: t("Done.BarrelBack", { name: picked.name, from: automation.from, damage: hit.damage, count: hit.applied }) };
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Crit cards                                  */
  /* -------------------------------------------- */

  /** The crit-card buttons of tier D for the current user (`tr-...` keys). */
  static critOffers(message, data) {
    if (!this.enabled || !data?.applied || !data.target?.actorUuid || data.critType !== "criticalinjury") return [];
    const target = fromUuidSync(data.target.actorUuid, { strict: false });
    if (!target) return [];
    const used = data.defenderUsed ?? [];
    const offers = [];
    const mine = game.user.isGM || target.isOwner;
    if (mine && !used.includes("tr-strongerThanFlesh") && talentRanks(target, "Stronger Than Flesh") > 0) {
      const item = fromUuidSync(data.applied.uuid, { strict: false });
      const severity = Number(item?.system?.severity) || 0;
      const spent = !game.user.isGM && TalentUses.enabled && TalentUses.used(target, slug("Stronger Than Flesh"), "encounter");
      // Easy / Average severity; Improved: Hard and Daunting too
      const most = talentRanks(target, "Stronger Than Flesh (Improved)") > 0 ? 4 : 2;
      if (severity > 0 && severity <= most && !spent) offers.push({ key: "tr-strongerThanFlesh", label: t("Crit.StrongerThanFlesh") });
    }
    if (mine && !used.includes("tr-savageResponse") && talentRanks(target, "Savage Response") > 0 && !incapacitated(target) && equippedWeapons(target, ["melee", "brawl"]).length) {
      offers.push({ key: "tr-savageResponse", label: t("Crit.SavageResponse") });
    }
    // Return Fire!: allies within short range of the target that this user controls
    const token = target.getActiveTokens?.()[0] ?? null;
    if (token) {
      for (const ally of tokensNear(token, { side: "ally", band: "short" })) {
        if (talentRanks(ally.actor, "Return Fire!") <= 0 || !(game.user.isGM || ally.actor.isOwner)) continue;
        if (TalentUses.enabled && TalentUses.used(ally.actor, slug("Return Fire!"), "round") && !game.user.isGM) continue;
        if (!equippedWeapons(ally.actor, [...RANGED, ...MELEE, "gunnery"]).length) continue;
        offers.push({ key: `tr-returnFire:${ally.actor.uuid}`, label: t("Crit.ReturnFire", { name: ally.name }) });
      }
    }
    return offers;
  }

  static async critCardTalent(message, key, { markCard } = {}) {
    const data = message.flags.starwarsffg.criticalRoller;
    const target = await fromUuid(data.target.actorUuid).catch(() => null);
    if (!target) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
    const source = game.messages.get(data.sourceMessageId);
    const attacker = source ? TalentAutomation.attacker(source) : null;
    const speaker = ChatMessage.getSpeaker({ actor: target });
    if (key === "tr-strongerThanFlesh") {
      if (!(await mayUse(target, "Stronger Than Flesh", "encounter"))) return;
      const old = target.items.filter((owned) => owned.type === data.critType && (owned.flags?.starwarsffg?.critContext?.sourceMessageId ?? null) === (data.sourceMessageId ?? null) && owned.name === data.applied.name).at(-1);
      if (old) await applyToTargetActor(target, { type: "heal-crit", itemIds: [old.id], undone: true });
      await stampUse(target, "Stronger Than Flesh", "encounter");
      await markCard?.(message, data, key, null, Number(data.total));
      return postLines([t("Done.StrongerThanFlesh", { name: target.name, crit: data.applied.name })], { speaker, icon: "fa-solid fa-microchip" });
    }
    if (key === "tr-savageResponse") {
      const own = tokenOf(target);
      const foes = own ? tokensNear(own, { side: "enemy", band: "engaged" }) : [];
      if (!foes.length) return ui.notifications.warn(t("Errors.NoEngagedFoe"));
      const foe = await this._pickFoe("Savage Response", foes, attacker);
      if (!foe) return;
      const weapon = await pickWeapon("Savage Response", equippedWeapons(target, ["melee", "brawl"]));
      if (!weapon) return;
      const track = await chargeStrain(target, 3);
      const hit = await hitWith(weapon, foe.actor);
      await markCard?.(message, data, key, data.applied, Number(data.total));
      return postLines([t(track === "wounds" ? "Done.SavageResponseWounds" : "Done.SavageResponse", { name: target.name, foe: foe.name, weapon: weapon.name, damage: hit.damage, count: hit.applied })], { speaker, icon: "fa-solid fa-burst" });
    }
    if (key.startsWith("tr-returnFire:")) return this._returnFire(key.split(":").slice(1).join(":"), attacker);
    return null;
  }

  static async _pickFoe(title, foes, preferred = null, asker = null) {
    // the GM's client sees the hidden ones; the player it asks does not
    if (asker && !asker.isGM) foes = foes.filter((token) => !token.document.hidden);
    if (foes.length <= 1) return foes[0] ?? null;
    const picked = await askChoices({ title, asker, hint: t("Ask.Foe"), choices: foes.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: preferred ? token.actor?.uuid === preferred.uuid : index === 0 })), one: true });
    return foes.find((token) => picked?.values?.includes(token.document.uuid)) ?? null;
  }

  /** Return Fire!: 3 strain, a hit on the attacker with an equipped weapon. Once per round. */
  static async _returnFire(allyUuid, attacker) {
    const ally = await fromUuid(allyUuid).catch(() => null);
    if (!ally || !attacker) return void ui.notifications.warn(t("Errors.NoAttacker"));
    if (!(await mayUse(ally, "Return Fire!", "round"))) return;
    const weapon = await pickWeapon("Return Fire!", equippedWeapons(ally, [...RANGED, ...MELEE, "gunnery"]));
    if (!weapon) return;
    const track = await chargeStrain(ally, 3);
    const hit = await hitWith(weapon, attacker);
    await stampUse(ally, "Return Fire!", "round");
    return postLines([t(track === "wounds" ? "Done.ReturnFireWounds" : "Done.ReturnFire", { name: ally.name, foe: attacker.name, weapon: weapon.name, damage: hit.damage, count: hit.applied })], { speaker: ChatMessage.getSpeaker({ actor: ally }), icon: "fa-solid fa-gun" });
  }

  /* -------------------------------------------- */
  /*  Apply Damage                                */
  /* -------------------------------------------- */

  /**
   * The defender's soak talents, Hold Together and Barrel Roll, offered in the Apply Damage dialog.
   * @param {?Actor} targetActor
   * @param {{message?: ChatMessage, tokenUuid?: string}} [attack]
   */
  static damageTalents(targetActor, { message = null, tokenUuid = null } = {}) {
    if (!this.enabled || !targetActor) return [];
    const out = [];
    if (targetActor.type === "vehicle") {
      const crew = crewWith(targetActor, "Hold Together")[0];
      if (crew) out.push({ key: "holdTogether", talent: "Hold Together", payer: crew.uuid, label: t("Damage.HoldTogether", { name: crew.name }) });
      const stats = targetActor.system?.stats ?? {};
      const rolled = (message?.flags?.starwarsffg?.barrelRoll ?? []).includes(tokenUuid);
      const pilot = rolled || !(Number(stats.silhouette?.value) <= 3) ? null : vehiclePilots(targetActor).find((actor) => talentRanks(actor, BARREL) > 0 && !incapacitated(actor));
      const ranks = pilot ? Math.max(0, Number(pilot.system?.skills?.[pilotSkillKey(targetActor, pilot)]?.rank) || 0) : 0;
      if (ranks > 0) {
        const all = talentRanks(pilot, `${BARREL} (Improved)`) > 0;
        out.push({ key: "barrelRoll", talent: BARREL, payer: pilot.uuid, destiny: false, barrel: { value: ranks, strain: BARREL_STRAIN, all }, label: t(all ? "Damage.BarrelRollAll" : "Damage.BarrelRoll", { name: pilot.name, count: ranks, strain: BARREL_STRAIN }) });
      }
      return out;
    }
    // Prime Positions, in cover (helpers/talent-veterans.js)
    out.push(...TalentVeterans.soakRows(targetActor, message));
    const resilience = rankOf(targetActor, "Resilience");
    if (talentRanks(targetActor, "Heroic Resilience") > 0 && resilience > 0) out.push({ key: "heroicResilience", talent: "Heroic Resilience", payer: targetActor.uuid, soak: resilience, label: t("Damage.Soak", { talent: "Heroic Resilience", count: resilience }) });
    if (talentRanks(targetActor, "Stronger Than Flesh (Supreme)") > 0) {
      const cybernetics = (targetActor.items ?? []).filter(countsAsCybernetic).length;
      const soak = Math.ceil(cybernetics / 2);
      if (soak > 0) out.push({ key: "strongerThanFlesh", talent: "Stronger Than Flesh (Supreme)", payer: targetActor.uuid, soak, label: t("Damage.Soak", { talent: "Stronger Than Flesh (Supreme)", count: soak }) });
    }
    return out;
  }

  static damageTalentsHTML(entries) {
    if (!entries?.length) return "";
    return `<fieldset style="margin-top:6px;"><legend>${escapeHTML(t("Damage.Legend"))}</legend>${entries
      .map((entry) => `<label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="defenceTalent" value="${entry.key}" ${entry.checked ? "checked" : ""} /> ${escapeHTML(entry.label)}</label>`)
      .join("")}</fieldset>`;
  }

  /**
   * The ticked defence talents, paid for (Barrel Roll's system strain goes with the damage).
   * @returns {Promise<{soak: number, holdTogether: boolean, barrel: ?{value: number, strain: number, all: boolean}, lines: string[]}>}
   * Throws when a Destiny Point cannot be paid.
   */
  static async payDamageTalents(root, entries) {
    const ticked = [...(root?.querySelectorAll?.("input[name=defenceTalent]:checked") ?? [])].map((input) => input.value);
    const chosen = entries.filter((entry) => ticked.includes(entry.key));
    const out = { soak: 0, holdTogether: false, barrel: null, lines: [] };
    for (const entry of chosen) {
      if (entry.barrel) {
        out.barrel = entry.barrel;
        continue;
      }
      // Prime Positions costs nothing
      if (entry.free) {
        out.soak += entry.soak ?? 0;
        continue;
      }
      const payer = await fromUuid(entry.payer);
      const paid = await payDestiny(payer);
      out.lines.push(t("Damage.Paid", { name: payer.name, talent: entry.talent }), DestinySession.spentText(paid.side, paid.pool));
      if (entry.soak) out.soak += entry.soak;
      if (entry.key === "holdTogether") out.holdTogether = true;
    }
    return out;
  }

  /**
   * After Apply Damage: a reactions card when the target (or an ally of it) has something to answer the hit with:
   * Mind Bleed, Martyrdom, Return Fire! on an incapacitation. A hit the target soaked whole leaves only Don't Shoot The
   * Messenger, which asks for a hit and not for damage.
   */
  static async afterDamage(message, { attacker, target, applied, pool }) {
    if (!this.enabled || !attacker || !target?.actor) return;
    await TalentVeterans.afterDamage(message, { attacker, target, applied });
    const actor = target.actor;
    const rows = [];
    const context = { speaker: ChatMessage.getSpeaker({ token: target.document ?? target }), sourceMessageId: message.id, attackerUuid: attacker.uuid, wounds: applied, pool };
    if (talentRanks(actor, MESSENGER) > 0 && !(TalentUses.enabled && TalentUses.used(actor, slug(MESSENGER), "encounter"))) rows.push({ reaction: "messenger", actorUuid: actor.uuid, label: t("Card.Messenger", { name: target.name }) });
    if (!(applied > 0)) return postReactions(rows, context);
    if (pool !== "strain" && talentRanks(actor, "Mind Bleed") > 0 && strainTrack(actor, true) === "strain") rows.push({ reaction: "mindBleed", actorUuid: actor.uuid, label: t("Card.MindBleed", { name: target.name, count: applied }) });
    if (talentRanks(actor, "Martyrdom") > 0) rows.push({ reaction: "martyrdom", actorUuid: actor.uuid, label: t("Card.Martyrdom", { name: target.name }) });
    const placeable = target.object ?? target;
    if (incapacitated(actor) && placeable?.document) {
      for (const ally of tokensNear(placeable, { side: "ally", band: "short" })) {
        if (talentRanks(ally.actor, "Return Fire!") > 0 && equippedWeapons(ally.actor, [...RANGED, ...MELEE, "gunnery"]).length) rows.push({ reaction: "returnFire", actorUuid: ally.actor.uuid, label: t("Card.ReturnFire", { name: ally.name }) });
      }
    }
    // the characteristics' special abilities and the characters' unique ones
    rows.push(...Substances.hitRows(message, actor, pool === "strain" ? 0 : applied), ...Traits.hitRows((text) => Substances.read(text), attacker, actor, message.rolls?.[0]?.data, pool === "strain" ? 0 : applied), ...CharacteristicAbilities.damageRows(message, { target }), ...PcAbilities.damageRows(message, { attacker, target, applied, pool }), ...TalentMystic.damageRows(message, { target }), ...TalentSwashbuckler.damageRows(message, { attacker, target, applied, pool }), ...(await TalentMisc.afterDamage({ message, attacker, target, applied, pool })));
    await postReactions(rows, context);
  }

  /** Hide the reactions a user cannot make. Called from the system's chat render hook. */
  static bindChatMessage(message, html) {
    const data = message?.flags?.starwarsffg?.[CARD_FLAG];
    if (!data) return;
    const root = html?.[0] ?? html;
    for (const button of root?.querySelectorAll?.(".ffg-talent-reaction") ?? []) {
      const row = data.rows?.[Number(button.dataset.index)];
      const actor = row ? fromUuidSync(row.actorUuid, { strict: false }) : null;
      if (!row || !actor || !(game.user.isGM || actor.isOwner) || (actor.flags?.starwarsffg?.talentReactionsDone ?? []).includes(`${message.id}:${button.dataset.index}`)) button.remove();
    }
  }

  static async _onReaction(message, index) {
    const data = message.flags.starwarsffg[CARD_FLAG];
    const row = data.rows?.[index];
    const actor = row ? await fromUuid(row.actorUuid).catch(() => null) : null;
    const attacker = await fromUuid(data.attackerUuid).catch(() => null);
    if (!actor || !(game.user.isGM || actor.isOwner)) return;
    const doneKey = `${message.id}:${index}`;
    if ((actor.flags?.starwarsffg?.talentReactionsDone ?? []).includes(doneKey)) return;
    const speaker = ChatMessage.getSpeaker({ actor });
    const lines = [];
    if (row.reaction === "mindBleed") {
      const count = await askCount("Mind Bleed", t("Ask.MindBleed", { max: data.wounds }), data.wounds);
      if (!count || !attacker) return;
      await chargeStrain(actor, count);
      await applyToTargetActor(attacker, { type: "damage", path: "system.stats.wounds.value", delta: count });
      lines.push(t("Done.MindBleed", { name: actor.name, foe: attacker.name, count }));
    } else if (row.reaction === "messenger") {
      if (!(await mayUse(actor, MESSENGER, "encounter"))) return;
      const source = game.messages.get(data.sourceMessageId);
      if (!source || !(await rewriteRoll(source, "messenger", actor.uuid))) return ui.notifications.warn(t("Errors.NoAttack"));
      const track = await chargeStrain(actor, 3);
      await stampUse(actor, MESSENGER, "encounter");
      lines.push(t(track === "wounds" ? "Done.MessengerWounds" : "Done.Messenger", { name: actor.name }));
    } else if (row.reaction === "martyrdom") {
      const line = await this._martyrdom(actor);
      if (!line) return;
      lines.push(line);
    } else if (row.reaction === "returnFire") {
      // Closing the weapon choice leaves the button for another try.
      if (!(await this._returnFire(actor.uuid, attacker))) return;
    } else if (CharacteristicAbilities.handles(row.reaction) || PcAbilities.handles(row.reaction)) {
      const done = CharacteristicAbilities.handles(row.reaction) ? await CharacteristicAbilities.react(row, actor, data) : await PcAbilities.react(row, actor);
      if (done === false) return;
      lines.push(...done);
    } else if (TalentMystic.handles(row.reaction)) {
      const done = await TalentMystic.react(row, actor);
      if (done === false) return;
      lines.push(...done);
    } else if (TalentSwashbuckler.handles(row.reaction)) {
      const done = await TalentSwashbuckler.react(row, actor, data, attacker);
      if (done === false) return;
      lines.push(...done);
    } else if (TalentUpgrades.handles(row.reaction)) {
      const done = await TalentUpgrades.react(row, actor);
      if (done === false) return;
      lines.push(...done);
    } else if (Substances.handles(row.reaction)) {
      const done = await Substances.react(row, actor);
      if (done === false) return;
      lines.push(...done);
    } else if (TalentMisc.handles(row.reaction)) {
      const done = await TalentMisc.react(row, actor);
      if (done === false) return;
      lines.push(...done);
    }
    // choosing one of a group closes the others
    const doneKeys = data.rows.map((entry, i) => (i === index || (row.group && entry.group === row.group && entry.actorUuid === row.actorUuid) ? `${message.id}:${i}` : null)).filter(Boolean);
    if (actor.isOwner) await actor.setFlag("starwarsffg", "talentReactionsDone", [...(actor.flags?.starwarsffg?.talentReactionsDone ?? []).slice(-20), ...doneKeys]);
    if (lines.length) await postLines(lines, { speaker, icon: "fa-solid fa-reply" });
  }

  /* -------------------------------------------- */
  /*  Lateral Thinking (Talent Reroll)            */
  /* -------------------------------------------- */

  /** The defenders a user controls that may force this successful check to be rerolled. */
  static rerollEntries(message, roller, user = game.user) {
    if (!this.enabled || !(Number(ffgOf(message)?.success) > 0)) return [];
    const out = [];
    const uuids = message.flags?.starwarsffg?.attack?.targets ?? [];
    for (const uuid of uuids) {
      const token = fromUuidSync(uuid, { strict: false });
      const actor = token?.actor;
      if (!actor || actor.uuid === roller?.uuid || talentRanks(actor, "Lateral Thinking") <= 0) continue;
      if (!user.isGM && !actor.testUserPermission(user, "OWNER")) continue;
      const used = TalentUses.enabled && TalentUses.used(actor, slug("Lateral Thinking"), "encounter");
      out.push({ key: `lateral-thinking:${actor.uuid}`, talent: "Lateral Thinking", kind: "lateral", actor, period: "encounter", destiny: !TalentAutomation.isDroid(roller), used });
    }
    return out;
  }

  /* -------------------------------------------- */
  /*  Initiative                                  */
  /* -------------------------------------------- */

  /** Tick boxes for the initiative dialog (one known character rolling). */
  static initiativeFields(actor) {
    if (!this.enabled || !actor) return "";
    const fields = [];
    const box = (name, label) => `<div class="form-group"><label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="${name}" /> ${escapeHTML(label)}</label></div>`;
    const stealth = rankOf(actor, "Stealth");
    if (talentRanks(actor, "Get The Drop") > 0 && stealth > 0 && !(TalentUses.enabled && TalentUses.used(actor, slug("Get The Drop"), "session"))) fields.push(box("getTheDrop", t("Initiative.GetTheDrop", { count: stealth })));
    if (talentRanks(actor, "On The Lookout") > 0) fields.push(box("onTheLookout", t("Initiative.OnTheLookout", { count: charOf(actor, "Cunning") })));
    // From the Shadows, as Letha has it (helpers/talent-misc.js)
    if (TalentMisc.ambusher(actor)) fields.push(box("fromTheShadows", TalentMisc.ambushLabel()));
    return fields.join("");
  }

  /**
   * Before a combatant's initiative is rolled: the dialog's tick boxes (for the one character it was opened for),
   * Ready for Anything, and allies' Get The Drop / On The Lookout successes waiting for this combatant.
   * @returns {Promise<string[]>} notes for the flavor
   */
  static async initiativeBefore(actor, pool, skill, root, combat, forActor = null) {
    const notes = [];
    if (!this.enabled || !actor) return notes;
    const kind = normalize(skill);
    const ready = talentRanks(actor, "Ready for Anything");
    if (ready > 0 && ["cool", "vigilance"].includes(kind) && pool.setback > 0) {
      pool.setback = Math.max(0, pool.setback - ready);
      notes.push("Ready for Anything");
    }
    for (const key of [RMARK.getTheDrop, RMARK.onTheLookout]) {
      const effect = marker(actor, key);
      if (!effect) continue;
      pool.success += Math.max(0, Number(effect.flags.starwarsffg.initiativeSuccess) || 0);
      notes.push(effect.flags.starwarsffg.talent ?? "");
      await applyToTargetActor(actor, { type: "remove-marker", key });
    }
    if (forActor && actor.uuid === forActor.uuid && root?.querySelector("[name=fromTheShadows]")?.checked) {
      pool.boost += TalentMisc.ambushBoost;
      notes.push("From the Shadows");
    }
    if (forActor && actor.uuid === forActor.uuid && root) {
      const allies = this._waitingAllies(actor, combat);
      if (root.querySelector("[name=getTheDrop]")?.checked) {
        const count = rankOf(actor, "Stealth");
        pool.success += count;
        for (const ally of allies) await mark(ally, { key: RMARK.getTheDrop, name: t("Marker.Initiative", { talent: "Get The Drop", count }), img: "icons/svg/cowled.svg", flags: { initiativeSuccess: count, talent: "Get The Drop" }, life: { encounter: true } });
        await stampUse(actor, "Get The Drop", "session");
        notes.push("Get The Drop");
      }
      if (root.querySelector("[name=onTheLookout]")?.checked) {
        try {
          const paid = await payDestiny(actor);
          pool.success += 1;
          const max = charOf(actor, "Cunning");
          const picked = allies.length ? await askChoices({ title: "On The Lookout", hint: t("Ask.OnTheLookout", { count: max }), choices: allies.map((ally, index) => ({ value: ally.uuid, label: ally.name, checked: index < max })), max }) : null;
          for (const ally of allies.filter((entry) => picked?.values?.includes(entry.uuid))) await mark(ally, { key: RMARK.onTheLookout, name: t("Marker.Initiative", { talent: "On The Lookout", count: 1 }), img: "icons/svg/eye.svg", flags: { initiativeSuccess: 1, talent: "On The Lookout" }, life: { encounter: true } });
          await postLines([t("Done.OnTheLookout", { name: actor.name }), DestinySession.spentText(paid.side, paid.pool)], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-eye" });
          notes.push("On The Lookout");
        } catch (err) {
          ui.notifications.warn(err?.message ?? String(err));
        }
      }
    }
    // Presence's special ability (Cool), Hunter-Killer Training (Stealth while undetected)
    notes.push(await CharacteristicAbilities.initiative(actor, skill), await PcAbilities.initiative(actor, skill));
    return notes.filter(Boolean);
  }

  /** After the initiative roll: Ready for Anything (Improved)'s triumph adds successes. */
  static initiativeAfter(actor, roll, skill) {
    if (!this.enabled || !actor || !roll?.ffg) return null;
    const ranks = talentRanks(actor, "Ready for Anything");
    if (ranks > 0 && talentRanks(actor, "Ready for Anything (Improved)") > 0 && ["cool", "vigilance"].includes(normalize(skill)) && Number(roll.ffg.triumph) > 0) {
      roll.ffg.success = (Number(roll.ffg.success) || 0) + ranks;
      return "Ready for Anything (Improved)";
    }
    return null;
  }

  /** The combat's allies of an actor that have not rolled initiative yet. */
  static _waitingAllies(actor, combat) {
    const own = actor.getActiveTokens?.()[0]?.document?.disposition;
    const out = new Map();
    for (const combatant of combat?.combatants ?? []) {
      const other = combatant.actor;
      if (!other || other.uuid === actor.uuid || combatant.initiative !== null) continue;
      if (own !== undefined && combatant.token?.disposition !== own) continue;
      out.set(other.uuid, other);
    }
    return [...out.values()];
  }

  /* -------------------------------------------- */
  /*  Recovery and healing                        */
  /* -------------------------------------------- */

  /** Hard-Boiled: advantage up to ranks heals wounds on the strain recovery check. @returns {Promise<number>} */
  static async hardBoiled(actor, ffg) {
    const ranks = talentRanks(actor, "Hard-Boiled");
    if (!this.enabled || ranks <= 0) return 0;
    return recover(actor, "wounds", Math.min(ranks, Math.max(0, Number(ffg?.advantage) || 0)));
  }

  /** Iron Soul: at the end of an encounter, a character carrying 2 encumbrance or less heals all strain. */
  static async ironSoul(actors) {
    if (!this.enabled) return [];
    const lines = [];
    for (const actor of actors) {
      if (talentRanks(actor, "Iron Soul") <= 0) continue;
      const load = Number(actor.system?.stats?.encumbrance?.value) || 0;
      if (load > 2) continue;
      const healed = await recover(actor, "strain", Number(actor.system?.stats?.strain?.value) || 0);
      if (healed) lines.push(t("Done.IronSoul", { name: actor.name, count: healed }));
    }
    if (lines.length) await postLines(lines, { speaker: { alias: "Iron Soul" }, icon: "fa-solid fa-spa" });
    return lines;
  }

  /** Knowledgeable Healing: after a Medicine check heals wounds, a Destiny Point for Knowledge (Science) ranks more. */
  static async knowledgeableHealing(healer, patient, { remaining, paid: before = false }) {
    if (!this.enabled || !healer || !patient || healer.uuid === patient.uuid || !(remaining > 0) || talentRanks(healer, "Knowledgeable Healing") <= 0) return;
    const ranks = rankOf(healer, "Knowledge (Science)") || rankOf(healer, "Science");
    if (!ranks) return;
    const yes = before || await DialogV2.confirm({ window: { title: "Knowledgeable Healing" }, content: `<p>${escapeHTML(t("Ask.KnowledgeableHealing", { name: patient.name, count: Math.min(ranks, remaining) }))}</p>`, rejectClose: false });
    if (yes !== true) return;
    const paid = before ? null : await payDestiny(healer);
    const healed = await recover(patient, "wounds", ranks);
    await postLines([t("Done.KnowledgeableHealing", { name: healer.name, patient: patient.name, count: healed }), ...(paid ? [DestinySession.spentText(paid.side, paid.pool)] : [])], { speaker: ChatMessage.getSpeaker({ actor: healer }), icon: "fa-solid fa-book-medical" });
    return true;
  }

  /* -------------------------------------------- */
  /*  Vehicles                                    */
  /* -------------------------------------------- */

  /** The Vehicle Pilot's Pilot Talents buttons: crew members this user controls, with the talent. */
  static vehicleEntries(vehicle) {
    if (!this.enabled || vehicle?.type !== "vehicle") return [];
    const out = [];
    const crew = crewActors(vehicle).filter((actor) => game.user.isGM || actor.isOwner);
    const add = (key, talent, icon) => {
      for (const actor of crew) {
        if (talentRanks(actor, talent) <= 0) continue;
        out.push({ key, talent, actorId: actor.id, label: `${talent} (${actor.name})`, icon, tooltip: t(`Vehicle.${key}`) });
      }
    };
    add("fullThrottle", "Full Throttle", "fa-solid fa-gauge-simple-high");
    add("pushTheSpecs", "Push the Specs", "fa-solid fa-gears");
    add("koiogranTurn", "Koiogran Turn", "fa-solid fa-rotate");
    add("mustafarSpecial", "Mustafar Special", "fa-solid fa-car-burst");
    add("fireControl", "Fire Control", "fa-solid fa-crosshairs");
    add("offensiveDriving", "Offensive Driving", "fa-solid fa-road");
    // Fine Tuning (Improved), Solid Repairs (Improved) (helpers/talent-veterans.js)
    return [...out, ...TalentVeterans.vehicleEntries(crew)];
  }

  /**
   * Run a Pilot Talents button.
   * @param {Actor} vehicle
   * @param {string} key
   * @param {string} actorId  the crew member
   * @param {{pilotManeuver: Function, announce: Function}} panel  the Vehicle Pilot's bookkeeping
   */
  static async runVehicle(vehicle, key, actorId, panel = {}) {
    const actor = game.actors.get(actorId);
    if (!actor || !(game.user.isGM || actor.isOwner)) return;
    const skill = pilotSkillKey(vehicle, actor);
    const data = { vehicleUuid: vehicle.uuid };
    const maneuver = panel.pilotManeuver ?? (async () => true);
    if (TalentVeterans.handles(key)) return TalentVeterans.repairCheck(actor, key, { vehicle });
    switch (key) {
      case "fullThrottle": {
        let asManeuver = false;
        if (talentRanks(actor, "Full Throttle (Improved)") > 0) {
          const pick = await DialogV2.wait({ window: { title: "Full Throttle" }, content: `<p>${escapeHTML(t("Ask.FullThrottle"))}</p>`, buttons: [{ action: "action", label: game.i18n.localize("SWFFG.TalentTactics.Ask.AsAction"), default: true }, { action: "maneuver", label: game.i18n.localize("SWFFG.TalentTactics.Ask.AsManeuver") }], rejectClose: false });
          if (!pick) return;
          asManeuver = pick === "maneuver";
        }
        const rolled = await rollTalentCheck(actor, { key: "tr-fullThrottle", talent: "Full Throttle", skills: [skill], difficulty: asManeuver ? 2 : 3, data, asManeuver, pilot: { spendManeuver: () => maneuver(vehicle) } });
        if (rolled && asManeuver) await chargeStrain(actor, 1);
        return rolled;
      }
      case "pushTheSpecs":
        return rollTalentCheck(actor, { key: "tr-pushTheSpecs", talent: "Push the Specs", skills: ["Knowledge (Science)", "Science"], difficulty: 2, data });
      case "mustafarSpecial": {
        if (!(await mayUse(actor, "Mustafar Special", "round"))) return;
        const target = targetsOf(vehicle).find((token) => token.actor?.type === "vehicle");
        if (!target) return ui.notifications.warn(t("Errors.TargetVehicle"));
        const opponent = vehiclePilots(target.actor)[0] ?? null;
        const opposed = opponent ? { actor: opponent, skill: pilotSkillKey(target.actor, opponent) } : null;
        return rollTalentCheck(actor, { key: "tr-mustafarSpecial", talent: "Mustafar Special", skills: [skill], difficulty: 2, opposed, period: "round", data: { ...data, targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "koiogranTurn": {
        const holders = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor?.type === "vehicle" && findStatusEffect(token.actor, VEHICLE_STATUS.gainedAdvantage)?.flags?.starwarsffg?.advantageOver === vehicle.uuid);
        if (!holders.length) return ui.notifications.info(t("Errors.NoAdvantage", { name: vehicle.name }));
        if (!(await maneuver(vehicle))) return;
        for (const token of holders) await applyToTargetActor(token.actor, { type: "remove-status", statusId: VEHICLE_STATUS.gainedAdvantage });
        return panel.announce?.(vehicle, t("Done.Koiogran", { vehicle: vehicle.name, names: holders.map((token) => token.name).join(", ") }));
      }
      case "fireControl": {
        // "until the beginning of the character's next turn": the crew member who used it, not the vessel.
        // A crew member with no combatant of their own never gets a turn, so the vessel's then stands in.
        const ownTurn = !!activeCombat()?.combatants?.some((combatant) => combatant.actor?.uuid === actor.uuid);
        // it does not stack
        if (marker(vehicle, RMARK.fireControl)) return;
        // the pilot's maneuvers are the vessel's; anybody else aboard who has a turn pays with their own
        if (ownTurn && !vehiclePilots(vehicle).includes(actor)) {
          const { default: CharacterPilot } = await import("../apps/character-pilot.js");
          if (!(await CharacterPilot.spendManeuver(actor))) return;
        } else if (!(await maneuver(vehicle))) return;
        await mark(vehicle, { key: RMARK.fireControl, name: t("Marker.FireControl"), img: "icons/svg/target.svg", flags: { silhouette: 1 }, life: { untilNextTurnStart: true, turnOf: ownTurn ? actor.uuid : vehicle.uuid } });
        return panel.announce?.(vehicle, t("Done.FireControl", { vehicle: vehicle.name, name: actor.name }));
      }
      case "offensiveDriving": {
        const target = targetsOf(vehicle).find((token) => token.actor?.type === "vehicle");
        if (!target) return ui.notifications.warn(t("Errors.TargetVehicle"));
        const shields = vehicle.system?.stats?.shields ?? {};
        const max = Math.max(0, ...["fore", "aft", "port", "starboard"].map((zone) => Number(shields[zone]) || 0));
        if (!max) return ui.notifications.warn(t("Errors.NoDefence", { name: vehicle.name }));
        const count = await askCount("Offensive Driving", t("Ask.OffensiveDriving", { max }), max);
        if (!count || !(await maneuver(vehicle))) return;
        // system strain a maneuver costs: High-G Training may take some of it, as in the Vehicle Pilot
        const left = await this.highG(vehicle, count);
        if (left > 0) await applyToTargetActor(vehicle, { type: "damage", path: "system.stats.systemStrain.value", delta: left });
        const pilots = vehiclePilots(target.actor);
        for (const pilot of pilots) {
          const only = Object.keys(pilot.system?.skills ?? {}).map(normalize).filter((name) => name.startsWith("piloting") || name === "driving");
          await mark(pilot, { key: RMARK.offensiveDriving, name: t("Marker.OffensiveDriving", { count }), img: "icons/svg/hazard.svg", changes: skillChanges(pilot, "upgradeDifficulty", count, only), life: { once: true, encounter: true } });
        }
        return panel.announce?.(vehicle, t(pilots.length ? "Done.OffensiveDriving" : "Done.OffensiveDrivingNoPilot", { vehicle: vehicle.name, target: target.name, count }));
      }
    }
    return null;
  }

  /**
   * High-G Training: system strain about to be charged to a vehicle the user's crew member pilots may be taken as
   * that character's strain instead, up to ranks. @returns {Promise<number>} the system strain left to charge
   */
  static async highG(vehicle, systemStrain) {
    if (!this.enabled || !(systemStrain > 0)) return systemStrain;
    const pilot = crewWith(vehicle, "High-G Training").find((actor) => game.user.isGM || actor.isOwner);
    if (!pilot) return systemStrain;
    const max = Math.min(systemStrain, talentRanks(pilot, "High-G Training"));
    const count = await askCount("High-G Training", t("Ask.HighG", { name: pilot.name, max, count: systemStrain }), max, { initial: max });
    if (!count) return systemStrain;
    await chargeStrain(pilot, count);
    await postLines([t("Done.HighG", { name: pilot.name, count })], { speaker: ChatMessage.getSpeaker({ actor: pilot }), icon: "fa-solid fa-gauge" });
    return systemStrain - count;
  }

  /** A ship weapon's silhouette comparison: Fire Control on the firing vessel, Tricky Target on the target. */
  static silhouetteShift(vehicle, target) {
    if (!this.enabled) return 0;
    let shift = 0;
    if (marker(vehicle, RMARK.fireControl)) shift += 1;
    if (target?.type === "vehicle" && vehiclePilots(target).some((pilot) => talentRanks(pilot, "Tricky Target") > 0)) shift -= 1;
    return shift;
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  static register() {
    CONFIG.queries ??= {};
    CONFIG.queries[REWRITE_QUERY] = async ({ messageId, op, actorUuid } = {}, { user } = {}) => {
      const message = game.messages.get(messageId);
      const actor = actorUuid ? await fromUuid(actorUuid) : null;
      if (!message || !actor || !user || !actor.testUserPermission?.(user, "OWNER")) throw new Error("Not allowed");
      // only a check aimed at the asking player's character
      const targets = message.flags?.starwarsffg?.attack?.targets ?? [];
      const aimedAt = targets.some((uuid) => fromUuidSync(uuid, { strict: false })?.actor?.uuid === actor.uuid);
      // damage goes to whoever was selected, targeted or not: the card posted for that hit names the character
      const asked = () => game.messages.some((card) => card.flags?.starwarsffg?.[CARD_FLAG]?.sourceMessageId === messageId && card.flags.starwarsffg[CARD_FLAG].rows?.some((row) => row.reaction === op && row.actorUuid === actor.uuid));
      if (!aimedAt && !(op === "messenger" && asked())) throw new Error("Not allowed");
      if (!["testOfMettle", "agilityMiss", "messenger"].includes(op)) throw new Error("Not allowed");
      return this._rewriteLocal(message, op);
    };
    if (!this.enabled) return;
    // an answered button goes from the cards on every screen, without waiting for a redraw of the chat
    Hooks.on("updateActor", (_actor, changes) => {
      for (const key of changes?.flags?.starwarsffg?.talentReactionsDone ?? []) {
        const [id, index] = String(key).split(":");
        for (const button of document.querySelectorAll(`[data-message-id="${id}"] .ffg-talent-reaction[data-index="${index}"]`)) button.remove();
      }
    });
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-talent-reaction") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this._onReaction(message, Number(button.dataset.index))
        .catch((err) => {
          console.error("Star Wars FFG | Talent reaction failed", err);
          ui.notifications.error(err?.message || t("Errors.Failed"));
        })
        .finally(() => {
          button.disabled = false;
        });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}

