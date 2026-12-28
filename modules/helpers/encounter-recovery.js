/**
 * Encounter recovery: what a character may do once per encounter, and the end-of-encounter card.
 *
 * The rules give each character one strain recovery check at the end of an encounter (a Simple (-)
 * Cool or Discipline check), and each patient one Medicine check per encounter. Foundry has no
 * encounter beyond a Combat, so the system keeps a world counter (`recoveryEncounter`). It moves on
 * when a combat that was actually fought is deleted - the moment the system's encounter-length
 * statuses expire too (see status-effects.js) - or when the GM ends a narrative encounter by hand:
 * the Character Pilot's End Encounter button, the destiny tracker's End Encounter entry, or
 * `game.ffg.EncounterRecovery.endEncounter()`. The counter also ends the once-per-encounter talents'
 * period (helpers/talent-uses.js), and the end of an encounter gives Flyn's Echo back
 * (helpers/flyns-echo.js).
 *
 * An actor remembers the counter value it last recovered strain under, and was last treated under
 * (`flags.starwarsffg.recovery.strain` / `.medicine`). While that still equals the counter, it has
 * had its check. The flag is written as soon as the check is rolled, together with its result, so
 * rolling again and keeping the better result is not possible. A GM can always allow another check:
 * their dialogs ask instead of refusing.
 *
 * When an encounter ends, the active GM posts a card listing the player characters from it who have
 * strain to recover, each with a Recover Strain button for its owner. The rows follow the actors
 * (strain, and whether the check has been made) on every client, without the card being updated.
 */
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML, loc } from "./html.js";
import { strainTrack } from "./status-effects.js";
import FlynsEcho from "./flyns-echo.js";

const SETTING = "enableEncounterRecovery";
const MEDICINE_SETTING = "enableMedicine";
const COUNTER = "recoveryEncounter";
const FLAG = "recovery";
const CARD_FLAG = "recoveryCard";
const ROW = ".ffg-recovery-row";
const BUTTON = ".ffg-recovery-roll";

/** The Recover Strain action the card's buttons run; handed in at registration (see register). */
let recoverStrain = null;

export default class EncounterRecovery {
  /** Strain recovery once per encounter, and the end-of-encounter card. */
  static get enabled() {
    return game.settings.get("starwarsffg", SETTING);
  }

  /** Whether the counter is kept at all: the strain limit and Medicine's per-patient limit both read it. */
  static get tracked() {
    return this.enabled || game.settings.get("starwarsffg", MEDICINE_SETTING);
  }

  /**
   * Whether ending a narrative encounter by hand does anything: the counter (recovery, Medicine,
   * once-per-encounter talents) or Flyn's Echo. Gates the End Encounter buttons.
   */
  static get endable() {
    return this.tracked || game.settings.get("starwarsffg", "enableTalentUses") || FlynsEcho.enabled;
  }

  /** @returns {number} the encounter now running (or just ended, until the next one ends) */
  static get current() {
    return Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", COUNTER))) || 1);
  }

  /**
   * @param {?Actor} actor
   * @param {"strain"|"medicine"} kind
   * @returns {boolean} whether the actor has already had this kind of check this encounter. Always
   *   false while the matching limit is switched off.
   */
  static used(actor, kind) {
    if (!actor) return false;
    if (kind === "strain" && !this.enabled) return false;
    if (kind === "medicine" && !game.settings.get("starwarsffg", MEDICINE_SETTING)) return false;
    const recorded = actor.getFlag?.("starwarsffg", FLAG)?.[kind];
    return recorded !== undefined && recorded !== null && Number(recorded) === this.current;
  }

  /**
   * The update that records the check against the current encounter, to go out with its result.
   * @param {"strain"|"medicine"} kind
   * @returns {object} empty when nothing is being tracked
   */
  static markUpdate(kind) {
    if (!this.tracked) return {};
    return { [`flags.starwarsffg.${FLAG}.${kind}`]: this.current };
  }

  /**
   * May this check go ahead? Refuses a player whose character has had it this encounter; asks a GM
   * whether to allow another.
   * @param {Actor} actor
   * @param {"strain"|"medicine"} kind
   * @returns {Promise<boolean>}
   */
  static async allow(actor, kind) {
    if (!this.used(actor, kind)) return true;
    const key = kind === "strain" ? "Strain" : "Medicine";
    const text = game.i18n.format(`SWFFG.EncounterRecovery.Already.${key}`, { name: actor.name });
    if (!game.user.isGM) {
      ui.notifications.warn(`${text} ${game.i18n.localize("SWFFG.EncounterRecovery.AskGM")}`);
      return false;
    }
    const confirmed = await DialogV2.confirm({
      window: { title: game.i18n.localize(`SWFFG.EncounterRecovery.Override.${key}`) },
      content: `<p>${escapeHTML(text)}</p><p>${loc("SWFFG.EncounterRecovery.Override.Hint")}</p>`,
      classes: ["dialog", "starwarsffg"],
      rejectClose: false,
    });
    return confirmed === true;
  }

  /* -------------------------------------------- */
  /*  Ending an encounter                         */
  /* -------------------------------------------- */

  /**
   * End the encounter: move the counter on, give Flyn's Echo back, then post the card for the
   * characters with strain. GM only.
   * @param {object} [options]
   * @param {?Combat} [options.combat]   the combat that just ended; its combatants are the ones listed.
   *   Without one (a narrative encounter) the player characters on the viewed scene, and every
   *   player's own character, are.
   * @param {boolean} [options.confirm]  ask first (the Pilot's button)
   */
  static async endEncounter({ combat = null, confirm = false } = {}) {
    if (!game.user.isGM) return;
    if (confirm) {
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("SWFFG.EncounterRecovery.End.Title") },
        content: `<p>${loc("SWFFG.EncounterRecovery.End.Confirm")}</p>`,
        classes: ["dialog", "starwarsffg"],
        rejectClose: false,
      });
      if (confirmed !== true) return;
    }
    // moved on even with recovery and Medicine off: once-per-encounter talents count by it too
    await game.settings.set("starwarsffg", COUNTER, this.current + 1);
    try {
      await FlynsEcho.refresh();
    } catch (err) {
      CONFIG.logger?.warn?.("Refreshing Flyn's Echo failed", err);
    }
    // Iron Soul: a lightly laden character heals all strain at the end of each encounter (helpers/talent-reactions.js)
    try {
      const { default: TalentReactions } = await import("./talent-reactions.js");
      await TalentReactions.ironSoul(this._strainedCharacters(combat));
      // Bio-Support Dispenser (helpers/gear-rules.js)
      const { default: GearRules } = await import("./gear-rules.js");
      await GearRules.encounterEnd(this._strainedCharacters(combat));
    } catch (err) {
      CONFIG.logger?.warn?.("Iron Soul failed", err);
    }
    if (!this.enabled) {
      if (!combat) ui.notifications.info(game.i18n.localize("SWFFG.EncounterRecovery.End.Done"));
      return;
    }

    const actors = this._strainedCharacters(combat);
    if (!actors.length) {
      if (!combat) ui.notifications.info(game.i18n.localize("SWFFG.EncounterRecovery.End.NobodyStrained"));
      return;
    }
    await this._postCard(actors);
  }

  /** Player characters from the encounter who have strain to recover. */
  static _strainedCharacters(combat) {
    const actors = new Map();
    const consider = (actor) => {
      if (!actor || actor.type !== "character" || !actor.hasPlayerOwner || actors.has(actor.uuid)) return;
      if (strainTrack(actor, false) !== "strain") return;
      if (!(Number(actor.system?.stats?.strain?.value) > 0)) return;
      // Booster Blue: none at the end of an encounter for the session (helpers/substances.js)
      if (actor.effects.some((effect) => !effect.disabled && effect.flags?.starwarsffg?.noStrainRecovery)) return;
      actors.set(actor.uuid, actor);
    };
    if (combat) {
      for (const combatant of combat.combatants ?? []) consider(combatant.actor);
    } else {
      for (const token of canvas?.scene?.tokens ?? []) {
        if (!token.hidden) consider(token.actor);
      }
      for (const user of game.users) {
        if (!user.isGM) consider(user.character);
      }
    }
    return [...actors.values()].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
  }

  static async _postCard(actors) {
    const encounter = this.current;
    const rows = actors
      .map(
        (actor) => `
        <li class="ffg-recovery-row" data-actor-uuid="${escapeHTML(actor.uuid)}">
          <img src="${escapeHTML(actor.img ?? "icons/svg/mystery-man.svg")}" alt="" />
          <span class="ffg-recovery-name">${escapeHTML(actor.name)}</span>
          <span class="ffg-recovery-state"></span>
          <button type="button" class="ffg-recovery-roll" data-actor-uuid="${escapeHTML(actor.uuid)}"><i class="fa-solid fa-spa"></i> ${loc("SWFFG.StrainRecovery.Button")}</button>
        </li>`
      )
      .join("");
    // The title is not an <h3>: Chat Portrait takes an h3 plus an <img> for an item card and
    // moves the first image (the top row's portrait) into the heading.
    await ChatMessage.create({
      speaker: { alias: game.i18n.localize("SWFFG.EncounterRecovery.Card.Speaker") },
      content: `
        <div class="ffg-recovery-card" data-encounter="${encounter}">
          <div class="ffg-recovery-title" role="heading" aria-level="3"><i class="fa-solid fa-flag-checkered"></i> ${loc("SWFFG.EncounterRecovery.Card.Title")}</div>
          <p>${loc("SWFFG.EncounterRecovery.Card.Hint")}</p>
          <ul>${rows}</ul>
        </div>`,
      flags: { starwarsffg: { [CARD_FLAG]: { encounter, actors: actors.map((actor) => actor.uuid) } } },
    });
  }

  /* -------------------------------------------- */
  /*  The card                                    */
  /* -------------------------------------------- */

  /**
   * Paint a card's rows for this client. Called from the chat render hook.
   * @param {ChatMessage} message
   * @param {HTMLElement|jQuery} html
   */
  static bindCard(message, html) {
    if (!message?.flags?.starwarsffg?.[CARD_FLAG]) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    for (const row of root?.querySelectorAll?.(ROW) ?? []) this._paintRow(row);
  }

  /** One row: the actor's strain, and either its button or why there is none. */
  static _paintRow(row) {
    const card = row.closest(".ffg-recovery-card");
    const encounter = Number(card?.dataset.encounter);
    const state = row.querySelector(".ffg-recovery-state");
    const button = row.querySelector(BUTTON);
    let actor = null;
    try {
      actor = fromUuidSync(row.dataset.actorUuid);
    } catch (err) {
      actor = null;
    }
    const strain = actor?.system?.stats?.strain;
    const value = Number(strain?.value) || 0;
    const done = !!actor && Number(actor.getFlag("starwarsffg", FLAG)?.strain) === encounter;
    let status = "";
    let usable = false;
    if (!actor || !strain) status = "";
    else if (done) status = game.i18n.localize("SWFFG.EncounterRecovery.Card.Recovered");
    else if (value <= 0) status = game.i18n.localize("SWFFG.EncounterRecovery.Card.NoStrain");
    // a later encounter has ended since: its own card carries the check now
    else if (encounter !== this.current) status = game.i18n.localize("SWFFG.EncounterRecovery.Card.Expired");
    else usable = game.user.isGM || actor.isOwner;

    if (state) {
      const track = strain ? game.i18n.format("SWFFG.EncounterRecovery.Card.Strain", { value, max: Number(strain.max) || 0 }) : "";
      state.textContent = [track, status].filter(Boolean).join(" · ");
    }
    row.classList.toggle("done", done);
    if (button) button.hidden = !usable;
  }

  /** Repaint every rendered row for an actor (or every row), wherever the card is shown. */
  static _repaint(actor = null) {
    const selector = actor ? `${ROW}[data-actor-uuid="${CSS.escape(actor.uuid)}"]` : ROW;
    for (const row of document.querySelectorAll(selector)) this._paintRow(row);
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  static registerSettings() {
    game.settings.register("starwarsffg", COUNTER, {
      scope: "world",
      config: false,
      type: Number,
      default: 1,
      // the cards from earlier encounters lose their buttons
      onChange: () => this._repaint(),
    });
  }

  /**
   * Hooks and the card's click handling. Call once at ready.
   * @param {object} options
   * @param {(actor: Actor) => any} options.onRecover  what a card's Recover Strain button does
   */
  static register({ onRecover } = {}) {
    recoverStrain = onRecover ?? null;

    Hooks.on("deleteCombat", (combat) => {
      if (!game.users.activeGM?.isSelf) return;
      // a combat that never started was not an encounter
      if (!(combat?.started || Number(combat?.round) > 0)) return;
      this.endEncounter({ combat }).catch((err) => CONFIG.logger?.warn?.("Ending the encounter failed", err));
    });

    Hooks.on("updateActor", (actor, changes) => {
      const strainChanged = foundry.utils.hasProperty(changes, "system.stats.strain");
      const flagChanged = foundry.utils.hasProperty(changes, `flags.starwarsffg.${FLAG}`);
      if (strainChanged || flagChanged) this._repaint(actor);
    });

    // One capture-phase listener for the whole page, as attack-card-buttons.js does: it runs before
    // anything bound on the card, whatever state this copy of the card is in.
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(BUTTON) : null;
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      let actor = null;
      try {
        actor = fromUuidSync(button.dataset.actorUuid);
      } catch (err) {
        actor = null;
      }
      if (!actor) return ui.notifications.warn(game.i18n.localize("SWFFG.EncounterRecovery.Card.Missing"));
      if (!actor.isOwner) return ui.notifications.warn(game.i18n.format("SWFFG.EncounterRecovery.Card.NotOwner", { name: actor.name }));
      recoverStrain?.(actor);
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
