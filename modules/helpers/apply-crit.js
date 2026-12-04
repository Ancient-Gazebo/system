/**
 * Apply Crit chat button — gathers the crit context from the attack (target,
 * Vicious quality, how many times Spend Results triggered the Critical rating,
 * the target's existing crits / Durable talent) and opens the system's
 * Critical Roller (helpers/critical-roller.js) in apply mode: the roller's
 * modifier interface drives a draw from the world's Critical RollTable and the
 * resulting crit item is embedded on the target.
 * Crit-ing a minion kills one outright instead (RAW).
 */
import { applyToTargetActor } from "./gm-bridge.js";
import { attackTarget, ownTargetsOnly, playersMayApply } from "./attack-target.js";
import { isVehicleGroup } from "./minions.js";
import { promptSetupCriticalTables } from "./crit-tables.js";
import CriticalRollerFFG from "./critical-roller.js";
import SpendResults from "./spend-results.js";

export class ApplyCrit {
  /**
   * Called from the renderChatMessage hook. Enforces visibility (button is
   * removed for users who are neither GM nor the message author, unless the
   * attack came from an adversary or a vehicle), computes crit eligibility from
   * the roll's advantages/triumphs vs the weapon's critical rating, tags the
   * button with a tooltip when ineligible, and binds the click handler. Note that
   * Apply Damage next to it is GM-only on a character's attack - the attacking
   * player may apply their own crit, but not decide the damage that lands.
   * @param {ChatMessage} message — the live ChatMessage instance.
   * @param {jQuery} html — the rendered chat-message element wrapped in jQuery.
   */
  static bindChatMessage(message, html) {
    const button = html.find(".ffg-apply-crit")[0];
    if (!button) return;

    if (!ApplyCrit.mayUse(message)) {
      button.remove();
      return;
    }

    const roll = message.rolls?.[0];
    const itemSystem = roll?.data?.system;
    const critAdjusted = Number(itemSystem?.crit?.adjusted) || 0;
    const critValue = Number(itemSystem?.crit?.value) || 0;
    const critRating = critAdjusted !== 0 ? critAdjusted : critValue;
    const advantages = Number(roll?.ffg?.advantage) || 0;
    const triumphs = Number(roll?.ffg?.triumph) || 0;
    const eligible = critRating > 0 && (advantages >= critRating || triumphs > 0);

    // Advisory only - the button stays clickable. Eligibility is computed from the dice as they
    // landed, but a crit legitimately gets activated outside that snapshot: advantages spent or
    // added after the roll, a quality or talent applied by hand, or the GM simply calling for one.
    // Disabling the button made those cases unreachable from the card, so ineligibility is now
    // surfaced as a tooltip and a class instead of a hard block.
    if (!eligible) {
      button.classList.add("ffg-crit-not-eligible");
      button.title = game.i18n.localize("SWFFG.ApplyCrit.NotEligibleTooltip");
    }

    // A fallback: the page-wide handler catches the click first (see ApplyDamage.bindChatMessage).
    button.addEventListener("click", (ev) => {
      ev.preventDefault();
      // The weapon card sits inside the roll's `expandRoll` element: without this the click also
      // toggled the dice breakdown, which was all that seemed to happen when the crit could not start.
      ev.stopPropagation();
      ApplyCrit.click(message);
    });
  }

  /**
   * Whether the current user may use Apply Crit on this attack card: the attack's roller (message
   * author) and GMs, or every player on an attack by an adversary or a vehicle (see
   * playersMayApply). Non-owning clicks still forward to the active GM via gm-bridge, so this is a
   * UI scoping gate, not a permission boundary.
   * @param {ChatMessage} message
   * @returns {boolean}
   */
  static mayUse(message) {
    const authorId = message.author?.id ?? message.user;
    return game.user.id === authorId || game.user.isGM || playersMayApply(message);
  }

  /**
   * A click on the card's button, from either listener.
   * @param {ChatMessage} message
   */
  static click(message) {
    // A copy of the card the render hook has not reached yet still shows the button.
    if (!ApplyCrit.mayUse(message)) return;
    return ApplyCrit.show(message);
  }

  /**
   * Resolve the target, gather the auto-fill modifier values, and open the
   * Critical Roller in apply mode (which rolls, draws from the table, and
   * embeds the result on the target).
   * @param {ChatMessage} message
   */
  static async show(message) {
    const itemData = message.rolls?.[0]?.data;
    if (!itemData) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.ItemMissing"));
      return;
    }
    const itemSystem = itemData.system || {};

    // The current target, else the one the attack was rolled against, else a selected token (see attack-target.js).
    const target = attackTarget(message);
    if (!target) {
      ui.notifications.warn(game.i18n.localize(ownTargetsOnly(message) ? "SWFFG.ApplyCrit.NoOwnTarget" : "SWFFG.ApplyCrit.NoTarget"));
      return;
    }
    const a = target.actor;
    const type = a?.type;
    if (!["character", "nemesis", "minion", "rival", "vehicle"].includes(type)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.UnsupportedActor"));
      return;
    }

    // Linked vs unlinked actor resolution (mirrors the macro).
    const isLinked = target.actorLink === true;
    const realActor = isLinked ? game.actors.get(a.id) : a;

    // A vehicle minion group follows the minion rule too: a Critical Hit destroys one ship outright
    // instead of rolling on the table.
    if (type === "vehicle" && isVehicleGroup(realActor)) {
      try {
        const ok = await applyToTargetActor(realActor, { type: "destroy-ship" });
        if (!ok) return;
      } catch (err) {
        CONFIG.logger?.warn?.("ApplyCrit: destroy ship failed", err);
        ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      }
      return;
    }

    if (type === "minion") {
      try {
        const ok = await applyToTargetActor(realActor, { type: "kill-minion" });
        if (!ok) return;
      } catch (err) {
        CONFIG.logger?.warn?.("ApplyCrit: kill minion failed", err);
        ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      }
      return;
    }

    // Vicious: substring match on chat-embedded qualities; sum totalRanks.
    // Pre-seeds the roller's flat Additional Modifier at +10 per rank.
    const qualities = itemSystem.doNotSubmit?.qualities || [];
    let viciousRanks = 0;
    for (const q of qualities) {
      const name = (q?.name || "").toLowerCase();
      if (name.includes("vicious")) {
        viciousRanks += Number(q?.totalRanks) || 0;
      }
    }

    // Each time the Critical rating was triggered beyond the first adds +10 (the spend option says so).
    const extraActivations = Math.max(0, SpendResults.critActivations(message) - 1);

    // a Critical Injury bonus entered for this attack in the roll dialog's Attack Boosts
    const bonus = Number(message.rolls?.[0]?.attackBoosts?.critRoll) || 0;

    await ApplyCrit.openRoller(realActor, { viciousRanks, extraActivations, sourceMessageId: message.id, isLinked, bonus });
  }

  /**
   * Open the Critical Roller in apply mode against an actor: pre-filled with its existing crits and
   * Durable ranks, drawing from the world's Critical table and embedding the result on it. Used by the
   * Apply Crit button and by the crit automation's "Roll Critical Injury" buttons (Bleeding Out past
   * the threshold, a vehicle's Shot Up).
   * @param {Actor} realActor
   * @param {object} [options]
   * @param {number} [options.viciousRanks=0]       Vicious ranks of the attacking weapon
   * @param {number} [options.extraActivations=0]   times the Critical rating was triggered beyond the first
   * @param {?string} [options.sourceMessageId]     the attack the crit comes from
   * @param {?boolean} [options.isLinked]           whether the actor is a linked token's (decides
   *   where Durable is read from); worked out from the actor when omitted
   * @param {number} [options.bonus=0]              a flat addition to the roll (a long fall's +50)
   */
  static async openRoller(realActor, { viciousRanks = 0, extraActivations = 0, sourceMessageId = null, isLinked = null, bonus = 0 } = {}) {
    const type = realActor?.type;
    if (!["character", "nemesis", "rival", "vehicle"].includes(type)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.UnsupportedActor"));
      return;
    }
    const linked = isLinked ?? !realActor.isToken;

    // Existing Critical on Target: count of embedded crit items (+10 each in the roller).
    const existingCrits = realActor.items.filter(
      (i) => i.type === "criticalinjury" || i.type === "criticaldamage"
    ).length;

    // Durable ranks (−10 each). Lookup differs for linked (talentList) vs unlinked (items).
    let durableRanks = 0;
    if (linked) {
      const durable = realActor.talentList?.find(
        (t) => (t.name || "").toLowerCase() === "durable"
      );
      durableRanks = Number(durable?.rank) || 0;
    } else {
      const durableItem = realActor.items.find(
        (i) => (i.name || "").toLowerCase() === "durable"
      );
      durableRanks = Number(durableItem?.system?.ranks?.current) || 0;
    }

    // Make sure a Critical RollTable exists; offer the GM the one-click setup.
    let hasTable = game.tables.some((t) => (t.name || "").includes("Critical"));
    if (!hasTable && game.user.isGM) {
      await promptSetupCriticalTables();
      hasTable = game.tables.some((t) => (t.name || "").includes("Critical"));
    }
    if (!hasTable) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.NoTable"));
      return;
    }

    new CriticalRollerFFG({
      applyContext: {
        critType: type === "vehicle" ? "criticaldamage" : "criticalinjury",
        preferredTableName: type === "vehicle" ? "Critical Damage" : "Critical Injuries",
        targetName: realActor.name,
        actorUuid: realActor.uuid,
        sourceMessageId,
        prefill: {
          existing: existingCrits,
          durable: durableRanks,
          critrating: extraActivations,
          other: viciousRanks * 10 + (Number(bonus) || 0),
        },
      },
    }).render(true);
  }
}
