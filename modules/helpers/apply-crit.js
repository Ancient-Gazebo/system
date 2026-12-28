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
import Medicine from "./medicine.js";
import TwoWeapon from "./two-weapon.js";
import IonRules from "./ion.js";
import Ramming from "./ramming.js";
import TalentCombat from "./talent-combat.js";
import SignatureRules from "./signature-rules.js";
import TalentAttacks from "./talent-attacks.js";
import TalentMisc from "./talent-misc.js";
import ItemRules from "./item-rules.js";
import { talentRanks } from "./talent-automation.js";
import { CRIT_ACTIVATION_MAX } from "./weapon-qualities.js";
import { shownStat } from "./shown-stat.js";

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
    const targetUuid = message.flags?.starwarsffg?.attack?.targets?.[0];
    const against = targetUuid ? fromUuidSync(targetUuid, { strict: false })?.actor ?? null : null;
    // Massive and the like on whoever was attacked
    const critRating = ItemRules.critRatingAgainst(shownStat(itemSystem?.crit), against, { options: message.flags?.starwarsffg?.talentOptions, item: roll?.data });
    const advantages = Number(roll?.ffg?.advantage) || 0;
    const triumphs = Number(roll?.ffg?.triumph) || 0;
    // a vehicle's ram (helpers/ramming.js) has no Critical rating but can always trade its damage for one
    const eligible = Ramming.of(message) ? Number(roll?.ffg?.success) > 0 : critRating > 0 && (advantages >= critRating || triumphs > 0);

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
   * @param {boolean} [options.automatic]  the hit brings the Critical by itself (The Harder They Fall)
   */
  static async show(message, { automatic = false } = {}) {
    // A two-weapon attack whose second weapon hit: the Critical is one weapon's, with its own Vicious and
    // its own activations on Spend Results (helpers/two-weapon.js).
    let weapon = "primary";
    if (TwoWeapon.of(message) && TwoWeapon.secondHits(message) > 0) {
      weapon = await TwoWeapon.pickWeapon(message, "crit");
      if (!weapon) return;
    }
    const itemData = weapon === "second" ? TwoWeapon.of(message).data : message.rolls?.[0]?.data;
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

    // A vehicle's ram (helpers/ramming.js): the Critical the driver takes in place of the damage, or the
    // normal one a triumph bought. People and creatures only.
    let ramCrit = null;
    if (Ramming.of(message)) {
      if (!Ramming.allowedTarget(a)) return Ramming.refuseVehicle();
      ramCrit = await Ramming.pickCrit(message, SpendResults.critActivations(message));
      if (!ramCrit) return;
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
        await TalentMisc.felled(message, target);
      } catch (err) {
        CONFIG.logger?.warn?.("ApplyCrit: kill minion failed", err);
        ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      }
      return;
    }

    // Unexpected Demise: a rival is out, as a minion would be (helpers/signature-rules.js)
    const demise = TalentCombat.enabled ? await SignatureRules.demise(SpendResults.rollerActor(message), realActor) : null;
    if (demise) {
      await ChatMessage.create({ speaker: message.speaker, content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-skull"></i> ${foundry.utils.escapeHTML(demise)}</div></div>` });
      await TalentMisc.felled(message, target);
      return;
    }

    // Vicious: Critical Injuries only; substring match on chat-embedded qualities; sum totalRanks.
    // Pre-seeds the roller's flat Additional Modifier at +10 per rank.
    const qualities = itemSystem.doNotSubmit?.qualities || [];
    let viciousRanks = 0;
    for (const q of qualities) {
      const name = (q?.name || "").toLowerCase();
      // nothing for a vehicle's Critical Hit, and "Vicious (Droids)" only against one
      if (name.includes("vicious") && type !== "vehicle" && (!/droid|antique/.test(name) || Medicine.isDroid(realActor))) {
        viciousRanks += Number(q?.totalRanks) || 0;
      }
    }

    // Each time the Critical rating was triggered beyond the first adds +10 (the spend option says so), +50 at most.
    // (not for a ram's Critical in place of its damage, which no triumph bought)
    // An automatic Critical (The Harder They Fall) is the first one, so every activation adds.
    const extraActivations = ramCrit?.mode === "forgo" ? 0 : Math.clamp(SpendResults.critActivations(message, weapon) - (automatic ? 0 : 1), 0, CRIT_ACTIVATION_MAX - 1);

    // Lethal Blows: the attacker's ranks, +10 each to a Critical Injury (not a vehicle's Critical Hit).
    const lethalRanks = type === "vehicle" ? 0 : Medicine.talentRanks(SpendResults.rollerActor(message), "Lethal Blows");

    // Ion house rules: an antique droid's automatic Critical Injury merges into this one as +10 (helpers/ion.js)
    const ionBonus = IonRules.antiqueCritBonus(message, realActor);

    // Finish the Fight (Improved): +10 per Resilience rank, recorded on the attack (helpers/talent-combat.js)
    const fightBonus = type === "vehicle" ? 0 : TalentCombat.critBonus(message);

    // Juyo Savagery, Hunter, To the Death!, Tenacious (helpers/talent-attacks.js), said in a notice
    const talents = type === "vehicle" || !TalentCombat.enabled ? { bonus: 0, lines: [] } : TalentAttacks.critBonus(message, SpendResults.rollerActor(message), realActor);
    // Deadly Crescendo adds to a vehicle's Critical Hit as well
    if (type === "vehicle" && TalentCombat.enabled) {
      talents.bonus = SignatureRules.critBonus(SpendResults.rollerActor(message));
      if (talents.bonus) talents.lines.push(game.i18n.format("SWFFG.TalentAttacks.Crit.Recorded", { count: talents.bonus, from: "Deadly Crescendo" }));
    }
    if (talents.lines.length) ui.notifications.info(talents.lines.join(" "));

    // the weapon's and its ammo's own modifier to the Critical Injury roll (helpers/item-rules.js)
    const ammo = weapon === "second" ? TwoWeapon.of(message)?.specialAmmo : message.rolls?.[0]?.specialAmmo;
    const itemCrit = type === "vehicle" ? 0 : ItemRules.critRoll(itemData, ammo);
    // the target's own (a droid's Fragile +10, Volatile Power Core +50) and its equipped items'
    const incomingCrit = ItemRules.incomingCritRoll(realActor);
    if (incomingCrit) ui.notifications.info(game.i18n.format("SWFFG.ItemRules.IncomingCrit", { name: realActor.name, mod: incomingCrit > 0 ? `+${incomingCrit}` : String(incomingCrit) }));
    if (itemCrit) ui.notifications.info(game.i18n.format("SWFFG.ItemRules.CritRoll", { name: itemData.name ?? "", mod: itemCrit > 0 ? `+${itemCrit}` : String(itemCrit) }));

    // Numbing Feedback on the weapon (helpers/item-rules.js)
    ItemRules.numbingFeedback(message).catch(() => null);
    await ApplyCrit.openRoller(realActor, { viciousRanks, lethalRanks, extraActivations, sourceMessageId: message.id, isLinked, bonus: ionBonus + (ramCrit?.bonus ?? 0) + fightBonus + talents.bonus + itemCrit + incomingCrit });
  }

  /** Durable ranks (−10 each). Lookup differs for linked (talentList) vs unlinked (items). */
  static durableRanks(actor, linked = !actor?.isToken) {
    const isDurable = (entry) => (entry.name || "").toLowerCase() === "durable";
    if (linked) return Number(actor?.talentList?.find(isDurable)?.rank) || 0;
    return Number(actor?.items?.find(isDurable)?.system?.ranks?.current) || 0;
  }

  /**
   * What the target itself changes about any Critical Injury roll, besides the Durable the roller fills in: Tenacious
   * and its items, up or down. For an injury no attack caused (going down, helpers/last-stand.js).
   * @returns {number}
   */
  static ownModifier(actor) {
    return ItemRules.incomingCritRoll(actor) - 10 * (TalentCombat.enabled ? talentRanks(actor, "Tenacious") : 0);
  }

  /**
   * How much the target's own talents, abilities and items take off a Critical Injury: Durable, Tenacious and the
   * lowering items (helpers/item-rules.js). Precision Strike takes it off the injury it chose.
   * @returns {number} a positive amount
   */
  static critReduction(actor) {
    const tenacious = TalentCombat.enabled ? talentRanks(actor, "Tenacious") : 0;
    return 10 * (ApplyCrit.durableRanks(actor) + tenacious) + ItemRules.incomingCritReduction(actor);
  }

  /**
   * Open the Critical Roller in apply mode against an actor: pre-filled with its existing crits and
   * Durable ranks, drawing from the world's Critical table and embedding the result on it. Used by the
   * Apply Crit button and by the crit automation's "Roll Critical Injury" buttons (Bleeding Out past
   * the threshold, a vehicle's Shot Up).
   * @param {Actor} realActor
   * @param {object} [options]
   * @param {number} [options.viciousRanks=0]       Vicious ranks of the attacking weapon
   * @param {number} [options.lethalRanks=0]        the attacker's Lethal Blows ranks
   * @param {number} [options.extraActivations=0]   times the Critical rating was triggered beyond the first
   * @param {?string} [options.sourceMessageId]     the attack the crit comes from
   * @param {?boolean} [options.isLinked]           whether the actor is a linked token's (decides
   *   where Durable is read from); worked out from the actor when omitted
   * @param {number} [options.bonus=0]              a flat addition to the roll (a long fall's +50)
   */
  static async openRoller(realActor, { viciousRanks = 0, lethalRanks = 0, extraActivations = 0, sourceMessageId = null, isLinked = null, bonus = 0 } = {}) {
    const type = realActor?.type;
    if (!["character", "nemesis", "rival", "vehicle"].includes(type)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.UnsupportedActor"));
      return;
    }
    const linked = isLinked ?? !realActor.isToken;

    // Existing Critical on Target: count of embedded crit items (+10 each in the roller).
    const existingCrits = realActor.items.filter(
      // one Endure ignores does not count (helpers/force-rules.js)
      (i) => (i.type === "criticalinjury" || i.type === "criticaldamage") && !i.flags?.starwarsffg?.forceIgnored
    ).length;

    const durableRanks = ApplyCrit.durableRanks(realActor, linked);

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
          lethal: lethalRanks,
          durable: durableRanks,
          critrating: extraActivations,
          other: viciousRanks * 10 + (Number(bonus) || 0),
        },
      },
    }).render(true);
  }
}
