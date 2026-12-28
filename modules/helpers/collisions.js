/**
 * Vehicle collisions, as the rulebooks have them: a glancing blow (minor) or a head-on hit (major) gives every vehicle
 * involved a single Critical Hit. A minor one takes the defense of the zone that is hit x 10 off the roll, a major one
 * x 5; a result of zero or less means the shields took it and there is no Critical Hit. Critical Hits a vehicle already
 * has add their usual +10. With several zones, which one is hit is the GM's call, and the GM may let a very large
 * vessel ignore a very small one: both are asked in the window.
 *
 * Opened from the Vehicle Pilot's Collision button, from its Ram button with a vehicle targeted (people and creatures
 * are rammed by the house rule, helpers/ramming.js), and by the GM from Spend Results: a despair on a Piloting check is
 * a minor collision with something close by, a despair on one that failed a major one.
 * A vehicle group loses one ship, as it does to any Critical Hit.
 */
import CriticalRollerFFG from "./critical-roller.js";
import ItemRules from "./item-rules.js";
import { isVehicleGroup } from "./minions.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";
import TalentUpgrades from "./talent-upgrades.js";
import GearRules from "./gear-rules.js";

const ZONES = ["fore", "port", "starboard", "aft"];
const PER_DEFENSE = { minor: 10, major: 5 };
const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Collision.${key}`, data) : game.i18n.localize(`SWFFG.Collision.${key}`));

export default class Collisions {
  /** The other vehicles on the scene, the ones this user targets first and ticked. */
  static others(except = null) {
    const found = new Map();
    const add = (token, on) => {
      const actor = token?.actor;
      if (actor?.type !== "vehicle" || actor.uuid === except?.uuid || found.has(actor.uuid)) return;
      if ((token.document ?? token).hidden && !game.user.isGM) return;
      found.set(actor.uuid, { actor, name: token.name || actor.name, on });
    };
    for (const token of game.user.targets ?? []) add(token, true);
    for (const token of canvas?.scene?.tokens ?? []) add(token, false);
    return [...found.values()];
  }

  /**
   * Ask how hard it was and who was in it, then roll.
   * @param {?Actor} vehicle            the vehicle that ran into something
   * @param {object} [options]
   * @param {"minor"|"major"} [options.kind]
   */
  static async open(vehicle, { kind = "minor" } = {}) {
    const involved = [...(vehicle ? [{ actor: vehicle, name: vehicle.name, on: true }] : []), ...this.others(vehicle)];
    if (!involved.length) return ui.notifications.warn(t("NoVehicle"));
    const mayView = (actor) => game.user.isGM || actor.testUserPermission(game.user, "OBSERVER");
    const rows = involved
      .map(({ actor, name, on }, index) => {
        const shields = actor.system?.stats?.shields ?? {};
        const zones = ZONES.map((zone) => `<option value="${zone}">${escapeHTML(game.i18n.localize(`SWFFG.VehiclePilot.Zone.${zone}`))}${mayView(actor) ? ` (${n(shields[zone])})` : ""}</option>`).join("");
        return `<div class="form-group"><label style="flex:2;"><input type="checkbox" name="hit-${index}" ${on ? "checked" : ""} /> ${escapeHTML(name)}</label><select name="zone-${index}" style="flex:1;">${zones}</select></div>`;
      })
      .join("");
    const answer = await DialogV2.wait({
      window: { title: t("Title"), icon: "fas fa-car-burst" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 440 },
      content: `
        <div class="form-group"><label>${escapeHTML(t("How"))}</label><select name="kind">
          <option value="minor" ${kind === "minor" ? "selected" : ""}>${escapeHTML(t("Minor"))}</option>
          <option value="major" ${kind === "major" ? "selected" : ""}>${escapeHTML(t("Major"))}</option></select></div>
        ${rows}
        <p class="notes">${escapeHTML(t("Hint"))}</p>`,
      buttons: [
        {
          action: "ok",
          icon: "fas fa-car-burst",
          label: t("Roll"),
          default: true,
          callback: (_e, _b, dialog) => {
            const root = dialog.element;
            return {
              kind: root.querySelector("[name=kind]").value === "major" ? "major" : "minor",
              hits: involved.map((_entry, index) => ({ on: root.querySelector(`[name=hit-${index}]`).checked, zone: root.querySelector(`[name=zone-${index}]`).value })),
            };
          },
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object") return;
    for (const [index, { actor, name }] of involved.entries()) {
      const { on, zone } = answer.hits[index];
      // Crash Through: the armor of the vehicle that ran into it (helpers/talent-upgrades.js)
      if (on) await this.strike(actor, { name, zone, kind: answer.kind, instigator: actor === vehicle, crash: actor === vehicle ? 0 : TalentUpgrades.crashThrough(vehicle) });
    }
  }

  /** One vehicle's Critical Hit. */
  static async strike(actor, { name = actor.name, zone, kind, crash = 0, instigator = false }) {
    const roller = new CriticalRollerFFG({
      applyContext: { critType: "criticaldamage", preferredTableName: "Critical Damage", targetName: name, actorUuid: actor.uuid },
    });
    const table = roller._resolveApplyTable();
    if (!table) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.NoTable"));

    const existing = actor.items.filter((item) => item.type === "criticaldamage").length;
    // Ram Attachment, Reinforced Cowlings (helpers/gear-rules.js)
    const fitted = GearRules.collision(actor);
    const defense = n(actor.system?.stats?.shields?.[zone]) + (instigator ? fitted.defence : 0);
    const own = ItemRules.incomingCritRoll(actor);
    const breakdown = [];
    if (existing) breakdown.push({ label: t("Existing"), count: existing, contribution: existing * 10 });
    if (defense) breakdown.push({ label: t("Defense", { zone: game.i18n.localize(`SWFFG.VehiclePilot.Zone.${zone}`) }), count: defense, contribution: -defense * PER_DEFENSE[kind] });
    if (crash) breakdown.push({ label: "Crash Through", count: null, contribution: crash });
    if (fitted.crit) breakdown.push({ label: game.i18n.localize("SWFFG.GearRules.Line.fitted"), count: null, contribution: -fitted.crit });
    if (own) breakdown.push({ label: t("Own"), count: null, contribution: own });
    const modifier = breakdown.reduce((sum, line) => sum + line.contribution, 0);
    const roll = await new Roll(modifier ? `1d100 ${modifier > 0 ? "+" : "-"} ${Math.abs(modifier)}` : "1d100").evaluate();
    const title = t(kind === "major" ? "MajorFor" : "MinorFor", { name });

    if (roll.total <= 0) return roll.toMessage({ speaker: { alias: name }, flavor: `${title} ${t("Absorbed", { name })}` });
    if (isVehicleGroup(actor)) {
      await roll.toMessage({ speaker: { alias: name }, flavor: title });
      return applyToTargetActor(actor, { type: "destroy-ship" });
    }
    const critical = await roller._resolveTableCritical(table, roll.total);
    if (!critical) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.NoTable"));
    await ChatMessage.create({ speaker: { alias: name }, content: `<i>${escapeHTML(title)}</i>` });
    const ok = await CriticalRollerFFG.applyCriticalTo(actor.uuid, critical);
    return CriticalRollerFFG.postResults({
      critType: "criticaldamage",
      modifier,
      breakdown,
      results: [{ roll, die: roll.dice?.[0]?.total ?? roll.total - modifier, total: roll.total, critical }],
      appliedTo: ok ? name : null,
      target: { actorUuid: actor.uuid, targetName: name, sourceMessageId: null },
    });
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  /** The vehicle a character is in the crew of: one on this scene first. */
  static vehicleOf(actor) {
    const aboard = (vehicle) => vehicle?.type === "vehicle" && (vehicle.flags?.starwarsffg?.crew ?? []).some?.((member) => member?.actor_id === actor?.id);
    return (canvas?.scene?.tokens ?? []).find((token) => aboard(token.actor))?.actor ?? game.actors.find(aboard) ?? null;
  }

  /** A despair on a Piloting check: a collision, a major one when the check failed. */
  static spendOptions(message, { roller } = {}) {
    if (!/^pilot/i.test(String(message.flags?.starwarsffg?.check?.skill ?? ""))) return [];
    const kind = n(message.rolls?.[0]?.ffg?.success) > 0 ? "minor" : "major";
    return [
      {
        id: "collision",
        group: "table",
        title: t(kind === "major" ? "Major" : "Minor"),
        description: t(kind === "major" ? "SpendMajor" : "SpendMinor"),
        costs: { despair: 1 },
        automation: { type: "collision", kind, actor: roller?.uuid ?? null },
      },
    ];
  }

  /** The window opens for the GM who spent it; the spend does not wait for it. */
  static automate(automation, roller) {
    const vehicle = roller?.type === "vehicle" ? roller : this.vehicleOf(roller);
    this.open(vehicle, { kind: automation.kind });
    return { summary: t(automation.kind === "major" ? "SummaryMajor" : "SummaryMinor") };
  }
}
