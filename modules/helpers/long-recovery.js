/**
 * Long recovery: a stay in a bacta tank (an oil bath for a droid) or a week of rest, from the Rest button's window.
 *
 *   Bacta tank   one wound every two hours, every six while the character is past the wound threshold. At the end of
 *                each twenty-four hours one Resilience check against a Critical Injury's severity: success removes it,
 *                failure still heals one wound.
 *   Oil bath     droids: one wound an hour, and nothing for Critical Injuries (those take Mechanics).
 *   Week of rest one wound a night, then one Resilience check as above; a triumph removes another Critical Injury.
 *
 * Bacta Specialist: "Patients recover 1 additional wound per rank when they recover wounds from bacta tanks or long
 * term care": read as every time they recover one, so the carer's ranks are added to each of those wounds. The window
 * starts from the highest rank among the players' characters; the carer may be somebody else, so it can be changed.
 *
 * Eight hours or more also count as a night's rest: strain is cleared and the stimpack / patch counters start over.
 * The world's clock is not moved.
 */
import DiceHelpers from "./dice-helpers.js";
import Medicine from "./medicine.js";
import MedicalItems from "./medical-items.js";
import RollBuilderFFG from "../dice/roll-builder.js";
import { skillKeyIn } from "./skill-keys.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";
import Traits from "./traits.js";
import CheckOutcome from "../dice/check-outcome.js";

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.LongRecovery.${key}`, data) : game.i18n.localize(`SWFFG.LongRecovery.${key}`));

/** Hours that count as a night's rest. */
const NIGHT = 8;
const DAY = 24;

export default class LongRecovery {
  /**
   * What a stay heals.
   * @param {Actor} actor
   * @param {{kind: "tank"|"week", hours: number, specialist: number}} plan
   * @returns {{wounds: number, checks: number, used: number}} `used`: the hours it took, when it healed everything early
   */
  static heals(actor, { kind, hours, specialist = 0 }) {
    const stats = actor.system?.stats?.wounds ?? {};
    const threshold = n(stats.max);
    const each = 1 + n(specialist) + Traits.restBonus(actor, { bacta: kind !== "week" });
    const droid = Medicine.isDroid(actor);
    let left = n(stats.value);
    const before = left;
    if (kind === "week") return { wounds: Math.min(before, 7 * each), checks: 1, used: 7 * DAY };
    let time = n(hours);
    while (left > 0) {
      const step = droid ? 1 : left > threshold ? 6 : 2;
      if (time < step) break;
      time -= step;
      left = Math.max(0, left - each);
    }
    return { wounds: before - left, checks: droid ? 0 : Math.floor(n(hours) / DAY), used: n(hours) - time };
  }

  /** The highest Bacta Specialist among the players' characters. */
  static specialist() {
    return Math.max(0, ...game.users.filter((user) => !user.isGM && user.character).map((user) => Medicine.talentRanks(user.character, "Bacta Specialist")));
  }

  static _injuries(actor) {
    return actor.items.filter((item) => item.type === "criticalinjury" && Medicine.severity(item) > 0);
  }

  /** Ask what kind of stay, then carry it out. */
  static async open(actor) {
    const droid = Medicine.isDroid(actor);
    const wounds = n(actor.system?.stats?.wounds?.value);
    // long enough to heal everything
    const threshold = n(actor.system?.stats?.wounds?.max);
    const full = droid ? wounds : 2 * Math.min(wounds, threshold) + 6 * Math.max(0, wounds - threshold);
    const start = { kind: "tank", hours: Math.max(droid ? 1 : 2, full), specialist: this.specialist() };
    const read = (root) => ({
      kind: root.querySelector("[name=kind]").value === "week" ? "week" : "tank",
      hours: n(root.querySelector("[name=hours]").value),
      specialist: n(root.querySelector("[name=specialist]").value),
    });
    const says = (plan) => {
      const { wounds: healed, checks } = this.heals(actor, plan);
      const parts = [t("Preview", { count: healed, from: wounds, to: wounds - healed })];
      if (checks && this._injuries(actor).length) parts.push(t("PreviewChecks", { count: checks }));
      return parts.join(" ");
    };
    const answer = await DialogV2.wait({
      window: { title: t("Title", { name: actor.name }), icon: "fas fa-flask" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 420 },
      content: `
        <div class="form-group"><label>${escapeHTML(t("Kind"))}</label><select name="kind">
          <option value="tank">${escapeHTML(t(droid ? "OilBath" : "Tank"))}</option>
          <option value="week">${escapeHTML(t("Week"))}</option></select></div>
        <div class="form-group"><label>${escapeHTML(t("Hours"))}</label><input type="number" name="hours" min="1" step="1" value="${start.hours}" /></div>
        <div class="form-group"><label>${escapeHTML(t("Specialist"))}</label><input type="number" name="specialist" min="0" step="1" value="${start.specialist}" /></div>
        <p class="notes">${escapeHTML(t(droid ? "HintDroid" : "Hint"))}</p>
        <p data-preview><strong>${escapeHTML(says(start))}</strong></p>`,
      render: (_event, dialog) => {
        const root = dialog.element;
        const update = () => {
          const plan = read(root);
          root.querySelector("[name=hours]").disabled = plan.kind === "week";
          root.querySelector("[data-preview]").innerHTML = `<strong>${escapeHTML(says(plan))}</strong>`;
        };
        root.addEventListener("input", update);
        root.addEventListener("change", update);
      },
      buttons: [
        { action: "ok", icon: "fas fa-flask", label: t("Recover"), default: true, callback: (_e, _b, dialog) => read(dialog.element) },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object") return;
    if (answer.kind === "tank" && !answer.hours) return;
    return this.recover(actor, answer);
  }

  static async recover(actor, plan) {
    const droid = Medicine.isDroid(actor);
    const { wounds: healed, checks } = this.heals(actor, plan);
    const before = n(actor.system.stats.wounds?.value);
    const night = plan.kind === "week" || plan.hours >= NIGHT;
    const update = { "system.stats.wounds.value": before - healed };
    if (night) {
      Object.assign(update, MedicalItems.restUpdate(actor));
      if (actor.system.stats.strain) update["system.stats.strain.value"] = 0;
    }
    await actor.update(update);
    const how = plan.kind === "week" ? t("Week") : t(droid ? "SaidOil" : "SaidTank", { hours: plan.hours });
    await this._say(actor, `${t("Said", { name: actor.name, how, from: before, to: before - healed })}${night ? ` ${t("SaidNight")}` : ""}`);
    // one check a day against an injury the player picks, until none is left or they stop
    for (let i = 0; i < checks; i++) {
      const injuries = this._injuries(actor);
      if (!injuries.length) return;
      const crit = await this._pick(actor, injuries, i + 1, checks);
      if (!crit) return;
      if (!(await this._check(actor, crit, plan))) return;
    }
  }

  /** @returns {Promise<?Item>} the Critical Injury to work on */
  static async _pick(actor, injuries, index, count) {
    const options = injuries.map((item) => `<option value="${item.id}">${escapeHTML(`${item.name}: ${Medicine.difficultyLabel(Medicine.critDifficulty(item))}`)}</option>`).join("");
    const id = await DialogV2.wait({
      window: { title: t("PickTitle", { index, count }) },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${escapeHTML(t("PickHint", { name: actor.name }))}</p><div class="form-group"><select name="crit">${options}</select></div>`,
      buttons: [
        { action: "ok", icon: "fas fa-dice-d20", label: t("Roll"), default: true, callback: (_e, _b, dialog) => ({ id: dialog.element.querySelector("[name=crit]").value }) },
        { action: "cancel", icon: "fas fa-times", label: t("Stop"), callback: () => null },
      ],
      rejectClose: false,
    });
    return id && typeof id === "object" ? actor.items.get(id.id) ?? null : null;
  }

  /** @returns {Promise<boolean>} whether the check was rolled */
  static async _check(actor, crit, plan) {
    const skill = skillKeyIn(actor.system.skills, "Resilience") ?? "Resilience";
    const difficulty = Medicine.critDifficulty(crit);
    const assemble = async (overrides) => DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, overrides, baseDifficulty: difficulty });
    const rolled = await assemble(null);
    const label = game.i18n.localize(rolled.label);
    let done = false;
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label,
      { name: label, type: "skill" },
      t("Flavor", { crit: crit.name }),
      undefined,
      {
        profile: DiceHelpers.buildProfileOptions(actor.system, null, rolled, assemble),
        outcome: { type: "longRecovery", data: { actorUuid: actor.uuid, critId: crit.id, plan: { kind: plan.kind } } },
        onRolled: () => (done = true),
      }
    );
    await RollBuilderFFG.whenFree();
    return done;
  }

  /** Call once at ready. */
  static register() {
    CheckOutcome.define("longRecovery", async ({ actorUuid, critId, plan }, { ffg }) => {
      const actor = await fromUuid(actorUuid);
      const crit = actor?.items.get(critId);
      if (crit) await this._result(actor, crit, plan, ffg);
    });
  }

  static async _result(actor, crit, plan, ffg) {
    if (n(ffg.success) < 1) {
      const wounds = n(actor.system.stats.wounds?.value);
      if (wounds) await actor.update({ "system.stats.wounds.value": wounds - 1 });
      return this._say(actor, t(wounds ? "Failed" : "FailedWhole", { name: actor.name, crit: crit.name, from: wounds, to: wounds - 1 }));
    }
    const healed = [crit];
    // resting, a triumph is good for one more
    if (plan.kind === "week" && n(ffg.triumph)) {
      const others = this._injuries(actor).filter((item) => item.id !== crit.id);
      const other = others.length > 1 ? await this._pick(actor, others, 1, 1) : others[0];
      if (other) healed.push(other);
    }
    const names = healed.map((item) => item.name).join(", ");
    await actor.deleteEmbeddedDocuments("Item", healed.map((item) => item.id).filter((id) => actor.items.has(id)));
    return this._say(actor, t("Healed", { name: actor.name, crit: names }));
  }

  static _say(actor, text) {
    return ChatMessage.create({ speaker: { alias: actor.name }, content: `<i>${escapeHTML(text)}</i>` });
  }
}
