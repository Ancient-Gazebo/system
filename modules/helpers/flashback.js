/**
 * Flashbacks. House rule, table tool, setting `enableFlashbacks`: a player character suffers 2 or more strain to have
 * prepared for, or dealt with, what is in front of them ahead of time, with a Destiny Point on top for something
 * particularly impactful. How much it costs, and whether it takes a check, is the GM's call.
 *
 * A button in the Character Pilot (apps/character-pilot.js) asks for the fact and the price, charges it and says so in
 * chat. The Destiny Point goes first: with none left in the pool nothing is charged at all.
 */
import DestinySession from "./destiny-session.js";
import { chargeStrain, payDestiny } from "./talent-combat.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML, loc } from "./html.js";

const { DialogV2 } = foundry.applications.api;

const SETTING = "enableFlashbacks";
const MIN_STRAIN = 2;

const t = (key, data) => (data ? game.i18n.format(`SWFFG.Flashback.${key}`, data) : game.i18n.localize(`SWFFG.Flashback.${key}`));

export default class Flashback {
  static get enabled() {
    try {
      return game.settings.get("starwarsffg", SETTING);
    } catch (err) {
      return false;
    }
  }

  static mayUse(actor) {
    return this.enabled && actor?.type === "character" && actor.isOwner && Boolean(strainTrack(actor, true));
  }

  /** Ask what the flashback is and what it costs, then charge it. */
  static async open(actor) {
    if (!this.mayUse(actor)) return;
    const choice = await DialogV2.prompt({
      window: { title: t("Title", { name: actor.name }), icon: "fa-solid fa-clock-rotate-left" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 420 },
      content: `<p class="notes">${loc("SWFFG.Flashback.Hint")}</p>
        <div class="form-group stacked"><label>${loc("SWFFG.Flashback.Fact")}</label><textarea name="fact" rows="3" style="width:100%;resize:vertical;"></textarea></div>
        <div class="form-group"><label>${loc("SWFFG.Flashback.Strain", { min: MIN_STRAIN })}</label><input type="number" name="strain" min="${MIN_STRAIN}" step="1" value="${MIN_STRAIN}" /></div>
        <div class="form-group"><label>${loc("SWFFG.Flashback.Destiny")}</label><input type="checkbox" name="destiny" /></div>`,
      ok: {
        label: t("Confirm"),
        callback: (_event, button) => {
          const { fact, strain, destiny } = button.form.elements;
          return { fact: fact.value.trim(), strain: Math.max(MIN_STRAIN, Math.trunc(Number(strain.value)) || MIN_STRAIN), destiny: destiny.checked };
        },
      },
      rejectClose: false,
    });
    if (!choice) return;

    const lines = [];
    // refused (no point left, no GM) before any strain is suffered
    const paid = choice.destiny ? await payDestiny(actor) : null;
    const track = await chargeStrain(actor, choice.strain);
    lines.push(t(track === "wounds" ? "SufferedWounds" : "Suffered", { name: actor.name, count: choice.strain }));
    if (paid) lines.push(DestinySession.spentText(paid.side, paid.pool));

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card">
        <div class="ffg-spend-card-title"><i class="fa-solid fa-clock-rotate-left"></i> <strong>${loc("SWFFG.Flashback.Card", { name: actor.name })}</strong></div>
        ${choice.fact ? `<div class="ffg-spend-card-desc">${escapeHTML(choice.fact).replace(/\n/g, "<br>")}</div>` : ""}
        ${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(line)}</div>`).join("")}
      </div>`,
    });
  }
}
