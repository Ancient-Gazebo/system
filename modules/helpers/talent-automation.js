/**
 * Talent Automation (setting enableTalentAutomation): passive and near-passive talents the system
 * applies on its own, each through the code path that already handles its subject.
 *
 *   Exploit Weakness   +2 boost on attacks against Disoriented, Immobilized, prone, poisoned, Staggered
 *                      or incapacitated targets (every target, as with prone). Read by
 *                      AttackModifiers.personal, so Situational Attack Modifiers must be on too.
 *   Design Flaw        +1 advantage per rank on personal weapon attacks against droids (every target a
 *                      droid). Also through AttackModifiers.personal.
 *   Iron Body          Brawl weapons' Critical rating -1 per rank (to 1), in ActorFFG#prepareDerivedData.
 *   Burly              a weapon's Cumbersome and encumbrance -1 per rank (to 1), equipped or carried: Cumbersome where its
 *                      difficulty is worked out (WeaponQualities.cumbersomePenalty), the weight off the carried
 *                      total of whoever carries the weapon, in ActorFFG#prepareDerivedData. The weapon's own
 *                      numbers never change.
 *   Master Grenadier   Blast costs 1 advantage less on Spend Results (to 1).
 *   Powerful Blast     Apply Blast deals +1 damage per rank (not on an Improvised Detonation device,
 *                      whose Blast already counts it, nor a ram).
 *   Confidence         a fear check rolled with Discipline is 1 difficulty easier per rank.
 *   Rapid Reaction     the initiative dialog takes strain (up to ranks) for that many successes.
 *   Eyes and Ears Everywhere   Streetwise is offered as an initiative skill.
 *   Signature Vehicle  the character picks the vehicle from the talent's row on the sheet; an Active
 *                      Effect on that vehicle carries Customized Cooling Unit (+2 system strain per
 *                      rank), Tuned Maneuvering Thrusters (+1 handling per rank), Signature Vehicle
 *                      (Improved) (+1 speed, to 6) and Custom Loadout (+2 hard points). The Vehicle
 *                      Pilot's Damage Control upgrades the character's Mechanics check on that vehicle.
 *
 *   Witchcraft         a Force rating of 1 for whoever has none, likewise.
 *   Strong Arm         a thrown weapon's range one band longer (a Ranged weapon named or described as a
 *                      grenade / thrown / throwing), in ActorFFG#prepareDerivedData.
 *
 * Tier 2 is in helpers/talent-options.js (the roll dialog's Talents panel), tier 3 in
 * helpers/talent-combat.js (defensive and turn-based talents) and tier 4 in helpers/talent-actions.js
 * (action talents, card buttons, encounter and session markers).
 *
 * Talents are matched by name, from every specialization tree and talent item (actor.talentList).
 */
import { ANTIQUE } from "./ion.js";
import { STATUS, MARKER, findStatusEffect, findMarkerEffect } from "./status-effects.js";
import { skillKeyIn } from "./skill-keys.js";
import ModifierHelpers from "./modifiers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { escapeHTML } from "./html.js";
import Holsters from "./holsters.js";

const { DialogV2 } = foundry.applications.api;

const SETTING = "enableTalentAutomation";
/** The character's chosen vehicle (a uuid), and the vehicle effect's marker. */
const SIGNATURE_FLAG = "signatureVehicle";
const SIGNATURE_IMG = "icons/svg/upgrade.svg";
const MAX_SPEED = 6;

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentAutomation.${key}`, data) : game.i18n.localize(`SWFFG.TalentAutomation.${key}`));

export const TALENT = Object.freeze({
  exploitWeakness: "Exploit Weakness",
  designFlaw: "Design Flaw",
  ironBody: "Iron Body",
  burly: "Burly",
  masterGrenadier: "Master Grenadier",
  powerfulBlast: "Powerful Blast",
  confidence: "Confidence",
  rapidReaction: "Rapid Reaction",
  eyesAndEars: "Eyes and Ears Everywhere",
  signatureVehicle: "Signature Vehicle",
  signatureVehicleImproved: "Signature Vehicle (Improved)",
  coolingUnit: "Customized Cooling Unit",
  thrusters: "Tuned Maneuvering Thrusters",
  customLoadout: "Custom Loadout",
});

/** Generic statuses that leave a character unable to act (Exploit Weakness's "incapacitated"). */
const INCAPACITATED = ["unconscious", "paralyzed", "sleeping"];

/**
 * Ranks of a talent an actor has, from every specialization tree and talent item (by name). An
 * unranked talent counts as one rank.
 * @param {?Actor} actor
 * @param {string} name
 * @returns {number}
 */
export function talentRanks(actor, name) {
  const wanted = normalize(name);
  let ranks = 0;
  for (const talent of actor?.talentList ?? []) {
    if (normalize(talent?.name) !== wanted) continue;
    const rank = Number(talent.rank);
    ranks += Number.isFinite(rank) ? Math.max(0, rank) : 1;
  }
  return ranks;
}

export default class TalentAutomation {
  /** @returns {boolean} whether the GM has the tool switched on */
  static get enabled() {
    try {
      return game.settings.get("starwarsffg", SETTING);
    } catch (err) {
      return false;
    }
  }

  /** Ranks of a talent, or 0 with the tool off. */
  static ranks(actor, name) {
    return this.enabled ? talentRanks(actor, name) : 0;
  }

  /* -------------------------------------------- */
  /*  Attacks                                     */
  /* -------------------------------------------- */

  /** Whether an actor is out of the fight: Defeated, unconscious and the like, or past a threshold. */
  static incapacitated(actor) {
    if (!actor) return false;
    const defeated = CONFIG.specialStatusEffects?.DEFEATED;
    if (defeated && actor.statuses?.has?.(defeated)) return true;
    if (INCAPACITATED.some((id) => actor.statuses?.has?.(id))) return true;
    // a minion group's wounds are the whole group's, so only single characters are read here
    if (!["character", "nemesis", "rival"].includes(actor.type)) return false;
    const stats = actor.system?.stats ?? {};
    const over = (stat) => Number(stat?.max) > 0 && Number(stat?.value) > Number(stat?.max);
    return over(stats.wounds) || (actor.type !== "rival" && over(stats.strain));
  }

  /** Whether a target is one Exploit Weakness counts: Disoriented, Immobilized, prone, poisoned, Staggered or incapacitated. */
  static exploitable(actor) {
    if (!actor) return false;
    return (
      !!findStatusEffect(actor, STATUS.disoriented) ||
      !!findStatusEffect(actor, STATUS.immobilized) ||
      !!findStatusEffect(actor, STATUS.prone) ||
      !!findStatusEffect(actor, "poisoned") ||
      actor.effects.some((effect) => !effect.disabled && effect.flags?.starwarsffg?.substance?.kind === "poison") ||
      !!findMarkerEffect(actor, MARKER.staggered) ||
      this.incapacitated(actor)
    );
  }

  /** Whether an actor is a droid: a droid species, or the Inorganic / Droid ability, or built with the Crafting Wizard (see Medicine.isDroid). */
  static isDroid(actor) {
    if (actor?.flags?.["swffg-crafting"]?.droid) return true;
    for (const item of actor?.items ?? []) {
      const name = String(item.name ?? "");
      if (item.type === "species") {
        if (/\bdroid\b/i.test(name) || ANTIQUE.test(name)) return true;
        if (Object.values(item.system?.abilities ?? {}).some((ability) => /^\s*inorganic\s*$/i.test(ability?.name ?? "") || ANTIQUE.test(ability?.name ?? ""))) return true;
      }
      if (item.type === "ability" && (ANTIQUE.test(name) || /^\s*(inorganic|droid)\s*$/i.test(name))) return true;
    }
    return false;
  }

  /**
   * What the attacker's talents add to a personal attack against these targets (AttackModifiers.personal).
   * @param {Actor} actor
   * @param {Token[]} targets
   * @returns {{boost: number, advantage: number, lines: string[]}}
   */
  static attack(actor, targets) {
    const out = { boost: 0, advantage: 0, lines: [] };
    if (!this.enabled || !targets?.length) return out;
    if (talentRanks(actor, TALENT.exploitWeakness) > 0 && targets.every((target) => this.exploitable(target.actor))) {
      out.boost += 2;
      out.lines.push(t("Attack.ExploitWeakness"));
    }
    const flaw = talentRanks(actor, TALENT.designFlaw);
    if (flaw > 0 && targets.every((target) => this.isDroid(target.actor))) {
      out.advantage += flaw;
      out.lines.push(t("Attack.DesignFlaw", { count: flaw }));
    }
    return out;
  }

  /**
   * Iron Body: Brawl weapons' Critical rating lowered by the talent's ranks (and Strong Arm, Burly). Called by
   * ActorFFG#prepareDerivedData next to the other derived weapon stats.
   * @param {Actor} actor
   */
  /** Witchcraft: a Force rating of 1, unless the character already has one. */
  static _witchcraft(actor) {
    const pool = actor.system?.stats?.forcePool;
    // the stored rating is what edit mode shows and saves
    if (!pool || Number(pool.max) >= 1 || actor.flags?.starwarsffg?.config?.enableEditMode) return;
    if (talentRanks(actor, "Witchcraft")) pool.max = 1;
  }

  static applyDerived(actor) {
    if (!this.enabled) return;
    this._witchcraft(actor);
    this._strongArm(actor);
    this._burlyWeight(actor);
    const ranks = talentRanks(actor, TALENT.ironBody);
    if (!ranks) return;
    for (const item of actor.items ?? []) {
      if (item.type !== "weapon" || normalize(item.system?.skill?.value ?? item.system?.skill) !== "brawl") continue;
      const crit = item.system?.crit;
      const current = parseInt(crit?.adjusted, 10) || parseInt(crit?.value, 10) || 0;
      // a weapon without a Critical rating stays without one
      if (current <= 1) continue;
      const next = Math.max(1, current - ranks);
      crit.adjusted = next;
      (crit.sources ??= []).push({ name: TALENT.ironBody, value: `${next - current}` });
    }
  }

  /** Burly: a figure of a weapon (Cumbersome, encumbrance) lowered by the talent's ranks, never below 1. */
  static burly(actor, value) {
    const ranks = value > 1 ? this.ranks(actor, TALENT.burly) : 0;
    return ranks > 0 ? Math.max(1, value - ranks) : value;
  }

  /**
   * Burly: what the weapons weigh less, equipped or only carried, taken off the carried total.
   * ActorFFG#_calculateDerivedValues adds the total up before the talents are listed, so this follows it; it does
   * nothing where no total was worked out.
   */
  static _burlyWeight(actor) {
    const stats = actor.system?.stats;
    if (!Number.isFinite(stats?.encumbranceCarried) || talentRanks(actor, TALENT.burly) <= 0) return;
    let relief = 0;
    const holstered = Holsters.holstered(actor);
    for (const item of actor.items ?? []) {
      // One left behind is not in the total either
      if (item.type !== "weapon" || !item.system?.equippable?.carried) continue;
      const weight = Number(item.system.encumbrance?.adjusted ?? item.system.encumbrance?.value) || 0;
      // one in a holster is taken off whole (Holsters.applyWeight)
      relief += (weight - this.burly(actor, weight)) * ((Number(item.system.quantity?.value) || 0) - (holstered.get(item.id) ?? 0));
    }
    if (relief <= 0) return;
    stats.encumbranceCarried -= relief;
    stats.encumbrance.value -= relief;
    stats.encumbranceBurly = relief;
  }

  /** Whether a weapon is thrown: a Ranged weapon whose name or text says grenade / thrown / throwing. */
  static isThrown(item) {
    const skill = normalize(item?.system?.skill?.value ?? item?.system?.skill);
    if (!["rangedlight", "rangedheavy"].includes(skill)) return false;
    const text = `${item?.name ?? ""} ${String(item?.system?.description ?? "").replace(/<[^>]*>/g, " ")}`;
    return /\b(grenades?|thrown|throwing)\b/i.test(text);
  }

  /** Strong Arm: a thrown weapon's range one band longer (to Extreme), shown on the sheet and used by Range Bands. */
  static _strongArm(actor) {
    if (talentRanks(actor, "Strong Arm") <= 0) return;
    const bands = ["Engaged", "Short", "Medium", "Long", "Extreme"];
    for (const item of actor.items ?? []) {
      if (item.type !== "weapon" || !this.isThrown(item)) continue;
      const range = item.system?.range;
      if (!range) continue;
      // the actor is prepared again without its items being: step from the range before the first step
      const base = range._strongArmBase ?? String(range.adjusted || range.value || "");
      const index = bands.findIndex((band) => base.toLowerCase() === band.toLowerCase());
      if (index < 0 || index >= bands.length - 1) continue;
      Object.defineProperty(range, "_strongArmBase", { value: base, enumerable: false, configurable: true, writable: true });
      range.adjusted = bands[index + 1];
    }
  }

  /** Master Grenadier: how much less advantage Blast costs this attacker. */
  static blastDiscount(actor) {
    return this.ranks(actor, TALENT.masterGrenadier) > 0 ? 1 : 0;
  }

  /**
   * Powerful Blast: the Blast damage this attacker adds with this weapon. Not for a device whose Blast
   * already counts it (Improvised Detonation) or a ram.
   * @param {?Actor} actor
   * @param {?object} itemData  the weapon as embedded in the attack
   */
  static blastBonus(actor, itemData) {
    const flags = itemData?.flags?.starwarsffg ?? {};
    if (flags.fixedDamage || flags.ram) return 0;
    return this.ranks(actor, TALENT.powerfulBlast);
  }

  /** The actor who made an attack, from its chat message. */
  static attacker(message) {
    try {
      return ChatMessage.getSpeakerActor(message?.speaker ?? {}) ?? null;
    } catch (err) {
      return null;
    }
  }

  /* -------------------------------------------- */
  /*  Fear and initiative                         */
  /* -------------------------------------------- */

  /** Confidence: how much easier a fear check rolled with this skill is. */
  static confidence(actor, skill) {
    if (!/discipline/i.test(String(skill ?? ""))) return 0;
    return this.ranks(actor, TALENT.confidence);
  }

  /**
   * What a character's talents add to its initiative dialog.
   * @param {?Actor} actor
   * @param {object} skills  the skills the initiative is rolled from
   * @returns {{skills: string[], rapidReaction: number}} extra skill keys, and Rapid Reaction's ranks
   */
  static initiative(actor, skills) {
    const out = { skills: [], rapidReaction: 0 };
    if (!this.enabled || !actor || !["character", "nemesis", "rival"].includes(actor.type)) return out;
    if (talentRanks(actor, TALENT.eyesAndEars) > 0) {
      const key = skillKeyIn(skills ?? {}, "Streetwise");
      if (key) out.skills.push(key);
    }
    out.rapidReaction = talentRanks(actor, TALENT.rapidReaction);
    // tier D: Know the Enemy's Knowledge (Warfare); Hyperspace Assault's Knowledge (Science) or (Warfare), offered
    // always (piloting or commanding a starship is the table's call)
    const knowledge = (name) => skillKeyIn(skills ?? {}, `Knowledge (${name})`) ?? skillKeyIn(skills ?? {}, name);
    const add = (key) => key && !out.skills.includes(key) && out.skills.push(key);
    if (talentRanks(actor, "Know the Enemy") > 0) add(knowledge("Warfare"));
    if (talentRanks(actor, "Hyperspace Assault") > 0) {
      add(knowledge("Science"));
      add(knowledge("Warfare"));
    }
    return out;
  }

  /* -------------------------------------------- */
  /*  Signature Vehicle                           */
  /* -------------------------------------------- */

  /** @returns {?string} the uuid of the vehicle a character has made its Signature Vehicle */
  static signatureVehicleUuid(actor) {
    const uuid = actor?.flags?.starwarsffg?.[SIGNATURE_FLAG];
    return typeof uuid === "string" && uuid ? uuid : null;
  }

  /** Whether a character's Signature Vehicle talents apply to this vehicle (Damage Control's upgrade). */
  static signatureUpgrade(actor, vehicle) {
    if (!this.enabled || !vehicle) return 0;
    if (this.signatureVehicleUuid(actor) !== vehicle.uuid) return 0;
    return talentRanks(actor, TALENT.signatureVehicle) > 0 ? 1 : 0;
  }

  /** The effect a character's talents put on its Signature Vehicle. */
  static vehicleChanges(actor, vehicle) {
    const changes = [];
    const add = (key, value) => value && changes.push({ key, type: AE_TYPES.ADD, value: String(value) });
    add("system.stats.systemStrain.max", 2 * talentRanks(actor, TALENT.coolingUnit));
    add("system.stats.handling.value", talentRanks(actor, TALENT.thrusters));
    if (talentRanks(actor, TALENT.signatureVehicleImproved) > 0) {
      const base = Number(vehicle?._source?.system?.stats?.speed?.max) || 0;
      add("system.stats.speed.max", Math.max(0, Math.min(1, MAX_SPEED - base)));
    }
    if (talentRanks(actor, TALENT.customLoadout) > 0) add("system.stats.customizationHardPoints.value", 2);
    add("system.stats.armour.value", talentRanks(actor, "Bolstered Armor"));
    add("system.stats.hullTrauma.max", talentRanks(actor, "Fortified Vacuum Seal"));
    return changes;
  }

  /** The effect on a vehicle that belongs to this character's Signature Vehicle, if any. */
  static _vehicleEffect(vehicle, actor) {
    return vehicle?.effects?.find((effect) => effect.flags?.starwarsffg?.[SIGNATURE_FLAG]?.actorUuid === actor.uuid) ?? null;
  }

  /**
   * Bring a character's Signature Vehicle effect up to date: create, update or remove it. Writes only
   * what changed, and only where this user may write.
   * @param {Actor} actor
   */
  static async syncSignatureVehicle(actor) {
    if (!this.enabled || !actor) return;
    const uuid = this.signatureVehicleUuid(actor);
    const vehicle = uuid ? await fromUuid(uuid).catch(() => null) : null;
    if (!vehicle || vehicle.type !== "vehicle" || !vehicle.isOwner) return;
    const effect = this._vehicleEffect(vehicle, actor);
    if (talentRanks(actor, TALENT.signatureVehicle) <= 0) {
      if (effect) await effect.delete();
      return;
    }
    const changes = this.vehicleChanges(actor, vehicle);
    if (effect) {
      await ModifierHelpers.updateEffectChanges(effect, changes);
      return;
    }
    await vehicle.createEmbeddedDocuments("ActiveEffect", [
      {
        name: t("SignatureVehicle.EffectName", { name: actor.name }),
        img: SIGNATURE_IMG,
        changes,
        disabled: false,
        transfer: false,
        flags: { starwarsffg: { [SIGNATURE_FLAG]: { actorUuid: actor.uuid } } },
      },
    ]);
  }

  /** Take a character's effect off a vehicle that is no longer its Signature Vehicle. */
  static async _clearVehicle(actor, uuid) {
    const vehicle = uuid ? await fromUuid(uuid).catch(() => null) : null;
    const effect = this._vehicleEffect(vehicle, actor);
    if (effect && vehicle.isOwner) await effect.delete();
  }

  /** Pick (or change, or clear) a character's Signature Vehicle. */
  static async choose(actor) {
    if (!this.enabled || !actor?.isOwner) return;
    const current = this.signatureVehicleUuid(actor);
    const vehicles = game.actors
      .filter((other) => other.type === "vehicle" && other.isOwner)
      .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    const options = [`<option value="">${escapeHTML(t("SignatureVehicle.None"))}</option>`]
      .concat(vehicles.map((vehicle) => `<option value="${escapeHTML(vehicle.uuid)}" ${vehicle.uuid === current ? "selected" : ""}>${escapeHTML(vehicle.name)} (${escapeHTML(t("SignatureVehicle.Silhouette", { value: Number(vehicle.system?.stats?.silhouette?.value) || 0 }))})</option>`))
      .join("");
    const preview = this.vehicleChanges(actor, null).length || talentRanks(actor, TALENT.signatureVehicleImproved) > 0;
    const chosen = await DialogV2.wait({
      window: { title: t("SignatureVehicle.Title", { name: actor.name }) },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${escapeHTML(t("SignatureVehicle.Hint"))}</p>
        <div class="form-group"><label>${escapeHTML(t("SignatureVehicle.Vehicle"))}</label><select name="vehicle">${options}</select></div>
        ${preview ? `<p class="notes">${escapeHTML(this._describe(actor))}</p>` : ""}`,
      buttons: [
        { action: "ok", icon: "fas fa-check", label: t("SignatureVehicle.Save"), default: true, callback: (_e, _b, dialog) => dialog.element.querySelector("[name=vehicle]")?.value ?? "" },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (chosen === null || chosen === undefined || chosen === "cancel" || chosen === current) return;
    if (current) await this._clearVehicle(actor, current);
    if (chosen) await actor.setFlag("starwarsffg", SIGNATURE_FLAG, chosen);
    else await actor.unsetFlag("starwarsffg", SIGNATURE_FLAG);
    await this.syncSignatureVehicle(actor);
  }

  /** What the talents do to the vehicle, in words, for the dialog. */
  static _describe(actor) {
    const parts = [];
    const cooling = talentRanks(actor, TALENT.coolingUnit);
    const thrusters = talentRanks(actor, TALENT.thrusters);
    if (cooling) parts.push(t("SignatureVehicle.Part.Cooling", { count: 2 * cooling }));
    if (thrusters) parts.push(t("SignatureVehicle.Part.Thrusters", { count: thrusters }));
    if (talentRanks(actor, TALENT.signatureVehicleImproved) > 0) parts.push(t("SignatureVehicle.Part.Speed"));
    if (talentRanks(actor, TALENT.customLoadout) > 0) parts.push(t("SignatureVehicle.Part.Loadout"));
    for (const talent of ["Bolstered Armor", "Fortified Vacuum Seal"]) if (talentRanks(actor, talent) > 0) parts.push(`${talent} +${talentRanks(actor, talent)}`);
    return t("SignatureVehicle.Effects", { list: parts.join(", ") });
  }

  /** Put a car button on the Signature Vehicle talent's row of a rendered character sheet. */
  static decorateSheet(app, element) {
    if (!this.enabled) return;
    const actor = app?.document ?? app?.actor;
    if (!actor?.isOwner || actor.type !== "character" || talentRanks(actor, TALENT.signatureVehicle) <= 0) return;
    const root = element instanceof HTMLElement ? element : element?.[0] ?? app.element;
    if (!root) return;
    const uuid = this.signatureVehicleUuid(actor);
    const vehicle = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    for (const row of root.querySelectorAll(".talent-list li.item[data-item-name]")) {
      if (normalize(row.dataset.itemName) !== normalize(TALENT.signatureVehicle)) continue;
      const controls = row.querySelector(".item-controls");
      if (!controls || controls.querySelector(".ffg-signature-vehicle")) continue;
      const button = document.createElement("a");
      button.className = `item-control ffg-signature-vehicle${vehicle ? " chosen" : ""}`;
      button.dataset.tooltip = vehicle ? t("SignatureVehicle.Tooltip", { vehicle: vehicle.name }) : t("SignatureVehicle.TooltipNone");
      button.innerHTML = `<i class="fa-solid fa-shuttle-space"></i>`;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.choose(actor);
      });
      controls.prepend(button);
    }
  }

  /** Hooks: the sheet button, and keeping the vehicle effect in step with the character's talents. Call once at ready. */
  static register() {
    if (!this.enabled) return;
    Hooks.on("renderActorSheetFFG", (app, element) => this.decorateSheet(app, element));
    const pending = new Map();
    const resync = (actor, userId) => {
      // the client that changed the character writes the vehicle, so only one client does
      if (userId !== game.user.id || actor?.type !== "character" || !this.signatureVehicleUuid(actor)) return;
      clearTimeout(pending.get(actor.uuid));
      pending.set(
        actor.uuid,
        setTimeout(() => {
          pending.delete(actor.uuid);
          this.syncSignatureVehicle(actor).catch((err) => CONFIG.logger?.warn?.("Talent Automation: could not update the Signature Vehicle", err));
        }, 300)
      );
    };
    // a talent bought, refunded or removed (trees are specialization items, ranks talent items)
    const fromItem = (item, userId) => {
      if (["talent", "specialization", "signatureability"].includes(item?.type)) resync(item.parent, userId);
    };
    Hooks.on("createItem", (item, _options, userId) => fromItem(item, userId));
    Hooks.on("deleteItem", (item, _options, userId) => fromItem(item, userId));
    Hooks.on("updateItem", (item, _changes, _options, userId) => fromItem(item, userId));
  }
}
