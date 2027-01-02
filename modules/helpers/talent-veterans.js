/**
 * Talent Automation, the talents the second December 2026 scan found nobody's code for (same toggle as
 * helpers/talent-automation.js). Found by name; keys "tv-...", markers "talent-tv-...".
 *
 *   Fighting
 *   Anatomy Lessons       Apply Damage: a Destiny Point, Intellect in damage on one hit
 *   Barrage               Apply Damage: damage per rank on one hit of Ranged (Heavy) / Gunnery at long or extreme range
 *   Center of Being       Pilot: a maneuver (Improved: or 1 strain); until the character's next turn melee attacks at it have
 *                         a Critical rating higher by its ranks (Supreme: ranged ones too)
 *   Clanker Killer        the Talents panel, against droids and vehicles droids fly: boost dice traded for successes and
 *                         advantage; Improved, Pilot: a maneuver, melee Critical rating lower by its ranks until the turn ends
 *   Crippling Blow        the Talents panel: harder by one; once it wounds, the target suffers 1 strain when it moves
 *                         (its token in combat, once a turn) until the encounter ends
 *   Dead to Rights        Apply Damage, ship weapons: a Destiny Point, half Agility (Improved: all of it) on one hit
 *   Deadly Accuracy       Apply Damage: the ranks of the chosen skill on one hit; the skill is chosen in the Pilot, or by
 *                         the first use (`flags.starwarsffg.deadlyAccuracy`, one per rank)
 *   Deathblow             Apply Damage, not ship weapons: a Destiny Point, Willpower on one hit
 *   Debilitating Shot     Spend Results, a ship weapon's hit: the target's top speed lower by 1 until the next round ends
 *   Exhaust Port          the Talents panel: a Destiny Point, Massive ignored (helpers/item-rules.js reads the option's key)
 *   Overwhelm Defenses    Spend Results, a ship weapon's miss: a zone's defense lower by 1, up to the ranks
 *   Quick Draw            the Pilot's Draw or Holster is free once a round (Improved: twice)
 *   Defending and helping
 *   Conditioned           a fall's damage and strain lower by its ranks (helpers/hazards.js); Improved: once per session a
 *                         Destiny Point to fall fewer range bands
 *   Coordinated Assault   Pilot: a maneuver; allies near enough get an advantage on combat checks until the next turn
 *   Dodge (Improved)      a line in chat once the dodged attack is rolled
 *   Encouraging Words     a button on an ally's failed check: 1 strain, a boost on its next check; Improved: medium range,
 *                         and 1 strain back for both when that succeeds; Supreme: a Talent Reroll with Charm or Leadership
 *   Prime Positions       taking cover: soak against ranged attacks until that cover is left, ticked in Apply Damage
 *   Spare Clip            no Out of Ammo in Spend Results for a despair (helpers/spend-results.js)
 *   Vehicles
 *   Defensive Driving     an effect on the vehicle the character pilots, kept in step by the active GM
 *   Fine Tuning, Solid Repairs   more repaired by Damage Control; Improved, Pilot: a Hard Mechanics check, once per encounter
 *   Bacta Specialist is in helpers/long-recovery.js, Reinforced Frame in helpers/item-rules.js.
 *
 * Tokens are moved by hand.
 */
import RangeBands from "./range-bands.js";
import SpendResults from "./spend-results.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import Medicine from "./medicine.js";
import { ANTIQUE } from "./ion.js";
import Collisions from "./collisions.js";
import ModifierHelpers from "./modifiers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { vehiclePilots } from "./talent-reactions.js";
import { askChoices, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { mark, rankOf, recover, rollTalentCheck, skillChanges } from "./talent-tactics.js";
import { activeCombat, isActorsTurn, slotKey } from "./combat-turns.js";
import { skillKeyIn } from "./skill-keys.js";
import { STATUS } from "./status-effects.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { escapeHTML } from "./html.js";

const ACCURACY = "Deadly Accuracy";
const ANATOMY = "Anatomy Lessons";
const ASSAULT = "Coordinated Assault";
const BARRAGE = "Barrage";
const CENTER = "Center of Being";
const CLANKER = "Clanker Killer";
const CONDITIONED = "Conditioned";
const CRIPPLING = "Crippling Blow";
const DEAD_TO_RIGHTS = "Dead to Rights";
const DEATHBLOW = "Deathblow";
const DEBILITATING = "Debilitating Shot";
const DODGE_IMPROVED = "Dodge (Improved)";
const DRIVING = "Defensive Driving";
const EXHAUST = "Exhaust Port";
const OVERWHELM = "Overwhelm Defenses";
const POSITIONS = "Prime Positions";
const QUICK_DRAW = "Quick Draw";
const REPAIRS = "Solid Repairs";
const SPARE_CLIP = "Spare Clip";
const TUNING = "Fine Tuning";
const WORDS = "Encouraging Words";
const improved = (talent) => `${talent} (Improved)`;
const supreme = (talent) => `${talent} (Supreme)`;

/** The markers' `tool` keys. */
export const VMARK = Object.freeze({
  assault: "talent-tv-coordinated-assault",
  center: "talent-tv-center-of-being",
  clanker: "talent-tv-clanker-killer",
  crippled: "talent-tv-crippling-blow",
  debilitated: "talent-tv-debilitating-shot",
  driving: "talent-tv-defensive-driving",
  encouraged: "talent-tv-encouraging-words",
  overwhelmed: "talent-tv-overwhelm",
  positions: "talent-tv-prime-positions",
  tuned: "talent-tv-fine-tuning",
  armoured: "talent-tv-solid-repairs",
});

const MELEE = ["melee", "brawl", "lightsaber"];
const WEAPON_SKILLS = [...MELEE, "rangedlight", "rangedheavy", "gunnery"];
const BANDS = ["engaged", "short", "medium", "long", "extreme"];
const ZONES = ["fore", "port", "starboard", "aft"];
/** Talents that work on the repair the vehicle needs: `[talent, stat, marker]`. */
const REPAIR = { strain: TUNING, hull: REPAIRS };
/** How long a failed check may still be answered with Encouraging Words. */
const CARD_AGE = 60 * 60 * 1000;

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentVeterans.${key}`, data) : game.i18n.localize(`SWFFG.TalentVeterans.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
const nameOf = (actor) => tokenOf(actor)?.name ?? actor?.token?.name ?? actor?.name ?? "";
const charOf = (actor, name) => nat(actor?.system?.characteristics?.[name]?.value);
const weaponSkill = (item) => normalize(item?.system?.skill?.value ?? item?.system?.skill);
const succeeded = (message) => Number(message?.rolls?.find?.((roll) => roll?.ffg)?.ffg?.success) > 0;
const add = (key, value) => ({ key, type: AE_TYPES.ADD, value: String(value) });

/** Whether this client speaks for an actor: its first player online, else the active GM. */
function speaksFor(actor) {
  const player = game.users.find((user) => user.active && !user.isGM && actor?.testUserPermission?.(user, "OWNER"));
  return (player ?? game.users.activeGM)?.id === game.user.id;
}

export default class TalentVeterans {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("tv-");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => has(actor, talent) && out.push({ key: `tv-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    entry("centerOfBeing", CENTER, "fa-solid fa-yin-yang", { maneuver: true, active: !!marker(actor, VMARK.center) });
    if (has(actor, CENTER)) entry("centerOfBeingQuick", improved(CENTER), "fa-solid fa-yin-yang", { active: !!marker(actor, VMARK.center) });
    if (has(actor, CLANKER)) entry("clankerKiller", improved(CLANKER), "fa-solid fa-robot", { maneuver: true, active: !!marker(actor, VMARK.clanker) });
    entry("coordinatedAssault", ASSAULT, "fa-solid fa-people-group", { maneuver: true });
    entry("deadlyAccuracy", ACCURACY, "fa-solid fa-bullseye", { label: t("Pilot.DeadlyAccuracyLabel", { skills: this._accuracySkills(actor).map((key) => this._skillLabel(actor, key)).join(", ") || t("Pilot.NoSkill") }) });
    entry("fineTuning", improved(TUNING), "fa-solid fa-gauge-high", { action: true, used: used(actor, improved(TUNING), "encounter") });
    entry("solidRepairs", improved(REPAIRS), "fa-solid fa-shield", { action: true, used: used(actor, improved(REPAIRS), "encounter") });
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    const say = (line, icon) => postLines([line], { speaker: speakerOf(actor), icon });
    switch (String(fullKey).replace(/^tv-/, "")) {
      case "centerOfBeing":
      case "centerOfBeingQuick": {
        const quick = fullKey.endsWith("Quick");
        if (quick) await chargeStrain(actor, 1);
        else if (!(await spendManeuver())) return;
        const count = talentRanks(actor, CENTER);
        const all = has(actor, supreme(CENTER));
        await mark(actor, { key: VMARK.center, name: t(all ? "Marker.CenterAll" : "Marker.Center", { count }), img: "icons/svg/aura.svg", flags: { incomingCritRating: count, critMeleeOnly: !all }, life: { untilNextTurnStart: true } });
        return say(t(all ? "Done.CenterAll" : "Done.Center", { name: nameOf(actor), count }), "fa-solid fa-yin-yang");
      }
      case "clankerKiller": {
        if (!(await spendManeuver())) return;
        const count = talentRanks(actor, CLANKER);
        await mark(actor, { key: VMARK.clanker, name: t("Marker.Clanker", { count }), img: "icons/svg/sword.svg", flags: { clankerCrit: count }, life: { untilEndOfTurn: true } });
        return say(t("Done.Clanker", { name: nameOf(actor), count }), "fa-solid fa-robot");
      }
      case "coordinatedAssault":
        return this._coordinatedAssault(actor, spendManeuver, say);
      case "deadlyAccuracy":
        return this._chooseAccuracy(actor);
      case "fineTuning":
      case "solidRepairs":
        return this.repairCheck(actor, fullKey, { pilot });
    }
  }

  static async _coordinatedAssault(actor, spendManeuver, say) {
    const max = rankOf(actor, "Leadership");
    if (!max) return ui.notifications.warn(t("Errors.NoLeadership", { name: nameOf(actor) }));
    const own = tokenOf(actor);
    const band = BANDS[Math.min(BANDS.length, talentRanks(actor, ASSAULT)) - 1];
    const allies = own ? tokensNear(own, { side: "ally", band }).filter((token) => token.actor.type !== "vehicle") : [];
    if (!allies.length) return ui.notifications.warn(t("Errors.NoAllies", { band: game.i18n.localize(`SWFFG.RangeBands.Band.${band}`) }));
    let chosen = allies;
    if (allies.length > max) {
      const picked = await askChoices({ title: ASSAULT, hint: t("Ask.CoordinatedAssault", { max }), choices: allies.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index < max })), max });
      if (!picked?.values?.length) return;
      chosen = allies.filter((token) => picked.values.includes(token.document.uuid));
    }
    if (!(await spendManeuver())) return;
    for (const token of chosen) {
      await mark(token.actor, { key: `${VMARK.assault}-${slug(actor.id)}`, name: t("Marker.Assault", { name: nameOf(actor) }), img: "icons/svg/upgrade.svg", changes: skillChanges(token.actor, "advantage", 1, WEAPON_SKILLS), life: { untilNextTurnStart: true, turnOf: actor.uuid } });
    }
    return say(t("Done.Assault", { name: nameOf(actor), allies: chosen.map((token) => token.name).join(", ") }), "fa-solid fa-people-group");
  }

  /* -------------------------------------------- */
  /*  Deadly Accuracy                             */
  /* -------------------------------------------- */

  static _skillLabel(actor, key) {
    return game.i18n.localize(actor?.system?.skills?.[key]?.label ?? key);
  }

  /** The skills chosen, no more than the talent's ranks. */
  static _accuracySkills(actor) {
    const stored = actor?.flags?.starwarsffg?.deadlyAccuracy;
    return (Array.isArray(stored) ? stored : []).filter((key) => actor.system?.skills?.[key]).slice(0, talentRanks(actor, ACCURACY));
  }

  static async _chooseAccuracy(actor) {
    const max = talentRanks(actor, ACCURACY);
    const now = this._accuracySkills(actor);
    const keys = Object.keys(actor.system?.skills ?? {}).filter((key) => WEAPON_SKILLS.includes(normalize(key)) || actor.system.skills[key]?.type === "Combat");
    const picked = await askChoices({ title: ACCURACY, hint: t("Ask.DeadlyAccuracy", { max }), choices: keys.map((key) => ({ value: key, label: this._skillLabel(actor, key), checked: now.includes(key) })), max });
    if (picked) await actor.update({ "flags.starwarsffg.deadlyAccuracy": picked.values });
  }

  /* -------------------------------------------- */
  /*  Read around a check                         */
  /* -------------------------------------------- */

  /** Whether a target is a droid, or a vehicle with one at the controls. */
  static _isDroidTarget(token) {
    const actor = token?.actor;
    if (!actor) return false;
    if (Medicine.isDroid(actor)) return true;
    // stat blocks made by hand say it in the name only; Zyraitix calls droids Antiques
    const named = [actor.name, token.name].filter(Boolean);
    if (actor.type !== "character" && named.some((name) => /\bdroids?\b/i.test(name) || ANTIQUE.test(name))) return true;
    return actor.type === "vehicle" && vehiclePilots(actor).some((pilot) => Medicine.isDroid(pilot));
  }

  /** TalentCombat.situation's part for these talents; `skill` is the normalized key. */
  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !actor) return;
    const encouraged = marker(actor, VMARK.encouraged);
    if (encouraged) {
      const by = fromUuidSync(encouraged.flags.starwarsffg.encouragedBy, { strict: false });
      out.encouraged = { by: encouraged.flags.starwarsffg.encouragedBy };
      out.lines.push(t("Lines.Encouraged", { name: nameOf(by) }));
    }
    const clanker = weapon && MELEE.includes(skill) ? nat(marker(actor, VMARK.clanker)?.flags.starwarsffg.clankerCrit) : 0;
    if (clanker && targets.some((token) => this._isDroidTarget(token))) {
      out.crit = (out.crit ?? 0) - clanker;
      out.critFrom = improved(CLANKER);
      out.lines.push(t("Lines.Clanker", { count: clanker }));
    }
  }

  /** The card flag Encouraging Words' later talents read. */
  static messageFlags(app) {
    return app?.talentCombat?.encouraged ? { encouraged: app.talentCombat.encouraged } : {};
  }

  /* -------------------------------------------- */
  /*  The roll dialog's Talents panel             */
  /* -------------------------------------------- */

  static options({ app, actor, item, add: offer }) {
    if (!this.enabled || !["weapon", "shipweapon"].includes(item?.type)) return;
    const targets = targetsOf(actor).filter((token) => token.actor.uuid !== item.actor?.uuid);

    if (has(actor, CRIPPLING) && item.type === "weapon") offer({ key: "cripplingBlow", talent: CRIPPLING, label: t("Option.CripplingBlow"), quiet: true, apply: (pool) => (pool.difficulty += 1) });

    const ranks = talentRanks(actor, CLANKER);
    if (ranks && targets.some((token) => this._isDroidTarget(token))) {
      const other = { clankerSuccess: "clankerAdvantage", clankerAdvantage: "clankerSuccess" };
      for (const [key, symbol] of [["clankerSuccess", "success"], ["clankerAdvantage", "advantage"]]) {
        offer({
          key,
          talent: CLANKER,
          label: t(`Option.${key}`),
          kind: "count",
          max: ranks,
          strainPer: 0,
          quiet: true,
          // the ranks are shared between the two
          limit: (pool) => Math.min(nat(pool.boost), ranks - nat(app._talentChoices?.[other[key]]?.count)),
          apply: (pool, count) => {
            const traded = Math.min(count, nat(pool.boost));
            pool.boost -= traded;
            pool[symbol] = nat(pool[symbol]) + traded;
          },
        });
      }
    }

    if (has(actor, EXHAUST)) {
      const vehicle = targets.map((token) => token.actor).find((target) => target.type === "vehicle");
      // game.ffg: item-rules.js and this file would import each other
      const massive = vehicle ? nat(game.ffg?.ItemRules?.massive?.(vehicle)) : 0;
      if (massive) offer({ key: "exhaustPort", talent: EXHAUST, label: t("Option.ExhaustPort", { name: vehicle.name, count: massive }), destiny: true });
    }
  }

  /* -------------------------------------------- */
  /*  Apply Damage                                */
  /* -------------------------------------------- */

  /**
   * The attacker's rows for one hit: some cost a Destiny Point, some nothing (`free`).
   * @returns {{key: string, talent: string, damage: number, label: string, free?: boolean, veteran?: boolean, checked?: boolean}[]}
   */
  static damageRows(message, attacker, itemData) {
    if (!this.enabled) return [];
    const ship = itemData?.type === "shipweapon";
    const kind = weaponSkill(itemData);
    const rows = [];
    const point = (key, talent, damage) => damage > 0 && rows.push({ key, talent, damage, label: t("Damage.OneHit", { count: damage }) });
    const free = (key, talent, damage, checked, label = t("Damage.OneHit", { count: damage })) => damage > 0 && rows.push({ key, talent, damage, label, free: true, veteran: true, checked });

    if (has(attacker, ANATOMY)) point("anatomyLessons", ANATOMY, charOf(attacker, "Intellect"));
    if (has(attacker, DEATHBLOW) && !ship) point("deathblow", DEATHBLOW, charOf(attacker, "Willpower"));
    if (ship && (has(attacker, DEAD_TO_RIGHTS) || has(attacker, improved(DEAD_TO_RIGHTS)))) {
      const agility = charOf(attacker, "Agility");
      const full = has(attacker, improved(DEAD_TO_RIGHTS));
      point("deadToRights", full ? improved(DEAD_TO_RIGHTS) : DEAD_TO_RIGHTS, full ? agility : Math.ceil(agility / 2));
    }
    if (has(attacker, BARRAGE) && ["rangedheavy", "gunnery"].includes(kind)) {
      const band = this._attackBand(message);
      // nothing measured: offered, for the table to say
      if (!band || ["long", "extreme"].includes(band)) free("barrage", BARRAGE, talentRanks(attacker, BARRAGE), Boolean(band), band ? undefined : t("Damage.BarrageUnmeasured", { count: talentRanks(attacker, BARRAGE) }));
    }
    if (has(attacker, ACCURACY)) {
      const key = skillKeyIn(attacker.system?.skills ?? {}, itemData?.system?.skill?.value ?? itemData?.system?.skill);
      const rank = nat(attacker.system?.skills?.[key]?.rank);
      const chosen = this._accuracySkills(attacker);
      if (chosen.includes(key)) free("deadlyAccuracy", ACCURACY, rank, true);
      else if (chosen.length < talentRanks(attacker, ACCURACY)) free("deadlyAccuracy", ACCURACY, rank, false, t("Damage.AccuracyUnchosen", { count: rank, skill: this._skillLabel(attacker, key) }));
    }
    return rows;
  }

  /** The range band between the attacker's token and the card's first target, or null. */
  static _attackBand(message) {
    const from = SpendResults.rollerToken(message)?.object;
    const to = (message.flags?.starwarsffg?.attack?.targets ?? []).map((uuid) => fromUuidSync(uuid, { strict: false })).find((token) => token?.object)?.object;
    try {
      return from && to ? RangeBands.measure(from, to)?.band ?? null : null;
    } catch (err) {
      return null;
    }
  }

  /** A free row was used. @returns {Promise<string>} the line to post */
  static async damageRowUsed(attacker, entry, itemData) {
    if (entry.key === "deadlyAccuracy") {
      const key = skillKeyIn(attacker.system?.skills ?? {}, itemData?.system?.skill?.value ?? itemData?.system?.skill);
      const chosen = this._accuracySkills(attacker);
      if (key && !chosen.includes(key) && attacker.isOwner) {
        await attacker.update({ "flags.starwarsffg.deadlyAccuracy": [...chosen, key] });
        return t("Done.AccuracyChosen", { name: nameOf(attacker), skill: this._skillLabel(attacker, key), count: entry.damage });
      }
    }
    return t("Done.OneHit", { name: nameOf(attacker), talent: entry.talent, count: entry.damage });
  }

  /** The defender's soak from Prime Positions, for Apply Damage's own rows (talent-reactions.js). */
  static soakRows(target, message) {
    const soak = nat(marker(target, VMARK.positions)?.flags.starwarsffg.coverSoak);
    const item = message?.rolls?.[0]?.data;
    if (!this.enabled || !soak || !item || RangeBands.isMelee(item)) return [];
    return [{ key: "primePositions", talent: POSITIONS, payer: target.uuid, soak, free: true, checked: true, label: t("Damage.PrimePositions", { count: soak }) }];
  }

  /** Once damage is in: Crippling Blow. */
  static async afterDamage(message, { attacker, target, applied }) {
    const foe = target?.actor;
    if (!this.enabled || !(applied > 0) || !foe || foe.type === "vehicle") return;
    if (!(message.flags?.starwarsffg?.talentOptions ?? []).includes("cripplingBlow")) return;
    await mark(foe, { key: VMARK.crippled, name: t("Marker.Crippled"), img: "icons/svg/falling.svg", life: { encounter: true } });
    await postLines([t("Done.Crippled", { name: nameOf(attacker), foe: target.name ?? nameOf(foe) })], { speaker: speakerOf(attacker), icon: "fa-solid fa-person-falling" });
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { attack, roller, targetActor, history = [] }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const offer = (id, name, costs, automation, data = {}, extra = {}) => out.push({ id: `talent-tv-${id}`, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, max: 1, automation, ...extra });
    if (attack?.item?.type === "shipweapon" && targetActor?.type === "vehicle") {
      if (attack.hit && has(roller, DEBILITATING)) offer("debilitating", "Debilitating", { advantage: 2 }, { type: "tv-debilitating" }, {}, { target: "target" });
      const ranks = attack.hit ? 0 : talentRanks(roller, OVERWHELM);
      const spent = history.filter((id) => String(id).startsWith("talent-tv-overwhelm-")).length;
      if (ranks) {
        for (const zone of ZONES) {
          const defense = nat(targetActor.system?.stats?.shields?.[zone]);
          const mine = history.filter((id) => id === `talent-tv-overwhelm-${zone}`).length;
          const max = mine + Math.min(defense, Math.max(0, ranks - spent));
          if (!max) continue;
          offer(`overwhelm-${zone}`, "Overwhelm", { advantage: 2 }, { type: "tv-overwhelm", zone }, { zone: game.i18n.localize(`SWFFG.VehiclePilot.Zone.${zone}`) }, { target: "target", max });
        }
      }
    }
    const check = message.flags?.starwarsffg?.talentAction;
    for (const [key, track] of [["tv-fineTuning", "strain"], ["tv-solidRepairs", "hull"]]) {
      const count = talentRanks(roller, REPAIR[track]);
      if (check?.key === key && count) offer(`recover-${track}`, track === "strain" ? "Tuned" : "Repaired", { advantage: 3, triumph: 1 }, { type: "tv-recover", track, count, vehicleUuid: check.vehicleUuid }, { count });
    }
    return out;
  }

  static async automate(_message, automation, target) {
    if (automation.type === "tv-recover") {
      const vehicle = await fromUuid(automation.vehicleUuid).catch(() => null);
      if (!vehicle) throw new Error(t("Errors.VehicleGone"));
      const count = await recover(vehicle, automation.track === "strain" ? "systemStrain" : "hullTrauma", automation.count);
      return { summary: t(automation.track === "strain" ? "Done.RecoveredStrain" : "Done.RecoveredHull", { vehicle: vehicle.name, count }) };
    }
    const vehicle = target?.actor;
    if (vehicle?.type !== "vehicle") throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
    if (automation.type === "tv-debilitating") {
      const speed = nat(vehicle.system?.stats?.speed?.value);
      const max = Math.max(0, nat(vehicle.system?.stats?.speed?.max) - 1);
      // it does not stack: the marker is the same one
      if (marker(vehicle, VMARK.debilitated)) return { summary: t("Done.DebilitatedAgain", { vehicle: target.name }) };
      await mark(vehicle, { key: VMARK.debilitated, name: t("Marker.Debilitated"), img: "icons/svg/downgrade.svg", changes: [add("system.stats.speed.max", -1)], life: { rounds: 1 } });
      if (speed > max) await applyToTargetActor(vehicle, { type: "damage", path: "system.stats.speed.value", delta: max - speed, floor: true });
      return { summary: t("Done.Debilitated", { vehicle: target.name, max }) };
    }
    const count = [...(vehicle.effects ?? [])].filter((effect) => String(effect.flags?.starwarsffg?.tool ?? "").startsWith(`${VMARK.overwhelmed}-`)).length + 1;
    const zone = game.i18n.localize(`SWFFG.VehiclePilot.Zone.${automation.zone}`);
    await mark(vehicle, { key: `${VMARK.overwhelmed}-${automation.zone}-${count}`, name: t("Marker.Overwhelmed", { zone }), img: "icons/svg/downgrade.svg", changes: [add(`system.stats.shields.${automation.zone}`, -1)], life: { encounter: true } });
    return { summary: t("Done.Overwhelmed", { vehicle: target.name, zone }) };
  }

  /** Spare Clip: a despair does not empty the character's weapon. */
  static keepsAmmo(actor) {
    return this.enabled && has(actor, SPARE_CLIP);
  }

  /* -------------------------------------------- */
  /*  Quick Draw                                  */
  /* -------------------------------------------- */

  /** The use of Quick Draw that would pay for drawing or holstering now, or null. */
  static quickDraw(actor) {
    if (!this.enabled || !has(actor, QUICK_DRAW) || (activeCombat()?.started && !isActorsTurn(actor))) return null;
    if (!used(actor, QUICK_DRAW, "round")) return QUICK_DRAW;
    return has(actor, improved(QUICK_DRAW)) && !used(actor, improved(QUICK_DRAW), "round") ? improved(QUICK_DRAW) : null;
  }

  static useQuickDraw(actor, talent) {
    return stampUse(actor, talent, "round");
  }

  /* -------------------------------------------- */
  /*  Falling                                     */
  /* -------------------------------------------- */

  /** What Conditioned takes off a fall's damage and off its strain. */
  static fallRanks(actor) {
    return this.enabled ? talentRanks(actor, CONDITIONED) : 0;
  }

  /**
   * Conditioned (Improved): asked on the client that lands the fall.
   * @param {number} index  how far down: 0 is a fall from short range
   * @returns {Promise<{index: number, lines: string[]}>}
   */
  static async shortenFall(actor, index) {
    const ranks = this.fallRanks(actor);
    if (!(index > 0) || !ranks || !has(actor, improved(CONDITIONED)) || used(actor, improved(CONDITIONED), "session")) return { index, lines: [] };
    const next = Math.max(0, index - ranks);
    const band = (at) => game.i18n.localize(`SWFFG.RangeBands.Band.${BANDS[at + 1]}`);
    const yes = await DialogV2.confirm({ window: { title: improved(CONDITIONED) }, content: `<p>${escapeHTML(t("Ask.Conditioned", { name: nameOf(actor), from: band(index), to: band(next) }))}</p>`, rejectClose: false });
    if (yes !== true) return { index, lines: [] };
    try {
      await payDestiny(actor);
    } catch (err) {
      ui.notifications.warn(err?.message ?? String(err));
      return { index, lines: [] };
    }
    await stampUse(actor, improved(CONDITIONED), "session");
    return { index: next, lines: [t("Done.Conditioned", { name: nameOf(actor), to: band(next) })] };
  }

  /* -------------------------------------------- */
  /*  Dodge (Improved)                            */
  /* -------------------------------------------- */

  /** The line for a dodged attack that is now rolled, or null. */
  static dodgeLine(actor, name) {
    return this.enabled && has(actor, DODGE_IMPROVED) ? t("Done.DodgeMove", { name }) : null;
  }

  /* -------------------------------------------- */
  /*  Encouraging Words                           */
  /* -------------------------------------------- */

  /** The user's characters that may encourage whoever failed this card's check. */
  static _encouragers(message) {
    if (!this.enabled || !message || message.isContentVisible === false || Date.now() - (Number(message.timestamp) || 0) > CARD_AGE) return [];
    const flags = message.flags ?? {};
    if (flags.core?.initiativeRoll || flags.starwarsffg?.destinyRerolledAs || !message.rolls?.some?.((roll) => roll?.hasFFG) || succeeded(message)) return [];
    const roller = SpendResults.rollerActor(message);
    if (!roller || roller.type === "vehicle" || marker(roller, VMARK.encouraged)) return [];
    const rollerToken = SpendResults.rollerToken(message);
    const found = new Map();
    const consider = (actor, token) => {
      if (!actor || found.has(actor.uuid) || actor.uuid === roller.uuid || !actor.isOwner || !has(actor, WORDS)) return;
      if ((actor.flags?.starwarsffg?.encouragedCards ?? []).includes(message.id)) return;
      if (token && rollerToken?.object) {
        if (token.document.disposition !== rollerToken.disposition) return;
        const reach = has(actor, improved(WORDS)) ? "medium" : "short";
        const band = BANDS.indexOf(RangeBands.measure(token, rollerToken.object)?.band);
        if (band < 0 || band > BANDS.indexOf(reach)) return;
      } else if (!actor.hasPlayerOwner || !roller.hasPlayerOwner) return;
      found.set(actor.uuid, actor);
    };
    for (const token of canvas?.tokens?.placeables ?? []) consider(token.actor, token);
    // nobody on the map to measure: the players' characters, for the table to say
    if (!rollerToken?.object) for (const user of game.users) if (user.character) consider(user.character, null);
    return [...found.values()];
  }

  static cardButtons(message) {
    return this._encouragers(message).map((actor) => ({ key: `tv-encourage:${actor.uuid}`, icon: "fa-solid fa-comment-dots", label: t("Card.Encourage", { name: nameOf(actor) }) }));
  }

  static async onCardButton(message, key) {
    const uuid = String(key).replace(/^tv-encourage:/, "");
    const actor = this._encouragers(message).find((entry) => entry.uuid === uuid);
    if (!actor) return ui.notifications.warn(t("Errors.EncourageSpent"));
    const roller = SpendResults.rollerActor(message);
    await actor.update({ "flags.starwarsffg.encouragedCards": [...(actor.flags?.starwarsffg?.encouragedCards ?? []).slice(-10), message.id] });
    await chargeStrain(actor, 1);
    await this._encourage(actor, roller, true);
    for (const button of document.querySelectorAll(`[data-message-id="${message.id}"] .ffg-talent-action-button`)) if (button.dataset.talentAction === key) button.remove();
    return postLines([t("Done.Encouraged", { name: nameOf(actor), ally: nameOf(roller) })], { speaker: speakerOf(actor), whisperLike: message, icon: "fa-solid fa-comment-dots" });
  }

  static _encourage(actor, ally, boost) {
    return mark(ally, { key: VMARK.encouraged, name: t("Marker.Encouraged", { name: nameOf(actor) }), img: "icons/svg/upgrade.svg", changes: boost ? skillChanges(ally, "boost", 1) : [], flags: { encouragedBy: actor.uuid }, life: { once: true, encounter: true } });
  }

  /** The Assist maneuver is assistance too, for the Improved and Supreme talents; its boost die is the maneuver's own. */
  static async recordAssist(actor, ally) {
    if (!this.enabled || !ally || !(has(actor, improved(WORDS)) || has(actor, supreme(WORDS))) || marker(ally, VMARK.encouraged)) return;
    await this._encourage(actor, ally, false);
  }

  /** Improved: the check succeeded, so both recover a strain. On the client of whoever gave the assistance. */
  static async _onEncouragedCheck(message) {
    const by = message.flags?.starwarsffg?.encouraged?.by;
    const actor = by ? await fromUuid(by).catch(() => null) : null;
    if (!actor || !succeeded(message) || !speaksFor(actor) || !has(actor, improved(WORDS)) || used(actor, improved(WORDS), "round")) return;
    const ally = SpendResults.rollerActor(message);
    await stampUse(actor, improved(WORDS), "round");
    const own = await recover(actor, "strain", 1);
    const theirs = ally ? await recover(ally, "strain", 1) : 0;
    if (own + theirs > 0) await postLines([t("Done.EncouragedBoth", { name: nameOf(actor), ally: nameOf(ally) })], { speaker: speakerOf(actor), whisperLike: message, icon: "fa-solid fa-comment-dots" });
  }

  /** Supreme: the Talent Reroll with the character's own Charm or Leadership (helpers/talent-rerolls.js). */
  static rerollEntry(message, user = game.user) {
    const by = message?.flags?.starwarsffg?.encouraged?.by;
    const actor = this.enabled && by ? fromUuidSync(by, { strict: false }) : null;
    if (!actor || !has(actor, supreme(WORDS))) return null;
    if (!(SpendResults.canSpend(user, message) || actor.testUserPermission(user, "OWNER"))) return null;
    const dice = (key) => {
      const skill = actor.system?.skills?.[key];
      const c = charOf(actor, skill?.characteristic);
      const r = nat(skill?.rank);
      return Math.max(c, r) * 10 + Math.min(c, r);
    };
    const skill = ["Charm", "Leadership"].map((name) => skillKeyIn(actor.system?.skills ?? {}, name)).filter(Boolean).sort((a, b) => dice(b) - dice(a))[0];
    if (!skill) return null;
    return { key: "encouraging-words-supreme", talent: supreme(WORDS), kind: "encouraging", actor, skill, period: "session", used: used(actor, supreme(WORDS), "session") };
  }

  /* -------------------------------------------- */
  /*  Prime Positions                             */
  /* -------------------------------------------- */

  static async _onCover(actor) {
    const own = tokenOf(actor);
    const ranks = Math.max(talentRanks(actor, POSITIONS), 0, ...(own ? tokensNear(own, { side: "ally", band: "short" }).map((token) => talentRanks(token.actor, POSITIONS)) : []));
    if (ranks) await mark(actor, { key: VMARK.positions, name: t("Marker.Positions", { count: ranks }), img: "icons/svg/shield.svg", flags: { coverSoak: ranks } });
  }

  /* -------------------------------------------- */
  /*  Vehicles                                    */
  /* -------------------------------------------- */

  /** What Fine Tuning / Solid Repairs add to a successful Damage Control. */
  static repairBonus(actor, track) {
    return this.enabled ? talentRanks(actor, REPAIR[track]) : 0;
  }

  /** The crew's Improved talents, for the Vehicle Pilot. */
  static vehicleEntries(crew) {
    if (!this.enabled) return [];
    const out = [];
    for (const [key, talent, icon] of [["fineTuning", improved(TUNING), "fa-solid fa-gauge-high"], ["solidRepairs", improved(REPAIRS), "fa-solid fa-shield"]]) {
      for (const actor of crew) if (has(actor, talent)) out.push({ key: `tv-${key}`, talent, actorId: actor.id, label: `${talent} (${actor.name})`, icon, tooltip: t(`Pilot.${key}`) });
    }
    return out;
  }

  /** The Hard Mechanics check, on the vehicle given, the one targeted, or the one the character is aboard. */
  static async repairCheck(actor, key, { vehicle = null, pilot = {} } = {}) {
    const talent = key === "tv-fineTuning" ? improved(TUNING) : improved(REPAIRS);
    vehicle ??= targetsOf(actor).find((token) => token.actor.type === "vehicle")?.actor ?? Collisions.vehicleOf(actor);
    if (!vehicle) return ui.notifications.warn(t("Errors.NoVehicle"));
    if (!(await mayUse(actor, talent, "encounter"))) return;
    return rollTalentCheck(actor, { key, talent, skills: ["Mechanics"], difficulty: 3, period: "encounter", pilot, data: { vehicleUuid: vehicle.uuid } });
  }

  /** The Apply button on that check. */
  static async apply(message, actor, flag) {
    const vehicle = await fromUuid(flag.vehicleUuid ?? "").catch(() => null);
    if (!vehicle) return void ui.notifications.warn(t("Errors.VehicleGone")) ?? null;
    if (!succeeded(message)) return null;
    if (flag.key === "tv-fineTuning") {
      const count = talentRanks(actor, TUNING);
      if (!count) return null;
      await mark(vehicle, { key: VMARK.tuned, name: t("Marker.Tuned", { count }), img: "icons/svg/upgrade.svg", changes: [add("system.stats.systemStrain.max", count)], life: { encounter: true } });
      return { lines: [t("Done.Tuned", { vehicle: vehicle.name, count })] };
    }
    await mark(vehicle, { key: VMARK.armoured, name: t("Marker.Armoured"), img: "icons/svg/shield.svg", changes: [add("system.stats.armour.value", 1)], life: { encounter: true } });
    return { lines: [t("Done.Armoured", { vehicle: vehicle.name })] };
  }

  /** Defensive Driving: one effect on the vehicle, for its best pilot. On the active GM's client only. */
  static async syncDriving(vehicle) {
    if (vehicle?.type !== "vehicle" || !game.users.activeGM?.isSelf) return;
    // with Talent Automation switched off, what it left on the vehicle comes off
    const ranks = !this.enabled ? 0 : Math.max(0, ...vehiclePilots(vehicle).map((pilot) => talentRanks(pilot, DRIVING)));
    const effects = vehicle.effects.filter((effect) => effect.flags?.starwarsffg?.tool === VMARK.driving);
    if (!ranks) return effects.length ? vehicle.deleteEmbeddedDocuments("ActiveEffect", effects.map((effect) => effect.id)) : null;
    if (effects.length && Number(effects[0].flags.starwarsffg.ranks) === ranks) return null;
    // a small ship has no sides to defend
    const sides = nat(vehicle.system?.stats?.silhouette?.value) >= 5;
    const changes = ZONES.filter((zone) => ["fore", "aft"].includes(zone) || sides).map((zone) => add(`system.stats.shields.${zone}`, ranks));
    const name = t("Marker.Driving", { count: ranks });
    if (effects.length) {
      await effects[0].update({ name, "flags.starwarsffg.ranks": ranks });
      return ModifierHelpers.updateEffectChanges(effects[0], changes);
    }
    return vehicle.createEmbeddedDocuments("ActiveEffect", [{ name, img: "icons/svg/shield.svg", changes, disabled: false, transfer: false, flags: { starwarsffg: { tool: VMARK.driving, ranks } } }]);
  }

  static _syncDrivenBy(actor) {
    if (!game.users.activeGM?.isSelf) return;
    for (const vehicle of game.actors) {
      if (vehicle.type !== "vehicle" || !(vehicle.flags?.starwarsffg?.crew ?? []).some?.((member) => member?.actor_id === actor.id)) continue;
      this.syncDriving(vehicle).catch((err) => CONFIG.logger?.warn?.("Defensive Driving failed", err));
    }
  }

  /* -------------------------------------------- */

  /** The turn each crippled character last paid for a move in. */
  static _moved = new Map();

  static async _onMove(document) {
    const actor = document.actor;
    const combat = activeCombat();
    if (!combat?.started || !marker(actor, VMARK.crippled)) return;
    const turn = `${combat.id}:${combat.round}:${slotKey(combat.turns?.[combat.turn])}`;
    if (this._moved.get(actor.uuid) === turn) return;
    this._moved.set(actor.uuid, turn);
    await chargeStrain(actor, 1);
    await postLines([t("Done.CrippledMove", { name: document.name })], { speaker: ChatMessage.getSpeaker({ token: document }), whisperLike: document.hidden ? { whisper: ChatMessage.getWhisperRecipients("GM") } : null, icon: "fa-solid fa-person-falling" });
  }

  /** Call once, at ready. */
  static register() {
    const quietly = (promise, what) => Promise.resolve(promise).catch((err) => CONFIG.logger?.warn?.(`${what} failed`, err));
    if (game.users.activeGM?.isSelf) for (const vehicle of game.actors) if (vehicle.type === "vehicle") quietly(this.syncDriving(vehicle), DRIVING);
    if (!this.enabled) return;
    Hooks.on("updateToken", (document, changes, _options, userId) => {
      if (userId === game.user.id && ("x" in changes || "y" in changes)) quietly(this._onMove(document), CRIPPLING);
    });
    Hooks.on("createChatMessage", (message) => {
      if (message.flags?.starwarsffg?.encouraged) quietly(this._onEncouragedCheck(message), WORDS);
    });
    const cover = (effect) => effect.parent instanceof Actor && effect.statuses?.has?.(STATUS.cover);
    Hooks.on("createActiveEffect", (effect, _options, userId) => {
      if (userId === game.user.id && cover(effect)) quietly(this._onCover(effect.parent), POSITIONS);
    });
    Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
      if (userId === game.user.id && cover(effect) && marker(effect.parent, VMARK.positions)) quietly(applyToTargetActor(effect.parent, { type: "remove-marker", key: VMARK.positions }), POSITIONS);
    });
    // who pilots what, and how well
    Hooks.on("updateActor", (actor, changes) => {
      if (actor.type === "vehicle" && foundry.utils.hasProperty(changes, "flags.starwarsffg.crew")) quietly(this.syncDriving(actor), DRIVING);
    });
    for (const hook of ["createItem", "updateItem", "deleteItem"]) {
      Hooks.on(hook, (item) => {
        if (["talent", "specialization", "ability", "species"].includes(item.type) && item.parent instanceof Actor && item.parent.type !== "vehicle") this._syncDrivenBy(item.parent);
      });
    }
  }
}
