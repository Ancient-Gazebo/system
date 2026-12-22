import {DicePoolFFG, RollFFG} from "./dice-pool-ffg.js";
import PopoutEditor from "./popout-editor.js";

import { GuardedDialogV2 as DialogV2 } from "./helpers/dialog-helpers.js";
import DiceHelpers from "./helpers/dice-helpers.js";
import { getGroupSkillRank, isVehicleGroup } from "./helpers/minions.js";
import { slotRestriction } from "./helpers/crit-automation.js";
import TalentAutomation from "./helpers/talent-automation.js";
import TalentReactions from "./helpers/talent-reactions.js";
import { strainTrack } from "./helpers/status-effects.js";
import { applyToTargetActor } from "./helpers/gm-bridge.js";

/**
 * Extend the base Combat entity.
 * @extends {Combat}
 * Note: slot claiming is in the following format:
 * {
 *   <round>: {
 *     <turnCombatantId>:<claimantCombatantId>,
 *   }
 * }
 *
 * for example, if we had two combatants:
 * combatant "hello" - ID 111
 * combatant "world" - ID 222
 * and "hello" claimed "world's" slot for round one, the structure would look like this:
 * {
 *   1: {
 *     222: 111,
 *   }
 * }
 * and the UI would show "hello" as the sole claimant for this round (the other slot would say "claim this slot")
 */
export class CombatFFG extends Combat {
  /**
   * Adds a generic slot to the combat (via a flag)
   * @param round - INT - the round to add the slot to
   * @param disposition - INT - the disposition of the slot
   * @param initiative - FLOAT - the initiative value of the slot
   * @returns {Promise<void>}
   */
  async addExtraSlot(round, disposition, initiative) {
    const data = {
      name: "__GENERIC_SLOT__",
      disposition: disposition,
      combatantId: foundry.utils.randomID(),
      hidden: false,
      visible: true,
      initiative: initiative,
      // Created with its side already set. These flags used to be added by two setFlag calls after
      // the slot existed, so for two round trips every new slot had no disposition: each tracker
      // pass meanwhile logged "caught disposition issue" and the carousel drew the slot as neutral.
      // (Un-namespaced flag keys were sent as well; V14 turns those into empty objects.)
      flags: {
        starwarsffg: {fake: true, disposition},
      },
    };

    return (await this.createEmbeddedDocuments("Combatant", [data]))[0].id;
  }

  /**
   * Adds a slot to the combat with a specific combatant ID
   * @param disposition - disposition to create the combatant with
   * @param initiative - initiative to create the combatant with
   * @param actorId - the ID of the existing actor to assign to the combatant
   * @param tokenId - the ID of the existing token to assign to the combatant
   * @param sceneId - the ID of the existing scene to assign to the combatant
   * @param claimantName - the name of the claimant to assign to the combatant
   * @returns {Promise<void>}
   */
  async addIDedExtraSlot(disposition, initiative, actorId, tokenId, sceneId, claimantName) {
    const data = {
      name: claimantName,
      disposition: disposition,
      actorId: actorId,
      tokenId: tokenId,
      sceneId: sceneId,
      hidden: false,
      visible: true,
      initiative: initiative,
    };

    const createdSlotId = (await this.createEmbeddedDocuments("Combatant", [data]))[0].id;
    return createdSlotId;
  }

  /**
   * Give an existing combatant an additional activation for the rest of this encounter.
   *
   * Slots in this tracker are anonymous per-disposition: a side gets exactly as many slots as it has
   * combatants, and prepareDerivedData() hands each slot the next-highest initiative out of that
   * side's pool. So an extra turn is just a second Combatant document bound to the same token - it
   * contributes one more slot to the side, and because it carries the real actor/token/scene ids it
   * rolls its own initiative off the actor's stats exactly like any other slot.
   *
   * Deliberately NOT recorded on the actor: extra turns are per-encounter, so they live and die with
   * these Combatant documents. Core's TokenDocument.deleteCombatants() deletes every combatant
   * matching the token, so toggling the token out of combat clears all of its turns at once.
   *
   * @param combatantId - STRING - the combatant to grant another turn to
   * @returns {Promise<string|undefined>} - the id of the created slot, when one was created
   */
  async addExtraTurn(combatantId) {
    const source = this.combatants.get(combatantId);
    if (!source) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Initiative.NoCombatant"));
      return;
    }
    // A generic slot (the "Add Slot" button) has no actor behind it, so there is nothing to roll
    // initiative from and nothing to duplicate - the GM wants another generic slot in that case.
    if (!source.actorId || !source.tokenId) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Combats.Slots.ExtraTurn.NoActor"));
      return;
    }

    const data = {
      // No `name`: Combatant#name falls back to the token's name, which is how the combatant this
      // was cloned from behaves. Stamping a name here would freeze it if the token is renamed.
      actorId: source.actorId,
      tokenId: source.tokenId,
      sceneId: source.sceneId,
      // mirror the source's visibility so an extra turn for a hidden combatant is hidden too
      hidden: source.hidden,
      // null rather than 0: an unrolled slot renders the initiative roll button (see the hasRolled
      // checks in prepareDerivedData), which is the point - every turn rolls its own initiative.
      initiative: null,
      flags: {starwarsffg: {extraTurn: true}},
    };

    this.debounceRender();
    const createdTurnId = (await this.createEmbeddedDocuments("Combatant", [data]))[0].id;
    this.setupTurns();
    game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
    ui.notifications.info(game.i18n.format("SWFFG.Combats.Slots.ExtraTurn.Added", {name: source.name}));
    return createdTurnId;
  }

  /**
   * Handler for clicking the "add extra slot" button. Creates a dialog to get the slot details,
   * then calls the function to create the slot
   * @returns {Promise<void>}
   */
  /**
   * Wire the "additional dice" +/- inputs in the initiative dialog.
   *
   * Left click increments, right click decrements. Mirrors the semantics of the
   * template's former inline script exactly: boost / setback / force clamp at 0,
   * while advantage / success / threat / failure / upgrades may go negative
   * (they subtract from the rolled result). The inputs carry no value attribute,
   * so they are also seeded to 0 here - DicePoolFFG.fromContainer reads these
   * values back when the roll is submitted.
   *
   * @param {HTMLElement} root - the dialog element
   */
  static _wireInitiativePoolInputs(root) {
    const scope = root?.querySelector(".addDicePool");
    if (!scope) return;
    const ALLOW_NEGATIVE = new Set(["advantage", "success", "threat", "failure", "upgrades"]);
    for (const type of ["boost", "setback", "force", "advantage", "success", "threat", "failure", "upgrades"]) {
      const input = scope.querySelector(`[name="${type}"]`);
      if (!input || input.dataset.ffgWired) continue;
      input.dataset.ffgWired = "1";
      if (!input.value) input.value = "0";
      input.addEventListener("click", (ev) => {
        ev.preventDefault();
        input.value = String((parseInt(input.value, 10) || 0) + 1);
      });
      input.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const current = parseInt(input.value, 10) || 0;
        if (current > 0 || ALLOW_NEGATIVE.has(type)) input.value = String(current - 1);
      });
    }
  }

  async addInitiativeSlot() {
    // ask the user which disposition and initiative they would like, so we can add a generic slot

    DialogV2.wait({
      window: { title: game.i18n.localize("SWFFG.Combats.Slots.Dialog.Title") },
      content: `
        <p>${game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Initiative")} :</p>
        <input type="number" id="initiative" name="initiative" value="0">
        <p>${game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Disposition")}:</p>
        <label><input type="radio" id="friendly" name="disposition" value="friendly">${game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Friendly")}</label>
        <label><input type="radio" id="neutral" name="disposition" value="neutral">${game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Neutral")}</label>
        <label><input type="radio" id="enemy" name="disposition" value="enemy">${game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Enemy")}</label>
      `,
      buttons: [
        {
          action: "submit",
          icon: "fas fa-check",
          label: game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Submit"),
          default: true,
          callback: async (event, button, dialog) => {
            // V1 passed the dialog's content element here; rebind so the
            // existing jQuery body below is unchanged.
            const obj = dialog.element;
            const jObj = $(obj);
            let disposition = undefined;
            if (jObj.find("#friendly")[0].checked) {
              disposition = CONST.TOKEN_DISPOSITIONS["FRIENDLY"];
            } else if (jObj.find("#neutral")[0].checked) {
              disposition = CONST.TOKEN_DISPOSITIONS["NEUTRAL"];
            } else if (jObj.find("#enemy")[0].checked) {
              disposition = CONST.TOKEN_DISPOSITIONS["HOSTILE"];
            }
            if (disposition === undefined) {
              ui.notifications.warn("You must select a disposition");
              return;
            }
            const initiative = jObj.find("#initiative")[0].value;
            if (initiative === "") {
              ui.notifications.warn("You must provide an initiative value");
              return;
            }
            this.debounceRender();
            await this.addExtraSlot(this.round, disposition, parseInt(initiative));
            this.setupTurns();
            game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
          },
        },
      ],
      rejectClose: false,
    });
  }

  debounceRender = foundry.utils.debounce(() => {
    if (ui.combat.viewed === this) {
      ui.combat.render();
    }
  }, 200);

  /**
   * Capture the turn pointer state prior to "slot surgery" (deleting and/or re-creating combatant
   * documents). Foundry core adjusts `turn` whenever combatants are deleted - advancing to the next
   * survivor when the currently-active document is removed - which is wrong for the generic-slot
   * tracker: the acting position in the initiative order should not move just because a slot was
   * removed or backfilled. Pair with _restoreTurnPosition().
   * @returns {{turn: number|null, combatantId: string|null}}
   */
  _captureTurnPosition() {
    return {
      turn: this.turn,
      combatantId: this.combatant?.id ?? null,
      // snapshot of the pre-surgery turn order (combatant ids). Used by _restoreTurnPosition to snap
      // to the nearest surviving neighbor when the acting slot itself is deleted, instead of reusing
      // a now-meaningless numeric index.
      order: this.turns?.map((t) => t.id) ?? [],
    };
  }

  /**
   * Restore the turn pointer after slot surgery. Resolution priority:
   *   1 - the previously-current combatant document, if it survived
   *   2 - an explicitly provided replacement slot (the slot re-created in place of a deleted
   *       current slot, carrying the same initiative)
   *   3 - the same numeric index, clamped to the new turn count
   * @param {{turn: number|null, combatantId: string|null}} prior - from _captureTurnPosition()
   * @param {string|null} replacementId - slot created to replace the deleted current slot, if any
   * @returns {Promise<void>}
   */
  async _restoreTurnPosition(prior, replacementId = null) {
    if (!this.started || prior?.turn === null || prior?.turn === undefined) return;
    let newTurn;
    if (prior.combatantId && this.turns.some((t) => t.id === prior.combatantId)) {
      // the acting combatant survived the surgery - follow it to its new index
      newTurn = this.turns.findIndex((t) => t.id === prior.combatantId);
    } else if (replacementId && this.turns.some((t) => t.id === replacementId)) {
      // an explicit replacement slot was created in place of the deleted acting slot
      newTurn = this.turns.findIndex((t) => t.id === replacementId);
    } else {
      // The acting combatant was deleted with no replacement. Snap to the nearest surviving
      // combatant from the pre-surgery order - walking forward from the old position first (the
      // "next" combatant, matching how core advances a turn when the current one is removed), then
      // backward. Reusing the raw numeric index here was the bug: after a slot is deleted and the
      // remaining combatants are re-sorted by initiative, prior.turn can land on an unrelated slot
      // on the other side of the tracker (e.g. a friendly claim slot), making the active turn
      // appear to jump far down the list.
      newTurn = -1;
      const order = prior.order ?? [];
      for (let i = prior.turn + 1; i < order.length; i++) {
        const idx = this.turns.findIndex((t) => t.id === order[i]);
        if (idx >= 0) { newTurn = idx; break; }
      }
      if (newTurn < 0) {
        for (let i = prior.turn - 1; i >= 0; i--) {
          const idx = this.turns.findIndex((t) => t.id === order[i]);
          if (idx >= 0) { newTurn = idx; break; }
        }
      }
      // nothing from the old order survived (should not happen) - clamp as a last resort
      if (newTurn < 0) newTurn = Math.min(prior.turn, Math.max(this.turns.length - 1, 0));
    }
    if (newTurn >= 0 && newTurn !== this.turn) {
      // turnEvents: false prevents this pointer correction from firing start/end-of-turn logic
      await this.update({ turn: newTurn }, { turnEvents: false });
    }
  }

  /** @override */
  async _getInitiativeRoll(combatant, formula) {
    const cData = foundry.utils.duplicate(combatant.actor.system);

    if (combatant.actor.type === "vehicle") {
      return new RollFFG("0");
    }

    const skillName = formula;
    if (formula === "Vigilance") {
      formula = _getInitiativeFormula(cData.skills.Vigilance, parseInt(cData.characteristics.Willpower.value));
    } else if (formula === "Cool") {
      formula = _getInitiativeFormula(cData.skills.Cool, parseInt(cData.characteristics.Presence.value));
    }

    // See rollInitiative() below: `data` is the payload the chat card and the ffgDiceMessage
    // hook consume, so it needs an item-like `name`. Copied, never stamped in place.
    const rollData = {
      ...(combatant.actor ? combatant.actor.getRollData() : {}),
      name: ["Vigilance", "Cool"].includes(skillName)
        ? game.i18n.localize(`SWFFG.SkillsName${skillName}`)
        : game.i18n.localize("SWFFG.InitiativeRoll"),
      type: "skill",
    };

    let roll = await new RollFFG(formula, rollData).roll();

    const total = roll.ffg.success + roll.ffg.advantage * 0.01;
    roll._result = total;
    roll._total = total;

    return roll;
  }

  /** @override */
  _getInitiativeFormula(combatant) {
    return CONFIG.Combat.initiative.formula || game.system.initiative;
  }

  /** @override */
  async rollInitiative(ids, { formula = null, updateTurn = true, messageOptions = {} } = {}) {
    let initiative = this;

    // Normalize `ids` to an array and bail out early if there is nothing to roll.
    // Core Foundry's rollNPC()/rollAll() pass an empty array once every eligible
    // combatant already has an initiative value (e.g. when the button is clicked a
    // second time). Without this guard, the lookup below dereferences `.tokenId`
    // on `undefined` and throws an uncaught TypeError, which also breaks the
    // combat-tracker control until a new combat is started.
    ids = typeof ids === "string" ? [ids] : (Array.isArray(ids) ? ids : []);
    if (!ids.length) {
      CONFIG.logger.debug("rollInitiative called with no combatants to roll; nothing to do.");
      ui.notifications?.info("No combatants remaining to roll initiative for.");
      return this;
    }

    let promise = new Promise(async function (resolve, reject) {
      const id = foundry.utils.randomID();

      let whosInitiative = initiative.combatant?.name;
      let dicePools = [];
      // Offered on every combatant whether or not the skill is flagged useForInitiative, so the
      // skills the rules reach for by default need no per-actor setup. Listed in the order the
      // radio buttons appear; anything flagged on the actor is offered ahead of these.
      const baselineSkills = ["Vigilance", "Cool", "Stealth"];
      const baselinePools = Object.fromEntries(baselineSkills.map((skill) => [skill, new DicePoolFFG({})]));
      // Null until a single combatant resolves to an actor, which is the only case where we know
      // which skills exist - see the push loop below.
      let actorSkills = null;
      let addDicePool = new DicePoolFFG({});
      // Rapid Reaction (helpers/talent-automation.js): offered only when one known character rolls
      let rapid = null;
      // tier D's initiative talents, for the one known character rolling
      let initiativeFields = "";
      let initiativeActor = null;

      const defaultInitiativeFormula = formula || initiative._getInitiativeFormula();
      if (Array.isArray(ids) && ids.length > 1) {
        whosInitiative = "Multiple Combatants";
      } else {
        // Make sure we are dealing with an array of ids
        ids = typeof ids === "string" ? [ids] : ids;
        const c = _resolveCombatantForRoll(initiative, ids[0]);
        if (!c?.actor) {
          // The id no longer resolves to a combatant with an actor (removed mid-roll, or its token
          // left the scene). This used to throw here, and a throw inside an async Promise executor
          // is never surfaced as a rejection - the dialog never opened and the caller's await hung
          // forever. Fall through to the generic baseline pools built below, which is exactly
          // what the multi-combatant branch above does.
          CONFIG.logger.warn(`Unable to resolve combatant '${ids[0]}' for initiative; falling back to default dice pools.`);
        } else {
          const data = _findActorForInitiative(c);
          // a vehicle with no crew member to roll for it: the user has already been told why
          if (!data) return resolve(initiative);
          whosInitiative = c.actor.name;

          actorSkills = data.skills;
          for (const skill of baselineSkills) {
            // A custom skill theme need not define all three, and _buildInitiativePool reads
            // .characteristic straight off the skill - so skip rather than throw in here, where
            // the error would never surface as a rejection of the promise being built.
            if (actorSkills[skill]) baselinePools[skill] = _buildInitiativePool(data, skill);
          }

          const initSkills = Object.keys(data.skills).filter((skill) => data.skills[skill].useForInitiative);

          initSkills.forEach((skill) => {
            if (dicePools.find((p) => p.name === skill)) return;

            const skillPool = _buildInitiativePool(data, skill);
            skillPool.label = data.skills[skill].label;
            skillPool.name = skill;
            dicePools.push(skillPool);
          });

          // talents that add to initiative: Eyes and Ears Everywhere's Streetwise, Rapid Reaction's strain
          const talents = TalentAutomation.initiative(c.actor, data.skills);
          for (const skill of talents.skills) {
            if (dicePools.find((p) => p.name === skill)) continue;
            const skillPool = _buildInitiativePool(data, skill);
            skillPool.label = data.skills[skill].label;
            skillPool.name = skill;
            dicePools.push(skillPool);
          }
          if (talents.rapidReaction > 0 && strainTrack(c.actor, true)) rapid = { uuid: c.actor.uuid, ranks: talents.rapidReaction };
          // Get The Drop / On The Lookout tick boxes (helpers/talent-reactions.js)
          initiativeFields = TalentReactions.initiativeFields(c.actor);
          initiativeActor = c.actor;
        }
      }

      for (const skill of baselineSkills) {
        if (dicePools.findIndex((p) => p.name === skill) >= 0) continue;
        // Once an actor is known, only offer what it actually has: picking a skill it lacks would
        // throw when the callback rebuilds the pool at roll time. With no actor resolved (multiple
        // combatants, or one that went away) offer all three, as the pool is rebuilt per combatant.
        if (actorSkills && !actorSkills[skill]) continue;
        baselinePools[skill].label = `SWFFG.SkillsName${skill}`;
        baselinePools[skill].name = skill;
        dicePools.push(baselinePools[skill]);
      }

      const diceSymbols = {
        advantage: await foundry.applications.ux.TextEditor.enrichHTML("[AD]"),
        success: await foundry.applications.ux.TextEditor.enrichHTML("[SU]"),
        threat: await foundry.applications.ux.TextEditor.enrichHTML("[TH]"),
        failure: await foundry.applications.ux.TextEditor.enrichHTML("[FA]"),
        upgrade: await foundry.applications.ux.TextEditor.enrichHTML("[PR]"),
        force: await foundry.applications.ux.TextEditor.enrichHTML("[FO]"),
      };

      const title = game.i18n.localize("SWFFG.InitiativeRoll") + (whosInitiative ? ` ${whosInitiative}...` : "...");
      let content = await foundry.applications.handlebars.renderTemplate("systems/starwarsffg/templates/dialogs/ffg-initiative.html", {
        id,
        dicePools,
        addDicePool,
        defaultInitiativeFormula,
        diceSymbols,
      });
      if (initiativeFields) content += initiativeFields;
      if (rapid) {
        content += `<div class="form-group ffg-rapid-reaction"><label>${foundry.utils.escapeHTML(game.i18n.format("SWFFG.TalentAutomation.RapidReaction.Label", { count: rapid.ranks }))}</label><input type="number" name="rapidReaction" value="0" min="0" max="${rapid.ranks}" step="1" style="flex:0 0 4em;" /></div>`;
      }

      DialogV2.wait({
        window: { title },
        content,
        // The dice-pool +/- inputs used to be wired by an inline <script> in
        // ffg-initiative.html. V1 Dialog injected content with jQuery, which
        // evaluated that script; the V2 pipeline assigns innerHTML, which per
        // spec never runs inline scripts. Wire them explicitly instead - this
        // is deterministic, unlike relying on script-node execution timing.
        render: (event, dialog) => CombatFFG._wireInitiativePoolInputs(dialog.element),
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.InitiativeRoll"),
            default: true,
            callback: async (event, button, dialog) => {
              const container = document.getElementById(id);
              const currentId = initiative.combatant?.id;

              // Scoped to this dialog's own pool selector (the radio group is namespaced per
              // dialog, so an attribute selector on a fixed name no longer matches). Falling back
              // to the default keeps a missing selection from throwing inside the promise executor,
              // where the error would never surface as a rejection and the caller's await would hang.
              const skillInput = container.querySelector('.pool-selector input[type="radio"]:checked');
              if (!skillInput) {
                CONFIG.logger.warn("No initiative skill was selected; falling back to the configured default.");
              }
              const baseFormulaType = skillInput?.value ?? defaultInitiativeFormula;
              // Localized name of the skill initiative is being rolled with. Used for the chat
              // flavor and, below, as the `name` of each roll's data payload.
              const initiativeSkillName = game.i18n.localize(`SWFFG.SkillsName${baseFormulaType.replace(/[: ]/g, "")}`);
              // Rapid Reaction: strain for successes, up to the talent's ranks
              const rapidStrain = rapid ? Math.clamp(Math.trunc(Number(dialog?.element?.querySelector?.("[name=rapidReaction]")?.value) || 0), 0, rapid.ranks) : 0;

              // Iterate over Combatants, performing an initiative roll for each
              const [updates, messages] = await ids.reduce(
                async (results, id, i) => {
                  let [updates, messages] = await results;
                  // Get Combatant data. See _resolveCombatantForRoll for the V14 deprecation handling
                  // (this loop is why a group roll used to produce one warning per combatant).
                  const c = _resolveCombatantForRoll(initiative, id);
                  // Skip combatants the current user can't roll for, but keep processing the rest
                  // of the batch. Returning the accumulator unchanged (as the success path does) is
                  // required: returning resolve()'s value here would feed `undefined` into the next
                  // iteration and throw a TypeError, aborting initiative for every later combatant.
                  // `!c.actor` is part of the same guard because everything below dereferences it
                  // (_findActorForInitiative reads c.actor.system first thing) - a combatant whose
                  // token or actor has gone away must be skipped, not thrown on.
                  if (!c || !c.actor || !c.isOwner) return results;

                  // Detemine Formula
                  const data = _findActorForInitiative(c);
                  // skipped (and already explained), like a combatant the user can't roll for
                  if (!data?.skills?.[baseFormulaType]) return results;
                  let pool = _buildInitiativePool(data, baseFormulaType);

                  const addPool = DicePoolFFG.fromContainer(container.querySelector(`.addDicePool`));
                  pool.success += +addPool.success;
                  pool.advantage += +addPool.advantage;
                  pool.failure += +addPool.failure;
                  pool.threat += +addPool.threat;
                  pool.boost += +addPool.boost;
                  pool.setback += +addPool.setback;
                  // += , not =: the skill's own Force dice (a "Force Boost" modifier on Vigilance,
                  // say) are part of the pool before the dialog's extras are folded in, and a bare
                  // assignment discarded them whenever the user left the Force counter at 0.
                  pool.force += +addPool.force;
                  pool.upgrade(addPool.upgrades)
                  const rapidHere = rapidStrain && c.actor.uuid === rapid.uuid ? rapidStrain : 0;
                  if (rapidHere) pool.success += rapidHere;
                  // Ready for Anything, Get The Drop, On The Lookout (helpers/talent-reactions.js)
                  const talentNotes = await TalentReactions.initiativeBefore(c.actor, pool, baseFormulaType, dialog?.element ?? null, initiative, initiativeActor).catch((err) => {
                    CONFIG.logger?.warn?.("Initiative talents failed", err);
                    return [];
                  });

                  // A RollFFG's `data` doubles as the "what was rolled" payload every downstream
                  // consumer reads: RollFFG#render puts it on the chat card, and the ffgDiceMessage
                  // hook hands it to modules (Automated Animations treats it as the item and looks
                  // up an autorec entry by `.name`). Every other roll path supplies something
                  // item-like with a name - DiceHelpers falls back to `{ name: <skill label>,
                  // type: "skill" }` when a skill is rolled without an item - but initiative passed
                  // the bare actor roll data, which has no `name`, so AA's lookup blew up on
                  // `undefined.includes(...)`. Copy rather than stamp in place: getRollData() can
                  // hand back the live actor.system, and render() also writes
                  // `additionalFlavorText` onto this object.
                  const rollData = { ...(c.actor ? c.actor.getRollData() : {}), name: initiativeSkillName, type: "skill" };
                  let roll = await new RollFFG(pool.renderDiceExpression(), rollData, { success: pool.success, advantage: pool.advantage, failure: pool.failure, threat: pool.threat, triumph: pool.triumph, despair: pool.despair, light: pool.light, dark: pool.dark }).roll();
                  // Ready for Anything (Improved): a triumph adds successes
                  const readyNote = TalentReactions.initiativeAfter(c.actor, roll, baseFormulaType);
                  if (readyNote) talentNotes.push(readyNote);
                  const total = roll.ffg.success + roll.ffg.advantage * 0.01;
                  roll._result = total;
                  roll._total = total;

                  // Roll initiative
                  updates.push({ _id: id, initiative: roll.total });

                  // Determine the roll mode. V14 replaced the legacy rollMode
                  // vocabulary with messageMode (public/gm/blind/self) applied via
                  // ChatMessage#applyMode; feature-detect so hidden combatants still
                  // roll privately on both V13 and V14, mapping any legacy
                  // caller-supplied rollMode.
                  const isV14 = game.release.generation >= 14;
                  const modeKey = isV14 ? "messageMode" : "rollMode";
                  // Token-less combatants have no token, and without a drawn canvas (the core
                  // "Disable Game Canvas" setting, or a scene not being viewed) canvas.scene is null -
                  // both used to throw here, inside the dialog callback, so the roll silently did
                  // nothing. Fall back to the combatant's own name and scene.
                  const hidden = c.token?.hidden || c.hidden;
                  const speakerName = c.token?.name ?? c.name;
                  let rollMode;
                  if (isV14) {
                    rollMode = messageOptions.messageMode
                      ?? (messageOptions.rollMode ? Roll._mapLegacyRollMode(messageOptions.rollMode) : game.settings.get("core", "messageMode"));
                    if (hidden && (rollMode === "public" || rollMode === "ic")) rollMode = "gm";
                  } else {
                    rollMode = messageOptions.rollMode || game.settings.get("core", "rollMode");
                    if (hidden && rollMode === "roll") rollMode = "gmroll";
                  }

                  // Construct chat message data
                  let messageData = foundry.utils.mergeObject(
                    {
                      speaker: {
                        scene: c.sceneId ?? canvas.scene?.id ?? null,
                        actor: c.actor ? c.actor.id : null,
                        token: c.tokenId ?? null,
                        alias: speakerName,
                      },
                      flavor: `${speakerName} ${game.i18n.localize("SWFFG.InitiativeRoll")} (${initiativeSkillName})` + (rapidHere ? ` ${game.i18n.format("SWFFG.TalentAutomation.RapidReaction.Flavor", { count: rapidHere })}` : "") + (talentNotes.length ? ` (${talentNotes.join(", ")})` : ""),
                      flags: { "core.initiativeRoll": true },
                    },
                    messageOptions
                  );
                  const chatData = await roll.toMessage(messageData, { create: false, [modeKey]: rollMode });
                  if (rapidHere) {
                    const track = strainTrack(c.actor, true);
                    await applyToTargetActor(c.actor, { type: "damage", path: `system.stats.${track}.value`, delta: rapidHere });
                  }

                  // Play 1 sound for the whole rolled set
                  if (i > 0) chatData.sound = null;
                  messages.push(chatData);

                  // Return the Roll and the chat data
                  return results;
                },
                [[], []]
              );
              if (!updates.length) {
                // Nothing was rolled (e.g. the user owned none of the selected combatants).
                // Resolve the outer promise so the caller's await doesn't hang.
                resolve(initiative);
                return;
              }

              // Update multiple combatants
              await initiative.updateEmbeddedDocuments("Combatant", updates);

              // Ensure the turn order remains with the same combatant if there was one active
              if (updateTurn && !!currentId) {
                await initiative.update({ turn: initiative.turns.findIndex((t) => t.id === currentId) });
              }

              // Refresh the custom tracker so freshly-rolled initiative values appear right away.
              // The slot-based tracker derives its displayed values in prepareDerivedData()/setupTurns(),
              // and unlike every other mutating method this one never re-rendered it. The only render
              // trigger above is the turn update, which is skipped before combat starts (no active
              // combatant -> currentId is undefined), so rolled initiative used to stay invisible until
              // "Begin Combat" forced a re-render. Rebuild turns, re-render locally (debounced), and tell
              // other clients to do the same.
              initiative.setupTurns();
              initiative.debounceRender();
              game.socket.emit("system.starwarsffg", { event: "trackerRender", combatId: initiative.id });

              // Create multiple chat messages
              await CONFIG.ChatMessage.documentClass.create(messages);

              resolve(initiative);
            },
          },
          {
            action: "two",
            icon: "fas fa-times",
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        ],
        rejectClose: false,
        // Cancelling or closing the dialog never resolved this promise, so anything awaiting
        // rollInitiative (the tracker's roll buttons, modules) waited forever. Resolving again after a
        // roll has already resolved it is a no-op.
      }).then(() => resolve(initiative), () => resolve(initiative));
    });

    return await promise;
  }

  /**
   * Given an original combatant's ID, look up claims for that slot
   * Note: this is a key lookup
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @returns {undefined|*}
   */
  getSlotClaims(round, slot_id) {
    const claims = this.getFlag('starwarsffg', 'combatClaims') || undefined;
    if (!claims) {
      return undefined;
    }
    return claims[round]?.[slot_id];
  }

  /**
   * Given a claimant's ID, look up the slot they've claimed
   * Note: This is a search-by-value
   * @param round - INT - the round
   * @param combatantId - STRING - the ID of the native combatant for this turn
   * @returns {string|undefined} - an array of
   */
  findSlotClaims(round, combatantId) {
    const claims = this.getFlag('starwarsffg', 'combatClaims') || undefined;
    if (!claims) {
      return undefined;
    }
    const roundClaims = claims[round];
    try {
      return Object.keys(roundClaims).find(key => roundClaims[key] === combatantId) || undefined;
    } catch (error) {
      // we get an exception if there have been no claims in the round yet
      return undefined;
    }
  }

  /**
   * gets any existing initiative claims for this round of a given combat
   * @param round - INT - the round
   * @returns {*|*[]} - a list of combatant IDs (NOT token IDs, NOT actor IDs)
   */
  getClaims(round) {
    const combatClaims = this.getFlag('starwarsffg', 'combatClaims');
    if (combatClaims) {
      return combatClaims[round] || [];
    }
    return [];
  }

  /**
   * Check if a given combatant has any claims in the current combat round
   * @param combatantId - STRING - the combatant ID (NOT token ID, NOT actor ID)
   * @returns {boolean|string} - false if no claims, otherwise the round of the claimant
   */
  hasClaims(combatantId) {
    const claims = this.getClaims(this.round);
    if (!claims) {
      return false;
    }
    if (Object.values(claims).includes(combatantId)) {
      return Object.keys(claims).find(key => claims[key] === combatantId);
    } else {
      return false;
    }
  }

  async handleCombatantRemoval(combatant, options, userId) {
    const claimedSlot = this.findSlotClaims(this.round, combatant.id);
    if (!combatant.combat.started) {
      // the combat hasn't started, remove the actual initiative slot. return here - falling
      // through would run doRemoval() on the already-deleted combatant and throw
      return await this.removeCombatantOnly(combatant.id);
    }

    let action = game.settings.get("starwarsffg", "removeCombatantAction")
    if (action === "prompt") {
      DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.CombatantRemoval.Title") },
        content: `<p>${game.i18n.localize("SWFFG.CombatantRemoval.Body")}</p>`,
        buttons: [
          {
            action: "one",
            label: game.i18n.localize("SWFFG.CombatantRemoval.CombatantOnly"),
            default: true,
            callback: async (event, button, dialog) => {
              await this.doRemoval(combatant, "combatant_only");
            },
          },
          {
            action: "two",
            label: game.i18n.localize("SWFFG.CombatantRemoval.LastSlot"),
            callback: async (event, button, dialog) => {
              await this.doRemoval(combatant, "last_slot");
            },
          },
          {
            action: "three",
            icon: "fas fa-times",
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        ],
        rejectClose: false,
      });
    } else {
      await this.doRemoval(combatant, action);
    }
  }

  async doRemoval(combatant, action) {
    switch (action) {
      case "combatant_only": {
        await this.removeCombatantOnly(combatant.id);
        break;
      }
      case "last_slot": {
        await this.removeLastSlot(combatant.id);
        break;
      }
    }
  }

  async handleCombatantAddition(combatant, context, options, combatantI) {
    // there may be cases when this is needed, but for now, we don't need to do anything
    // (leaving as a placeholder until we know for sure)
  }

  async removeCombatantOnly(combatantId) {
    CONFIG.logger.debug("Removing combatant from combat");
    const round = this.round;
    const combatant = this.combatants.get(combatantId);
    const disposition = combatant.disposition;
    const initiative = combatant.initiative;
    CONFIG.logger.debug(`Initial information: combatantId - ${combatantId}, combatantName - ${combatant.name}`);

    // Both lookups read the claim flags. The slot the combatant had claimed used to be read off the
    // tracker's rendered rows, so with the tracker not on screen it came back empty: that claim was
    // left pointing at a deleted combatant, and a claim someone else held on this combatant's own
    // slot was dropped instead of moving to the replacement slot.
    // the slot this combatant is sitting in, which may belong to someone else
    const originalCombatantId = this.findSlotClaims(round, combatantId);

    // record where the turn pointer is before core's delete handling moves it
    const priorTurn = this._captureTurnPosition();
    // who (if anyone) claimed the slot of the combatant being removed
    const claimedSlot = this.getSlotClaims(round, combatantId);
    // prevent constant re-rendering of the tracker
    this.debounceRender();
    if (originalCombatantId) {
      // release the slot the combatant had claimed
      CONFIG.logger.debug("The actor claimed a slot, un-claiming it");
      await this.unclaimSlot(round, originalCombatantId);
    }
    await this.unclaimSlot(round, combatantId);
    // now delete the toRemoveCombatantId slot
    await withoutRemovalHandler(() => this.combatants.get(combatantId).delete());
    // now create a new slot to replace it
    // NOTE: declared outside the block - it was previously `const` inside the `if`, which made the
    // re-claim below throw a ReferenceError whenever the replaced slot had a claim on it
    let replacementTurnId;
    if (combatant.combat.started) {
      CONFIG.logger.debug("Re-creating the slot with the same disposition and initiative");
      replacementTurnId = await this.addExtraSlot(round, disposition, initiative);
    }

    // if there was a claim on the slot replaced, add it back
    if (claimedSlot && claimedSlot !== combatantId && replacementTurnId) {
      CONFIG.logger.debug(`Since this slot was originally claimed by ${claimedSlot}, we are re-claiming it for them`);
      await this.claimSlot(round, replacementTurnId, claimedSlot);
    }
    // re-render the tracker / re-order the turns
    CONFIG.logger.debug("Re-rendering the tracker and emitting a socket event for other clients");
    // force re-checking slots before reordering
    this.prepareDerivedData();
    this.setupTurns();
    // core advances the turn pointer when the current document is deleted; since the slot was
    // re-created in place, put the pointer back where it was (bug: removal skipped a slot)
    await this._restoreTurnPosition(priorTurn, replacementTurnId);
    // emit a socket event
    game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
  }

  async removeLastSlot(combatantId) {
    CONFIG.logger.debug("Removing last slot of combat...");
    const round = this.round;

    /*
      Steps
        1 - Gather information about the actor being removed
        2 - Gather information about the last slot (of the same disposition)
        3 - Check if the results of steps 1 and 2 are the same or not. if they are different, proceed to step 4a. otherwise, go to 4b
        4a - Locate, record, and remove any claims on the slot of the actor being removed
        5 - Locate, record, and remove any claims on the last slot
        6 - Delete the actor being removed from the combat
        7 - Add a new slot with the last slot data (except Initiative, which is copied from the slot being removed)
        8 - Delete the last slot
        9 - Re-claim slots as needed
        4b - Delete the actor being removed; no further steps are needed
    */

    // Step 1 - Gather information about the actor being removed
    const removedCombatant = this.combatants.get(combatantId);
    let removedCombatantId = removedCombatant.id;
    const removedDisposition = removedCombatant.disposition;
    const removedInitiative = removedCombatant.initiative;

    // Step 2 - Gather information about the last slot (of the same disposition)
    let lowestInitiativeValue;
    let lastSlotId;
    for (const combatant of this.combatants) {
      if (combatant.disposition === removedDisposition) {
        // `=== undefined`, not a truthiness test: an initiative of 0 is a real (and now common)
        // value, and treating it as "not set yet" made a 0-initiative slot unselectable as the
        // last slot, so removal re-homed the wrong combatant.
        if (lowestInitiativeValue === undefined || combatant.initiative < lowestInitiativeValue) {
          lowestInitiativeValue = combatant.initiative;
          lastSlotId = combatant.id;
        }
      }
    }
    const lastSlotCombatant = this.combatants.get(lastSlotId);
    const lastSlotCombatantId = lastSlotId;
    const lastSlotActorId = lastSlotCombatant.actorId;
    const lastSlotSceneId = lastSlotCombatant.sceneId;
    const lastSlotTokenId = lastSlotCombatant.tokenId;
    const lastSlotName = lastSlotCombatant.name;
    let lastSlotActorClaimedRemovedCombatant;

    // record where the turn pointer is before core's delete handling moves it
    const priorTurn = this._captureTurnPosition();
    // prevent constant re-rendering of the tracker
    this.debounceRender();
    let removedCombatantReplacementId;
    // prevent an infinite loop as we delete actors
    await withoutRemovalHandler(async () => {
      // Step 3 - Check if the results of steps 1 and 2 are the same or not. if they are different, proceed to step 4a. otherwise, go to 4b
      if (removedCombatantId !== lastSlotCombatantId) {
        // Step 4a - Locate, record, and remove any claims on the slot of the actor being removed
        let removedClaimantId = this.getSlotClaims(round, removedCombatantId);
        // we should only reclaim the slot if the claimant is not the one being removed
        const removedClaimantIsRemovedCombatant = removedClaimantId === removedCombatantId;
        if (removedClaimantId) {
          lastSlotActorClaimedRemovedCombatant = lastSlotCombatantId === removedClaimantId;
          // revoke the claim on the removedCombatant slot
          await this.unclaimSlot(round, removedCombatantId);
        }

        // Step 5 - Locate, record, and remove any claims on the last slot
        const lastClaimantId = this.getSlotClaims(round, lastSlotCombatantId);
        const lastClaimantIsRemovedCombatant = lastClaimantId === removedCombatantId;
        if (lastClaimantId) {
          // revoke the claim on the removedCombatant slot
          await this.unclaimSlot(round, lastSlotCombatantId);
        }

        // Step 6 - Delete the actor being removed from the combat
        await this.combatants.get(removedCombatantId).delete();

        // Step 7 - Add a new slot with the last slot data (except Initiative, which is copied from the slot being removed)
        // A generic last slot has no actor or token to copy, so its replacement has to be generic
        // too: an actor-less "ID'd" slot carries no disposition at all and the tracker skipped it.
        removedCombatantReplacementId = lastSlotActorId
          ? await this.addIDedExtraSlot(
              removedDisposition,
              removedInitiative,
              lastSlotActorId,
              lastSlotTokenId,
              lastSlotSceneId,
              lastSlotName,
            )
          : await this.addExtraSlot(round, removedDisposition, removedInitiative);

        // Step 8 - Delete the last slot
        await this.combatants.get(lastSlotCombatantId).delete();

        // Step 9 - Re-claim slots as needed
        if (removedClaimantId && !removedClaimantIsRemovedCombatant) {
          if (lastSlotActorClaimedRemovedCombatant) {
            // the last actor had the removed slot claimed
            await this.claimSlot(round, removedCombatantReplacementId, removedCombatantReplacementId);
          } else {
            // a different actor had the removed slot claimed
            await this.claimSlot(round, removedCombatantReplacementId, removedClaimantId);
          }
        } else if (lastClaimantId && !lastClaimantIsRemovedCombatant) {
          // the last slot's claim moves to its replacement and keeps whoever made it; only a
          // self-claim follows the actor, who now sits in the replacement slot
          const claimantId = lastClaimantId === lastSlotCombatantId ? removedCombatantReplacementId : lastClaimantId;
          await this.claimSlot(round, removedCombatantReplacementId, claimantId);
        }
      } else {
        // Step 4b - Delete the actor being removed; no further steps are needed.
        // Release any claim on this slot first so we don't leave a dangling claim flag that points at
        // a slot which no longer exists.
        await this.unclaimSlot(round, removedCombatantId);
        await this.combatants.get(removedCombatantId).delete();
      }
    });
    // a turn index past the end of the now-shorter roster makes setupTurns() roll the round over,
    // which would leave this round's claims behind. Pull it back in range first;
    // _restoreTurnPosition below then settles it on the right combatant.
    if (this.combatants.size && priorTurn.turn >= this.combatants.size) {
      await this.update({ turn: this.combatants.size - 1 }, { turnEvents: false });
    }
    this.setupTurns();
    // core advances the turn pointer when the current document is deleted. If the pointer was on
    // the removed actor, follow it to the replacement slot (same initiative, same position); if it
    // was on the deleted last slot, the clamp inside _restoreTurnPosition keeps it at the end of
    // the (now shorter) order instead of jumping.
    const replacementFor = priorTurn.combatantId === removedCombatantId ? removedCombatantReplacementId : null;
    await this._restoreTurnPosition(priorTurn, replacementFor);
  }

  /**
   * Claim a slot for a given combatant
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @param combatantId - STRING - the combatant ID (NOT token ID, NOT actor ID)
   * @returns {Promise<void>}
   */
  async claimSlot(round, slot_id, combatantId) {
    if (!game.user.isGM) {
      const data = {
        combatId: this.id,
        round: round,
        slot: slot_id,
        combatantId: combatantId,
      }
      game.socket.emit("system.starwarsffg", {event: "combat", data: data});
      return;
    }
    const claims = {
      ...this.getFlag('starwarsffg', 'combatClaims')
    };
    if (!claims[round]) {
      claims[round] = {};
    }
    claims[round][slot_id] = combatantId;
    await this.setFlag('starwarsffg', 'combatClaims', claims);
  }

  /**
   * Claim a slot for the token the current user is acting with: the one token they have selected,
   * or the only token they own. Shared by the sidebar tracker and the combat carousel, so both
   * apply the same rules about which token may take which slot.
   * @param slotIndex - INT - index of the slot in this.turns
   * @param claimingToken - Token - claim for this token instead (the Character Pilot names the
   *   character it is open on, which need not be the token selected on the canvas)
   * @returns {Promise<void>}
   */
  async claimSlotWithToken(slotIndex, claimingToken = null) {
    const slot = this.turns[slotIndex];
    if (!slot) {
      return;
    }
    let token = claimingToken;
    if (!token) {
      const tokenCount = canvas.tokens.controlled.length;
      const ownedTokenCount = canvas.tokens.ownedTokens.length;
      // you must have a single token selected to claim a slot
      if (tokenCount !== 1 && ownedTokenCount !== 1) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Claim.OneToken"));
        return;
      }
      token = ownedTokenCount === 1 ? canvas.tokens.ownedTokens[0] : canvas.tokens.controlled[0];
    }
    // Match the combatant for THIS specific token first, only falling back to an actor-wide match.
    // A minion group (or any actor with multiple tokens in the encounter) has several combatants
    // sharing one actorId; the plain actor lookup returns whichever is first, so the claim - and the
    // turn marker that follows it (Token#_refreshTurnMarker matches combatant.tokenId) - would land
    // on the wrong token, making the marker appear to jump to a different/next token on claim.
    // A token granted extra turns has several combatants of its own (see CombatFFG#addExtraTurn), so
    // pick the one that has not claimed a slot yet this round. That keeps the claims map
    // one-claim-per-combatant, which findSlotClaims()/hasClaims() both assume - they search by value
    // and return the first hit, so pointing two slots at a single combatant id would leave a claim
    // dangling on removal and make the header portrait dim after only the first of the turns.
    const forToken = this.combatants.filter(i => i.tokenId === token.document.id);
    const candidates = forToken.length ? forToken : this.combatants.filter(i => i.actorId === token.actor.id);
    const combatant = candidates.find(i => !this.findSlotClaims(this.round, i.id)) ?? candidates[0];
    if (!combatant) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Claim.Combatant"));
      return;
    }
    // ensure combatant is permitted in this type of slot
    const combatantDisposition = combatant?.token?.disposition ?? combatant?.actor?.token?.disposition ?? token?.document?.disposition ?? 0;
    const slotDisposition = slot?.token?.disposition ?? slot?.actor?.token?.disposition ?? slot?.disposition ?? 0;
    if (slotDisposition !== combatantDisposition) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Claim.SlotType"));
      return;
    }
    // Slowed Down (a critical injury): this turn may only be taken in the side's last slot.
    const restricted = slotRestriction(this, slotIndex, combatant);
    if (restricted) {
      ui.notifications.warn(restricted);
      return;
    }
    await this.claimSlot(this.round, slot.id, combatant.id);
  }

  /**
   * Un-claim a slot for a given combatant
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @returns {Promise<void>}
   */
  async unclaimSlot(round, slot_id) {
    if (!game.user.isGM) {
      // only the GM can un-claim a slot; a player releases their own claim through releaseClaim()
      return;
    }
    await this.unsetFlag('starwarsffg', `combatClaims.${round}.${slot_id}`);
  }

  /**
   * Whether a user may release the claim on a slot: a GM any claim, a player only a claim held by a
   * combatant they own, i.e. a turn their own character took.
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @param user - User - whose permission to check (the current user by default)
   * @returns {boolean}
   */
  mayReleaseClaim(round, slot_id, user = game.user) {
    const claimantId = this.getSlotClaims(round, slot_id);
    if (claimantId === undefined || !user) return false;
    if (user.isGM) return true;
    const claimant = this.combatants.get(claimantId);
    if (!claimant) return false;
    return !!(claimant.actor?.testUserPermission(user, "OWNER") || claimant.testUserPermission(user, "OWNER"));
  }

  /**
   * Un-claim a slot for the current user, from the tracker's or the carousel's menu or the Character
   * Pilot. A GM un-claims directly; a player may release only their own claim (see mayReleaseClaim),
   * and the active GM writes it, since players cannot update the encounter.
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @param round - INT - the round (the current one by default)
   * @returns {Promise<boolean>} whether the claim was released
   */
  async releaseClaim(slot_id, round = this.round) {
    if (!this.mayReleaseClaim(round, slot_id)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Claim.NotYours"));
      return false;
    }
    if (game.user.isGM) {
      await this.unclaimSlot(round, slot_id);
      return true;
    }
    const gm = game.users.activeGM;
    if (!gm) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Claim.NeedsGM"));
      return false;
    }
    try {
      await gm.query(CombatFFG.RELEASE_CLAIM_QUERY, { combatId: this.id, round, slotId: slot_id }, { timeout: 15000 });
      return true;
    } catch (err) {
      CONFIG.logger.warn("The GM could not release the initiative slot claim", err);
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Claim.ReleaseFailed"));
      return false;
    }
  }

  /** Name of the query a player's releaseClaim() sends to the active GM. */
  static RELEASE_CLAIM_QUERY = "starwarsffg.releaseClaim";

  /**
   * Runs on the active GM: un-claim a slot for the player who asked, when the claim is theirs.
   * Registered as `CONFIG.queries[CombatFFG.RELEASE_CLAIM_QUERY]`; the query's `user` is the sender.
   * @param {{combatId: string, round: number, slotId: string}} data
   * @param {{user: User}} options
   * @returns {Promise<boolean>}
   */
  static async onReleaseClaimQuery({ combatId, round, slotId } = {}, { user } = {}) {
    const combat = game.combats.get(combatId);
    if (!combat) throw new Error(`No encounter ${combatId}`);
    if (!combat.mayReleaseClaim(round, slotId, user)) throw new Error(`${user?.name ?? "That user"} does not hold that slot`);
    await combat.unclaimSlot(round, slotId);
    return true;
  }

  /**
   * Used by the Combat Tracker to update the initiative of a single slot
   * @param el
   * @returns {Promise<void>}
   */
  async updateCombatant(el) {
    // `data-alt-id` is the id of the combatant that has CLAIMED this slot, so it is empty on an
    // unclaimed one -- which made this throw on the next line and do nothing visible. Fall back to
    // the row's own `data-combatant-id`, the slot's combatant, so a slot's initiative can be edited
    // before anyone claims it (e.g. straight after everyone has rolled, before combat starts).
    const row = el?.closest?.("[data-combatant-id]") ?? el;
    const slotId = row?.getAttribute?.("data-alt-id") || row?.getAttribute?.("data-combatant-id");
    const combatant = slotId ? this.combatants.get(slotId) : null;
    if (!combatant) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Initiative.NoCombatant"));
      return;
    }
    const currentInitiative = combatant.initiative;
    DialogV2.wait({
      window: { title: game.i18n.localize("SWFFG.Combats.Slots.Dialog.Title") },
      content: `
        <p>${game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Initiative")} :</p>
        <input type="number" id="initiative" name="initiative" value="${currentInitiative}">
      `,
      buttons: [
        {
          action: "submit",
          icon: "fas fa-check",
          label: game.i18n.localize("SWFFG.Combats.Slots.Dialog.Labels.Submit"),
          default: true,
          callback: async (event, button, dialog) => {
            // V1 passed the dialog's content element here; rebind so the
            // existing jQuery body below is unchanged.
            const obj = dialog.element;
            const jObj = $(obj);
            const initiative = +jObj.find("#initiative")[0].value;
            if (initiative === "") {
              ui.notifications.warn("You must provide an initiative value");
              return;
            }
            await combatant.update({initiative: initiative});
            game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
          },
        },
      ],
      rejectClose: false,
    });
  }

  async removeCombatant(el) {
    const round = this.round;
    // find the combatant being right-clicked
    const clickedCombatantId = el.getAttribute("data-alt-id");
    const clickedCombatantName = this.combatants.get(clickedCombatantId)?.name;
    CONFIG.logger.debug("Detected combatant removal on custom combat tracker, working...");
    CONFIG.logger.debug(`Right clicked original actor was ${clickedCombatantName} (${clickedCombatantId})`);
    // find the claimant on the slot being right-clicked
    const toRemoveCombatantId = this.getSlotClaims(round, clickedCombatantId);
    if (!toRemoveCombatantId) {
      return ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Remove.Slot"));
    }
    const toRemoveCombatantName = this.combatants.get(toRemoveCombatantId)?.name;
    CONFIG.logger.debug(`Actor actually being removed is ${toRemoveCombatantName} (${toRemoveCombatantId})`);
    // pull disposition and initiative from the actor being removed (so we can re-create the slot with those values)
    const disposition = CONST.TOKEN_DISPOSITIONS[el.getAttribute("data-disposition").replace('Enemy', 'Hostile').toUpperCase()];
    const initiative = this.combatants.get(toRemoveCombatantId).initiative;

    // see if there is a claim on the slot for the actor being removed (which may not have been the one right-clicked)
    const toRemoveClaimantId = this.getSlotClaims(round, toRemoveCombatantId);
    const toRemoveClaimantName = this.combatants.get(toRemoveClaimantId)?.name;
    // record where the turn pointer is before core's delete handling moves it
    const priorTurn = this._captureTurnPosition();
    // prevent constant re-rendering of the tracker
    this.debounceRender();
    if (toRemoveClaimantId) {
      CONFIG.logger.debug(`Located claim on actor's slot by ${toRemoveClaimantName} (${toRemoveClaimantId}), un-claiming it`);
      // if there is a claim on the slot being removed, un-claim it
      await this.unclaimSlot(round, toRemoveCombatantId);
    }

    // un-claim the slot we're removing the actor from
    CONFIG.logger.debug("Releasing the claim of the actor being removed");
    await this.unclaimSlot(round, clickedCombatantId);
    // now delete the toRemoveCombatantId slot
    CONFIG.logger.debug("Ok, actually removing the actor");
    await withoutRemovalHandler(() => this.combatants.get(toRemoveCombatantId).delete());
    // now create a new slot to replace it
    CONFIG.logger.debug("Re-creating the slot with the same disposition and initiative");
    const replacementTurnId = await this.addExtraSlot(round, disposition, initiative);

    // if there was a claim on the slot replaced, add it back
    if (toRemoveClaimantId && toRemoveClaimantId !== toRemoveCombatantId) {
      CONFIG.logger.debug(`Since this slot was originally claimed by ${toRemoveClaimantName}, we are re-claiming it for them`);
      await this.claimSlot(round, replacementTurnId, toRemoveClaimantId);
    }
    // re-render the tracker / re-order the turns
    CONFIG.logger.debug("Re-rendering the tracker and emitting a socket event for other clients");
    this.setupTurns();
    // core advances the turn pointer when the current document is deleted; since the slot was
    // re-created in place, put the pointer back where it was (bug: removal skipped a slot)
    await this._restoreTurnPosition(priorTurn, replacementTurnId);
    // emit a socket event
    game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
  }

  /**
   * Take one initiative slot out of the order, after asking. This is "Remove Initiative Slot" on both
   * the sidebar tracker's menu and the combat carousel's, so the two remove a slot the same way.
   *
   * The slot's own combatant is deleted and nothing replaces it, unlike removing a combatant (see
   * handleCombatantRemoval), which keeps the side's slot. That makes it the way to clear the generic
   * slots removed combatants leave behind, or a combatant whose token has gone. A claimed slot is
   * refused: the claim has to be released first.
   * @param slotId - STRING - the id of the slot's own combatant (an entry of this.turns), not of its claimant
   * @returns {Promise<boolean>} - whether the slot was removed
   */
  async removeInitiativeSlot(slotId) {
    const combatant = this.combatants.get(slotId);
    if (!combatant) {
      CONFIG.logger.warn("Unable to resolve the initiative slot to remove");
      return false;
    }

    // Refuse if another combatant has claimed this slot - the claim must be released first so we
    // don't silently strip someone's activation out from under them.
    const isClaimed = () => this.getSlotClaims(this.round, combatant.id) !== undefined;
    if (isClaimed()) {
      ui.notifications.warn("You must un-claim the slot before removing it");
      return false;
    }

    const fakeTurn = combatant.getFlag("starwarsffg", "fake") || false;
    const extraTurn = combatant.getFlag("starwarsffg", "extraTurn") || false;

    // An extra turn is one of several slots belonging to a token, so removing it takes an activation
    // away rather than removing anyone from the encounter - say so, or the prompt is alarming.
    let removalPrompt;
    if (extraTurn) {
      removalPrompt = `Remove this extra turn? ${combatant.name} will go back to acting once per round.`;
    } else if (fakeTurn) {
      removalPrompt = "Remove this extra initiative slot?";
    } else {
      removalPrompt = "Remove this initiative slot? Its combatant will be removed from the initiative order.";
    }

    const confirmed = await DialogV2.confirm({
      window: { title: "Remove Initiative Slot" },
      content: `<p>${removalPrompt}</p>`,
      no: { default: true },
      rejectClose: false,
    });
    // the dialog waits on the user, and the slot can be removed or claimed in the meantime
    if (!confirmed || !this.combatants.has(combatant.id)) {
      return false;
    }
    if (isClaimed()) {
      ui.notifications.warn("You must un-claim the slot before removing it");
      return false;
    }

    const round = this.round;
    // Capture the turn pointer before the delete so it can be corrected afterwards:
    //   - removing a slot that is NOT the active one leaves the active combatant in place
    //     (_restoreTurnPosition follows it by id).
    //   - removing the ACTIVE slot advances the pointer to the next slot in initiative order, exactly
    //     as if the turn had ended normally (_restoreTurnPosition's forward neighbor snap).
    const priorTurn = this._captureTurnPosition();

    // If this combatant had itself claimed another slot, release that claim so it doesn't dangle once
    // the combatant is gone.
    const claimedElsewhere = this.findSlotClaims(round, combatant.id);
    if (claimedElsewhere) {
      await this.unclaimSlot(round, claimedElsewhere);
    }

    // Delete exactly this slot. Suppress the preDeleteCombatant handler so the generic-slot removal
    // flow (which would re-create a replacement slot or open the removal prompt) doesn't fire - this
    // is an explicit, direct removal of the one slot that was picked.
    await withoutRemovalHandler(() => combatant.delete());

    await this._restoreTurnPosition(priorTurn);

    // refresh the tracker (locally + on other clients) so the slot change shows immediately
    this.setupTurns();
    this.debounceRender();
    game.socket.emit("system.starwarsffg", { event: "trackerRender", combatId: this.id });
    return true;
  }

  /** @override */
  async delete() {
    for (const combatant of this.combatants.contents) {
      await combatant.removeCombatEffects();
    }
    await super.delete();
  }

  /**
   * @override
   * NOTE: this is deliberately SYNCHRONOUS. Core calls prepareDerivedData() from prepareData()
   * without awaiting it, so an async implementation let several passes run concurrently, each
   * finishing whenever its own chain of awaits resolved and then overwriting `customTurns`. The
   * number of awaits used to depend on the initiative values themselves (one enrichHTML per symbol
   * icon), so a stale pass carrying a HIGHER initiative had a deeper await chain and reliably
   * landed AFTER the fresh pass that carried a lower one - the tracker kept showing the previous
   * roll's value (e.g. a blank roll still displaying 4 successes), most visibly when initiative was
   * re-rolled while a previous pass was still in flight. Dice symbols are now rendered through the
   * synchronous PopoutEditor.replaceDiceSymbols(), which emits identical markup to the registered
   * [SU]/[AD]/[TR] enrichers, so no pass can interleave with another.
   */
  prepareDerivedData() {
    super.prepareDerivedData();
    CONFIG.logger.debug("Preparing combat data for custom tracker!");

    const newInitiatives = {
      [CONST.TOKEN_DISPOSITIONS.FRIENDLY]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY).map(i => i.initiative),
      [CONST.TOKEN_DISPOSITIONS.NEUTRAL]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL).map(i => i.initiative),
      [CONST.TOKEN_DISPOSITIONS.SECRET]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.SECRET).map(i => i.initiative),
      [CONST.TOKEN_DISPOSITIONS.HOSTILE]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE).map(i => i.initiative),
    }

    // sort the initiatives
    newInitiatives[CONST.TOKEN_DISPOSITIONS.FRIENDLY].sort(sortInit);
    newInitiatives[CONST.TOKEN_DISPOSITIONS.NEUTRAL].sort(sortInit);
    newInitiatives[CONST.TOKEN_DISPOSITIONS.SECRET].sort(sortInit);
    newInitiatives[CONST.TOKEN_DISPOSITIONS.HOSTILE].sort(sortInit);

    // used to track how many slots have occurred per side - we care to mark slots as "unused" if they're past the number of alive combatants
    let turnTracker = {
      [CONST.TOKEN_DISPOSITIONS.FRIENDLY]: 0,
      [CONST.TOKEN_DISPOSITIONS.NEUTRAL]: 0,
      [CONST.TOKEN_DISPOSITIONS.SECRET]: 0,
      [CONST.TOKEN_DISPOSITIONS.HOSTILE]: 0,
    };

    if (!this.turns) {
      CONFIG.logger.debug("skipping due to lack of turns");
      return;
    }

    // rendered once per pass rather than once per icon
    const symbol = {
      successes: PopoutEditor.replaceDiceSymbols("[su]"),
      advantages: PopoutEditor.replaceDiceSymbols("[ad]"),
      triumphs: PopoutEditor.replaceDiceSymbols("[tr]"),
    };

    const turns = this.turns.map((turn, index) => {
      CONFIG.logger.debug(`Processing turn for ${turn?.name}`);
      turn.owner = turn?.isOwner || false;
      // combatant ID of the claimant of this slot, if it exists
      const claimantId = this.getSlotClaims(this.round, turn.id);
      // actor data of the claimant
      const claimant = claimantId ? (this.combatants.get(claimantId)) : undefined;
      // true if if there's a claim on the slot and combat has started
      const claimed = this.started ? claimantId !== undefined : true;
      // the normal actor for this slot. may or may not match the claimant
      const combatant = foundry.utils.deepClone(this.combatants.get(turn.id));
      if (!combatant) {
        CONFIG.logger.debug("No combatant found, skipping");
        return turn;
      }
      // track the disposition: the token, if it exists, then the actor, if it exists, then turn.defeated (which is where we stash extra slot initiative)
      const disposition = combatant.disposition;
      // can the user claim this slot?
      const canClaim = (disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY && !claimed) || game.user.isGM;

      // the highest possible initiative for this combatant
      let slotInitiative;
      try {
        slotInitiative = newInitiatives[disposition].pop();
      } catch (e) {
        CONFIG.logger.warn(`caught disposition issue: ${e}, skipping processing turn (this is normal when removing combatants)`);
        return turn;
      }

      let claim = {};
      let hasRolled = true;

      if (this.started && claimant) {
        // the slot is claimed
        CONFIG.logger.debug(`slot ${index} has been claimed by ${claimant.name}`);
        const hidden = this._getTokenHidden(claimant.tokenId);
        let defeated = claimant.isDefeated;

        const effects = new Set();
        // The legacy TokenDocument#effects icon array and #overlayEffect are NOT read
        // here. They were deprecated in V12 and removed in V14, and merely touching
        // them logs a compatibility warning on V13 (optional chaining does not help -
        // the getter still runs). Since V12 every token status is an ActiveEffect on
        // the token's actor, so the `claimant.actor.temporaryEffects` loop below is
        // the complete, forward-compatible source for these icons.

        if (claimant.actor) {
          if (claimant.isDefeated) {
            defeated = true;
          }
          for (const effect of claimant.actor.temporaryEffects) {
            // V14: ActiveEffect#icon was replaced by #img
            const effectImg = effect?.img ?? effect?.icon;
            if (effectImg) {
              effects.add(effectImg);
            }
          }
        }

        if (!hidden && turn.css) {
          turn.css = turn?.css?.replace('hidden', '');
        }

        if (claimant.initiative === null || claimant.initiative === undefined) {
          CONFIG.logger.debug("setting hasRolled to false (no initiative for claimant)");
          hasRolled = false;
        }

        claim = {
          id: claimant.id,
          combatantId: combatant.id,
          name: claimant.name,
          img: claimant.img ?? CONST.DEFAULT_TOKEN,
          owner: claimant.isOwner,
          defeated,
          hidden: hidden,
          canPing: claimant.sceneId === canvas.scene?.id && game.user.hasPermission("PING_CANVAS"),
          effects,
          initiative: claimant.initiative,
          claimantToken: claimant.token,
        };

        turn.hidden = hidden;
        // record the claimant on the (in-place mutated) turn object so the post-loop marker sweep
        // below lights the claimant's token for this slot
        turn.claimed = claimantId;
      } else {
        CONFIG.logger.debug(`slot ${index} is unclaimed`);
        // Clear any claim recorded on a previous pass. `turn` is the live this.turns[index] object,
        // so a stale `.claimed` left here would make _refreshTurnMarker() light the old claimant's
        // token (a second, lingering turn marker) once this slot is unclaimed or backfilled.
        turn.claimed = undefined;
        if (combatant) {
          turn.combatantId = combatant.id;

          if (combatant && Object.keys(combatant).includes("tokenId")) {
            combatant.hidden = this._getTokenHidden(combatant.tokenId);
          } else {
            combatant.hidden = false;
          }

          // sync the turn state to the token state
          turn.hidden = combatant.hidden;
          if (combatant.initiative === null || combatant.initiative === undefined) {
            hasRolled = false;
          }
        }
      }

      if (combatant.css === undefined || combatant.css === null) {
        combatant.css = "";
      }
      if (this.turn === index) {
        combatant.active = true;
        combatant.css += " active";
      } else {
        combatant.active = false;
        combatant.css = "";
      }

      let slotType;
      if (disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY) {
        slotType = 'Friendly';
      } else if (disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE) {
        slotType = 'Enemy';
      } else if (disposition === CONST.TOKEN_DISPOSITIONS.SECRET) {
        slotType = 'Secret';
      } else {
        slotType = 'Neutral';
      }

      // determine if we should mark the slot as unneeded
      const aliveCount = this._getCombatantStateCount(disposition);
      let unused = false;
      turnTracker[disposition]++;

      // we do not care about the defeated status since defeated units get their slot marked unused
      if (turn.css) {
        turn.css = turn.css.replace('defeated', '');
      }

      // extract the initiative information into icons for rendering on the combat tracker
      const initiativeImage = {
        "successes": "",
        "advantages": "",
        "triumphs": "",
      }
      // Number.isFinite, not a truthiness test: an initiative of exactly 0 (a roll with no net
      // successes, e.g. a lone ability die coming up blank) is a rolled result, not an unrolled slot.
      if (Number.isFinite(slotInitiative)) {
        const initiativeParts = slotInitiative.toFixed(2);
        const decimalPosition = initiativeParts.indexOf(".");
        const successes = parseInt(initiativeParts.substring(0, decimalPosition), 10);
        const triumphs = parseInt(initiativeParts.substring(decimalPosition + 1, decimalPosition + 2), 10);
        const advantages = parseInt(initiativeParts.substring(decimalPosition + 2, decimalPosition + 3), 10);

        initiativeImage['successes'] = symbol.successes.repeat(Math.max(successes, 0));
        initiativeImage['advantages'] = symbol.advantages.repeat(Math.max(advantages, 0));
        initiativeImage['triumphs'] = symbol.triumphs.repeat(Math.max(triumphs, 0));
      }

      return {
        ...turn,
        ...claim,
        slotType: slotType,
        initiative: slotInitiative,
        hasRolled: hasRolled,
        claimed,
        canClaim,
        activationId: slotInitiative ? slotInitiative.activationId : undefined,
        unused: unused,
        initiativeImage,
      }
    });

    // write to customTurns to avoid permanent changes
    this.customTurns = turns;

    // Refresh the turn marker on EVERY token on the canvas, not just the ones referenced by the
    // current turns list. Each token's _refreshTurnMarker() self-determines whether it should be
    // lit from game.combat's active combatant, so sweeping all tokens guarantees a marker left on a
    // token that has since dropped out of the acting position gets cleared. Previously the refresh
    // only touched the current slot's own token (or its claimant); when a slot was removed and
    // replaced by a generic slot - which carries no token - the previously-marked token was never
    // revisited, so its marker lingered while the new one lit up, producing two turn markers that
    // persisted for the rest of combat. Running this once after the loop (rather than mid-loop) also
    // ensures the active combatant's `.claimed` value is finalized before any marker is computed.
    if (canvas?.ready) {
      for (const token of canvas.tokens?.placeables ?? []) {
        token._refreshTurnMarker?.();
      }
    }
  }

  /**
   * Determine the hidden status of a token, since the state in the combat tracker seems to lag
   * @param tokenId
   * @returns {boolean}
   * @private
   */
  _getTokenHidden(tokenId) {
    let hidden = true;
    const scene = game.scenes.find(i => i.isView);
    if (!scene) {
      return false;
    }
    const token = scene.tokens.get(tokenId);
    if (token) {
      hidden = token.hidden;
    }
    CONFIG.logger.debug(`looked up hidden state for ${token?.name}/${tokenId} on scene ${scene.id}: ${hidden}`);
    return hidden;
  }

    /**
   * get the number of alive combatants on a given side, including any who have claimed a slot and died
   * essentially, the claimed and dead ones need to be included to get an accurate count to determine unused slots
   * @param disposition
   * @returns {number}
   * @private
   */
  _getCombatantStateCount(disposition) {
    const total =  this.combatants.filter(i => i.disposition === disposition);
    const defeated = this.combatants.filter(i => i.disposition === disposition && i.isDefeated);
    CONFIG.logger.debug(`getting combatant state count for ${disposition}`)
    CONFIG.logger.debug(`detected ${total.length} real slots, and ${defeated.length} defeated slots`);
    return total.length - defeated.length;
  }
}

function _getInitiativeFormula(skill, ability) {
  const dicePool = new DicePoolFFG({
    ability: ability,
    boost: parseInt(skill.boost),
    setback: parseInt(skill.setback),
    force: parseInt(skill.force),
  });
  dicePool.upgrade(parseInt(skill.rank));
  return dicePool.renderDiceExpression();
}

/**
 * Resolve the Combatant to roll initiative for, given a combatant id.
 *
 * Looks the id up in the tracker to get its token, then resolves the combatant that owns that token.
 *
 * V14 deprecated `Combat#getCombatantByToken` in favour of `#getCombatantsByToken`, which returns
 * EVERY combatant sharing the token rather than just the first. Both callers want a single
 * combatant, so take the head to preserve the previous behaviour. The check is on the presence of
 * the new method rather than a version number, so V13 (where only the old name exists) still
 * resolves - and reading the deprecated name at all logs a warning, so the new one has to be tried
 * first.
 *
 * @param {Combat} combat the combat to search
 * @param {string} combatantId the Combatant's _id
 * @returns {Combatant|undefined} undefined when the id is unknown or the combatant has no token
 */
function _resolveCombatantForRoll(combat, combatantId) {
  const combatant = combat.combatants.get(combatantId);
  const tokenId = combatant?.tokenId;
  // A combatant added without a token (an actor dropped into the tracker, a module's placeholder)
  // is still rollable through its actor; it used to resolve to nothing and silently not roll.
  if (!tokenId) return combatant?.actor ? combatant : undefined;
  return combat.getCombatantsByToken
    ? combat.getCombatantsByToken(tokenId)?.[0]
    : combat.getCombatantByToken(tokenId);
}

/**
 * Pick the crew member who rolls initiative for a vehicle.
 *
 * In order: whoever holds the Initiative crew role configured in the Crew settings; the built-in
 * "Pilot" role; then any crew role that uses the vehicle's handling - a piloting role, whatever the
 * world named it ("Driver / Pilot", "Space Pilot") - preferring the one whose skill suits the vehicle
 * (space or planetary). Only "Pilot" used to be checked, so a world with its own role names fell
 * through to the vehicle's own data, which has no skills, and initiative threw.
 * @param {Actor} vehicle
 * @returns {object|undefined} the crew entry
 */
function _findInitiativeCrew(vehicle) {
  const crew = (vehicle.getFlag("starwarsffg", "crew") ?? []).filter((m) => game.actors.get(m?.actor_id)?.system);
  if (!crew.length) return undefined;
  const byRole = (name) => (name ? crew.find((m) => m.role === name) : undefined);
  const direct = byRole(game.settings.get("starwarsffg", "initiativeCrewRole")?.role_name) ?? byRole("Pilot");
  if (direct) return direct;
  const roles = game.settings.get("starwarsffg", "arrayCrewRoles") ?? [];
  const roleOf = (m) => roles.find((r) => r.role_name === m.role);
  const piloting = crew.filter((m) => roleOf(m)?.use_handling);
  if (piloting.length < 2) return piloting[0];
  const suits = vehicle.system?.spaceShip ? /space/i : /planet|driv/i;
  return piloting.find((m) => suits.test(roleOf(m)?.role_skill ?? "") || suits.test(m.role)) ?? piloting[0];
}

function _findActorForInitiative(c) {
  let data = c.actor.system;
  CONFIG.logger.debug("Attempting to find initiative data for actor in combat");
  if (c.actor.type === "vehicle") {
    CONFIG.logger.debug("Actor is a vehicle, looking for initiative crew role.");
    const initiativeCrew = _findInitiativeCrew(c.actor);
    const realActor = initiativeCrew ? game.actors.get(initiativeCrew.actor_id) : undefined;
    if (!realActor?.system) {
      // a vehicle has no skills of its own, so without a crew member to roll for it there is
      // nothing to roll - say so rather than throw on the missing skills
      CONFIG.logger.warn(`No crew member can roll initiative for vehicle ${c.actor.name}`);
      ui.notifications.warn(game.i18n.format("SWFFG.Crew.Initiative.NoPilot", { vehicle: c.actor.name }));
      return null;
    }
    CONFIG.logger.debug(`Rolling initiative for ${c.actor.name} with crew member ${realActor.name}`);
    data = realActor.system;
    // Minion pilots of a vehicle minion group rank their group skills off the formation's
    // operational ships (see get_dice_pool). Layer the adjusted skills over the pilot's data
    // instead of copying it, so everything else still reads through to the live system.
    if (realActor.type === "minion" && isVehicleGroup(c.actor)) {
      const rank = getGroupSkillRank(c.actor.system.group.operational);
      const skills = Object.fromEntries(Object.entries(data.skills ?? {}).map(
        ([key, skill]) => [key, skill?.groupskill ? { ...skill, rank } : skill]
      ));
      data = Object.create(data, { skills: { value: skills, enumerable: true } });
    }
  }
  CONFIG.logger.debug("Finished checking");
  return data;
}

/**
 * Build the dice pool for an initiative check off a skill.
 *
 * Mirrors the field set DiceHelpers.rollSkill() reads, because every one of these is an Active
 * Effect target on the skill (see ActorFFG.SKILL_DICE_FIELDS): "Force Boost" writes
 * system.skills.<skill>.force, "Skill Setback" writes .setback, and so on. This used to read only
 * ability/boost/advantage/success, so a talent or status that granted anything else - a Force die
 * on Vigilance being the obvious one - was silently dropped when the check was rolled through the
 * combat tracker, while the same modifier applied normally when the skill was rolled from the
 * sheet.
 *
 * The difficulty-side fields (difficulty/decreaseDifficulty/upgradeDifficulty/downgradeDifficulty)
 * are deliberately excluded: an initiative check is uncontested, so there is no difficulty pool for
 * them to modify.
 */
function _buildInitiativePool(data, skill) {
  const skillData = data.skills[skill];
  return DiceHelpers.buildSkillPool({
    skill: skillData,
    characteristic: data.characteristics[skillData.characteristic],
    // applyDifficulty: false is what excludes the difficulty-side fields described above.
    applyDifficulty: false,
  });
}

export class CombatTrackerFFG extends foundry.applications.sidebar.tabs.CombatTracker {

  /** @inheritdoc */
  static PARTS = {
    header: {
      template: "systems/starwarsffg/templates/combat/ffg-combat-tracker-header.html",
    },
    tracker: {
      template: "systems/starwarsffg/templates/combat/ffg-combat-tracker-body.html",
    },
    footer: {
      template: "systems/starwarsffg/templates/combat/ffg-combat-tracker-footer.html",
    },
  };

  /** @override */
  async _onRender(context, options) {
    try {
      await super._onRender(context, options);
    } catch (error) {
      CONFIG.logger.debug(`Custom combat tracker caught semi-expected render error: ${error}`)
    }
    const claimElement = this.element.querySelector('a[data-claim-slot]');
    if (claimElement) {
      claimElement.addEventListener("click", this._claimInitiativeSlot.bind(this));
    }
  }

  /**
   * Initial JS handler for the "claim slot" button on the combat tracker
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _claimInitiativeSlot(event) {
    const slot = $(event.currentTarget).data('claim-slot');
    await this.viewed.claimSlotWithToken(slot);
  }

  /** @override */
  async _prepareContext(options) {
    const combat = this.viewed;
    if (!combat) {
      return await super._prepareContext(options);
    }

    // create a copy of the turn data, then set hidden to false so non-GMs can view all turns, then set the data back
    const tempData = foundry.utils.deepClone(this.viewed.turns);
    for (const turn of this.viewed.turns) {
      turn.hidden = false;
    }
    const data = await super._prepareContext(options);
    const turnData = {
      Friendly: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY),
      Enemy: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE),
      Neutral: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL),
      Secret: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.SECRET),
    };

    // update visibility state for each token
    for (const turn of turnData['Friendly']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    for (const turn of turnData['Enemy']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    for (const turn of turnData['Neutral']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    for (const turn of turnData['Secret']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    // the current custom turn (prepareDerivedData is synchronous - see the note on its override)
    this.viewed.prepareDerivedData();
    const currentTurn = this.viewed.customTurns[this.viewed.turn];
    // if the current user is an owner of the current turn (true is claimed, or they're a GM)
    const customControl = currentTurn ? currentTurn.owner : false;

    return {
      ...data,
      hasCombat: this.viewed?.started,
      round: this.viewed?.round,
      custom_turns: this.viewed.customTurns,
      customControl: customControl,
      turnData,
    };
  }

  /**
   * get the total number of slots for a given disposition, including any extra slots
   * @param combat
   * @param disposition
   * @returns {number}
   * @private
   */
  _getDispositionSlotCount(combat, disposition) {
    return combat.combatants.filter(i => i.disposition === disposition).length;
  }

  /**
   * Context-menu entry keys were renamed in V14: #name -> #label, #condition -> #visible and
   * #callback -> #onClick, with the old names kept as deprecated aliases until V16. Core's own
   * entries use whichever set matches the running generation, so read through both and author ours
   * in the generation's own shape (which also keeps them out of the deprecation log).
   * @param {object} entry a context menu entry from core or from us
   * @returns {string|undefined} the entry's label, whichever key holds it
   */
  static _entryLabel(entry) {
    return entry?.label ?? entry?.name;
  }

  /**
   * Build a context menu entry using the key names the running Foundry generation expects.
   * @param {{label: string, icon: string, callback: Function, condition?: Function}} spec
   */
  static _makeEntry({ label, icon, callback, condition }) {
    const entry = { icon };
    const handler = callback ? this._normalizeHandler(callback) : undefined;
    if (game.release.generation >= 14) {
      entry.label = label;
      if (handler) entry.onClick = handler;
      if (condition) entry.visible = condition;
    } else {
      entry.name = label;
      if (handler) entry.callback = handler;
      if (condition) entry.condition = condition;
    }
    return entry;
  }

  /**
   * Wrap a context-menu callback so it receives the clicked ELEMENT whichever way the framework
   * calls it. V13 invoked `callback(target)`; V14's `onClick` does not pass the element in the same
   * position, so a handler written for V13 received an Event instead. That fails quietly for code
   * like `$(el).data("slot-index")` -- jQuery happily wraps the event, `.data()` returns undefined,
   * the index is NaN and the guard skips the work with no error. That is how Unclaim Initiative
   * Slot became a no-op.
   * @param {Function} callback handler expecting the clicked element
   */
  static _normalizeHandler(callback) {
    return function (...args) {
      const el = args.find((a) => a instanceof HTMLElement)
        ?? args.find((a) => a?.currentTarget instanceof HTMLElement)?.currentTarget
        ?? args.find((a) => a?.[0] instanceof HTMLElement)?.[0]
        ?? args[0];
      return callback.call(this, el);
    };
  }

  /**
   * Rewrite an existing core entry's label and handler, setting whichever keys that entry already
   * uses so a V13 entry keeps working and a V14 one is not given a deprecated alias.
   */
  static _rewireEntry(entry, label, callback) {
    const handler = this._normalizeHandler(callback);
    if ("label" in entry || game.release.generation >= 14) {
      entry.label = label;
      entry.onClick = handler;
      delete entry.name;
      delete entry.callback;
    } else {
      entry.name = label;
      entry.callback = handler;
    }
    return entry;
  }

  /** @override */
  _getEntryContextOptions() {
    const baseEntries = super._getEntryContextOptions();
    const labelOf = (e) => this.constructor._entryLabel(e);

    // Point core's "Update Combatant" at the system's handler, which understands initiative slots.
    // Matched on the trailing verb rather than the full key: V14 relabelled the tracker from
    // "Combatant" to "Participant", so an exact "COMBAT.CombatantUpdate" comparison silently stops
    // matching and the entry is left wired to core's own handler (which does nothing useful here).
    // Match core's entries by their verb, not by an exact key. V14 relabelled "Combatant" to
    // "Participant", and an exact comparison had already broken once on that rename; anything
    // authored by this system is namespaced SWFFG.* and is excluded so we never match ourselves.
    const isCoreEntry = (e, verb) => {
      const label = labelOf(e) ?? "";
      return !label.startsWith("SWFFG.") && new RegExp(verb, "i").test(label);
    };
    const updateCombatantEntry = baseEntries.find(i => isCoreEntry(i, "Update"));
    if (updateCombatantEntry) {
      this.constructor._rewireEntry(
        updateCombatantEntry,
        "SWFFG.Notifications.Combat.Initiative.Update",
        async (el) => { await this.viewed.updateCombatant(el); }
      );
    }

    const removeSlot = this.constructor._makeEntry({
      label: 'SWFFG.Notifications.Combat.Claim.RemoveSlot',
      icon: '<i class="fa-regular fa-trash-alt"></i>',
      callback: async (el) => {
        const index = +el.getAttribute("data-slot-index");
        if (!isNaN(index)) {
          await this._removeSlot(this.viewed.round, el);
        }
      },
      condition: () => game.user.isGM,
    });

    // Revoke an initiative slot claim: a GM any claim, a player a claim their own character holds.
    // Shown only on a claimed slot the user may release (CombatFFG#mayReleaseClaim).
    const slotIdOf = (el) => {
      // V14 hands conditions the element; a jQuery-mode menu (V13) a wrapper of it
      const node = el instanceof HTMLElement ? el : el?.[0];
      const index = +node?.getAttribute?.("data-slot-index");
      return isNaN(index) ? undefined : this.viewed?.turns[index]?.id;
    };
    const unClaimSlot = this.constructor._makeEntry({
      label: 'SWFFG.Notifications.Combat.Claim.UnClaim',
      icon: '<i class="fa-regular fa-xmark"></i>',
      callback: async (el) => {
        const slotId = slotIdOf(el);
        if (slotId) {
          await this.viewed.releaseClaim(slotId);
        }
      },
      condition: (el) => {
        const slotId = slotIdOf(el);
        return !!slotId && !!this.viewed?.mayReleaseClaim(this.viewed.round, slotId);
      },
    });

    // Grant a combatant a second (third, ...) activation this encounter - see CombatFFG#addExtraTurn.
    // This is reachable from the portrait rows at the top of the tracker as well as from the slot
    // rows: core binds this menu to ".combatant", a class those <img> elements also carry, and their
    // data-combatant-id names the actor directly. That matters because a slot row only identifies an
    // actor once it has been claimed, while turns are usually handed out before initiative is rolled.
    const addExtraTurn = this.constructor._makeEntry({
      label: 'SWFFG.Combats.Slots.ExtraTurn.Add',
      icon: '<i class="fa-solid fa-clock-rotate-left"></i>',
      callback: async (el) => { await this._addExtraTurn(el); },
      condition: () => game.user.isGM,
    });

    // Drop entries that do not apply to slot-based initiative:
    //   Reroll  - initiative is rolled for the whole order, not per combatant;
    //   Remove  - combatants leave the order via "Remove Initiative Slot".
    // Matched by label rather than by index: the previous splice(2, 1) assumed one specific
    // ordering of core's entries and would silently remove the wrong one if that changed.
    const trimmedEntries = baseEntries.filter(
      (i) => !isCoreEntry(i, "Reroll") && !isCoreEntry(i, "Remove")
    );

    return [...trimmedEntries, removeSlot, unClaimSlot, addExtraTurn];
  }

  async _removeSlot(tracker, el) {
    CONFIG.logger.debug("Removing slot from combat");
    const combat = this.viewed;
    if (!combat) {
      ui.notifications.error("Error detecting combat, try starting/ending combat?");
      return;
    }
    const combatant = combat.turns[el.getAttribute("data-slot-index")];
    if (!combatant) {
      CONFIG.logger.warn("Unable to resolve the initiative slot to remove");
      return;
    }
    // shared with the combat carousel's menu
    await combat.removeInitiativeSlot(combatant.id);
  }

  /**
   * Context-menu handler for "Add Extra Turn". Resolves the combatant the clicked element stands for,
   * trying three attributes in order of how specifically each names the acting actor:
   *
   *   data-combatant-id - a portrait in the header rows, or the CLAIMANT of a claimed slot row (the
   *                       actor actually taking that turn, which is the one to duplicate).
   *   data-alt-id       - the slot's own combatant. This is the attribute that carries a pre-combat
   *                       row: prepareDerivedData builds rows as `{...turn, ...claim}`, and spreading
   *                       a Document copies `_id` but NOT `id` (a prototype getter), so the only
   *                       thing that ever puts an `id` on a row is the `claim` object - which is only
   *                       populated once `started && claimant`. Before "Begin Combat" every slot row
   *                       therefore renders data-combatant-id="", while `combatantId` (-> data-alt-id)
   *                       is always set. Without this fallback turns could only be granted after the
   *                       encounter had begun.
   *   data-slot-index   - last resort; indexes this.turns directly and is present on every slot row.
   *
   * @param el - the element the context menu was opened on
   * @returns {Promise<void>}
   */
  async _addExtraTurn(el) {
    const combat = this.viewed;
    if (!combat) {
      ui.notifications.error("Error detecting combat, try starting/ending combat?");
      return;
    }
    const attr = (name) => el?.getAttribute?.(name) || undefined;
    const slotIndex = attr("data-slot-index");
    const combatant = combat.combatants.get(attr("data-combatant-id") ?? "")
      ?? combat.combatants.get(attr("data-alt-id") ?? "")
      ?? (slotIndex === undefined ? undefined : combat.turns[Number(slotIndex)]);
    if (!combatant) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Combat.Initiative.NoCombatant"));
      return;
    }
    await combat.addExtraTurn(combatant.id);
  }

  /** @override */
  _attachFrameListeners() {
    super._attachFrameListeners();
    // allow clicking the custom combat stuff and zooming to the combatant
    this.element.addEventListener("click", this._onCombatantMouseDown.bind(this));
  }

  /** @override */
  async _onCombatantMouseDown(event) {
    CONFIG.logger.debug("Caught click on custom combat tracker");
    if ( (event.target instanceof HTMLInputElement) || (event.target instanceof HTMLButtonElement) ) {
      CONFIG.logger.debug("Rejected click due to wrong place");
      return;
    }
    if (event.target.classList.contains("roll")) {
      CONFIG.logger.debug("rejecting click as this is an initiative roll");
      return;
    }

    const { combatantId } = event.target?.dataset ?? {};
    const combatant = this.viewed?.combatants?.get(combatantId);
    if ( !combatant ) {
      CONFIG.logger.debug("Unable to find combatant");
      return;
    }
    if ( event.type === "dblclick" ) {
      if ( combatant.actor?.testUserPermission(game.user, "OBSERVER") ) combatant.actor?.sheet.render(true);
      return;
    }
    const token = combatant.token?.object;
    if ( !token ) {
      CONFIG.logger.debug("Unable to find token");
      return;
    }
    CONFIG.logger.debug("Accepted, should be animating");
    canvas.animatePan(token.center);
  }

  /**
   * Determine the hidden status of a token, since the state in the combat tracker seems to lag
   * @param tokenId
   * @returns {boolean}
   * @private
   */
  _getTokenHidden(tokenId) {
    let hidden = true;
    const scene = game.scenes.find(i => i.isView);
    if (!scene) {
      return false;
    }
    const token = scene.tokens.get(tokenId);
    if (token) {
      hidden = token.hidden;
    }
    CONFIG.logger.debug(`looked up hidden state for ${token?.name}/${tokenId} on scene ${scene.id}: ${hidden}`);
    return hidden;
  }
}

/** The disposition each combatant's token last had, for once the token is gone (see CombatantFFG#disposition). */
const tokenDispositions = new WeakMap();

export default class CombatantFFG extends Combatant {
  /**
   * @override
   * In the FFG system, "NPC" is determined by actor *type*, not by player
   * ownership. Core Foundry treats any combatant without an assigned player
   * owner as an NPC, which causes "Roll NPCs" to sweep up PC `character`
   * actors that have no player assigned (the common case when the GM is
   * testing or running a one-shot). Here, only `character` actors are PCs;
   * everything else (minion / rival / nemesis / vehicle / homestead) is an NPC.
   * @returns {boolean}
   */
  get isNPC() {
    if (!this.actor) return true;
    return this.actor.type !== "character";
  }

  get disposition() {
    if (this.getFlag("starwarsffg", "fake")) {
      return this.getFlag("starwarsffg", "disposition");
    }
    // Deleting a token removes its combatant only after the token is gone, and the slot that replaces
    // the combatant takes its side from here. Falling back to the actor's prototype put a friendly
    // token of a hostile actor back on the hostile side, so remember what the token itself last had.
    const token = this.token;
    if (token) {
      tokenDispositions.set(this, token.disposition);
      return token.disposition;
    }
    return tokenDispositions.get(this) ?? this.actor?.prototypeToken?.disposition;
  }

  /** @override  */
  async delete() {
    await this.removeCombatEffects();
    await super.delete();
  }

  /**
   * Delete any status effects which have a duration of a "combat" when the actor is removed from combat
   * @returns {Promise<void>}
   */
  async removeCombatEffects() {
    if (!this.actor) {
      // no actor exists for this slot
      return;
    }
    // A token granted extra turns is represented by several Combatant documents (CombatFFG#addExtraTurn).
    // Removing one of them must not strip the actor's combat-duration effects while it is still in
    // the encounter through its remaining turns. Matched on tokenId only: unlinked tokens of the same
    // base actor share an actorId, so an actor-wide match would wrongly spare a minion group.
    const siblings = this.tokenId
      ? (this.combat?.combatants.filter(c => c.id !== this.id && c.tokenId === this.tokenId) ?? [])
      : [];
    if (siblings.length) {
      CONFIG.logger.debug(`${this.actor.name} still has ${siblings.length} turn(s) in this combat; keeping its combat-length effects`);
      return;
    }
    CONFIG.logger.debug(`Removing combat-length status effects from ${this.actor.name} on combatant removal`);
    const effects = this.actor.getEmbeddedCollection("ActiveEffect");
    const toDelete = effects.filter(e => (e?.flags?.starwarsffg?.duration ?? e?.system?.duration) === "combat");
    if (toDelete) {
      await this.actor.deleteEmbeddedDocuments("ActiveEffect", toDelete.map(i => i.id));
    }
  }
}

/**
 * Force the combat tracker to re-render, which picks up "hidden" state changes of tokens
 */
export function updateCombatTracker() {
  // Used to force the tracker to re-render based on updated visibility state
  if (game.combat && game.settings.get("starwarsffg", "useGenericSlots")) {
    ui.combat.render(true);
  }
}

/**
 * Sort function for initiatives. Puts NULL to the end.
 * @param a
 * @param b
 * @returns {number|number}
 */
function sortInit(a, b) {
  // equal items sort equally
  if (a === b) {
      return 0;
  }
  // nulls sort before anything else
  if (a === null) {
      return -1;
  }
  if (b === null) {
      return 1;
  }
  return a < b ? -1 : 1;
}

export function registerHandleCombatantRemoval(combatant, options, userId) {
  // The combatant's OWN encounter, not `game.combat` (the one currently viewed). Routing every
  // removal to the viewed encounter blocked deleting a combatant from any other one: this still
  // returned false, while the async removal looked the id up in the wrong combat and threw.
  const combat = combatant?.parent ?? game.combat;
  if (typeof combat?.handleCombatantRemoval !== "function") return true;
  combat.handleCombatantRemoval(combatant, options, userId);
  return false;
}

/**
 * Run `fn` with the generic-slot removal handler unhooked, so the slot surgery's own deletes do not
 * re-enter it. Always re-hooks afterwards: the previous inline off/on pairs had no `finally`, so a
 * delete that threw (a combatant already removed by another client, say) left combatant removal
 * permanently unhandled until the next reload.
 * @param {Function} fn
 * @returns {Promise<*>} whatever fn returns
 */
async function withoutRemovalHandler(fn) {
  if (CONFIG.FFG.preCombatDelete !== undefined) Hooks.off("preDeleteCombatant", CONFIG.FFG.preCombatDelete);
  CONFIG.FFG.preCombatDelete = undefined;
  try {
    return await fn();
  } finally {
    if (CONFIG.FFG.preCombatDelete === undefined) {
      CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
    }
  }
}
