/**
 * Character Pilot: a small control panel for running one character through a combat turn.
 *
 * It tracks what the turn has to spend - the action, and the maneuvers (one free, a second by
 * suffering strain or by giving up the action, never more than the character's limit) - and puts
 * the common maneuvers one click away, each applying its effect with the system's own statuses:
 *
 *   Aim             a boost on the next check ("Boost Next Check", stacked)
 *   Guarded Stance  +1 melee defence and a setback on your own combat checks, until the end of
 *                   your next turn
 *   Take Cover      +1 ranged defence until you leave it
 *   Stand Up        clears Prone; free once per round with Jump Up
 *   Assist          a boost on an ally's next check
 *   Draw / Holster  toggles a weapon's equipped state
 *
 * The Statuses section lists the character's statuses and lets whoever is piloting it add any other
 * registered status to it (see CharacterPilot.statusChoices), players included. The talents that
 * upgrade the difficulty of attacks against the character (Dodge, Sense, ...) get steppers of their
 * own: one per kind of attack, each step a stack of the matching ATTACK_UPGRADE status.
 *
 * The turn bookkeeping is stored on the actor (`flags.starwarsffg.pilot`), so it is the same for
 * the player and for a GM looking at the same character, and it resets itself whenever a new turn
 * of that character begins.
 *
 * Critical injuries that change the turn are honoured (helpers/crit-automation.js turnRestrictions):
 * no action while staggered, no free maneuver (Distracted, Hamstrung), one maneuver at most
 * (Temporarily Lame), no second maneuver for strain (Winded), and a strain for the action (At the
 * Brink).
 *
 * "Whose turn is it" follows the initiative slots: a character's turn starts when it claims the
 * current slot, not when a slot it happened to roll comes up (see helpers/combat-turns.js).
 *
 * Opened on a ship or vehicle it shows the Vehicle Pilot instead (apps/vehicle-pilot.js): speed, the
 * Pilot Only maneuvers, Angle Deflector Shields, Gain the Advantage and Damage Control. Talents that can
 * only be used once per session, encounter or round have a Use button each (helpers/talent-uses.js).
 *
 * Recovery puts Recover Strain and Medicine one click away (Medicine is the character's action in a
 * fight). Range shows the band to each target and drives this user's range rings
 * (helpers/range-bands.js). The GM can end a narrative encounter from here
 * (helpers/encounter-recovery.js).
 */
import DiceHelpers from "../helpers/dice-helpers.js";
import EncounterRecovery from "../helpers/encounter-recovery.js";
import WeaponTiming from "../helpers/weapon-timing.js";
import TalentVeterans from "../helpers/talent-veterans.js";
import Medicine from "../helpers/medicine.js";
import RangeBands from "../helpers/range-bands.js";
import StrainRecovery from "../helpers/strain-recovery.js";
import TalentUses from "../helpers/talent-uses.js";
import TalentActions from "../helpers/talent-actions.js";
import TalentTactics from "../helpers/talent-tactics.js";
import TalentMystic from "../helpers/talent-mystic.js";
import ForceEffects from "../helpers/force-effects.js";
import TalentAttacks from "../helpers/talent-attacks.js";
import CharacteristicAbilities from "../helpers/characteristic-abilities.js";
import SignatureRules from "../helpers/signature-rules.js";
import PcForms from "../helpers/pc-forms.js";
import PcAbilities from "../helpers/pc-abilities.js";
import TalentAutomation from "../helpers/talent-automation.js";
import { stampUse } from "../helpers/talent-combat.js";
import Flashback from "../helpers/flashback.js";
import VehiclePilot from "./vehicle-pilot.js";
import { applyToTargetActor } from "../helpers/gm-bridge.js";
import {
  ATTACK_UPGRADE,
  NEXT_CHECK,
  STATUS,
  applyNextCheckLocal,
  applyStackedStatusLocal,
  applyStatusLocal,
  findStatusEffect,
  isStackableStatus,
  removeStackedStatusLocal,
  removeStatusLocal,
  stackCount,
  statusLabel,
  strainTrack,
  isCounterIcon,
  temporaryStatusEffects,
} from "../helpers/status-effects.js";
import { activeCombat, combatantDisposition, currentCombatant, isActorsTurn, turnKey, usesSlots } from "../helpers/combat-turns.js";
import { escapeHTML, loc } from "../helpers/html.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import { chargeActionStrain, turnRestrictions } from "../helpers/crit-automation.js";
import { hasAbility } from "../helpers/unique-abilities.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import GearRules from "../helpers/gear-rules.js";
import Traits from "../helpers/traits.js";

const { ApplicationV2 } = foundry.applications.api;

const FLAG = "pilot";
const DEFAULT_MAX_MANEUVERS = 2;
const EXTRA_MANEUVER_STRAIN = 2;
const FREE_KEY = "free";
const JUMP_UP = "Jump Up";
const MANEUVERS = ["aim", "guarded", "cover", "stand-up", "move", "assist", "gear"];

/** Statuses the GM can toggle on a target from the panel. */
const GM_STATUSES = ["prone", "disoriented", "immobilized", "blinded", "invisible"];
const NEXT_CHECK_BUTTONS = [
  ["boost", "fa-solid fa-plus"],
  ["setback", "fa-solid fa-minus"],
  ["upgradeAbility", "fa-solid fa-arrow-up"],
  ["upgradeDifficulty", "fa-solid fa-triangle-exclamation"],
];

function canPilot(actor) {
  if (actor?.type === "vehicle") return VehiclePilot.canPilot(actor);
  return !!actor && ["character", "nemesis", "rival", "minion"].includes(actor.type) && (game.user.isGM || actor.isOwner);
}

/** The actors this user could be piloting right now: their tokens on the scene, and their character. */
function pilotableActors() {
  const actors = new Map();
  for (const token of canvas?.tokens?.placeables ?? []) {
    if (canPilot(token.actor)) actors.set(token.actor.uuid, { actor: token.actor, name: token.name || token.actor.name });
  }
  const character = game.user.character;
  if (canPilot(character) && ![...actors.values()].some((entry) => entry.actor.id === character.id)) {
    actors.set(character.uuid, { actor: character, name: character.name });
  }
  return [...actors.values()].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

function preferredActor() {
  const controlled = canvas?.tokens?.controlled?.find((token) => canPilot(token.actor));
  if (controlled) return controlled.actor;
  const character = game.user.character;
  if (canPilot(character)) return character.getActiveTokens?.()[0]?.actor ?? character;
  return pilotableActors()[0]?.actor ?? null;
}

export default class CharacterPilot extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this.actorUuid = options.actorUuid ?? preferredActor()?.uuid ?? null;
  }

  /** The one panel each client keeps. */
  static instance = null;

  static DEFAULT_OPTIONS = {
    id: "ffg-character-pilot",
    classes: ["starwarsffg", "ffg-character-pilot"],
    tag: "div",
    window: {
      title: "SWFFG.Pilot.Title",
      icon: "fa-solid fa-gamepad",
      resizable: true,
    },
    position: {
      width: 440,
    },
  };

  static get enabled() {
    return game.settings.get("starwarsffg", "enableCharacterPilot");
  }

  /** Whether this user may run the actor from the panel. */
  static canPilot(actor) {
    return canPilot(actor);
  }

  /**
   * Open the panel, optionally on a specific actor.
   * @param {?Actor} [actor]
   */
  static open(actor = null) {
    if (!this.enabled) return null;
    if (!this.instance) this.instance = new this({ actorUuid: canPilot(actor) ? actor.uuid : undefined });
    else if (canPilot(actor)) this.instance.actorUuid = actor.uuid;
    this.instance.render({ force: true });
    return this.instance;
  }

  /**
   * Do what one of the panel's buttons does without opening it (the action HUD, integrations/stylish-action-hud.js).
   * With the Character Pilot switched off nothing is counted: maneuvers and attacks simply happen.
   * @param {Actor} actor
   * @param {string} action  a `data-pilot` name
   * @param {object} [data]  the button's other data
   */
  static async act(actor, action, data = {}) {
    if (!canPilot(actor)) return;
    if (!this.enabled) {
      if (MANEUVERS.includes(action)) return this.performManeuver(actor, action, { pay: async () => true });
      if (action === "attack") {
        const item = actor.items.get(data.itemId);
        return !item || SpecialAmmo.refuse(item) ? undefined : DiceHelpers.rollItem(item.id, actor);
      }
    }
    return new this({ actorUuid: actor.uuid })._onAction(action, data);
  }

  /** A key for the panel, assigned by whoever wants one: open it on the character in hand, or close it. Call at init. */
  static registerKeybinding() {
    game.keybindings.register("starwarsffg", "characterPilot", {
      name: "SWFFG.Pilot.Keybinding",
      hint: "SWFFG.Pilot.KeybindingHint",
      editable: [],
      onDown: () => {
        if (!this.enabled) return false;
        if (this.instance?.rendered) this.instance.close();
        else this.open(preferredActor());
        return true;
      },
    });
  }

  static refresh() {
    if (this.instance?.rendered) this.instance.render();
  }

  /** @override */
  async close(options) {
    CharacterPilot.instance = null;
    return super.close(options);
  }

  get actor() {
    let actor = null;
    try {
      actor = this.actorUuid ? fromUuidSync(this.actorUuid) : null;
    } catch (err) {
      actor = null;
    }
    if (canPilot(actor)) return actor;
    actor = preferredActor();
    this.actorUuid = actor?.uuid ?? null;
    return actor;
  }

  /* -------------------------------------------- */
  /*  Turn bookkeeping                            */
  /* -------------------------------------------- */

  static maxManeuvers(actor) {
    const stored = Math.trunc(Number(actor.getFlag("starwarsffg", FLAG)?.maxManeuvers));
    // Agility's special ability and Unmatched Mobility: three maneuvers
    return Math.max(Number.isFinite(stored) && stored >= DEFAULT_MAX_MANEUVERS ? stored : DEFAULT_MAX_MANEUVERS, CharacteristicAbilities.maxManeuvers(actor), SignatureRules.maneuvers(actor).max);
  }

  /**
   * The turn record for an actor, reset if it belongs to an earlier turn. Read-only: nothing is
   * written until the character actually does something.
   */
  static turnState(actor) {
    const combat = activeCombat();
    const key = combat ? (isActorsTurn(actor, combat) ? turnKey(combat) : null) : FREE_KEY;
    const stored = actor.getFlag("starwarsffg", FLAG)?.turn;
    const fresh = { key: key ?? stored?.key ?? FREE_KEY, actionUsed: false, actionConverted: false, maneuversUsed: 0, extraManeuvers: 0 };
    // A different key means a different turn: this character's turn has come round again, or the
    // fight ended. While it is someone else's turn the last record is kept, so it can still be read.
    if (!stored || (key && stored.key !== key)) return fresh;
    return {
      key: stored.key,
      actionUsed: !!stored.actionUsed,
      actionConverted: !!stored.actionConverted,
      maneuversUsed: Math.max(0, Math.trunc(Number(stored.maneuversUsed)) || 0),
      extraManeuvers: Math.max(0, Math.trunc(Number(stored.extraManeuvers)) || 0),
    };
  }

  /**
   * Carrying more than the encumbrance threshold by the Brawn rating or more costs the free maneuver; both that are then
   * made cost strain (Age of Rebellion p.159).
   */
  static overburdened(actor) {
    const over = Number(actor?.system?.stats?.encumbranceOverThreshold) || 0;
    return over > 0 && over >= Math.max(1, Number(actor.system.characteristics?.Brawn?.value) || 0);
  }

  /**
   * The free maneuver: one, unless a critical injury or what is carried has taken it away, and those of Unmatched Mobility and of a
   * species with Additional Limbs (which keeps to the limit, so its second one costs no strain).
   */
  static freeManeuvers(actor) {
    return (turnRestrictions(actor).noFreeManeuver || this.overburdened(actor) ? 0 : 1) + SignatureRules.maneuvers(actor).free + Math.max(hasAbility(actor, "Additional Limbs") ? 1 : 0, Traits.freeManeuvers(actor));
  }

  /** The most maneuvers this turn may hold: the character's limit, or less for a critical injury. */
  static maneuverLimit(actor) {
    const max = this.maxManeuvers(actor);
    const crit = turnRestrictions(actor).maxManeuvers;
    return crit ? Math.min(max, crit) : max;
  }

  /** Maneuvers available this turn: the free one, plus those paid for, capped at the limit. */
  static capacity(actor, state) {
    return Math.min(this.maneuverLimit(actor), this.freeManeuvers(actor) + state.extraManeuvers + (state.actionConverted ? 1 : 0));
  }

  /** Staggered: no actions, not even one given up for a maneuver. @returns {boolean} whether one may be taken */
  static mayTakeAction(actor) {
    if (!turnRestrictions(actor).noAction) return true;
    ui.notifications.warn(game.i18n.format("SWFFG.Pilot.Errors.Staggered", { name: actor.name }));
    return false;
  }

  /** Whether this turn already holds as many maneuvers as the character's limit allows, spent or not. */
  static atManeuverLimit(actor) {
    return this.capacity(actor, this.turnState(actor)) >= this.maneuverLimit(actor);
  }

  /** What a granted maneuver is tied to: it is gone with the round it was granted in. */
  static _grantKey() {
    const combat = activeCombat();
    return combat ? `${combat.id}:${combat.round}` : FREE_KEY;
  }

  /**
   * Maneuvers granted on top of the turn's own (`flags.starwarsffg.pilot.granted`): an ally's talent, a spent result, the
   * GM's call. They may be taken outside the character's turn and do not count against its limit.
   * @returns {number} how many are left
   */
  static grantedManeuvers(actor) {
    const stored = actor?.getFlag("starwarsffg", FLAG)?.granted;
    return stored?.key === this._grantKey() ? Math.max(0, Math.trunc(Number(stored.count)) || 0) : 0;
  }

  static async _setGranted(actor, count) {
    await actor.setFlag("starwarsffg", FLAG, { granted: { key: this._grantKey(), count: Math.max(0, count) } });
  }

  /**
   * Grant one maneuver.
   * @param {Actor} actor
   * @param {object} [options]
   * @param {boolean} [options.withinLimit]  on the character's own turn, one of the turn's own maneuvers at no cost (the
   *   Free Maneuver of spent advantage, which keeps to the limit) instead of one on top of them
   */
  static async grantManeuver(actor, { withinLimit = false } = {}) {
    if (withinLimit && activeCombat() && isActorsTurn(actor) && !this.atManeuverLimit(actor)) {
      const state = this.turnState(actor);
      state.extraManeuvers += 1;
      return this.saveTurn(actor, state);
    }
    return this._setGranted(actor, this.grantedManeuvers(actor) + 1);
  }

  /**
   * What a grant is about to add to, for taking it back ({@link ungrantManeuver}). Read before {@link grantManeuver}.
   * @returns {{within: boolean, key: string}}
   */
  static grantRecord(actor, { withinLimit = false } = {}) {
    const within = !!(withinLimit && activeCombat() && isActorsTurn(actor) && !this.atManeuverLimit(actor));
    return { within, key: within ? this.turnState(actor).key : this._grantKey() };
  }

  /**
   * Take a granted maneuver back.
   * @param {Actor} actor
   * @param {{within: boolean, key: string}} record  from {@link grantRecord}
   * @returns {Promise<boolean>} false when it was used, or went with its turn or round
   */
  static async ungrantManeuver(actor, { within, key }) {
    if (within) {
      const state = this.turnState(actor);
      // after the turn its record is kept to be read, but the maneuver is gone
      if (!isActorsTurn(actor) || state.key !== key || state.extraManeuvers < 1) return false;
      state.extraManeuvers -= 1;
      if (state.maneuversUsed > this.capacity(actor, state)) return false;
      await this.saveTurn(actor, state);
      return true;
    }
    const granted = this.grantedManeuvers(actor);
    if (key !== this._grantKey() || granted < 1) return false;
    await this._setGranted(actor, granted - 1);
    return true;
  }

  /** Whether the character may take a maneuver now: on its turn, or at any time with one granted. Warns otherwise. */
  static canManeuver(actor) {
    return this.grantedManeuvers(actor) > 0 || this.canAct(actor);
  }

  /** Jump Up: whether the character may stand up as an incidental now (once per round, on its own turn). */
  static mayJumpUp(actor) {
    if (TalentAutomation.ranks(actor, JUMP_UP) <= 0 || (activeCombat() && !isActorsTurn(actor))) return false;
    return !(TalentUses.enabled && TalentUses.used(actor, "jump-up", "round"));
  }

  static standUpLabel(actor) {
    return game.i18n.localize(`SWFFG.Pilot.Maneuver.${this.mayJumpUp(actor) ? "StandUpFree" : "StandUp"}`);
  }

  static async saveTurn(actor, state) {
    await actor.setFlag("starwarsffg", FLAG, { turn: state });
  }

  /** In combat, a character only acts on its own turn. Out of combat there is nothing to wait for. */
  static canAct(actor) {
    if (!activeCombat() || isActorsTurn(actor)) return true;
    ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.NotYourTurn"));
    return false;
  }

  /** Spend one maneuver. @returns {Promise<boolean>} whether there was one to spend */
  static async spendManeuver(actor) {
    if (!this.canManeuver(actor)) return false;
    const state = this.turnState(actor);
    const granted = this.grantedManeuvers(actor);
    // the turn's own first; a granted one is all there is outside the character's turn
    if ((!activeCombat() || isActorsTurn(actor)) && state.maneuversUsed < this.capacity(actor, state)) {
      state.maneuversUsed += 1;
      await this.saveTurn(actor, state);
    } else if (granted) {
      await this._setGranted(actor, granted - 1);
    } else {
      ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.NoManeuver"));
      return false;
    }
    await this._maneuverTaken(actor);
    return true;
  }

  /**
   * What taking maneuvers along with a check would come to (the Aim row of the roll dialog, helpers/aim-maneuver.js):
   * the turn's own first, then granted ones, then those bought with strain. Out of combat every check is a turn of its
   * own, and so is one made outside the character's turn, where only granted maneuvers are counted off.
   * @param {Actor} actor
   * @param {number} count
   * @param {object} [options]
   * @param {number} [options.beyondLimit]  which of them (from 1) may go past the turn's limit, for strain
   * @param {boolean} [options.free]        the table's call: no strain, and no limit
   * @param {number} [options.before]       maneuvers already made for this check, counted when it is a turn of its own
   * @returns {?{strain: number, granted: number, state: ?object}} null when they cannot all be taken; `state` is the
   *   turn record to save, null when there is no turn to keep
   */
  static planManeuvers(actor, count, { beyondLimit = 0, free = false, before = 0 } = {}) {
    const combat = activeCombat();
    const ownTurn = !!combat && isActorsTurn(actor, combat);
    const state = ownTurn ? this.turnState(actor) : { actionConverted: false, maneuversUsed: before, extraManeuvers: Math.max(0, before - this.freeManeuvers(actor)) };
    const limit = this.maneuverLimit(actor);
    const mayBuy = !turnRestrictions(actor).noStrainManeuver && !!strainTrack(actor, true);
    const available = this.grantedManeuvers(actor);
    let granted = 0;
    let strain = 0;
    for (let i = 1; i <= count; i++) {
      const own = state.maneuversUsed < this.capacity(actor, state);
      // outside the turn a granted one is what there is, so it goes first
      if (granted < available && (!own || (combat && !ownTurn))) {
        granted += 1;
        continue;
      }
      if (!own) {
        if (!free) {
          if (!mayBuy || (this.capacity(actor, state) >= limit && i !== beyondLimit)) return null;
          strain += PcForms.extraManeuverStrain(actor, EXTRA_MANEUVER_STRAIN);
        }
        state.extraManeuvers += 1;
      }
      state.maneuversUsed += 1;
    }
    return { strain, granted, state: ownTurn ? state : null };
  }

  /** Take the maneuvers {@link planManeuvers} worked out. For the actor's owner; others go through gm-bridge's "take-maneuvers". */
  static async takeManeuvers(actor, count, options = {}) {
    const plan = this.planManeuvers(actor, count, options) ?? this.planManeuvers(actor, count, { ...options, free: true });
    const update = {};
    const record = {};
    if (plan.state) record.turn = plan.state;
    if (plan.granted) record.granted = { key: this._grantKey(), count: this.grantedManeuvers(actor) - plan.granted };
    if (Object.keys(record).length) update[`flags.starwarsffg.${FLAG}`] = record;
    const track = strainTrack(actor, true);
    if (plan.strain && track) update[`system.stats.${track}.value`] = (Number(actor.system.stats[track]?.value) || 0) + plan.strain;
    if (Object.keys(update).length) await actor.update(update);
    if (options.free) return;
    for (let i = 0; i < count; i++) await this._maneuverTaken(actor);
  }

  /**
   * One maneuver for something done outside this panel (a reload): the turn's own, a granted one, or one more for strain once the user says so.
   * @returns {Promise<?object>} null when there is none, or the user would rather keep it; else what was paid, for {@link refundManeuver}
   */
  static async payManeuver(actor) {
    if (!this.canManeuver(actor)) return null;
    let plan = this.planManeuvers(actor, 1);
    if (plan?.strain) {
      const answer = await DialogV2.confirm({
        window: { title: actor.name, icon: "fa-solid fa-forward" },
        content: `<p>${escapeHTML(game.i18n.format(`SWFFG.Pilot.Turn.${strainTrack(actor, true) === "wounds" ? "BuyWounds" : "Buy"}`, { name: actor.name, cost: plan.strain }))}</p>`,
        classes: ["dialog", "starwarsffg"],
        rejectClose: false,
      });
      if (answer !== true) return null;
      plan = this.planManeuvers(actor, 1);
    }
    if (!plan) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.NoManeuver"));
      return null;
    }
    const suffered = () => ["strain", "wounds"].map((track) => Number(actor.system.stats?.[track]?.value) || 0);
    const [strain, wounds] = suffered();
    const paid = { granted: plan.granted > 0, key: plan.state?.key ?? this._grantKey(), bought: plan.state ? plan.state.extraManeuvers - this.turnState(actor).extraManeuvers : 0 };
    await this.takeManeuvers(actor, 1);
    // with what the maneuver cost on top (_maneuverTaken)
    const now = suffered();
    return { ...paid, strain: Math.max(0, now[0] - strain), wounds: Math.max(0, now[1] - wounds) };
  }

  /** Give back what {@link payManeuver} took. The maneuver itself is gone with its turn, or its round. */
  static async refundManeuver(actor, { granted, key, bought = 0, strain = 0, wounds = 0 }) {
    const update = {};
    if (granted) {
      if (key === this._grantKey()) update[`flags.starwarsffg.${FLAG}.granted`] = { key, count: this.grantedManeuvers(actor) + 1 };
    } else {
      const state = this.turnState(actor);
      if (state.key === key) update[`flags.starwarsffg.${FLAG}.turn`] = { ...state, maneuversUsed: Math.max(0, state.maneuversUsed - 1), extraManeuvers: Math.max(0, state.extraManeuvers - bought) };
    }
    for (const [track, count] of Object.entries({ strain, wounds })) {
      if (count > 0) update[`system.stats.${track}.value`] = Math.max(0, (Number(actor.system.stats?.[track]?.value) || 0) - count);
    }
    if (!foundry.utils.isEmpty(update)) await actor.update(update, { ffgOutcomeUndo: true });
  }

  /** What a maneuver costs on top: Reach For the Sky and Strength of the Ancients, 1 strain each. */
  static async _maneuverTaken(actor) {
    // helpers/talent-tactics.js
    await TalentTactics.onManeuver(actor).catch((err) => CONFIG.logger?.warn?.("Reach For the Sky failed", err));
    // helpers/pc-forms.js
    await PcForms.onManeuver(actor).catch((err) => CONFIG.logger?.warn?.("Strength of the Ancients failed", err));
  }

  /**
   * Take one of the common maneuvers: whatever has to be chosen first, then the cost, then its effect.
   * @param {Actor} actor
   * @param {"aim"|"guarded"|"cover"|"stand-up"|"move"|"assist"|"gear"} action
   * @param {object} options
   * @param {() => Promise<boolean>} options.pay     charge for it; false calls it off. The Pilot spends one of
   *   the turn's maneuvers, the GM Destiny window a Destiny Point (apps/gm-destiny.js).
   * @param {() => boolean} [options.ready]          asked before a dialog opens
   */
  static async performManeuver(actor, action, { pay, ready = () => true }) {
    switch (action) {
      case "aim": {
        if (!(await pay())) return;
        await applyNextCheckLocal(actor, "boost", 1);
        // the boost says it came from aiming, and how many aims it holds (Low Blow, One Shot, One Kill)
        return TalentAttacks.countAim(findStatusEffect(actor, NEXT_CHECK.boost));
      }

      case "guarded":
        if (findStatusEffect(actor, STATUS.guardedStance)) return;
        if (!(await pay())) return;
        await applyStatusLocal(actor, { statusId: STATUS.guardedStance, untilEndOfNextTurn: true });
        // Droid Brain Defense System (helpers/gear-rules.js)
        return GearRules.guarded(actor);

      case "cover":
        // Leaving cover is free; getting into it is the maneuver.
        if (findStatusEffect(actor, STATUS.cover)) return removeStatusLocal(actor, STATUS.cover);
        if (!(await pay())) return;
        return applyStatusLocal(actor, { statusId: STATUS.cover });

      case "stand-up":
        if (!findStatusEffect(actor, STATUS.prone)) return;
        if (!(await pay())) return;
        return removeStatusLocal(actor, STATUS.prone);

      case "move":
        // Tactical Evasion counts the moves made this round (helpers/talent-tactics.js)
        // Ponderous and Crippling Sickness allow one per round (helpers/pc-forms.js)
        if (!ready() || !(await PcForms.mayMove(actor)) || !(await TalentTactics.mayMove(actor)) || !(await pay())) return;
        await TalentTactics.recordMove(actor);
        // Optical Camo costs strain to move under (helpers/pc-abilities.js)
        await PcAbilities.onMove(actor);
        return PcForms.recordMove(actor);

      case "assist": {
        if (!ready()) return;
        const ally = await this._chooseAlly(actor);
        if (!ally) return;
        if (!(await pay())) return;
        // Encouraging Words (Improved) / (Supreme) build on any assistance (helpers/talent-veterans.js)
        await TalentVeterans.recordAssist(actor, ally);
        const given = Traits.assist(actor);
        await applyToTargetActor(ally, { type: "next-check", kind: "boost", amount: given.boost });
        return Traits.afterAssist(actor, given);
      }

      case "gear": {
        // Quick Draw: an incidental, once or twice a round (helpers/talent-veterans.js)
        const quick = TalentVeterans.quickDraw(actor);
        if (!quick && !ready()) return;
        const weapon = await this._chooseWeapon(actor);
        if (!weapon) return;
        if (quick) await TalentVeterans.useQuickDraw(actor, quick);
        else if (!(await pay())) return;
        const equipped = !weapon.system.equippable.equipped;
        // the same two-key write the sheet's equip toggle makes: equipping implies carrying
        const update = { "system.equippable.equipped": equipped };
        if (equipped) update["system.equippable.carried"] = true;
        return weapon.update(update);
      }
    }
  }

  /**
   * Use an automated talent (helpers/talent-actions.js) with the turn's bookkeeping: from the panel, the sheet or a card
   * in chat. With the Pilot switched off there is none to keep.
   * @param {Actor} actor
   * @param {string} key
   */
  static async runTalent(actor, key) {
    const entry = TalentActions.entries(actor).find((candidate) => candidate.key === key);
    if (!entry) return;
    if (!this.enabled) return TalentActions.run(actor, entry.key, {});
    // an action or maneuver waits for the character's turn; the action is marked when the check is rolled
    if (entry.action && !(this.canAct(actor) && this.mayTakeAction(actor))) return;
    if (entry.maneuver && !this.canManeuver(actor)) return;
    return TalentActions.run(actor, entry.key, { spendManeuver: () => this.spendManeuver(actor), spendAction: () => this.spendAction(actor) });
  }

  /** Mark the action as used. Never blocks: the roll it accompanies has usually already been made. */
  static async spendAction(actor) {
    if (activeCombat() && !isActorsTurn(actor)) return;
    const state = this.turnState(actor);
    if (state.actionUsed) return;
    state.actionUsed = true;
    await this.saveTurn(actor, state);
    await chargeActionStrain(actor);
    await TalentMystic.onAction(actor);
    await ForceEffects.onAction(actor);
  }

  /**
   * The statuses the Statuses section offers to add, grouped like the Token HUD orders them: dice for
   * the next check, dice for this combat, the FFG conditions, then everything else. Dice statuses
   * stack, so they stay on offer while active; anything else is offered only while absent. Defeated
   * is left to the combat tracker, and a status the Token HUD hides for this actor is hidden here too.
   * @param {Actor} actor
   * @returns {{key: string, statuses: object[]}[]}
   */
  static statusChoices(actor) {
    const groups = { NextCheck: [], Combat: [], Conditions: [], Other: [] };
    const defeated = CONFIG.specialStatusEffects?.DEFEATED;
    for (const status of CONFIG.statusEffects ?? []) {
      if (!status?.id || status.id === defeated || status.hud === false) continue;
      const actorTypes = status.hud?.actorTypes;
      if (Array.isArray(actorTypes) && !actorTypes.includes(actor.type)) continue;
      const duration = status.flags?.starwarsffg?.duration;
      const group = ["once", "forcePower"].includes(duration) ? "NextCheck" : duration === "combat" ? "Combat" : status.id.startsWith("starwarsffg-") ? "Conditions" : "Other";
      const effect = findStatusEffect(actor, status.id);
      groups[group].push({ id: status.id, label: statusLabel(status.id), stackable: isStackableStatus(status.id), count: stackCount(effect) });
    }
    groups.Other.sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang));
    return Object.entries(groups)
      .filter(([, statuses]) => statuses.length)
      .map(([key, statuses]) => ({ key, statuses }));
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _renderHTML(_context, _options) {
    const root = document.createElement("div");
    root.className = "ffg-pilot-body";
    const actor = this.actor;
    if (!actor) {
      root.innerHTML = `<p class="notes">${loc("SWFFG.Pilot.Errors.NoActor")}</p>`;
      return root;
    }

    const actors = pilotableActors();
    const actorOptions = actors
      .map((entry) => `<option value="${escapeHTML(entry.actor.uuid)}" ${entry.actor.uuid === actor.uuid ? "selected" : ""}>${escapeHTML(entry.name)}</option>`)
      .join("");
    const header = `
      <header class="ffg-pilot-header">
        <img src="${escapeHTML(actor.token?.texture?.src ?? actor.img ?? "icons/svg/mystery-man.svg")}" alt="" />
        <div class="ffg-pilot-heading">
          <select data-pilot-actor>${actorOptions}</select>
        </div>
        <button type="button" data-pilot="sheet" data-tooltip="${loc("SWFFG.Pilot.OpenSheet")}"><i class="fa-solid fa-address-card"></i></button>
      </header>`;
    // a ship or vehicle gets the starship maneuvers and actions instead
    if (actor.type === "vehicle") {
      root.innerHTML = header + VehiclePilot.body(actor);
      return root;
    }

    const combat = activeCombat();
    const ownTurn = isActorsTurn(actor, combat);
    const state = CharacterPilot.turnState(actor);
    const max = CharacterPilot.maneuverLimit(actor);
    const capacity = CharacterPilot.capacity(actor, state);
    const limits = turnRestrictions(actor);
    // Where this actor takes strain: its strain track, or wounds for a minion or rival. The card and
    // the second-maneuver cost both follow it, so an adversary is never shown (or charged on) a
    // strain track it does not really have.
    const strainKey = strainTrack(actor, true);
    const strain = strainKey ? actor.system.stats[strainKey] : null;
    const blocked = !!combat && !ownTurn;
    const granted = CharacterPilot.grantedManeuvers(actor);
    // a granted maneuver may be taken outside the turn
    const noManeuver = blocked && !granted;

    const button = (action, label, icon, { disabled = false, active = false, data = "" } = {}) =>
      `<button type="button" data-pilot="${action}" ${data} class="${active ? "active" : ""}" ${disabled ? "disabled" : ""}><i class="${icon}"></i><span>${escapeHTML(label)}</span></button>`;
    const t = (key, data) => (data ? game.i18n.format(`SWFFG.Pilot.${key}`, data) : game.i18n.localize(`SWFFG.Pilot.${key}`));

    // turn banner, with the claim shortcut when the open slot is this character's to take
    let banner;
    if (!combat) banner = `<i class="fa-solid fa-mug-hot"></i> ${loc("SWFFG.Pilot.Turn.OutOfCombat")}`;
    else if (ownTurn) {
      banner = `<i class="fa-solid fa-bolt"></i> ${loc("SWFFG.Pilot.Turn.Yours")}`;
      // a slot this character claimed can be handed back, by its player as well as the GM
      const slotId = combat.turns?.[combat.turn]?.id;
      if (usesSlots(combat) && slotId && combat.mayReleaseClaim?.(combat.round, slotId)) {
        banner += ` <button type="button" data-pilot="unclaim" class="ffg-pilot-claim">${loc("SWFFG.Notifications.Combat.Claim.UnClaimShort")}</button>`;
      }
    } else {
      const slot = combat.turns?.[combat.turn];
      const open = usesSlots(combat) && slot && !currentCombatant(combat);
      const token = actor.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
      const sameSide = open && token && combatantDisposition(combat.combatants.get(slot.id) ?? slot) === token.disposition;
      // only while this character still has a turn to take this round
      const waiting = sameSide && combat.combatants.some((c) => c.actor?.uuid === actor.uuid && !c.isDefeated && !combat.findSlotClaims(combat.round, c.id));
      banner = `<i class="fa-solid fa-hourglass-half"></i> ${loc("SWFFG.Pilot.Turn.NotYours")}`;
      if (waiting) banner += ` <button type="button" data-pilot="claim" class="ffg-pilot-claim">${loc("SWFFG.Notifications.Combat.Claim.Claim")}</button>`;
    }

    const cover = !!findStatusEffect(actor, STATUS.cover);
    const guarded = !!findStatusEffect(actor, STATUS.guardedStance);
    const prone = !!findStatusEffect(actor, STATUS.prone);

    // A character attacks with what is in hand. Adversaries are stat blocks: their weapons are
    // rarely flagged equipped at all, so for them (and for a character with nothing equipped) the
    // list is every weapon they are carrying.
    const carried = actor.items.filter((item) => item.type === "weapon" && item.system?.equippable?.carried !== false);
    const equipped = carried.filter((item) => item.system?.equippable?.equipped);
    const weapons = actor.type === "character" && equipped.length ? equipped : carried;
    const weaponButtons = weapons.length
      ? weapons.map((item) => button("attack", item.name, "fa-solid fa-crosshairs", { data: `data-item-id="${item.id}"`, disabled: limits.noAction && !state.actionUsed })).join("")
      : `<span class="notes">${loc("SWFFG.Pilot.NoWeapons")}</span>`;

    const effects = temporaryStatusEffects(actor).filter((effect) => !effect.disabled);
    // With Status Icon Counters the stack count lives on the token badge rather than in the
    // effect's name, so spell it out here; without the module the name already carries it.
    const chipLabel = (effect) => {
      const count = stackCount(effect);
      return count > 1 && !effect.name.endsWith(`×${count}`) ? `${effect.name} ×${count}` : effect.name;
    };
    const effectChips = effects.length
      ? effects
          .map((effect) => `<span class="ffg-pilot-chip"><img src="${escapeHTML(effect.img ?? "icons/svg/aura.svg")}" alt="" />${escapeHTML(chipLabel(effect))}<a data-pilot="remove-effect" data-effect-id="${effect.id}" data-tooltip="${loc("SWFFG.Pilot.RemoveEffect")}"><i class="fa-solid fa-xmark"></i></a></span>`)
          .join("")
      : `<span class="notes">${loc("SWFFG.Pilot.NoEffects")}</span>`;

    const attackUpgrades = Object.entries(ATTACK_UPGRADE)
      .map(([kind, statusId]) => {
        const count = stackCount(findStatusEffect(actor, statusId));
        const step = (delta, icon, tooltip) =>
          `<button type="button" data-pilot="attack-upgrade" data-kind="${kind}" data-delta="${delta}" data-tooltip="${loc(`SWFFG.Pilot.IncomingAttacks.${tooltip}`)}" ${delta < 0 && !count ? "disabled" : ""}><i class="${icon}"></i></button>`;
        return `<div class="ffg-pilot-upgrade${count ? " active" : ""}"><span>${loc(`SWFFG.Pilot.IncomingAttacks.${kind}`)}</span><div>${step(-1, "fa-solid fa-minus", "Remove")}<strong>${count}</strong>${step(1, "fa-solid fa-plus", "Add")}</div></div>`;
      })
      .join("");

    const statusOptions = CharacterPilot.statusChoices(actor)
      .map(({ key, statuses }) => {
        const options = statuses.map((status) => {
          const label = !status.count ? status.label : status.stackable ? t("StatusStacked", { name: status.label, count: status.count }) : t("StatusActive", { name: status.label });
          return `<option value="${escapeHTML(status.id)}" ${status.count && !status.stackable ? "disabled" : ""}>${escapeHTML(label)}</option>`;
        });
        return `<optgroup label="${escapeHTML(t(`StatusGroups.${key}`))}">${options.join("")}</optgroup>`;
      })
      .join("");

    const targets = Array.from(game.user.targets ?? []);
    const targetChips = targets.length
      ? targets.map((token) => `<span class="ffg-pilot-chip"><img src="${escapeHTML(token.document?.texture?.src ?? "icons/svg/mystery-man.svg")}" alt="" />${escapeHTML(token.name)}</span>`).join("")
      : `<span class="notes">${loc("SWFFG.Pilot.NoTarget")}</span>`;

    // Range: the band to each target, and this user's rings
    let rangeSection = "";
    if (RangeBands.enabled) {
      const measured = RangeBands.describeTargets(actor);
      const chips =
        measured === null
          ? `<span class="notes">${loc("SWFFG.Pilot.Range.NoToken")}</span>`
          : measured.length
            ? measured
                .map((entry) => {
                  const band = entry.band === "beyond" ? game.i18n.localize("SWFFG.RangeBands.Band.beyond") : RangeBands.bandLabel(entry.band);
                  return `<span class="ffg-pilot-chip ffg-pilot-range" data-band="${entry.band}">${escapeHTML(entry.name)}: <strong>${escapeHTML(band)}</strong> · ${escapeHTML(RangeBands.formatDistance(entry.distance))}</span>`;
                })
                .join("")
            : `<span class="notes">${loc("SWFFG.Pilot.NoTarget")}</span>`;
      const visible = RangeBands.visible;
      const two = RangeBands.maneuvers === 2;
      rangeSection = `
      <section class="ffg-pilot-section">
        <h3 data-tooltip="${loc("SWFFG.Pilot.Range.Hint")}"><i class="fa-solid fa-ruler-combined"></i> ${loc("SWFFG.Pilot.Sections.Range")}</h3>
        <div class="ffg-pilot-chips">${chips}</div>
        <div class="ffg-pilot-grid three">
          ${button("range-toggle", t(visible ? "Range.Hide" : "Range.Show"), visible ? "fa-solid fa-eye-slash" : "fa-solid fa-bullseye", { active: visible })}
          ${button("range-maneuvers", t(two ? "Range.TwoManeuvers" : "Range.OneManeuver"), two ? "fa-solid fa-person-running" : "fa-solid fa-person-walking")}
          ${button("range-reset", t("Range.ResetStart"), "fa-solid fa-location-crosshairs", { disabled: !combat || !RangeBands.tokenFor(actor) })}
        </div>
      </section>`;
    }

    // Recovery: strain at the end of an encounter, and Medicine on anyone
    const recovery = [];
    const recovered = [];
    if (strainTrack(actor, false) === "strain") {
      recovery.push(button("recover-strain", t("Recovery.RecoverStrain"), "fa-solid fa-spa", { disabled: !(Number(actor.system.stats.strain?.value) > 0) }));
      if (EncounterRecovery.used(actor, "strain")) recovered.push(t("Recovery.StrainUsed"));
    }
    if (Medicine.enabled && Medicine.canHeal(actor)) {
      recovery.push(button("medicine", t("Recovery.Medicine"), "fa-solid fa-kit-medical", { disabled: blocked || (!state.actionUsed && limits.noAction) }));
    }
    if (EncounterRecovery.used(actor, "medicine")) recovered.push(t("Recovery.MedicineUsed"));
    const recoverySection = recovery.length
      ? `
      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-heart-pulse"></i> ${loc("SWFFG.Pilot.Sections.Recovery")}</h3>
        <div class="ffg-pilot-grid">${recovery.join("")}</div>
        ${recovered.length ? `<p class="notes">${escapeHTML(recovered.join(" "))}</p>` : ""}
      </section>`
      : "";

    // Talents limited to once per session, encounter or round
    let talentSection = "";
    // Talent Automation's buttons (helpers/talent-combat.js, talent-actions.js); their talents leave the list below
    const automated = TalentActions.entries(actor);
    const automatedNames = new Set(automated.map((entry) => entry.talent.toLowerCase().replace(/[^a-z0-9]/g, "")));
    const talentActionSection = automated.length
      ? `
      <section class="ffg-pilot-section">
        <h3 data-tooltip="${loc("SWFFG.TalentActions.Pilot.Hint")}"><i class="fa-solid fa-hand-sparkles"></i> ${loc("SWFFG.Pilot.Sections.TalentActions")}</h3>
        <div class="ffg-pilot-grid">${automated
          .map((entry) =>
            button("talent-action", entry.used ? `${entry.label} (${t("Talents.Used")})` : entry.label, entry.used ? "fa-solid fa-hourglass-end" : entry.icon, {
              disabled: (blocked && entry.action) || (noManeuver && entry.maneuver),
              active: !!entry.active,
              data: `data-key="${escapeHTML(entry.key)}" data-tooltip="${escapeHTML(entry.tooltip ?? "")}"`,
            })
          )
          .join("")}</div>
      </section>`
      : "";
    if (TalentUses.enabled) {
      const limited = TalentUses.limited(actor).filter((entry) => !automatedNames.has(String(entry.name).toLowerCase().replace(/[^a-z0-9]/g, "")));
      if (limited.length) {
        talentSection = `
      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-star"></i> ${loc("SWFFG.Pilot.Sections.Talents")}</h3>
        <div class="ffg-pilot-grid">${limited
          .map((entry) =>
            button("use-talent", entry.used ? `${entry.name} (${t("Talents.Used")})` : entry.name, entry.used ? "fa-solid fa-hourglass-end" : "fa-solid fa-star", {
              active: !entry.used,
              data: `data-talent="${escapeHTML(entry.name)}" data-tooltip="${loc(`SWFFG.TalentUses.Limit.${entry.kind}`)}"`,
            })
          )
          .join("")}</div>
      </section>`;
      }
    }

    const gmTools = game.user.isGM
      ? `
      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-crosshairs"></i> ${loc("SWFFG.Pilot.Sections.Target")}</h3>
        <div class="ffg-pilot-chips">${targetChips}</div>
        <div class="ffg-pilot-grid three">
          ${button("target-strain", t("Target.StrainPlus"), "fa-solid fa-bolt", { disabled: targets.length !== 1, data: `data-delta="1"` })}
          ${button("target-strain", t("Target.StrainMinus"), "fa-solid fa-heart", { disabled: targets.length !== 1, data: `data-delta="-1"` })}
          ${NEXT_CHECK_BUTTONS.map(([kind, icon]) => button("target-next", t(`Target.${kind}`), icon, { disabled: targets.length !== 1, data: `data-kind="${kind}"` })).join("")}
          ${GM_STATUSES.map((status) => button("target-status", statusLabel(STATUS[status]), "fa-solid fa-circle-dot", { disabled: targets.length !== 1, data: `data-status="${status}"` })).join("")}
          ${button("target-clear", t("Target.Clear"), "fa-solid fa-broom", { disabled: targets.length !== 1 })}
        </div>
      </section>
      <section class="ffg-pilot-section ffg-pilot-config">
        <label>${loc("SWFFG.Pilot.MaxManeuvers")} <input type="number" min="${DEFAULT_MAX_MANEUVERS}" step="1" value="${CharacterPilot.maxManeuvers(actor)}" data-pilot-max /></label>
        ${EncounterRecovery.endable ? `<div class="ffg-pilot-grid">${button("end-encounter", t("EndEncounter"), "fa-solid fa-flag-checkered", { data: `data-tooltip="${loc("SWFFG.Pilot.EndEncounterHint")}"` })}</div>` : ""}
      </section>`
      : "";

    root.innerHTML = `${header}

      <div class="ffg-pilot-banner${blocked ? " blocked" : ""}">${banner}</div>
      ${this.constructor.overburdened(actor) ? `<div class="ffg-pilot-banner ffg-pilot-crits"><i class="fa-solid fa-weight-hanging"></i> ${loc("SWFFG.Pilot.Overburdened")}</div>` : ""}
      ${limits.sources.length ? `<div class="ffg-pilot-banner ffg-pilot-crits"><i class="fa-solid fa-user-injured"></i> ${escapeHTML(limits.sources.join(", "))}</div>` : ""}

      <section class="ffg-pilot-state">
        <div class="ffg-pilot-stat ${state.actionUsed ? "spent" : "ready"}"><span>${loc("SWFFG.Pilot.Action")}</span><strong>${loc(state.actionUsed ? "SWFFG.Pilot.Used" : "SWFFG.Pilot.Available")}</strong></div>
        <div class="ffg-pilot-stat ${granted || state.maneuversUsed < capacity ? "ready" : "spent"}"><span>${loc("SWFFG.Pilot.Maneuvers")}</span><strong>${state.maneuversUsed} / ${capacity}</strong><small>${loc("SWFFG.Pilot.Limit", { max })}</small>${granted ? `<small class="ffg-pilot-granted">${loc("SWFFG.Pilot.Granted", { count: granted })}</small>` : ""}</div>
        <div class="ffg-pilot-stat"><span>${loc(strainKey === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain")}</span><strong>${strain ? `${Number(strain.value) || 0} / ${Number(strain.max) || 0}` : "&mdash;"}</strong></div>
      </section>

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-list-check"></i> ${loc("SWFFG.Pilot.Sections.Turn")}</h3>
        <div class="ffg-pilot-grid">
          ${button("toggle-action", t(state.actionUsed ? "Turn.RestoreAction" : "Turn.UseAction"), "fa-solid fa-burst", { disabled: blocked || (!state.actionUsed && limits.noAction) })}
          ${button("convert-action", t("Turn.ActionToManeuver"), "fa-solid fa-arrow-right-arrow-left", { disabled: blocked || state.actionUsed || capacity >= max || limits.noAction })}
          ${button("extra-maneuver", t(strainKey === "wounds" ? "Turn.ExtraManeuverWounds" : "Turn.ExtraManeuver", { cost: PcForms.extraManeuverStrain(actor, EXTRA_MANEUVER_STRAIN) }), "fa-solid fa-forward", { disabled: blocked || capacity >= max || !strain || limits.noStrainManeuver })}
          ${button("grant-maneuver", t("Turn.GrantManeuver"), "fa-solid fa-gift", { data: `data-tooltip="${loc("SWFFG.Pilot.Turn.GrantManeuverHint")}"` })}
          ${button("reset-turn", t("Turn.Reset"), "fa-solid fa-rotate-left")}
          ${Flashback.mayUse(actor) ? button("flashback", game.i18n.localize("SWFFG.Flashback.Button"), "fa-solid fa-clock-rotate-left", { data: `data-tooltip="${loc("SWFFG.Flashback.Hint")}"` }) : ""}
        </div>
      </section>

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-person-running"></i> ${loc("SWFFG.Pilot.Sections.Maneuvers")}</h3>
        <div class="ffg-pilot-grid three">
          ${button("aim", t("Maneuver.Aim"), "fa-solid fa-crosshairs", { disabled: noManeuver })}
          ${button("guarded", t("Maneuver.GuardedStance"), "fa-solid fa-shield-halved", { disabled: noManeuver || guarded, active: guarded })}
          ${button("cover", t(cover ? "Maneuver.LeaveCover" : "Maneuver.TakeCover"), "fa-solid fa-shield", { disabled: noManeuver && !cover, active: cover })}
          ${button("stand-up", CharacterPilot.standUpLabel(actor), "fa-solid fa-person", { disabled: noManeuver || !prone })}
          ${button("assist", t("Maneuver.Assist"), "fa-solid fa-handshake-angle", { disabled: noManeuver })}
          ${button("move", t("Maneuver.Move"), "fa-solid fa-person-walking", { disabled: noManeuver })}
          ${button("gear", TalentVeterans.quickDraw(actor) ? `${t("Maneuver.Gear")} (Quick Draw)` : t("Maneuver.Gear"), "fa-solid fa-gun", { disabled: noManeuver && !TalentVeterans.quickDraw(actor) })}
          ${WeaponTiming.toPrepare(actor).map(({ item, label }) => button("prepare-weapon", label, "fa-solid fa-screwdriver-wrench", { disabled: noManeuver, data: `data-item-id="${item.id}"` })).join("")}
        </div>
      </section>

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-burst"></i> ${loc("SWFFG.Pilot.Sections.Attack")}</h3>
        <div class="ffg-pilot-grid">${weaponButtons}</div>
      </section>
      ${rangeSection}

      <section class="ffg-pilot-section">
        <h3 data-tooltip="${loc("SWFFG.Pilot.IncomingAttacks.Hint")}"><i class="fa-solid fa-shield-halved"></i> ${loc("SWFFG.Pilot.Sections.IncomingAttacks")}</h3>
        <div class="ffg-pilot-upgrades">${attackUpgrades}</div>
      </section>

      <section class="ffg-pilot-section">
        <h3><i class="fa-solid fa-wand-magic-sparkles"></i> ${loc("SWFFG.Pilot.Sections.Effects")}</h3>
        <div class="ffg-pilot-chips">${effectChips}</div>
        <div class="ffg-pilot-add-status">
          <select data-pilot-status aria-label="${t("AddStatus")}"><option value="">${t("ChooseStatus")}</option>${statusOptions}</select>
          <button type="button" data-pilot="add-status" disabled><i class="fa-solid fa-plus"></i><span>${t("AddStatus")}</span></button>
        </div>
      </section>
      ${recoverySection}
      ${talentActionSection}
      ${talentSection}

      ${combat ? `<section class="ffg-pilot-section"><div class="ffg-pilot-grid">${button("end-turn", t("Turn.End"), "fa-solid fa-forward-step", { disabled: !ownTurn })}</div></section>` : ""}

      ${gmTools}`;
    return root;
  }

  /** @override */
  _replaceHTML(result, content, _options) {
    content.replaceChildren(result);
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;

    root.querySelector("[data-pilot-actor]")?.addEventListener("change", (event) => {
      this.actorUuid = event.currentTarget.value;
      this.render();
    });
    root.querySelector("[data-pilot-max]")?.addEventListener("change", async (event) => {
      const actor = this.actor;
      if (!actor || !game.user.isGM) return;
      const value = Math.max(DEFAULT_MAX_MANEUVERS, Math.trunc(Number(event.currentTarget.value)) || DEFAULT_MAX_MANEUVERS);
      await actor.setFlag("starwarsffg", FLAG, { maxManeuvers: value });
    });
    // The panel re-renders on every change to the actor or the combat, so the status picked but not
    // yet added is remembered here rather than lost to a render.
    const statusSelect = root.querySelector("[data-pilot-status]");
    const addStatus = root.querySelector('[data-pilot="add-status"]');
    if (statusSelect && addStatus) {
      const chosen = this._statusChoice && statusSelect.querySelector(`option[value="${CSS.escape(this._statusChoice)}"]:not([disabled])`);
      if (chosen) statusSelect.value = this._statusChoice;
      addStatus.disabled = !statusSelect.value;
      statusSelect.addEventListener("change", () => {
        this._statusChoice = statusSelect.value || null;
        addStatus.disabled = !statusSelect.value;
      });
    }
    for (const control of root.querySelectorAll("[data-pilot]")) {
      control.addEventListener("click", async (event) => {
        event.preventDefault();
        if (control.disabled) return;
        try {
          await this._onAction(control.dataset.pilot, control.dataset);
        } catch (err) {
          console.error("Star Wars FFG | Character Pilot action failed", err);
          ui.notifications.error(err?.message || game.i18n.localize("SWFFG.Pilot.Errors.Failed"));
        }
        if (this.rendered) this.render();
      });
    }
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  async _onAction(action, data) {
    const actor = this.actor;
    if (!actor) return;
    const Pilot = CharacterPilot;
    if (action.startsWith("vehicle-")) return VehiclePilot.onAction(action, data, actor);
    if (action === "use-talent") return TalentUses.use(actor, data.talent);
    if (action === "talent-action") return Pilot.runTalent(actor, data.key);

    switch (action) {
      case "sheet":
        return actor.sheet?.render(true);

      case "claim": {
        const combat = activeCombat();
        // Claim for the character this panel is open on, not for whichever token is selected on the
        // canvas: a GM piloting a minion with a player's token selected would otherwise claim (or be
        // refused) for the wrong one. Without a token in view the usual selection rules apply.
        const token = actor.token?.object ?? actor.getActiveTokens?.()[0] ?? null;
        return combat?.claimSlotWithToken?.(combat.turn, token);
      }

      case "unclaim": {
        const combat = activeCombat();
        const slotId = combat?.turns?.[combat.turn]?.id;
        return slotId ? combat.releaseClaim?.(slotId) : undefined;
      }

      case "toggle-action": {
        if (!Pilot.canAct(actor)) return;
        const state = Pilot.turnState(actor);
        if (state.actionUsed) {
          // Taking the action back also takes back the maneuver it was traded for - unless that
          // maneuver has already been spent.
          if (state.actionConverted && state.maneuversUsed > Math.min(Pilot.maneuverLimit(actor), Pilot.freeManeuvers(actor) + state.extraManeuvers)) {
            return ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.ConvertedSpent"));
          }
          state.actionUsed = false;
          state.actionConverted = false;
          return Pilot.saveTurn(actor, state);
        }
        if (!Pilot.mayTakeAction(actor)) return;
        state.actionUsed = true;
        await Pilot.saveTurn(actor, state);
        return chargeActionStrain(actor);
      }

      case "convert-action": {
        if (!Pilot.canAct(actor)) return;
        const state = Pilot.turnState(actor);
        if (state.actionUsed || Pilot.capacity(actor, state) >= Pilot.maneuverLimit(actor)) return;
        if (!Pilot.mayTakeAction(actor)) return;
        state.actionUsed = true;
        state.actionConverted = true;
        return Pilot.saveTurn(actor, state);
      }

      case "extra-maneuver": {
        if (!Pilot.canAct(actor)) return;
        const state = Pilot.turnState(actor);
        if (Pilot.capacity(actor, state) >= Pilot.maneuverLimit(actor)) return;
        if (turnRestrictions(actor).noStrainManeuver) {
          return ui.notifications.warn(game.i18n.format("SWFFG.Pilot.Errors.Winded", { name: actor.name }));
        }
        // suffered as wounds by the adversaries that have no strain track
        const track = strainTrack(actor, true);
        if (!track) return;
        const current = Number(actor.system.stats[track]?.value) || 0;
        await actor.update({ [`system.stats.${track}.value`]: current + PcForms.extraManeuverStrain(actor, EXTRA_MANEUVER_STRAIN) });
        state.extraManeuvers += 1;
        return Pilot.saveTurn(actor, state);
      }

      case "reset-turn": {
        const combat = activeCombat();
        const key = combat ? (isActorsTurn(actor, combat) ? turnKey(combat) : Pilot.turnState(actor).key) : FREE_KEY;
        await Pilot._setGranted(actor, 0);
        return Pilot.saveTurn(actor, { key, actionUsed: false, actionConverted: false, maneuversUsed: 0, extraManeuvers: 0 });
      }

      case "grant-maneuver":
        return Pilot.grantManeuver(actor);

      case "stand-up":
        if (findStatusEffect(actor, STATUS.prone) && Pilot.mayJumpUp(actor)) {
          await stampUse(actor, JUMP_UP, "round");
          return removeStatusLocal(actor, STATUS.prone);
        }
        return Pilot.performManeuver(actor, action, { pay: () => Pilot.spendManeuver(actor), ready: () => Pilot.canManeuver(actor) });

      case "aim":
      case "guarded":
      case "cover":
      case "move":
      case "assist":
      case "gear":
        return Pilot.performManeuver(actor, action, { pay: () => Pilot.spendManeuver(actor), ready: () => Pilot.canManeuver(actor) });

      case "prepare-weapon": {
        const item = actor.items.get(data.itemId);
        if (!item || !WeaponTiming.preparation(item)?.missing || !(await Pilot.spendManeuver(actor))) return;
        return WeaponTiming.prepare(item);
      }

      case "attack": {
        const item = actor.items.get(data.itemId);
        if (!item) return;
        if (SpecialAmmo.refuse(item)) return;
        if (!Pilot.turnState(actor).actionUsed && !Pilot.mayTakeAction(actor)) return;
        await Pilot.spendAction(actor);
        return DiceHelpers.rollItem(item.id, actor);
      }

      case "remove-effect":
        return actor.effects.get(data.effectId)?.delete();

      case "add-status": {
        // Not tied to the turn: like the Token HUD, this is bookkeeping rather than a maneuver.
        const statusId = this.element?.querySelector("[data-pilot-status]")?.value;
        if (!statusId) return;
        this._statusChoice = null;
        if (isStackableStatus(statusId)) return applyStackedStatusLocal(actor, statusId, 1);
        if (findStatusEffect(actor, statusId)) return;
        return applyStatusLocal(actor, { statusId });
      }

      case "attack-upgrade": {
        // Not tied to the turn either: Dodge and its like are used when the character is attacked.
        const statusId = ATTACK_UPGRADE[data.kind];
        if (!statusId) return;
        if (Number(data.delta) < 0) return removeStackedStatusLocal(actor, statusId, 1);
        return applyStackedStatusLocal(actor, statusId, 1);
      }

      case "end-turn": {
        const combat = activeCombat();
        if (!combat || !isActorsTurn(actor, combat)) return;
        return combat.nextTurn();
      }

      case "recover-strain":
        return StrainRecovery.open(actor);

      case "flashback":
        return Flashback.open(actor);

      case "medicine": {
        // the character's action in a fight, spent once the check is actually rolled
        const inCombat = !!activeCombat();
        if (inCombat && !Pilot.canAct(actor)) return;
        if (inCombat && !Pilot.turnState(actor).actionUsed && !Pilot.mayTakeAction(actor)) return;
        return Medicine.open(actor, { onRoll: () => (inCombat ? Pilot.spendAction(actor) : null) });
      }

      case "range-toggle":
        return RangeBands.setVisible(!RangeBands.visible);

      case "range-maneuvers":
        return RangeBands.setManeuvers(RangeBands.maneuvers === 2 ? 1 : 2);

      case "range-reset":
        return RangeBands.resetAnchor(RangeBands.tokenFor(actor));

      case "end-encounter":
        return EncounterRecovery.endEncounter({ confirm: true });

      case "target-strain":
      case "target-next":
      case "target-status":
      case "target-clear":
        return this._onTargetAction(action, data);
    }
  }

  /** GM tools: act on the single token the GM has targeted. */
  async _onTargetAction(action, data) {
    if (!game.user.isGM) return;
    const targets = Array.from(game.user.targets ?? []);
    const target = targets.length === 1 ? targets[0].actor : null;
    if (!target) return ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.OneTarget"));

    if (action === "target-strain") {
      const delta = Number(data.delta) || 0;
      // strain, a vehicle's system strain, or wounds for adversaries that take strain that way
      const track = strainTrack(target, delta > 0);
      if (!track) return ui.notifications.warn(game.i18n.format("SWFFG.Spend.Summary.NoStrainTrack", { actor: target.name }));
      const value = Math.max(0, (Number(target.system.stats[track].value) || 0) + delta);
      return target.update({ [`system.stats.${track}.value`]: value });
    }
    if (action === "target-next") return applyNextCheckLocal(target, data.kind, 1);
    if (action === "target-status") {
      const statusId = STATUS[data.status];
      if (findStatusEffect(target, statusId)) return removeStatusLocal(target, statusId);
      return applyStatusLocal(target, { statusId });
    }
    if (action === "target-clear") {
      const effects = temporaryStatusEffects(target).filter((effect) => !isCounterIcon(effect));
      if (!effects.length) return;
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("SWFFG.Pilot.Target.Clear") },
        content: `<p>${loc("SWFFG.Pilot.Target.ClearConfirm", { name: target.name, count: effects.length })}</p>`,
        classes: ["dialog", "starwarsffg"],
        rejectClose: false,
      });
      if (!confirmed) return;
      return target.deleteEmbeddedDocuments("ActiveEffect", effects.map((effect) => effect.id));
    }
  }

  /** Friendly tokens on the scene other than the actor's own, for Assist. */
  static async _chooseAlly(actor) {
    const own = actor.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
    const side = own?.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    const allies = (canvas?.scene?.tokens ?? [])
      .filter((token) => token.actor && token.actor.uuid !== actor.uuid && token.disposition === side && (!token.hidden || game.user.isGM))
      .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    if (!allies.length) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.NoAllies"));
      return null;
    }
    const uuid = await this._choose(
      game.i18n.localize("SWFFG.Pilot.Maneuver.Assist"),
      game.i18n.localize("SWFFG.Pilot.ChooseAlly"),
      allies.map((token) => ({ value: token.uuid, label: token.name }))
    );
    return uuid ? allies.find((token) => token.uuid === uuid)?.actor ?? null : null;
  }

  static async _chooseWeapon(actor) {
    const weapons = actor.items.filter((item) => item.type === "weapon");
    if (!weapons.length) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.NoWeapons"));
      return null;
    }
    const id = await this._choose(
      game.i18n.localize("SWFFG.Pilot.Maneuver.Gear"),
      game.i18n.localize("SWFFG.Pilot.ChooseWeapon"),
      weapons.map((item) => ({
        value: item.id,
        label: `${item.name} (${game.i18n.localize(item.system?.equippable?.equipped ? "SWFFG.Pilot.Drawn" : "SWFFG.Pilot.Holstered")})`,
      }))
    );
    return id ? actor.items.get(id) ?? null : null;
  }

  /** A one-dropdown prompt. @returns {Promise<?string>} the chosen value, or null on cancel */
  static async _choose(title, label, choices) {
    const options = choices.map((choice) => `<option value="${escapeHTML(choice.value)}">${escapeHTML(choice.label)}</option>`).join("");
    const result = await DialogV2.wait({
      window: { title },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="form-group"><label>${escapeHTML(label)}</label><select name="choice" style="width:100%;">${options}</select></div>`,
      buttons: [
        {
          action: "ok",
          icon: "fas fa-check",
          label: game.i18n.localize("SWFFG.Pilot.Choose"),
          default: true,
          callback: (_event, _button, dialog) => dialog.element.querySelector("select[name='choice']")?.value ?? null,
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    // a button whose callback returns null answers with its own action
    return result && result !== "cancel" ? result : null;
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** Keep the open panel in step with the world, and add the Token HUD shortcut. Call at ready. */
  static register() {
    if (!this.enabled) return;
    const refresh = () => this.refresh();
    const forActor = (actor) => {
      const current = this.instance?.actorUuid;
      if (current && actor?.uuid === current) refresh();
    };

    Hooks.on("controlToken", (token, controlled) => {
      if (!controlled || !this.instance?.rendered || !canPilot(token.actor)) return;
      this.instance.actorUuid = token.actor.uuid;
      refresh();
    });
    Hooks.on("targetToken", (user) => {
      if (user?.id === game.user.id) refresh();
    });
    Hooks.on("updateActor", forActor);
    Hooks.on("updateItem", (item) => forActor(item.parent));
    for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(hook, (effect) => forActor(effect.parent));
    }
    for (const hook of ["updateCombat", "deleteCombat", "createCombat"]) Hooks.on(hook, refresh);
    // the Range section's distances follow the tokens, its buttons this user's ring switches
    Hooks.on("updateToken", (_document, changes) => {
      if (RangeBands.enabled && ("x" in changes || "y" in changes || "elevation" in changes)) refresh();
    });
    Hooks.on("ffgRangeBandsChanged", refresh);
    Hooks.on("ffgTalentUsesChanged", refresh);
    // a new encounter clears the "already recovered" notes
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (setting?.key === "starwarsffg.recoveryEncounter") refresh();
      });
    }

    Hooks.on("renderTokenHUD", (hud, html) => {
      const root = html instanceof HTMLElement ? html : html?.[0] ?? hud.element;
      const actor = hud.object?.actor ?? hud.document?.actor;
      if (!root || !canPilot(actor) || root.querySelector("[data-ffg-pilot]")) return;
      const control = document.createElement("button");
      control.type = "button";
      control.className = "control-icon";
      control.dataset.ffgPilot = "true";
      control.dataset.tooltip = game.i18n.localize("SWFFG.Pilot.Title");
      control.innerHTML = '<i class="fa-solid fa-gamepad" inert></i>';
      control.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        CharacterPilot.open(actor);
      });
      (root.querySelector(".col.right") ?? root).append(control);
    });
  }
}
