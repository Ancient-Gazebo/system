/**
 * Two-Weapon Combat: one combined check that attacks with a weapon in each hand.
 *
 * The rules (core rulebooks, "Two-Weapon Combat"):
 *   - The weapon the attack was opened with is the primary weapon; the other is picked in the roll
 *     dialog's Second Weapon dropdown. The table has ruled out the "one-handed" limit, so any
 *     personal weapon the character carries can be picked.
 *   - The pool uses the lower of the two weapons' skills and the lower of their characteristics. The
 *     dialog sets its own skill / characteristic dropdowns to that pair, so a later change by hand
 *     still works the usual way.
 *   - The difficulty is that of the harder of the two checks (range, the situation, a damaged weapon,
 *     Cumbersome), +1 when both weapons use the same skill and +2 when they do not.
 *   - A success hits with the primary weapon. Spend Results then offers the hit with the second weapon
 *     for 2 advantage or a triumph, and once that is bought, the second weapon's Critical rating and
 *     active qualities as well. Each hit deals its weapon's damage plus the uncanceled successes.
 *
 * Table rulings and talents (matched by name, from the world's data set):
 *   - Paired Weapons (attachment): on BOTH weapons, the second hit costs 1 advantage instead of 2.
 *   - Guns Blazing: with two Ranged (Light) weapons, a tick box in the roll dialog: 2 strain, charged
 *     when the roll is made, to skip the +1 difficulty.
 *   - Martial Prowess (helpers/martial-prowess.js): used on both weapons, each paid for. The lower skill
 *     and whether both weapons use the same one are read with it in place.
 *   - Spitfire: with two Ranged (Light) weapons, additional hits may go to other targets within range
 *     of the weapon making the hit. Apply Damage says so, and checks that range.
 *   - Versatile Fighter: with two weapons of different skills, a tick box in the roll dialog: 2 strain, charged
 *     when the roll is made, to skip the +2 difficulty and roll the primary weapon's own skill, better or worse
 *     ("either skill, but that weapon must be the primary weapon": attack with the other one to use its skill).
 *   - Versatile Fighter (Improved): with two weapons of different skills, what Spitfire does.
 *   - Guns Blazing (Improved): once per encounter, 4 advantage or a triumph for an extra hit with the
 *     primary weapon, which must go to a different enemy. A Spend Results option; using it marks the
 *     talent used for the encounter, as its Use button does (helpers/talent-uses.js).
 *
 * Where it lives:
 *   - the dialog's choice: `app._twoWeapon` on the roll dialog (RollBuilderFFG);
 *   - the roll: `RollFFG#twoWeapon` (serialized with it), a plain copy of the second weapon as
 *     `getItemDetails` builds it, refreshed from the live weapon whenever the card is drawn, as the
 *     primary weapon's copy is;
 *   - the second hit and its extra hits: `secondHits` in the Spend Results record on the message;
 *   - the hits Apply Damage has applied so far: `flags.starwarsffg.twoWeaponApplied` on the message.
 * Attack Boosts change the primary weapon only. Killer Instincts' Pierce (helpers/improvised-weapons.js)
 * reaches the second weapon too: it is kept on the pair as `boosts` and laid over every copy built of it.
 * So does the special ammo loaded in the second weapon (integrations/special-ammo.js): its damage, Critical
 * and qualities, kept on the pair as `specialAmmo`, act on the second weapon's hits. Its dice stay out of
 * the combined check, as the second weapon's own qualities do; FFG Enhancements spends its round.
 */
import { shownStat } from "./shown-stat.js";
import RollProfiles from "./roll-profiles.js";
import RangeBands, { RANGE_BANDS } from "./range-bands.js";
import AttackModifiers from "./attack-modifiers.js";
import WeaponQualities, { CRIT_ACTIVATION_MAX, hasFixedDamage } from "./weapon-qualities.js";
import TalentUses from "./talent-uses.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";
import AttackBoosts from "./attack-boosts.js";
import ImprovisedWeapons from "./improvised-weapons.js";
import { attackerActor } from "./attack-target.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import WeaponAmmo from "./weapon-ammo.js";
import { workingAttachments } from "./working-attachments.js";
import MartialProwess, { MARTIAL_PROWESS } from "./martial-prowess.js";
import ItemRules from "./item-rules.js";
import WeaponTiming from "./weapon-timing.js";
import TalentAttacks from "./talent-attacks.js";
import TalentAutomation from "./talent-automation.js";

const SETTING = "enableTwoWeaponCombat";
/** The Spend Results options this adds. */
export const SECOND_HIT_OPTION = "twoWeaponHit";
export const SECOND_CRIT_OPTION = "criticalInjury2";
export const GUNS_BLAZING_IMPROVED_OPTION = "gunsBlazingImproved";
/** Talent names, as the data set spells them. */
const GUNS_BLAZING = "Guns Blazing";
const SPITFIRE = "Spitfire";
const GUNS_BLAZING_IMPROVED = "Guns Blazing (Improved)";
/** The key TalentUses marks a talent used under (its slug of the name). */
const GBI_USE_KEY = "guns-blazing-improved";
const GUNS_BLAZING_STRAIN = 2;
const VERSATILE_FIGHTER = "Versatile Fighter";
const VERSATILE_FIGHTER_IMPROVED = "Versatile Fighter (Improved)";
const VERSATILE_FIGHTER_STRAIN = 2;
const GBI_ADVANTAGE = 4;

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TwoWeapon.${key}`, data) : game.i18n.localize(`SWFFG.TwoWeapon.${key}`));

/** The setback value of a weapon's damage status: 1 a setback, 2-98 a difficulty, 99+ unusable. */
function damageStatus(item) {
  const status = item?.system?.status;
  if (!status || status === "None") return 0;
  const attribute = CONFIG.FFG.itemstatus?.[status]?.attributes?.find((entry) => entry.mod === "Setback");
  return Number(attribute?.value) || 0;
}

export default class TwoWeapon {
  /** @returns {boolean} whether the GM has the feature switched on */
  static get enabled() {
    try {
      return game.settings.get("starwarsffg", SETTING);
    } catch (err) {
      return false;
    }
  }

  /** Ranks of a talent an actor has, from every specialization tree and talent item (by name). */
  static talentRanks(actor, name) {
    const wanted = normalize(name);
    let ranks = 0;
    for (const talent of actor?.talentList ?? []) {
      if (normalize(talent?.name) !== wanted) continue;
      const rank = Number(talent.rank);
      ranks += Number.isFinite(rank) ? Math.max(0, rank) : 1;
    }
    return ranks;
  }

  /** @returns {boolean} whether a weapon carries the Paired Weapons attachment */
  static hasPairedWeapons(item) {
    return workingAttachments(item).some((attachment) => normalize(attachment?.name) === "pairedweapons");
  }

  /** @returns {boolean} whether a weapon's own skill is Ranged (Light), however it is spelled */
  static isRangedLight(item) {
    return normalize(item?.system?.skill?.value ?? item?.system?.skill) === "rangedlight";
  }

  /**
   * The weapons that can be the second weapon: the actor's other personal weapons that are not too
   * damaged to use, the equipped ones first.
   * @param {?Actor} actor
   * @param {?Item} primary
   * @returns {Item[]}
   */
  static candidates(actor, primary) {
    const out = [];
    for (const item of actor?.items ?? []) {
      if (item.type !== "weapon" || item.id === primary?.id) continue;
      if (damageStatus(item) >= 99) continue;
      // shut down by an Ion hit (helpers/ion.js)
      if (item.flags?.starwarsffg?.ionDisabled && game.settings.get("starwarsffg", "enableIonRules")) continue;
      // an improvised weapon that broke (helpers/improvised-weapons.js)
      if (ImprovisedWeapons.isBroken(item)) continue;
      out.push(item);
    }
    const equipped = (item) => (item.system?.equippable?.equipped ? 0 : 1);
    return out.sort((a, b) => equipped(a) - equipped(b) || a.name.localeCompare(b.name, game.i18n.lang));
  }

  /** @returns {boolean} whether a weapon has nothing left to fire (its own count, or its special ammo) */
  static outOfAmmo(item) {
    return !SpecialAmmo.usable(item);
  }

  /**
   * The difficulty of an attack with one weapon on its own: the measured range (Average without one),
   * the situation, a damaged weapon, Cumbersome and Unwieldy - what the roll dialog would open at for it.
   */
  static checkDifficulty(actor, actorData, weapon) {
    const range = RangeBands.attack(actor, weapon);
    const situation = AttackModifiers.personal(actor, weapon, { base: range?.difficulty ?? 2 });
    const status = damageStatus(weapon);
    const damaged = status > 1 && status < 99 ? 1 : 0;
    return Math.max(0, (range?.difficulty ?? 2) + (situation?.difficulty ?? 0)) + damaged + WeaponQualities.handlingPenalty(weapon, actorData);
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  /** @returns {?Actor} the actor rolling in a roll dialog */
  static _actor(app) {
    const document = app?.roll?.data?.document;
    if (document instanceof Actor) return document;
    return app?.roll?.item?.parent instanceof Actor ? app.roll.item.parent : null;
  }

  /** The roll dialog's primary weapon, when it is one this works with. */
  static _primary(app) {
    const item = app?.roll?.item;
    return item?.documentName === "Item" && item.type === "weapon" ? item : null;
  }

  /**
   * Everything the combined check needs, for a primary and a second weapon.
   * @param {RollBuilderFFG} app
   * @param {Item} second
   * @param {object} [options]
   * @param {boolean} [options.prowess]  whether Martial Prowess is used; as ticked in the dialog when left out
   */
  static plan(app, second, { prowess = MartialProwess.ticked(app) } = {}) {
    const actor = this._actor(app);
    const actorData = actor?.system ?? app?.roll?.data?.data ?? {};
    const primary = this._primary(app);
    const state = app?._twoWeapon ?? {};
    // the primary weapon as it would be rolled on its own: as the dialog had it before the second weapon
    const resolve = (weapon, before) => {
      const target = prowess ? MartialProwess.target(actor, weapon) : null;
      return RollProfiles.resolve(actorData, weapon, target ? { skill: target, characteristic: null } : before);
    };
    const p = resolve(primary, state.before ?? null);
    const s = resolve(second, null);
    const rank = (key) => Number(actorData?.skills?.[key]?.rank) || 0;
    const value = (key) => Number(actorData?.characteristics?.[key]?.value) || 0;
    const sameSkill = Boolean(p.skill) && p.skill === s.skill;
    const bothRangedLight = this.isRangedLight(primary) && this.isRangedLight(second);
    const versatile = Boolean(p.skill) && Boolean(s.skill) && !sameSkill && this.talentRanks(actor, VERSATILE_FIGHTER) > 0;
    const own = versatile && Boolean(state.versatile);
    return {
      skill: !own && s.skill && rank(s.skill) < rank(p.skill) ? s.skill : p.skill,
      characteristic: !own && s.characteristic && value(s.characteristic) < value(p.characteristic) ? s.characteristic : p.characteristic,
      sameSkill,
      versatile,
      increase: sameSkill ? 1 : 2,
      harder: Math.max(0, this.checkDifficulty(actor, actorData, second) - this.checkDifficulty(actor, actorData, primary)),
      bothRangedLight,
      gunsBlazing: bothRangedLight && this.talentRanks(actor, GUNS_BLAZING) > 0,
      paired: this.hasPairedWeapons(primary) && this.hasPairedWeapons(second),
    };
  }

  /** Take the difficulty this added to the pool back off. */
  static _reset(app) {
    const state = app?._twoWeapon;
    if (!state?.added) return;
    app.dicePool.difficulty = Math.max(0, app.dicePool.difficulty - state.added);
    state.added = 0;
  }

  /**
   * Put the combined check's extra difficulty on the pool. Called after the dialog rebuilt its pool (a
   * skill or characteristic change, which is also how a second weapon is picked) and after Guns Blazing
   * was ticked or unticked.
   * @param {RollBuilderFFG} app
   */
  static reapply(app) {
    const state = app?._twoWeapon;
    if (!state || state.locked) return;
    const second = this._actor(app)?.items?.get(state.id);
    if (!second) {
      app._twoWeapon = null;
      return;
    }
    const plan = this.plan(app, second);
    state.plan = plan;
    state.gunsBlazingApplied = Boolean(state.gunsBlazing && plan.gunsBlazing);
    state.versatileApplied = Boolean(state.versatile && plan.versatile);
    const before = app.dicePool.difficulty;
    app.dicePool.difficulty = Math.max(0, before + plan.harder + (state.gunsBlazingApplied || state.versatileApplied ? 0 : plan.increase));
    state.added = app.dicePool.difficulty - before;
    this._paint(app);
  }

  /** The skill and characteristic of the combined check, as the dialog's choices are now; null without a second weapon. */
  static pair(app) {
    const state = app?._twoWeapon;
    const second = state && !state.locked ? this._actor(app)?.items?.get(state.id) : null;
    if (!second) return null;
    const { skill, characteristic } = this.plan(app, second);
    return { skill, characteristic };
  }

  /** Work the combined check out again (Martial Prowess ticked or unticked). @returns {boolean} false without a second weapon */
  static replan(app) {
    const pair = this.pair(app);
    return pair ? this._setProfile(app, pair) : false;
  }

  /** Point the dialog's skill / characteristic dropdowns at a pair and let the dialog rebuild its pool. */
  static _setProfile(app, selection) {
    const root = app?.element;
    const skill = root?.querySelector(".roll-profile-skill");
    const characteristic = root?.querySelector(".roll-profile-characteristic");
    if (!skill || !characteristic) return false;
    skill.value = selection?.skill ?? "";
    characteristic.value = selection?.characteristic ?? "";
    // the dialog's own listener (jQuery) re-assembles the pool and then calls reapply
    $(skill).trigger("change");
    return true;
  }

  /**
   * The Second Weapon section of the roll dialog, above the dice. Its state lives on the dialog
   * (`app._twoWeapon`), so a re-render draws it back as it was.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    if (!this.enabled) return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-two-weapon")) return;
    const state = app._twoWeapon;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-two-weapon";

    // A pool sent by the GM already holds the combined check: say so, nothing to change.
    if (state?.locked) {
      panel.innerHTML = `<div class="ffg-quality-line"><i class="fa-solid fa-hand-fist"></i><span>${escapeHTML(t("Dialog.Sent", { weapon: state.name ?? "" }))}</span></div>`;
      anchor.before(panel);
      return;
    }

    const primary = this._primary(app);
    if (!primary || !app.profile?.rebuild) return;
    const candidates = this.candidates(this._actor(app), primary);
    if (!candidates.length) return;
    anchor.before(panel);
    this._draw(app, panel, candidates);

    panel.addEventListener("change", (event) => {
      const input = event.target;
      if (input.matches("select[data-two-weapon]")) this._choose(app, input.value);
      else if (input.matches("input[data-guns-blazing]")) {
        if (!app._twoWeapon) return;
        this._reset(app);
        app._twoWeapon.gunsBlazing = input.checked;
        this.reapply(app);
        app._initializeInputs($(app.element));
      } else if (input.matches("input[data-versatile-fighter]")) {
        if (!app._twoWeapon) return;
        this._reset(app);
        app._twoWeapon.versatile = input.checked;
        // the skill changes with it, so the dialog rebuilds its pool
        this.replan(app);
      }
    });
  }

  /** Draw the section's contents from the dialog's state. */
  static _draw(app, panel, candidates = this.candidates(this._actor(app), this._primary(app))) {
    const state = app._twoWeapon;
    const options = candidates
      .map((item) => {
        const notes = [];
        if (!item.system?.equippable?.equipped) notes.push(t("Dialog.NotEquipped"));
        const empty = this.outOfAmmo(item);
        if (empty) notes.push(t("Dialog.NoAmmo"));
        const label = notes.length ? `${item.name} (${notes.join(", ")})` : item.name;
        return `<option value="${escapeHTML(item.id)}" ${state?.id === item.id ? "selected" : ""} ${empty ? "disabled" : ""}>${escapeHTML(label)}</option>`;
      })
      .join("");
    const lines = [];
    const plan = state?.plan;
    if (state && plan) {
      const actorData = this._actor(app)?.system ?? {};
      lines.push(t(state.versatileApplied ? "Dialog.PoolVersatile" : "Dialog.Pool", {
        skill: RollProfiles.skillLabel(actorData, plan.skill),
        characteristic: RollProfiles.characteristicLabel(plan.characteristic),
      }));
      const increase = state.gunsBlazingApplied ? t("Dialog.GunsBlazingApplied") : state.versatileApplied ? t("Dialog.VersatileApplied") : t(plan.sameSkill ? "Dialog.SameSkill" : "Dialog.DifferentSkills", { count: plan.increase });
      lines.push(plan.harder ? t("Dialog.Harder", { count: plan.harder, increase }) : t("Dialog.Difficulty", { increase }));
      lines.push(t(plan.paired ? "Dialog.CostPaired" : "Dialog.Cost"));
    }
    const gunsBlazing = state && plan?.gunsBlazing
      ? `<label class="ffg-quality-autofire"><input type="checkbox" data-guns-blazing ${state.gunsBlazing ? "checked" : ""} /> ${escapeHTML(t("Dialog.GunsBlazing", { strain: GUNS_BLAZING_STRAIN, count: plan.increase }))}</label>`
      : "";
    const versatile = state && plan?.versatile
      ? `<label class="ffg-quality-autofire"><input type="checkbox" data-versatile-fighter ${state.versatile ? "checked" : ""} /> ${escapeHTML(t("Dialog.Versatile", { strain: VERSATILE_FIGHTER_STRAIN, count: plan.increase }))}</label>`
      : "";
    panel.innerHTML = `
      <label class="ffg-two-weapon-choice"><i class="fa-solid fa-hand-fist"></i> ${escapeHTML(t("Dialog.Label"))}
        <select data-two-weapon><option value="">${escapeHTML(t("Dialog.None"))}</option>${options}</select>
      </label>
      ${gunsBlazing}${versatile}
      ${lines.map((line) => `<div class="ffg-quality-line"><i class="fa-solid fa-angle-right"></i><span>${escapeHTML(line)}</span></div>`).join("")}`;
  }

  /** Repaint the section after the pool changed. */
  static _paint(app) {
    const panel = app?.element?.querySelector?.(".ffg-two-weapon");
    if (panel && !app._twoWeapon?.locked) this._draw(app, panel);
    // the second weapon's ammo dropdown comes and goes with it
    SpecialAmmo.paint(app);
    // and so do its Stun Setting and waits
    if (panel) WeaponTiming.decorateRollBuilder(app);
  }

  /** A second weapon picked (an id) or dropped (""). */
  static _choose(app, id) {
    const state = app._twoWeapon;
    if (!id) {
      if (!state) return;
      // Martial Prowess stays on the primary weapon
      const prowess = MartialProwess.ticked(app) ? MartialProwess.target(this._actor(app), this._primary(app)) : null;
      const before = prowess ? { skill: prowess, characteristic: null } : state.before;
      this._reset(app);
      app._twoWeapon = null;
      if (!this._setProfile(app, before)) app._initializeInputs($(app.element));
      this._paint(app);
      return;
    }
    const second = this._actor(app)?.items?.get(id);
    if (!second) return;
    this._reset(app);
    app._twoWeapon = {
      id,
      // what the dialog was set to before, to go back to when the second weapon is dropped again
      before: state?.before ?? app._talentChoices?.[MARTIAL_PROWESS]?.before ?? { skill: app._profileSelection?.skill ?? null, characteristic: app._profileSelection?.characteristic ?? null },
      gunsBlazing: state?.gunsBlazing ?? false,
      versatile: state?.versatile ?? false,
      added: 0,
    };
    const plan = this.plan(app, second);
    app._twoWeapon.plan = plan;
    // the rebuild this starts ends in reapply, which adds the difficulty
    if (!this._setProfile(app, { skill: plan.skill, characteristic: plan.characteristic })) {
      app._twoWeapon = null;
      ui.notifications.warn(t("Dialog.CannotRebuild"));
    }
  }

  /**
   * The second weapon as a pool sent to a player keeps it (plain data, uuids only).
   * @param {RollBuilderFFG} app
   */
  static sendable(app) {
    const state = app?._twoWeapon;
    if (!state) return null;
    if (state.locked) return { ...state, locked: undefined };
    const second = this._actor(app)?.items?.get(state.id);
    const plan = state.plan;
    if (!second || !plan) return null;
    return {
      uuid: second.uuid,
      name: second.name,
      sameSkill: plan.sameSkill,
      bothRangedLight: plan.bothRangedLight,
      paired: plan.paired,
      gunsBlazing: Boolean(state.gunsBlazingApplied),
      versatile: Boolean(state.versatileApplied),
    };
  }

  /** The dialog state for a pool that was sent with a second weapon. */
  static fromSent(sent) {
    if (!sent?.uuid) return null;
    return { ...sent, locked: true };
  }

  /**
   * What goes on the roll: the second weapon as the card and Apply Damage read it, and how the check
   * was made. null without a second weapon.
   * @param {RollBuilderFFG} app
   * @returns {Promise<?object>}
   */
  static async forRoll(app) {
    const state = app?._twoWeapon;
    if (!state) return null;
    const info = this.sendable(app);
    if (!info) return null;
    const second = await fromUuid(info.uuid);
    if (!second) return null;
    let data = second.toObject();
    data.system = await second.getItemDetails();
    const pair = { ...info };
    // Killer Instincts, when the second weapon is improvised or a Brawl weapon
    // and Stun Damage, when it is on its Stun Setting (helpers/weapon-timing.js)
    const boosts = await WeaponTiming.stunBoosts(app, second, await ImprovisedWeapons.secondWeaponBoosts(this._actor(app), second));
    // the special ammo loaded in the second weapon, with a round left (one each, when both weapons
    // fire the same ammo); under the boosts, as on the first weapon (dice/roll.js)
    const ammo = SpecialAmmo.forRoll(second, { sharedWith: SpecialAmmo.loaded(this._primary(app))?.id ?? null });
    if (ammo) {
      pair.specialAmmo = ammo;
      data = SpecialAmmo.applyToItemData(data, ammo);
    }
    if (boosts) {
      pair.boosts = boosts;
      data = AttackBoosts.applyToItemData(data, boosts);
    }
    return { ...pair, data };
  }

  /**
   * Once the roll is made: charge Guns Blazing's or Versatile Fighter's strain and the second weapon's round of ammunition.
   * @param {RollBuilderFFG} app
   * @param {ChatMessage} message
   * @param {RollFFG} roll
   */
  static async afterRoll(app, message, roll) {
    const pair = roll?.twoWeapon;
    if (!pair) return;
    const paid = pair.gunsBlazing ? { option: GUNS_BLAZING, count: GUNS_BLAZING_STRAIN } : pair.versatile ? { option: VERSATILE_FIGHTER, count: VERSATILE_FIGHTER_STRAIN } : null;
    if (paid) {
      const actor = this._actor(app);
      const track = strainTrack(actor, true);
      if (actor && track) {
        await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: paid.count });
        const data = {
          speaker: message?.speaker ?? ChatMessage.getSpeaker({ actor }),
          content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(game.i18n.format(track === "wounds" ? "SWFFG.AttackModifiers.PaidWounds" : "SWFFG.AttackModifiers.Paid", { name: actor.name, ...paid }))}</div></div>`,
        };
        const whisper = (message?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
        if (whisper.length) data.whisper = whisper;
        await ChatMessage.create(data);
      }
    }
    const second = await fromUuid(pair.uuid);
    if (WeaponAmmo.tracks(second)) {
      // an NPC's weapon fired by a player it was sent to: the GM takes the round off
      if (!second.isOwner && second.parent instanceof Actor) await applyToTargetActor(second.parent, { type: "roll-costs", ammoItemId: second.id });
      else if (second.isOwner) await WeaponAmmo.spend(second);
    }
  }

  /* -------------------------------------------- */
  /*  The roll and its card                       */
  /* -------------------------------------------- */

  /** Rebuild the stored copy of the second weapon from the live weapon, when it still exists. */
  static async refresh(pair) {
    if (!pair?.uuid) return pair;
    try {
      const item = await fromUuid(pair.uuid);
      if (!item) return pair;
      let data = item.toObject();
      data.system = await item.getItemDetails();
      // the special ammo it fired goes over the rebuilt copy as well
      if (pair.specialAmmo) data = SpecialAmmo.applyToItemData(data, pair.specialAmmo);
      // and the boosts kept with the pair (Killer Instincts)
      if (pair.boosts) data = AttackBoosts.applyToItemData(data, pair.boosts);
      return { ...pair, name: item.name, data };
    } catch (err) {
      CONFIG.logger?.debug?.("Two-weapon combat: could not refresh the second weapon", err);
      return pair;
    }
  }

  /** @returns {number} the advantage the second hit costs */
  static hitCost(pair) {
    return pair?.paired ? 1 : 2;
  }

  /** What the weapon card shows of the second weapon. */
  static cardData(pair, ffg) {
    if (!pair?.data) return null;
    const system = pair.data.system ?? {};
    const damage = shownStat(system.damage);
    const successes = Number(ffg?.success) || 0;
    const fixed = hasFixedDamage(pair.data);
    return {
      name: pair.data.name ?? pair.name,
      img: pair.data.img,
      damage: fixed ? `${damage}` : `${damage} + ${successes} = ${damage + successes}`,
      crit: shownStat(system.crit),
      qualities: system.doNotSubmit?.qualities ?? [],
      cost: t(pair.paired ? "Card.CostPaired" : "Card.Cost"),
      gunsBlazing: pair.gunsBlazing ? t("Card.GunsBlazing") : pair.versatile ? t("Card.VersatileFighter") : "",
      // Sorry About the Mess on this weapon (helpers/first-strike.js)
      critNote: pair.data.flags?.starwarsffg?.critReduction?.summary ?? "",
    };
  }

  /** @returns {?object} the second weapon of an attack's chat message */
  static of(message) {
    const roll = message?.rolls?.find?.((r) => r?.ffg && typeof r.ffg === "object");
    return roll?.twoWeapon?.data ? roll.twoWeapon : null;
  }

  /** @returns {number} hits the second weapon has from Spend Results (its own hit, Linked) */
  static secondHits(message) {
    return Math.max(0, Math.trunc(Number(message?.flags?.starwarsffg?.spend?.secondHits) || 0));
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  /**
   * The options Spend Results adds for a two-weapon attack.
   * @param {ChatMessage} message
   * @param {object} attack     WeaponQualities.attackContext for the primary weapon
   * @param {object} context    `{targetActor, roller}`
   * @returns {object[]}
   */
  static spendOptions(message, attack, { targetActor = null, roller = null } = {}) {
    const pair = this.of(message);
    if (!pair || !attack?.hit) return [];
    const weapon = pair.data.name ?? pair.name;
    const out = [];
    out.push({
      id: SECOND_HIT_OPTION,
      group: "weapon",
      title: t("Spend.Hit.Title", { weapon }),
      description: t(pair.paired ? "Spend.Hit.DescriptionPaired" : "Spend.Hit.Description", { weapon }),
      costs: { advantage: this.hitCost(pair), triumph: 1 },
      max: 1,
      automation: { type: "twoWeaponHit" },
    });
    if (this.secondHits(message) > 0) {
      out.push(...WeaponQualities.spendOptions(message, targetActor, "second"));
      const second = WeaponQualities.attackContext(message, "second");
      if (second?.crit > 0) {
        out.push({
          id: SECOND_CRIT_OPTION,
          group: "weapon",
          title: `${game.i18n.localize("SWFFG.Spend.Options.criticalInjury.Title")} (${weapon})`,
          description: game.i18n.format("SWFFG.Spend.Options.criticalInjury.Description", {
            vicious: second.qualities.vicious ? game.i18n.format("SWFFG.Spend.Options.criticalInjury.Vicious", { bonus: second.qualities.vicious.rank * 10 }) : "",
          }).trim(),
          // what the target does to it, as for the primary weapon (helpers/spend-results.js)
          costs: { advantage: ItemRules.critRatingAgainst(second.crit, targetActor, { options: message.flags?.starwarsffg?.talentOptions, item: second.item }) + (TalentAutomation.enabled ? TalentAttacks.critCost(targetActor) : 0), triumph: 1 },
          max: CRIT_ACTIVATION_MAX,
        });
      }
    }
    if (pair.bothRangedLight && this.talentRanks(roller, GUNS_BLAZING_IMPROVED) > 0) {
      out.push({
        id: GUNS_BLAZING_IMPROVED_OPTION,
        group: "weapon",
        title: GUNS_BLAZING_IMPROVED,
        description: t("Spend.GunsBlazingImproved.Description", { weapon: attack.name }),
        costs: { advantage: GBI_ADVANTAGE, triumph: 1 },
        max: 1,
        automation: { type: "gunsBlazingImproved" },
      });
    }
    return out;
  }

  /** Why Guns Blazing (Improved) cannot be used now, or null. */
  static gunsBlazingImprovedBlocked(roller) {
    if (!roller) return game.i18n.localize("SWFFG.Spend.Errors.NoRoller");
    if (TalentUses.used(roller, GBI_USE_KEY, "encounter")) return t("Spend.GunsBlazingImproved.Used", { actor: roller.name });
    return null;
  }

  /** Carry out one of this module's spend options. */
  static async automate(message, automation, roller) {
    const pair = this.of(message);
    const weapon = pair?.data?.name ?? pair?.name ?? "";
    if (automation.type === "twoWeaponHit") return { summary: t("Spend.Hit.Summary", { weapon }), secondHits: 1 };
    if (automation.type === "gunsBlazingImproved") {
      const blocked = this.gunsBlazingImprovedBlocked(roller);
      if (blocked) throw new Error(blocked);
      // Spends are carried out by the active GM (or, with none, by a spender who owns the roller), so
      // the talent can be marked used for the encounter here, as its Use button would.
      const period = TalentUses.period("encounter");
      if (period && roller.isOwner) await roller.update({ [`flags.starwarsffg.talentUses.${GBI_USE_KEY}`]: period });
      return { summary: t("Spend.GunsBlazingImproved.Summary", { weapon: WeaponQualities.attackContext(message)?.name ?? "" }), extraHits: 1 };
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Apply Damage / Apply Crit                   */
  /* -------------------------------------------- */

  /** The hits of each weapon: bought on Spend Results, and applied by Apply Damage so far. */
  static hits(message) {
    const spend = message?.flags?.starwarsffg?.spend ?? {};
    const applied = message?.flags?.starwarsffg?.twoWeaponApplied ?? {};
    return {
      primary: 1 + Math.max(0, Math.trunc(Number(spend.extraHits) || 0)),
      second: this.secondHits(message),
      appliedPrimary: Math.max(0, Math.trunc(Number(applied.primary) || 0)),
      appliedSecond: Math.max(0, Math.trunc(Number(applied.second) || 0)),
    };
  }

  /** Record hits applied with one of the weapons, where this user may change the message. */
  static async recordApplied(message, weapon, count) {
    if (!this.of(message) || !count) return;
    if (!message.canUserModify?.(game.user, "update")) return;
    const key = weapon === "second" ? "second" : "primary";
    const current = this.hits(message)[key === "second" ? "appliedSecond" : "appliedPrimary"];
    try {
      await message.update({ [`flags.starwarsffg.twoWeaponApplied.${key}`]: current + count });
    } catch (err) {
      CONFIG.logger?.debug?.("Two-weapon combat: could not record the applied hits", err);
    }
  }

  /**
   * Ask which weapon's hits (Apply Damage) or Critical (Apply Crit) to resolve. Resolves to "primary"
   * or "second", or null when the dialog was closed. Not asked for an attack with one weapon.
   * @param {ChatMessage} message
   * @param {"damage"|"crit"} purpose
   * @returns {Promise<?string>}
   */
  static async pickWeapon(message, purpose) {
    const pair = this.of(message);
    if (!pair) return "primary";
    const hits = this.hits(message);
    const primaryName = message.rolls?.[0]?.data?.name ?? "";
    const secondName = pair.data.name ?? pair.name;
    const label = (name, total, applied) =>
      purpose === "damage"
        ? t("Apply.ButtonHits", { weapon: name, hits: total, applied })
        : name;
    const secondLabel = hits.second || purpose === "crit" ? label(secondName, hits.second, hits.appliedSecond) : t("Apply.ButtonNotBought", { weapon: secondName });
    const choice = await DialogV2.wait({
      window: { title: t(purpose === "damage" ? "Apply.DamageTitle" : "Apply.CritTitle") },
      content: `<p>${escapeHTML(t(purpose === "damage" ? "Apply.DamageHint" : "Apply.CritHint"))}</p>`,
      buttons: [
        { action: "primary", icon: "fa-solid fa-hand-fist", label: label(primaryName, hits.primary, hits.appliedPrimary), default: true },
        { action: "second", icon: "fa-regular fa-hand", label: secondLabel },
      ],
      rejectClose: false,
    });
    return choice === "primary" || choice === "second" ? choice : null;
  }

  /**
   * Notes for the Apply Damage dialog: Spitfire, Versatile Fighter (Improved) and Guns Blazing (Improved), with a range check of
   * the weapon making the hit when the hit goes somewhere other than the attack's target.
   * @param {ChatMessage} message
   * @param {"primary"|"second"} weapon
   * @param {TokenDocument} target
   * @param {object} itemData   the weapon making the hit
   * @returns {{text: string, warning: boolean}[]}
   */
  static damageNotes(message, weapon, target, itemData) {
    const pair = this.of(message);
    if (!pair || !target) return [];
    const roller = attackerActor(message);
    const speaker = message.speaker ?? {};
    const scene = game.scenes.get(speaker.scene) ?? canvas?.scene;
    // a roll from an unlinked actor's sheet names no token: then the one on the scene made from it
    const rollerToken =
      (speaker.token ? scene?.tokens?.get(speaker.token) : null) ??
      RangeBands.tokenFor(roller)?.document ??
      (canvas?.tokens?.placeables ?? []).find((token) => token.document?.actorId === roller?.id)?.document ??
      null;
    const notes = [];
    const recorded = message.flags?.starwarsffg?.attack?.targets ?? [];
    const elsewhere = recorded.length > 0 && !recorded.includes(target.uuid);
    const history = message.flags?.starwarsffg?.spend?.history ?? [];
    const gunsBlazingImproved = weapon === "primary" && history.some((entry) => entry?.option === GUNS_BLAZING_IMPROVED_OPTION);
    if (gunsBlazingImproved) notes.push({ text: t("Apply.GunsBlazingImproved"), warning: false });
    if (!elsewhere) return notes;

    const spitfire = pair.bothRangedLight && this.talentRanks(roller, SPITFIRE) > 0;
    // sameSkill is missing on rolls from before it was recorded: those say nothing of it
    const versatile = pair.sameSkill === false && this.talentRanks(roller, VERSATILE_FIGHTER_IMPROVED) > 0;
    if (spitfire || versatile) notes.push({ text: t("Apply.OtherTarget", { talent: spitfire ? SPITFIRE : VERSATILE_FIGHTER_IMPROVED, target: target.name }), warning: false });
    else if (!gunsBlazingImproved) notes.push({ text: t("Apply.NotTheTarget", { target: target.name }), warning: true });

    // the range of the weapon making this hit
    const from = rollerToken?.object;
    const to = target.object;
    const reach = RangeBands.weaponReach(itemData);
    if (from && to && reach && !RangeBands.isMelee(itemData)) {
      const { band } = RangeBands.measure(from, to);
      if (band === "beyond" || RANGE_BANDS.indexOf(band) > RANGE_BANDS.indexOf(reach)) {
        notes.push({ text: t("Apply.OutOfRange", { target: target.name, weapon: itemData.name ?? "", reach: RangeBands.bandLabel(reach) }), warning: true });
      }
    }
    return notes;
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** @returns {string[]} the talents and attachment this reads, for the settings hint */
  static get names() {
    return [GUNS_BLAZING, SPITFIRE, GUNS_BLAZING_IMPROVED, VERSATILE_FIGHTER, VERSATILE_FIGHTER_IMPROVED, "Paired Weapons"];
  }
}
