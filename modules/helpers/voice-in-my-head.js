/**
 * Voice In My Head (a unique flaw, Talent Automation): "The GM may, once per encounter, add a Despair to a
 * roll she makes." A GM-only entry in a roll card's right-click menu, once the result is known (table
 * ruling). The Despair is written into the stored roll with its failure, so the card, Apply Damage and
 * Spend Results all follow; it is marked `postRoll`, so a reroll of the card does not bring it along.
 *
 * The use is stamped like a limited talent's (helpers/talent-uses.js), so the entry comes back with the
 * next encounter. A result something already acted on (damage applied, a repair settled) is not undone.
 */
import TalentAutomation from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import SpendResults from "./spend-results.js";
import { hasAbility } from "./unique-abilities.js";
import { escapeHTML } from "./html.js";

const ABILITY = "Voice In My Head";
const SLUG = "voice-in-my-head";
/** Message flag on a card it was used on. */
const FLAG = "voiceInMyHead";

const int = (value) => Math.trunc(Number(value)) || 0;

export default class VoiceInMyHead {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /** @returns {boolean} whether the GM may add the Despair to this card */
  static available(message) {
    if (!this.enabled || !game.user.isGM || !message) return false;
    const flags = message.flags?.starwarsffg ?? {};
    if (message.flags?.core?.initiativeRoll || flags.destinyRerolledAs || flags[FLAG]) return false;
    if (!SpendResults.roll(message)?.hasFFG) return false;
    const roller = SpendResults.rollerActor(message);
    return hasAbility(roller, ABILITY) && !TalentUses.used(roller, SLUG, "encounter");
  }

  static async use(message) {
    if (!this.available(message)) return;
    const roller = SpendResults.rollerActor(message);
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    let index = -1;
    let data = null;
    for (let i = 0; i < rolls.length && index < 0; i++) {
      const parsed = JSON.parse(rolls[i]);
      if (parsed?.hasFFG) [index, data] = [i, parsed];
    }
    if (index < 0) return;
    const ffg = data.ffg ?? {};
    ffg.despair = int(ffg.despair) + 1;
    // the Despair's failure, cancelled against the successes already counted
    const net = int(ffg.success) - int(ffg.failure) - 1;
    ffg.success = Math.max(0, net);
    ffg.failure = Math.max(0, -net);
    data.ffg = ffg;
    data.addedResults = [
      ...(Array.isArray(data.addedResults) ? data.addedResults : []),
      { type: "Despair", symbol: "[DE]", value: 1, negative: false, source: "talent", postRoll: true },
    ];
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls, [`flags.starwarsffg.${FLAG}`]: true });
    const period = TalentUses.period("encounter");
    if (period) await roller.update({ [`flags.starwarsffg.talentUses.${SLUG}`]: period });
  }

  /** The line on a card it was used on. */
  static bindChatMessage(message, html) {
    if (!message?.flags?.starwarsffg?.[FLAG] || message.isContentVisible === false) return;
    const content = (html?.[0] ?? html)?.querySelector?.(".message-content");
    if (!content || content.querySelector(".ffg-voice-strip")) return;
    const strip = document.createElement("div");
    strip.className = "ffg-destiny-reroll-strip ffg-voice-strip";
    strip.innerHTML = `<i class="fa-solid fa-ghost"></i> <span><strong>${escapeHTML(ABILITY)}</strong>: ${escapeHTML(game.i18n.localize("SWFFG.VoiceInMyHead.Added"))}</span>`;
    content.append(strip);
  }

  /** The menu entry; the chat log collects them before `ready`, so this runs at init. */
  static registerContextMenu() {
    const messageOf = (li) => game.messages.get(li?.dataset?.messageId) ?? null;
    Hooks.on("getChatMessageContextOptions", (_app, options) => {
      options.push({
        label: game.i18n.localize("SWFFG.VoiceInMyHead.MenuEntry"),
        icon: '<i class="fa-solid fa-ghost"></i>',
        visible: (li) => {
          try {
            return this.available(messageOf(li));
          } catch (err) {
            CONFIG.logger?.warn?.("Voice In My Head: could not check a message", err);
            return false;
          }
        },
        onClick: (_event, li) => this.use(messageOf(li)),
      });
    });
  }
}
