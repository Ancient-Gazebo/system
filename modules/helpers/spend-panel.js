/**
 * The list a roll's results are spent from. The Spend button of a roll card opens it in a window (SpendResultsDialog) or
 * under the card, by each user's own setting (`SpendResults.inCard`). It is the same list, built here, in both.
 *
 * Every option has its description, how often it was used, who it lands on and a button per price. A press on a price
 * picks the option; several picks are carried out together with Apply. A pick is paid with the symbol that was pressed
 * until its price is clicked in the list of picks, where there is another way to pay. The window also shows what was
 * bought already, with an Undo on each line that can be taken back; under the card that is on the report card.
 *
 * Nothing is decided here. The options, who they land on and why one is not to be had come from SpendResults, which
 * checks every pick again when it carries the request out (helpers/spend-results.js).
 *
 * The list is kept per message on this client, so the card may be drawn again (each spend does that) without losing
 * picks. Clicks are caught by one capture-phase listener for the page, as for the other card buttons
 * (attack-card-buttons.js). A card shown as a notification fades away by itself: there Spend opens the window.
 *
 * The idea and the layout are Sasmira's (starwarsffg fork, MIT licence); the code is not theirs.
 */
import SpendResults, { PLAYER_SYMBOLS, SYMBOLS, SpendResultsDialog, richText, symbolIcon } from "./spend-results.js";
import { escapeHTML, loc } from "./html.js";

/** The dearer symbol of each half: worth keeping for what only it can buy. */
const STRONG = new Set(["triumph", "despair"]);
/** How long the Apply button waits for an answer before it can be pressed again (the GM may have dropped). */
const ANSWER_MS = 8000;
/** The groups in the window's order; the table's options are split by what they are paid with. */
const GROUPS = [
  ["weapon", "SWFFG.Spend.Groups.Weapon", (option) => option.group === "weapon"],
  ["plus", "SWFFG.Spend.Groups.Positive", (option) => option.group === "table" && isPlus(option)],
  ["minus", "SWFFG.Spend.Groups.Negative", (option) => option.group === "table" && !isPlus(option)],
  ["talent", "SWFFG.Spend.Groups.Talent", (option) => option.group === "talent"],
  ["item", "SWFFG.Spend.Groups.Item", (option) => option.group === "item"],
  ["custom", "SWFFG.Spend.Groups.Custom", (option) => option.group === "custom"],
];
const isPlus = (option) => PLAYER_SYMBOLS.some((symbol) => symbol in option.costs);

/**
 * What each pick is paid with: as few triumphs and despairs as possible, then as little of the rest.
 * @param {{costs: Object<string, number>, symbol?: ?string}[]} picks  `symbol`: the spender's own choice
 * @param {Object<string, number>} remaining
 * @returns {?string[]} a symbol for each pick, or null when the results do not stretch to all of them
 */
export function payFor(picks, remaining) {
  const left = { ...remaining };
  const chosen = [];
  let best = null;
  let bestPrice = Infinity;
  const walk = (index, price) => {
    if (price >= bestPrice) return;
    if (index === picks.length) {
      best = [...chosen];
      bestPrice = price;
      return;
    }
    const { costs, symbol } = picks[index];
    for (const name of ["advantage", "threat", "triumph", "despair"]) {
      const cost = costs[name];
      if (!cost || (symbol && symbol !== name) || left[name] < cost) continue;
      left[name] -= cost;
      chosen[index] = name;
      walk(index + 1, price + (STRONG.has(name) ? 1000 : 1) * cost);
      left[name] += cost;
    }
  };
  walk(0, 0);
  return best;
}

export default class SpendPanel {
  /** message id -> `{open (under the card), context, closed: Set, picks: [{optionId, symbol, target}], targets: {optionId: uuid}, pending}` */
  static _states = new Map();

  /** The page, and every window the chat log may have been moved into. */
  static _documents = new Set();

  static register() {
    const listen = (doc) => {
      this._documents.add(doc);
      doc.addEventListener("click", (event) => this._onClick(event), { capture: true });
      doc.addEventListener("change", (event) => this._onChange(event), { capture: true });
    };
    listen(document);
    Hooks.on("openDetachedWindow", (_id, win) => {
      if (win?.document) listen(win.document);
    });
    Hooks.on("closeDetachedWindow", (_id, win) => this._documents.delete(win?.document));
    // the Undo buttons of the window come from the report cards
    const reported = (message) => SpendResults.reportOf(message)?.source;
    Hooks.on("createChatMessage", (message) => reported(message) && this.redraw(reported(message)));
    Hooks.on("deleteChatMessage", (message) => {
      this._states.delete(message.id);
      if (reported(message)) this.redraw(reported(message));
    });
    // who can be aimed at, and what is on offer, follow the targets and the fight
    for (const hook of ["targetToken", "updateCombat", "createCombat", "deleteCombat"]) Hooks.on(hook, () => this.redraw());
  }

  /* -------------------------------------------- */
  /*  Drawing                                     */
  /* -------------------------------------------- */

  /** Put the list under a card's strip, if it is open. */
  static draw(strip, message) {
    const old = strip.parentElement?.querySelector(":scope > .ffg-spend-panel");
    const scroll = old?.querySelector(".ffg-spend-list")?.scrollTop ?? 0;
    old?.remove();
    const button = strip.querySelector(".ffg-spend-open");
    const state = this._states.get(message.id);
    const open = !!state?.open && SpendResults.inCard;
    button?.setAttribute("aria-expanded", String(open));
    // the list counts what is left itself, picks included
    strip.classList.toggle("open", open);
    if (!open) return;
    const panel = this._build(message, state);
    strip.after(panel);
    panel.querySelector(".ffg-spend-list").scrollTop = scroll;
  }

  /** The list for the window. */
  static forWindow(message) {
    return this._build(message, this._state(message), { bought: true });
  }

  /** What this client has picked and folded away for a message. */
  static _state(message) {
    let state = this._states.get(message.id);
    if (!state) {
      state = { open: false, context: SpendResults.defaultContext(), closed: new Set(), picks: [], targets: {}, pending: false };
      this._states.set(message.id, state);
    }
    return state;
  }

  /** Draw the open lists again: one message's, or all of them. */
  static redraw(messageId = null) {
    SpendResultsDialog.refresh(messageId);
    for (const [id] of messageId ? [[messageId]] : [...this._states]) {
      const message = game.messages.get(id);
      if (!message) continue;
      for (const doc of this._documents) {
        for (const strip of doc.querySelectorAll(`[data-message-id="${id}"] .ffg-spend-strip`)) {
          if (strip.querySelector(".ffg-spend-open")) this.draw(strip, message);
        }
      }
    }
  }

  /** What can be bought from this roll by this user, with the picks that still stand. */
  static _read(message, state) {
    const allowed = SpendResults.symbolsFor(game.user, message);
    const remaining = SpendResults.remaining(message);
    for (const symbol of SYMBOLS) if (!allowed.includes(symbol)) remaining[symbol] = 0;
    const options = SpendResults.options(message, state.context)
      .filter((option) => SpendResults.mayPick(game.user, option))
      .map((option) => ({ ...option, costs: Object.fromEntries(Object.entries(option.costs).filter(([symbol]) => allowed.includes(symbol))) }))
      .filter((option) => Object.keys(option.costs).length);
    const byId = new Map(options.map((option) => [option.id, option]));
    // what was picked may have gone since: a target lost, the results spent by somebody else
    state.picks = state.picks.filter((pick) => byId.has(pick.optionId));
    const priced = () => state.picks.map((pick) => ({ costs: byId.get(pick.optionId).costs, symbol: pick.symbol }));
    let payment = payFor(priced(), remaining);
    if (!payment) {
      for (const pick of state.picks) pick.symbol = null;
      payment = payFor(priced(), remaining);
    }
    while (!payment) {
      state.picks.pop();
      payment = payFor(priced(), remaining);
    }
    const left = { ...remaining };
    state.picks.forEach((pick, index) => (left[payment[index]] -= byId.get(pick.optionId).costs[payment[index]]));
    return { options, byId, remaining, payment, left, priced };
  }

  /** Why an option cannot be picked (again), or null. */
  static _blocked(message, state, read, option, symbol) {
    const picked = state.picks.filter((pick) => pick.optionId === option.id).length;
    const used = SpendResults.state(message).history.filter((entry) => entry.option === option.id).length;
    if (option.max && used + picked >= option.max) return game.i18n.format("SWFFG.Spend.Errors.MaxReached", { max: option.max });
    const limit = SpendResults.limitUse(message, option);
    if (limit) {
      const same = state.picks.filter((pick) => read.byId.get(pick.optionId)?.limit === option.limit).length;
      if (limit.used + same >= limit.max) return game.i18n.format("SWFFG.Spend.Errors.BoostCap", { max: limit.max });
    }
    const reason = SpendResults.unavailableReason(message, option);
    if (reason) return reason;
    if (!SpendResults.targetAvailable(option, message)) {
      return game.i18n.localize(option.target === "target" ? "SWFFG.Spend.Target.NoneTargeted" : option.target === "nextAlly" ? "SWFFG.Spend.Errors.NoAllySlot" : "SWFFG.Spend.Target.NoAllies");
    }
    if (!payFor([...read.priced(), { costs: option.costs, symbol }], read.remaining)) return game.i18n.localize("SWFFG.Spend.Panel.NotEnough");
    return null;
  }

  static _build(message, state, { bought = false } = {}) {
    const read = this._read(message, state);
    const rolled = SpendResults.rolled(message);
    const allowed = SpendResults.symbolsFor(game.user, message);
    const note = SpendResults.canSpend(game.user, message) ? "SWFFG.Spend.Dialog.PlayerNote" : "SWFFG.Spend.Dialog.FoeNote";
    const panel = document.createElement("div");
    panel.className = `ffg-spend-panel${state.pending ? " pending" : ""}`;

    const badges = SYMBOLS.filter((symbol) => rolled[symbol] > 0)
      .map((symbol) => {
        const left = allowed.includes(symbol) ? read.left[symbol] : SpendResults.remaining(message)[symbol];
        return `<span class="ffg-spend-badge${left ? "" : " spent"}">${symbolIcon(symbol)}<b>${left}</b><small>/ ${rolled[symbol]}</small></span>`;
      })
      .join("");
    const tabs = ["combat", "general"]
      .map((context) => `<button type="button" data-spend="context" data-context="${context}" aria-pressed="${context === state.context}">${loc(`SWFFG.Spend.Context.${context}`)}</button>`)
      .join("");
    const groups = GROUPS.map(([key, title, holds]) => this._group(message, state, read, key, title, read.options.filter(holds))).join("");
    const picks = state.picks
      .map((pick, index) => this._pick(message, state, read, { pick, index, option: read.byId.get(pick.optionId), symbol: read.payment[index] }))
      .join("");
    const count = state.picks.length;
    panel.innerHTML = `
      <div class="ffg-spend-badges">${badges}</div>
      <div class="ffg-spend-switch">${tabs}</div>
      ${game.user.isGM ? "" : `<p class="ffg-spend-none">${loc(note)}</p>`}
      <div class="ffg-spend-list">${groups || `<p class="ffg-spend-none">${loc("SWFFG.Spend.Dialog.Nothing")}</p>`}</div>
      ${bought ? this._bought(message) : ""}
      ${count ? `
      <div class="ffg-spend-picks">${picks}</div>
      <div class="ffg-spend-end">
        <button type="button" data-spend="clear"${state.pending ? " disabled" : ""}>${loc("SWFFG.Spend.Panel.Clear")}</button>
        <button type="button" class="ffg-spend-apply" data-spend="apply"${state.pending ? " disabled" : ""}><i class="fa-solid ${state.pending ? "fa-spinner fa-spin" : "fa-check"}" inert></i> ${loc("SWFFG.Spend.Panel.Apply", { count })}</button>
      </div>` : ""}`;
    return panel;
  }

  /** What was bought from this roll, the latest first. */
  static _bought(message) {
    const { history } = SpendResults.state(message);
    if (!history.length) return "";
    const rows = [...history].reverse().map((entry) => {
      const card = entry.id ? SpendResults.reportCard(message.id, entry.id) : null;
      const line = SpendResults.reportOf(card)?.lines.find((other) => other.id === entry.id);
      const undo = SpendResults.canUndo(game.user, card, line)
        ? `<button type="button" class="ffg-spend-undo" data-card="${card.id}" data-tooltip="${loc("SWFFG.Spend.Undo.Tooltip")}"><i class="fa-solid fa-rotate-left" inert></i> ${loc("SWFFG.Spend.Undo.Button")}</button>`
        : "";
      return `
        <div class="ffg-spend-had" data-line="${escapeHTML(entry.id ?? "")}">
          <span class="ffg-spend-badge">${symbolIcon(entry.symbol)}<b>${entry.cost}</b></span>
          <span class="ffg-spend-had-text"><b>${escapeHTML(entry.title ?? "")}</b>${line?.summary ? ` <small>${escapeHTML(line.summary)}</small>` : ""}</span>
          ${undo}
        </div>`;
    });
    return `<div class="ffg-spend-bought"><div class="ffg-spend-bought-title">${loc("SWFFG.Spend.Panel.Bought")}</div>${rows.join("")}</div>`;
  }

  static _group(message, state, read, key, title, options) {
    if (!options.length) return "";
    const closed = state.closed.has(key);
    const rows = closed ? "" : options.map((option) => this._option(message, state, read, option)).join("");
    return `<section class="ffg-spend-group ${key}"><button type="button" class="ffg-spend-group-head" data-spend="group" data-group="${key}" aria-expanded="${!closed}">
      <span>${loc(title)}</span><i class="fa-solid fa-chevron-${closed ? "down" : "up"}" inert></i></button>${rows}</section>`;
  }

  /** One option as the window shows it, with what is picked but not applied yet counted in. */
  static _option(message, state, read, option) {
    const picked = state.picks.filter((pick) => pick.optionId === option.id).length;
    const used = SpendResults.state(message).history.filter((entry) => entry.option === option.id).length;
    const limit = SpendResults.limitUse(message, option);
    const same = limit ? state.picks.filter((pick) => read.byId.get(pick.optionId)?.limit === option.limit).length : 0;
    const exhausted = (!!option.max && used + picked >= option.max) || (!!limit && limit.used + same >= limit.max);
    const blocked = SpendResults.unavailableReason(message, option);
    const count = option.max
      ? ` <span class="ffg-spend-count">${used + picked}/${option.max}</span>`
      : limit
        ? ` <span class="ffg-spend-count" data-tooltip="${loc("SWFFG.Spend.BoostCapTooltip", { max: limit.max })}">${limit.used + same}/${limit.max}</span>`
        : used + picked ? ` <span class="ffg-spend-count">×${used + picked}</span>` : "";
    // not `disabled`: a disabled button shows no tooltip, and the reason is in it
    const buttons = Object.entries(option.costs)
      .map(([symbol, cost]) => {
        const reason = state.pending ? null : this._blocked(message, state, read, option, symbol);
        return `<button type="button" class="ffg-spend-pay" data-spend="add" data-option="${escapeHTML(option.id)}" data-symbol="${symbol}" aria-disabled="${!!reason || !!state.pending}"${reason ? ` data-tooltip="${escapeHTML(reason)}"` : ""}>${symbolIcon(symbol)}<b>${cost}</b></button>`;
      })
      .join("");
    return `
      <div class="ffg-spend-option${exhausted ? " exhausted" : ""}${picked ? " picked" : ""}" data-row="${escapeHTML(option.id)}">
        <div class="ffg-spend-option-text">
          <div class="ffg-spend-option-title">${escapeHTML(option.title)}${count}</div>
          ${option.description ? `<div class="ffg-spend-option-desc">${richText(option.description)}</div>` : ""}
          ${blocked ? `<div class="ffg-spend-target missing">${escapeHTML(blocked)}</div>` : SpendResults.targetControl(option, message, state.targets[option.id])}
        </div>
        <div class="ffg-spend-option-pay">${buttons}</div>
      </div>`;
  }

  static _pick(message, state, read, { pick, index, option, symbol }) {
    // the other way to pay, where there is one and the results stretch to it
    const other = Object.keys(option.costs).find((name) => name !== symbol);
    const swapped = read.priced();
    if (other) swapped[index] = { costs: option.costs, symbol: other };
    const canSwap = other && !state.pending && payFor(swapped, read.remaining);
    const price = `${symbolIcon(symbol)}<b>${option.costs[symbol]}</b>`;
    return `
      <div class="ffg-spend-pick" data-index="${index}">
        <span class="ffg-spend-pick-text"><b>${escapeHTML(option.title)}</b>${SpendResults.targetControl(option, message, pick.target)}</span>
        ${canSwap
          ? `<button type="button" class="ffg-spend-badge" data-spend="pay" data-symbol="${other}" data-tooltip="${loc("SWFFG.Spend.Panel.PayWith", { symbol: game.i18n.localize(`SWFFG.Spend.Symbols.${other}`) })}">${price}</button>`
          : `<span class="ffg-spend-badge">${price}</span>`}
        <button type="button" class="ffg-spend-remove" data-spend="remove" data-tooltip="${loc("SWFFG.Spend.Panel.Remove")}" aria-label="${loc("SWFFG.Spend.Panel.Remove")}"${state.pending ? " disabled" : ""}><i class="fa-solid fa-xmark" inert></i></button>
      </div>`;
  }

  /* -------------------------------------------- */
  /*  Use                                         */
  /* -------------------------------------------- */

  static _messageOf(element) {
    const holder = element.closest("[data-spend-message], [data-message-id]");
    return game.messages?.get(holder?.dataset.spendMessage ?? holder?.dataset.messageId) ?? null;
  }

  static _onClick(event) {
    // duck-typed: a node in a detached window is not an instance of this window's Element
    if (typeof event.target?.closest !== "function") return;
    const button = event.target.closest(".ffg-spend-open, .ffg-spend-undo, .ffg-spend-panel");
    if (!button) return;
    const message = this._messageOf(button);
    if (!message) return;
    // the target pickers keep their own clicks, but nothing of ours reaches the card
    event.stopPropagation();
    if (event.target.closest("select")) return;
    event.preventDefault();
    if (button.classList.contains("ffg-spend-open")) return this._toggle(message, button);
    if (button.classList.contains("ffg-spend-undo")) {
      if (button.disabled) return;
      button.disabled = true;
      // a refusal leaves the card as it is
      setTimeout(() => (button.disabled = false), 3000);
      return SpendResults.requestUndo(button.dataset.card ?? message.id, button.closest("[data-line]")?.dataset.line);
    }
    const control = event.target.closest("[data-spend]");
    const state = this._states.get(message.id);
    if (!control || !state || control.disabled || control.getAttribute("aria-disabled") === "true") return;
    return this._act(message, state, control);
  }

  static _onChange(event) {
    const select = typeof event.target?.matches === "function" && event.target.matches(".ffg-spend-panel select[data-target]") ? event.target : null;
    const state = select && this._states.get(this._messageOf(select)?.id);
    if (!state) return;
    const row = select.closest("[data-row]");
    if (row) state.targets[row.dataset.row] = select.value;
    else {
      const pick = state.picks[Number(select.closest("[data-index]")?.dataset.index)];
      if (pick) pick.target = select.value;
    }
  }

  static _toggle(message, button) {
    if (!SpendResults.inCard || button.closest("#chat-notifications")) return SpendResultsDialog.open(message.id);
    const first = !this._states.has(message.id);
    const state = this._state(message);
    state.open = !state.open;
    // there is little room: a GM opening a player's roll is there for its threat and despair
    const remaining = first ? SpendResults.remaining(message) : {};
    if (game.user.isGM && !message.isAuthor && (remaining.threat || remaining.despair)) for (const group of ["weapon", "plus"]) state.closed.add(group);
    this.redraw(message.id);
    const panel = button.closest(".ffg-spend-strip")?.nextElementSibling;
    if (state.open && panel?.classList.contains("ffg-spend-panel")) panel.scrollIntoView({ block: "nearest" });
  }

  static _act(message, state, control) {
    if (state.pending) return;
    const index = Number(control.closest("[data-index]")?.dataset.index);
    switch (control.dataset.spend) {
      case "context":
        state.context = control.dataset.context;
        break;
      case "group":
        if (!state.closed.delete(control.dataset.group)) state.closed.add(control.dataset.group);
        break;
      case "add":
        state.picks.push({
          optionId: control.dataset.option,
          symbol: control.dataset.symbol,
          target: control.closest("[data-row]")?.querySelector("[data-target]")?.value ?? null,
        });
        break;
      case "remove":
        state.picks.splice(index, 1);
        break;
      case "pay":
        if (state.picks[index]) state.picks[index].symbol = control.dataset.symbol;
        break;
      case "clear":
        state.picks = [];
        break;
      case "apply":
        return this._apply(message, state, control);
    }
    this.redraw(message.id);
  }

  static async _apply(message, state, control) {
    // who each lands on is read off the list as it stands, the first of a picker included
    const panel = control.closest(".ffg-spend-panel");
    const { payment } = this._read(message, state);
    const picks = state.picks.map((pick, index) => ({
      optionId: pick.optionId,
      symbol: payment[index],
      targetUuid: panel.querySelector(`[data-index="${index}"] [data-target]`)?.value ?? pick.target ?? null,
    }));
    if (!picks.length) return;
    state.pending = true;
    this.redraw(message.id);
    clearTimeout(state.timer);
    state.timer = setTimeout(() => this.settle(message.id, false), ANSWER_MS + picks.length * 1000);
    try {
      await SpendResults.request({ messageId: message.id, context: state.context, picks });
    } catch (err) {
      console.error("Star Wars FFG | Spend Results failed", err);
      this.settle(message.id, false);
    }
  }

  /**
   * A request was answered.
   * @param {?string} messageId
   * @param {boolean} done  it was carried out: the picks are used up
   */
  static settle(messageId, done) {
    const state = this._states.get(messageId);
    if (!state) return;
    clearTimeout(state.timer);
    state.pending = false;
    if (done) state.picks = [];
    this.redraw(messageId);
  }
}
