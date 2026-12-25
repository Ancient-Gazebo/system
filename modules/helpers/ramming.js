/**
 * Ramming (house rule "Hitting Someone With a Vehicle"): the driver makes a combat check against who or
 * what they want to hit, started from the Vehicle Pilot's Ram button (apps/vehicle-pilot.js).
 *
 * The check is the vehicle's piloting check (Piloting (Planetary), or (Space) for a space vehicle, its
 * handling included; helpers/crew.js pilotSkillKey) at Average, and
 * it faces the target like a melee attack: Melee Defence, Adversary, and the Upgrade Incoming Melee
 * statuses. Melee talents such as Parry are declared in Apply Damage as usual.
 *
 * It rolls a made-up weapon, so the card is an ordinary attack card and Apply Damage, Apply Crit, Spend
 * Results and Apply Blast all work on it. The weapon is flagged `flags.starwarsffg.ram`:
 *   Damage      Speed x 5, +5 for every silhouette above 1, + the successes, as any weapon.
 *   Critical    no rating: only a triumph triggers a normal Critical (table ruling, 2026-12-04). The
 *               driver may instead forgo the damage for a Critical at +10 per point of speed and +10 per
 *               silhouette above 1; Apply Crit asks which, and the two exclude each other on one card.
 *   Blast       Speed + Silhouette, when the driver ticks that the vehicle is big enough to hit several
 *               (or a minion group). Bought with advantage on Spend Results like the quality (ruling).
 *   Strain      on a hit, the vehicle suffers system strain equal to the rammed target's silhouette,
 *               unless its Armour is 2 or more. Only for the original target (ruling), charged when the
 *               roll is made.
 * People and creatures only (ruling): a vehicle hitting another vehicle is the rulebook's collision
 * (helpers/collisions.js), which the Ram button opens for one; Apply Damage, Apply Crit and Apply Blast refuse it.
 */
import { silhouetteOf } from "./attack-modifiers.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { escapeHTML } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { pilotSkillKey } from "./crew.js";

const FLAG = "ram";
const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Ram.${key}`, data) : game.i18n.localize(`SWFFG.Ram.${key}`));

export default class Ramming {
  /** Armour at which ramming no longer strains the vehicle. */
  static STRAIN_FREE_ARMOUR = 2;

  /** Open "Which Critical?" pickers by message id: a second click must not take the Critical in place of the damage twice. */
  static _picking = new Map();

  /** @returns {?object} the ram data of a weapon copy, or null for anything else */
  static ofItem(itemData) {
    return itemData?.flags?.starwarsffg?.[FLAG] ?? null;
  }

  /** @returns {?object} the ram data of an attack card, or null when the card is not a ram */
  static of(message) {
    return this.ofItem(message?.rolls?.[0]?.data);
  }

  /** What a ram does at a speed and silhouette. */
  static numbers(speed, silhouette) {
    const above = Math.max(0, n(silhouette) - 1);
    return {
      damage: n(speed) * 5 + above * 5,
      critBonus: n(speed) * 10 + above * 10,
      blast: n(speed) + n(silhouette),
    };
  }

  /** System strain the vehicle suffers for hitting a target. */
  static strainFor(vehicle, target) {
    const armour = n(vehicle?.system?.stats?.armour?.value);
    if (armour >= this.STRAIN_FREE_ARMOUR) return 0;
    return n(silhouetteOf(target?.actor, target));
  }

  /** Whether a ram may be aimed at or applied to an actor: people and creatures, not vehicles. */
  static allowedTarget(actor) {
    return !!actor && actor.type !== "vehicle" && actor.type !== "homestead";
  }

  /** The refusal for a vehicle target, as a notification. */
  static refuseVehicle() {
    ui.notifications.warn(t("Errors.Vehicle"));
  }

  /** The key of the skill the driver rams with: the one buildPilotRoll (helpers/crew.js) rolls. */
  static skillFor(vehicle, driver) {
    return pilotSkillKey(vehicle, driver);
  }

  /** That skill's name as the driver's sheet shows it. */
  static skillLabel(vehicle, driver) {
    const key = this.skillFor(vehicle, driver);
    const label = driver?.system?.skills?.[key]?.label;
    return label ? game.i18n.localize(label) : key;
  }

  /**
   * The weapon the ram is rolled as. A plain object: it rides on the roll and in the message.
   * @param {Actor} vehicle
   * @param {{speed: number, silhouette: number, blast: boolean, target: Token}} options
   */
  static itemData(vehicle, { speed, silhouette, blast, target, driver = null }) {
    const numbers = this.numbers(speed, silhouette);
    const strain = this.strainFor(vehicle, target);
    const ram = {
      vehicleUuid: vehicle.uuid,
      vehicleName: vehicle.name,
      speed: n(speed),
      silhouette: n(silhouette),
      damage: numbers.damage,
      critBonus: numbers.critBonus,
      blast: blast ? numbers.blast : 0,
      strain,
      critLabel: t("Card.Critical", { bonus: numbers.critBonus }),
    };
    const qualities = [];
    const itemmodifier = [];
    if (blast) {
      itemmodifier.push({
        _id: foundry.utils.randomID(),
        name: "Blast",
        type: "itemmodifier",
        img: "icons/svg/explosion.svg",
        system: { rank: numbers.blast, type: "weapon", showInQualities: true, attributes: {}, description: "" },
      });
      qualities.push({ name: "Blast", totalRanks: numbers.blast, img: "icons/svg/explosion.svg", description: t("BlastPill", { rank: numbers.blast }) });
    }
    const above = Math.max(0, n(silhouette) - 1);
    const formula = above
      ? t("Card.FormulaSilhouette", { speed: n(speed), silhouette: n(silhouette), bonus: above * 5 })
      : t("Card.Formula", { speed: n(speed) });
    const special = [formula, strain ? t("Card.Strain", { vehicle: vehicle.name, strain }) : t("Card.NoStrain", { vehicle: vehicle.name })].join(" ");
    return {
      // the chat template draws the weapon card only for data with an id
      _id: foundry.utils.randomID(),
      name: t("ItemName", { vehicle: vehicle.name }),
      type: "weapon",
      img: vehicle.img,
      system: {
        damage: { value: numbers.damage, adjusted: 0 },
        crit: { value: 0, adjusted: 0 },
        skill: { value: this.skillFor(vehicle, driver) },
        range: { value: "Engaged" },
        special: { value: escapeHTML(special) },
        itemmodifier,
        itemattachment: [],
        doNotSubmit: { qualities },
      },
      flags: { starwarsffg: { [FLAG]: ram } },
    };
  }

  /**
   * Charge the vehicle's system strain for a ram that hit, once, when the roll is made.
   * @param {Actor} vehicle
   * @param {ChatMessage} message
   * @param {Roll} roll
   * @param {(vehicle: Actor, text: string) => Promise} announce
   */
  static async afterRoll(vehicle, message, roll, announce) {
    if (n(roll?.ffg?.success) < 1) return;
    const ram = this.ofItem(roll?.data) ?? this.of(message);
    const strain = n(ram?.strain);
    if (!strain) return;
    const fresh = (await fromUuid(vehicle.uuid)) ?? vehicle;
    await applyToTargetActor(fresh, { type: "damage", deltas: [{ path: "system.stats.systemStrain.value", delta: strain }], floor: true });
    await announce(fresh, t("Said.Strain", { vehicle: fresh.name, strain }));
  }

  /** Record something on the ram's card (best effort: a user who cannot write it just leaves no record). */
  static async mark(message, key) {
    if (!message?.canUserModify?.(game.user, "update")) return;
    try {
      await message.update({ [`flags.starwarsffg.ramResolved.${key}`]: true });
    } catch (err) {
      CONFIG.logger?.debug?.("Ramming: could not mark the card", err);
    }
  }

  static resolved(message) {
    return message?.flags?.starwarsffg?.ramResolved ?? {};
  }

  /**
   * Apply Damage on a ram: refused for a vehicle, and asks first when the driver took the Critical
   * instead.
   * @returns {Promise<boolean>} whether to go on
   */
  static async checkDamage(message, actor) {
    if (!this.allowedTarget(actor)) {
      this.refuseVehicle();
      return false;
    }
    if (!this.resolved(message).forgone) return true;
    return Boolean(
      await DialogV2.confirm({
        window: { title: t("Forgone.Title") },
        content: `<p>${escapeHTML(t("Forgone.Content"))}</p>`,
        rejectClose: false,
      })
    );
  }

  /**
   * Apply Crit on a ram: the Critical in place of the damage (+10 per speed and per silhouette above 1),
   * or the normal one a triumph bought on Spend Results.
   * @param {ChatMessage} message
   * @param {number} triumphCrits  times the Critical was triggered on Spend Results
   * @returns {Promise<?{mode: ("forgo"|"triumph"), bonus: number}>} null when cancelled or nothing applies
   */
  static async pickCrit(message, triumphCrits) {
    const ram = this.of(message);
    if (!ram) return null;
    if (this._picking.has(message.id)) {
      this._picking.get(message.id)?.bringToFront?.();
      return null;
    }
    this._picking.set(message.id, null);
    try {
      return await this._pickCrit(message, ram, triumphCrits);
    } finally {
      this._picking.delete(message.id);
    }
  }

  static async _pickCrit(message, ram, triumphCrits) {
    const done = this.resolved(message);
    const hit = n(message.rolls?.[0]?.ffg?.success) > 0;
    const canForgo = hit && !done.damage && !done.forgone;
    const canTriumph = triumphCrits > 0;
    if (!canForgo && !canTriumph) {
      ui.notifications.warn(t(!hit ? "Errors.Missed" : done.forgone ? "Errors.AlreadyForgone" : "Errors.DamageApplied"));
      return null;
    }
    const notes = [];
    if (done.damage) notes.push(t("Pick.DamageApplied"));
    if (done.forgone) notes.push(t("Pick.AlreadyForgone"));
    const buttons = [];
    if (canForgo) buttons.push({ action: "forgo", icon: "fas fa-car-burst", label: t("Pick.Forgo", { bonus: ram.critBonus }), default: true });
    if (canTriumph) buttons.push({ action: "triumph", icon: "fas fa-skull-crossbones", label: t("Pick.Triumph"), default: !canForgo });
    buttons.push({ action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel") });
    const choice = await DialogV2.wait({
      window: { title: t("Pick.Title") },
      render: (_event, dialog) => this._picking.set(message.id, dialog),
      content: `<p>${escapeHTML(t("Pick.Hint", { speed: ram.speed, silhouette: ram.silhouette, bonus: ram.critBonus }))}</p>${notes.map((note) => `<p class="notes">${escapeHTML(note)}</p>`).join("")}`,
      buttons,
      rejectClose: false,
    });
    if (choice === "forgo" && canForgo) {
      await this.mark(message, "forgone");
      return { mode: "forgo", bonus: n(ram.critBonus) };
    }
    if (choice === "triumph" && canTriumph) return { mode: "triumph", bonus: 0 };
    return null;
  }
}
