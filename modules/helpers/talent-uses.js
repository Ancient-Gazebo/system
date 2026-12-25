/**
 * Talents that can only be used so often: "once per session", "once per encounter", "once per round".
 *
 * The limit is read from the talent's own text, so it follows whatever data set the world imported.
 * Each such talent gets a Use button on the character's talent list (and in the Character Pilot);
 * using it posts a card and marks it used until the period is over:
 *   - session:   until the GM starts a new session (the destiny tracker's Start New Session)
 *   - encounter: until the combat ends, or the GM ends a narrative encounter (the Encounter Recovery
 *                counter moves on), or a new session starts
 *   - round:     until the next round of the current combat (always free outside combat)
 *   - turn:      until the next turn, anyone's (only through code, for out-of-turn talents; free outside combat)
 * The mark is a stamp of the period on the actor (`flags.starwarsffg.talentUses`), so nothing has to be
 * cleared when a period ends. A GM can use a talent again anyway; a player is asked to check with the GM.
 *
 * Some talents do their thing when used: Second Wind recovers strain equal to its ranks, Jump Up takes Prone off.
 */
import DestinySession from "./destiny-session.js";
import { activeCombat, turnKey } from "./combat-turns.js";
import { STATUS, findStatusEffect, removeStatusLocal, strainTrack } from "./status-effects.js";
import { escapeHTML, loc } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { normalizeOggDudeBreaks } from "./oggdude-markup.js";

const FLAG = "talentUses";
const COUNTER = "recoveryEncounter";
const PATTERNS = [
  ["session", /once per (?:game )?session/i],
  ["encounter", /once per encounter/i],
  ["round", /once per round/i],
];

const slug = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const plain = (html) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
/** "A character may only be targeted by Doomed To Fail once per session" limits the target, not the talent. */
const TARGET_LIMIT = /[^.]*\b(?:be targeted by|be the target of)\b[^.]*\bonce per (?:game )?(?:session|encounter|round)\b[^.]*\.?/gi;

export default class TalentUses {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableTalentUses");
  }

  /**
   * How often a talent can be used, from its text.
   * @param {object} talent  a talentList entry (or a talent item)
   * @returns {?("session"|"encounter"|"round")} the first limit the text names
   */
  static frequency(talent) {
    const text = plain(talent?.description ?? talent?.system?.description).replace(TARGET_LIMIT, "");
    let found = null;
    for (const [kind, pattern] of PATTERNS) {
      const match = pattern.exec(text);
      if (match && (!found || match.index < found.index)) found = { kind, index: match.index };
    }
    return found?.kind ?? null;
  }

  /** @returns {?string} the current period of a kind; null when it never runs out (a round out of combat) */
  static period(kind) {
    const session = DestinySession.state().session ?? "first";
    if (kind === "session") return `s:${session}`;
    if (kind === "encounter") {
      let counter = 1;
      try {
        counter = Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", COUNTER))) || 1);
      } catch (err) {
        counter = 1;
      }
      const combat = activeCombat();
      // a running combat is its own encounter even when the counter is not being moved on; the session is part
      // of the stamp, so a new one gives encounter uses back even when nobody ended the last encounter
      return `${combat?.started ? `c:${combat.id}` : `e:${counter}`}:${session}`;
    }
    const combat = activeCombat();
    // "turn": any combatant's turn (out-of-turn talents such as Rebuke); always free outside combat
    if (kind === "turn") return combat?.started ? `t:${turnKey(combat)}` : null;
    return combat?.started ? `r:${combat.id}:${combat.round}` : null;
  }

  /** The talents of an actor that have a use limit, with their state. */
  static limited(actor) {
    const out = [];
    const seen = new Set();
    for (const talent of actor?.talentList ?? []) {
      const kind = this.frequency(talent);
      const key = slug(talent?.name);
      if (!kind || !key || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, name: talent.name, kind, rank: Number(talent.rank) || 1, used: this.used(actor, key, kind), description: talent.description ?? "" });
    }
    return out;
  }

  static used(actor, key, kind) {
    const period = this.period(kind);
    if (!period) return false;
    return actor?.flags?.starwarsffg?.[FLAG]?.[key] === period;
  }

  /**
   * Use a talent: mark it, apply what it does, and say so in chat.
   * @param {Actor} actor
   * @param {string} name  the talent's name
   */
  static async use(actor, name) {
    if (!actor?.isOwner) return;
    const entry = this.limited(actor).find((talent) => talent.name === name || talent.key === slug(name));
    if (!entry) return;
    if (entry.used) {
      if (!game.user.isGM) return ui.notifications.warn(game.i18n.format("SWFFG.TalentUses.AlreadyUsed", { talent: entry.name, period: game.i18n.localize(`SWFFG.TalentUses.Period.${entry.kind}`) }));
      const again = await DialogV2.confirm({
        window: { title: entry.name },
        content: `<p>${loc("SWFFG.TalentUses.UseAgain", { talent: entry.name, period: game.i18n.localize(`SWFFG.TalentUses.Period.${entry.kind}`) })}</p>`,
        classes: ["dialog", "starwarsffg"],
        rejectClose: false,
      });
      if (again !== true) return;
    }

    const update = {};
    const period = this.period(entry.kind);
    if (period) update[`flags.starwarsffg.${FLAG}.${entry.key}`] = period;
    const lines = [];
    // Second Wind: strain equal to its ranks
    if (entry.key === "second-wind") {
      const track = strainTrack(actor, false);
      const before = Number(actor.system?.stats?.[track]?.value) || 0;
      if (track && before > 0) {
        const after = Math.max(0, before - entry.rank);
        update[`system.stats.${track}.value`] = after;
        lines.push(game.i18n.format("SWFFG.TalentUses.SecondWind", { amount: before - after, from: before, to: after }));
      }
    }
    if (entry.key === "jump-up" && findStatusEffect(actor, STATUS.prone)) {
      await removeStatusLocal(actor, STATUS.prone);
      lines.push(game.i18n.format("SWFFG.TalentUses.JumpUp", { name: actor.name }));
    }
    if (!foundry.utils.isEmpty(update)) await actor.update(update);

    const description = await foundry.applications.ux.TextEditor.implementation.enrichHTML(normalizeOggDudeBreaks(entry.description), { async: true });
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card ffg-talent-use-card">
        <div class="ffg-spend-card-title"><i class="fa-solid fa-star"></i> <strong>${loc("SWFFG.TalentUses.Card", { name: actor.name, talent: entry.name })}</strong></div>
        <div class="ffg-spend-card-desc">${loc(`SWFFG.TalentUses.Limit.${entry.kind}`)}</div>
        ${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(line)}</div>`).join("")}
        <details class="ffg-talent-use-text"><summary>${loc("SWFFG.TalentUses.Text")}</summary>${description}</details>
      </div>`,
    });
  }

  /* -------------------------------------------- */
  /*  The talent list                             */
  /* -------------------------------------------- */

  /** Put a Use button on every limited talent of a rendered actor sheet. */
  static decorateSheet(app, element) {
    if (!this.enabled) return;
    const actor = app?.document ?? app?.actor;
    if (!actor || !["character", "nemesis", "rival"].includes(actor.type)) return;
    const root = element instanceof HTMLElement ? element : element?.[0] ?? app.element;
    if (!root) return;
    const limited = new Map(this.limited(actor).map((entry) => [entry.name, entry]));
    if (!limited.size) return;
    for (const row of root.querySelectorAll(".talent-list li.item[data-item-name]")) {
      const entry = limited.get(row.dataset.itemName);
      const controls = row.querySelector(".item-controls");
      if (!entry || !controls || controls.querySelector(".ffg-talent-use")) continue;
      const button = document.createElement("a");
      button.className = `item-control ffg-talent-use${entry.used ? " used" : ""}`;
      button.dataset.tooltip = game.i18n.format(entry.used ? "SWFFG.TalentUses.UsedTooltip" : "SWFFG.TalentUses.UseTooltip", { period: game.i18n.localize(`SWFFG.TalentUses.Period.${entry.kind}`) });
      button.innerHTML = `<i class="fa-solid ${entry.used ? "fa-hourglass-end" : "fa-star"}"></i>`;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.use(actor, entry.name);
      });
      controls.prepend(button);
    }
  }

  /** Redraw sheets and the Pilot when a period ends. Call once at ready. */
  static register() {
    if (!this.enabled) return;
    for (const hook of ["renderActorSheetFFG"]) Hooks.on(hook, (app, element) => this.decorateSheet(app, element));
    // only the Use buttons change, so they are redrawn in place rather than the whole sheet
    const rerender = () => {
      for (const app of foundry.applications.instances.values()) {
        const actor = app.document;
        if (!(actor instanceof Actor) || !app.rendered || !["character", "nemesis", "rival"].includes(actor.type)) continue;
        for (const button of app.element?.querySelectorAll?.(".ffg-talent-use") ?? []) button.remove();
        this.decorateSheet(app, app.element);
      }
      Hooks.callAll("ffgTalentUsesChanged");
    };
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if ([`starwarsffg.${COUNTER}`, "starwarsffg.destinySession"].includes(setting?.key)) rerender();
      });
    }
    Hooks.on("deleteCombat", rerender);
    Hooks.on("updateCombat", (combat, changes) => {
      if ("round" in changes) rerender();
    });
  }
}
