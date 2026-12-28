/**
 * Spending results in the roll card itself.
 *
 * The Spend button of a roll card opens a list under it: what can be bought, by price, in two halves (advantage and
 * triumph; threat and despair, for the GM). Options are picked by clicking, several at a time, and carried out together
 * with Apply. What each pick is paid with is worked out here ({@link payFor}): the cheap symbols first, a triumph or a
 * despair only where they fall short. A click on a pick's price pays with the other symbol instead.
 *
 * Nothing is decided here. The options, who they land on and why one is not to be had come from SpendResults, which
 * checks every pick again when it carries the request out (helpers/spend-results.js). Options that cost more than the
 * roll has left are not listed.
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
const GROUP_ICON = { weapon: "fa-crosshairs", talent: "fa-hand-sparkles", item: "fa-toolbox", custom: "fa-pen" };
const GROUP_ORDER = ["weapon", "talent", "item", "custom", "table"];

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
  /** message id -> `{open, context, closed: Set, picks: [{optionId, symbol, target}], pending}` */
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
    Hooks.on("deleteChatMessage", (message) => this._states.delete(message.id));
    // who can be aimed at, and what is on offer, follow the targets and the fight
    for (const hook of ["targetToken", "updateCombat", "createCombat", "deleteCombat"]) Hooks.on(hook, () => this.redraw());
  }

  /* -------------------------------------------- */
  /*  Drawing                                     */
  /* -------------------------------------------- */

  /** Put the list under a card's strip, if it is open. */
  static draw(strip, message) {
    strip.parentElement?.querySelector(":scope > .ffg-spend-panel")?.remove();
    const button = strip.querySelector(".ffg-spend-open");
    const state = this._states.get(message.id);
    const open = !!state?.open && SpendResults.inCard;
    button?.setAttribute("aria-expanded", String(open));
    if (open) strip.after(this._build(message, state));
  }

  /** Draw the open lists again: one message's, or all of them. */
  static redraw(messageId = null) {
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
    const allowed = SpendResults.symbolsFor(game.user);
    const remaining = SpendResults.remaining(message);
    for (const symbol of SYMBOLS) if (!allowed.includes(symbol)) remaining[symbol] = 0;
    const options = SpendResults.options(message, state.context)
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
  static _blocked(message, state, read, option) {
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
    if (!payFor([...read.priced(), { costs: option.costs }], read.remaining)) return game.i18n.localize("SWFFG.Spend.Panel.NotEnough");
    return null;
  }

  static _price(costs) {
    return SYMBOLS.filter((symbol) => costs[symbol])
      .map((symbol) => `<span class="ffg-spend-cost">${costs[symbol] <= 3 ? symbolIcon(symbol).repeat(costs[symbol]) : `${costs[symbol]}${symbolIcon(symbol)}`}</span>`)
      .join(`<small>${loc("SWFFG.Spend.Panel.Or")}</small>`);
  }

  static _build(message, state) {
    const read = this._read(message, state);
    const panel = document.createElement("div");
    panel.className = `ffg-spend-panel${state.pending ? " pending" : ""}`;

    const tabs = ["combat", "general"]
      .map((context) => `<button type="button" data-spend="context" data-context="${context}" aria-pressed="${context === state.context}">${loc(`SWFFG.Spend.Context.${context}`)}</button>`)
      .join("");
    const sides = [
      ["plus", PLAYER_SYMBOLS, "SWFFG.Spend.Groups.Positive"],
      ["minus", SYMBOLS.filter((symbol) => !PLAYER_SYMBOLS.includes(symbol)), "SWFFG.Spend.Groups.Negative"],
    ]
      .filter(([, symbols]) => symbols.some((symbol) => read.remaining[symbol] > 0))
      .map(([side, symbols, title]) => this._side(message, state, read, side, symbols, title))
      .join("");
    const count = state.picks.length;
    panel.innerHTML = `
      <div class="ffg-spend-switch">${tabs}</div>
      ${sides || `<p class="ffg-spend-none">${loc("SWFFG.Spend.Dialog.Nothing")}</p>`}
      ${count ? `
      <div class="ffg-spend-end">
        <button type="button" data-spend="clear"${state.pending ? " disabled" : ""}>${loc("SWFFG.Spend.Panel.Clear")}</button>
        <button type="button" class="ffg-spend-apply" data-spend="apply"${state.pending ? " disabled" : ""}><i class="fa-solid ${state.pending ? "fa-spinner fa-spin" : "fa-check"}" inert></i> ${loc("SWFFG.Spend.Panel.Apply", { count })}</button>
      </div>` : ""}`;
    return panel;
  }

  static _side(message, state, read, side, symbols, title) {
    const closed = state.closed.has(side);
    const counters = symbols
      .filter((symbol) => read.remaining[symbol] > 0)
      .map((symbol) => `<span class="ffg-spend-badge${read.left[symbol] ? "" : " spent"}">${symbolIcon(symbol)}<b>${read.left[symbol]}</b></span>`)
      .join("");
    const head = `<button type="button" class="ffg-spend-side-head" data-spend="side" data-side="${side}" aria-expanded="${!closed}">
      <span>${loc(title)}</span><span class="ffg-spend-counters">${counters}<i class="fa-solid fa-chevron-${closed ? "down" : "up"}" inert></i></span></button>`;
    if (closed) return `<section class="ffg-spend-side ${side}">${head}</section>`;

    // by price; what the whole roll could not pay for is left out
    const rows = new Map();
    for (const option of read.options) {
      if (!symbols.some((symbol) => option.costs[symbol])) continue;
      if (!symbols.some((symbol) => option.costs[symbol] && option.costs[symbol] <= read.remaining[symbol])) continue;
      const key = symbols.map((symbol) => option.costs[symbol] ?? "-").join("/");
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(option);
    }
    const weight = (options) => {
      const costs = options[0].costs;
      const weak = symbols.find((symbol) => !STRONG.has(symbol));
      return costs[weak] ?? 100 + (costs[symbols.find((symbol) => STRONG.has(symbol))] ?? 0);
    };
    const list = [...rows.values()]
      .sort((a, b) => weight(a) - weight(b))
      .map((options) => {
        const chips = options
          .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
          .map((option) => this._chip(message, state, read, option))
          .join("");
        return `<div class="ffg-spend-row"><span class="ffg-spend-row-price">${this._price(options[0].costs)}</span><span class="ffg-spend-chips">${chips}</span></div>`;
      })
      .join("");

    const picks = state.picks
      .map((pick, index) => ({ pick, index, option: read.byId.get(pick.optionId), symbol: read.payment[index] }))
      .filter(({ symbol }) => symbols.includes(symbol))
      .map((entry) => this._pick(message, state, read, entry))
      .join("");
    return `<section class="ffg-spend-side ${side}">${head}<div class="ffg-spend-rows">${list || `<p class="ffg-spend-none">${loc("SWFFG.Spend.Dialog.Nothing")}</p>`}</div>${picks ? `<div class="ffg-spend-picks">${picks}</div>` : ""}</section>`;
  }

  static _chip(message, state, read, option) {
    const picked = state.picks.filter((pick) => pick.optionId === option.id).length;
    const reason = state.pending ? null : this._blocked(message, state, read, option);
    const tip = [option.description ? richText(option.description) : "", reason ? `<em>${escapeHTML(reason)}</em>` : ""].filter(Boolean).join("<br>");
    const icon = GROUP_ICON[option.group] ? `<i class="fa-solid ${GROUP_ICON[option.group]}" inert></i> ` : "";
    // not `disabled`: a disabled button shows no tooltip, and the reason is in it
    return `<button type="button" class="ffg-spend-chip" data-spend="add" data-option="${escapeHTML(option.id)}" aria-pressed="${picked > 0}" aria-disabled="${!!reason || !!state.pending}"${tip ? ` data-tooltip-html="${escapeHTML(tip)}" data-tooltip-class="ffg-spend-tip"` : ""}>${icon}${escapeHTML(option.title)}${picked > 1 ? ` <b>×${picked}</b>` : ""}</button>`;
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
    return game.messages?.get(element.closest("[data-message-id]")?.dataset.messageId) ?? null;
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
      return SpendResults.requestUndo(message.id, button.closest("[data-line]")?.dataset.line);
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
    const pick = state.picks[Number(select.closest("[data-index]")?.dataset.index)];
    if (pick) pick.target = select.value;
  }

  static _toggle(message, button) {
    if (!SpendResults.inCard || button.closest("#chat-notifications")) return SpendResultsDialog.open(message.id);
    let state = this._states.get(message.id);
    if (state) state.open = !state.open;
    else {
      state = { open: true, context: SpendResults.defaultContext(), closed: new Set(), picks: [], pending: false };
      // a GM opening a player's roll is there for its threat and despair
      const remaining = SpendResults.remaining(message);
      if (game.user.isGM && !message.isAuthor && (remaining.threat || remaining.despair)) state.closed.add("plus");
      this._states.set(message.id, state);
    }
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
      case "side":
        if (!state.closed.delete(control.dataset.side)) state.closed.add(control.dataset.side);
        break;
      case "add":
        state.picks.push({ optionId: control.dataset.option, symbol: null, target: null });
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
