/**
 * What a whole scene is like (Age of Rebellion p.218-219), set by the GM in the Hazards window and kept on the scene as
 * `flags.starwarsffg.conditions`:
 *
 *   gravity      1 to 3 stronger: that many setback on Brawn checks (Resilience left out) and on Coordination; 1 to 3 weaker
 *                (negative): that many boost. Zero gravity ("zero") changes no dice.
 *   concealment  1 to 3 (mist, fog, the dark of night): setback on ranged attacks and Perception, boost on Stealth. Somebody
 *                Concealed as well counts the better of the two (helpers/attack-modifiers.js), never both.
 */
import { skillKeyIn } from "./skill-keys.js";
import { findStatusEffect, stackCount } from "./status-effects.js";

const FLAG = "conditions";
const CONCEALED = "starwarsffg-concealed";
const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.SceneConditions.${key}`, data) : game.i18n.localize(`SWFFG.SceneConditions.${key}`));

export default class SceneConditions {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableHazards");
  }

  /** @returns {{gravity: number|"zero", concealment: number}} */
  static of(scene = canvas?.scene) {
    const stored = scene?.flags?.starwarsffg?.[FLAG] ?? {};
    return { gravity: stored.gravity === "zero" ? "zero" : Math.clamp(Math.trunc(Number(stored.gravity)) || 0, -3, 3), concealment: Math.clamp(Math.trunc(Number(stored.concealment)) || 0, 0, 3) };
  }

  static async set(changes, scene = canvas?.scene) {
    if (game.user.isGM && scene) await scene.update({ [`flags.starwarsffg.${FLAG}`]: { ...this.of(scene), ...changes } });
  }

  /** The scene's concealment, or 0 with the tool off. */
  static get concealment() {
    return this.enabled ? this.of().concealment : 0;
  }

  /** Around any check of somebody on the scene in view (helpers/talent-combat.js); ranged attacks read {@link concealment}. */
  static situation(actor, weapon, skill, out) {
    if (!this.enabled || !canvas?.scene || !actor || !canvas.scene.tokens.some((token) => token.actor?.uuid === actor.uuid || token.actorId === actor.id)) return;
    const { gravity, concealment } = this.of();
    const name = normalize(skill);
    const entry = actor.system?.skills?.[skillKeyIn(actor.system.skills ?? {}, skill)];
    if (gravity && gravity !== "zero" && ((entry?.characteristic === "Brawn" && name !== "resilience") || name === "coordination")) {
      if (gravity > 0) out.setback += gravity;
      else out.boost -= gravity;
      out.lines.push(t(gravity > 0 ? "Heavy" : "Light", { count: Math.abs(gravity) }));
    }
    if (!concealment || weapon) return;
    if (name === "perception") {
      out.setback += concealment;
      out.lines.push(t("Hidden", { count: concealment }));
    } else if (name === "stealth") {
      // the Concealed status has put its own dice on the skill already
      const more = concealment - stackCount(findStatusEffect(actor, CONCEALED));
      if (more > 0) {
        out.boost += more;
        out.lines.push(t("Hiding", { count: more }));
      }
    }
  }

  /** The Hazards window's section. */
  static html() {
    const scene = canvas?.scene;
    if (!scene) return "";
    const { gravity, concealment } = this.of(scene);
    const option = (value, label, chosen) => `<option value="${value}" ${String(chosen) === String(value) ? "selected" : ""}>${foundry.utils.escapeHTML(label)}</option>`;
    const levels = [3, 2, 1].map((count) => option(count, t("Stronger", { count }), gravity)).concat(option(0, t("Normal"), gravity), [1, 2, 3].map((count) => option(-count, t("Weaker", { count }), gravity)), option("zero", t("Zero"), gravity));
    return `<section class="ffg-hazards-section"><h3>${foundry.utils.escapeHTML(t("Title", { scene: scene.name }))}</h3>
      <div class="form-group"><label data-tooltip="${foundry.utils.escapeHTML(t("GravityHint"))}">${t("Gravity")}</label><select data-scene-condition="gravity">${levels.join("")}</select></div>
      <div class="form-group"><label data-tooltip="${foundry.utils.escapeHTML(t("ConcealmentHint"))}">${t("Concealment")}</label><select data-scene-condition="concealment">${[0, 1, 2, 3].map((count) => option(count, t(`Level.${count}`), concealment)).join("")}</select></div>
    </section>`;
  }

  static bind(root) {
    for (const select of root.querySelectorAll("[data-scene-condition]")) {
      select.addEventListener("change", () => this.set({ [select.dataset.sceneCondition]: select.value === "zero" ? "zero" : Number(select.value) }));
    }
  }
}
