/**
 * Clerisseau Ingenuity, also called Personal Customizations (a unique ability, Talent Automation): "You may
 * spend a few hours modifying an item in order to make a Daunting Mechanics check. On a success, a hard
 * point is added to the item. This may only be done to an item successfully twice, and items modified in
 * this way may only be used by you. If used by another person, attachments added by these extra hard
 * points immediately stop functioning. This check may also be attempted when first crafting or repairing
 * an item."
 *
 * The window opens from a weapon's or armour's header menu, from the mark beside its Hard Points, and from
 * the Crafting Wizard (after a craft, and in its Repair window) through `game.ffg.Ingenuity.prompt`. Only
 * weapons and armour have hard points, so nothing else can be improved. The points are added to
 * `system.hardpoints.value` and counted, with their maker, in `flags.starwarsffg.ingenuity`; which
 * attachments stop working for somebody else is worked out in helpers/working-attachments.js.
 */
import TalentAutomation from "./talent-automation.js";
import { postLines } from "./talent-combat.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { hasAbility } from "./unique-abilities.js";
import { skillKeyIn } from "./skill-keys.js";
import { INGENUITY_FLAG, heldByMaker, idleAttachments, ingenuityOf } from "./working-attachments.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

const NAMES = ["Clerisseau Ingenuity", "Personal Customizations"];
const MAX = 2;
const DAUNTING = 4;

const int = (value) => Math.trunc(Number(value)) || 0;
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Ingenuity.${key}`, data) : game.i18n.localize(`SWFFG.Ingenuity.${key}`));

export default class Ingenuity {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static has(actor) {
    return hasAbility(actor, ...NAMES);
  }

  /** @returns {{count: number, max: number, maker: ?string, name: string}} */
  static state(item) {
    return { ...ingenuityOf(item), max: MAX };
  }

  /** @returns {boolean} whether an actor can try to add a hard point to an item of their own */
  static canImprove(actor, item) {
    if (!this.enabled || !["weapon", "armour"].includes(item?.type) || !item.isOwner || !item.parent || item.parent.uuid !== actor?.uuid) return false;
    return this.has(actor) && this.state(item).count < MAX && heldByMaker(item);
  }

  /**
   * The window: what the item has now, and the check.
   * @param {Actor} actor
   * @param {Item} item
   * @param {object} [options]
   * @param {Function} [options.onDone]  called with `{success}` once the check is settled
   */
  static async prompt(actor, item, { onDone = null } = {}) {
    if (!this.canImprove(actor, item)) return;
    if ((Number(item.system?.quantity?.value) || 1) > 1) return ui.notifications.warn(t("Stack", { item: item.name }));
    const { count } = this.state(item);
    const go = await DialogV2.confirm({
      window: { title: t("Title", { item: item.name }) },
      classes: ["dialog", "starwarsffg"],
      position: { width: 440 },
      content: `<p>${escapeHTML(t("Prompt", { item: item.name }))}</p><p><strong>${escapeHTML(t("Now", { points: int(item.system.hardpoints?.value), count, max: MAX }))}</strong></p><p class="notes">${escapeHTML(t("OnlyYou", { name: actor.name }))}</p>`,
      yes: { label: t("Roll"), icon: "fa-solid fa-dice" },
      no: { label: game.i18n.localize("SWFFG.Cancel") },
      rejectClose: false,
    });
    if (go === true) await this.check(actor, item, { onDone });
  }

  /** The Daunting Mechanics check; a success adds the hard point. */
  static async check(actor, item, { onDone = null } = {}) {
    const { default: DiceHelpers } = await import("./dice-helpers.js");
    const skills = actor.system?.skills ?? {};
    const key = skillKeyIn(skills, "Mechanics") ?? "Mechanics";
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: key, baseDifficulty: DAUNTING });
    const label = game.i18n.localize(skills[key]?.label ?? key);
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label ?? key,
      { name: label, type: "skill" },
      t("Flavor", { item: item.name }),
      undefined,
      {
        outcome: { type: "ingenuity", data: { actorUuid: actor.uuid, itemUuid: item.uuid } },
        onRolled: async (_message, _roll, success) => onDone?.({ success: Boolean(success) }),
      }
    );
  }

  /** What the check came to. @returns {Promise<boolean>} whether the hard point was added */
  static async _result(actor, item, { message, ffg }) {
    // net successes: a triumph's success and a despair's failure are already in them
    const success = int(ffg.success) > 0 && this.canImprove(actor, item);
    if (success) {
      const count = this.state(item).count + 1;
      await item.update({
        "system.hardpoints.value": int(item._source.system.hardpoints?.value) + 1,
        [`flags.starwarsffg.${INGENUITY_FLAG}`]: { count, maker: actor.id, name: actor.name },
      });
    }
    await postLines([t(success ? "Added" : "Failed", { item: item.name, name: actor.name, count: this.state(item).count, max: MAX })], {
      speaker: ChatMessage.getSpeaker({ actor }),
      whisperLike: message,
      icon: "fa-solid fa-screwdriver-wrench",
    });
    return success;
  }

  /* -------------------------------------------- */
  /*  The item sheet                              */
  /* -------------------------------------------- */

  /** The header menu entry of an item that can be improved. */
  static headerControls(sheet) {
    const item = sheet?.item ?? sheet?.document;
    if (!sheet?.isEditable || !this.canImprove(item?.actor, item)) return [];
    return [{ action: "ffgIngenuity", icon: "fa-solid fa-screwdriver-wrench", label: "SWFFG.Ingenuity.Control", onClick: () => this.prompt(item.actor, item) }];
  }

  /** "1/2" beside the Hard Points of an improved item, and a mark on attachments that do nothing for this holder. */
  static decorateSheet(app, element) {
    const item = app?.item ?? app?.document;
    const root = element?.[0] ?? element;
    if (!["weapon", "armour"].includes(item?.type) || !root?.querySelector) return;
    const { count, name } = this.state(item);
    if (!count) return;
    const label = root.querySelector('input[name="data.hardpoints.value"]')?.closest(".characteristic-item")?.querySelector(".characteristic-label");
    if (label && !label.querySelector(".ffg-ingenuity-badge")) {
      const badge = document.createElement("a");
      badge.className = "ffg-ingenuity-badge";
      badge.title = t("Badge", { name, count, max: MAX });
      badge.textContent = ` ${count}/${MAX}`;
      badge.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.prompt(item.actor, item);
      });
      label.append(badge);
    }
    const attachments = item.system.itemattachment ?? [];
    const idle = idleAttachments(item);
    for (const row of root.querySelectorAll('li.item[data-item-type="itemattachment"][data-item-index]')) {
      if (!idle.includes(attachments[Number(row.dataset.itemIndex)]) || row.classList.contains("ffg-idle-attachment")) continue;
      row.classList.add("ffg-idle-attachment");
      const mark = document.createElement("span");
      mark.className = "ffg-idle-mark";
      mark.title = t("Idle", { name });
      mark.innerHTML = '<i class="fa-solid fa-ban"></i>';
      row.querySelector(".item-name")?.append(mark);
    }
  }

  /** Call once at ready. */
  static register() {
    CheckOutcome.define("ingenuity", async ({ actorUuid, itemUuid }, ctx) => {
      const [actor, item] = await Promise.all([fromUuid(actorUuid), fromUuid(itemUuid)]);
      return actor && item ? this._result(actor, item, ctx) : false;
    });
    if (this.enabled) Hooks.on("renderItemSheetFFG", (app, element) => this.decorateSheet(app, element));
  }
}
