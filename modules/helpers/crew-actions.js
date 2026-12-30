/**
 * What the crew of a ship or vehicle can do besides flying and shooting (Age of Rebellion p.240-247), from the Vehicle Pilot:
 *
 *   Table 7-4            Plot Course, Copilot, Jamming, Boost Shields, Manual Repairs, Fire Discipline, Scan the Enemy, Slice
 *                        Enemy's Systems, Spoof Missiles: a check by a crew member, whose success does its work at once
 *   Barrages             Blanket, Concentrated and Overwhelming (silhouette 5+, speed 0-3, two weapons of a type)
 *   Droid Brain          a check with the skills built into an attachment (`flags.starwarsffg.innateSkills`, written by the
 *                        importer; importers/item-attachments.js): the brain's own characteristic of 0 and its ranks
 *   Chase                a competitive Piloting check between the crews of two vehicles (helpers/competitive-check.js)
 *   Astrogation          the check to jump, its difficulty worked out from Table 7-13, and the time the trip takes (7-14)
 *   Spending             Tables 7-6 and 7-7: what a check aboard a vehicle can buy that a personal one cannot
 *
 * What lasts is a marker on a vehicle ("talent-crew-..."), so gm-bridge can take it off for a player; the ones for "the
 * next" check are used up by it. A vehicle makes no checks itself: its Next Check statuses reach whoever rolls for it.
 */
import DiceHelpers from "./dice-helpers.js";
import { DicePoolFFG } from "../dice/pool.js";
import { pilotSkillKey, buildPilotRoll } from "./crew.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { NEXT_CHECK, VEHICLE_STATUS, findStatusEffect, nextCheckCount, statusLabel } from "./status-effects.js";
import { askChoices, marker, postLines } from "./talent-combat.js";
import { mark, skillKeyOf, skillKeysOf } from "./talent-tactics.js";
import IonRules from "./ion.js";
import GearRules from "./gear-rules.js";
import { workingAttachments } from "./working-attachments.js";
import CompetitiveCheck from "./competitive-check.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

const ZONES = ["fore", "port", "starboard", "aft"];
const KEY = Object.freeze({
  plot: "talent-crew-plot",
  copilot: "talent-crew-copilot",
  jammed: "talent-crew-jammed",
  shields: "talent-crew-shields",
  discipline: "talent-crew-discipline",
  pummel: "talent-crew-pummel",
  sliced: "talent-crew-sliced",
  weaponDown: "talent-crew-weapon-down",
  spoof: "talent-crew-spoof",
  blanket: "talent-crew-blanket",
  exposed: "talent-crew-exposed",
  clear: "talent-crew-clear",
});
/** The checks of Table 7-4: `[skill, difficulty]`, whichever the crew member likes. */
const ACTIONS = {
  plot: { icon: "fa-solid fa-map-location-dot", checks: [["Astrogation", 2], ["Knowledge (Science)", 2], ["Perception", 3]] },
  copilot: { icon: "fa-solid fa-user-plus", checks: [["piloting", 2]] },
  jam: { icon: "fa-solid fa-tower-broadcast", checks: [["Computers", 2]], targets: true },
  shields: { icon: "fa-solid fa-shield", checks: [["Mechanics", 3]] },
  repairs: { icon: "fa-solid fa-hammer", checks: [["Athletics", 3]] },
  discipline: { icon: "fa-solid fa-bullhorn", checks: [["Leadership", 3], ["Discipline", 3]] },
  scan: { icon: "fa-solid fa-satellite-dish", checks: [["Perception", 3]], target: true },
  slice: { icon: "fa-solid fa-laptop-code", checks: [["Computers", 3]], target: true },
  spoof: { icon: "fa-solid fa-meteor", checks: [["Computers", 2], ["Vigilance", 3]] },
};
const BARRAGES = ["blanket", "concentrated", "overwhelming"];

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.CrewActions.${key}`, data) : game.i18n.localize(`SWFFG.CrewActions.${key}`));
const zoneName = (zone) => game.i18n.localize(`SWFFG.VehiclePilot.Zone.${zone}`);
const silhouette = (vehicle) => n(vehicle?.system?.stats?.silhouette?.value);
const shipWeapons = (vehicle) => vehicle.items.filter((item) => item.type === "shipweapon");
const select = (label, name, options) => `<div class="form-group"><label>${escapeHTML(label)}</label><select name="${name}">${options.map(([value, text, on]) => `<option value="${escapeHTML(String(value))}" ${on ? "selected" : ""}>${escapeHTML(text)}</option>`).join("")}</select></div>`;
const say = (vehicle, lines) => postLines(lines, { speaker: ChatMessage.getSpeaker({ actor: vehicle }), icon: "fa-solid fa-jet-fighter" });
/** The other vehicles this user targets. */
const targetsOf = (vehicle) => [...(game.user.targets ?? [])].filter((token) => token.actor?.type === "vehicle" && token.actor.uuid !== vehicle.uuid);

/** A small form. @returns {Promise<?object>} the named fields, or null when it was closed */
async function ask(title, content, { ok = "Roll" } = {}) {
  const answer = await DialogV2.wait({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content,
    buttons: [
      { action: "ok", icon: "fas fa-check", label: t(ok), default: true, callback: (_event, button) => Object.fromEntries([...button.form.elements].filter((element) => element.name).map((element) => [element.name, element.type === "checkbox" ? element.checked : element.value])) },
      { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
    ],
    rejectClose: false,
  });
  return answer && typeof answer === "object" ? answer : null;
}

export default class CrewActions {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableVehiclePilot");
  }

  /* -------------------------------------------- */
  /*  The Vehicle Pilot's section                 */
  /* -------------------------------------------- */

  static html(vehicle, button) {
    const large = silhouette(vehicle) >= 5;
    const slow = n(vehicle.system?.stats?.speed?.value) <= 3;
    const entries = Object.entries(ACTIONS).map(([key, { icon }]) => button(`crew-${key}`, t(`Name.${key}`), icon, { tooltip: t(`Hint.${key}`) }));
    if (large) for (const key of BARRAGES) entries.push(button(`crew-${key}`, t(`Name.${key}`), "fa-solid fa-burst", { disabled: !slow || shipWeapons(vehicle).length === 0, tooltip: t(`Hint.${key}`) }));
    entries.push(button("crew-chase", t("Name.chase"), "fa-solid fa-flag-checkered", { tooltip: t("Hint.chase") }));
    if (vehicle.system?.spaceShip || n(vehicle.system?.stats?.hyperdrive?.value)) entries.push(button("crew-jump", t("Name.jump"), "fa-solid fa-star", { tooltip: t("Hint.jump") }));
    if (this.brains(vehicle).length) entries.push(button("crew-brain", t("Name.brain"), "fa-solid fa-robot", { tooltip: t("Hint.brain") }));
    const effects = [...vehicle.effects].filter((effect) => String(effect.flags?.starwarsffg?.tool ?? "").startsWith("talent-crew-"));
    const beam = GearRules.tractored(vehicle);
    if (beam) entries.push(button("crew-breakfree", t("Name.breakfree"), "fa-solid fa-link-slash", { tooltip: t("Hint.breakfree", { count: beam }) }));
    const chips = effects.map((effect) => `<span class="ffg-pilot-chip">${escapeHTML(effect.name)}<a data-pilot="vehicle-crew-clear" data-key="${escapeHTML(effect.flags.starwarsffg.tool)}" data-tooltip="${escapeHTML(game.i18n.localize("SWFFG.Pilot.RemoveEffect"))}"><i class="fa-solid fa-xmark"></i></a></span>`);
    return `<section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-people-group"></i> ${escapeHTML(t("Section"))}</h3>
        <div class="ffg-pilot-grid three">${entries.join("")}</div>
        ${chips.length ? `<div class="ffg-pilot-chips">${chips.join("")}</div>` : ""}
      </section>`;
  }

  /** @param {object} pilot  the VehiclePilot class: its crew picker, its record and its writes */
  static async onAction(action, data, vehicle, pilot) {
    const key = action.replace(/^vehicle-crew-/, "");
    if (key === "clear") return applyToTargetActor(vehicle, { type: "remove-marker", key: data.key });
    if (key === "chase") return this.chase(vehicle, pilot);
    if (key === "jump") return this.jump(vehicle, pilot);
    if (key === "brain") return this.brain(vehicle);
    if (key === "breakfree") return this.breakFree(vehicle, pilot);
    if (BARRAGES.includes(key)) return this.barrage(vehicle, key, pilot);
    if (ACTIONS[key]) return this.action(vehicle, key, pilot);
  }

  /* -------------------------------------------- */
  /*  Table 7-4                                   */
  /* -------------------------------------------- */

  static async action(vehicle, key, pilot) {
    const { checks, target: one, targets: many } = ACTIONS[key];
    const targets = targetsOf(vehicle);
    if ((one && targets.length !== 1) || (many && !targets.length)) return ui.notifications.warn(t(one ? "Errors.OneTarget" : "Errors.Target"));
    if (key === "repairs" && pilot.hullDone(vehicle)) return ui.notifications.info(game.i18n.localize("SWFFG.VehiclePilot.Errors.HullDone"));
    if (key === "repairs" && !n(vehicle.system?.stats?.hullTrauma?.value)) return ui.notifications.info(game.i18n.localize("SWFFG.VehiclePilot.Errors.NothingToRepair"));
    const zones = key === "shields" ? ZONES.filter(() => ZONES.some((zone) => n(vehicle.system?.stats?.shields?.[zone]))) : ZONES;
    if (!zones.length) return ui.notifications.warn(t("Errors.NoDefense"));
    const crew = await pilot.chooseCrew(vehicle, { title: t(`Name.${key}`) });
    if (!crew) return;
    const options = checks
      .flatMap(([skill, difficulty]) => (skill === "piloting" ? [pilotSkillKey(vehicle, crew)] : skillKeysOf(crew, skill)).map((entry) => ({ key: entry, difficulty })))
      .filter((option) => option.key && crew.system.skills?.[option.key]);
    if (!options.length) return ui.notifications.warn(t("Errors.NoSkill"));
    const label = (skill) => game.i18n.localize(crew.system.skills[skill]?.label ?? skill);
    const fields = [];
    if (options.length > 1) fields.push(select(t("Ask.Skill"), "skill", options.map((option, index) => [index, `${label(option.key)} (${this._difficulty(option.difficulty)})`])));
    if (["shields", "slice"].includes(key)) fields.push(select(t("Ask.Zone"), "zone", zones.map((zone) => [zone, zoneName(zone)])));
    const answer = fields.length ? await ask(t(`Name.${key}`), fields.join("")) : {};
    if (!answer) return;
    const { key: skill, difficulty } = options[n(answer.skill)] ?? options[0];
    const rolled = await DiceHelpers.assemblePool({ actorData: crew.system, baseSkillKey: skill, baseDifficulty: difficulty });
    const fitted = key === "slice" ? GearRules.slicing(vehicle, targets[0].actor) : null;
    if (fitted?.names.length) {
      rolled.dicePool.advantage += fitted.advantage;
      rolled.dicePool.setback += fitted.setback;
      if (fitted.upgradeDifficulty) rolled.dicePool.upgradeDifficulty(fitted.upgradeDifficulty);
    }
    await this._open(crew, rolled.dicePool, rolled.label ?? skill, t(`Name.${key}`), vehicle, {
      ...(fitted?.names.length ? { rangeNotice: { lines: [fitted.names.join(", ")], warnings: [] } } : {}),
      messageFlags: { crewAction: { key, vehicleUuid: vehicle.uuid, targetUuid: one ? targets[0].actor.uuid : null } },
      outcome: { type: "crewAction", data: { actorUuid: crew.uuid, vehicleUuid: vehicle.uuid, key, zone: answer.zone ?? null, targets: targets.map((target) => target.document.uuid) } },
      // one attempt at the hull per encounter, success or not
      onRolled: async () => key === "repairs" && pilot.markHullDone(vehicle),
    });
  }

  static async _open(crew, pool, skillLabel, title, vehicle, options = {}) {
    const label = game.i18n.localize(skillLabel);
    return DiceHelpers.displayRollDialog(await crew.sheet.getData(), pool, `${game.i18n.localize("SWFFG.Rolling")} ${label}: ${crew.name}`, skillLabel, { name: title, type: "skill" }, `${title} (${vehicle.name})`, undefined, options);
  }

  /** Call once at ready. */
  static register() {
    const vehicleAnd = (apply) => async (data, ctx) => {
      const [vehicle, crew] = await Promise.all([fromUuid(data.vehicleUuid), fromUuid(data.actorUuid)]);
      if (vehicle && crew) await apply(vehicle, crew, data, ctx.ffg);
    };
    CheckOutcome.define("crewAction", vehicleAnd(async (vehicle, crew, { key, zone, targets }, ffg) => {
      const { default: pilot } = await import("../apps/vehicle-pilot.js");
      const tokens = (await Promise.all(targets.map((uuid) => fromUuid(uuid)))).filter((token) => token?.actor);
      if (targets.length && !tokens.length) return;
      await this._done(vehicle, key, crew, ffg, { zone, targets: tokens, pilot });
    }));
    CheckOutcome.define("blanketBarrage", vehicleAnd((vehicle, crew, { weapon }, ffg) => this._blanket(vehicle, crew, weapon, ffg)));
    CheckOutcome.define("hyperspaceJump", vehicleAnd((vehicle, crew, { hours }, ffg) => {
      const time = (value) => (value >= 72 ? t("Jump.Days", { count: Math.round((value / 24) * 10) / 10 }) : t("Jump.Hours", { count: Math.round(value * 10) / 10 }));
      return say(vehicle, [t(n(ffg.success) ? "Done.jump" : "Done.jumpFailed", { name: crew.name, from: time(hours[0]), to: time(hours[1]) })]);
    }));
    CheckOutcome.define("breakFree", vehicleAnd(async (vehicle, _crew, _data, ffg) => {
      const free = n(ffg.success) > 0;
      if (free) await GearRules.breakFree(vehicle);
      await say(vehicle, [t(free ? "Done.breakfree" : "Done.breakfreeFailed", { name: vehicle.name })]);
    }));
  }

  /** @param {{zone: ?string, targets: TokenDocument[], pilot: object}} more */
  static async _done(vehicle, key, crew, ffg, { zone, targets, pilot }) {
    const success = n(ffg.success);
    const extra = Math.max(0, success - 1);
    const advantage = n(ffg.advantage);
    const until = { untilNextTurnStart: true, turnOf: crew.uuid };
    const put = (actor, tool, name, more = {}) => mark(actor, { key: tool, name, img: "icons/svg/upgrade.svg", life: { encounter: true }, ...more });
    if (!success) return say(vehicle, [t("Done.Failed", { name: crew.name, action: t(`Name.${key}`) })]);
    switch (key) {
      case "plot":
        await put(vehicle, KEY.plot, t("Marker.plot", { count: success }), { flags: { crewCount: success } });
        return say(vehicle, [t("Done.plot", { name: crew.name, count: success })]);
      case "copilot":
        await put(vehicle, KEY.copilot, t("Marker.copilot", { count: success }), { flags: { crewCount: success } });
        return say(vehicle, [t("Done.copilot", { name: crew.name, count: success })]);
      case "jam": {
        const hit = targets.slice(0, 1 + advantage);
        for (const target of hit) await put(target.actor, KEY.jammed, t("Marker.jammed", { difficulty: this._difficulty(2 + extra) }), { img: "icons/svg/sound-off.svg" });
        return say(vehicle, [t("Done.jam", { name: crew.name, targets: hit.map((target) => target.name).join(", "), difficulty: this._difficulty(2 + extra) })]);
      }
      case "shields":
        await pilot.changeStats(vehicle, { "system.stats.systemStrain.value": 1 });
        await put(vehicle, KEY.shields, t("Marker.shields", { zone: zoneName(zone) }), { changes: [{ key: `system.stats.shields.${zone}`, type: AE_TYPES.ADD, value: "1" }], life: extra ? { rounds: 1 + extra } : until });
        return say(vehicle, [t("Done.shields", { name: crew.name, zone: zoneName(zone), count: 1 + extra })]);
      case "repairs": {
        const amount = Math.min(success, n(vehicle.system?.stats?.hullTrauma?.value));
        await pilot.changeStats(vehicle, { "system.stats.hullTrauma.value": -amount });
        return say(vehicle, [t("Done.repairs", { name: crew.name, amount })]);
      }
      case "discipline": {
        const count = 1 + Math.floor(extra / 2);
        await put(vehicle, KEY.discipline, t("Marker.discipline", { count }), { flags: { crewCount: count } });
        return say(vehicle, [t("Done.discipline", { name: crew.name, count })]);
      }
      case "scan":
        return this._scanReport(targets[0].actor, targets[0].name, { deep: false });
      case "slice":
        await put(targets[0].actor, KEY.sliced, t("Marker.sliced", { zone: zoneName(zone) }), { img: "icons/svg/downgrade.svg", changes: n(targets[0].actor.system?.stats?.shields?.[zone]) ? [{ key: `system.stats.shields.${zone}`, type: AE_TYPES.ADD, value: "-1" }] : [], life: { rounds: success } });
        return say(vehicle, [t("Done.slice", { name: crew.name, target: targets[0].name, zone: zoneName(zone), count: success })]);
      case "spoof": {
        const count = 1 + Math.floor(advantage / 2);
        await put(vehicle, KEY.spoof, t("Marker.spoof", { count }), { flags: { crewCount: count }, life: until });
        return say(vehicle, [t("Done.spoof", { name: crew.name, count })]);
      }
    }
  }

  /** What a scan finds, whispered to the crew member's player and the GM. */
  static async _scanReport(target, name, { deep }) {
    const stats = target.system?.stats ?? {};
    const row = (label, value) => `<p><strong>${escapeHTML(label)}:</strong> ${escapeHTML(value || "-")}</p>`;
    const names = (items) => items.map((item) => item.name).join(", ");
    const body = deep
      ? row(t("Scan.Hull"), `${n(stats.hullTrauma?.value)} / ${n(stats.hullTrauma?.max)}`) + row(t("Scan.Strain"), `${n(stats.systemStrain?.value)} / ${n(stats.systemStrain?.max)}`)
      : row(t("Scan.Weapons"), names(shipWeapons(target))) + row(t("Scan.Attachments"), names(target.items.filter((item) => item.type === "shipattachment"))) + row(t("Scan.Hull"), String(n(stats.hullTrauma?.max))) + row(t("Scan.Strain"), String(n(stats.systemStrain?.max)));
    return ChatMessage.create({ content: `<div class="ffg-spend-card"><div class="ffg-recovery-title"><i class="fa-solid fa-satellite-dish"></i> ${escapeHTML(t("Scan.Title", { name }))}</div>${body}</div>`, whisper: [...new Set([game.user.id, ...game.users.filter((user) => user.isGM).map((user) => user.id)])] });
  }

  static _difficulty(value) {
    return game.i18n.localize(`SWFFG.Difficulty${["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"][Math.clamp(value, 0, 5)]}`);
  }

  /* -------------------------------------------- */
  /*  Barrages                                    */
  /* -------------------------------------------- */

  static async barrage(vehicle, kind, pilot) {
    const groups = new Map();
    for (const weapon of shipWeapons(vehicle)) groups.set(normalize(weapon.name), [...(groups.get(normalize(weapon.name)) ?? []), weapon]);
    if (!groups.size) return ui.notifications.warn(t("Errors.NoWeapons"));
    const targets = targetsOf(vehicle);
    if (kind !== "blanket" && targets.length !== 1) return ui.notifications.warn(t("Errors.OneTarget"));
    if (kind === "concentrated" && silhouette(targets[0].actor) < 5) return ui.notifications.warn(t("Errors.TooSmall", { name: targets[0].name }));
    const lists = [...groups.values()];
    // a stat block may write a battery as one weapon: how many there are is asked
    const answer = await ask(t(`Name.${kind}`), select(t("Ask.Weapon"), "weapon", lists.map((list) => [list[0].id, `${list[0].name}${list.length > 1 ? ` (${list.length})` : ""}`])) + `<div class="form-group"><label>${escapeHTML(t("Ask.Count"))}</label><input type="number" name="count" min="1" value="${Math.max(2, ...lists.map((list) => list.length))}" /></div>`);
    const weapon = answer ? vehicle.items.get(answer.weapon) : null;
    if (!weapon) return;
    const count = Math.max(1, n(answer.count));
    if (kind !== "blanket" && count < 2) return ui.notifications.warn(t("Errors.TwoWeapons"));
    const gunner = await pilot.chooseCrew(vehicle, { title: t(`Name.${kind}`) });
    if (!gunner) return;
    const skill = weapon.system.skill?.value || "Gunnery";
    if (kind !== "blanket") return vehicle.sheet.vehicleCrewGunneryRoll(weapon, skill, { actor_id: gunner.id, role: "" }, { messageFlags: { barrage: { kind, count, vehicleUuid: vehicle.uuid } } });
    const key = skillKeyOf(gunner, skill);
    if (!key) return ui.notifications.warn(t("Errors.NoSkill"));
    const rolled = await DiceHelpers.assemblePool({ actorData: gunner.system, baseSkillKey: key, baseDifficulty: 2 });
    return this._open(gunner, rolled.dicePool, rolled.label ?? key, t("Name.blanket"), vehicle, {
      outcome: { type: "blanketBarrage", data: { actorUuid: gunner.uuid, vehicleUuid: vehicle.uuid, weapon: { name: weapon.name, damage: n(weapon.system?.damage?.adjusted ?? weapon.system?.damage?.value) } } },
    });
  }

  static async _blanket(vehicle, gunner, weapon, ffg) {
    if (!n(ffg.success)) return say(vehicle, [t("Done.Failed", { name: gunner.name, action: t("Name.blanket") })]);
    const upgrades = 1 + Math.floor(n(ffg.advantage) / 2);
    await mark(vehicle, { key: KEY.blanket, name: t("Marker.blanket", { count: upgrades }), img: "icons/svg/explosion.svg", flags: { crewCount: upgrades, barrage: weapon }, life: { untilEndOfNextTurn: true, turnOf: gunner.uuid } });
    return say(vehicle, [t("Done.blanket", { name: gunner.name, count: upgrades })]);
  }

  /** Apply Damage's row for a concentrated barrage: its weapons' number as damage on one hit, for 1 advantage. */
  static damageRows(message) {
    const barrage = message.flags?.starwarsffg?.barrage;
    if (barrage?.kind !== "concentrated" || !message.flags.starwarsffg.barrage.bought) return [];
    return [{ key: "crewBarrage", talent: t("Name.concentrated"), damage: n(barrage.count), free: true, crew: true, checked: true, label: t("Spend.concentratedRow", { count: n(barrage.count) }) }];
  }

  /* -------------------------------------------- */
  /*  Around the checks made aboard               */
  /* -------------------------------------------- */

  /**
   * Lay what the crew, the enemy's barrage and the vehicle's own Next Check statuses do over a check aboard it.
   * @param {Actor} vehicle
   * @param {"gunnery"|"piloting"} kind
   * @param {object} out         the extras of helpers/talent-combat.js, whose `consumeTargets` it uses up after the roll
   * @param {Item} [weapon]
   */
  static lay(vehicle, kind, out, weapon = null) {
    if (!this.enabled || vehicle?.type !== "vehicle") return;
    const count = (actor, tool) => n(marker(actor, tool)?.flags?.starwarsffg?.crewCount);
    if (kind === "piloting") {
      const copilot = count(vehicle, KEY.copilot);
      if (copilot) {
        out.downgrade = n(out.downgrade) + copilot;
        out.consumeTargets.push({ actorUuid: vehicle.uuid, key: KEY.copilot });
        out.lines.push(t("Line.copilot", { count: copilot }));
      }
    } else {
      if (count(vehicle, KEY.discipline)) {
        out.boost += 1;
        out.crewDiscipline = vehicle.uuid;
        out.lines.push(t("Line.discipline"));
      }
      let upgrades = 0;
      let easier = 0;
      const guided = [...Object.values((game.ffg?.SpecialAmmo?.withAmmo(weapon) ?? weapon)?.system?.itemmodifier ?? {})].some((quality) => normalize(quality?.name).startsWith("guided"));
      for (const { actor, name } of targetsOf(vehicle)) {
        const spoof = guided ? count(actor, KEY.spoof) : 0;
        const blanket = silhouette(vehicle) <= 4 ? count(actor, KEY.blanket) : 0;
        if (spoof) out.lines.push(t("Line.spoof", { name, count: spoof }));
        if (blanket) out.lines.push(t("Line.blanket", { name, count: blanket }));
        upgrades = Math.max(upgrades, spoof + blanket);
        if (marker(actor, KEY.exposed)) {
          easier = 1;
          out.lines.push(t("Line.exposed", { name }));
        }
      }
      // countermeasures, a laser focusing array (helpers/gear-rules.js)
      GearRules.gunnery(vehicle, weapon, targetsOf(vehicle), out);
      if (upgrades) out.upgradeDifficulty += upgrades;
      if (easier) out.reduceDifficulty = n(out.reduceDifficulty) + 1;
    }
    // "add a boost to the targeted character's next Piloting or Gunnery check", spent on their ship
    const dice = { boost: "boost", setback: "setback", upgradeAbility: "upgrade", upgradeDifficulty: "upgradeDifficulty" };
    for (const [status, field] of Object.entries(dice)) {
      const amount = nextCheckCount(vehicle, status);
      if (!amount) continue;
      out[field] = n(out[field]) + amount;
      (out.crewStatuses ??= []).push({ actorUuid: vehicle.uuid, statusId: NEXT_CHECK[status] });
      out.lines.push(t("Line.next", { effect: statusLabel(NEXT_CHECK[status]), count: amount, name: vehicle.name }));
    }
  }

  /** The Roll button was pressed: the vehicle's Next Check statuses and one Fire Discipline are used up. */
  static async afterRoll(extras) {
    for (const { actorUuid, statusId } of extras?.crewStatuses ?? []) {
      const actor = await fromUuid(actorUuid);
      if (actor) await applyToTargetActor(actor, { type: "remove-status", statusId });
    }
    const vehicle = extras?.crewDiscipline ? await fromUuid(extras.crewDiscipline) : null;
    const left = n(marker(vehicle, KEY.discipline)?.flags?.starwarsffg?.crewCount);
    if (!left) return;
    await applyToTargetActor(vehicle, { type: "remove-marker", key: KEY.discipline });
    if (left > 1) await mark(vehicle, { key: KEY.discipline, name: t("Marker.discipline", { count: left - 1 }), img: "icons/svg/upgrade.svg", flags: { crewCount: left - 1 }, life: { encounter: true } });
  }

  /** The Plot Course and clear skies tick boxes of a Piloting check's Talents panel. */
  static options({ app, item, add }) {
    // terrain is the pilot's: nothing for a gunner
    const vehicle = this.enabled && item?.type !== "shipweapon" ? app?.crewVehicle : null;
    if (!vehicle) return;
    const plotted = n(marker(vehicle, KEY.plot)?.flags?.starwarsffg?.crewCount);
    if (plotted) add({ key: "crewPlot", talent: t("Name.plot"), label: t("Option.plot", { count: plotted }), quiet: true, apply: (pool) => (pool.setback = Math.max(0, n(pool.setback) - plotted)) });
    if (marker(vehicle, KEY.clear)) add({ key: "crewClear", talent: t("Marker.clear"), label: t("Option.clear"), quiet: true, apply: (pool) => (pool.setback = 0) });
  }

  /** Why a ship weapon cannot be fired: sliced off (helpers/dice-helpers.js asks). */
  static weaponDown(weapon) {
    const down = weapon?.type === "shipweapon" && weapon.actor ? marker(weapon.actor, KEY.weaponDown) : null;
    return down && down.flags.starwarsffg.weaponId === weapon.id ? t("Errors.WeaponDown", { weapon: weapon.name }) : null;
  }

  /** Fire Discipline's 3 advantage: each hit from the ship's weapons costs its target 1 system strain. */
  static async afterDamage(message, { weapon, target, hits = 1 }) {
    const vehicle = weapon?.actor;
    if (!this.enabled || vehicle?.type !== "vehicle" || target?.type !== "vehicle" || !marker(vehicle, KEY.pummel)) return;
    await applyToTargetActor(target, { type: "damage", path: "system.stats.systemStrain.value", delta: hits });
    await say(vehicle, [t("Done.pummelled", { name: target.name, count: hits })]);
  }

  /* -------------------------------------------- */
  /*  Spending: Tables 7-6 and 7-7                */
  /* -------------------------------------------- */

  /** The vehicle a check was made aboard: the weapon's, the crew action's, or the one the pilot's crew entry names. */
  static vehicleOf(message, attack, roller) {
    const flags = message.flags?.starwarsffg ?? {};
    const uuid = flags.crewVehicle ?? flags.crewAction?.vehicleUuid ?? null;
    const vehicle = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    if (vehicle) return vehicle.actor ?? vehicle;
    const data = message.rolls?.[0]?.data;
    if (data?.type === "shipweapon") {
      const weapon = fromUuidSync(data.flags?.starwarsffg?.uuid ?? data.flags?.starwarsffg?.ffgUuid ?? "", { strict: false });
      if (weapon?.actor?.type === "vehicle") return weapon.actor;
    }
    return roller?.type === "vehicle" ? roller : null;
  }

  static spendOptions(message, { attack, roller, targetActor }) {
    if (!this.enabled) return [];
    const vehicle = this.vehicleOf(message, attack, roller);
    const flags = message.flags?.starwarsffg ?? {};
    const hit = n(message.rolls?.[0]?.ffg?.success) > 0;
    const out = [];
    const add = (key, costs, more = {}) => out.push({ id: `cw-${key}`, group: "table", title: t(`Spend.${key}.Title`, more.data), description: t(`Spend.${key}.Text`, more.data), costs, max: 1, ...more, automation: { type: `cw-${key}`, vehicleUuid: vehicle?.uuid ?? null, ...(more.automation ?? {}) } });
    // a barrage waits for a foe's despair, whatever the foe flies
    const blanket = targetActor ? marker(targetActor, KEY.blanket) : null;
    if (attack && blanket && vehicle && silhouette(vehicle) <= 4) add("blanket", { despair: 1 }, { data: { damage: n(blanket.flags.starwarsffg.barrage?.damage) }, automation: { damage: n(blanket.flags.starwarsffg.barrage?.damage) } });
    if (!vehicle) return out;
    const key = flags.crewAction?.key;
    if (key === "discipline" && hit) add("pummel", { advantage: 3, triumph: 1 });
    if (key === "scan" && hit) add("deepScan", { advantage: 2, triumph: 1 }, { automation: { targetUuid: flags.crewAction.targetUuid } });
    if (key === "slice" && hit) {
      add("weaponDown", { triumph: 1 }, { automation: { targetUuid: flags.crewAction.targetUuid } });
      add("overload", { advantage: 2, triumph: 1 }, { max: undefined, automation: { targetUuid: flags.crewAction.targetUuid } });
    }
    if (attack && hit && flags.barrage?.kind === "concentrated") add("concentrated", { advantage: 1, triumph: 1 }, { data: { count: n(flags.barrage.count) } });
    if (attack && hit && flags.barrage?.kind === "overwhelming") add("overwhelming", { advantage: 1, triumph: 1 }, { max: undefined, data: { count: 1 + Math.floor(n(flags.barrage.count) / 10) } });
    if (!game.combat?.started) return out;
    const piloting = /^pilot/i.test(String(flags.check?.skill ?? "")) || Boolean(flags.crewPilot);
    if (targetActor?.type === "vehicle") {
      if (findStatusEffect(targetActor, VEHICLE_STATUS.stayOnTarget)) add("veerOff", { advantage: 3, triumph: 1 }, { target: "target" });
      if (attack && hit) add("component", { advantage: 3, triumph: 1 }, { target: "target" });
    }
    add("clearSkies", { advantage: 3, triumph: 1 });
    if (piloting) {
      add("freePilot", { advantage: 3, triumph: 1 });
      if (n(vehicle.system?.stats?.speed?.value)) add("slow", { threat: 1, despair: 1 });
    }
    add("strain", { threat: 1, despair: 1 }, { max: undefined });
    for (const status of ["evasive", "stayOnTarget"]) if (findStatusEffect(vehicle, VEHICLE_STATUS[status])) add(`lose-${status}`, { threat: 1, despair: 1 }, { automation: { type: "cw-lose", status } });
    add("exposed", { threat: 3, despair: 1 });
    if (attack) add("ownWeapon", { threat: 3, despair: 1 });
    return out;
  }

  static async automate(message, automation, target) {
    const vehicle = automation.vehicleUuid ? await fromUuid(automation.vehicleUuid) : null;
    const other = automation.targetUuid ? await fromUuid(automation.targetUuid) : target?.actor;
    const speaker = message.speaker?.actor ? game.actors.get(message.speaker.actor) : null;
    const done = (key, data) => ({ summary: t(`Spent.${key}`, { vehicle: vehicle?.name ?? "", target: other?.name ?? "", ...data }) });
    const strain = (actor, delta) => applyToTargetActor(actor, { type: "damage", path: "system.stats.systemStrain.value", delta });
    switch (automation.type.slice(3)) {
      case "blanket": {
        const armour = n(vehicle.system?.stats?.armour?.value);
        const damage = Math.max(0, n(automation.damage) - armour);
        await applyToTargetActor(vehicle, { type: "damage", path: "system.stats.hullTrauma.value", delta: damage });
        return done("blanket", { damage });
      }
      case "pummel":
        await mark(vehicle, { key: KEY.pummel, name: t("Marker.pummel"), img: "icons/svg/lightning.svg", life: { untilNextTurnStart: true, turnOf: speaker?.uuid } });
        return done("pummel");
      case "deepScan":
        await this._scanReport(other, other.name, { deep: true });
        return done("deepScan");
      case "weaponDown": {
        const weapons = shipWeapons(other);
        const picked = weapons.length > 1 ? await askChoices({ asker: automation.asker, title: t("Spend.weaponDown.Title"), choices: weapons.map((weapon, index) => ({ value: weapon.id, label: weapon.name, checked: !index })), one: true }) : { values: [weapons[0]?.id] };
        const weapon = other.items.get(picked?.values?.[0]);
        if (!weapon) throw new Error(t("Errors.NoWeapons"));
        await mark(other, { key: KEY.weaponDown, name: t("Marker.weaponDown", { weapon: weapon.name }), img: "icons/svg/cancel.svg", flags: { weaponId: weapon.id }, life: { rounds: 1 } });
        return done("weaponDown", { weapon: weapon.name });
      }
      case "overload":
        await strain(other, 1);
        return done("overload");
      case "concentrated":
        await message.update({ "flags.starwarsffg.barrage.bought": true });
        return done("concentrated", { count: n(message.flags.starwarsffg.barrage.count) });
      case "overwhelming":
        return done("overwhelming", { count: 1 + Math.floor(n(message.flags.starwarsffg.barrage.count) / 10) });
      case "veerOff":
        await applyToTargetActor(other, { type: "remove-status", statusId: VEHICLE_STATUS.stayOnTarget });
        return done("veerOff");
      case "component": {
        const components = IonRules.components(other);
        const picked = await askChoices({ asker: automation.asker, title: t("Spend.component.Title"), choices: components.map((component, index) => ({ value: component, label: game.i18n.localize(`SWFFG.Ion.Component.${component}.Name`), checked: !index })), one: true });
        if (!picked?.values?.[0]) throw new Error(t("Errors.NothingPicked"));
        await IonRules.componentHit(other, picked.values[0], { sourceMessage: message, targetName: other.name });
        return done("component");
      }
      case "clearSkies":
        await mark(vehicle, { key: KEY.clear, name: t("Marker.clear"), img: "icons/svg/sun.svg", life: { untilEndOfNextTurn: true, turnOf: speaker?.uuid } });
        return done("clearSkies");
      case "freePilot": {
        const state = foundry.utils.deepClone(vehicle.flags?.starwarsffg?.vehiclePilot ?? {});
        await applyToTargetActor(vehicle, { type: "vehicle-pilot", state: { ...state, maneuvers: Math.max(0, n(state.maneuvers) - 1) } });
        return done("freePilot");
      }
      case "slow":
        await applyToTargetActor(vehicle, { type: "damage", path: "system.stats.speed.value", delta: -1, floor: true });
        return done("slow");
      case "strain":
        await strain(vehicle, 1);
        return done("strain");
      case "lose":
        await applyToTargetActor(vehicle, { type: "remove-status", statusId: VEHICLE_STATUS[automation.status] });
        return done("lose", { effect: statusLabel(VEHICLE_STATUS[automation.status]) });
      case "exposed":
        await mark(vehicle, { key: KEY.exposed, name: t("Marker.exposed"), img: "icons/svg/target.svg", life: { untilNextTurnStart: true, turnOf: speaker?.uuid } });
        return done("exposed");
      case "ownWeapon":
        await IonRules.componentHit(vehicle, "weaponSystem", { sourceMessage: message, targetName: vehicle.name });
        return done("ownWeapon");
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Droid brains                                */
  /* -------------------------------------------- */

  /** The skills built into a vehicle's attachments, and their weapons': `[{name, skill, rank, bonus}]`. */
  static brains(vehicle) {
    const out = [];
    const read = (attachment) => {
      const innate = attachment?.flags?.starwarsffg?.innateSkills;
      for (const { skill, rank } of innate?.skills ?? []) out.push({ name: attachment.name, skill, rank: n(rank), bonus: innate.bonus ?? [] });
    };
    for (const item of vehicle?.items ?? []) {
      if (item.type === "shipattachment") read(item);
      if (item.type === "shipweapon") for (const attachment of workingAttachments(item)) read(attachment);
    }
    return out;
  }

  static async brain(vehicle) {
    const brains = this.brains(vehicle);
    const weapons = shipWeapons(vehicle);
    const label = (skill) => game.i18n.localize(Object.values(CONFIG.FFG.skills ?? {}).find((entry) => normalize(entry.label) === normalize(skill))?.label ?? skill);
    const answer = await ask(
      t("Name.brain"),
      select(t("Ask.Brain"), "brain", brains.map((entry, index) => [index, `${entry.name}: ${label(entry.skill)} ${entry.rank}`])) +
        select(t("Ask.Difficulty"), "difficulty", [0, 1, 2, 3, 4, 5].map((value) => [value, this._difficulty(value), value === 2])) +
        (weapons.length ? select(t("Ask.BrainWeapon"), "weapon", weapons.map((weapon) => [weapon.id, weapon.name])) : "")
    );
    const picked = answer ? brains[n(answer.brain)] : null;
    if (!picked) return;
    // a characteristic of 0 and the ranks: that many ability dice, none of them upgraded
    const pool = () => new DicePoolFFG({ ability: picked.rank, difficulty: n(answer.difficulty) });
    const weapon = /gunnery|ranged/i.test(picked.skill) ? vehicle.items.get(answer.weapon) : null;
    if (weapon) return vehicle.sheet.vehicleCrewGunneryRoll(weapon, "Gunnery", { actor_id: null, role: picked.name }, { brain: picked.rank });
    const dice = pool();
    if (/pilot/i.test(picked.skill)) {
      const handling = Math.trunc(Number(vehicle.system?.stats?.handling?.value)) || 0;
      if (handling > 0) dice.boost += handling;
      else dice.setback -= handling;
    }
    const bonus = picked.bonus.map((entry) => entry.text).filter(Boolean).join("; ");
    return DiceHelpers.displayRollDialog(await vehicle.sheet.getData(), dice, `${game.i18n.localize("SWFFG.Rolling")} ${label(picked.skill)}: ${picked.name}`, label(picked.skill), { name: picked.name, type: "skill" }, `${picked.name} (${vehicle.name})${bonus ? `: ${bonus}` : ""}`);
  }

  /* -------------------------------------------- */
  /*  Chases and hyperspace                       */
  /* -------------------------------------------- */

  /** Whoever flies a vehicle: the first crew member with a piloting role, else the first aboard. */
  static _pilotOf(vehicle) {
    const roles = game.settings.get("starwarsffg", "arrayCrewRoles") ?? [];
    const crew = (Array.isArray(vehicle?.flags?.starwarsffg?.crew) ? vehicle.flags.starwarsffg.crew : []).filter((member) => game.actors.get(member?.actor_id));
    const pilot = crew.find((member) => /pilot|driv/i.test(member.role) || roles.find((role) => role.role_name === member.role)?.use_handling) ?? crew[0];
    return pilot ? game.actors.get(pilot.actor_id) : null;
  }

  static async chase(vehicle) {
    if (!game.user.isGM) return ui.notifications.warn(t("Errors.GMOnly"));
    const targets = targetsOf(vehicle);
    if (targets.length !== 1) return ui.notifications.warn(t("Errors.OneTarget"));
    const sides = [vehicle, targets[0].actor].map((ship) => ({ ship, pilot: this._pilotOf(ship) }));
    const missing = sides.find((side) => !side.pilot);
    if (missing) return ui.notifications.warn(t("Errors.NoPilot", { name: missing.ship.name }));
    const answer = await ask(t("Name.chase"), select(t("Ask.Terrain"), "difficulty", [0, 1, 2, 3, 4, 5].map((value) => [value, this._difficulty(value)])) + select(t("Ask.Chaser"), "chaser", sides.map((side, index) => [index, side.ship.name])));
    if (!answer) return;
    const chaser = sides[n(answer.chaser)] ?? sides[0];
    const chased = sides.find((side) => side !== chaser);
    const speed = (side) => n(side.ship.system?.stats?.speed?.value);
    const gap = (winner, loser) => 1 + Math.max(0, speed(winner) - speed(loser));
    const { default: RollRequestApp } = await import("../apps/roll-request.js");
    const request = {
      skill: pilotSkillKey(vehicle, chaser.pilot),
      skillLabel: t("Piloting"),
      difficulty: n(answer.difficulty),
      upgrades: 0,
      boost: 0,
      setback: 0,
      label: t("ChaseLabel", { chaser: chaser.ship.name, chased: chased.ship.name, closes: gap(chaser, chased), opens: gap(chased, chaser) }),
    };
    const card = await CompetitiveCheck.open(request, sides.map((side) => ({ uuid: side.pilot.uuid, name: side.pilot.name })));
    const mine = [];
    for (const side of sides) {
      const handling = Math.trunc(Number(side.ship.system?.stats?.handling?.value)) || 0;
      const own = { ...request, actorUuid: side.pilot.uuid, skill: pilotSkillKey(side.ship, side.pilot), boost: Math.max(0, handling), setback: Math.max(0, -handling), contest: { id: card.id, uuid: side.pilot.uuid, name: side.pilot.name } };
      const player = game.users.find((user) => user.active && !user.isGM && side.pilot.testUserPermission(user, "OWNER"));
      if (player) await RollRequestApp.send({ ...own, userId: player.id });
      else mine.push(own);
    }
    const { default: RollBuilderFFG } = await import("../dice/roll-builder.js");
    for (const own of mine) {
      await RollBuilderFFG.whenFree();
      await RollRequestApp.openRoll(own);
    }
  }

  /** Table 7-13 and 7-14: how hard the jump is, and how long the trip takes. */
  static async jump(vehicle, pilot) {
    const stats = vehicle.system?.stats ?? {};
    const hull = n(stats.hullTrauma?.value);
    const half = n(stats.hullTrauma?.max) / 2;
    const primary = Number(stats.hyperdrive?.value) || 0;
    const backup = Number(vehicle.flags?.starwarsffg?.hyperdriveBackup) || 0;
    const box = (name, checked = false) => `<div class="form-group"><label><input type="checkbox" name="${name}" ${checked ? "checked" : ""} /> ${escapeHTML(t(`Jump.${name}`))}</label></div>`;
    const trips = ["sector", "region", "regions", "galaxy"];
    const drives = [[primary || 1, t("Jump.Primary", { count: primary || 1 })], ...(backup ? [[backup, t("Jump.Backup", { count: backup })]] : [])];
    const answer = await ask(t("Name.jump"), select(t("Jump.Trip"), "trip", trips.map((trip) => [trip, t(`Jump.${trip}`)])) + select(t("Jump.Drive"), "drive", drives) + box("droid") + box("rushed", Boolean(game.combat?.started)) + select(t("Jump.Damage"), "damage", [[0, t("Jump.None"), !hull], [1, t("Jump.Light"), hull > 0 && hull < half], [2, t("Jump.Heavy"), hull > 0 && hull >= half]]) + box("charts"));
    if (!answer) return;
    const crew = await pilot.chooseCrew(vehicle, { title: t("Name.jump") });
    if (!crew) return;
    const skill = ["Astrogation", "Knowledge (Science)", "Knowledge (Astrogation)"].map((name) => skillKeyOf(crew, name)).find((key) => key && crew.system.skills?.[key]);
    if (!skill) return ui.notifications.warn(t("Errors.NoSkill"));
    const difficulty = 1 + (answer.droid ? 1 : 0) + (answer.rushed ? 1 : 0) + n(answer.damage) + (answer.charts ? 1 : 0);
    const hours = { sector: [10, 24], region: [10, 72], regions: [72, 168], galaxy: [168, 504] }[answer.trip].map((value) => value * (Number(answer.drive) || 1));
    const rolled = await DiceHelpers.assemblePool({ actorData: crew.system, baseSkillKey: skill, baseDifficulty: Math.min(5, difficulty) });
    if (difficulty > 5) rolled.dicePool.upgradeDifficulty(difficulty - 5);
    // Enhanced Hyperspace Shields
    const fitted = GearRules.jump(vehicle);
    rolled.dicePool.remsetback += fitted.remsetback;
    for (let i = 0; i < fitted.downgrade && rolled.dicePool.challenge > 0; i++) {
      rolled.dicePool.challenge -= 1;
      rolled.dicePool.difficulty += 1;
    }
    return this._open(crew, rolled.dicePool, rolled.label ?? skill, t("Name.jump"), vehicle, {
      messageFlags: { crewAction: { key: "jump", vehicleUuid: vehicle.uuid } },
      outcome: { type: "hyperspaceJump", data: { actorUuid: crew.uuid, vehicleUuid: vehicle.uuid, hours } },
    });
  }

  /** Out of a tractor beam: a Piloting check as difficult as the beam is strong. */
  static async breakFree(vehicle, pilot) {
    const beam = GearRules.tractored(vehicle);
    if (!beam) return;
    const crew = await pilot.chooseCrew(vehicle, { title: t("Name.breakfree") });
    const skill = crew ? pilotSkillKey(vehicle, crew) : null;
    if (!skill) return;
    const rolled = await DiceHelpers.assemblePool({ actorData: crew.system, baseSkillKey: skill, baseDifficulty: Math.min(5, beam) });
    if (beam > 5) rolled.dicePool.upgradeDifficulty(beam - 5);
    return this._open(crew, rolled.dicePool, rolled.label ?? skill, t("Name.breakfree"), vehicle, {
      outcome: { type: "breakFree", data: { actorUuid: crew.uuid, vehicleUuid: vehicle.uuid } },
    });
  }

  /** Piloting checks opened from the vehicle's sheet carry its crew's help (helpers/crew.js). */
  static async pilotRoll(vehicle, pilot, difficulty = 2) {
    const { default: TalentCombat } = await import("./talent-combat.js");
    const pool = await buildPilotRoll(vehicle, pilot.id, difficulty);
    const extras = TalentCombat.crewExtras(pilot, vehicle, "piloting");
    TalentCombat.applyExtras(pool, extras);
    return { pool, options: { crewVehicle: vehicle, talentCombat: extras, rangeNotice: TalentCombat.notice(extras), messageFlags: { crewVehicle: vehicle.uuid, crewPilot: true } } };
  }
}
