import DiceHelpers from "./dice-helpers.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import EncounterRecovery from "./encounter-recovery.js";
import Medicine from "./medicine.js";
import TalentReactions from "./talent-reactions.js";
import TalentMystic from "./talent-mystic.js";
import ForceTalents from "./force-talents.js";
import CheckOutcome from "../dice/check-outcome.js";

/** The skills the rules name for the check. */
const SKILLS = ["Cool", "Discipline"];
/** Actor flag remembering the skill rolled last time, so the dialog opens on it. */
const SKILL_FLAG = "strainRecoverySkill";
/** Message flag marking the check's card. */
const FLAG = "strainRecovery";
/** Radio value for the "Other Skill" row, which reads its skill from the dropdown. */
const OTHER = "__other";

/**
 * End-of-encounter strain recovery, behind the strain box's Recover Strain button: a Simple (-) Cool
 * or Discipline check, each net success removing one strain. A character whose talent lets them
 * recover with another skill picks it from the dialog's Other Skill row.
 *
 * The check goes through the ordinary roll dialog, so boost dice and the like can still be added by
 * hand, and the strain comes off as soon as it is rolled. Advantage is left on the card for Spend
 * Results, as on any other check.
 *
 * With Encounter Recovery on, a character gets one such check per encounter (encounter-recovery.js):
 * the roll records it, and a later check that encounter is refused for players and has to be allowed
 * by a GM.
 *
 * Talents that improve it (with Talent Use Tracking on): Rapid Recovery heals 1 more strain per rank,
 * and Balance adds Force dice equal to the Force rating, each light side pip healing 1 more strain.
 */
export default class StrainRecovery {
  /**
   * Ask which skill to roll, then open the roll dialog for it.
   * @param {Actor} actor
   */
  static async open(actor) {
    if (!actor?.isOwner) return;
    if (actor.verifyEditModeIsNotEnabled && !actor.verifyEditModeIsNotEnabled()) return;
    const strain = actor.system?.stats?.strain;
    if (!(Number(strain?.value) > 0)) {
      return ui.notifications.info(game.i18n.format("SWFFG.StrainRecovery.NoStrain", { name: actor.name }));
    }
    // One check per encounter. A GM allowing another is remembered, so the roll is not refused later.
    const override = EncounterRecovery.used(actor, "strain");
    if (!(await EncounterRecovery.allow(actor, "strain"))) return;

    const skills = actor.system?.skills ?? {};
    const label = (key) => (skills[key]?.label ? game.i18n.localize(skills[key].label) : key);
    const pools = {};
    for (const key of SKILLS.filter((key) => skills[key])) pools[key] = await this.pool(actor, key);

    const others = Object.keys(skills)
      .filter((key) => !SKILLS.includes(key))
      .map((key) => ({ key, label: label(key) }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const selected = this.defaultSkill(actor, pools);
    const otherSelected = !(selected in pools);
    for (const other of others) other.selected = other.key === selected;

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/starwarsffg/templates/actors/dialogs/ffg-strain-recovery.html",
      {
        current: game.i18n.format("SWFFG.StrainRecovery.Current", { value: strain.value, max: strain.max ?? 0 }),
        choices: Object.keys(pools).map((key) => ({ key, label: label(key), selected: key === selected })),
        others,
        other: OTHER,
        otherSelected,
      }
    );

    // The Roll button answers with an object: a callback returning nothing makes `wait` resolve
    // with the button's action name instead, which would be mistaken for a skill.
    const answer = await DialogV2.wait({
      window: { title: game.i18n.localize("SWFFG.StrainRecovery.Title"), icon: "fas fa-spa" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 380 },
      content,
      render: (event, dialog) => this._activateDialog(actor, pools, dialog),
      buttons: [
        {
          action: "roll",
          icon: "fas fa-dice-d20",
          label: game.i18n.localize("SWFFG.StrainRecovery.Roll"),
          default: true,
          callback: (event, button, dialog) => {
            const element = dialog.element;
            const choice = element.querySelector(`input[name="strainRecoverySkill"]:checked`)?.value;
            return { skill: choice === OTHER ? element.querySelector(".strain-recovery-other")?.value || null : choice ?? null };
          },
        },
        {
          action: "cancel",
          icon: "fas fa-times",
          label: game.i18n.localize("SWFFG.Cancel"),
        },
      ],
      rejectClose: false,
    });
    if (answer?.skill) await this.roll(actor, answer.skill, { override });
  }

  /**
   * The pool a skill rolls for the check: its usual dice and skill modifiers, no difficulty.
   * @param {Actor} actor
   * @param {string} skill
   */
  static async pool(actor, skill) {
    return (await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, baseDifficulty: 0 })).dicePool;
  }

  /**
   * The skill the dialog opens on: the one rolled last time, else whichever of Cool and Discipline
   * expects more successes (Cool on a tie). Counting proficiency dice alone is not enough: one
   * proficiency and two ability dice beat two proficiency dice.
   * @param {Actor} actor
   * @param {Object<string, DicePoolFFG>} pools
   */
  static defaultSkill(actor, pools) {
    const remembered = actor.getFlag("starwarsffg", SKILL_FLAG);
    if (remembered && actor.system?.skills?.[remembered]) return remembered;
    let best = null;
    for (const key of Object.keys(pools)) {
      if (!best || this.expectedSuccesses(pools[key]) > this.expectedSuccesses(pools[best])) best = key;
    }
    return best ?? Object.keys(actor.system?.skills ?? {})[0] ?? null;
  }

  /**
   * Average successes a difficulty-free pool rolls, net of the failures its setback dice and
   * symbols add. Per die: proficiency 10/12 (triumph included), ability 5/8, boost 2/6, setback -2/6.
   * @param {DicePoolFFG} pool
   */
  static expectedSuccesses(pool) {
    const n = (value) => Number(value) || 0;
    const { setback } = pool.resolveSetback();
    return (
      (n(pool.proficiency) * 10) / 12 +
      (n(pool.ability) * 5) / 8 +
      (n(pool.boost) - n(setback)) / 3 +
      n(pool.success) + n(pool.triumph) - n(pool.failure) - n(pool.despair)
    );
  }

  /**
   * Draw each row's dice, and keep the Other Skill row's dice (and its radio) following its dropdown.
   * Wired here because the ApplicationV2 render pipeline never runs a template's inline script.
   */
  static _activateDialog(actor, pools, dialog) {
    const element = dialog?.element;
    if (!element) return;
    for (const [key, pool] of Object.entries(pools)) {
      const target = element.querySelector(`.strain-recovery-pool[data-skill="${key}"]`);
      if (target) pool.renderPreview(target);
    }

    const select = element.querySelector(".strain-recovery-other");
    const otherPool = element.querySelector(`.strain-recovery-pool[data-skill="${OTHER}"]`);
    const showOther = async () => {
      if (!select?.value || !otherPool) return;
      const pool = await this.pool(actor, select.value);
      otherPool.replaceChildren();
      pool.renderPreview(otherPool);
    };
    select?.addEventListener("change", () => {
      const radio = element.querySelector(`input[name="strainRecoverySkill"][value="${OTHER}"]`);
      if (radio) radio.checked = true;
      showOther();
    });
    showOther();
  }

  /**
   * Open the roll dialog for the check.
   * @param {Actor} actor
   * @param {string} skill
   * @param {object} [options]
   * @param {boolean} [options.override]  a GM has allowed a further check this encounter
   */
  static async roll(actor, skill, { override = false } = {}) {
    // Balance, Unnatural Vitality and Soothing Presence all roll up to the Force rating: the same dice, once
    const force = Math.max(this.balanceDice(actor), TalentMystic.vitalityDice(actor), ForceTalents.soothingDice(actor));
    const assemble = async (overrides) => {
      const assembled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, overrides, baseDifficulty: 0 });
      assembled.dicePool.force = Math.max(Number(assembled.dicePool.force) || 0, force);
      return assembled;
    };
    const rolled = await assemble(null);
    const label = game.i18n.localize(rolled.label);
    const sheetData = await actor.sheet.getData();

    await DiceHelpers.displayRollDialog(
      sheetData,
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label,
      { name: label, type: "skill" },
      game.i18n.localize("SWFFG.StrainRecovery.Flavor"),
      undefined,
      {
        profile: DiceHelpers.buildProfileOptions(actor.system, null, rolled, assemble),
        messageFlags: { [FLAG]: { actorUuid: actor.uuid, skill } },
        outcome: { type: "strainRecovery", data: { actorUuid: actor.uuid, skill, override } },
      }
    );
  }

  /** Call once at ready. */
  static register() {
    CheckOutcome.define("strainRecovery", async ({ actorUuid, skill, override }, { message, roll, rerolled }) => {
      const actor = await fromUuid(actorUuid);
      if (actor) await this._onRolled(actor, skill, message, roll, override || rerolled);
    });
  }

  /** Whether the strain-recovery talents are read at all (the Talent Use Tracking table tool). */
  static get talentsEnabled() {
    try {
      return game.settings.get("starwarsffg", "enableTalentUses");
    } catch (err) {
      return false;
    }
  }

  /** Balance: Force dice equal to the Force rating, for a character who has the talent. */
  static balanceDice(actor) {
    if (!this.talentsEnabled || !Medicine.talentRanks(actor, "Balance")) return 0;
    const pool = actor.system?.stats?.forcePool ?? {};
    return Math.max(0, Math.trunc(Number(pool.max) || 0));
  }

  /** Take the successes off the actor's strain and say so in chat. */
  static async _onRolled(actor, skill, message, roll, override = false) {
    actor = (await foundry.utils.fromUuid(actor.uuid)) ?? actor;
    // A second dialog opened before the first was rolled gets no second recovery.
    if (!override && EncounterRecovery.used(actor, "strain")) {
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<i>${game.i18n.format("SWFFG.EncounterRecovery.Already.Strain", { name: actor.name })}</i>`,
        whisper: message?.whisper ?? [],
      });
      return;
    }
    const ffg = (roll ?? message.rolls?.[0])?.ffg ?? {};
    const successes = Math.max(0, Number(ffg.success) || 0);
    // Rapid Recovery's ranks, and Balance's light side pips
    const rapid = this.talentsEnabled ? Medicine.talentRanks(actor, "Rapid Recovery") : 0;
    const balance = this.balanceDice(actor) ? Math.max(0, Number(ffg.light) || 0) : 0;
    const before = Math.max(0, Number(actor.system?.stats?.strain?.value) || 0);
    const after = Math.max(0, before - successes - rapid - balance);

    const update = { ...EncounterRecovery.markUpdate("strain") };
    if (after !== before) update["system.stats.strain.value"] = after;
    if (actor.getFlag("starwarsffg", SKILL_FLAG) !== skill) update[`flags.starwarsffg.${SKILL_FLAG}`] = skill;
    if (!foundry.utils.isEmpty(update)) await actor.update(update);

    let text =
      after === before
        ? game.i18n.localize("SWFFG.StrainRecovery.NoneRecovered")
        : game.i18n.format("SWFFG.StrainRecovery.Recovered", { amount: before - after, from: before, to: after });
    const extras = [];
    if (rapid) extras.push(game.i18n.format("SWFFG.TalentUses.RapidRecovery", { count: rapid }));
    // Hard-Boiled: advantage up to its ranks heals wounds (helpers/talent-reactions.js)
    const hardBoiled = await TalentReactions.hardBoiled(actor, ffg).catch(() => 0);
    if (hardBoiled) extras.push(game.i18n.format("SWFFG.TalentReactions.HardBoiled", { count: hardBoiled }));
    if (balance) extras.push(game.i18n.format("SWFFG.TalentUses.Balance", { count: balance }));
    if (extras.length) text += ` (${extras.join(", ")})`;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<i>${text}</i>`,
      // a check rolled privately reports privately
      whisper: message?.whisper ?? [],
    });
    // Unnatural Vitality: Force points into wounds, or a Critical Injury (helpers/talent-mystic.js)
    await TalentMystic.afterStrainRecovery(actor, message, ffg);
    // Soothing Presence: the pips as strain or wounds, for oneself or allies (helpers/force-talents.js)
    await ForceTalents.afterStrainRecovery(actor, message, ffg);
  }
}
