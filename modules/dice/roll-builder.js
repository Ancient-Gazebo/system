import { getAdversaryLevel } from "../helpers/token.js";
import { DicePoolFFG } from "./pool.js";
import RollProfiles from "../helpers/roll-profiles.js";
import SharedMemories from "../helpers/shared-memories.js";
import WeaponQualities from "../helpers/weapon-qualities.js";
import RangeBands from "../helpers/range-bands.js";
import AttackModifiers from "../helpers/attack-modifiers.js";
import ShipDefense from "../helpers/ship-defense.js";
import OpposedCheck from "../helpers/opposed-check.js";
import AttackBoosts from "../helpers/attack-boosts.js";
import TalentOptions from "../helpers/talent-options.js";
import TalentCombat from "../helpers/talent-combat.js";
import TalentActions from "../helpers/talent-actions.js";
import TalentTactics from "../helpers/talent-tactics.js";
import TwoWeapon from "../helpers/two-weapon.js";
import IonRules from "../helpers/ion.js";
import FirstStrike from "../helpers/first-strike.js";
import FlynsEcho from "../helpers/flyns-echo.js";
import PcAbilities from "../helpers/pc-abilities.js";
import PassedDice from "../helpers/passed-dice.js";
import ItemRules from "../helpers/item-rules.js";
import ImprovisedWeapons from "../helpers/improvised-weapons.js";
import Caretaker from "../helpers/caretaker.js";
import { actionStrainDue, adjustRollPool, chargeActionStrain } from "../helpers/crit-automation.js";
import TalentMystic from "../helpers/talent-mystic.js";
import ForceEffects from "../helpers/force-effects.js";
import ForceTalents from "../helpers/force-talents.js";
import { applyToTargetActor, forcePowerEffectIds, onceEffectIds } from "../helpers/gm-bridge.js";
import { skillKeyIn } from "../helpers/skill-keys.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import { rollSpeaker } from "../helpers/roll-speaker.js";
import WeaponAmmo from "../helpers/weapon-ammo.js";
import DefensePrompt from "../helpers/defense-prompt.js";
import AttackMinimum from "../helpers/attack-minimum.js";
import BoostCap from "../helpers/boost-cap.js";
import WeaponTiming from "../helpers/weapon-timing.js";
import AimManeuver from "../helpers/aim-maneuver.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import MartialProwess from "../helpers/martial-prowess.js";

/**
 * The per-skill dice fields Active Effects write (ActorFFG.SKILL_DICE_FIELDS, without damage), which
 * DiceHelpers.buildSkillPool reads into a pool. Those that are added to the pool as they are; the
 * pairs that cancel are netted in RollBuilderFFG#_syncSkillDice the way buildSkillPool nets them.
 */
const SKILL_DICE = ["boost", "setback", "remsetback", "force", "advantage", "dark", "light", "failure", "threat", "success", "triumph", "despair", "upgrades", "downgradeAbility", "difficulty", "decreaseDifficulty", "upgradeDifficulty", "downgradeDifficulty"];
const SKILL_DICE_ADDED = ["boost", "setback", "remsetback", "force", "advantage", "dark", "light", "failure", "threat", "success", "triumph", "despair"];
/** Dice, which never go below zero; the rest are symbols, which a modifier may make negative. */
const SKILL_DICE_COUNTED = new Set(["boost", "setback", "remsetback", "force"]);

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * MonteCarlo (~40 KB) is only reached by the odds readout in `_updateSimulationPreview`, so it is
 * imported on first use rather than pulled into the system's boot graph, where every client paid
 * for it before the loading bar appeared. `import()` caches the module, so this costs one fetch
 * per client and nothing thereafter.
 *
 * @type {{ mod: ?object, pending: ?Promise<object> }}
 */
const _monteCarlo = { mod: null, pending: null };

/**
 * @returns {Promise<Function>} The `MonteCarlo` constructor.
 */
function loadMonteCarlo() {
  if (_monteCarlo.mod) return Promise.resolve(_monteCarlo.mod);
  if (!_monteCarlo.pending) {
    _monteCarlo.pending = import("../../lib/@swrpg-online/monte-carlo/dist/index.esm.js")
      .then((m) => (_monteCarlo.mod = m.MonteCarlo))
      .finally(() => { _monteCarlo.pending = null; });
  }
  return _monteCarlo.pending;
}

export default class RollBuilderFFG extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(rollData, rollDicePool, rollDescription, rollSkillName, rollItem, rollAdditionalFlavor, rollSound, rollOptions = {}) {
    super();
    this.roll = {
      data: rollData,
      skillName: rollSkillName,
      item: rollItem,
      sound: rollSound,
      flavor: rollAdditionalFlavor,
    };
    // Critical injuries that change the dice (Scattered Senses, a vehicle's Tailspin) apply to the pool
    // the dialog opens with, so they can still be adjusted by hand.
    this.dicePool = adjustRollPool(rollDicePool, { actor: rollData?.document, item: rollItem });
    this.description = rollDescription;
    /**
     * Context for the skill / characteristic swap controls, or null when the caller did not offer
     * them (a pool sent to a player, a vehicle role check). Built by
     * DiceHelpers.buildProfileOptions; `rebuild` re-runs the pool assembly for a new pair.
     */
    this.profile = rollOptions?.profile ?? null;
    /** Builds the pool again after other ammo was picked, for a dialog with no profile (a vehicle's crew). */
    this.ammoRebuild = rollOptions?.ammoRebuild ?? null;
    /** The pair currently selected in the dialog; "" means "use the default". */
    this._profileSelection = this.profile
      ? { skill: this.profile.selectedSkill || null, characteristic: this.profile.selectedCharacteristic || null }
      : null;
    /**
     * Roll visibility forced by the caller (a GM roll request asking for a blind or private roll),
     * as a legacy roll mode string. null leaves it to the roller's own chat setting.
     */
    this.rollMode = rollOptions?.rollMode ?? null;
    /**
     * For a tool that opens the dialog and needs the result back (the Improvised Detonation builder):
     * extra `flags.starwarsffg` keys for the rolled message, and a callback given that message once it
     * exists. Neither applies to a pool sent to another player instead of rolled.
     */
    this.messageFlags = rollOptions?.messageFlags ?? null;
    this.onRolled = rollOptions?.onRolled ?? null;
    /** The vehicle a crew member rolls aboard (helpers/crew-actions.js). */
    this.crewVehicle = rollOptions?.crewVehicle ?? null;
    /**
     * The range measured for a weapon attack and what it set the difficulty to (helpers/range-bands.js
     * RangeBands.attack), shown above the pool. null when nothing was measured.
     */
    this.rangeNotice = rollOptions?.rangeNotice ?? null;
    /** Talent tick boxes for the attack (Dynamic Fire, It's Personal; helpers/attack-modifiers.js). */
    this.attackOptions = rollOptions?.attackOptions ?? [];
    /** Whose skill opposes the check, and with which skill (helpers/opposed-check.js). */
    this.opposed = rollOptions?.opposed ?? null;
    /** Attack Boosts already entered by whoever sent this pool to the player (helpers/attack-boosts.js). */
    const sentBoosts = AttackBoosts.normalize(rollOptions?.attackBoosts);
    if (sentBoosts) this._attackBoosts = sentBoosts;
    /** Whether Auto-fire has been declared for this attack (see WeaponQualities.decorateRollBuilder). */
    this._autoFire = false;
    /** The second weapon of a two-weapon attack (helpers/two-weapon.js); a sent pool already holds it. */
    this._twoWeapon = TwoWeapon.fromSent(rollOptions?.twoWeapon);
    /** Sorry About the Mess decided by whoever sent this pool (helpers/first-strike.js). */
    this._sentCritReduction = rollOptions?.critReduction?.amount ? { ...rollOptions.critReduction } : null;
    /** Anything Can Kill (Improved) ticked by whoever sent this pool: its die is already in it (helpers/improvised-weapons.js). */
    this._improvisedAck = Boolean(rollOptions?.improvisedAck);
    /** Talent options chosen by whoever sent this pool: already in it, charged when it is rolled (helpers/talent-options.js). */
    this._talentSent = TalentOptions.fromSent(rollOptions?.talentOptions);
    /** Aims taken by whoever sent this pool, likewise (helpers/aim-maneuver.js). */
    AimManeuver.receive(this, rollOptions?.aim);
    /** How many of a sent pool's boost dice may go over the limit (helpers/boost-cap.js); undefined for a pool made here. */
    this._boostOverSent = rollOptions?.boostOver;
    // the talents around the check, read when the dialog opened (helpers/talent-combat.js)
    this.talentCombat = rollOptions?.talentCombat ?? null;
    this.adversaryRanks = RollBuilderFFG._computeAdversaryRanks();
    // Which pool the dialog shows/rolls when an Adversary is targeted. Defaults
    // to the Adversary pool so the upgrade is applied by default. Only takes
    // effect while adversaryRanks > 0.
    // An Adversary only makes combat checks harder: any other check starts without it.
    this._adversaryMode = !this.opposed;
    // How many of the Adversary's difficulty upgrades the user has manually
    // peeled back with the Downgrade Difficulty button. The Adversary upgrade is
    // computed on a clone rather than stored in the base pool, so a downgrade has
    // no challenge die in `this.dicePool` to convert -- it has to reduce the
    // number of upgrades applied on top of it instead. See _applyDifficultyUpgrade.
    this._adversaryDowngrades = 0;
    /**
     * The rolled skill's dice fields as the pool was built from them. A status put on (or taken off)
     * the roller while the dialog is open - the GM granting an advantage as the player is about to
     * roll - changes the skill, not this pool, and the Roll button then used the status up without
     * its dice. {@link RollBuilderFFG#_syncSkillDice} adds the difference.
     */
    /** The skill a check was rolled from on a sheet: one the GM set to face defence makes it an attack (helpers/attack-minimum.js). */
    this._attackSkill = rollOptions?.attackSkill ?? null;
    this._statusSkill = rollOptions?.skillKey ?? this.profile?.skillKey ?? null;
    this._skillDice = this._readSkillDice();
  }

  /** The actor rolling, when the dialog has one. */
  _roller() {
    const actor = this.roll.data?.document;
    return actor instanceof Actor ? actor : null;
  }

  /** The key of the skill the pool was built from, in the roller's skill list; null when unknown. */
  _rolledSkillKey(skills) {
    const name = this.roll.skillName;
    for (const candidate of [this._statusSkill, name ? game.i18n.localize(name) : null, name]) {
      if (!candidate) continue;
      const key = skillKeyIn(skills, candidate);
      if (key && skills[key]) return key;
    }
    return null;
  }

  /** @returns {?{key: string, values: object}} the rolled skill's dice fields now */
  _readSkillDice() {
    const skills = this._roller()?.system?.skills;
    if (!skills || typeof skills !== "object") return null;
    const key = this._rolledSkillKey(skills);
    if (!key) return null;
    const skill = skills[key];
    return { key, values: Object.fromEntries(SKILL_DICE.map((field) => [field, Number(skill?.[field]) || 0])) };
  }

  /**
   * Lay over the pool whatever the roller's rolled skill gained or lost since the pool was built (or
   * last synced), leaving the dice adjusted by hand in the dialog alone.
   * @returns {boolean} whether the pool changed
   */
  _syncSkillDice() {
    const before = this._skillDice;
    const now = this._readSkillDice();
    this._skillDice = now;
    if (!before || !now || before.key !== now.key) return false;
    const delta = (field) => now.values[field] - before.values[field];
    const pool = this.dicePool;
    let changed = false;
    for (const field of SKILL_DICE_ADDED) {
      const change = delta(field);
      if (!change) continue;
      const value = (Number(pool[field]) || 0) + change;
      pool[field] = SKILL_DICE_COUNTED.has(field) ? Math.max(0, value) : value;
      changed = true;
    }
    const difficulty = delta("difficulty") - delta("decreaseDifficulty");
    if (difficulty) {
      pool.difficulty = Math.max(0, (Number(pool.difficulty) || 0) + difficulty);
      changed = true;
    }
    const upgrades = delta("upgrades") - delta("downgradeAbility");
    if (upgrades) {
      pool.upgrades = (Number(pool.upgrades) || 0) + upgrades;
      pool.upgrade(upgrades);
      changed = true;
    }
    const upgradeDifficulty = delta("upgradeDifficulty") - delta("downgradeDifficulty");
    if (upgradeDifficulty) {
      pool.upgradeDifficulty(upgradeDifficulty);
      changed = true;
    }
    return changed;
  }

  /** Follow the roller's Active Effects and data while the dialog is open (see _syncSkillDice). */
  _watchRoller() {
    if (this._rollerHookIds) return;
    const roller = this._roller();
    if (!roller) return;
    // core prepares the actor's data around these hooks, so the skill is read once they have all run
    const refresh = () => setTimeout(() => {
      // stopped once Roll is pressed: the roll itself then uses the status up, which must not take
      // its dice back out of the pool being rolled
      if (!this._rollerHookIds || !this.rendered) return;
      const current = $(this.element);
      // a Called Shot has taken the boost dice of earlier aims out: they go back before the statuses are compared
      AimManeuver.lift(this);
      const synced = this._syncSkillDice();
      // the turn's maneuvers and the aims already made may have changed with it
      AimManeuver.refresh(this);
      if (!synced) {
        // Flyn's Echo is not a skill die: it is laid over a pool with Force dice as the preview is drawn
        if (Number(this.dicePool.force) > 0) this._updatePreview(current);
        return;
      }
      this._initializeInputs(current);
      this._syncAdversaryButtons(current);
    }, 0);
    const owner = (doc) => (doc instanceof Actor ? doc : doc?.parent instanceof Actor ? doc.parent : doc?.parent?.parent);
    const concerned = (doc) => {
      const actor = owner(doc);
      if (actor && (actor === roller || actor.uuid === roller.uuid)) refresh();
    };
    this._rollerHookIds = ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "updateActor", "updateItem"].map((hook) => [hook, Hooks.on(hook, concerned)]);
  }

  /** Stop following the roller (the dialog is rolling or closing). */
  _unwatchRoller() {
    for (const [hook, id] of this._rollerHookIds ?? []) Hooks.off(hook, id);
    this._rollerHookIds = null;
  }

  /**
   * Snapshot the max Adversary rank sum across the user's targeted tokens.
   * Rank counting is shared with the token badge (helpers/token.js
   * getAdversaryLevel). Returns 0 if the feature is disabled, or there are no
   * targets, no actors, or no Adversary items.
   */
  static _computeAdversaryRanks() {
    try {
      // When the GM disables the feature, report 0 ranks. This single gate hides
      // the Adversary controls (_refreshAdversary keys visibility off ranks > 0)
      // and skips the difficulty upgrade at roll time.
      if (!game.settings.get("starwarsffg", "enableAdversaryCalc")) return 0;
      const targets = Array.from(game.user?.targets ?? []);
      if (!targets.length) return 0;
      let max = 0;
      for (const token of targets) {
        const ranks = getAdversaryLevel(token?.actor);
        if (ranks > max) max = ranks;
      }
      return max;
    } catch (err) {
      CONFIG.logger?.debug?.("Adversary rank detection failed", err);
      return 0;
    }
  }

  /** System-socket event used to forward adversary-roll diagnostics to the GM. */
  static LOG_EVENT = "ffgAdversaryRollLog";

  /** A compact, loggable dice breakdown of a pool. */
  static _poolSummary(pool) {
    return {
      proficiency: pool.proficiency,
      ability:     pool.ability,
      boost:       pool.boost,
      challenge:   pool.challenge,
      difficulty:  pool.difficulty,
      setback:     pool.setback,
      force:       pool.force,
      expression:  pool.renderDiceExpression(),
    };
  }

  /**
   * Log an adversary roll's pool data locally and forward it to the GM machine.
   * `game.socket.emit` does not echo back to the sender, so the rolling client
   * logs locally here while the active GM logs the forwarded copy in
   * {@link registerRollLogBridge}.
   */
  static _logRoll(payload) {
    CONFIG.logger?.log?.("Client -> GM Server | Dice Roll", payload);
    game.socket.emit("system.starwarsffg", { event: RollBuilderFFG.LOG_EVENT, payload });
  }

  /**
   * GM-side listener that logs adversary-roll diagnostics forwarded by players.
   * Safe to call on every client; only GMs act on it. Call once at "ready".
   */
  static registerRollLogBridge() {
    game.socket.on("system.starwarsffg", (data) => {
      if (data?.event !== RollBuilderFFG.LOG_EVENT) return;
      if (!game.user.isGM) return;
      CONFIG.logger?.log?.("Client -> GM Server | Dice Roll", data.payload);
    });
  }

  static DEFAULT_OPTIONS = {
    id: "roll-builder",
    classes: ["starwarsffg", "roll-builder-dialog"],
    tag: "div",
    window: {
      resizable: true,
    },
    position: {
      // 350 under V1, but V14 pads .window-content by 1rem rather than 8px and sizes
      // inputs/buttons larger, which pushed the fixed-results table (min-width 300px
      // plus six columns of control + label) past the edge. Widened to fit V14's
      // control metrics; the window is resizable and the content scrolls either way.
      width: 420,
    },
  };

  static PARTS = {
    content: {
      root: true,
      template: "systems/starwarsffg/templates/dice/roll-options-ffg.html",
    },
  };

  /** @override */
  get title() {
    return this.description || game.i18n.localize("SWFFG.RollingDefaultTitle");
  }

  /** @override */
  async _prepareContext(_options) {
    //get all possible sounds
    let sounds = [];
    const diceSymbols = {
      advantage: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[AD]"),
      success: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[SU]"),
      threat: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[TH]"),
      failure: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[FA]"),
      upgrade: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[PR]"),
      triumph: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[TR]"),
      despair: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[DE]"),
      light: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[LI]"),
      dark: await foundry.applications.ux.TextEditor.implementation.enrichHTML("[DA]"),
    };

    let canUserAddAudio = await game.settings.get("starwarsffg", "allowUsersAddRollAudio");

    if (game.user.isGM) {
      game.playlists.contents.forEach((playlist) => {
        playlist.sounds.forEach((sound) => {
          let selected = false;
          const s = this.roll?.sound ?? this.roll?.item?.flags?.starwarsffg?.ffgsound;
          if (s === sound.path) {
            selected = true;
          }
          sounds.push({ name: sound.name, path: sound.path, selected });
        });
      });
    } else if (canUserAddAudio) {
      const playlistId = await game.settings.get("starwarsffg", "allowUsersAddRollAudioPlaylist");
      const playlist = await game.playlists.get(playlistId);

      if (playlist) {
        playlist.sounds.forEach((sound) => {
          let selected = false;
          const s = this.roll?.sound ?? this.roll?.item?.flags?.starwarsffg?.ffgsound;
          if (s === sound.path) {
            selected = true;
          }
          sounds.push({ name: sound.name, path: sound.path, selected });
        });
      } else {
        CONFIG.logger.warn(`Playlist for players does not exist, disabling audio`);
        canUserAddAudio = false;
      }
    }

    let users = [{ name: "Send To All", id: "all" }];
    if (game.user.isGM) {
      game.users.contents.forEach((user) => {
        if (user.visible && user.id !== game.user.id) {
          users.push({ name: user.name, id: user.id });
        }
      });
    }

    const enableForceDie = game.settings.get("starwarsffg", "enableForceDie");
    const labels = {
      light: game.settings.get("starwarsffg", "destiny-pool-light"),
      dark: game.settings.get("starwarsffg", "destiny-pool-dark"),
    };

    let display = false;
    const displaySimulation = game.settings.get("starwarsffg", "displaySimulation");
    if (displaySimulation === "GM" && game.user.isGM || displaySimulation === "All") {
      display = true;
    }

    return {
      sounds,
      isGM: game.user.isGM,
      canUserAddAudio,
      flavor: this.roll.flavor,
      users,
      enableForceDie,
      labels,
      diceSymbols,
      simDisplay: display,
      simCount: game.settings.get("starwarsffg", "rollSimulation"),
      profile: this.profile,
    };
  }

  /**
   * The roll dialog on screen. They share one window id, so a new dialog takes the place of an open one, which is
   * never closed: its hooks are let go here.
   */
  static _open = null;

  /** Resolves once this dialog is done: rolled and settled, closed, or replaced by another. */
  finished = new Promise((resolve) => (this._finish = resolve));

  /** Wait until no roll dialog is open: whoever opens several puts this between them, or only the last is ever seen. */
  static async whenFree() {
    while (this._open) await this._open.finished;
  }

  /** @override */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const replaced = RollBuilderFFG._open;
    RollBuilderFFG._open = this;
    if (replaced && replaced !== this) replaced._release();
  }

  /** Stop following targets and the roller, and tell whoever waits for this dialog. */
  _release() {
    if (this._adversaryHookId) {
      Hooks.off("targetToken", this._adversaryHookId);
      this._adversaryHookId = null;
    }
    this._unwatchRoller();
    if (RollBuilderFFG._open === this) RollBuilderFFG._open = null;
    this._finish();
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const html = $(this.element);

    this._initializeInputs(html);
    this._activateInputs(html);

    html.find(".adversary-mode-btn").on("click", (event) => {
      event.preventDefault();
      this._adversaryMode = event.currentTarget.dataset.mode === "adversary";
      this._syncAdversaryButtons(html);
      this._updatePreview(html);
    });

    this._activateProfileControls(html);
    RangeBands.decorateRollBuilder(this, html);
    // dice passed on to this character out of combat (helpers/passed-dice.js)
    PassedDice.decorateRollBuilder(this, html);
    AttackModifiers.decorateRollBuilder(this, html);
    // the defense zone of a targeted vehicle (helpers/ship-defense.js)
    ShipDefense.decorateRollBuilder(this, html);
    OpposedCheck.decorateRollBuilder(this, html);
    // talents used as the check is made, mostly for strain (helpers/talent-options.js)
    TalentOptions.decorateRollBuilder(this, html);
    WeaponQualities.decorateRollBuilder(this, html);
    // an improvised weapon's threat and breaking, Killer Instincts, Anything Can Kill (Improved)
    ImprovisedWeapons.decorateRollBuilder(this, html);
    // Stun Setting, Slow-Firing, Prepare (helpers/weapon-timing.js)
    WeaponTiming.decorateRollBuilder(this);
    TwoWeapon.decorateRollBuilder(this, html);
    // the ammo loaded in the weapon, and in the second one (integrations/special-ammo.js)
    SpecialAmmo.decorateRollBuilder(this, html);
    AttackBoosts.decorateRollBuilder(this, html);
    // the Aim maneuver, and a Called Shot with it (helpers/aim-maneuver.js)
    AimManeuver.decorateRollBuilder(this, html);
    // what the items' rules add to this check (helpers/item-rules.js)
    ItemRules.decorateRollBuilder(this, html);
    // what Force powers and talents put on a check with Force dice (helpers/force-effects.js)
    ForceEffects.decorateRollBuilder(this, html);

    this._refreshAdversary(html);
    // a status put on the roller while the dialog is open reaches the pool
    this._watchRoller();
    // one listener per dialog, however many times it renders
    if (this._adversaryHookId) Hooks.off("targetToken", this._adversaryHookId);
    this._adversaryHookId = Hooks.on("targetToken", (user) => {
      if (user?.id !== game.user.id) return;
      this._refreshAdversary(html);
    });

    html.find(".btn").click(async (event) => {
      // The Roll button is a <button> inside the template's <form>, so it
      // defaults to type="submit". Under the V1 FormApplication that native
      // submit is what closed the dialog (closeOnSubmit); the native
      // ApplicationV2 port no longer wires form submission, so stop the
      // default submit and close the dialog explicitly once the roll is sent.
      event.preventDefault();
      // the dialog stays up while the roll is prepared: a second click in that time (a double-click) would
      // roll again and charge the ammo and strain again
      if (this._rolling) return;
      // an empty weapon is not fired: the dialog stays open, to pick other ammo (integrations/special-ammo.js)
      if (SpecialAmmo.refuseRoll(this)) return;
      this._rolling = true;
      try {
        // a weapon still cooling down or not set up asks whether to go on (helpers/weapon-timing.js); a sent pool asks its roller
        if (!html.find(".user-selection")?.[0]?.value && !(await WeaponTiming.ready(this))) return;
        // the maneuvers taken there may have left no room for the aims
        if (!AimManeuver.ready(this)) return;
        // the targets' Dodge and the like, asked for each attack; a pool sent to players asks when one of them rolls it
        const sentTo = html.find(".user-selection")?.[0]?.value;
        if (!sentTo && !(await DefensePrompt.before(this))) return;
        await performRoll();
      } finally {
        this._rolling = false;
      }
    });

    const performRoll = async () => {
      // anything the roller's skill gained since the last refresh (that one runs a tick after the change),
      // then no more: `rollPool` below is often this.dicePool itself, and using the one-time statuses up
      // further down would otherwise take their dice back out of it before it is rolled
      AimManeuver.lift(this);
      this._syncSkillDice();
      AimManeuver.reapply(this);
      this._unwatchRoller();
      // Snapshot the pool to roll NOW, synchronously, before any of the awaits
      // below. In Adversary mode this returns a clone of the base pool upgraded by
      // the targeted Adversary's ranks; in Base mode it returns this.dicePool as-is.
      // `this.adversaryRanks` is recomputed from the LIVE game.user.targets by the
      // `targetToken` hook (see above), so capturing the resolved pool here --
      // rather than reading ranks after the awaits (status-effect cleanup, ammo/item
      // updates) -- keeps the executed roll consistent with the on-screen preview.
      // Dice passed on to the next character are laid over it once they are claimed, further down.
      let rollPool = this._effectivePool({ passed: false });
      const mostBoosts = BoostCap.most(this);
      // what goes to a player the pool is sent to: their own dialog lays the roller's Flyn's Echo (and
      // passed-on dice) over it
      const sendablePool = this._effectivePool({ echo: false, passed: false });
      // Forward roll diagnostics to the GM machine (and log locally) so the table
      // can audit what each player's client computed -- on every roll. The
      // adversary pool is only meaningful when an Adversary is targeted (ranks > 0).
      let adversaryPool = null;
      if (this.adversaryRanks > 0) {
        const adversaryClone = this._clonePool();
        const appliedRanks = this._appliedAdversaryRanks();
        if (this._hasDifficultyDice()) adversaryClone.upgradeDifficulty(appliedRanks);
        adversaryPool = RollBuilderFFG._poolSummary(adversaryClone);
      }
      RollBuilderFFG._logRoll({
        user: game.user.name,
        actor: this.roll.data?.token?.name ?? this.roll.data?.actor?.name ?? null,
        skill: this.roll.skillName ?? null,
        selected: this.adversaryRanks > 0 && this._adversaryMode ? "adversary" : "base",
        adversaryRanks: this.adversaryRanks,
        adversaryDowngrades: this._adversaryDowngrades,
        basePool: RollBuilderFFG._poolSummary(this.dicePool),
        adversaryPool,
      });
      // if sound was not passed search for sound dropdown value
      if (!this.roll.sound) {
        const sound = html.find(".sound-selection")?.[0]?.value;
        if (sound) {
          this.roll.sound = sound;
          // Remember the sound on the item being rolled (synthetic skill items have no id). This used
          // to rebuild the item from its cached uuid flag with a destructuring that only fitted a
          // token actor's six-part uuid: an ordinary "Actor.<id>.Item.<id>" threw on it, so picking a
          // sound for any weapon rolled before (the flag is set by the first roll) aborted the roll
          // itself. Without the flag it wrote the sound onto the ACTOR instead of the item.
          if (this?.roll?.item?.id && this.roll.item.uuid) {
            try {
              const soundItem = await fromUuid(this.roll.item.uuid);
              if (soundItem?.isOwner && soundItem.getFlag("starwarsffg", "ffgsound") !== sound) {
                await soundItem.update({ "flags.starwarsffg.ffgsound": sound });
              }
            } catch (err) {
              CONFIG.logger.warn("Could not remember the roll sound on the item", err);
            }
          }
        }
      }

      if (!this.roll.flavor) {
        const flavor = html.find(".flavor-text")?.[0]?.value;
        if (flavor) {
          this.roll.flavor = flavor;
        }
      }

      // validate that required data is present
      if (this.roll.item?.uuid && this.roll.item.flags?.starwarsffg?.uuid !== this.roll.item.uuid) {
        // The cached uuid flag is missing OR stale (e.g. the actor/item was duplicated or
        // imported from another actor, leaving the flag pointing at the source item). Repair
        // it so getItemDetails() resolves qualities from THIS item on every render.
        const tmp_item = await fromUuid(this.roll.item.uuid);
        // a player rolling a pool sent for someone else's weapon cannot write to it
        if (tmp_item?.isOwner) await tmp_item.setFlag("starwarsffg", "uuid", this.roll.item.uuid);
      }

      // A pool sent to another player is rolled by them: nothing is spent until they roll it (one-time
      // statuses, At the Brink's strain, ammo), or the attack would pay for all of it twice.
      const sentToPlayer = html.find(".user-selection")?.[0]?.value;
      if (sentToPlayer) {
        let container = $(`<div class='dice-pool'></div>`)[0];
        sendablePool.renderAdvancedPreview(container);

        const messageText = `<div>
          <div>${game.i18n.localize("SWFFG.SentDicePoolRollHint")}</div>
          ${$(container).html()}
          <button class="ffg-pool-to-player">${game.i18n.localize("SWFFG.SentDicePoolRoll")}</button>
        </div>`;

        let chatOptions = {
          user: game.user.id,
          content: messageText,
          flags: {
            starwarsffg: {
              roll: this._sendableRoll(),
              // a plain copy: the message's flags keep only plain objects, and stored the pool itself as {}
              dicePool: JSON.parse(JSON.stringify(sendablePool)),
              description: this.description,
              attackBoosts: AttackBoosts.normalize(this._attackBoosts),
              twoWeapon: TwoWeapon.sendable(this),
              // Sorry About the Mess as decided here (the targets, or Shoot First ticked in this dialog)
              critReduction: FirstStrike.forRoll(this),
              // Anything Can Kill (Improved): the die is in the pool, so the tick box comes along ticked
              improvisedAck: Boolean(this._improvisedAck),
              // the talent options ticked here: their dice are in the pool, their strain is charged at the roll
              talentOptions: TalentOptions.sendable(this),
              // and so are the aims
              aim: AimManeuver.sendable(this),
              boostOver: BoostCap.sendable(this),
            },
          },
        };

        if (sentToPlayer !== "all") {
          chatOptions.whisper = [sentToPlayer];
        }

        try {
          await ChatMessage.create(chatOptions);
        } catch (error) {
          CONFIG.logger.error("Could not send the dice pool", error);
          ui.notifications.error(game.i18n.localize("SWFFG.SentDicePoolFailed"));
          return;
        }
        await this.close();
        return;
      }


      // Doomed To Fail on this check, read before the one-time statuses are used up (helpers/talent-mystic.js)
      const mystic = TalentMystic.beforeRoll(this);
      const force = ForceEffects.beforeRoll(this);
      AimManeuver.beforeRoll(this);

      // Caretaker's reroll (helpers/caretaker.js), read before the one-time statuses are used up below
      let caretakerFlags = {};
      try {
        // Remove one-time status effects. A player rolling a pool sent for an actor they do not own
        // cannot delete them, so the active GM does it for them (helpers/gm-bridge.js).
        const roller = this.roll.data?.document;
        // Flyn's Echo, laid over a check with Force dice, is used up by it (helpers/flyns-echo.js)
        const echoUsed = roller instanceof Actor && !!FlynsEcho.appliedTo(rollPool) && forcePowerEffectIds(roller).length > 0;
        // The one-time statuses add to skills, so a Force power's own roll (Force dice only, no skill)
        // gets none of their dice: it leaves them for the next check instead of using them up.
        const usesOnce = roller instanceof Actor && this.roll.item?.type !== "forcepower" && onceEffectIds(roller).length > 0;
        if (usesOnce) caretakerFlags = Caretaker.messageFlags(roller);
        if (usesOnce || echoUsed) {
          await applyToTargetActor(roller, { type: "roll-costs", onceEffects: usesOnce, forcePowerEffects: echoUsed });
        }
      } catch (error) {
        CONFIG.logger.warn(`Caught error in roller: ${error}`);
      }

      try {
        // dice passed on to the next character to roll: claimed now, so nobody else uses them too
        rollPool = BoostCap.layer(this, await PassedDice.useOn(this, rollPool), mostBoosts);
      } catch (error) {
        CONFIG.logger.warn("Could not claim the passed-on dice", error);
      }

      try {
        // At the Brink: the first check rolled on the character's own turn is its action.
        const roller = this.roll.data?.document;
        if (roller instanceof Actor && roller.isOwner) {
          await chargeActionStrain(roller);
        } else if (roller instanceof Actor) {
          // a pool sent for an actor this user does not own: the active GM charges it
          const due = actionStrainDue(roller);
          if (due && (await applyToTargetActor(roller, { type: "roll-costs", actionStrain: true }))) {
            ui.notifications.info(game.i18n.format("SWFFG.CritAutomation.AtTheBrinkCharged", { actor: roller.name, amount: due.amount }));
          }
        }
      } catch (error) {
        CONFIG.logger.warn(`Caught critical injury error in roller: ${error}`);
      }

      try {
        if (WeaponAmmo.TYPES.includes(this?.roll?.item?.type)) {
          const item = await foundry.utils.fromUuid(this.roll.item.uuid);
          if (item) {
            const ammoEnabled = WeaponAmmo.tracks(item);
            // an NPC's weapon fired by a player it was sent to, or a ship the gunner does not own: the GM takes the round off
            if (ammoEnabled && !item.isOwner && item.parent instanceof Actor) {
              await applyToTargetActor(item.parent, { type: "roll-costs", ammoItemId: item.id });
            } else if (ammoEnabled) {
              await WeaponAmmo.spend(item);
            }
          }
        }
      } catch (error) {
        CONFIG.logger.warn(`Caught ammo error in roller: ${error}`);
      }

      try {
        await this._storeProfileSelection(html);
      } catch (error) {
        CONFIG.logger.warn(`Caught roll-profile error in roller: ${error}`);
      }

      if (this.roll.crew) {
        this.roll.item['crew'] = this.roll.crew
      }
      // Roll the pool snapshotted at click time (above) so the executed roll
      // matches the on-screen preview even if targeting changed during the awaits.
      const roll = new game.ffg.RollFFG(rollPool.renderDiceExpression(), this.roll.item, rollPool, this.roll.flavor);
      // one-attack damage / Critical / quality changes from the Attack Boosts section (helpers/attack-boosts.js)
      try {
        // Killer Instincts' Pierce rides along with them (helpers/improvised-weapons.js)
        // and Martial Grace's damage / Merciful Shot's Stun Damage (helpers/talent-options.js)
        // and Finish the Fight's (helpers/talent-combat.js)
        // last: a weapon fired on its Stun Setting (helpers/weapon-timing.js)
        const boosts = await WeaponTiming.stunBoosts(this, this.roll.item, await ItemRules.withMode(this, await TalentCombat.withBoosts(this, await TalentOptions.withBoosts(this, await ImprovisedWeapons.withKillerInstincts(this, await AttackBoosts.forRoll(this))))));
        if (boosts) roll.attackBoosts = boosts;
      } catch (error) {
        CONFIG.logger.warn("Could not read the attack boosts", error);
      }
      // the special ammo loaded in the weapon: its damage, Critical and qualities ride on the roll
      // (integrations/special-ammo.js; its dice are already in the pool)
      try {
        const fired = this.roll.item instanceof Item ? this.roll.item : (this.roll.item?.uuid ? await foundry.utils.fromUuid(this.roll.item.uuid) : null);
        const ammo = SpecialAmmo.forRoll(fired);
        if (ammo) roll.specialAmmo = ammo;
      } catch (error) {
        CONFIG.logger.warn("Could not read the special ammo", error);
      }
      // the second weapon of a two-weapon attack (helpers/two-weapon.js)
      try {
        const pair = await TwoWeapon.forRoll(this);
        if (pair) roll.twoWeapon = pair;
      } catch (error) {
        CONFIG.logger.warn("Could not read the second weapon", error);
      }
      // Sorry About the Mess against a target that has not acted yet (helpers/first-strike.js)
      try {
        const reduction = this._sentCritReduction ?? FirstStrike.forRoll(this);
        if (reduction) roll.critReduction = reduction;
      } catch (error) {
        CONFIG.logger.warn("Could not check Sorry About the Mess", error);
      }
      // check if this is a crew roll - and it's a roll for a weapon
      if (this.roll.item && this.roll.item.hasOwnProperty('crew') && Object.keys(this.roll.item).length > 1) {
        await this.roll.item.update({"flags": {"starwarsffg": {"crew": this.roll.item.crew}}})
      }
      const message = await roll.toMessage({
        user: game.user.id,
        // with the roller's token and scene, also from a sheet that has no token of its own
        speaker: rollSpeaker(
          this.roll.data?.document instanceof Actor ? this.roll.data.document : game.actors.get(this.roll.data?.actor?._id),
          this.roll.data?.token
        ),
        flavor: `${game.i18n.localize("SWFFG.Rolling")} ${game.i18n.localize(this.roll.skillName)}...`,
        // Who the check was made against, recorded while it is still true. Spend Results and the
        // weapon qualities act on "the target" long after the roller has clicked on something else.
        flags: {
          starwarsffg: {
            ...(this.messageFlags ?? {}),
            // the item Exceed Specifications pushed, for the GM's spends on it
            ...TalentOptions.messageFlags(this),
            // Finish the Fight (Improved)'s Critical bonus, for Apply Crit
            ...TalentCombat.messageFlags(this),
            // the weapons rolled with Mechanics through Shared Memories, for Spend Results' Despair
            ...SharedMemories.messageFlags(this),
            // Caretaker: the roller may reroll two positive dice of this check
            ...caretakerFlags,
            // what the targets of a Force power take off its points (helpers/force-talents.js)
            ...ForceTalents.calm(this.roll.data?.document, this, rollPool),
            attack: {
              targets: Array.from(game.user.targets ?? []).map((token) => token.document?.uuid).filter(Boolean),
              autofire: this._autoFire,
              // what a Called Shot aimed at (helpers/ion.js); Apply Ion starts on it
              calledShot: IonRules.calledShotFor(this),
            },
          },
        },
      }, this.rollMode ? { rollMode: this.rollMode } : undefined);
      if (this.roll?.sound) {
        foundry.audio.AudioHelper.play({ src: this.roll.sound }, true);
      }

      if (this.onRolled && message) {
        try {
          await this.onRolled(message, roll);
        } catch (error) {
          CONFIG.logger.warn("A roll callback failed", error);
        }
      }
      // the strain of a talent ticked in the dialog (Dynamic Fire, It's Personal)
      try {
        await AttackModifiers.afterRoll(this, message);
      } catch (error) {
        CONFIG.logger.warn("Charging an attack option's strain failed", error);
      }
      // the maneuvers and strain of the aims
      try {
        await AimManeuver.afterRoll(this, message);
      } catch (error) {
        CONFIG.logger.warn("Charging the aims failed", error);
      }
      // the strain of the talent options, and the limited ones marked used
      try {
        await TalentOptions.afterRoll(this, message);
      } catch (error) {
        CONFIG.logger.warn("Charging a talent option's strain failed", error);
      }
      // Dodges used up, Tactical Dodge earned, Low Blow's strain, Hot Swap's weapon
      try {
        await TalentCombat.afterRoll(this, message, roll);
        // Do No Harm ends with a combat check of the character's own (helpers/talent-actions.js)
        await TalentActions.afterRoll(this, message);
      } catch (error) {
        CONFIG.logger.warn("Settling the talents around the check failed", error);
      }
      // Guns Blazing's strain and the second weapon's ammunition
      try {
        await TwoWeapon.afterRoll(this, message, roll);
      } catch (error) {
        CONFIG.logger.warn("Charging the second weapon's costs failed", error);
      }
      // an improvised weapon broken by a despair or two threat, or used up by Anything Can Kill (Improved)
      try {
        await ImprovisedWeapons.afterRoll(this, message, roll);
      } catch (error) {
        CONFIG.logger.warn("Checking the improvised weapon failed", error);
      }
      // a Slow-Firing weapon starts its wait (helpers/weapon-timing.js)
      try {
        await WeaponTiming.afterRoll(this);
      } catch (error) {
        CONFIG.logger.warn("Recording the shot failed", error);
      }
      // first checks used up, Jarring / Hot Grip / Back-Blast (helpers/item-rules.js)
      try {
        await ItemRules.afterRoll(this, message, roll);
      } catch (error) {
        CONFIG.logger.warn("Settling the items' rules failed", error);
      }
      // Doomed To Fail on a failure, Overwhelming Visions' strain (helpers/talent-mystic.js)
      try {
        await TalentMystic.afterAnyRoll(mystic, this, message, roll);
      } catch (error) {
        CONFIG.logger.warn("Settling the Mystic talents failed", error);
      }
      // one-time Force effects used up, what the ticked Force talents do after the roll
      try {
        await ForceEffects.afterAnyRoll(force, message);
      } catch (error) {
        CONFIG.logger.warn("Settling the Force effects failed", error);
      }

      await this.close();
      return roll;
    };

    html.find(".extend-button").on("click", (event) => {
      event.preventDefault();
      event.stopPropagation();

      $(event.currentTarget).toggleClass("minimize");

      const selector = $(event.currentTarget).next();
      $(selector).toggleClass("hide");
      $(selector).toggleClass("maximize");

      if (!$(event.currentTarget).hasClass("minimize")) {
        $(selector).val("");
      }
    });
  }

  /**
   * The roll as a chat message can store it, for a pool sent to another player.
   *
   * `this.roll.data` is usually the actor sheet's whole render context (the sheet's options, documents,
   * the window), which a ChatMessage cannot hold: creating the message threw "Cannot assign to read only
   * property 'window'", so a sheet roll sent to a player never reached the chat. Only references are sent;
   * {@link openSentPool} looks the actor, token and item up again on the receiving client.
   * @returns {object}
   */
  _sendableRoll() {
    const data = this.roll.data ?? {};
    const actor = data.document instanceof Actor ? data.document : null;
    const token = data.token?.uuid ? data.token : null;
    const item = this.roll.item;
    const itemUuid = item?.documentName === "Item" && item.uuid ? item.uuid : null;
    // a synthetic item (a skill check's {name, type}, a crew card) is sent as it is
    let plainItem = null;
    if (!itemUuid && item) {
      try {
        plainItem = JSON.parse(JSON.stringify(item));
      } catch (error) {
        plainItem = { name: item.name, type: item.type };
      }
    }
    return {
      actorUuid: actor?.uuid ?? null,
      tokenUuid: token?.uuid ?? null,
      itemUuid,
      item: plainItem,
      skillName: this.roll.skillName ?? null,
      flavor: this.roll.flavor ?? null,
      sound: this.roll.sound ?? null,
    };
  }

  /**
   * Open the roll dialog for a pool another user sent to this one (the chat card's button).
   * @param {object} flags  the message's `flags.starwarsffg`
   */
  static async openSentPool(flags) {
    const sent = flags?.roll ?? {};
    let data = sent.data ?? {};
    if (sent.actorUuid) {
      const actor = await fromUuid(sent.actorUuid);
      if (!actor) {
        ui.notifications.warn(game.i18n.localize("SWFFG.SentDicePoolActorGone"));
        return;
      }
      const token = sent.tokenUuid ? await fromUuid(sent.tokenUuid) : null;
      // what the dialog reads of a sheet's context: the actor, its data, the token for the speaker
      data = { document: actor, actor, data: actor.system, token: token ?? actor.token ?? null };
    }
    const item = (sent.itemUuid ? await fromUuid(sent.itemUuid) : null) ?? sent.item ?? undefined;
    // the card can be opened again, by when the last round may be gone
    if (SpecialAmmo.refuse(item)) return;
    return new RollBuilderFFG(data, new DicePoolFFG(flags.dicePool), flags.description, sent.skillName, item, sent.flavor ?? undefined, sent.sound ?? undefined, {
      attackBoosts: flags.attackBoosts,
      twoWeapon: flags.twoWeapon,
      critReduction: flags.critReduction,
      improvisedAck: flags.improvisedAck,
      talentOptions: flags.talentOptions,
      aim: flags.aim,
      boostOver: Math.max(0, Math.trunc(Number(flags.boostOver)) || 0),
    }).render(true);
  }

  /** Other ammo was picked in a dialog that has no profile to rebuild from (a vehicle's crew member firing). */
  async rebuildForAmmo() {
    const pool = await this.ammoRebuild();
    this.dicePool = adjustRollPool(pool, { actor: this.roll.data?.document, item: this.roll.item });
    this._skillDice = this._readSkillDice();
    if (this._autoFire && !TalentTactics.ignoresAutoFire(this.roll.data?.document)) this.dicePool.difficulty += 1;
    AttackModifiers.reapply(this);
    ShipDefense.reapply(this);
    AimManeuver.reapply(this);
    TalentOptions.reapply(this);
    const html = $(this.element);
    this._initializeInputs(html);
    this._syncAdversaryButtons(html);
  }

  /**
   * Wire the skill / characteristic swap controls.
   *
   * Changing either dropdown re-assembles the pool from scratch through the caller's `rebuild`
   * rather than patching the dice already on screen: the rank, the characteristic, and every
   * skill-scoped Active Effect all change together, and only a full rebuild gets all of them right.
   *
   * Manual dice adjustments made before a swap are reset by the rebuild, which is why the inputs are
   * re-initialised from the new pool afterwards - the swap is the bigger decision, so it wins.
   */
  _activateProfileControls(html) {
    if (!this.profile?.rebuild) return;

    const skillSelect = html.find(".roll-profile-skill");
    const characteristicSelect = html.find(".roll-profile-characteristic");

    // The template selects from the stored override, which is also what _profileSelection starts as,
    // so this is a no-op on first render. It matters if the dialog is ever re-rendered after a swap:
    // without it the dropdowns would snap back to the stored pair while the pool kept the new one.
    skillSelect.val(this._profileSelection?.skill ?? "");
    characteristicSelect.val(this._profileSelection?.characteristic ?? "");

    const onChange = async () => {
      this._profileSelection = {
        skill: skillSelect.val() || null,
        characteristic: characteristicSelect.val() || null,
      };
      let rolled;
      try {
        const countsAs = MartialProwess.countsAs(this, this._profileSelection.skill);
        rolled = await this.profile.rebuild(countsAs ? { ...this._profileSelection, countsAs } : this._profileSelection);
      } catch (err) {
        CONFIG.logger?.warn?.("Failed to rebuild the dice pool for the selected skill/characteristic", err);
        return;
      }
      this.dicePool = adjustRollPool(rolled.dicePool, { actor: this.roll.data?.document, item: this.roll.item });
      // the rebuilt pool holds the new skill's dice as they are now
      this._statusSkill = rolled.profile?.countsAs ?? rolled.profile?.skill ?? this._statusSkill;
      this._skillDice = this._readSkillDice();
      // Declared Auto-fire is a choice made in this dialog, not part of the assembled pool, so the
      // rebuild has just dropped its difficulty die.
      if (this._autoFire && !TalentTactics.ignoresAutoFire(this.roll.data?.document)) this.dicePool.difficulty += 1;
      // so are the talents ticked for this attack
      AttackModifiers.reapply(this);
      ShipDefense.reapply(this);
      // and a two-weapon check's extra difficulty (picking the second weapon is itself such a swap)
      TwoWeapon.reapply(this);
      // and the aims' dice, a Called Shot's too
      AimManeuver.reapply(this);
      // and Anything Can Kill (Improved)'s proficiency die
      ImprovisedWeapons.reapply(this);
      // and the talent options' dice
      TalentOptions.reapply(this);
      // another skill may be opposed by another one
      OpposedCheck.decorateRollBuilder(this, html);
      // Keep the chat card honest: the flavor line names the skill that was actually rolled.
      this.roll.skillName = rolled.label ?? this.roll.skillName;
      // The "(default - X)" characteristic option depends on the selected skill, so it is relabelled
      // whenever the skill changes.
      const defaultOption = characteristicSelect.find("option[value='']")[0];
      if (defaultOption) {
        defaultOption.textContent = game.i18n.format("SWFFG.RollProfile.DefaultCharacteristic", {
          characteristic: RollProfiles.characteristicLabel(rolled.profile.characteristic),
        });
      }
      this._initializeInputs(html);
      this._syncAdversaryButtons(html);
    };

    skillSelect.on("change", onChange);
    characteristicSelect.on("change", onChange);

    // Picking a saved profile just fills the two dropdowns and rebuilds, so a profile is never a
    // separate code path - it is a shortcut to a (skill, characteristic) pair.
    html.find(".roll-profile-load").on("change", (event) => {
      const option = event.currentTarget.selectedOptions?.[0];
      if (!option?.value) return;
      skillSelect.val(option.dataset.skill ?? "");
      characteristicSelect.val(option.dataset.characteristic ?? "");
      return onChange();
    });
  }

  /**
   * Persist the dialog's skill/characteristic selection onto the weapon when "keep for this weapon"
   * is ticked, so a substitution that lasts a while does not have to be re-picked on every roll.
   * It stays in force until it is cleared from the badge on the row or the weapon's editor.
   */
  async _storeProfileSelection(html) {
    if (!this.profile?.canStore) return;
    // a two-weapon check's pair is the lower of two weapons, not something to keep on this one
    if (this._twoWeapon) return;
    // nor is Martial Prowess's skill, which is paid for each round and goes without some of its dice
    if (MartialProwess.ticked(this)) return;
    if (!html.find(".roll-profile-remember").is(":checked")) return;
    await RollProfiles.setOverride(this.profile.item, this._profileSelection);
  }

  _updatePreview(html) {
    const poolDiv = html.find(".dice-pool-dialog .dice-pool")[0];
    poolDiv.innerHTML = "";
    const pool = this._effectivePool();
    pool.renderPreview(poolDiv);
    // the die an attack always has is not in the edited pool, but its box counts it, so clicks go on from there
    const short = AttackMinimum.short(this.dicePool);
    AttackMinimum.paint(poolDiv, short);
    BoostCap.paint(this, poolDiv, this._boostsWanted, Math.max(0, Number(pool.boost) || 0));
    const box = html.find('.pool-value input[name="difficulty"]')[0];
    if (box) box.value = short ? this.dicePool.minDifficulty : this.dicePool.difficulty;
    this._updateSimulationPreview(pool);
  }

  _refreshAdversary(html) {
    const previousRanks = this.adversaryRanks;
    this.adversaryRanks = RollBuilderFFG._computeAdversaryRanks();
    // A different target is a different Adversary upgrade; drop manual downgrades
    // aimed at the old one rather than silently applying them to the new ranks.
    if (this.adversaryRanks !== previousRanks) this._adversaryDowngrades = 0;
    // Show the Base/Adversary toggle only while an Adversary is targeted (ranks > 0).
    const toggle = html.find(".adversary-pool-toggle")[0];
    if (toggle) toggle.style.display = this.adversaryRanks > 0 ? "" : "none";
    this._syncAdversaryButtons(html);
    this._updatePreview(html);
  }

  /** Highlight the active Base/Adversary pool button and label the Roll button. */
  _syncAdversaryButtons(html) {
    const adversaryAvailable = this.adversaryRanks > 0;
    const mode = adversaryAvailable && this._adversaryMode ? "adversary" : "base";
    // Count the upgrades actually applied, so manually downgrading one is reflected
    // in the label as well as in the dice preview.
    const label = html.find(".adversary-pool-label")[0];
    if (label) label.textContent = game.i18n.format("SWFFG.Adversary.AdversaryPool", { ranks: this._appliedAdversaryRanks() });
    html.find(".adversary-mode-btn").each((i, btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    const rollBtn = html.find(".roll-button .btn")[0];
    if (rollBtn) {
      rollBtn.textContent = !adversaryAvailable
        ? game.i18n.localize("SWFFG.SkillsRoll")
        : mode === "adversary"
          ? game.i18n.localize("SWFFG.Adversary.RollAdversaryPool")
          : game.i18n.localize("SWFFG.Adversary.RollBasePool");
    }
  }

  /** A field-for-field copy of the working (base) pool. */
  _clonePool() {
    return new DicePoolFFG({
      proficiency: this.dicePool.proficiency,
      ability:     this.dicePool.ability,
      challenge:   this.dicePool.challenge,
      difficulty:  this.dicePool.difficulty,
      boost:       this.dicePool.boost,
      setback:     this.dicePool.setback,
      remsetback:  this.dicePool.remsetback,
      force:       this.dicePool.force,
      advantage:   this.dicePool.advantage,
      success:     this.dicePool.success,
      threat:      this.dicePool.threat,
      failure:     this.dicePool.failure,
      light:       this.dicePool.light,
      dark:        this.dicePool.dark,
      triumph:     this.dicePool.triumph,
      despair:     this.dicePool.despair,
      upgrades:    this.dicePool.upgrades,
      minDifficulty: this.dicePool.minDifficulty,
    });
  }

  /**
   * The pool to display and roll. In Base mode -- or when no Adversary is targeted
   * or there is no difficulty to upgrade -- this is the live base pool that manual
   * edits mutate. In Adversary mode it is a clone of the base pool with its
   * difficulty upgraded once per Adversary rank, leaving the base pool untouched so
   * the two modes can be toggled back and forth freely.
   */
  _effectivePool({ echo = true, passed = true } = {}) {
    this._readAttackMinimum();
    const ranks = this._appliedAdversaryRanks();
    const adversaryActive = this._adversaryMode && ranks > 0 && this._hasDifficultyDice();
    let pool = this.dicePool;
    if (adversaryActive) {
      pool = this._clonePool();
      pool.upgradeDifficulty(ranks);
    }
    // the rules crafted items and droids carry: first checks, no skill ranks, a weapon's situations (helpers/item-rules.js)
    if (echo) pool = ItemRules.layer(this, pool);
    // Gadencian Training's light pip, and the boosts against a Blank (helpers/pc-abilities.js)
    if (echo) pool = PcAbilities.forceLayer(this, pool);
    // Flyn's Echo: a check with Force dice gets the roller's waiting pips, on a copy (helpers/flyns-echo.js)
    if (echo) pool = FlynsEcho.layer(this, pool);
    // pips and symbols Force powers and talents bring to a check with Force dice (helpers/force-effects.js)
    if (echo) pool = ForceEffects.layer(this, pool);
    // dice passed on to the next character to roll, out of combat (helpers/passed-dice.js)
    if (passed) pool = PassedDice.layer(this, pool);
    // the attack's one difficulty die, once everything that could lower the difficulty is in, on a copy
    if (AttackMinimum.short(pool)) {
      const source = pool.source;
      if (pool === this.dicePool) pool = this._clonePool();
      pool.source = source;
      pool.difficulty = pool.minDifficulty - pool.challenge;
    }
    this._boostsWanted = Math.max(0, Number(pool.boost) || 0);
    // no more boost dice than a check may have (helpers/boost-cap.js)
    return BoostCap.layer(this, pool);
  }

  /** Note on the pool whether this is an attack that needs a difficulty die: the targets may have changed. */
  _readAttackMinimum() {
    const item = this.roll.item;
    // a bare skill check counts only as rolled from a sheet, not one a tool asks for (a roll request, a talent)
    const attack = this._attackSkill || item?.type === "weapon" || item?.type === "shipweapon";
    const kind = attack ? DiceHelpers.attackKind({ value: this._attackSkill ?? this.roll.skillName }, item) : null;
    this.dicePool.minDifficulty = AttackMinimum.forAttack(kind, this._roller());
  }

  /**
   * Whether the base pool has a difficulty side for the Adversary to upgrade. An
   * Adversary makes an existing check harder; it never invents difficulty for a check
   * that has none, so a pool with no difficulty AND no challenge dice is left alone.
   * Challenge dice count: manually upgrading every difficulty die away leaves a pool
   * that is still a difficulty side, and upgrading it again correctly adds a difficulty
   * die back. Testing `difficulty > 0` alone dropped the Adversary upgrade entirely at
   * that point, which read as a difficulty die vanishing from the preview.
   */
  _hasDifficultyDice() {
    return this.dicePool.difficulty > 0 || this.dicePool.challenge > 0 || this.dicePool.minDifficulty > 0;
  }

  /**
   * Adversary ranks still applied to the pool: the targeted Adversary's ranks minus
   * any the user manually downgraded away.
   */
  _appliedAdversaryRanks() {
    return Math.max(0, this.adversaryRanks - this._adversaryDowngrades);
  }

  /**
   * Manual difficulty upgrade/downgrade, treating the pool as a stack: the base pool
   * with the Adversary's upgrades layered on top. Downgrades peel the topmost layer
   * first (an applied Adversary rank, then the base pool's own challenge dice) and
   * upgrades push back onto it, so the two buttons stay exact inverses. Without this,
   * a downgrade ran against the base pool -- which holds no challenge die while the
   * Adversary upgrade lives on the display clone -- and silently did nothing.
   * @param {number} direction 1 to upgrade, -1 to downgrade
   */
  _applyDifficultyUpgrade(direction) {
    if (this._adversaryMode && this.adversaryRanks > 0 && this._hasDifficultyDice()) {
      if (direction < 0 && this._appliedAdversaryRanks() > 0) {
        this._adversaryDowngrades++;
        return;
      }
      if (direction > 0 && this._adversaryDowngrades > 0) {
        this._adversaryDowngrades--;
        return;
      }
    }
    this.dicePool.upgradeDifficulty(direction);
  }

  _initializeInputs(html) {
    html.find(".pool-value input").each((key, value) => {
      const name = $(value).attr("name");
      value.value = this.dicePool[name];
    });

    html.find(".pool-additional input").each((key, value) => {
      const name = $(value).attr("name");
      value.value = this.dicePool[name];
      $(value).attr("allowNegative", true);
    });

    this._updatePreview(html);
  }

  _activateInputs(html) {
    html.find(".upgrade-buttons button").on("click", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const id = $(event.currentTarget).attr("id");

      switch (id.toLowerCase()) {
        case "upgrade-ability": {
          this.dicePool.upgrade(1);
          break;
        }
        case "downgrade-ability": {
          this.dicePool.upgrade(-1);
          break;
        }
        case "upgrade-difficulty": {
          this._applyDifficultyUpgrade(1);
          break;
        }
        case "downgrade-difficulty": {
          this._applyDifficultyUpgrade(-1);
          break;
        }
      }
      this._syncAdversaryButtons(html);
      this._initializeInputs(html);
    });

    // the minus on a die: what a right click on it does
    html.find(".pool-less").on("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      $(event.currentTarget).closest(".pool-container").trigger("contextmenu");
    });

    html.find(".pool-container, .pool-additional").on("click", (event) => {
      let input;

      if ($(event.currentTarget).hasClass(".pool-container")) {
        input = $(event.currentTarget).find(".pool-value input")[0];
      } else {
        input = $(event.currentTarget).find("input")[0];
        if(!input) {
          input = $(event.currentTarget.nextElementSibling).find("input")[0];
        }
      }

      input.value++;
      this.dicePool[input.name] = parseInt(input.value);
      this._updatePreview(html);
    });

    html.find(".pool-container, .pool-additional").on("contextmenu", (event) => {
      let input;

      if ($(event.currentTarget).hasClass(".pool-container")) {
        input = $(event.currentTarget).find(".pool-value input")[0];
      } else {
        input = $(event.currentTarget).find("input")[0];
        if(!input) {
          input = $(event.currentTarget.nextElementSibling).find("input")[0];
        }
      }

      const allowNegative = $(input).attr("allowNegative");

      if (input.value > 0 || allowNegative) {
        input.value--;
        this.dicePool[input.name] = parseInt(input.value);
      }
      this._updatePreview(html);
    });
  }


  /** @override */
  async close(options) {
    try {
      return await super.close(options);
    } finally {
      this._release();
    }
  }

  /**
   * The ring and the lines next to the success chance.
   * @param {object} odds   what the simulation came to
   * @param {DicePoolFFG} pool
   */
  _paintOdds(odds, pool) {
    const root = this.element?.querySelector(".ffg-odds");
    if (!root) return;
    const ring = root.querySelector(".ffg-odds-ring");
    ring?.style.setProperty("--chance", odds.successProbability.toFixed(3));
    ring?.classList.toggle("likely", odds.successProbability > 0.75);
    ring?.classList.toggle("unlikely", odds.successProbability < 0.25);
    const line = (name, text, shown = true) => {
      const element = root.querySelector(`[data-odds="${name}"]`);
      if (!element) return;
      element.hidden = !shown;
      element.querySelector("strong").textContent = text;
    };
    const percent = (value) => `${(value * 100).toLocaleString(undefined, { maximumFractionDigits: 0 })}%`;
    const advantage = odds.averages.advantages - odds.averages.threats;
    line("advantage", advantage.toLocaleString(undefined, { maximumFractionDigits: 1, signDisplay: "exceptZero" }));
    // a triumph needs a proficiency die, a despair a challenge die
    line("triumph", percent(odds.criticalSuccessProbability), pool.proficiency > 0 || pool.triumph > 0);
    line("despair", percent(odds.criticalFailureProbability), pool.challenge > 0 || pool.despair > 0);
  }

  /**
   * Add the results of the dice simulation
   * @private
   */
  async _updateSimulationPreview(pool = this.dicePool) {
    // Loading MonteCarlo lazily makes this method async, so a fast sequence of pool edits can now
    // have several previews in flight at once. Stamp each one and let only the newest paint,
    // otherwise a slower earlier run could overwrite the current odds with stale ones.
    const seq = (this._simSeq = (this._simSeq ?? 0) + 1);
    try {
      const MonteCarlo = await loadMonteCarlo();
      if (seq !== this._simSeq) return;

      const simPool = new MonteCarlo({
        dicePool: {
          abilityDice: pool.ability,
          difficultyDice: pool.difficulty,
          proficiencyDice: pool.proficiency,
          challengeDice: pool.challenge,
          boostDice: pool.boost,
          // The odds must model the dice that will actually be rolled: with "Apply remove setback
          // mods" on, removals cancel setback dice in renderDiceExpression, so simulating the raw
          // count reported odds worse than the roll the player was about to make.
          // The library spells this key with a capital B; `setbackDice` is silently ignored, which
          // left setback dice out of the odds entirely.
          setBackDice: pool.resolveSetback().setback,
        },
        iterations: game.settings.get("starwarsffg", "rollSimulation"),
        runSimulate: false,
        modifiers: {
          automaticSuccesses: pool.success,
          automaticFailures: pool.failure,
          automaticAdvantages: pool.advantage,
          automaticThreats: pool.threat,
          automaticTriumphs: pool.triumph,
          automaticDespairs: pool.despair,
        },
      });
      const simResults = simPool.simulate();
      if (seq !== this._simSeq) return;

      this._paintOdds(simResults, pool);

      let newClass = "";
      if (simResults.successProbability < .25) {
        newClass = "unlikely";
      } else if (simResults.successProbability > .75) {
        newClass = "likely";
      }

      $("#success_chance").text(
        `${(simResults.successProbability * 100).toLocaleString(undefined, {maximumFractionDigits: 0})}%`
      ).removeClass("likely unlikely").addClass(newClass);
    } catch (e) {

    }
  }
}
