/**
 * Competitive checks (Age of Rebellion p.32): several characters make the same check, the most net successes win, then
 * triumphs, then net advantage; still even is a draw.
 *
 * A roll request sent as one (apps/roll-request.js) posts a card with everybody asked. Each roll carries
 * `flags.starwarsffg.contest`; the active GM writes the results on the card, one at a time. The GM rolls for the
 * selected tokens from the card.
 */
import { escapeHTML } from "./html.js";

const FLAG = "contest";
const t = (key, data) => (data ? game.i18n.format(`SWFFG.CompetitiveCheck.${key}`, data) : game.i18n.localize(`SWFFG.CompetitiveCheck.${key}`));
const int = (value) => Math.trunc(Number(value)) || 0;

/** Net results in the order they decide. */
const score = (entry) => [entry.success, entry.triumph, entry.advantage];
function compare(a, b) {
  const [left, right] = [score(a), score(b)];
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return right[i] - left[i];
  return 0;
}

let queue = Promise.resolve();

export default class CompetitiveCheck {
  /**
   * Post the card.
   * @param {object} request  the roll request everybody gets
   * @param {{uuid: string, name: string}[]} entrants
   * @returns {Promise<ChatMessage>}
   */
  static async open(request, entrants) {
    const contest = { request, entries: Object.fromEntries(entrants.map((entry) => [foundry.utils.randomID(), { uuid: entry.uuid, name: entry.name }])) };
    return ChatMessage.create({ content: this._content(contest), speaker: { alias: game.user.name }, flags: { starwarsffg: { contestCard: contest } } });
  }

  static _content(contest) {
    const entries = Object.values(contest.entries);
    const done = entries.filter((entry) => entry.done);
    const passed = done.filter((entry) => entry.success > 0).sort(compare);
    const ranked = [...done].sort(compare);
    const over = entries.length > 0 && done.length === entries.length;
    const best = passed[0];
    const winners = best ? passed.filter((entry) => compare(entry, best) === 0) : [];
    const rows = [...ranked, ...entries.filter((entry) => !entry.done)]
      .map((entry) => `<li class="${over && winners.includes(entry) ? "ffg-contest-winner" : ""}">${escapeHTML(entry.name)}: ${escapeHTML(entry.done ? t("Result", { success: entry.success, triumph: entry.triumph, advantage: entry.advantage }) : t("Waiting"))}</li>`)
      .join("");
    const verdict = !over ? "" : winners.length === 1 ? t("Winner", { name: winners[0].name }) : winners.length ? t("Draw", { names: winners.map((entry) => entry.name).join(", ") }) : t("Nobody");
    return `<div class="ffg-spend-card ffg-contest">
      <div class="ffg-recovery-title"><i class="fa-solid fa-flag-checkered"></i> ${escapeHTML(t("Title", { skill: contest.request.skillLabel ?? contest.request.skill }))}</div>
      ${contest.request.label ? `<div class="ffg-spend-card-auto">${escapeHTML(contest.request.label)}</div>` : ""}
      <ol>${rows}</ol>
      ${verdict ? `<div class="ffg-spend-card-auto"><strong>${escapeHTML(verdict)}</strong></div>` : ""}
      <button type="button" class="ffg-contest-roll"><i class="fa-solid fa-dice-d20"></i> ${escapeHTML(t("RollFor"))}</button>
    </div>`;
  }

  /** The active GM puts a roll on its card. */
  static _record(message) {
    const roll = message.flags?.starwarsffg?.[FLAG];
    if (!roll || game.users.activeGM !== game.user) return;
    const ffg = message.rolls?.[0]?.ffg ?? {};
    queue = queue.then(async () => {
      const card = game.messages.get(roll.id);
      const contest = foundry.utils.deepClone(card?.flags?.starwarsffg?.contestCard);
      if (!contest) return;
      const waiting = Object.values(contest.entries).find((entry) => entry.uuid === roll.uuid);
      const entry = waiting ?? (contest.entries[foundry.utils.randomID()] = { uuid: roll.uuid, name: roll.name });
      Object.assign(entry, { done: true, success: int(ffg.success), triumph: int(ffg.triumph), advantage: int(ffg.advantage) - int(ffg.threat) });
      await card.update({ content: this._content(contest), "flags.starwarsffg.contestCard": contest });
    }).catch((err) => CONFIG.logger?.error?.("Competitive check: could not write a result", err));
  }

  static register() {
    Hooks.on("createChatMessage", (message) => this._record(message));
    document.addEventListener("click", async (event) => {
      const button = event.target?.closest?.(".ffg-contest-roll");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      const message = game.messages.get(button.closest("[data-message-id]")?.dataset.messageId);
      const contest = message?.flags?.starwarsffg?.contestCard;
      const actors = [...new Set((canvas?.tokens?.controlled ?? []).map((token) => token.actor).filter((actor) => actor?.isOwner && actor.type !== "vehicle"))];
      if (!contest) return;
      if (!actors.length) return ui.notifications.warn(t("SelectToken"));
      const { default: RollRequestApp } = await import("../apps/roll-request.js");
      const { default: RollBuilderFFG } = await import("../dice/roll-builder.js");
      for (const actor of actors) {
        await RollBuilderFFG.whenFree();
        await RollRequestApp.openRoll({ ...contest.request, actorUuid: actor.uuid, contest: { id: message.id, uuid: actor.uuid, name: actor.name } });
      }
    }, { capture: true });
  }
}
