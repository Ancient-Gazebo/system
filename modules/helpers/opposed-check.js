/**
 * Opposed checks: the difficulty comes from the opponent's skill (the higher of characteristic and ranks in difficulty
 * dice, the lower of the two upgraded), instead of a set difficulty.
 *
 * In the roll dialog of a skill rolled from a sheet with one creature targeted (several: the hardest of them), an
 * "Opposed By" select picks the opposing skill. Social skills start opposed, by the skill of Table 3-2 (Age of Rebellion
 * p.113); for every other skill it is offered and starts at the set difficulty. Leadership between allies is not
 * opposed, so it starts so only against a hostile target. Picking another rebuilds the pool, like a skill swap.
 *
 * Roll requests take the same opponents (apps/roll-request.js), and competitive checks are there as well
 * (helpers/competitive-check.js).
 */
import { escapeHTML } from "./html.js";
import { skillKeyIn } from "./skill-keys.js";

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const t = (key, data) => (data ? game.i18n.format(`SWFFG.OpposedCheck.${key}`, data) : game.i18n.localize(`SWFFG.OpposedCheck.${key}`));

/** What usually opposes a skill, by normalized name; the first is the default. `offered` ones start unopposed. */
const OPPOSING = {
  charm: { skills: ["Cool"] },
  coercion: { skills: ["Discipline"] },
  deception: { skills: ["Discipline"] },
  leadership: { skills: ["Discipline"] },
  negotiation: { skills: ["Negotiation", "Cool"] },
  stealth: { skills: ["Perception", "Vigilance"], offered: true },
  skulduggery: { skills: ["Vigilance", "Perception"], offered: true },
  perception: { skills: ["Stealth", "Deception"], offered: true },
  vigilance: { skills: ["Stealth", "Deception"], offered: true },
  computers: { skills: ["Computers"], offered: true },
  computershacking: { skills: ["Computers (Sysops)", "Computers"], offered: true },
  computerssysops: { skills: ["Computers (Hacking)", "Computers"], offered: true },
  athletics: { skills: ["Athletics"], offered: true },
  coordination: { skills: ["Coordination"], offered: true },
  cool: { skills: ["Cool"], offered: true },
};

/** Dice an opponent's skill puts up. */
export function opposedDice(actor, skillName, characteristic = null) {
  const skills = actor?.system?.skills ?? {};
  const key = skillKeyIn(skills, skillName) ?? skillName;
  const which = characteristic ?? skills[key]?.characteristic ?? CONFIG.FFG.skills?.[key]?.characteristic;
  const value = nat(actor?.system?.characteristics?.[which]?.value);
  const rank = nat(skills[key]?.rank);
  return { key, difficulty: Math.max(value, rank), upgrades: Math.min(value, rank) };
}

const skillLabel = (actor, key) => game.i18n.localize(actor?.system?.skills?.[key]?.label ?? CONFIG.FFG.skills?.[key]?.label ?? key);
const harder = (a, b) => a.difficulty - b.difficulty || a.upgrades - b.upgrades;

export default class OpposedCheck {
  /** Who may oppose this actor's check: the creatures the user targets. */
  static opponents(actor) {
    return [...(game.user.targets ?? [])].filter((token) => token.actor && token.actor.type !== "vehicle" && token.actor.uuid !== actor?.uuid);
  }

  /** The hardest of the opponents with a skill. */
  static best(opponents, skillName) {
    let best = null;
    for (const token of opponents) {
      const dice = { ...opposedDice(token.actor, skillName), name: token.name, actor: token.actor };
      if (!best || harder(dice, best) > 0) best = dice;
    }
    return best;
  }

  /** Of several skills a talent names ("Cool, Deception or Discipline"), the one hardest to beat. */
  static hardest(opponents, skills) {
    return skills.map((name) => this.best(opponents, name)).reduce((best, dice) => (!best || harder(dice, best) > 0 ? dice : best), null)?.key ?? skills[0];
  }

  /** The opposing skill a check starts with: null for a set difficulty. */
  static defaultFor(opponents, skill) {
    const entry = OPPOSING[normalize(skill)];
    if (!entry || entry.offered) return null;
    if (normalize(skill) === "leadership" && !opponents.some((token) => token.document?.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE)) return null;
    // Negotiation: whichever of the two is the harder
    return entry.skills.map((name) => this.best(opponents, name)).reduce((best, dice) => (harder(dice, best) > 0 ? dice : best)).key;
  }

  /**
   * The state a sheet's skill check keeps while its dialog is open: which skill opposes it.
   * @param {?Actor} actor
   * @param {?Item} item
   * @returns {?object} null when nobody can oppose it
   */
  static start(actor, item) {
    if (item || !actor || !game.settings.get("starwarsffg", "enableOpposedChecks")) return null;
    const opponents = this.opponents(actor);
    return opponents.length ? { opponents, choice: undefined } : null;
  }

  /**
   * What a pool starts from.
   * @param {?object} state  from {@link start}
   * @param {string} skill   the skill rolled
   * @param {number} set     the set difficulty
   */
  static dice(state, skill, set) {
    if (!state) return { difficulty: set, upgrades: 0 };
    // until somebody picks one, the opposing skill follows the skill rolled; a skill used in place of a social one (Voice
    // of Reason, Under The Gun) that nothing opposes by itself meets what the social one would have
    state.first ??= skill;
    const opposing = state.choice === undefined ? this.defaultFor(state.opponents, skill) ?? this.defaultFor(state.opponents, state.first) : state.choice;
    state.skill = skill;
    state.current = opposing ? this.best(state.opponents, opposing) : null;
    return state.current ? { difficulty: state.current.difficulty, upgrades: state.current.upgrades } : { difficulty: set, upgrades: 0 };
  }

  static decorateRollBuilder(app, html) {
    const state = app?.opposed;
    const root = html?.[0] ?? html;
    if (!state || !root?.querySelector) return;
    root.querySelector(".ffg-opposed")?.remove();
    const anchor = root.querySelector(".dice-pool-dialog .dice-pool");
    if (!anchor) return;
    const shown = state.opponents[0].actor;
    const usual = (OPPOSING[normalize(state.skill)]?.skills ?? []).map((name) => skillKeyIn(shown.system.skills ?? {}, name)).filter(Boolean);
    const others = Object.keys(shown.system.skills ?? {}).filter((key) => !usual.includes(key)).sort((a, b) => skillLabel(shown, a).localeCompare(skillLabel(shown, b)));
    const option = (key) => `<option value="${escapeHTML(key)}" ${state.current?.key === key ? "selected" : ""}>${escapeHTML(skillLabel(shown, key))}</option>`;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-opposed";
    panel.innerHTML = `<label class="ffg-quality-autofire" data-tooltip="${escapeHTML(t("Hint"))}">${escapeHTML(t("Label", { name: state.current?.name ?? state.opponents.map((token) => token.name).join(", ") }))}
      <select><option value="">${escapeHTML(t("Set"))}</option>${usual.length ? `<optgroup label="${escapeHTML(t("Usual"))}">${usual.map(option).join("")}</optgroup>` : ""}<optgroup label="${escapeHTML(t("Other"))}">${others.map(option).join("")}</optgroup></select></label>`;
    anchor.before(panel);
    panel.querySelector("select").addEventListener("change", (event) => {
      event.stopPropagation();
      state.choice = event.currentTarget.value || null;
      // the dialog's own swap rebuilds the pool and lays the choices made in it back over
      root.querySelector(".roll-profile-skill")?.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
}
