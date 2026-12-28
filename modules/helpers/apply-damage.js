/**
 * Apply Damage chat button — opens a dialog seeded from the weapon item and the
 * roll's successes, applies the resulting damage to the user's targeted token
 * (else the one the attack was rolled against, else a selected one), and posts
 * a short public chat message. The full arithmetic is kept off the chat log and
 * only whispered to the GM on demand, via the "Damage Breakdown" entry in the
 * right-click context menu of the public card.
 */
import ItemRules from "./item-rules.js";
import GearRules from "./gear-rules.js";
import Traits from "./traits.js";
import { applyToTargetActor } from "./gm-bridge.js";
import IonRules from "./ion.js";
import { attackTarget, ownTargetsOnly, playersMayApply } from "./attack-target.js";
import WeaponQualities, { hasFixedDamage } from "./weapon-qualities.js";
import { strainTrack } from "./status-effects.js";
import TwoWeapon from "./two-weapon.js";
import Ramming from "./ramming.js";
import TalentAutomation from "./talent-automation.js";
import TalentAttacks from "./talent-attacks.js";
import TalentReactions from "./talent-reactions.js";
import ForceEffects from "./force-effects.js";
import SignatureRules from "./signature-rules.js";
import { escapeHTML } from "./html.js";
import PcAbilities from "./pc-abilities.js";
import Sunder from "./sunder.js";
import BlockPrompt from "./block-prompt.js";
import HitTalents, { cardDrawn } from "./hit-talents.js";
import { shownStat } from "./shown-stat.js";

import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { involuntaryStrain } from "./talent-upgrades.js";
import Substances from "./substances.js";
import CrewActions from "./crew-actions.js";

/**
 * Block / Deflect tiers. These replace the old Parry / Reflect ranks field: the
 * talents used at this table are flat reductions rather than "2 + ranks", and
 * each use costs the defender strain.
 * @type {{value: number, label: string, name: string}[]}
 */
const BLOCK_TIERS = [
  { value: 0, label: "SWFFG.ApplyDamage.BlockNone", name: "SWFFG.ApplyDamage.BlockNone" },
  { value: 4, label: "SWFFG.ApplyDamage.BlockBasic", name: "SWFFG.ApplyDamage.BlockBasicName" },
  { value: 5, label: "SWFFG.ApplyDamage.BlockImproved", name: "SWFFG.ApplyDamage.BlockImprovedName" },
  { value: 7, label: "SWFFG.ApplyDamage.BlockSupreme", name: "SWFFG.ApplyDamage.BlockSupremeName" },
];

/** Strain the defender pays per use of Block / Deflect. 3 is the printed cost;
 * unarmed Block is 2, and 1 is left available for further talent reductions; an attacker's ability can make it dearer. */
const STRAIN_PER_USE_OPTIONS = [3, 2, 1, 4, 5];

const ANTI_VEHICLE_DIVISOR = 10;

/** A weapon that counts as Anti-Vehicle without its Sheet Option being touched: a Missile Tube (a jetpack's too), or a name that says so. */
export function antiVehicleByName(name) {
  return /\bmissile tube\b|\banti-vehicle\b/i.test(String(name ?? ""));
}

/**
 * House rule: an Anti-Vehicle personal weapon (Sheet Options, else its name) deals a vehicle its damage divided by 10,
 * rounded up, as vehicle-scale damage.
 */
export function isAntiVehicle(itemData) {
  if (itemData?.type !== "weapon") return false;
  return itemData.flags?.starwarsffg?.config?.antiVehicle ?? antiVehicleByName(itemData.name);
}

/** A hit's damage in the target's scale, before soak or Armour. */
export function scaleHit(damage, profile) {
  return profile.antiVehicle ? Math.ceil(damage / ANTI_VEHICLE_DIVISOR) : damage * profile.scaleDamageMultiplier;
}

/**
 * How a weapon's damage meets a target's soak: Pierce / Breach ranks and the scale rules between
 * personal and vehicle weapons and targets. Used by Apply Damage and by Blast (helpers/blast.js).
 * @param {object} itemData           the weapon copy the attack card embeds
 * @param {boolean} isVehicleTarget
 * @returns {{isVehicleTarget: boolean, antiVehicle: boolean, armourMultiplier: number, scaleDamageMultiplier: number,
 *   scaleDownDivisor: number, pierceRanks: number, breachRanks: number, autoPierce: number}}
 */
export function scaleProfile(itemData, isVehicleTarget) {
  const itemSystem = itemData?.system || {};
  // The rendered qualities live at system.doNotSubmit.qualities with computed
  // totalRanks (including attachment stacking). Names may carry a suffix like
  // " Quality" (e.g. "Pierce Quality"); substring match handles both forms.
  const qualities = itemSystem.doNotSubmit?.qualities || [];
  let pierceRanks = 0;
  let breachRanks = 0;
  for (const q of qualities) {
    const name = (q?.name || "").toLowerCase();
    const ranks = Number(q?.totalRanks ?? 0) || 0;
    if (name.includes("pierce")) pierceRanks += ranks;
    else if (name.includes("breach")) breachRanks += ranks;
  }
  // Scale. A vehicle's Armour is not soak in the same units: against a personal-scale weapon
  // each point of Armour is worth 10 soak, while a ship-scale weapon trades with it 1:1 (a
  // 6-damage ship weapon against 2 Armour deals 4). Previously the raw Armour value was used as
  // soak for both, so personal weapons chewed through vehicles as if Armour 2 were soak 2.
  //
  // The two mitigating qualities are not interchangeable here either:
  //   Breach X - ignores X points of Armour (equivalently 10 soak per rank).
  //   Pierce X - ignores X soak, and does NOT reduce Armour at all.
  // So against a vehicle only Breach applies, and it is subtracted from Armour BEFORE the scale
  // multiplier. Against a personal-scale target the existing behaviour is correct: Breach is
  // worth 10 soak per rank and stacks with Pierce.
  const isShipScaleWeapon = itemData.type === "shipweapon";
  // House rule: a personal weapon can be flagged to deal vehicle-scale damage TO VEHICLES
  // (sheet options -> "Counts as a vehicle weapon", personal weapons only). Deliberately scoped
  // to vehicle targets: the flag is about punching through Armour, not about the weapon becoming
  // a starship cannon, so it must not pick up the x5 multiplier against people below.
  const countsAsVehicleWeapon =
    itemData.type === "weapon" && !!itemData.flags?.starwarsffg?.config?.countsAsVehicleWeapon;
  // House rule: Anti-Vehicle divides the damage by 10, rounded up, and Armour comes off that 1:1. It wins over the
  // flag above, whose damage is already in vehicle scale.
  const antiVehicle = isVehicleTarget && isAntiVehicle(itemData);
  const vehicleScaleVsVehicle = isShipScaleWeapon || countsAsVehicleWeapon || antiVehicle;
  const armourMultiplier = isVehicleTarget ? (vehicleScaleVsVehicle ? 1 : 10) : 1;
  // Crossing scales in either direction:
  //   ship weapon -> personal target: damage x5.
  //   personal weapon -> vehicle: 10 unsoaked damage per point of Hull Trauma / System Strain,
  //     so a hit that gets fewer than 10 past Armour does nothing at all.
  // Same-scale attacks leave both of these at 1.
  // Note the asymmetry: the scale-UP check uses isShipScaleWeapon (a genuine ship weapon), while
  // the vehicle-facing scale-DOWN uses vehicleScaleVsVehicle so the house-rule flag counts.
  const scaleDamageMultiplier = !isVehicleTarget && isShipScaleWeapon ? 5 : 1;
  const scaleDownDivisor = isVehicleTarget && !vehicleScaleVsVehicle ? 10 : 1;
  const autoPierce = isVehicleTarget ? breachRanks : pierceRanks + 10 * breachRanks;
  return { isVehicleTarget, antiVehicle, armourMultiplier, scaleDamageMultiplier, scaleDownDivisor, pierceRanks, breachRanks, autoPierce };
}

/**
 * Damage one hit lands after soak, in the scale rules of scaleProfile.
 * @returns {{unsoaked: number, applied: number, effectiveSoak: number, scaledDamage: number}}
 */
export function resolveHitDamage(damage, soak, pierce, profile, mitigation = 0) {
  const scaledDamage = scaleHit(damage, profile);
  const effectiveSoak = Math.max(0, soak - pierce) * profile.armourMultiplier;
  const unsoaked = Math.max(0, Math.max(0, scaledDamage - mitigation) - effectiveSoak);
  const applied = profile.scaleDownDivisor > 1 ? Math.floor(unsoaked / profile.scaleDownDivisor) : unsoaked;
  return { unsoaked, applied, effectiveSoak, scaledDamage };
}

export class ApplyDamage {
  /** Apply Damage dialogs currently open, by message id, so repeated clicks on the chat button
   * can't stack dialogs (and double-apply). A repeated click brings the open one to the front:
   * one left behind another window otherwise made the button seem to do nothing. */
  static _openDialogs = new Map();

  /**
   * Whether the current user may use Apply Damage on this attack card.
   *
   * GM only. Unlike Apply Crit (which the attacking player may use on their own attack), deciding
   * how much damage actually lands - soak, defence, ranks of the relevant qualities - is the GM's
   * call, so the button is for nobody else, the roller included. The exception is an attack by an
   * adversary or a vehicle (see playersMayApply): any player may apply that one, usually the player
   * it hit.
   * @param {ChatMessage} message
   * @returns {boolean}
   */
  static mayUse(message) {
    return game.user.isGM || playersMayApply(message);
  }

  /**
   * Called from the renderChatMessage hook. Removes the button for users who may not use it and
   * binds the click handler.
   *
   * The handler bound here is only a fallback: a click on the button is caught for the whole page
   * before it reaches the card (see attack-card-buttons.js), so it no longer depends on this hook
   * having run on that copy of the card.
   * @param {ChatMessage} message — the live ChatMessage instance.
   * @param {jQuery} html — the rendered chat-message element wrapped in jQuery.
   */
  static bindChatMessage(message, html) {
    const button = html.find(".ffg-apply-damage")[0];
    if (!button) return;

    if (!ApplyDamage.mayUse(message)) {
      button.remove();
      return;
    }

    button.addEventListener("click", (ev) => {
      ev.preventDefault();
      // inside the roll's `expandRoll` element, so keep the click from toggling the dice breakdown
      ev.stopPropagation();
      ApplyDamage.click(message);
    });
  }

  /**
   * A click on the card's button, from either listener.
   * @param {ChatMessage} message
   */
  static click(message) {
    // A copy of the card the render hook has not reached yet still shows the button.
    if (!ApplyDamage.mayUse(message)) return;
    return ApplyDamage.show(message);
  }

  /**
   * Add the on-demand "Damage Breakdown" entry to the chat-message context menu.
   * The applied-damage card carries the rendered breakdown in its flags; this
   * whispers it to the GMs only when asked, so the arithmetic no longer clutters
   * the log on every hit.
   */
  static registerContextMenu() {
    Hooks.on("getChatMessageContextOptions", (_app, options) => {
      const breakdownOf = (li) => {
        const message = game.messages.get(li?.dataset?.messageId);
        return message?.getFlag(game.system.id, "damageBreakdown") || null;
      };

      const visible = (li) => game.user.isGM && !!breakdownOf(li);
      const run = (li) => {
        const breakdown = breakdownOf(li);
        if (!breakdown) return;
        return ChatMessage.create({
          speaker: breakdown.speaker,
          whisper: game.users.filter((u) => u.isGM).map((u) => u.id),
          content: breakdown.content,
        });
      };

      options.push({
        label: game.i18n.localize("SWFFG.ApplyDamage.ShowBreakdown"),
        icon: '<i class="fas fa-calculator"></i>',
        visible,
        onClick: (_event, li) => run(li),
      });
    });
  }

  /**
   * Resolve the weapon and the targeted token, open the dialog, perform the
   * damage math on Apply, and post the chat messages.
   * @param {ChatMessage} message
   * @param {?("primary"|"second")} [weapon]  which weapon of a two-weapon attack; asked when not given
   * @param {?{token: TokenDocument, hits: ?number, beside: boolean}} [moved]  somebody else takes the hit
   *   (helpers/hit-talents.js); beside: one hit of several, so the first target's window stays open next to this one
   */
  static async show(message, weapon = null, moved = null) {
    const openKey = moved?.beside ? `${message.id}:${moved.token.uuid}` : message.id;
    if (ApplyDamage._openDialogs.has(openKey)) {
      ApplyDamage._openDialogs.get(openKey)?.bringToFront?.();
      return;
    }

    // A two-weapon attack (helpers/two-weapon.js): each weapon's hits are applied on their own, with
    // that weapon's damage and qualities, so ask which one first.
    const pair = TwoWeapon.of(message);
    if (pair && !weapon) {
      ApplyDamage._openDialogs.set(message.id, null);
      try {
        weapon = await TwoWeapon.pickWeapon(message, "damage");
      } finally {
        ApplyDamage._openDialogs.delete(message.id);
      }
      if (!weapon) return;
    }
    const second = Boolean(pair) && weapon === "second";

    // The weapon attack chat message embeds the rendered/adjusted weapon data
    // directly on the roll (see modules/dice/roll.js render() — it assigns
    // item.toObject + computed details onto roll.data). That copy already has
    // doNotSubmit.qualities with totalRanks and damage.adjusted, so we don't
    // need to re-resolve the live item via fromUuid — which can fail when the
    // item lived on an unlinked-token actor or was deleted.
    const itemData = second ? pair.data : message.rolls?.[0]?.data;
    if (!itemData) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyDamage.ItemMissing"));
      return;
    }

    // The current target, else the one the attack was rolled against, else a selected token (see attack-target.js).
    const target = moved?.token ?? attackTarget(message);
    if (!target) {
      ui.notifications.warn(game.i18n.localize(ownTargetsOnly(message) ? "SWFFG.ApplyDamage.NoOwnTarget" : "SWFFG.ApplyDamage.NoTarget"));
      return;
    }
    // Spitfire, Guns Blazing (Improved), and a hit going somewhere it may not reach
    const twoWeaponNotes = pair ? TwoWeapon.damageNotes(message, second ? "second" : "primary", target, itemData) : [];
    const a = target.actor;
    const type = a?.type;
    // a vehicle's ram (helpers/ramming.js): people and creatures only, and not after the driver took the Critical instead
    const ram = Ramming.of(message);
    if (ram) {
      // held open while it may ask, so a second click cannot stack a second dialog behind the question
      ApplyDamage._openDialogs.set(message.id, null);
      let go;
      try {
        go = await Ramming.checkDamage(message, a);
      } finally {
        ApplyDamage._openDialogs.delete(message.id);
      }
      if (!go) return;
    }

    let woundLabel, strainLabel, soakValue, soakWord, woundPath, strainPath, canChoosePool;
    if (type === "vehicle") {
      canChoosePool = true;
      woundLabel = game.i18n.localize("SWFFG.VehicleHullTrauma");
      strainLabel = game.i18n.localize("SWFFG.VehicleHullStrain");
      soakWord = "armour";
      soakValue = Number(a.system.stats?.armour?.value) || 0;
      woundPath = "system.stats.hullTrauma.value";
      strainPath = "system.stats.systemStrain.value";
    } else if (type === "minion" || type === "rival" || (["character", "nemesis"].includes(type) && strainTrack(a, true) !== "strain")) {
      // Minions and rivals have no strain track, and neither does a nemesis (or character) whose
      // Strain Threshold has been switched off in its sheet options.
      canChoosePool = false;
      woundLabel = game.i18n.localize("SWFFG.Wounds");
      strainLabel = null;
      soakWord = "soak";
      soakValue = Number(a.system.stats?.soak?.value) || 0;
      woundPath = "system.stats.wounds.value";
      strainPath = null;
    } else if (type === "character" || type === "nemesis") {
      canChoosePool = true;
      woundLabel = game.i18n.localize("SWFFG.Wounds");
      strainLabel = game.i18n.localize("SWFFG.Strain");
      soakWord = "soak";
      soakValue = Number(a.system.stats?.soak?.value) || 0;
      woundPath = "system.stats.wounds.value";
      strainPath = "system.stats.strain.value";
    } else {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyDamage.UnsupportedActor"));
      return;
    }

    // Damage and qualities are read straight from the chat-embedded item data.
    const itemSystem = itemData.system || {};
    const baseDamage = shownStat(itemSystem.damage);
    // A device built by Improvised Detonation already counts the successes of the check that built it.
    const successes = hasFixedDamage(itemData) ? 0 : Number(message.rolls?.[0]?.ffg?.success) || 0;
    // Weak Core: damage the GM took off each hit with threat (helpers/item-rules.js)
    const damageDown = Math.max(0, parseInt(message.getFlag(game.system.id, "spend")?.damageDown, 10) || 0);
    // Ionizing Coils against a droid and the like (helpers/gear-rules.js)
    const gearDamage = [...GearRules.damageAgainst(itemData, a), ...Traits.damage(TalentAutomation.attacker(message), itemData)];
    for (const entry of gearDamage) twoWeaponNotes.push({ text: `${entry.name}: ${game.i18n.format("SWFFG.GearRules.Damage.against", { count: entry.damage > 0 ? `+${entry.damage}` : entry.damage, name: a.name })}` });
    const autoDamage = Math.max(0, baseDamage + successes - damageDown + gearDamage.reduce((sum, entry) => sum + entry.damage, 0));
    // Made to Kill: no strain damage; Static Charged: wounds bring 1 strain; Trainer's Mark (helpers/item-rules.js)
    const itemRules = ItemRules.damageRulesOf(message, itemData).rules;
    if (itemRules.madeToKill) canChoosePool = false;

    // Pierce / Breach and the scale rules (shared with Blast, see scaleProfile below)
    const profile = scaleProfile(itemData, type === "vehicle");
    const { isVehicleTarget, armourMultiplier, scaleDamageMultiplier, scaleDownDivisor, autoPierce } = profile;
    if (profile.antiVehicle) twoWeaponNotes.push({ text: game.i18n.localize("SWFFG.ApplyDamage.AntiVehicleHint") });

    const damageLabel = game.i18n.localize("SWFFG.ApplyDamage.DamagePerHit");
    const hitsLabel = game.i18n.localize("SWFFG.ApplyDamage.Hits");
    const applyToLabel = game.i18n.localize("SWFFG.ApplyDamage.ApplyTo");
    // Against a vehicle the field spends Breach ranks against Armour, so label it accordingly
    // rather than calling it Pierce, which does not apply to Armour at all.
    const pierceLabel = isVehicleTarget
      ? game.i18n.localize("SWFFG.ApplyDamage.BreachRanks")
      : game.i18n.localize("SWFFG.Pierce");
    const blockLabel = game.i18n.localize("SWFFG.ApplyDamage.BlockDeflect");
    const blockUsesLabel = game.i18n.localize("SWFFG.ApplyDamage.BlockUses");
    const strainPerUseLabel = game.i18n.localize("SWFFG.ApplyDamage.StrainPerUse");
    const reductionLabel = game.i18n.localize("SWFFG.ApplyDamage.Reduction");
    const applyLabel = game.i18n.localize("SWFFG.ApplyDamage.Apply");
    const cancelLabel = game.i18n.localize("SWFFG.ApplyDamage.Cancel");
    // Which track the damage lands on. This is a plain <select> row in the same grid as every other
    // field rather than the pair of .form-group radios it used to be: the radios stopped showing up
    // once the form grew, and a row here cannot be laid out away by dialog form styling.
    // A Stun Damage weapon deals its damage as strain, and an Ion weapon deals it to a vehicle's
    // system strain, so open on that track instead of making the GM switch it every time.
    const strainFirst = !itemRules.madeToKill && WeaponQualities.defaultDamagePool(itemData, isVehicleTarget, a) === "strain";
    const poolRow = canChoosePool
      ? `<label>${applyToLabel}:</label>
         <select name="pool" style="width:100%;">
           <option value="wounds" ${strainFirst ? "" : "selected"}>${woundLabel}</option>
           <option value="strain" ${strainFirst ? "selected" : ""}>${strainLabel}</option>
         </select>`
      : `<label>${applyToLabel}:</label>
         <div><strong>${woundLabel}</strong></div>`;
    // Extra hits bought from Spend Results (Auto-fire, Linked) are resolved as their own hits here,
    // each against soak, which is exactly what the Hits field already does.
    let defaultHits = 1 + (Math.max(0, parseInt(message.getFlag(game.system.id, "spend")?.extraHits, 10)) || 0);
    // A two-weapon attack counts each weapon's hits apart, and what Apply Damage has applied of them,
    // so hits shared out between targets (Spitfire) default to the ones still to go.
    if (pair) {
      const hits = TwoWeapon.hits(message);
      defaultHits = second ? Math.max(1, hits.second - hits.appliedSecond) : Math.max(1, hits.primary - hits.appliedPrimary);
    }
    if (moved?.hits) defaultHits = moved.hits;

    const blockOptions = BLOCK_TIERS.map((t) => `<option value="${t.value}">${game.i18n.localize(t.label)}</option>`).join("");
    const strainOptions = STRAIN_PER_USE_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join("");

    // Soft Spot, Targeted Blow, Walk the Walk, There Are More Of Us: a Destiny Point for damage on one hit
    const attacker = TalentAutomation.enabled ? TalentAutomation.attacker(message) : null;
    const damageTalents = attacker ? TalentAttacks.damageTalents(message, attacker, itemData) : [];
    // the defender's side: Heroic Resilience, Stronger Than Flesh (Supreme), Hold Together, Barrel Roll (helpers/talent-reactions.js)
    const defenceTalents = TalentAutomation.enabled ? TalentReactions.damageTalents(a, { message, tokenUuid: target.uuid }) : [];
    // what the target's armour does against this kind of hit (helpers/gear-rules.js)
    const gearRows = GearRules.defenceRows(a, itemData);
    // Protect on the target, and what its committed dice take off every hit (helpers/force-effects.js)
    const protections = ForceEffects.protections(a);
    // signature abilities: a soak to ignore, hits to halve, Peerless Interception (helpers/signature-rules.js)
    const abilities = TalentAutomation.enabled ? SignatureRules.damageState(a, attacker, itemData) : {};

    // Get Away From da Boss!: the one guarding the target may Block or Deflect for it (helpers/pc-abilities.js)
    const guard = PcAbilities.blocker(a);
    const guardRow = guard
      ? `<label>${escapeHTML(game.i18n.localize("SWFFG.UniqueAbilities.Damage.BlockedBy"))}:</label>
        <select name="blockBy" style="width:100%;"><option value="">${escapeHTML(a.name)}</option><option value="guard">${escapeHTML(guard.name)}</option></select>`
      : "";

    const notes = twoWeaponNotes
      .map((note) => `<p style="margin:0 0 6px;${note.warning ? " color:#b5651d;" : ""}"><i class="fa-solid ${note.warning ? "fa-triangle-exclamation" : "fa-circle-info"}"></i> ${escapeHTML(note.text)}</p>`)
      .join("");
    const content = `${notes}
      <div style="display:grid; grid-template-columns: 170px 1fr; gap:6px 10px; align-items:center;">
        ${poolRow}
        <label>${hitsLabel}:</label>
        <input type="number" name="hits" value="${defaultHits}" min="1" style="width:100%;"/>
        <label>${damageLabel}:</label>
        <input type="number" name="damage" value="${autoDamage}" min="0" style="width:100%;"/>
        <label>${pierceLabel}:</label>
        <input type="number" name="pierce" value="${autoPierce}" min="0" style="width:100%;"/>
        <label>${blockLabel}:</label>
        <select name="block" style="width:100%;">${blockOptions}</select>
        <label>${blockUsesLabel}:</label>
        <input type="number" name="blockUses" value="1" min="0" style="width:100%;"/>
        <label>${strainPerUseLabel}:</label>
        <select name="strainPerUse" style="width:100%;">${strainOptions}</select>
        ${guardRow}
        <label>${reductionLabel}:</label>
        <input type="number" name="reduction" value="${ForceEffects.reduction(a)}" min="0" style="width:100%;"/>
      </div>
      ${TalentAttacks.damageTalentsHTML(damageTalents)}
      ${TalentReactions.damageTalentsHTML(defenceTalents)}
      ${GearRules.damageHTML(gearRows)}
      ${ForceEffects.protectHTML(protections)}
      ${SignatureRules.damageHTML(abilities)}
    `;

    const weaponName = itemData.name || itemSystem.name || "weapon";
    const title = game.i18n.format("SWFFG.ApplyDamage.DialogTitle", { name: a.name });

    // Guards a rapid double-click (or Enter + click) on the Apply button from
    // running the callback -- and deducting the damage -- twice.
    let submitted = false;

    // whoever plays the target is asked for Block / Deflect and the like while the window is open (helpers/block-prompt.js)
    let callOffBlock = null;
    let waiting = null;
    // somebody else takes the hit: the whole attack in this window's place, or one hit of it beside it
    const moveHit = async (token, all) => {
      const weaponKey = second ? "second" : "primary";
      const field = ApplyDamage._openDialogs.get(openKey)?.element?.querySelector('[name="hits"]');
      const count = Math.max(1, parseInt(field?.value, 10) || 1);
      if (all) {
        await ApplyDamage._openDialogs.get(openKey)?.close();
        await waiting;
        await cardDrawn(message);
        // not awaited: it is open until that damage is applied
        ApplyDamage.show(message, weaponKey, { token, hits: count, beside: Boolean(moved?.beside) });
        return;
      }
      if (field) field.value = String(Math.max(1, count - 1));
      ApplyDamage.show(message, weaponKey, { token, hits: 1, beside: true });
    };
    const askBlock = (root) => BlockPrompt.attach(root, {
      message,
      token: target.document ?? target,
      actor: a,
      guard,
      itemData,
      attacker: message.speaker?.alias ?? "",
      attackerActor: attacker ?? TalentAutomation.attacker(message),
      hits: defaultHits,
      // one hit beside the attack's others, or the hit of one weapon out of two: the rest of the attack stays with its target
      partial: Boolean(moved?.beside) || (Boolean(pair) && (second || TwoWeapon.hits(message).second > 0)),
      ticks: defenceTalents,
      moveHit,
      interception: abilities.interception ?? null,
      preview: (blocked) => {
        const { scaledDamage, applied } = resolveHitDamage(autoDamage, soakValue, autoPierce, profile, blocked + ForceEffects.reduction(a));
        return { incoming: scaledDamage, applied };
      },
    });

    ApplyDamage._openDialogs.set(openKey, null);
    waiting = DialogV2.wait({
      window: { title },
      position: { width: 420 },
      content,
      render: (_event, dialog) => {
        ApplyDamage._openDialogs.set(openKey, dialog);
        callOffBlock ??= askBlock(dialog.element);
      },
      buttons: [
        {
          action: "apply",
          icon: "fas fa-burst",
          label: applyLabel,
          default: true,
          callback: async (event, button, dialog) => {
            if (submitted) return;
            submitted = true;
            // applied without waiting: an answer now would be too late
            callOffBlock?.();
            const root = dialog.element;
            const num = (name, min, fallback) => Math.max(min, parseInt(root.querySelector(`[name="${name}"]`)?.value, 10) || fallback);
            const hits = num("hits", 1, 1);
            const damage = num("damage", 0, 0);
            const pierce = num("pierce", 0, 0);
            let reduction = num("reduction", 0, 0);
            const block = num("block", 0, 0);
            let interception = block > 0 ? abilities.interception : null;
            let blockValue = block + (interception?.extra ?? 0);
            // Block / Deflect is declared per incoming hit, so it can never be
            // spent more times than there are hits to spend it on.
            let blockUses = blockValue > 0 ? Math.min(num("blockUses", 0, 0), hits) : 0;
            let strainPerUse = num("strainPerUse", 1, 3);
            // Reduce Strain: only the first use in a round costs any
            let paidUses = interception?.strain ? Math.min(blockUses, interception.free ? 0 : 1) : blockUses;
            let blockStrain = paidUses * strainPerUse;
            let blockedBy = guard && blockStrain && root.querySelector('[name="blockBy"]')?.value === "guard" ? guard : null;
            let blockName = game.i18n.localize(BLOCK_TIERS.find((t) => t.value === block)?.name ?? "SWFFG.ApplyDamage.BlockNone");

            // the defender's talents first: a Destiny Point each, for soak or (Hold Together) system strain
            let defence = { soak: 0, holdTogether: false, barrel: null, lines: [] };
            if (defenceTalents.length) {
              try {
                defence = await TalentReactions.payDamageTalents(root, defenceTalents);
              } catch (err) {
                ui.notifications.warn(err?.message || game.i18n.localize("SWFFG.TalentAttacks.Errors.Failed"));
                submitted = false;
                return;
              }
            }
            // Barrel Roll is a vehicle's Block: it takes damage off before Armour, for one price however many hits it covers
            if (defence.barrel) {
              interception = null;
              blockedBy = null;
              blockValue = defence.barrel.value;
              blockUses = defence.barrel.all ? hits : 1;
              paidUses = 1;
              strainPerUse = defence.barrel.strain;
              blockStrain = defence.barrel.strain;
              blockName = "Barrel Roll";
            }
            // Pressure Point: strain instead of wounds, soak ignored (helpers/talent-upgrades.js)
            const pressure = Boolean(strainPath && root.querySelector('[name="talentdmg-pressurePoint"]')?.checked);
            const pool = (defence.holdTogether || pressure) && strainPath ? "strain" : (canChoosePool ? root.querySelector('select[name="pool"]')?.value : "wounds") || "wounds";
            const path = pool === "strain" ? strainPath : woundPath;
            const poolLabel = pool === "strain" ? strainLabel : woundLabel;
            if (!path) {
              ui.notifications.warn(game.i18n.localize("SWFFG.ApplyDamage.UnsupportedActor"));
              return;
            }

            // Crossing scales upward: a ship-scale weapon striking a personal-scale target hits far
            // harder than its printed damage. Scale first, so Block / Deflect and Damage Reduction
            // then come off the real incoming figure rather than the unscaled one.
            const gear = GearRules.readDamage(root, gearRows, pool === "strain");
            reduction += gear.less;
            const scaled = (value) => (gear.half ? Math.ceil(scaleHit(value, profile) / 2) : scaleHit(value, profile));
            const scaledDamage = scaled(damage);
            // For a vehicle, `pierce` here holds Breach ranks and `soakValue` holds Armour points:
            // subtract Breach from Armour first, then convert to soak-equivalent via the scale
            // multiplier (x10 vs a personal weapon, x1 vs a ship weapon). For every other target
            // the multiplier is 1 and this is the original soak-minus-pierce calculation.
            const noSoak = Boolean(abilities.noSoak && root.querySelector('[name="signatureNoSoak"]')?.checked);
            const effectiveSoak = noSoak || gear.noSoak || pressure ? 0 : Math.max(0, soakValue + defence.soak + gear.soak - pierce) * armourMultiplier;

            // Every hit is resolved on its own: soak and Damage Reduction apply to each one, and
            // Block / Deflect only to the hits it was actually spent on. That is what makes
            // Autofire / Linked correct -- five hits of 8 against soak 5 is 15, not 40 - 5.
            const resolveHit = (mitigation, incoming = scaledDamage) => {
              const afterMitigation = Math.max(0, incoming - mitigation - reduction);
              const unsoaked = Math.max(0, afterMitigation - effectiveSoak);
              // Crossing scales downward: a personal-scale weapon must land 10 unsoaked damage on
              // a vehicle to register a single point. Anything short of that bounces off entirely,
              // so this floors rather than rounds.
              const applied = scaleDownDivisor > 1 ? Math.floor(unsoaked / scaleDownDivisor) : unsoaked;
              return { unsoaked, applied };
            };
            const blockedHit = resolveHit(blockValue);
            const plainHit = resolveHit(0);
            const plainHits = hits - blockUses;
            let applied = blockUses * blockedHit.applied + plainHits * plainHit.applied;

            // the talents' damage on one hit (an unblocked one when there is one), paid with Destiny Points first
            const talentDamage = TalentAttacks.readDamageTalents(root, damageTalents);
            let talentLines = [];
            let talentHit = null;
            if (talentDamage.chosen.length) {
              try {
                talentLines = await TalentAttacks.payDamageTalents(attacker, talentDamage.chosen, message, itemData);
              } catch (err) {
                ui.notifications.warn(err?.message || game.i18n.localize("SWFFG.TalentAttacks.Errors.Failed"));
                submitted = false;
                return;
              }
              const mitigation = plainHits > 0 ? 0 : blockValue;
              talentHit = resolveHit(mitigation, scaled(damage + talentDamage.total));
              applied += talentHit.applied - (plainHits > 0 ? plainHit.applied : blockedHit.applied);
            }

            // Protect takes its damage off one hit, the talents' one when there is one
            const protect = ForceEffects.readProtect(root, protections);
            const hitDamage = talentHit ? scaled(damage + talentDamage.total) : scaledDamage;
            if (protect) {
              const mitigation = plainHits > 0 ? 0 : blockValue;
              const before = talentHit ?? (plainHits > 0 ? plainHit : blockedHit);
              applied += resolveHit(mitigation + protect.amount, hitDamage).applied - before.applied;
            }

            // Reactive Plating: the encounter's first hit only
            if (gear.once) {
              const mitigation = (plainHits > 0 ? 0 : blockValue) + (protect?.amount ?? 0);
              applied += resolveHit(mitigation + gear.once, hitDamage).applied - resolveHit(mitigation, hitDamage).applied;
            }

            // Unmatched Protection halves hits, rounded up, before soak: the biggest one first, then plain ones, then blocked
            const halved = abilities.halve ? Math.min(num("signatureHalve", 0, 0), abilities.halve.left, hits) : 0;
            const abilityLines = [];
            if (halved) {
              const mitigation = (plainHits > 0 ? 0 : blockValue) + (protect?.amount ?? 0) + gear.once;
              applied += resolveHit(mitigation, Math.ceil(hitDamage / 2)).applied - resolveHit(mitigation, hitDamage).applied;
              const plain = Math.min(halved - 1, Math.max(0, plainHits - 1));
              const half = Math.ceil(scaledDamage / 2);
              applied += plain * (resolveHit(0, half).applied - plainHit.applied) + (halved - 1 - plain) * (resolveHit(blockValue, half).applied - blockedHit.applied);
              abilityLines.push(game.i18n.format("SWFFG.Signature.Damage.Halved", { effect: abilities.halve.effect.name, count: halved }));
            }
            if (noSoak) abilityLines.push(game.i18n.format("SWFFG.Signature.Damage.NoSoakDone", { effect: abilities.noSoak.effect.name, name: a.name }));
            if (interception && blockUses) abilityLines.push(game.i18n.format("SWFFG.Signature.Damage.InterceptionDone", { effect: interception.effect.name, count: interception.extra }));

            const speaker = ChatMessage.getSpeaker({ token: target });

            // Strain paid for Block / Deflect lands on the defender's strain track regardless of
            // which track the damage itself went to. Minions and rivals have no strain track --
            // by the rules they suffer strain as wounds -- so their cost is routed to wounds
            // instead of being dropped. Where the cost and the damage share a path the bridge
            // merges them into a single update.
            const costPath = strainPath ?? woundPath;
            const costLabel = strainPath || blockedBy ? strainLabel : woundLabel;
            // Resolve, Bound Together: less strain than was dealt
            const steady = pool === "strain" ? involuntaryStrain(a, applied) : null;
            if (steady?.note) {
              applied = steady.amount;
              abilityLines.push(steady.note);
            }
            // Wracking Venom: whatever is suffered is two more
            if (applied > 0) applied += Substances.wracked(a);
            const deltas = [{ path, delta: applied }];
            if (blockStrain && !blockedBy) deltas.push({ path: costPath, delta: blockStrain });
            const ruleLines = [...abilityLines];
            if (itemRules.staticCharged && pool === "wounds" && applied > 0 && strainPath) {
              deltas.push({ path: strainPath, delta: 1 });
              ruleLines.push(game.i18n.format("SWFFG.ItemRules.StaticCharged", { name: a.name }));
            }

            // Detailed breakdown, stored on the public card rather than whispered up front. The
            // GM asks for it from the card's context menu (see registerContextMenu); most hits
            // never need it, and the log stays readable.
            const lines = [];
            lines.push(
              `<p>${game.i18n.format("SWFFG.ApplyDamage.GMDetails", {
                actorName: a.name,
                applied,
                poolLabel,
                weaponName,
                hits,
              })}</p>`
            );
            if (blockUses > 0) {
              lines.push(
                `<p>${game.i18n.format("SWFFG.ApplyDamage.BreakdownBlockedHit", {
                  count: blockUses,
                  blockName,
                  damage: scaledDamage,
                  block: blockValue,
                  reduction,
                  effectiveSoak,
                  soakWord,
                  perHit: blockedHit.applied,
                })}</p>`
              );
            }
            if (plainHits > 0) {
              lines.push(
                `<p>${game.i18n.format("SWFFG.ApplyDamage.BreakdownPlainHit", {
                  count: plainHits,
                  damage: scaledDamage,
                  reduction,
                  effectiveSoak,
                  soakWord,
                  perHit: plainHit.applied,
                })}</p>`
              );
            }
            lines.push(
              `<p>${game.i18n.format("SWFFG.ApplyDamage.BreakdownSoak", {
                pierce,
                soakWord,
                soak: soakValue,
                effectiveSoak,
              })}</p>`
            );
            if (blockUses > 0) {
              lines.push(
                `<p>${game.i18n.format(strainPath || blockedBy ? "SWFFG.ApplyDamage.BreakdownStrain" : "SWFFG.ApplyDamage.BreakdownStrainAsWounds", {
                  actorName: blockedBy?.name ?? a.name,
                  blockName,
                  uses: paidUses,
                  perUse: strainPerUse,
                  total: blockStrain,
                  costLabel,
                })}</p>`
              );
            }
            // When scales are crossed the headline figures do not add up on their own -- the
            // breakdown would read as if the printed damage were what landed -- so state the
            // conversion explicitly. The per-hit lines above already quote the post-scale figure.
            if (scaleDamageMultiplier > 1) {
              lines.push(
                `<p>${game.i18n.format("SWFFG.ApplyDamage.ScaleUpNote", {
                  raw: damage,
                  scaled: scaledDamage,
                  multiplier: scaleDamageMultiplier,
                })}</p>`
              );
            } else if (profile.antiVehicle) {
              lines.push(`<p>${game.i18n.format("SWFFG.ApplyDamage.AntiVehicleNote", { raw: damage, scaled: scaledDamage })}</p>`);
            } else if (scaleDownDivisor > 1) {
              lines.push(
                `<p>${game.i18n.format("SWFFG.ApplyDamage.ScaleDownNote", {
                  unsoaked: plainHits > 0 ? plainHit.unsoaked : blockedHit.unsoaked,
                  divisor: scaleDownDivisor,
                  applied: plainHits > 0 ? plainHit.applied : blockedHit.applied,
                  poolLabel,
                })}</p>`
              );
            }
            if (protect) lines.push(`<p>${escapeHTML(game.i18n.format("SWFFG.ForceEffects.Damage.Reduced", { name: protect.name, count: protect.amount }))}</p>`);
            if (talentHit) lines.push(`<p>${escapeHTML(game.i18n.format("SWFFG.TalentAttacks.Damage.Breakdown", { talents: talentDamage.chosen.map((entry) => `${entry.talent} +${entry.damage}`).join(", "), perHit: talentHit.applied }))}</p>`);
            const breakdown = { speaker, content: lines.join("") };

            try {
              // Writes to the target actor; when the clicking player does not own
              // the target, this forwards to the active GM (see gm-bridge.js).
              const result = await applyToTargetActor(a, { type: "damage", path, delta: applied, deltas });
              if (!result) return;
              if (blockedBy) await applyToTargetActor(blockedBy, { type: "damage", path: `system.stats.${strainTrack(blockedBy, true)}.value`, delta: blockStrain });
            } catch (err) {
              CONFIG.logger?.warn?.("ApplyDamage: actor.update failed", err);
              ui.notifications.warn(game.i18n.localize("SWFFG.ApplyDamage.TargetGone"));
              return;
            }

            // Public line for everyone. Reports the wounds actually applied
            // (post soak/block/reduction) so it matches the target's bar; the
            // math itself rides along in a flag and is only revealed on request.
            let publicContent = `<p>${game.i18n.format(hits > 1 ? "SWFFG.ApplyDamage.PublicMessageHits" : "SWFFG.ApplyDamage.PublicMessage", {
              actorName: a.name,
              damage: applied,
              poolLabel,
              weaponName,
              hits,
            })}</p>`;
            if (pool === "strain" && applied > 0) {
              const mark = await ItemRules.trainersMark(message, itemData).catch(() => null);
              if (mark) ruleLines.push(mark);
            }
            // Protect used up, or its hit sent back (helpers/force-effects.js)
            if (protect) {
              const shooter = attacker ?? TalentAutomation.attacker(message);
              ruleLines.push(...(await ForceEffects.useProtect(a, protect, { incoming: hitDamage, attacker: shooter }).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: Protect failed", err) ?? [])));
            }
            // Swing 'Em Right Round: the body swung is hurt as well
            const swung = await PcAbilities.swungDamage(itemData, damage, hits).catch(() => null);
            if (swung) ruleLines.push(swung);
            // Reactive Plating spent, a tractor beam's hold, Blast Knuckles' strain
            ruleLines.push(...(await GearRules.defenceUsed(gear.chosen).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: gear failed", err) ?? [])));
            ruleLines.push(...(await GearRules.afterDamage({ attacker: attacker ?? TalentAutomation.attacker(message), target: a, itemData }).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: gear failed", err) ?? [])));
            if (ruleLines.length) publicContent += ruleLines.map((line) => `<p><i class="fa-solid fa-gear"></i> ${escapeHTML(line)}</p>`).join("");
            if (talentLines.length) publicContent += talentLines.map((line) => `<p><i class="fa-solid fa-star"></i> ${escapeHTML(line)}</p>`).join("");
            if (defence.lines.length) publicContent += defence.lines.map((line) => `<p><i class="fa-solid fa-shield-heart"></i> ${escapeHTML(line)}</p>`).join("");
            if (blockStrain) {
              publicContent += `<p>${game.i18n.format("SWFFG.ApplyDamage.PublicStrain", {
                actorName: blockedBy?.name ?? a.name,
                cost: blockStrain,
                costLabel,
                blockName,
                uses: defence.barrel ? 1 : blockUses,
              })}</p>`;
            }
            await ChatMessage.create({
              speaker,
              content: publicContent,
              flags: { [game.system.id]: { damageBreakdown: breakdown } },
            });
            if (halved) await SignatureRules.countRound(a, abilities.halve.effect, halved).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: could not count a halved hit", err));
            if (interception?.strain && blockUses) await SignatureRules.countRound(a, interception.effect, blockUses, interception.kind).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: could not count a use", err));
            // once per attack, and what Barrel Roll (Supreme) answers in Spend Results
            if (defence.barrel) {
              await HitTalents.recordBarrelRoll(message, target.uuid).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: could not record Barrel Roll", err));
              // the Ion rules below read the card's qualities
              await cardDrawn(message);
            }
            if (pair) await TwoWeapon.recordApplied(message, second ? "second" : "primary", hits);
            // the ram's damage is taken, so its Critical in place of it no longer is
            if (ram) await Ramming.mark(message, "damage");
            // Fire Discipline: every hit inflicts system strain as well
            await CrewActions.afterDamage(message, { weapon: fromUuidSync(itemData?.flags?.starwarsffg?.uuid ?? itemData?.flags?.starwarsffg?.ffgUuid ?? "", { strict: false }), target: a, hits });
            // damage through to a vehicle lets a personal Ion weapon hit a component (helpers/ion.js)
            if (applied > 0 && a.type === "vehicle") {
              await IonRules.recordVehicleDamage(message, a);
              // and lets the attack Sunder the vehicle (helpers/sunder.js)
              await Sunder.recordVehicleDamage(message, a);
            }
            // Overkill: past the wound threshold, the last hit's damage through soak may go on to another foe
            if (attacker && applied > 0 && pool !== "strain") {
              // the talent: the incapacitating hit's damage minus this target's soak, as a hit the other foe soaks
              const last = plainHits > 0 ? plainHit : blockedHit;
              await TalentAttacks.offerOverkill(message, { attacker, target, itemData, damage: last.unsoaked, pierce }).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: Overkill failed", err));
            }
            // Mind Bleed, Martyrdom, Return Fire! on an incapacitation; Don't Shoot The Messenger on any hit (helpers/talent-reactions.js)
            if (attacker) await TalentReactions.afterDamage(message, { attacker, target, applied, pool }).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: talent reactions failed", err));
            // The Harder They Fall: the Critical a hit on a vehicle or droid brings by itself
            if (attacker && applied > 0 && pool !== "strain" && SignatureRules.autoCrit(attacker, a)) {
              const { ApplyCrit } = await import("./apply-crit.js");
              // what was recorded on the card just now (Ion, Sunder, Barrel Roll) drops its qualities until it is drawn again
              await cardDrawn(message);
              await ApplyCrit.show(message, { automatic: true }).catch((err) => CONFIG.logger?.warn?.("ApplyDamage: the automatic Critical failed", err));
            }
          },
        },
        {
          action: "cancel",
          icon: "fas fa-times",
          label: cancelLabel,
        },
      ],
      rejectClose: false,
    }).finally(() => {
      ApplyDamage._openDialogs.delete(openKey);
      callOffBlock?.();
    });
  }
}
