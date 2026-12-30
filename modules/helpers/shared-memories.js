/**
 * Shared Memories (a unique ability, Talent Automation): "Spend 2 strain as an incidental when first
 * equipping a weapon to use Mechanics for its rolls instead until the end of the encounter. You must
 * still use the base characteristic for the weapon, however. If used as a maneuver, this does not require
 * strain. A Despair can be used to end this effect and inflict 3 strain."
 *
 *   - Offered once per weapon and encounter: when it is equipped in a running combat, or on its first
 *     attack when it was already in hand (table ruling: that counts as first equipping it). Closing the
 *     window without choosing asks again on the next attack.
 *   - In force it is the weapon's ordinary roll override (helpers/roll-profiles.js) - Mechanics with the
 *     characteristic of the weapon's own skill - so every roll path and the row's badge follow it.
 *     `flags.starwarsffg.sharedMemories` remembers the encounter, what was written and what it replaced.
 *     Changing the override by hand ends it: `active` compares the two.
 *   - The check counts as the weapon's own, as with Martial Prowess (`countsAs`; table ruling): Mechanics gives its
 *     rank and nothing else. What adds to Mechanics checks (Gearhead, Utility Arms) stays out, what adds to checks
 *     with the weapon's skill applies.
 *   - Several weapons may have it at once. A Despair (Spend Results, on a card rolled through it:
 *     `flags.starwarsffg.sharedMemories`, the weapons' uuids) ends it on that weapon alone (table ruling).
 *   - The active GM's client puts the weapons back when the Encounter Recovery counter moves on, or, with
 *     that counter not kept, when a combat is deleted.
 */
import TalentAutomation from "./talent-automation.js";
import RollProfiles from "./roll-profiles.js";
import TalentUses from "./talent-uses.js";
import { chargeStrain, postLines } from "./talent-combat.js";
import { activeCombat, isActorsTurn } from "./combat-turns.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { hasAbility } from "./unique-abilities.js";
import { skillKeyIn } from "./skill-keys.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";

const ABILITY = "Shared Memories";
const FLAG = "sharedMemories";
/** The period (TalentUses) a weapon was last asked about in. */
const ASKED = "sharedMemoriesAsked";
const COUNTER = "recoveryEncounter";
const STRAIN = 2;
const BACKLASH = 3;

const t = (key, data) => (data ? game.i18n.format(`SWFFG.SharedMemories.${key}`, data) : game.i18n.localize(`SWFFG.SharedMemories.${key}`));

function currentEncounter() {
  try {
    return Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", COUNTER))) || 1);
  } catch (err) {
    return 1;
  }
}

/** @returns {boolean} whether the encounter counter moves on by itself (Encounter Recovery or Medicine on) */
function counterKept() {
  try {
    return game.settings.get("starwarsffg", "enableEncounterRecovery") || game.settings.get("starwarsffg", "enableMedicine");
  } catch (err) {
    return false;
  }
}

const sameOverride = (a, b) => (a?.skill ?? null) === (b?.skill ?? null) && (a?.characteristic ?? null) === (b?.characteristic ?? null);

export default class SharedMemories {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static has(actor) {
    return hasAbility(actor, ABILITY);
  }

  static _record(item) {
    return item?.flags?.starwarsffg?.[FLAG] ?? null;
  }

  /** @returns {boolean} whether a weapon is rolled with Mechanics through the ability */
  static active(item) {
    const record = this._record(item);
    return Boolean(record?.override) && sameOverride(RollProfiles.getOverride(item), record.override);
  }

  /**
   * The attack a check made through the ability still is: the skill whose dice, upgrades and symbols go with it.
   * @param {object} actorData       the roller's `system` data
   * @param {?string} skill          the skill the check is rolled with
   * @param {...?Item} weapons       the weapon rolled, and the second one of a two-weapon attack
   * @returns {?string} null when the skill is not there through the ability
   */
  static countsAs(actorData, skill, ...weapons) {
    if (!skill || !this.enabled) return null;
    const weapon = weapons.find((item) => this.active(item) && this._record(item).override.skill === skill);
    return weapon ? RollProfiles.resolve(actorData, weapon).baseSkill : null;
  }

  /** What the ability would roll a weapon with, or null when it would change nothing. */
  static _override(actor, item) {
    const skills = actor?.system?.skills ?? {};
    const mechanics = skillKeyIn(skills, "Mechanics");
    if (!skills[mechanics]) return null;
    const now = RollProfiles.resolve(actor.system, item);
    if (!now.baseSkill || now.baseSkill === mechanics || now.skill === mechanics) return null;
    const characteristic = skills[now.baseSkill]?.characteristic || null;
    return characteristic ? { skill: mechanics, characteristic } : null;
  }

  /** @returns {boolean} whether the ability should be offered for a weapon now */
  static canOffer(actor, item) {
    if (!this.enabled || item?.type !== "weapon" || !item.isOwner || item.parent !== actor || !this.has(actor)) return false;
    if (this._record(item) || item.flags?.starwarsffg?.[ASKED] === TalentUses.period("encounter")) return false;
    return Boolean(this._override(actor, item));
  }

  /** Whether a maneuver is there to spend: always outside combat, else on the character's own turn. */
  static async _hasManeuver(actor) {
    if (!activeCombat()?.started) return true;
    if (!isActorsTurn(actor)) return false;
    const { default: Pilot } = await import("../apps/character-pilot.js");
    const state = Pilot.turnState(actor);
    return state.maneuversUsed < Pilot.capacity(actor, state);
  }

  /**
   * Offer the ability for a weapon, when it applies.
   * @param {Actor} actor
   * @param {Item} item
   */
  static async offer(actor, item) {
    if (!this.canOffer(actor, item)) return;
    const override = this._override(actor, item);
    const names = {
      item: item.name,
      skill: RollProfiles.skillLabel(actor.system, override.skill),
      characteristic: RollProfiles.characteristicLabel(override.characteristic),
      own: RollProfiles.skillLabel(actor.system, RollProfiles.resolve(actor.system, item).baseSkill),
    };
    const maneuver = await this._hasManeuver(actor);
    const buttons = [{ action: "strain", icon: "fa-solid fa-bolt", label: t("UseStrain", { count: STRAIN }), default: true }];
    if (maneuver) buttons.push({ action: "maneuver", icon: "fa-solid fa-person-running", label: t("UseManeuver") });
    buttons.push({ action: "no", icon: "fa-solid fa-xmark", label: t("No") });
    const choice = await DialogV2.wait({
      window: { title: ABILITY },
      classes: ["dialog", "starwarsffg"],
      position: { width: 440 },
      content: `<p>${escapeHTML(t("Prompt", names))}</p><p class="notes">${escapeHTML(t("CountsAs", names))}</p>${maneuver ? "" : `<p class="notes">${escapeHTML(t("NoManeuver"))}</p>`}`,
      buttons,
      rejectClose: false,
    });
    if (!["strain", "maneuver", "no"].includes(choice)) return;
    const update = { [`flags.starwarsffg.${ASKED}`]: TalentUses.period("encounter") };
    if (choice !== "no") {
      if (choice === "maneuver" && activeCombat()?.started) {
        const { default: Pilot } = await import("../apps/character-pilot.js");
        if (!(await Pilot.spendManeuver(actor))) return;
      }
      const previous = RollProfiles.getOverride(item);
      update[`flags.starwarsffg.${FLAG}`] = {
        encounter: currentEncounter(),
        override,
        previous: previous ? { skill: previous.skill ?? null, characteristic: previous.characteristic ?? null } : null,
      };
      update[`flags.starwarsffg.${RollProfiles.OVERRIDE_FLAG}`] = override;
    }
    await item.update(update);
    if (choice === "no") return;
    if (choice === "strain") await chargeStrain(actor, STRAIN);
    await postLines([t(choice === "strain" ? "StartedStrain" : "StartedManeuver", { ...names, name: actor.name, count: STRAIN })], {
      speaker: ChatMessage.getSpeaker({ actor }),
      icon: "fa-solid fa-brain",
    });
  }

  /** The item update that puts a weapon back. An override changed by hand since is left alone. */
  static _endUpdate(item) {
    const update = { [`flags.starwarsffg.${FLAG}`]: null };
    if (this.active(item)) update[`flags.starwarsffg.${RollProfiles.OVERRIDE_FLAG}`] = this._record(item).previous ?? RollProfiles.EMPTY_OVERRIDE;
    return update;
  }

  /* -------------------------------------------- */
  /*  The roll                                    */
  /* -------------------------------------------- */

  /**
   * The weapons a check was rolled with through the ability, for its card.
   * @param {RollBuilderFFG} app
   * @returns {object} message flags
   */
  static messageFlags(app) {
    try {
      if (!this.enabled) return {};
      const uuids = [];
      const primary = app?.roll?.item?.uuid ? fromUuidSync(app.roll.item.uuid) : null;
      // the dialog's Skill dropdown may have been moved off it for this roll; a two-weapon check picks its own
      const chosen = app?._profileSelection;
      const moved = !app?._twoWeapon && chosen && !sameOverride(chosen, this._record(primary)?.override);
      if (this.active(primary) && !moved) uuids.push(primary.uuid);
      const second = app?._twoWeapon?.id ? primary?.parent?.items?.get(app._twoWeapon.id) : app?._twoWeapon?.uuid ? fromUuidSync(app._twoWeapon.uuid) : null;
      if (this.active(second)) uuids.push(second.uuid);
      return uuids.length ? { [FLAG]: uuids } : {};
    } catch (err) {
      CONFIG.logger?.warn?.("Shared Memories: could not read the roll", err);
      return {};
    }
  }

  /** Spend Results: a Despair ends it on the weapon that rolled. */
  static spendOptions(message) {
    const uuids = message?.flags?.starwarsffg?.[FLAG];
    if (!this.enabled || !Array.isArray(uuids)) return [];
    const options = [];
    for (const uuid of uuids) {
      const item = fromUuidSync(uuid);
      if (!this.active(item)) continue;
      options.push({
        id: `shared-memories-${item.id}`,
        group: "talent",
        title: t("SpendTitle", { item: item.name }),
        description: t("SpendDescription", { name: item.actor?.name ?? "", item: item.name, count: BACKLASH }),
        costs: { despair: 1 },
        max: 1,
        automation: { type: "sharedMemories", uuid },
      });
    }
    return options;
  }

  static async automate(automation) {
    const item = await fromUuid(automation.uuid);
    if (!item?.isOwner) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    const actor = item.actor;
    await item.update(this._endUpdate(item));
    const track = strainTrack(actor, true);
    const before = Number(actor?.system?.stats?.[track]?.value) || 0;
    await chargeStrain(actor, BACKLASH);
    return { summary: t("Ended", { name: actor.name, item: item.name, before, after: before + BACKLASH }) };
  }

  /* -------------------------------------------- */
  /*  End of the encounter                        */
  /* -------------------------------------------- */

  /** Put back the weapons of encounters that have ended. Active GM only. @param {boolean} [all] whatever the encounter */
  static async _sweep(all = false) {
    if (!game.users.activeGM?.isSelf) return;
    const current = currentEncounter();
    const ended = (item) => {
      const record = this._record(item);
      return Boolean(record) && (all || (Number(record.encounter) || 0) < current);
    };
    const actors = new Set(game.actors);
    for (const scene of game.scenes) {
      for (const token of scene.tokens) {
        if (!token.actorLink && token.delta?.items?.some?.(ended) && token.actor) actors.add(token.actor);
      }
    }
    for (const actor of actors) {
      const updates = actor.items.filter(ended).map((item) => ({ _id: item.id, ...this._endUpdate(item) }));
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates).catch((err) => CONFIG.logger?.warn?.("Shared Memories: could not end it", err));
    }
  }

  /** Call once at ready. */
  static register() {
    if (!this.enabled) return;
    Hooks.on("updateItem", (item, changed, _options, userId) => {
      if (userId !== game.user.id || changed?.system?.equippable?.equipped !== true) return;
      const actor = item.parent;
      const combat = activeCombat();
      if (!combat?.started || !combat.combatants.some((combatant) => combatant.actor?.uuid === actor?.uuid)) return;
      this.offer(actor, item).catch((err) => CONFIG.logger?.warn?.("Shared Memories: the offer failed", err));
    });
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (setting?.key === `starwarsffg.${COUNTER}`) this._sweep();
      });
    }
    Hooks.on("deleteCombat", () => {
      if (!counterKept()) this._sweep(true);
    });
    // an encounter that ended while no GM was there
    this._sweep();
  }
}
