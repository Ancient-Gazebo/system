/**
 * Force Duels (Unlimited Power p.~60, "Force Duels").
 *
 * When a Force power is used against another Force user, the target may resist with a power of their
 * own, and the two are locked in a duel over several rounds. Each round both duelists make the same
 * kind of check (a Force power check: their skill for the power, Force dice equal to their Force
 * rating, Average unless the GM says otherwise), and:
 *   - neither power takes effect yet; each duelist inflicts 1 strain on the other per net success;
 *   - last round's winner upgrades their check once; a duelist who switches power adds a setback die;
 *   - when someone's strain passes their threshold the duel ends, and the winner's power takes effect
 *     (the table resolves it);
 *   - a duelist may withdraw: the other then rolls alone, one difficulty easier, and their successes
 *     still land as strain on the one who left.
 * The duel lives on a chat card (flags.starwarsffg.forceDuel) kept by the active GM; each duelist's
 * owner rolls from the card.
 */
import DiceHelpers from "../helpers/dice-helpers.js";
import { strainTrack } from "../helpers/status-effects.js";
import { escapeHTML, loc } from "../helpers/html.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import CheckOutcome from "../dice/check-outcome.js";

const SOCKET = "system.starwarsffg";
const ROLL_EVENT = "ffgDuelRoll";
const ACT_EVENT = "ffgDuelAct";
const FLAG = "forceDuel";

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.ForceDuel.${key}`, data) : game.i18n.localize(`SWFFG.ForceDuel.${key}`));

function forceRating(actor) {
  const pool = actor?.system?.stats?.forcePool ?? {};
  return Math.max(n(pool.max), n(pool.adjusted));
}

export default class ForceDuel {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableForceDuels");
  }

  /* -------------------------------------------- */
  /*  Starting                                    */
  /* -------------------------------------------- */

  /** Start a duel between two selected or targeted tokens (GM). */
  static async start() {
    if (!game.user.isGM || !this.enabled) return;
    const tokens = [...new Set([...(canvas?.tokens?.controlled ?? []), ...Array.from(game.user.targets ?? [])])].filter((token) => token.actor && token.actor.type !== "vehicle");
    if (tokens.length !== 2) return ui.notifications.warn(t("Errors.TwoTokens"));
    const skillOptions = (actor) => {
      const skills = Object.entries(actor.system?.skills ?? {}).map(([key, skill]) => ({ key, label: game.i18n.localize(skill?.label ?? key) }));
      skills.sort((a, b) => a.label.localeCompare(b.label));
      return skills.map((skill) => `<option value="${escapeHTML(skill.key)}" ${skill.key === "Discipline" ? "selected" : ""}>${escapeHTML(skill.label)}</option>`).join("");
    };
    const rows = tokens
      .map((token, index) => `<fieldset><legend>${escapeHTML(token.name)}${forceRating(token.actor) ? ` (${t("Rating", { rating: forceRating(token.actor) })})` : ""}</legend>
        <div class="form-group"><label>${t("Power")}</label><input type="text" name="power${index}" placeholder="${t("PowerHint")}" /></div>
        <div class="form-group"><label>${t("Skill")}</label><select name="skill${index}">${skillOptions(token.actor)}</select></div></fieldset>`)
      .join("");
    const answer = await DialogV2.wait({
      window: { title: t("Title"), icon: "fa-solid fa-hand-sparkles" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 440 },
      content: `${rows}<div class="form-group"><label>${t("Difficulty")}</label><select name="difficulty">${[1, 2, 3, 4, 5]
        .map((value) => `<option value="${value}" ${value === 2 ? "selected" : ""}>${game.i18n.localize(`SWFFG.Difficulty${["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"][value]}`)}</option>`)
        .join("")}</select></div>`,
      buttons: [
        {
          action: "start",
          icon: "fa-solid fa-hand-sparkles",
          label: t("Start"),
          default: true,
          callback: (_e, _b, dialog) => {
            const el = dialog.element;
            return {
              difficulty: n(el.querySelector("[name=difficulty]").value) || 2,
              duelists: tokens.map((token, index) => ({
                uuid: token.actor.uuid,
                name: token.name,
                power: el.querySelector(`[name=power${index}]`).value.trim(),
                skill: el.querySelector(`[name=skill${index}]`).value,
              })),
            };
          },
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object") return;
    const duel = { round: 1, difficulty: answer.difficulty, lastWinner: null, over: false, winner: null, log: [], duelists: answer.duelists.map((entry) => ({ ...entry, rolled: null, withdrawn: false, switched: false })) };
    await ChatMessage.create({ speaker: { alias: t("Title") }, content: this.cardHTML(duel), flags: { starwarsffg: { [FLAG]: duel } } });
  }

  /* -------------------------------------------- */
  /*  The card                                    */
  /* -------------------------------------------- */

  static cardHTML(duel) {
    const rows = duel.duelists
      .map((entry, index) => {
        const actor = fromUuidSync(entry.uuid);
        const track = strainTrack(actor, true);
        const strain = track ? `${n(actor?.system?.stats?.[track]?.value)} / ${n(actor?.system?.stats?.[track]?.max)}` : "-";
        const status = entry.withdrawn ? t("Withdrawn") : entry.rolled ? t("Rolled", { successes: entry.rolled.success }) : t("Waiting");
        const buttons = duel.over || entry.withdrawn || entry.rolled
          ? ""
          : `<button type="button" data-duel="roll" data-index="${index}"><i class="fa-solid fa-dice-d20"></i> ${t("Roll")}</button>
             <button type="button" data-duel="switch" data-index="${index}"><i class="fa-solid fa-shuffle"></i> ${t("Switch")}</button>
             <button type="button" data-duel="withdraw" data-index="${index}"><i class="fa-solid fa-person-walking-arrow-right"></i> ${t("Withdraw")}</button>`;
        const winner = duel.lastWinner === entry.uuid && !duel.over ? ` <i class="fa-solid fa-crown" data-tooltip="${t("LastWinner")}"></i>` : "";
        return `<div class="ffg-duel-row"><div><strong>${escapeHTML(entry.name)}</strong>${winner} <small>${escapeHTML(entry.power || game.i18n.localize(CONFIG.FFG.skills?.[entry.skill]?.label ?? entry.skill))}</small></div>
          <div class="ffg-duel-meta">${t("Strain")}: ${strain} · ${escapeHTML(status)}</div>
          ${buttons ? `<div class="ffg-crit-auto-buttons">${buttons}</div>` : ""}</div>`;
      })
      .join("");
    const log = duel.log.slice(-6).map((line) => `<li>${escapeHTML(line)}</li>`).join("");
    const header = duel.over ? t("Over", { winner: duel.winner ?? t("Nobody") }) : t("RoundOf", { round: duel.round });
    return `<div class="ffg-spend-card ffg-duel-card">
      <div class="ffg-spend-card-title"><i class="fa-solid fa-hand-sparkles"></i> <strong>${escapeHTML(t("Title"))}</strong>: ${escapeHTML(header)}</div>
      ${rows}
      ${log ? `<ul class="ffg-duel-log">${log}</ul>` : ""}
    </div>`;
  }

  static async _save(message, duel) {
    await message.update({ content: this.cardHTML(duel), [`flags.starwarsffg.${FLAG}`]: duel });
  }

  /* -------------------------------------------- */
  /*  Rolling                                     */
  /* -------------------------------------------- */

  /** A duelist's check for the round, rolled by its owner. */
  static async roll(message, index) {
    const duel = message.flags.starwarsffg[FLAG];
    const entry = duel.duelists[index];
    const other = duel.duelists[1 - index];
    const actor = await fromUuid(entry.uuid);
    if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NotOwner"));
    const alone = other.withdrawn;
    const difficulty = Math.max(0, n(duel.difficulty) - (alone ? 1 : 0));
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: entry.skill, baseDifficulty: difficulty });
    const pool = rolled.dicePool;
    pool.force += forceRating(actor);
    const notes = [];
    if (duel.lastWinner === entry.uuid) {
      pool.upgrade(1);
      notes.push(t("Notice.Upgrade"));
    }
    if (entry.switched) {
      pool.setback += 1;
      notes.push(t("Notice.Switched"));
    }
    if (alone) notes.push(t("Notice.Alone", { name: other.name }));
    const label = game.i18n.localize(rolled.label ?? entry.skill);
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label ?? entry.skill,
      { name: entry.power || label, type: "skill" },
      t("Flavor", { name: entry.name, other: other.name, round: duel.round }),
      undefined,
      {
        rangeNotice: notes.length ? { lines: notes, warnings: [] } : null,
        outcome: { type: "duel", data: { actorUuid: actor.uuid, messageId: message.id, index, round: duel.round } },
      }
    );
  }

  /** Rolls and choices are settled one after another: two landing together would undo each other on the card. */
  static _queue = Promise.resolve();

  static _enqueue(work) {
    const run = this._queue.then(work);
    this._queue = run.catch(() => null);
    return run;
  }

  static _onRolled(payload) {
    return this._enqueue(() => this._recordRoll(payload));
  }

  static _onAct(payload) {
    return this._enqueue(() => this._recordAct(payload));
  }

  /** Record a duelist's roll; resolve the round once it is complete. Active GM only. */
  static async _recordRoll({ messageId, index, round, result, rerolled = false }) {
    const message = game.messages.get(messageId);
    let duel = foundry.utils.deepClone(message?.flags?.starwarsffg?.[FLAG]);
    if (!duel) return;
    if (duel.over || duel.round !== round) {
      if (!rerolled) return;
      duel = await this._reopen(message, duel, index, round);
      if (!duel) return;
    }
    duel.duelists[index].rolled = result;
    const ready = duel.duelists.every((entry) => entry.rolled || entry.withdrawn);
    if (!ready) return this._save(message, duel);
    await this._resolve(message, duel);
  }

  /**
   * A roll of the round just settled was rerolled: take that round back, while nobody has acted in the next one.
   * @returns {Promise<?object>} the duel as it stood before the round was settled
   */
  static async _reopen(message, duel, index, round) {
    const last = duel.last;
    const acted = !duel.over && duel.duelists.some((entry, i) => entry.rolled || entry.switched || entry.withdrawn !== last?.before.duelists[i].withdrawn);
    if (last?.round !== round || acted) {
      duel.log.push(t("Log.TooLate", { name: duel.duelists[index].name, round }));
      await this._save(message, duel);
      return null;
    }
    for (const { uuid, path, amount } of last.dealt) {
      const actor = await fromUuid(uuid);
      if (actor) await actor.update({ [path]: Math.max(0, n(foundry.utils.getProperty(actor._source, path)) - amount) });
    }
    return { ...last.before, last: null, log: [...last.before.log, t("Log.Rerolled", { name: duel.duelists[index].name, round })] };
  }

  /** Strain both ways, the round's winner, and whether the duel is over. */
  static async _resolve(message, duel) {
    const [a, b] = duel.duelists;
    const { last: _last, ...before } = foundry.utils.deepClone(duel);
    const dealt = [];
    const actors = await Promise.all(duel.duelists.map((entry) => fromUuid(entry.uuid)));
    const deal = async (actor, amount) => {
      const track = strainTrack(actor, true);
      if (!actor || !track || !amount) return;
      const path = `system.stats.${track}.value`;
      dealt.push({ uuid: actor.uuid, path, amount });
      await actor.update({ [path]: n(actor.system.stats[track]?.value) + amount });
    };
    const sa = a.rolled?.success ?? 0;
    const sb = b.rolled?.success ?? 0;
    // each duelist's successes land on the other as strain
    await deal(actors[1], sa);
    await deal(actors[0], sb);
    duel.log.push(t("Log.Round", { round: duel.round, a: a.name, sa, b: b.name, sb }));

    let winner = null;
    if (sa !== sb) winner = sa > sb ? 0 : 1;
    else if ((a.rolled?.advantage ?? 0) !== (b.rolled?.advantage ?? 0)) winner = (a.rolled?.advantage ?? 0) > (b.rolled?.advantage ?? 0) ? 0 : 1;
    if (a.withdrawn && !b.withdrawn) winner = 1;
    if (b.withdrawn && !a.withdrawn) winner = 0;

    const over = actors.map((actor) => {
      const track = strainTrack(actor, true);
      return !!track && n(actor.system.stats[track]?.value) > n(actor.system.stats[track]?.max);
    });
    if (over[0] || over[1]) {
      duel.over = true;
      const survivor = over[0] && over[1] ? winner : over[0] ? 1 : 0;
      duel.winner = survivor === null || survivor === undefined ? null : duel.duelists[survivor].name;
      duel.log.push(duel.winner ? t("Log.Won", { name: duel.winner, power: duel.duelists[survivor].power || t("TheirPower") }) : t("Log.Draw"));
    } else if (a.withdrawn && b.withdrawn) {
      duel.over = true;
      duel.log.push(t("Log.BothLeft"));
    } else {
      duel.lastWinner = winner === null ? null : duel.duelists[winner].uuid;
      if (winner !== null) duel.log.push(t("Log.Leads", { name: duel.duelists[winner].name }));
      duel.round += 1;
      for (const entry of duel.duelists) {
        entry.rolled = null;
        entry.switched = false;
      }
    }
    // for a reroll of one of its rolls
    duel.last = { round: before.round, before, dealt };
    await this._save(message, duel);
  }

  /** Switching power (a setback this round) or withdrawing. */
  static async act(message, index, action) {
    const duel = message.flags.starwarsffg[FLAG];
    const actor = await fromUuid(duel.duelists[index].uuid);
    if (!game.user.isGM && !actor?.isOwner) return;
    let power = null;
    if (action === "switch") {
      power = await DialogV2.prompt({
        window: { title: t("Switch") },
        classes: ["dialog", "starwarsffg"],
        content: `<div class="form-group"><label>${t("Power")}</label><input type="text" name="power" value="${escapeHTML(duel.duelists[index].power)}" /></div>`,
        ok: { label: t("Switch"), callback: (_e, button) => button.form.elements.power.value.trim() },
        rejectClose: false,
      });
      if (power === null || power === undefined) return;
    } else {
      const sure = await DialogV2.confirm({ window: { title: t("Withdraw") }, content: `<p>${loc("SWFFG.ForceDuel.WithdrawConfirm", { name: duel.duelists[index].name })}</p>`, classes: ["dialog", "starwarsffg"], rejectClose: false });
      if (sure !== true) return;
    }
    const payload = { messageId: message.id, index, action, power };
    if (game.user.isGM) return this._onAct(payload);
    if (!game.users.activeGM) return void ui.notifications.warn(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    game.socket.emit(SOCKET, { event: ACT_EVENT, ...payload });
  }

  static async _recordAct({ messageId, index, action, power }) {
    const message = game.messages.get(messageId);
    const duel = foundry.utils.deepClone(message?.flags?.starwarsffg?.[FLAG]);
    if (!duel || duel.over) return;
    const entry = duel.duelists[index];
    if (action === "switch") {
      entry.switched = true;
      if (power) entry.power = power;
      duel.log.push(t("Log.Switched", { name: entry.name, power: entry.power }));
    } else if (action === "withdraw") {
      entry.withdrawn = true;
      entry.rolled = null;
      duel.log.push(t("Log.Withdrew", { name: entry.name }));
      if (duel.duelists.every((other) => other.withdrawn || other.rolled)) return this._resolve(message, duel);
    }
    await this._save(message, duel);
  }

  /** The card's buttons, once for the page. */
  static _onClick(event) {
    const button = typeof event.target?.closest === "function" ? event.target.closest("[data-duel]") : null;
    if (!button) return;
    const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
    if (!message?.flags?.starwarsffg?.[FLAG]) return;
    event.preventDefault();
    event.stopPropagation();
    const index = n(button.dataset.index);
    if (button.dataset.duel === "roll") return this.roll(message, index);
    return this.act(message, index, button.dataset.duel);
  }

  /** Call once at ready. */
  static register() {
    // the round is settled and taken back on the GM's client, from the duel's own card
    CheckOutcome.define("duel", ({ messageId, index, round }, { ffg, rerolled, apart }) => {
      const result = { success: n(ffg.success), advantage: n(ffg.advantage), triumph: n(ffg.triumph), despair: n(ffg.despair) };
      const payload = { messageId, index, round, result, rerolled };
      if (game.user.isGM) return apart(() => this._onRolled(payload));
      game.socket.emit(SOCKET, { event: ROLL_EVENT, ...payload });
    });
    document.addEventListener("click", (event) => this._onClick(event), { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", (event) => this._onClick(event), { capture: true }));
    game.socket.on(SOCKET, async (data) => {
      if (!game.users.activeGM?.isSelf) return;
      if (data?.event === ROLL_EVENT) await this._onRolled(data);
      else if (data?.event === ACT_EVENT) await this._onAct(data);
    });
  }
}
