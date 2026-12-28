/**
 * Vehicle Pilot: the Character Pilot's panel for a ship or vehicle (Edge of the Empire p.241-243,
 * Age of Rebellion ch.7). Opened on a vehicle token, by its owner or by anyone registered in its crew.
 *
 * It tracks the vehicle's speed and its Pilot Only maneuvers for the round (silhouette 1-4: one, and a
 * second for 2 system strain; silhouette 5+: one), and runs the starship maneuvers and actions:
 *   Accelerate / Decelerate  speed +1 / -1, within 0 and the maximum
 *   Fly / Drive              a Pilot Only maneuver, for the count
 *   Punch It                 straight to maximum speed, 1 system strain per point gained (silhouette 1-4)
 *   Evasive Maneuvers        attacks at the vehicle and by it are upgraded once until the end of the
 *                            pilot's next turn (silhouette 1-4, speed 3+)
 *   Stay on Target           attacks by the vehicle and at it are upgraded (ability) once until the end
 *                            of the pilot's next turn (silhouette 1-4, speed 3+)
 *   Angle Deflector Shields  one point of defence from one zone to another (any crew member)
 *   Gain the Advantage       a Piloting check, difficulty by the relative speed of the targeted vehicle;
 *                            on a success the vehicle ignores Evasive Maneuvers (its own and that ship's)
 *                            until the end of the next round (silhouette 1-4, speed 4+)
 *   Damage Control           a Mechanics check, difficulty by how damaged the vehicle is: system strain
 *                            (1 per success), hull trauma (1 per success, once per encounter) or a
 *                            Critical Hit (difficulty its severity; repaired on a success)
 *   Ram                      house rule: the driver's combat check against the one targeted person or
 *                            creature, rolled as a weapon (helpers/ramming.js); the pilot's action
 *   Collision                minor or major, with the terrain or the targeted vehicles (helpers/collisions.js)
 * The maneuver statuses are read by the roll builder (DiceHelpers.vehicleManeuvers).
 *
 * Writes to a vehicle the user does not own go through the GM bridge.
 */
import CrewActions from "../helpers/crew-actions.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import TalentAutomation from "../helpers/talent-automation.js";
import { applyToTargetActor } from "../helpers/gm-bridge.js";
import { VEHICLE_STATUS, findStatusEffect, statusLabel } from "../helpers/status-effects.js";
import { activeCombat } from "../helpers/combat-turns.js";
import { escapeHTML, loc } from "../helpers/html.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import Ramming from "../helpers/ramming.js";
import Collisions from "../helpers/collisions.js";
import RangeBands from "../helpers/range-bands.js";
import TalentReactions from "../helpers/talent-reactions.js";
import TalentVeterans from "../helpers/talent-veterans.js";
import TalentUpgrades from "../helpers/talent-upgrades.js";
import CheckOutcome from "../dice/check-outcome.js";

const FLAG = "vehiclePilot";
const COUNTER = "recoveryEncounter";
const ZONES = ["fore", "port", "starboard", "aft"];
const EXTRA_PILOT_STRAIN = 2;

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.VehiclePilot.${key}`, data) : game.i18n.localize(`SWFFG.VehiclePilot.${key}`));

/** The crew list of a vehicle: `[{actor_id, actor_name, role}]`. */
function crewOf(vehicle) {
  const crew = vehicle?.flags?.starwarsffg?.crew;
  return Array.isArray(crew) ? crew.filter((member) => game.actors.get(member?.actor_id)) : [];
}

export default class VehiclePilot {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableVehiclePilot");
  }

  /** May this user run the vehicle from the panel? Its owner, a GM, or the player of a crew member. */
  static canPilot(actor) {
    if (actor?.type !== "vehicle") return false;
    try {
      if (!this.enabled) return false;
    } catch (err) {
      return false;
    }
    if (game.user.isGM || actor.isOwner) return true;
    return crewOf(actor).some((member) => game.actors.get(member.actor_id)?.isOwner);
  }

  /** This round's record: Pilot Only maneuvers and whether the Pilot Only action is used. */
  static state(vehicle) {
    const combat = activeCombat();
    const key = combat?.started ? `${combat.id}:${combat.round}` : "free";
    const stored = vehicle.getFlag("starwarsffg", FLAG);
    // the encounter whose hull Damage Control has been used outlives the round
    const hull = stored?.hull ?? null;
    if (!stored || stored.key !== key) return { key, maneuvers: 0, extra: 0, action: false, hull };
    return { key, maneuvers: n(stored.maneuvers), extra: n(stored.extra), action: !!stored.action, hull };
  }

  static async saveState(vehicle, state) {
    return applyToTargetActor(vehicle, { type: "vehicle-pilot", state });
  }

  static silhouette(vehicle) {
    return n(vehicle.system?.stats?.silhouette?.value) || 1;
  }

  static small(vehicle) {
    return this.silhouette(vehicle) <= 4;
  }

  /** Pilot Only maneuvers the vehicle may take this round: 1, +1 for 2 system strain at silhouette 1-4. */
  static pilotCapacity(vehicle, state) {
    return 1 + (this.small(vehicle) ? state.extra : 0);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** The panel's body for a vehicle. */
  static body(vehicle) {
    const stats = vehicle.system?.stats ?? {};
    const state = this.state(vehicle);
    const capacity = this.pilotCapacity(vehicle, state);
    const speed = n(stats.speed?.value);
    const maxSpeed = n(stats.speed?.max);
    const small = this.small(vehicle);
    const left = state.maneuvers < capacity;
    const canBuy = small && state.extra < 1 && !left;
    const button = (action, label, icon, { disabled = false, active = false, tooltip = "" } = {}) =>
      `<button type="button" data-pilot="vehicle-${action}" class="${active ? "active" : ""}" ${tooltip ? `data-tooltip="${escapeHTML(tooltip)}"` : ""} ${disabled ? "disabled" : ""}><i class="${icon}"></i><span>${escapeHTML(label)}</span></button>`;
    const has = (key) => !!findStatusEffect(vehicle, VEHICLE_STATUS[key]);
    const shields = ZONES.map((zone) => `<span class="ffg-pilot-chip">${loc(`SWFFG.VehiclePilot.Zone.${zone}`)}: <strong>${n(stats.shields?.[zone])}</strong></span>`).join("");
    const statuses = Object.entries(VEHICLE_STATUS)
      .filter(([key]) => has(key))
      .map(([key, statusId]) => `<span class="ffg-pilot-chip">${escapeHTML(statusLabel(statusId))}<a data-pilot="vehicle-clear" data-status="${key}" data-tooltip="${loc("SWFFG.Pilot.RemoveEffect")}"><i class="fa-solid fa-xmark"></i></a></span>`)
      .join("");

    return `
      <section class="ffg-pilot-state">
        <div class="ffg-pilot-stat"><span>${t("Speed")}</span><strong>${speed} / ${maxSpeed}</strong></div>
        <div class="ffg-pilot-stat"><span>${t("SystemStrain")}</span><strong>${n(stats.systemStrain?.value)} / ${n(stats.systemStrain?.max)}</strong></div>
        <div class="ffg-pilot-stat"><span>${t("HullTrauma")}</span><strong>${n(stats.hullTrauma?.value)} / ${n(stats.hullTrauma?.max)}</strong></div>
      </section>
      <div class="ffg-pilot-banner${left ? "" : " blocked"}"><i class="fa-solid fa-jet-fighter"></i> ${loc("SWFFG.VehiclePilot.PilotManeuvers", { used: state.maneuvers, capacity, silhouette: this.silhouette(vehicle) })}${state.action ? ` · ${loc("SWFFG.VehiclePilot.ActionUsed")}` : ""}</div>

      <section class="ffg-pilot-section">
        <h3 data-tooltip="${loc("SWFFG.VehiclePilot.ManeuversHint")}"><i class="fa-solid fa-gauge-high"></i> ${t("Sections.Maneuvers")}</h3>
        <div class="ffg-pilot-grid three">
          ${button("accelerate", t("Accelerate"), "fa-solid fa-angles-up", { disabled: speed >= maxSpeed })}
          ${button("decelerate", t("Decelerate"), "fa-solid fa-angles-down", { disabled: speed <= 0 })}
          ${button("fly", t("Fly"), "fa-solid fa-route", { disabled: speed <= 0 })}
          ${button("punch", t("PunchIt"), "fa-solid fa-rocket", { disabled: !small || speed >= maxSpeed, tooltip: t("PunchItHint") })}
          ${button("evasive", t("Evasive"), "fa-solid fa-wind", { disabled: !small || speed < 3 || has("evasive"), active: has("evasive"), tooltip: t("EvasiveHint") })}
          ${button("stay", t("StayOnTarget"), "fa-solid fa-crosshairs", { disabled: !small || speed < 3 || has("stayOnTarget"), active: has("stayOnTarget"), tooltip: t("StayOnTargetHint") })}
          ${button("extra", t("ExtraManeuver", { cost: EXTRA_PILOT_STRAIN }), "fa-solid fa-forward", { disabled: !canBuy })}
          ${button("reset", t("ResetRound"), "fa-solid fa-rotate-left")}
        </div>
      </section>

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-shield-halved"></i> ${t("Sections.Shields")}</h3>
        <div class="ffg-pilot-chips">${shields}</div>
        <div class="ffg-pilot-grid">${button("angle", t("AngleShields"), "fa-solid fa-arrows-rotate", { tooltip: t("AngleShieldsHint") })}</div>
      </section>

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-burst"></i> ${t("Sections.Actions")}</h3>
        <div class="ffg-pilot-grid">
          ${button("advantage", t("GainAdvantage"), "fa-solid fa-chess-knight", { disabled: !small || speed < 4 || state.action, tooltip: t("GainAdvantageHint") })}
          ${button("damage-control", t("DamageControl"), "fa-solid fa-screwdriver-wrench", { tooltip: t("DamageControlHint") })}
          ${button("ram", game.i18n.localize("SWFFG.Ram.Button"), "fa-solid fa-car-burst", { disabled: speed <= 0 || state.action, tooltip: game.i18n.format("SWFFG.Ram.ButtonHint", Ramming.numbers(speed, this.silhouette(vehicle))) })}
          ${button("collision", game.i18n.localize("SWFFG.Collision.Button"), "fa-solid fa-explosion", { tooltip: game.i18n.localize("SWFFG.Collision.ButtonHint") })}
        </div>
      </section>

      ${CrewActions.html(vehicle, button)}

      ${this._talentSection(vehicle)}

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-wand-magic-sparkles"></i> ${loc("SWFFG.Pilot.Sections.Effects")}</h3>
        <div class="ffg-pilot-chips">${statuses || `<span class="notes">${loc("SWFFG.Pilot.NoEffects")}</span>`}</div>
      </section>`;
  }

  /** The crew's vehicle talents (helpers/talent-reactions.js), for the crew members this user controls. */
  static _talentSection(vehicle) {
    const entries = TalentReactions.vehicleEntries(vehicle);
    if (!entries.length) return "";
    const buttons = entries
      .map((entry) => `<button type="button" data-pilot="vehicle-talent" data-key="${escapeHTML(entry.key)}" data-actor="${escapeHTML(entry.actorId)}" data-tooltip="${escapeHTML(entry.tooltip)}"><i class="${entry.icon}"></i><span>${escapeHTML(entry.label)}</span></button>`)
      .join("");
    return `<section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-hand-sparkles"></i> ${loc("SWFFG.TalentReactions.Vehicle.Section")}</h3>
        <div class="ffg-pilot-grid">${buttons}</div>
      </section>`;
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /**
   * Spend a Pilot Only maneuver. A second one at silhouette 1-4 has to be bought first (Extra Maneuver).
   * @returns {Promise<boolean>}
   */
  static async pilotManeuver(vehicle) {
    const state = this.state(vehicle);
    if (state.maneuvers >= this.pilotCapacity(vehicle, state)) {
      ui.notifications.warn(t(this.small(vehicle) && state.extra < 1 ? "Errors.BuyExtra" : "Errors.NoManeuver"));
      return false;
    }
    state.maneuvers += 1;
    await this.saveState(vehicle, state);
    return true;
  }

  static async changeStats(vehicle, deltas) {
    // High-G Training: a crew member may take system strain as their own strain (helpers/talent-reactions.js)
    const strainKey = "system.stats.systemStrain.value";
    if (deltas[strainKey] > 0) deltas = { ...deltas, [strainKey]: await TalentReactions.highG(vehicle, deltas[strainKey]) };
    const list = Object.entries(deltas)
      .filter(([, delta]) => delta)
      .map(([path, delta]) => ({ path, delta }));
    if (list.length) await applyToTargetActor(vehicle, { type: "damage", deltas: list, floor: true });
  }

  static async onAction(action, data, vehicle) {
    if (action.startsWith("vehicle-crew-")) return CrewActions.onAction(action, data, vehicle, this);
    const stats = vehicle.system?.stats ?? {};
    const speed = n(stats.speed?.value);
    const maxSpeed = n(stats.speed?.max);
    const say = (key, extra = {}) => this.announce(vehicle, t(key, { vehicle: vehicle.name, ...extra }));
    const untilPilotsNextTurn = { untilEndOfNextTurn: true };

    switch (action) {
      case "vehicle-accelerate":
      case "vehicle-decelerate": {
        const delta = action === "vehicle-accelerate" ? 1 : -1;
        const to = Math.clamp(speed + delta, 0, maxSpeed);
        if (to === speed || !(await this.pilotManeuver(vehicle))) return;
        await this.changeStats(vehicle, { "system.stats.speed.value": to - speed });
        return say(delta > 0 ? "Said.Accelerate" : "Said.Decelerate", { speed: to });
      }
      case "vehicle-fly":
        if (!(await this.pilotManeuver(vehicle))) return;
        return say("Said.Fly", { speed });
      case "vehicle-punch": {
        if (speed >= maxSpeed || !this.small(vehicle) || !(await this.pilotManeuver(vehicle))) return;
        const strain = maxSpeed - speed;
        await this.changeStats(vehicle, { "system.stats.speed.value": strain, "system.stats.systemStrain.value": strain });
        return say("Said.PunchIt", { speed: maxSpeed, strain });
      }
      case "vehicle-evasive":
      case "vehicle-stay": {
        const key = action === "vehicle-evasive" ? "evasive" : "stayOnTarget";
        if (findStatusEffect(vehicle, VEHICLE_STATUS[key]) || !(await this.pilotManeuver(vehicle))) return;
        await applyToTargetActor(vehicle, { type: "status", status: { statusId: VEHICLE_STATUS[key], ...untilPilotsNextTurn } });
        // Corellian Slip: allied vehicles close by as well (helpers/talent-upgrades.js)
        if (key === "evasive") for (const wing of await TalentUpgrades.wingmen(vehicle, "Corellian Slip", "Vigilance")) await applyToTargetActor(wing.actor, { type: "status", status: { statusId: VEHICLE_STATUS[key], ...untilPilotsNextTurn } });
        return say(key === "evasive" ? "Said.Evasive" : "Said.StayOnTarget");
      }
      case "vehicle-extra": {
        const state = this.state(vehicle);
        if (!this.small(vehicle) || state.extra >= 1) return;
        state.extra += 1;
        await this.saveState(vehicle, state);
        await this.changeStats(vehicle, { "system.stats.systemStrain.value": EXTRA_PILOT_STRAIN });
        return say("Said.Extra", { strain: EXTRA_PILOT_STRAIN });
      }
      case "vehicle-reset": {
        const state = this.state(vehicle);
        return this.saveState(vehicle, { ...state, maneuvers: 0, extra: 0, action: false });
      }
      case "vehicle-clear": {
        const statusId = VEHICLE_STATUS[data.status];
        if (statusId) await applyToTargetActor(vehicle, { type: "remove-status", statusId });
        return;
      }
      case "vehicle-angle":
        return this.angleShields(vehicle);
      case "vehicle-advantage":
        return this.gainAdvantage(vehicle);
      case "vehicle-damage-control":
        return this.damageControl(vehicle);
      case "vehicle-collision":
        return Collisions.open(vehicle);
      case "vehicle-ram":
        return this.ram(vehicle);
      case "vehicle-talent":
        return TalentReactions.runVehicle(vehicle, data.key, data.actor, { pilotManeuver: (target) => this.pilotManeuver(target), announce: (target, text) => this.announce(target, text) });
    }
  }

  /** Angle Deflector Shields: one point from one zone to another. */
  static async angleShields(vehicle) {
    const shields = vehicle.system?.stats?.shields ?? {};
    const options = (selected) => ZONES.map((zone) => `<option value="${zone}" ${zone === selected ? "selected" : ""}>${loc(`SWFFG.VehiclePilot.Zone.${zone}`)} (${n(shields[zone])})</option>`).join("");
    const answer = await DialogV2.wait({
      window: { title: t("AngleShields") },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="form-group"><label>${t("From")}</label><select name="from">${options("aft")}</select></div>
        <div class="form-group"><label>${t("To")}</label><select name="to">${options("fore")}</select></div>`,
      buttons: [
        { action: "ok", icon: "fas fa-check", label: t("AngleShields"), default: true, callback: (_e, _b, dialog) => ({ from: dialog.element.querySelector("[name=from]").value, to: dialog.element.querySelector("[name=to]").value }) },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object" || answer.from === answer.to) return;
    if (n(shields[answer.from]) < 1) return ui.notifications.warn(t("Errors.NoShield"));
    await this.changeStats(vehicle, { [`system.stats.shields.${answer.from}`]: -1, [`system.stats.shields.${answer.to}`]: 1 });
    return this.announce(vehicle, t("Said.Angle", { vehicle: vehicle.name, from: game.i18n.localize(`SWFFG.VehiclePilot.Zone.${answer.from}`), to: game.i18n.localize(`SWFFG.VehiclePilot.Zone.${answer.to}`) }));
  }

  /** The crew member this user acts through: a crew member they own (a piloting role first for piloting). */
  static async chooseCrew(vehicle, { piloting = false, title = "" } = {}) {
    const roles = game.settings.get("starwarsffg", "arrayCrewRoles") ?? [];
    let crew = crewOf(vehicle).filter((member) => game.user.isGM || game.actors.get(member.actor_id)?.isOwner);
    if (piloting) {
      const pilots = crew.filter((member) => roles.find((role) => role.role_name === member.role)?.use_handling || /pilot|driv/i.test(member.role));
      if (pilots.length) crew = pilots;
    }
    const unique = new Map();
    for (const member of crew) if (!unique.has(member.actor_id)) unique.set(member.actor_id, game.actors.get(member.actor_id));
    if (!unique.size && game.user.character) unique.set(game.user.character.id, game.user.character);
    const actors = [...unique.values()].filter(Boolean);
    if (!actors.length) {
      ui.notifications.warn(t("Errors.NoCrew"));
      return null;
    }
    if (actors.length === 1) return actors[0];
    const options = actors.map((actor) => `<option value="${actor.id}">${escapeHTML(actor.name)}</option>`).join("");
    const id = await DialogV2.wait({
      window: { title },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="form-group"><label>${t("WhoRolls")}</label><select name="who">${options}</select></div>`,
      buttons: [
        { action: "ok", icon: "fas fa-check", label: game.i18n.localize("SWFFG.Pilot.Choose"), default: true, callback: (_e, _b, dialog) => dialog.element.querySelector("[name=who]").value },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    return id && id !== "cancel" ? game.actors.get(id) : null;
  }

  /** Gain the Advantage on the one targeted vehicle. */
  static async gainAdvantage(vehicle) {
    const targets = Array.from(game.user.targets ?? []).filter((token) => token.actor?.type === "vehicle" && token.actor.uuid !== vehicle.uuid);
    if (targets.length !== 1) return ui.notifications.warn(t("Errors.OneVehicle"));
    const target = targets[0];
    const state = this.state(vehicle);
    if (state.action) return ui.notifications.warn(t("Errors.ActionUsed"));
    const pilot = await this.chooseCrew(vehicle, { piloting: true, title: t("GainAdvantage") });
    if (!pilot) return;
    const ours = n(vehicle.system?.stats?.speed?.value);
    const theirs = n(target.actor.system?.stats?.speed?.value);
    // Table 7-3: Speed Advantage Difficulty
    const difficulty = ours > theirs ? 1 : ours === theirs ? 2 : ours === theirs - 1 ? 3 : 4;
    const { pool, options } = await CrewActions.pilotRoll(vehicle, pilot, difficulty);
    const label = game.i18n.localize("SWFFG.VehiclePilot.GainAdvantage");
    await DiceHelpers.displayRollDialog(
      await pilot.sheet.getData(),
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      label,
      { name: label, type: "skill" },
      t("Flavor.Advantage", { vehicle: vehicle.name, target: target.name }),
      undefined,
      {
        ...options,
        rangeNotice: { lines: [...(options.rangeNotice?.lines ?? []), t("Notice.Advantage", { ours, theirs, difficulty: game.i18n.localize(`SWFFG.Difficulty${["Simple", "Easy", "Average", "Hard", "Daunting"][difficulty]}`) })], warnings: [] },
        outcome: { type: "gainAdvantage", data: { actorUuid: pilot.uuid, vehicleUuid: vehicle.uuid, targetUuid: target.actor.uuid, targetName: target.name } },
        // the Pilot Only action is spent once the check is actually made
        onRolled: () => this._actionSpent(vehicle),
      }
    );
  }

  static async _actionSpent(vehicle) {
    const fresh = (await fromUuid(vehicle.uuid)) ?? vehicle;
    await this.saveState(fresh, { ...this.state(fresh), action: true });
  }

  /** What the vehicle's checks do, and do again when rerolled. Call once at ready. */
  static register() {
    const aboard = (apply) => async (data, ctx) => {
      const vehicle = await fromUuid(data.vehicleUuid);
      if (vehicle) await apply(vehicle, data, ctx);
    };
    CheckOutcome.define("gainAdvantage", aboard(async (vehicle, { targetUuid, targetName }, { ffg }) => {
      if (n(ffg.success) < 1) return this.announce(vehicle, t("Said.AdvantageFailed", { vehicle: vehicle.name, target: targetName }));
      const status = () => ({ type: "status", status: { statusId: VEHICLE_STATUS.gainedAdvantage, rounds: 1, flags: { advantageOver: targetUuid } } });
      await applyToTargetActor(vehicle, status());
      // Form On Me
      for (const wing of await TalentUpgrades.wingmen(vehicle, "Form On Me", "Leadership")) await applyToTargetActor(wing.actor, status());
      return this.announce(vehicle, t("Said.Advantage", { vehicle: vehicle.name, target: targetName }));
    }));
    CheckOutcome.define("damageControl", aboard((vehicle, data, { ffg }) => this._repaired(vehicle, data, n(ffg.success))));
    CheckOutcome.define("ram", aboard((vehicle, _data, { message, roll }) => Ramming.afterRoll(vehicle, message, roll, (actor, text) => this.announce(actor, text))));
  }

  /** What a Damage Control check came to. */
  static async _repaired(vehicle, { actorUuid, what, critId }, successes) {
    const mechanic = await fromUuid(actorUuid);
    if (!mechanic) return;
    if (!successes) return this.announce(vehicle, t("Said.RepairFailed", { vehicle: vehicle.name, name: mechanic.name }));
    if (what === "strain") {
      // Fine Tuning (helpers/talent-veterans.js)
      const amount = Math.min(successes + TalentVeterans.repairBonus(mechanic, "strain"), n(vehicle.system?.stats?.systemStrain?.value));
      await this.changeStats(vehicle, { "system.stats.systemStrain.value": -amount });
      return this.announce(vehicle, t("Said.RepairStrain", { vehicle: vehicle.name, name: mechanic.name, amount }));
    }
    if (what === "hull") {
      // Solid Repairs
      const amount = Math.min(successes + TalentVeterans.repairBonus(mechanic, "hull"), n(vehicle.system?.stats?.hullTrauma?.value));
      await this.changeStats(vehicle, { "system.stats.hullTrauma.value": -amount });
      return this.announce(vehicle, t("Said.RepairHull", { vehicle: vehicle.name, name: mechanic.name, amount }));
    }
    const crit = vehicle.items.get(critId);
    if (!crit) return;
    await applyToTargetActor(vehicle, { type: "heal-crit", itemIds: [crit.id] });
    return this.announce(vehicle, t("Said.RepairCrit", { vehicle: vehicle.name, name: mechanic.name, crit: crit.name }));
  }

  /** The encounter a hull repair is counted in. */
  static _encounter() {
    const combat = activeCombat();
    if (combat?.started) return `c:${combat.id}`;
    try {
      return `e:${n(game.settings.get("starwarsffg", COUNTER)) || 1}`;
    } catch (err) {
      return "e:1";
    }
  }

  /** Whether hull trauma has been worked on this encounter: one try, by Damage Control or Manual Repairs. */
  static hullDone(vehicle) {
    return this.state(vehicle).hull === this._encounter();
  }

  static async markHullDone(vehicle) {
    const fresh = (await fromUuid(vehicle.uuid)) ?? vehicle;
    return this.saveState(fresh, { ...this.state(fresh), hull: this._encounter() });
  }

  /** Damage Control: repair system strain, hull trauma or a Critical Hit with a Mechanics check. */
  static async damageControl(vehicle) {
    const stats = vehicle.system?.stats ?? {};
    const level = (value, max) => (value > max ? 3 : value >= max / 2 ? 2 : 1);
    const strain = n(stats.systemStrain?.value);
    const hull = n(stats.hullTrauma?.value);
    const hullDone = this.hullDone(vehicle);
    const crits = vehicle.items.filter((item) => item.type === "criticaldamage");
    const choices = [];
    if (strain) choices.push({ value: "strain", label: t("Repair.Strain", { value: strain, difficulty: this._difficultyName(level(strain, n(stats.systemStrain?.max))) }) });
    if (hull && !hullDone) choices.push({ value: "hull", label: t("Repair.Hull", { value: hull, difficulty: this._difficultyName(level(hull, n(stats.hullTrauma?.max))) }) });
    for (const crit of crits) choices.push({ value: `crit:${crit.id}`, label: t("Repair.Crit", { name: crit.name, difficulty: this._difficultyName(n(crit.system?.severity) || 1) }) });
    if (!choices.length) return ui.notifications.info(t(hull && hullDone ? "Errors.HullDone" : "Errors.NothingToRepair"));

    const choice = await DialogV2.wait({
      window: { title: t("DamageControl") },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="form-group"><label>${t("Repair.What")}</label><select name="what">${choices.map((c) => `<option value="${escapeHTML(c.value)}">${escapeHTML(c.label)}</option>`).join("")}</select></div>
        ${hull && hullDone ? `<p class="notes">${t("Errors.HullDone")}</p>` : ""}`,
      buttons: [
        { action: "ok", icon: "fas fa-screwdriver-wrench", label: t("DamageControl"), default: true, callback: (_e, _b, dialog) => dialog.element.querySelector("[name=what]").value },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!choice || choice === "cancel") return;
    const mechanic = await this.chooseCrew(vehicle, { title: t("DamageControl") });
    if (!mechanic) return;

    let difficulty = 1;
    let crit = null;
    if (choice === "strain") difficulty = level(strain, n(stats.systemStrain?.max));
    else if (choice === "hull") difficulty = level(hull, n(stats.hullTrauma?.max));
    else {
      crit = vehicle.items.get(choice.slice(5));
      difficulty = n(crit?.system?.severity) || 1;
    }
    const skill = mechanic.system?.skills?.Mechanics ? "Mechanics" : Object.keys(mechanic.system?.skills ?? {}).find((key) => /mechanic/i.test(key)) ?? "Mechanics";
    const rolled = await DiceHelpers.assemblePool({ actorData: mechanic.system, baseSkillKey: skill, baseDifficulty: difficulty });
    // Signature Vehicle: the character's Mechanics checks on its own vehicle are upgraded once
    const signature = TalentAutomation.signatureUpgrade(mechanic, vehicle);
    if (signature) rolled.dicePool.upgrade(signature);
    const label = game.i18n.localize(rolled.label ?? skill);
    await DiceHelpers.displayRollDialog(
      await mechanic.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label ?? skill,
      { name: label, type: "skill" },
      t("Flavor.DamageControl", { vehicle: vehicle.name }) + (signature ? ` ${game.i18n.localize("SWFFG.TalentAutomation.SignatureVehicle.Flavor")}` : ""),
      undefined,
      {
        outcome: { type: "damageControl", data: { actorUuid: mechanic.uuid, vehicleUuid: vehicle.uuid, what: crit ? "crit" : choice, critId: crit?.id ?? null } },
        // one attempt at the hull per encounter, success or not
        onRolled: async () => choice === "hull" && this.markHullDone(vehicle),
      }
    );
  }

  /**
   * Ram (house rule, helpers/ramming.js): the driver's combat check against the one targeted person or
   * creature, rolled as a weapon so the card's Apply Damage / Apply Crit / Spend Results / Apply Blast work.
   */
  static async ram(vehicle) {
    // one ram at a time per vehicle: the pilot's action is only marked once the check is rolled
    if (this._ramming.has(vehicle.uuid)) return;
    this._ramming.add(vehicle.uuid);
    try {
      return await this._ram(vehicle);
    } finally {
      this._ramming.delete(vehicle.uuid);
    }
  }

  static _ramming = new Set();

  static async _ram(vehicle) {
    const r = (key, data) => (data ? game.i18n.format(`SWFFG.Ram.${key}`, data) : game.i18n.localize(`SWFFG.Ram.${key}`));
    // exactly the one token: the roll records every target, and Apply Damage / Apply Blast act on the first
    const targets = Array.from(game.user.targets ?? []);
    const target = targets[0];
    if (targets.length !== 1 || !target?.actor || target.actor.uuid === vehicle.uuid || target.actor === vehicle) {
      return ui.notifications.warn(r("Errors.OneTarget"));
    }
    // another vehicle: the rulebook's head-on collision (helpers/collisions.js)
    if (target.actor.type === "vehicle") return Collisions.open(vehicle, { kind: "major" });
    if (!Ramming.allowedTarget(target.actor)) return Ramming.refuseVehicle();
    const speed = n(vehicle.system?.stats?.speed?.value);
    if (speed < 1) return ui.notifications.warn(r("Errors.Stopped"));
    if (this.state(vehicle).action) return ui.notifications.warn(t("Errors.ActionUsed"));

    const silhouette = this.silhouette(vehicle);
    const numbers = Ramming.numbers(speed, silhouette);
    const strain = Ramming.strainFor(vehicle, target);
    // a tick box: whether the vehicle is big enough to hit several is the table's call; it starts ticked
    // against a minion group, or for a vehicle of silhouette 3 or more
    const blastDefault = target.actor.type === "minion" || silhouette >= 3;
    const details = [
      r("Dialog.Damage", { damage: numbers.damage, speed, silhouette }),
      r("Dialog.Critical", { bonus: numbers.critBonus }),
      strain ? r("Dialog.Strain", { vehicle: vehicle.name, strain, target: target.name }) : r("Dialog.NoStrain", { vehicle: vehicle.name }),
    ];
    const answer = await DialogV2.wait({
      window: { title: r("Dialog.Title", { target: target.name }) },
      classes: ["dialog", "starwarsffg"],
      content: `${details.map((line) => `<p style="margin:0 0 4px;">${escapeHTML(line)}</p>`).join("")}
        <div class="form-group"><label><input type="checkbox" name="blast" ${blastDefault ? "checked" : ""} /> ${escapeHTML(r("Dialog.Blast", { rank: numbers.blast }))}</label></div>
        <p class="notes">${escapeHTML(r("Dialog.BlastHint"))}</p>`,
      buttons: [
        { action: "ok", icon: "fas fa-car-burst", label: r("Button"), default: true, callback: (_e, _b, dialog) => ({ blast: !!dialog.element.querySelector("[name=blast]")?.checked }) },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object") return;

    const driver = await this.chooseCrew(vehicle, { piloting: true, title: r("Button") });
    if (!driver) return;
    const itemData = Ramming.itemData(vehicle, { speed, silhouette, blast: answer.blast, target, driver });

    // the vehicle's piloting check (handling included), facing the target as a melee attack does
    const { pool, options } = await CrewActions.pilotRoll(vehicle, driver, 2);
    const melee = { value: "Melee" };
    const asAttack = { type: "weapon", actor: vehicle };
    pool.setback += DiceHelpers.getDefenseDice(melee, asAttack);
    pool.upgradeDifficulty(DiceHelpers.getDefenseUpgrades(melee, asAttack));
    pool.upgrade(DiceHelpers.getAbilityUpgrades(melee, asAttack));

    const warnings = [];
    try {
      const token = RangeBands.tokenFor(vehicle);
      if (token && RangeBands.measure(token, target).band !== "engaged") warnings.push(r("Notice.NotEngaged", { vehicle: vehicle.name, target: target.name }));
    } catch (err) {
      // nothing measured, nothing said
    }
    const skill = Ramming.skillLabel(vehicle, driver);
    const label = itemData.name;
    await DiceHelpers.displayRollDialog(
      await driver.sheet.getData(),
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      skill,
      itemData,
      r("Flavor", { vehicle: vehicle.name, target: target.name }),
      undefined,
      {
        ...options,
        rangeNotice: { lines: [...(options.rangeNotice?.lines ?? []), r("Notice.Melee"), ...details.slice(0, 1)], warnings },
        outcome: { type: "ram", data: { actorUuid: driver.uuid, vehicleUuid: vehicle.uuid } },
        // the pilot's action is spent once the check is actually made
        onRolled: () => this._actionSpent(vehicle),
      }
    );
  }

  static _difficultyName(value) {
    return game.i18n.localize(`SWFFG.Difficulty${["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"][Math.clamp(value, 0, 5)]}`);
  }

  /** A short line in chat for what the vehicle did. */
  static async announce(vehicle, text) {
    await ChatMessage.create({
      speaker: { alias: vehicle.name },
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-jet-fighter"></i> ${escapeHTML(text)}</div></div>`,
    });
  }
}
