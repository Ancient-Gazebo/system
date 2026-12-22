/**
 * Ion house rules ("Ion and You"): what a hit from a weapon with the Ion quality does beyond its damage.
 * Table tool, setting `enableIonRules`.
 *
 * The attack card of a hit with an Ion weapon has an Apply Ion button (caught page-wide, see
 * attack-card-buttons.js). Only the hit matters; wounds or strain do not have to get through, except a
 * personal-scale weapon against a vehicle.
 *
 * Characters (and NPCs):
 *   - One of the target's equipped items is hit: weapons, armour, gear and cybernetics (gear flagged
 *     "Counts as a Cybernetic"). It is picked with 1d(number of items), or by a Called Shot.
 *   - An item with the "Ion Resistant" Sheet Option can still be rolled, but then nothing happens.
 *   - Otherwise the character makes a check or the item shuts down: Resilience for a cybernetic,
 *     Mechanics for anything else, Computers (Sysops) instead of either for a character whose program
 *     storage is hardened (the actor's "Ion Hardened" Sheet Option). The check starts Hard and gets one
 *     harder for every success; past Formidable each further success upgrades it instead. The count
 *     resets when an item is shut down, and when the session ends (helpers/destiny-session.js: the
 *     same session the Destiny house rules count by).
 *     A player character's owner gets a roll request; anyone else is rolled by whoever applied it.
 *   - A Despair on a success can be spent (a button on the result card) to upgrade the next check and
 *     deal 3 strain; on a failure, to shut down another item, rolled for the same way.
 *   - A shut-down item is flagged `flags.starwarsffg.ionDisabled`: its Active Effects are suppressed
 *     (ActiveEffectFFG#isSuppressed - an armour's soak and defence, a cybernetic's bonuses), a weapon
 *     cannot be rolled (DiceHelpers.getWeaponStatus), and the sheet marks it. It comes back when the
 *     encounter ends (the Encounter Recovery counter moves on, or the combat is deleted when that counter
 *     is not kept) or after a Hard Mechanics check, from the mark on the sheet or the result card.
 *   - Droid (Antique) characters also take an automatic Critical Injury. When the hit triggers a
 *     Critical Injury anyway, that one gains +10 instead: Apply Crit adds it.
 *
 * Vehicles suffer the Component Hit Critical Hit on a random component from Age of Rebellion Table 7-10
 * (silhouette 4 or less) or 7-11 (silhouette 5 or more), or the one a Called Shot aimed at. A personal
 * weapon only does this once its damage has got through (Apply Damage records that on the card).
 *
 * Called Shots are the Aim maneuver's second use (Age of Rebellion p.215): with exactly one target, a
 * weapon attack's roll dialog offers the target's wielded weapons and cybernetics (a vehicle's
 * components), at 2 setback after one Aim maneuver or 1 after two. The choice is kept on the attack
 * (`flags.starwarsffg.attack.calledShot`) and Apply Ion starts on it.
 */
import WeaponQualities from "./weapon-qualities.js";
import SpendResults from "./spend-results.js";
import DiceHelpers from "./dice-helpers.js";
import DestinySession from "./destiny-session.js";
import Medicine from "./medicine.js";
import ItemDamage from "./item-damage.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { attackTarget, ownTargetsOnly, playersMayApply } from "./attack-target.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML, loc } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";

const SETTING = "enableIonRules";
const STATE_FLAG = "ion";
const DISABLED_FLAG = "ionDisabled";
const RESULT_FLAG = "ionResult";
const ANTIQUE_FLAG = "ionAntique";
const DAMAGED_FLAG = "ionDamaged";
const COUNTER = "recoveryEncounter";
const ITEM_TYPES = ["weapon", "armour", "gear"];
const ACTOR_TYPES = ["character", "nemesis", "rival", "minion"];
const BASE_DIFFICULTY = 3;
const MAX_DIFFICULTY = 5;
const REPAIR_DIFFICULTY = 3;
const DESPAIR_STRAIN = 3;
const DIFFICULTY_NAMES = ["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"];
// not the abilities of people who work with them ("Antique Overdrive Emitter", "Antique Pilot")
export const ANTIQUE = /antique(?!\s+(?:overdrive|pilot))/i;

/** Age of Rebellion Table 7-10 (silhouette 4 or less) and Table 7-11 (silhouette 5 or more). */
const SMALL_COMPONENTS = ["supportDroid", "ejectionSystem", "weaponSystem", "sensors", "comms", "sublightEngines", "hyperdrive", "shields"];
const LARGE_COMPONENTS = ["landingGear", "weaponSystem", "sensors", "comms", "sublightEngines", "hyperdrive", "shields", "landingBay", "cargoHold", "bridge"];

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Ion.${key}`, data) : game.i18n.localize(`SWFFG.Ion.${key}`));
const tl = (key, data) => escapeHTML(t(key, data));

function currentEncounter() {
  try {
    return Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", COUNTER))) || 1);
  } catch (err) {
    return 1;
  }
}

function currentSession() {
  try {
    return DestinySession.state().session ?? "";
  } catch (err) {
    return "";
  }
}

/** The online player who owns an actor, if any. */
function playerFor(actor) {
  return game.users.find((user) => user.active && !user.isGM && (user.character?.id === actor.id || actor.testUserPermission?.(user, "OWNER"))) ?? null;
}

/** A skill key of an actor whose key or label matches. */
function skillMatching(actor, exact, pattern) {
  const skills = actor?.system?.skills ?? {};
  if (exact && skills[exact]) return exact;
  return Object.keys(skills).find((key) => pattern.test(key) || pattern.test(game.i18n.localize(skills[key]?.label ?? ""))) ?? null;
}

function difficultyName(value) {
  return game.i18n.localize(`SWFFG.Difficulty${DIFFICULTY_NAMES[Math.clamp(value, 0, MAX_DIFFICULTY)]}`);
}

/** The world's Component Hit Critical Hit, matched as crit automation matches it (name, brackets ignored). */
function componentHitItem() {
  return (
    game.items.find((item) => {
      if (item.type !== "criticaldamage") return false;
      const override = item.flags?.starwarsffg?.critKey;
      const key = typeof override === "string" && override ? override.toLowerCase() : String(item.name ?? "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z]/g, "");
      return key === "componenthit";
    }) ?? null
  );
}

export default class IonRules {
  /** Open Apply Ion dialogs by message id, so a repeated click brings the open one forward. */
  static _open = new Map();

  /** Result-card actions being carried out on this client (message id : action). */
  static _spending = new Set();

  static get enabled() {
    try {
      return Boolean(game.settings.get("starwarsffg", SETTING));
    } catch (err) {
      return false;
    }
  }

  /* -------------------------------------------- */
  /*  Items and actors                            */
  /* -------------------------------------------- */

  /** @returns {boolean} whether an item has been shut down by Ion (and the rules are on) */
  static isDisabled(item) {
    return Boolean(item?.flags?.starwarsffg?.[DISABLED_FLAG]) && this.enabled;
  }

  static isCybernetic(item) {
    return Boolean(item?.flags?.starwarsffg?.config?.countsAsCybernetic);
  }

  /** The sheet's Ion Resistant option, or an Ion-Shielded item (flags.starwarsffg.ionShielded, helpers/item-rules.js): the hit lands and does nothing. */
  static isResistant(item) {
    return Boolean(item?.flags?.starwarsffg?.config?.ionResistant || item?.flags?.starwarsffg?.ionShielded);
  }

  static isHardened(actor) {
    return Boolean(actor?.flags?.starwarsffg?.config?.ionHardened);
  }

  /** A PNCA antique droid: an Antique species, species ability or ability item. */
  static isAntique(actor) {
    for (const item of actor?.items ?? []) {
      if (item.type === "species") {
        if (ANTIQUE.test(item.name ?? "")) return true;
        if (Object.values(item.system?.abilities ?? {}).some((ability) => ANTIQUE.test(ability?.name ?? ""))) return true;
      }
      if (item.type === "ability" && ANTIQUE.test(item.name ?? "")) return true;
    }
    return false;
  }

  /** "Cybernetic", "Weapon", "Armour", "Gear". */
  static kindLabel(item) {
    if (this.isCybernetic(item)) return t("Kind.cybernetic");
    return t(`Kind.${item.type}`);
  }

  /**
   * What an Ion hit can affect: the equipped weapons, armour, gear and cybernetics that are still
   * working. An NPC with nothing marked equipped (an imported stat block) counts everything it has.
   * @returns {Item[]}
   */
  static candidates(actor, { exclude = [] } = {}) {
    // an Ion-Shielded item stays a target: "does not shut down" means the hit lands on it and does nothing (isResistant),
    // not that the hit moves to another item
    const all = (actor?.items?.contents ?? []).filter((item) => ITEM_TYPES.includes(item.type) && !item.flags?.starwarsffg?.[DISABLED_FLAG] && !exclude.includes(item.id));
    const equipped = all.filter((item) => item.system?.equippable?.equipped);
    if (equipped.length || actor?.type === "character") return equipped;
    return all;
  }

  /** What a Called Shot can aim at: a wielded weapon or a cybernetic. */
  static calledShotTargets(actor) {
    return this.candidates(actor).filter((item) => item.type === "weapon" || this.isCybernetic(item));
  }

  /** @returns {string[]} the component table for a vehicle's silhouette */
  static components(actor) {
    const silhouette = Number(actor?.system?.stats?.silhouette?.value) || 0;
    return silhouette >= 5 ? LARGE_COMPONENTS : SMALL_COMPONENTS;
  }

  /* -------------------------------------------- */
  /*  The check                                   */
  /* -------------------------------------------- */

  /** @returns {{steps: number, upgrades: number}} the actor's resistance this session */
  static state(actor) {
    const stored = actor?.flags?.starwarsffg?.[STATE_FLAG];
    if (!stored || stored.session !== currentSession()) return { steps: 0, upgrades: 0 };
    return { steps: n(stored.steps), upgrades: n(stored.upgrades) };
  }

  static async _setState(actor, state) {
    await actor.setFlag("starwarsffg", STATE_FLAG, { session: currentSession(), steps: n(state.steps), upgrades: n(state.upgrades) });
  }

  /**
   * Hard, one harder per successful resistance, upgraded past Formidable; and the upgrades a Despair added.
   * @returns {{difficulty: number, upgrades: number, label: string}}
   */
  static difficulty(actor) {
    const state = this.state(actor);
    const total = BASE_DIFFICULTY + state.steps;
    const difficulty = Math.min(MAX_DIFFICULTY, total);
    const upgrades = Math.max(0, total - MAX_DIFFICULTY) + state.upgrades;
    const label = upgrades ? t("DifficultyUpgraded", { difficulty: difficultyName(difficulty), count: upgrades }) : difficultyName(difficulty);
    return { difficulty, upgrades, label };
  }

  /** The skill the check is made with, and its label. */
  static skillFor(actor, item) {
    let key = null;
    // the GOCK list splits Computers into Hacking / Sysops; the stock list has one Computers skill
    if (this.isHardened(actor)) key = skillMatching(actor, "Computers-Sysops", /sysops/i) ?? skillMatching(actor, "Computers", /^computers$/i);
    if (!key && this.isCybernetic(item)) key = skillMatching(actor, "Resilience", /resilien|résistance|widerstand/i);
    if (!key) key = Medicine.mechanicsKey(actor);
    key ??= this.isCybernetic(item) ? "Resilience" : "Mechanics";
    const label = game.i18n.localize(actor?.system?.skills?.[key]?.label ?? CONFIG.FFG?.skills?.[key]?.label ?? key);
    return { key, label };
  }

  /* -------------------------------------------- */
  /*  The attack card                             */
  /* -------------------------------------------- */

  /** @returns {?object} the attack's Ion weapon that hit (WeaponQualities.attackContext), if any */
  static ionWeapon(message) {
    for (const weapon of ["primary", "second"]) {
      const context = WeaponQualities.attackContext(message, weapon);
      if (context?.qualities?.ion && context.hit) return context;
    }
    return null;
  }

  static mayUse(message) {
    return this.enabled && (game.user.isGM || playersMayApply(message));
  }

  /** Called from the renderChatMessageHTML hook: the button stays for those who may use it. */
  static bindChatMessage(message, html) {
    const root = html?.[0] ?? html;
    const button = root?.querySelector?.(".ffg-apply-ion");
    if (button && !this.mayUse(message)) button.remove();
    this._bindResultCard(message, root);
  }

  /** A click on the card's button (caught page-wide, see attack-card-buttons.js). */
  static click(message) {
    if (!this.mayUse(message)) return;
    return this.show(message);
  }

  static async show(message) {
    if (this._open.has(message.id)) {
      this._open.get(message.id)?.bringToFront?.();
      return;
    }
    const context = this.ionWeapon(message);
    if (!context) return ui.notifications.warn(t("Errors.NoIonHit"));
    const target = attackTarget(message);
    if (!target?.actor) return ui.notifications.warn(t(ownTargetsOnly(message) ? "Errors.NoOwnTarget" : "Errors.NoTarget"));
    const actor = target.actor;
    this._open.set(message.id, null);
    try {
      if (actor.type === "vehicle") await this._vehicleDialog(message, context, target, actor);
      else if (ACTOR_TYPES.includes(actor.type)) await this._characterDialog(message, context, target, actor);
      else ui.notifications.warn(t("Errors.Unsupported"));
    } finally {
      this._open.delete(message.id);
    }
  }

  /** The Called Shot the attack was rolled with, when it was aimed at this actor. */
  static _calledShot(message, actor) {
    const called = message?.flags?.starwarsffg?.attack?.calledShot;
    if (!called?.id || !actor) return null;
    return called.actorUuid === actor.uuid || (called.actorId && called.actorId === actor.id) ? called : null;
  }

  /* -------------------------------------------- */
  /*  Characters                                  */
  /* -------------------------------------------- */

  static async _characterDialog(message, context, target, actor) {
    const items = this.candidates(actor);
    const called = this._calledShot(message, actor);
    const preset = called && items.some((item) => item.id === called.id) ? called.id : "random";
    const antique = this.isAntique(actor);
    const critTriggered = SpendResults.critActivations(message, context.weapon) > 0;
    const antiqueState = message.flags?.starwarsffg?.[ANTIQUE_FLAG]?.[actor.id];
    const check = this.difficulty(actor);

    const list = items
      .map((item, index) => {
        const tags = [this.kindLabel(item), this.isResistant(item) ? t("Resistant") : ""].filter(Boolean).join(", ");
        return `<li><strong>${index + 1}.</strong> ${escapeHTML(item.name)} <small>(${escapeHTML(tags)})</small></li>`;
      })
      .join("");
    const options = [
      `<option value="random" ${preset === "random" ? "selected" : ""}>${tl("PickRandom", { count: items.length })}</option>`,
      ...items.map((item) => `<option value="${item.id}" ${preset === item.id ? "selected" : ""}>${tl("PickCalled", { item: item.name })}</option>`),
    ].join("");

    let antiqueHtml = "";
    if (antique) {
      if (antiqueState) antiqueHtml = `<p class="ffg-ion-note"><i class="fa-solid fa-robot"></i> ${tl(antiqueState === "merged" ? "Antique.AlreadyMerged" : "Antique.AlreadyRolled")}</p>`;
      else if (critTriggered) antiqueHtml = `<p class="ffg-ion-note"><i class="fa-solid fa-robot"></i> ${tl("Antique.Merged")}</p><input type="hidden" name="antique" value="merge" />`;
      else
        antiqueHtml = `<div class="ffg-ion-row"><label><i class="fa-solid fa-robot"></i> ${tl("Antique.Label")}</label>
          <select name="antique">
            <option value="roll">${tl("Antique.Roll")}</option>
            <option value="merge">${tl("Antique.Merge")}</option>
            <option value="none">${tl("Antique.None")}</option>
          </select></div>`;
    }

    const content = `<div class="ffg-ion-dialog">
      <p class="ffg-ion-note"><i class="fa-solid fa-bolt"></i> ${tl("HitNote", { weapon: context.name, target: target.name })}</p>
      ${antiqueHtml}
      ${
        items.length
          ? `<ol class="ffg-ion-list">${list}</ol>
             <div class="ffg-ion-row"><label>${tl("Pick")}</label><select name="pick">${options}</select></div>
             <p class="ffg-ion-note">${tl("CheckNote", { difficulty: check.label })}${this.isHardened(actor) ? ` ${tl("HardenedNote")}` : ""}</p>`
          : `<p class="ffg-ion-note">${tl("NothingEquipped", { target: target.name })}</p>`
      }
    </div>`;

    const choice = await DialogV2.wait({
      window: { title: t("Title", { target: target.name }), icon: "fa-solid fa-bolt" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 460 },
      content,
      render: (_event, dialog) => this._open.set(message.id, dialog),
      buttons: [
        {
          action: "apply",
          icon: "fa-solid fa-bolt",
          label: t("Apply"),
          default: true,
          callback: (_event, _button, dialog) => ({
            pick: dialog.element.querySelector("[name=pick]")?.value ?? null,
            antique: dialog.element.querySelector("[name=antique]")?.value ?? null,
          }),
        },
        { action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel") },
      ],
      rejectClose: false,
    });
    if (!choice || typeof choice !== "object") return;

    if (antique && choice.antique && !antiqueState) await this._antiqueCrit(message, actor, choice.antique);
    if (!items.length) return;

    let item;
    let roll = null;
    if (choice.pick && choice.pick !== "random") item = items.find((entry) => entry.id === choice.pick);
    if (!item) {
      roll = await new Roll(`1d${items.length}`).evaluate();
      item = items[roll.total - 1];
    }
    await this.strike(actor, item, { roll, called: !roll, sourceMessage: message, weaponName: context.name, targetName: target.name });
  }

  /**
   * An Ion hit lands on one item: resisted outright, or the check is asked for.
   * @param {Actor} actor
   * @param {Item} item
   * @param {object} info  the d# roll (null for a Called Shot), the attack, names for the card
   */
  static async strike(actor, item, { roll = null, called = false, sourceMessage = null, weaponName = "", targetName = "" } = {}) {
    const name = targetName || actor.name;
    const how = roll ? t("Card.Rolled", { result: roll.total, faces: roll.dice?.[0]?.faces ?? "?" }) : called ? t("Card.Called") : "";
    if (this.isResistant(item)) {
      await this._card(actor, {
        title: t("Card.Title", { weapon: weaponName || t("Ion") }),
        lines: [t("Card.Hits", { target: name, item: item.name, how }), t("Card.Resistant", { item: item.name })],
        rolls: roll ? [roll] : [],
        speakerSource: sourceMessage,
      });
      return;
    }
    const { key: skill, label: skillLabel } = this.skillFor(actor, item);
    const check = this.difficulty(actor);
    await this._card(actor, {
      title: t("Card.Title", { weapon: weaponName || t("Ion") }),
      lines: [t("Card.Hits", { target: name, item: item.name, how }), t("Card.MustCheck", { target: name, difficulty: check.label, skill: skillLabel, item: item.name })],
      rolls: roll ? [roll] : [],
      speakerSource: sourceMessage,
    });
    const ion = { actorUuid: actor.uuid, itemId: item.id, itemName: item.name, sourceMessageId: sourceMessage?.id ?? null };
    const request = { actorUuid: actor.uuid, skill, difficulty: check.difficulty, upgrades: check.upgrades, label: t("RequestLabel", { item: item.name }), ion };
    const player = playerFor(actor);
    if (game.user.isGM && player && actor.hasPlayerOwner) {
      const { default: RollRequestApp } = await import("../apps/roll-request.js");
      await RollRequestApp.send({ ...request, userId: player.id });
    } else if (actor.isOwner) {
      await this.openRoll(request);
    } else {
      ui.notifications.warn(t("Errors.CannotRoll", { target: name }));
    }
  }

  /** Open the roll dialog for an Ion check (the answer to a roll request, or rolled at once). */
  static async openRoll(request) {
    const actor = await fromUuid(request.actorUuid);
    if (!actor) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NoActor"));
    if (!actor.isOwner) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NotOwner"));
    const ion = request.ion ?? {};
    const item = actor.items.get(ion.itemId);
    if (!item) return ui.notifications.warn(t("Errors.ItemGone", { item: ion.itemName ?? "?" }));
    if (item.flags?.starwarsffg?.[DISABLED_FLAG]) return ui.notifications.info(t("Errors.AlreadyDown", { item: item.name }));
    // worked out again here: the count may have moved since the request was sent
    const { key: skill, label: skillLabel } = this.skillFor(actor, item);
    const check = this.difficulty(actor);
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, baseDifficulty: check.difficulty });
    const pool = rolled.dicePool;
    pool.upgradeDifficulty(check.upgrades);
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${skillLabel}`,
      rolled.label ?? skill,
      { name: skillLabel, type: "skill" },
      t("Flavor", { item: item.name }),
      undefined,
      {
        rollMode: request.rollMode,
        messageFlags: { ionRoll: { actorUuid: actor.uuid, itemId: item.id } },
        onRolled: (message, roll) => this.resolve(actor, { ...ion, itemId: item.id, itemName: item.name }, roll ?? message?.rolls?.[0]),
      }
    );
  }

  /** Apply an Ion check's result. Runs on the roller's client, which owns the actor. */
  static async resolve(actor, ion, roll) {
    actor = (await fromUuid(actor.uuid)) ?? actor;
    const item = actor.items.get(ion.itemId);
    const ffg = roll?.ffg ?? {};
    const success = n(ffg.success) > 0;
    const despair = n(ffg.despair) > 0;
    const state = this.state(actor);
    const lines = [];
    const actions = [];
    if (success) {
      // a Despair's upgrade was for this check only: it is used up
      await this._setState(actor, { steps: state.steps + 1, upgrades: 0 });
      lines.push(t("Card.Resisted", { target: actor.name, item: ion.itemName, next: this.difficulty(actor).label }));
      if (despair) actions.push({ action: "upgrade", icon: "fa-solid fa-arrow-up", label: t("Card.SpendUpgrade", { strain: DESPAIR_STRAIN }) });
    } else {
      if (item) await this.setDisabled(actor, item, true);
      await this._setState(actor, { steps: 0, upgrades: 0 });
      lines.push(t("Card.ShutDown", { target: actor.name, item: ion.itemName }));
      if (despair) actions.push({ action: "another", icon: "fa-solid fa-plug-circle-xmark", label: t("Card.SpendAnother") });
      if (item) actions.push({ action: "repair", icon: "fa-solid fa-screwdriver-wrench", label: t("Card.Repair") });
    }
    await this._card(actor, {
      title: t("Card.ResultTitle", { item: ion.itemName }),
      lines,
      actions,
      flags: { [RESULT_FLAG]: { actorUuid: actor.uuid, itemId: ion.itemId, success, used: [] } },
    });
  }

  /** Shut an item down (or bring it back), through the GM when this user cannot write to it. */
  static async setDisabled(actor, item, disabled) {
    const state = disabled ? { encounter: currentEncounter(), time: Date.now() } : null;
    const wasDown = Boolean(item.flags?.starwarsffg?.[DISABLED_FLAG]);
    if (item.isOwner) await item.update({ [`flags.starwarsffg.${DISABLED_FLAG}`]: state });
    else await applyToTargetActor(actor, { type: "ion-item", itemId: item.id, state });
    // Painful Calibration: back online hurts (helpers/item-damage.js)
    if (!disabled && wasDown) await ItemDamage.backOnline(item);
  }

  /* -------------------------------------------- */
  /*  Droid (Antique)                             */
  /* -------------------------------------------- */

  /**
   * The antique droid's automatic Critical Injury: rolled now, or merged into the Critical the hit also
   * triggers (Apply Crit then adds +10).
   */
  static async _antiqueCrit(message, actor, mode) {
    if (mode === "none") return;
    await this._markMessage(message, `${ANTIQUE_FLAG}.${actor.id}`, mode === "merge" ? "merged" : "rolled");
    if (mode === "merge") {
      ui.notifications.info(t("Antique.MergeInfo", { target: actor.name }));
      return;
    }
    const { ApplyCrit } = await import("./apply-crit.js");
    await ApplyCrit.openRoller(actor, { sourceMessageId: message.id, isLinked: !actor.isToken });
  }

  /**
   * Apply Crit's +10 for an antique droid whose Ion hit also triggered a Critical Injury.
   * @returns {number} 10, or 0
   */
  static antiqueCritBonus(message, actor) {
    if (!this.enabled || !actor || !this.isAntique(actor) || !this.ionWeapon(message)) return 0;
    const state = message.flags?.starwarsffg?.[ANTIQUE_FLAG]?.[actor.id];
    // the automatic crit was rolled already: this is a second, ordinary one
    if (state === "rolled") return 0;
    if (!state) this._markMessage(message, `${ANTIQUE_FLAG}.${actor.id}`, "merged");
    return 10;
  }

  /* -------------------------------------------- */
  /*  Vehicles                                    */
  /* -------------------------------------------- */

  static async _vehicleDialog(message, context, target, actor) {
    const components = this.components(actor);
    const large = components === LARGE_COMPONENTS;
    const called = this._calledShot(message, actor);
    const preset = called && components.includes(called.id) ? called.id : "random";
    const personal = context.item?.type === "weapon" && !context.item?.flags?.starwarsffg?.config?.countsAsVehicleWeapon;
    const damaged = Boolean(message.flags?.starwarsffg?.[DAMAGED_FLAG]?.[actor.id]);

    const list = components
      .map((key, index) => `<li><strong>${index + 1}.</strong> ${tl(`Component.${key}.Name`)} <small>${tl(`Component.${key}.Effect`)}</small></li>`)
      .join("");
    const options = [
      `<option value="random" ${preset === "random" ? "selected" : ""}>${tl("PickRandom", { count: components.length })}</option>`,
      ...components.map((key) => `<option value="${key}" ${preset === key ? "selected" : ""}>${tl("PickCalled", { item: t(`Component.${key}.Name`) })}</option>`),
    ].join("");
    const content = `<div class="ffg-ion-dialog">
      <p class="ffg-ion-note"><i class="fa-solid fa-bolt"></i> ${tl("VehicleNote", { weapon: context.name, target: target.name, table: large ? "7-11" : "7-10" })}</p>
      <ol class="ffg-ion-list">${list}</ol>
      <div class="ffg-ion-row"><label>${tl("Pick")}</label><select name="pick">${options}</select></div>
      ${personal ? `<label class="ffg-ion-check"><input type="checkbox" name="through" ${damaged ? "checked" : ""} /> ${tl("DamageThrough")}</label>` : ""}
    </div>`;

    const choice = await DialogV2.wait({
      window: { title: t("Title", { target: target.name }), icon: "fa-solid fa-bolt" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 480 },
      content,
      render: (_event, dialog) => this._open.set(message.id, dialog),
      buttons: [
        {
          action: "apply",
          icon: "fa-solid fa-bolt",
          label: t("Apply"),
          default: true,
          callback: (_event, _button, dialog) => ({
            pick: dialog.element.querySelector("[name=pick]")?.value ?? "random",
            through: dialog.element.querySelector("[name=through]")?.checked ?? true,
          }),
        },
        { action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel") },
      ],
      rejectClose: false,
    });
    if (!choice || typeof choice !== "object") return;
    if (personal && !choice.through) {
      ui.notifications.warn(t("Errors.NoDamageThrough", { target: target.name }));
      return;
    }
    let component = components.includes(choice.pick) ? choice.pick : null;
    let roll = null;
    if (!component) {
      roll = await new Roll(`1d${components.length}`).evaluate();
      component = components[roll.total - 1];
    }
    await this.componentHit(actor, component, { roll, sourceMessage: message, weaponName: context.name, targetName: target.name });
  }

  /** The Component Hit Critical Hit on one component, named after it, through crit automation. */
  static async componentHit(actor, component, { roll = null, sourceMessage = null, weaponName = "", targetName = "" } = {}) {
    const componentName = t(`Component.${component}.Name`);
    const effect = t(`Component.${component}.Effect`);
    const base = componentHitItem();
    const data = base ? base.toObject() : { name: "Component Hit", type: "criticaldamage", system: {} };
    delete data._id;
    data.name = `${base?.name ?? "Component Hit"} (${componentName})`;
    const description = `<p><strong>${escapeHTML(t("CritPrefix", { component: componentName }))}</strong> ${escapeHTML(effect)}</p>`;
    foundry.utils.setProperty(data, "system.description", `${description}${data.system?.description ?? ""}`);
    foundry.utils.setProperty(data, "flags.starwarsffg.critContext", { appliedBy: game.user.id, sourceMessageId: sourceMessage?.id ?? null });
    foundry.utils.setProperty(data, "flags.starwarsffg.ionComponent", component);
    if (data.flags?.starwarsffg) {
      delete data.flags.starwarsffg.critState;
      delete data.flags.starwarsffg.critSuppressed;
      delete data.flags.starwarsffg.critSuppressedCombat;
    }
    const ok = await applyToTargetActor(actor, { type: "crit", items: [data] });
    if (!ok) return;
    const how = roll ? t("Card.Rolled", { result: roll.total, faces: roll.dice?.[0]?.faces ?? "?" }) : t("Card.Called");
    await this._card(actor, {
      title: t("Card.Title", { weapon: weaponName || t("Ion") }),
      lines: [t("Card.Component", { target: targetName || actor.name, component: componentName, how }), effect],
      rolls: roll ? [roll] : [],
      speakerSource: sourceMessage,
    });
  }

  /** Apply Damage got damage through to a vehicle: a personal Ion weapon may now hit a component. */
  static async recordVehicleDamage(message, actor) {
    if (!this.enabled || actor?.type !== "vehicle" || !this.ionWeapon(message)) return;
    await this._markMessage(message, `${DAMAGED_FLAG}.${actor.id}`, true);
  }

  /* -------------------------------------------- */
  /*  Cards                                       */
  /* -------------------------------------------- */

  static async _markMessage(message, path, value) {
    if (!message?.canUserModify?.(game.user, "update")) return;
    try {
      await message.update({ [`flags.starwarsffg.${path}`]: value });
    } catch (err) {
      CONFIG.logger?.debug?.("Ion: could not mark the attack", err);
    }
  }

  /**
   * Post an Ion card. A styled div title, not an <h3>: Chat Portrait moves pictures into card headings.
   * Buttons are caught page-wide (see register).
   */
  static async _card(actor, { title, lines = [], actions = [], rolls = [], flags = {}, speakerSource = null } = {}) {
    const buttons = actions
      .map((entry) => `<button type="button" class="ffg-ion-action" data-ion-action="${entry.action}"><i class="${entry.icon}"></i> ${escapeHTML(entry.label)}</button>`)
      .join("");
    const content = `<div class="ffg-spend-card ffg-ion-card">
      <div class="ffg-spend-card-title"><i class="fa-solid fa-bolt"></i> <strong>${escapeHTML(title)}</strong></div>
      ${lines.filter(Boolean).map((line) => `<div class="ffg-spend-card-desc">${escapeHTML(line)}</div>`).join("")}
      ${buttons ? `<div class="ffg-chat-actions">${buttons}</div>` : ""}
    </div>`;
    const data = { speaker: ChatMessage.getSpeaker({ actor }), content, flags: { starwarsffg: flags } };
    if (rolls.length) data.rolls = rolls;
    const whisper = (speakerSource?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = whisper;
    return ChatMessage.create(data);
  }

  /** A result card's buttons: for the actor's owners and the GM, each once. */
  static _bindResultCard(message, root) {
    const result = message?.flags?.starwarsffg?.[RESULT_FLAG];
    if (!result || !root?.querySelectorAll) return;
    let actor = null;
    try {
      actor = fromUuidSync(result.actorUuid);
    } catch (err) {
      actor = null;
    }
    const used = Array.isArray(result.used) ? result.used : [];
    for (const button of root.querySelectorAll(".ffg-ion-action")) {
      const action = button.dataset.ionAction;
      const allowed = game.user.isGM || actor?.isOwner || (action === "repair" && actor);
      if (!allowed || used.includes(action)) button.remove();
    }
  }

  static async _onAction(message, action) {
    const result = message?.flags?.starwarsffg?.[RESULT_FLAG];
    if (!result) return;
    const actor = await fromUuid(result.actorUuid);
    if (!actor) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NoActor"));
    const item = actor.items.get(result.itemId);
    if (action === "repair") {
      if (!item) return ui.notifications.warn(t("Errors.ItemGone", { item: "?" }));
      return this.repair(actor, item);
    }
    if (!(game.user.isGM || actor.isOwner)) return;
    const used = Array.isArray(result.used) ? result.used : [];
    if (used.includes(action)) return;
    // a second click arriving before the card is marked must not spend the Despair again
    const key = `${message.id}:${action}`;
    if (this._spending.has(key)) return;
    this._spending.add(key);
    try {
      if (message.canUserModify(game.user, "update")) await message.update({ [`flags.starwarsffg.${RESULT_FLAG}.used`]: [...used, action] });
      await this._spendDespair(message, result, actor, action);
    } finally {
      this._spending.delete(key);
    }
  }

  /** Spend a result card's Despair (see _onAction). */
  static async _spendDespair(message, result, actor, action) {
    if (action === "upgrade") {
      const state = this.state(actor);
      await this._setState(actor, { steps: state.steps, upgrades: state.upgrades + 1 });
      const track = strainTrack(actor, true);
      if (track) await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: DESPAIR_STRAIN });
      await this._card(actor, {
        title: t("Card.DespairTitle"),
        lines: [t(track === "wounds" ? "Card.UpgradedWounds" : "Card.Upgraded", { target: actor.name, strain: DESPAIR_STRAIN, next: this.difficulty(actor).label })],
      });
    } else if (action === "another") {
      const items = this.candidates(actor, { exclude: [result.itemId] });
      if (!items.length) {
        await this._card(actor, { title: t("Card.DespairTitle"), lines: [t("Card.NothingElse", { target: actor.name })] });
        return;
      }
      const roll = await new Roll(`1d${items.length}`).evaluate();
      const second = items[roll.total - 1];
      const how = t("Card.Rolled", { result: roll.total, faces: items.length });
      const lines = [t("Card.Hits", { target: actor.name, item: second.name, how })];
      if (this.isResistant(second)) lines.push(t("Card.Resistant", { item: second.name }));
      else {
        await this.setDisabled(actor, second, true);
        lines.push(t("Card.ShutDown", { target: actor.name, item: second.name }));
      }
      await this._card(actor, {
        title: t("Card.DespairTitle"),
        lines,
        rolls: [roll],
        actions: this.isResistant(second) ? [] : [{ action: "repair", icon: "fa-solid fa-screwdriver-wrench", label: t("Card.Repair") }],
        flags: this.isResistant(second) ? {} : { [RESULT_FLAG]: { actorUuid: actor.uuid, itemId: second.id, success: false, used: ["another"] } },
      });
    }
  }

  /* -------------------------------------------- */
  /*  Repair                                      */
  /* -------------------------------------------- */

  /**
   * Bring a shut-down item back: a Hard Mechanics check by a character this user owns (the item's
   * owner by default), or the GM restoring it outright.
   */
  static async repair(actor, item) {
    if (!item?.flags?.starwarsffg?.[DISABLED_FLAG]) return ui.notifications.info(t("Errors.NotDown", { item: item?.name ?? "?" }));
    const repairers = new Map();
    const consider = (candidate) => {
      if (candidate?.isOwner && ACTOR_TYPES.includes(candidate.type) && Medicine.mechanicsKey(candidate)) repairers.set(candidate.uuid, candidate);
    };
    consider(actor);
    consider(game.user.character);
    for (const token of canvas?.tokens?.controlled ?? []) consider(token.actor);
    const options = [...repairers.values()].map((entry) => `<option value="${escapeHTML(entry.uuid)}">${escapeHTML(entry.name)}</option>`).join("");
    const buttons = [];
    if (options) buttons.push({ action: "check", icon: "fa-solid fa-screwdriver-wrench", label: t("Repair.Check"), default: true, callback: (_e, _b, dialog) => ({ mode: "check", uuid: dialog.element.querySelector("[name=repairer]")?.value }) });
    // Soft / Hard Reboot (flags.starwarsffg.ionReboot "action" | "incidental"): the owner switches it back on, once a session
    const reboot = item.flags?.starwarsffg?.ionReboot;
    const sessionStamp = `s:${DestinySession.state().session ?? "first"}`;
    if (reboot && actor.isOwner && item.flags?.starwarsffg?.ionRebootUsed !== sessionStamp) {
      buttons.push({ action: "reboot", icon: "fa-solid fa-power-off", label: t(reboot === "incidental" ? "Repair.RebootIncidental" : "Repair.RebootAction"), callback: () => ({ mode: "reboot" }) });
    }
    if (game.user.isGM) buttons.push({ action: "restore", icon: "fa-solid fa-plug", label: t("Repair.Restore"), callback: () => ({ mode: "restore" }) });
    if (!buttons.length) return ui.notifications.warn(t("Errors.NoRepairer"));
    buttons.push({ action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel") });
    const choice = await DialogV2.wait({
      window: { title: t("Repair.Title", { item: item.name }), icon: "fa-solid fa-screwdriver-wrench" },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="ffg-ion-dialog">
        <p class="ffg-ion-note">${tl("Repair.Hint", { item: item.name, target: actor.name, difficulty: difficultyName(REPAIR_DIFFICULTY) })}</p>
        ${options ? `<div class="ffg-ion-row"><label>${tl("Repair.Who")}</label><select name="repairer">${options}</select></div>` : ""}
      </div>`,
      buttons,
      rejectClose: false,
    });
    if (!choice || typeof choice !== "object") return;
    if (choice.mode === "reboot") {
      await this.setDisabled(actor, item, false);
      if (item.isOwner) await item.update({ "flags.starwarsffg.ionRebootUsed": sessionStamp });
      await this._card(actor, { title: t("Card.RepairTitle", { item: item.name }), lines: [t("Repair.Rebooted", { item: item.name, target: actor.name })] });
      return;
    }
    if (choice.mode === "restore") {
      await this.setDisabled(actor, item, false);
      await this._card(actor, { title: t("Card.RepairTitle", { item: item.name }), lines: [t("Repair.Restored", { item: item.name, target: actor.name })] });
      return;
    }
    const repairer = choice.uuid ? await fromUuid(choice.uuid) : null;
    if (!repairer) return;
    const skill = Medicine.mechanicsKey(repairer);
    const label = game.i18n.localize(repairer.system?.skills?.[skill]?.label ?? skill);
    const rolled = await DiceHelpers.assemblePool({ actorData: repairer.system, baseSkillKey: skill, baseDifficulty: REPAIR_DIFFICULTY });
    await DiceHelpers.displayRollDialog(
      await repairer.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label ?? skill,
      { name: label, type: "skill" },
      t("Repair.Flavor", { item: item.name, target: actor.name }),
      undefined,
      {
        onRolled: async (_message, roll) => {
          const success = n(roll?.ffg?.success) > 0;
          const fresh = (await fromUuid(actor.uuid)) ?? actor;
          const current = fresh.items.get(item.id);
          if (success && current) await this.setDisabled(fresh, current, false);
          await this._card(fresh, {
            title: t("Card.RepairTitle", { item: item.name }),
            lines: [t(success ? "Repair.Success" : "Repair.Failure", { item: item.name, target: fresh.name, repairer: repairer.name })],
          });
        },
      }
    );
  }

  /* -------------------------------------------- */
  /*  Sheets                                      */
  /* -------------------------------------------- */

  /** Mark shut-down items on an actor sheet; the mark opens the repair. */
  static decorateSheet(app, element) {
    if (!this.enabled) return;
    const actor = app?.actor ?? app?.document;
    const root = element?.[0] ?? element;
    if (!actor?.items || !root?.querySelectorAll) return;
    for (const row of root.querySelectorAll("li.item[data-item-id]")) {
      const item = actor.items.get(row.dataset.itemId);
      if (!item?.flags?.starwarsffg?.[DISABLED_FLAG] || row.querySelector(".ffg-ion-badge")) continue;
      row.classList.add("ffg-ion-disabled");
      const badge = document.createElement("a");
      badge.className = "ffg-ion-badge";
      badge.title = t("Badge", { item: item.name });
      badge.innerHTML = `<i class="fa-solid fa-bolt"></i>`;
      badge.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.repair(actor, item);
      });
      (row.querySelector(".item-name") ?? row).append(badge);
    }
  }

  /* -------------------------------------------- */
  /*  Called Shot (roll dialog)                   */
  /* -------------------------------------------- */

  /**
   * The Called Shot row of a weapon attack's roll dialog, with exactly one target. Picking something
   * adds the Aim maneuver's setback dice; the dice added are remembered so a change takes back exactly
   * them, and a pool rebuild (skill swap) puts them back (see reapply).
   */
  static decorateRollBuilder(app, html) {
    if (!this.enabled) return;
    const item = app?.roll?.item;
    // a vehicle's ram (helpers/ramming.js) hits the whole target, not an item it carries
    if (!item || !["weapon", "shipweapon"].includes(item.type) || item.flags?.starwarsffg?.ram) return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-ion-called")) return;
    if (!app._calledShot) {
      const targets = Array.from(game.user.targets ?? []);
      if (targets.length !== 1 || !targets[0]?.actor) return;
      const token = targets[0];
      const actor = token.actor;
      const vehicle = actor.type === "vehicle";
      const choices = vehicle
        ? this.components(actor).map((key) => ({ id: key, name: t(`Component.${key}.Name`) }))
        : this.calledShotTargets(actor).map((entry) => ({ id: entry.id, name: entry.name }));
      if (!choices.length) return;
      app._calledShot = { actorUuid: actor.uuid, actorId: actor.id, targetName: token.name, vehicle, choices, value: "", aim: 1, added: 0 };
    }
    const state = app._calledShot;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-ion-called";
    panel.innerHTML = `<label class="ffg-ion-called-row"><span><i class="fa-solid fa-crosshairs"></i> ${tl("CalledShot.Label", { target: state.targetName })}</span>
        <select data-called="target"><option value="">${tl("CalledShot.None")}</option>${state.choices
          .map((choice) => `<option value="${escapeHTML(choice.id)}" ${choice.id === state.value ? "selected" : ""}>${escapeHTML(choice.name)}</option>`)
          .join("")}</select></label>
      <label class="ffg-ion-called-row"><span>${tl("CalledShot.Aim")}</span>
        <select data-called="aim"><option value="1" ${state.aim === 1 ? "selected" : ""}>${tl("CalledShot.AimOne")}</option><option value="2" ${state.aim === 2 ? "selected" : ""}>${tl("CalledShot.AimTwo")}</option></select></label>`;
    anchor.before(panel);
    const update = () => {
      state.value = panel.querySelector("[data-called=target]")?.value ?? "";
      state.aim = Number(panel.querySelector("[data-called=aim]")?.value) === 2 ? 2 : 1;
      app.dicePool.setback = Math.max(0, app.dicePool.setback - state.added);
      state.added = state.value ? (state.aim === 2 ? 1 : 2) : 0;
      app.dicePool.setback += state.added;
      app._initializeInputs(html);
    };
    for (const select of panel.querySelectorAll("select")) select.addEventListener("change", update);
  }

  /** After the roll dialog rebuilt its pool: put the Called Shot's setback dice back. */
  static reapply(app) {
    if (app?._calledShot?.added) app.dicePool.setback += app._calledShot.added;
  }

  /** @returns {?object} what the attack was aimed at, for `flags.starwarsffg.attack.calledShot` */
  static calledShotFor(app) {
    const state = app?._calledShot;
    if (!state?.value) return null;
    const choice = state.choices.find((entry) => entry.id === state.value);
    return { actorUuid: state.actorUuid, actorId: state.actorId, id: state.value, name: choice?.name ?? "", vehicle: state.vehicle, aim: state.aim };
  }

  /* -------------------------------------------- */
  /*  End of the encounter                        */
  /* -------------------------------------------- */

  /**
   * Bring back items shut down in an encounter that has ended. Active GM only.
   * @param {boolean} [all=false]  every one, whatever the encounter (a combat deleted while the
   *   encounter counter is not kept)
   */
  static async _sweep(all = false) {
    if (!game.users.activeGM?.isSelf) return;
    const current = currentEncounter();
    const ended = (item) => {
      const state = item?.flags?.starwarsffg?.[DISABLED_FLAG];
      // Slow Boot (flags.starwarsffg.ionSlowBoot): one more encounter down per rank
      return Boolean(state) && (all || n(state.encounter) + n(item.flags?.starwarsffg?.ionSlowBoot) < current);
    };
    const actors = new Map();
    for (const actor of game.actors) actors.set(actor.uuid, actor);
    for (const scene of game.scenes) {
      for (const token of scene.tokens) {
        if (token.actorLink || !token.delta?.items?.some?.(ended)) continue;
        if (token.actor) actors.set(token.actor.uuid, token.actor);
      }
    }
    for (const actor of actors.values()) {
      const updates = actor.items.filter(ended).map((item) => ({ _id: item.id, [`flags.starwarsffg.${DISABLED_FLAG}`]: null }));
      const back = actor.items.filter(ended);
      if (updates.length) await actor.updateEmbeddedDocuments("Item", updates).catch(() => null);
      for (const item of back) await ItemDamage.backOnline(item).catch(() => null);
    }
  }

  /** Hooks and the page-wide button listener. Call once at ready. */
  static register() {
    if (!this.enabled) return;
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-ion-action") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      this._onAction(message, button.dataset.ionAction);
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));

    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (setting?.key === `starwarsffg.${COUNTER}`) this._sweep();
      });
    }
    // without the encounter counter (Encounter Recovery and Medicine both off), a combat's end is the encounter's
    Hooks.on("deleteCombat", () => {
      let tracked = false;
      try {
        tracked = game.settings.get("starwarsffg", "enableEncounterRecovery") || game.settings.get("starwarsffg", "enableMedicine");
      } catch (err) {
        tracked = false;
      }
      if (!tracked) this._sweep(true);
    });
    Hooks.on("renderActorSheetFFG", (app, element) => this.decorateSheet(app, element));
  }
}
