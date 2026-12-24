/**
 * Sending money (Glass, or any currency the GM configured) from one character to another player's character: the coin
 * button on the sheet's currency box.
 *
 * Nobody has to accept it: the money moves at once and a card tells both players and the GM. A player cannot write to
 * somebody else's character, so who moves it is, in this order:
 *
 *   the active GM        over the `starwarsffg.sendCurrency` query, checking the request against its own data. Every
 *                        payment goes through this one client while it is on, so two cannot start from the same balance
 *   the sender           when no GM is on and they own both characters
 *   the other player     when no GM is on: the sender pays first, then the other player's client adds it
 *
 * In the last case the payment is stamped on the sender's character (`flags.starwarsffg.currencySending`) and on the
 * receiver's (`currencyReceived`). An answer that never arrives is settled from those: paid out, or refunded. A refund
 * takes the stamp off, and the other client adds nothing without it, so a late answer cannot pay twice.
 */
import CurrencyManager from "./currency.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";

const QUERY = "starwarsffg.sendCurrency";
const TIMEOUT_MS = 15000;
const NOTE_LENGTH = 200;

const t = (key, data) => (data ? game.i18n.format(`SWFFG.SendCurrency.${key}`, data) : game.i18n.localize(`SWFFG.SendCurrency.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);

/** A connected player (not a GM) who owns the actor; the one whose character it is, first. */
function playerOf(actor) {
  const owners = game.users.filter((user) => user.active && !user.isGM && actor.testUserPermission(user, "OWNER"));
  return owners.find((user) => user.character?.id === actor.id) ?? owners[0] ?? null;
}

export default class SendCurrency {
  /** Money moves one payment at a time on this client: two together would both start from the same balance. */
  static _queue = Promise.resolve();

  /**
   * The characters money can be sent to: the players' characters. Those other players have as their own and are online
   * with come first, then whoever is offline, and the user's own other characters last.
   */
  static recipients(source) {
    const rank = ({ actor, player }) => (!player ? 2 : player.isSelf ? 3 : player.character?.id === actor.id ? 0 : 1);
    return game.actors
      .filter((actor) => actor.type === "character" && actor.hasPlayerOwner && actor.uuid !== source?.uuid)
      .map((actor) => ({ actor, player: playerOf(actor) }))
      .sort((a, b) => rank(a) - rank(b) || a.actor.name.localeCompare(b.actor.name));
  }

  /* -------------------------------------------- */
  /*  The window                                  */
  /* -------------------------------------------- */

  /**
   * Ask whom to send how much, and send it.
   * @param {Actor} source
   * @param {string} [denomination]
   */
  static async prompt(source, denomination) {
    if (!source?.isOwner) return;
    const denom = CurrencyManager.resolveDenomination(denomination);
    const currency = CurrencyManager.label(denom);
    const balance = nat(CurrencyManager.getBalance(source, denom));
    if (!balance) return void ui.notifications.warn(t("Errors.Nothing", { name: source.name, currency }));
    const recipients = this.recipients(source);
    if (!recipients.length) return void ui.notifications.warn(t("Errors.NoRecipients"));

    const option = ({ actor, player }) =>
      `<option value="${actor.uuid}">${escapeHTML(player && !player.isSelf ? `${actor.name} (${player.name})` : actor.name)}</option>`;
    const group = (label, list) => (list.length ? `<optgroup label="${escapeHTML(label)}">${list.map(option).join("")}</optgroup>` : "");
    const content = `
      <div class="form-group"><label>${t("To")}</label><select name="target">
        ${group(t("Online"), recipients.filter((entry) => entry.player && !entry.player.isSelf))}${group(t("Offline"), recipients.filter((entry) => !entry.player))}${group(t("Yours"), recipients.filter((entry) => entry.player?.isSelf))}
      </select></div>
      <div class="form-group"><label>${t("Amount")}</label><input type="number" name="amount" step="1" /></div>
      <p class="hint ffg-send-currency-left"></p>
      <div class="form-group"><label>${t("Note")}</label><input type="text" name="note" maxlength="${NOTE_LENGTH}" placeholder="${escapeHTML(t("NoteHint"))}" /></div>`;
    const answer = await DialogV2.wait({
      window: { title: t("Title", { currency, name: source.name }), icon: "fa-solid fa-coins" },
      classes: ["dialog", "starwarsffg", "ffg-send-currency"],
      position: { width: 400 },
      content,
      buttons: [
        {
          action: "send",
          icon: "fa-solid fa-paper-plane",
          label: t("Send"),
          default: true,
          callback: (_event, _button, dialog) => {
            const field = (name) => dialog.element.querySelector(`[name="${name}"]`).value;
            return { target: field("target"), amount: nat(field("amount")), note: field("note") };
          },
        },
        { action: "cancel", icon: "fa-solid fa-xmark", label: game.i18n.localize("SWFFG.Cancel") },
      ],
      render: (_event, dialog) => {
        const input = dialog.element.querySelector('[name="amount"]');
        const left = dialog.element.querySelector(".ffg-send-currency-left");
        const button = dialog.element.querySelector('[data-action="send"]');
        const refresh = () => {
          const amount = Number(input.value);
          const valid = Number.isInteger(amount) && amount > 0 && amount <= balance;
          button.disabled = !valid;
          left.classList.toggle("over", amount > balance);
          left.textContent = amount > balance
            ? t("TooMuch", { amount: CurrencyManager.format(balance, denom) })
            : t(valid ? "Left" : "Have", { amount: CurrencyManager.format(valid ? balance - amount : balance, denom) });
        };
        input.addEventListener("input", refresh);
        refresh();
        input.focus();
      },
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object" || !answer.amount) return;
    const target = await fromUuid(answer.target);
    if (target) await this.send(source, target, answer.amount, denom, { note: answer.note });
  }

  /* -------------------------------------------- */
  /*  Sending                                     */
  /* -------------------------------------------- */

  /**
   * Send money, tell both sides, and warn the user when it could not be sent.
   * @param {Actor} source   owned by this user
   * @param {Actor} target
   * @param {number} amount
   * @param {string} [denomination]
   * @param {{note?: string}} [options]
   * @returns {Promise<boolean>}
   */
  static async send(source, target, amount, denomination, { note = "" } = {}) {
    const denom = CurrencyManager.resolveDenomination(denomination);
    const request = { sourceUuid: source.uuid, targetUuid: target.uuid, amount, denom };
    const gm = game.users.activeGM;
    let error;
    try {
      if (gm && !gm.isSelf) error = (await gm.query(QUERY, request, { timeout: TIMEOUT_MS }))?.error;
      else if (target.isOwner) error = await this._enqueue(() => this._move(source, target, amount, denom));
      else error = await this._enqueue(() => this._moveWithPlayer(source, target, request));
    } catch (err) {
      CONFIG.logger?.warn?.("Could not send the money", err);
      error = t(gm && !gm.isSelf ? "Errors.NoAnswer" : "Errors.Failed");
    }
    if (error) {
      ui.notifications.error(error);
      return false;
    }
    await this._announce(source, target, CurrencyManager.format(amount, denom), note);
    return true;
  }

  static _enqueue(task) {
    const result = this._queue.then(task);
    this._queue = result.catch(() => {});
    return result;
  }

  /** What stops a payment, or null. */
  static _problem(source, target, amount, denom) {
    if (!source || !target || source.uuid === target.uuid || target.type !== "character" || !target.hasPlayerOwner) return t("Errors.NoRecipient");
    if (!Number.isSafeInteger(amount) || amount <= 0 || !(denom in CurrencyManager.currencies)) return t("Errors.Amount");
    if (CurrencyManager.getBalance(source, denom) < amount) {
      return game.i18n.format("SWFFG.Currency.Error.InsufficientFunds", { name: source.name, amount: CurrencyManager.format(amount, denom) });
    }
    return null;
  }

  /** Move money between two characters this client may change. @returns {Promise<?string>} what went wrong */
  static async _move(source, target, amount, denom) {
    const problem = this._problem(source, target, amount, denom);
    if (problem) return problem;
    await CurrencyManager.deduct(source, amount, denom, { makeChange: false });
    try {
      await CurrencyManager.add(target, amount, denom);
    } catch (err) {
      CONFIG.logger?.warn?.("Could not pay the money out, it goes back to the sender", err);
      await CurrencyManager.add(source, amount, denom);
      return t("Errors.Refunded");
    }
    return null;
  }

  /** No GM is on: this client pays, the other player's client adds it. @returns {Promise<?string>} what went wrong */
  static async _moveWithPlayer(source, target, request) {
    const { amount, denom } = request;
    const player = playerOf(target);
    if (!player) return t("Errors.NobodyOnline");
    const problem = this._problem(source, target, amount, denom);
    if (problem) return problem;
    const id = foundry.utils.randomID();
    await this._change(source, -amount, denom, { "flags.starwarsffg.currencySending": id });
    try {
      const answer = await player.query(QUERY, { ...request, id }, { timeout: TIMEOUT_MS });
      if (answer?.ok) return null;
    } catch (err) {
      CONFIG.logger?.warn?.("The other player's client did not answer", err);
    }
    // it may have been paid out with the answer lost
    if (target.flags?.starwarsffg?.currencyReceived === id) return null;
    await this._change(source, amount, denom, { "flags.starwarsffg.currencySending": null });
    return t("Errors.Refunded");
  }

  static async _change(actor, delta, denom, flags) {
    const previous = CurrencyManager.getBalance(actor, denom);
    await actor.update({ [`system.currency.${denom}`]: previous + delta, ...flags });
    CurrencyManager._notify(actor, denom, previous, previous + delta);
  }

  /** Another user's payment: moved by the active GM, or its second half added by the player receiving it. */
  static async _onQuery({ sourceUuid, targetUuid, amount, denom, id } = {}, { user } = {}) {
    const [source, target] = await Promise.all([fromUuid(sourceUuid), fromUuid(targetUuid)]);
    if (!(source instanceof Actor) || !(target instanceof Actor) || !source.testUserPermission(user, "OWNER")) return { error: t("Errors.NoRecipient") };
    if (!id) {
      if (!game.user.isActiveGM) return { error: t("Errors.NoAnswer") };
      const error = await this._enqueue(() => this._move(source, target, amount, denom));
      return error ? { error } : { ok: true };
    }
    return this._enqueue(async () => {
      const paid = source.flags?.starwarsffg?.currencySending === id && target.flags?.starwarsffg?.currencyReceived !== id;
      if (!paid || !target.isOwner || !Number.isSafeInteger(amount) || amount <= 0 || !(denom in CurrencyManager.currencies)) return { error: t("Errors.Refunded") };
      await this._change(target, amount, denom, { "flags.starwarsffg.currencyReceived": id });
      return { ok: true };
    });
  }

  /** The card both players and the GMs see. */
  static async _announce(source, target, amount, note) {
    const text = String(note ?? "").trim().slice(0, NOTE_LENGTH);
    const line = t("Done", { source: source.name, target: target.name, amount });
    const whisper = game.users
      .filter((user) => user.isGM || source.testUserPermission(user, "OWNER") || target.testUserPermission(user, "OWNER"))
      .map((user) => user.id);
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: source }),
      whisper,
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-coins"></i> ${escapeHTML(line)}</div>${text ? `<p><em>${escapeHTML(text)}</em></p>` : ""}</div>`,
    });
  }

  static register() {
    if (CONFIG.queries) CONFIG.queries[QUERY] = (request, context) => this._onQuery(request ?? {}, context);
  }
}
