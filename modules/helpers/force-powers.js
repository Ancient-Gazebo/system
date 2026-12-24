/**
 * Force powers: the Force tab of the actor sheets, and activating a power's upgrades on its roll card.
 *
 *   Sheet      sheetData() is what templates/parts/actor/ffg-force-tab.html draws: the Force dice, and each power as a
 *              card whose learned upgrades are chips under Spend, Commit and Always On. activateSheet() wires it.
 *              What is folded open is kept on the sheet instance (`_forceTabState`), never on the actor.
 *   Roll card  decorate() adds the activated upgrades and the chips to the Force points strip (helpers/force-points.js,
 *              same setting). Activating goes through ForcePoints.request, so it is charged, checked and queued the way
 *              Use Force Points is, and everything is written on the card in one update
 *              (`flags.starwarsffg.forceActivations`: `{item, list[]}`). An entry keeps its own text, so the card reads
 *              the same after the power changes. It belongs to that roll: the flag is not in reroll.js' CARRIED_FLAGS.
 *   Automation costs (pips, strain, Conflict, a Destiny Point, once per session / encounter / round through TalentUses),
 *              committed dice, symbols added to a combined check (`postRoll`, so a reroll drops them), characteristics and
 *              skill upgrades while dice are committed, and Apply buttons for wounds, strain and Immobilized. What the
 *              costs are is read from the text (helpers/force-power-text.js).
 *
 * What may be activated twice on a roll is read from the text too, or from repeatRule() where the text does not say, and
 * binds the GM as well (`_spent`). Only limits per session, encounter or round are a GM's to waive.
 *
 * Committed dice raise `forcePool.value` and leave a marker on the actor (tool "talent-fp-...", `flags.starwarsffg.dice`
 * and `.forcePower`), which goes when the dice are taken back on the sheet - as helpers/talent-mystic.js does it.
 */
import PcAbilities from "./pc-abilities.js";
import PopoutEditor from "../popout-editor.js";
import DestinySession from "./destiny-session.js";
import ForcePoints from "./force-points.js";
import TalentUses from "./talent-uses.js";
import { payDestiny, targetsOf } from "./talent-combat.js";
import { charOf, mark, skillChanges } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { STATUS, strainTrack } from "./status-effects.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML, loc } from "./html.js";
import { commitEffects, mentionsSide, parsePower, powerKind, repeatRule, sideOf } from "./force-power-text.js";
import ForceEffects from "./force-effects.js";
import ForceChecks from "./force-checks.js";
import ForceTalents from "./force-talents.js";
import { afterCommit, commitment } from "./force-rules.js";

const FLAG = "forceActivations";
const TOOL = "talent-fp-";
const BASIC = "basic";
const GROUPS = ["spend", "commit", "passive"];
const MAX_CHARACTERISTIC = 6;

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.PowerCards.${key}`, data) : game.i18n.localize(`SWFFG.PowerCards.${key}`));
const slug = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const symbols = (text) => PopoutEditor.replaceDiceSymbols(text);
/** Text that keeps its dice tokens (force-power-text.js has escaped it) as card markup. */
const render = (text) => symbols(String(text ?? "").split("\n").map((line) => `<p>${line}</p>`).join(""));

/** What a set of texts parses to; the texts hardly ever change, and a sheet asks on every render. */
const parsed = new Map();
function parse(text) {
  const key = String(text ?? "");
  if (!parsed.has(key)) {
    if (parsed.size > 2000) parsed.clear();
    parsed.set(key, parsePower(key));
  }
  return parsed.get(key);
}

/** The Force dice an actor has, and how many are free. */
function dicePool(actor) {
  const pool = actor?.system?.stats?.forcePool ?? {};
  const max = n(pool.max);
  const committed = Math.min(n(pool.value), max);
  return { max, committed, free: max - committed };
}

function costHTML(option) {
  const parts = [];
  if (option.points) parts.push(symbols("[FP]".repeat(option.points)));
  if (option.dice) parts.push(`${symbols("[FO]".repeat(option.dice))}${option.variable ? "+" : ""}`);
  if (option.strain) parts.push(loc("SWFFG.PowerCards.Cost.Strain", { count: option.strain }));
  if (option.destiny) parts.push(loc("SWFFG.PowerCards.Cost.Destiny"));
  return `<span class="ffg-force-cost-line">${parts.join(" ")}</span>`;
}

/** The figures a text names ("the user's Intellect"). */
function figure(actor, name) {
  if (name === "force rating") return dicePool(actor).max;
  return charOf(actor, name[0].toUpperCase() + name.slice(1));
}

export default class ForcePowers {
  /** Which power's chips a combined check's card shows, for this user only: message id -> item id. */
  static _picked = new Map();

  /** Actors a sheet is committing or ending dice for. */
  static _busy = new Set();

  /* -------------------------------------------- */
  /*  Reading a power                             */
  /* -------------------------------------------- */

  /**
   * A power's basic power and learned upgrades. Boxes with the same name and text are one entry with a rank; the same
   * name with another text stays apart (two different "Mastery" boxes, say).
   * @param {object} item  the forcepower item, or the copy a roll keeps of it
   * @returns {{key: string, name: string, rank: number, text: string, group: string, options: object[], lines: string[], notes: object[]}[]}
   */
  static entries(item) {
    const out = [{ key: BASIC, name: t("BasicPower"), rank: 1, text: item?.system?.description ?? "" }];
    const boxes = item?.system?.upgrades ?? {};
    const order = (key) => Number(key.replace(/\D+/g, "")) || 0;
    for (const key of Object.keys(boxes).filter((name) => name.startsWith("upgrade")).sort((a, b) => order(a) - order(b))) {
      const box = boxes[key];
      if (box?.islearned !== true && box?.islearned !== "true") continue;
      // a box another one's width covers is not an upgrade of its own
      if (box.visible === false || box.visible === "false") continue;
      const same = out.find((entry) => entry.key !== BASIC && entry.name === box.name && entry.text === (box.description ?? ""));
      if (same) same.rank += 1;
      else out.push({ key, name: box.name ?? "", rank: 1, text: box.description ?? "" });
    }
    const silent = !Object.values(boxes).concat({ description: out[0].text }).some((box) => /multiple times/i.test(box?.description ?? ""));
    for (const entry of out) {
      Object.assign(entry, parse(entry.text));
      const repeat = entry.key === BASIC ? null : repeatRule(item?.name ?? "", entry.name, entry.text, silent);
      if (repeat !== null) entry.options = entry.options.map((option) => (option.repeat === repeat ? option : { ...option, repeat }));
    }
    // "When activating the Range upgrade, ...": shown with the upgrade it changes
    for (const entry of out) {
      entry.notes = out
        .filter((other) => other !== entry && other.group === "passive" && this._changes(other, entry))
        .map((other) => ({ name: other.name, text: other.lines.join("\n") }));
    }
    return out;
  }

  static _changes(passive, entry) {
    if (entry.key === BASIC || !entry.name) return false;
    const base = normalize(passive.name.replace(/\((?:improved|supreme)\)/i, ""));
    if (/\((?:improved|supreme)\)/i.test(passive.name)) return base === normalize(entry.name);
    const name = entry.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\bactivat(?:es?|ing) (?:the )?${name}\\b`, "i").test(passive.lines.join(" "));
  }

  static powers(actor) {
    return (actor?.items ?? []).filter((item) => item.type === "forcepower").sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The markers holding dice a power committed. */
  static commitments(actor, itemId = null, key = null) {
    return (actor?.effects ?? []).filter((effect) => {
      const record = effect.flags?.starwarsffg?.forcePower;
      return record && String(effect.flags.starwarsffg.tool ?? "").startsWith(TOOL) && (!itemId || record.item === itemId) && (!key || record.key === key);
    });
  }

  static _limitKey(power, entry, option) {
    return `fp-${slug(power)}-${slug(entry.name)}${option.label ? `-${slug(option.label)}` : ""}`;
  }

  /** Used up, unless it was this very card that used it and the upgrade may be activated several times on one check. */
  static _limited(actor, power, entry, option, list = []) {
    if (!option.limit || !TalentUses.enabled) return false;
    const key = this._limitKey(power, entry, option);
    if (option.repeat && list.some((record) => record.limit?.key === key)) return false;
    return TalentUses.used(actor, key, option.limit);
  }

  /* -------------------------------------------- */
  /*  Force tab                                   */
  /* -------------------------------------------- */

  static _state(sheet) {
    return (sheet._forceTabState ??= { powers: {}, chips: {} });
  }

  /**
   * @param {ActorSheetFFG} sheet
   * @param {boolean} poolEnabled  the sheet option "Enable Force Pool"
   * @returns {{show: boolean, ...}}
   */
  static sheetData(sheet, poolEnabled) {
    const actor = sheet.actor;
    const powers = this.powers(actor);
    const dice = dicePool(actor);
    // edit mode suspends the effects a Force Rating usually comes from: the tab must not vanish under the editor
    const editing = !!actor.getFlag("starwarsffg", "config.enableEditMode") && powers.length > 0;
    const show = !!poolEnabled && (dice.max >= 1 || editing);
    const data = { show, hasPowers: powers.length > 0, poolEnabled: !!poolEnabled, owner: actor.isOwner, names: powers.map((item) => ({ id: item.id, name: item.name })) };
    if (!show) return data;

    const state = this._state(sheet);
    data.dice = {
      ...dice,
      list: Array.from({ length: dice.max }, (_value, index) => ({ free: index < dice.free })),
      label: t("Dice.Count", { free: dice.free, committed: dice.committed }),
      minus: dice.committed > 0,
      plus: dice.free > 0,
    };
    data.active = ForceEffects.activeList(actor);
    data.powers = powers.map((item) => {
      const entries = this.entries(item);
      const open = state.powers[item.id] ?? powers.length <= 3;
      const chosen = state.chips[item.id] ?? null;
      const [basic, ...upgrades] = entries;
      const basicActive = this.commitments(actor, item.id, BASIC).length;
      const chips = upgrades.map((entry) => {
        const active = this.commitments(actor, item.id, entry.key).length;
        return {
          key: entry.key,
          name: entry.name,
          rank: entry.rank > 1 ? entry.rank : null,
          group: entry.group,
          cost: this._costLine(entry),
          html: symbols(entry.text),
          open: entry.key === chosen,
          active,
          commit: this._mayCommit(actor, item, entry),
        };
      });
      return {
        id: item.id,
        name: item.name,
        img: item.img,
        open,
        basic: { key: BASIC, html: symbols(basic.text), cost: this._costLine(basic), active: basicActive, commit: this._mayCommit(actor, item, basic) },
        count: t(upgrades.length === 1 ? "UpgradeOne" : "UpgradeCount", { count: upgrades.length }),
        groups: GROUPS.map((group) => ({ group, label: t(`Group.${group}`), chips: chips.filter((chip) => chip.group === group) })).filter((entry) => entry.chips.length),
        chips,
        anyOpen: chips.some((chip) => chip.open),
        checks: actor.isOwner ? ForceChecks.forPower(actor, item, entries).map(({ id, label, icon }) => ({ id, label, icon })) : [],
      };
    });
    return data;
  }

  /** Once committed, only what can be committed several times is offered again. */
  static _mayCommit(actor, item, entry) {
    return actor.isOwner && entry.options.some((option) => option.dice && this._roomFor(actor, item, entry, option));
  }

  /** Whether dice may be committed to an option beside the ones it holds already. */
  static _roomFor(actor, item, entry, option) {
    const active = this.commitments(actor, item.id, entry.key).length;
    if (!active || option.repeat) return true;
    // "Endure must be separately activated for each Critical Injury", each time with its own Magnitude
    if (powerKind(item.name) !== "endure") return false;
    return entry.key === BASIC || (/^magnitude/i.test(entry.name) && active < this.commitments(actor, item.id, BASIC).length);
  }

  /** The other side of the power is what its dice are committed to ("may not commit to both effects at the same time"). */
  static _otherSide(actor, item, key, option) {
    const side = sideOf(item.name, option.label);
    return !!side && this.commitments(actor, item.id, key).some((effect) => effect.flags.starwarsffg.forcePower.side && effect.flags.starwarsffg.forcePower.side !== side);
  }

  /** "◐", or "◐ / ◐◐" for an upgrade with uses of different prices. */
  static _costLine(entry) {
    return [...new Set(entry.options.map((option) => costHTML(option)))].join(" / ");
  }

  static activateSheet(sheet, root) {
    const tab = root?.querySelector?.(".ffg-force-tab");
    if (!tab) return;
    const state = this._state(sheet);
    const actor = sheet.actor;
    const cardOf = (element) => element.closest(".ffg-force-power");
    const itemOf = (element) => actor.items.get(cardOf(element)?.dataset.itemId);
    const keyOf = (element) => element.closest("[data-upgrade-key]")?.dataset.upgradeKey;

    const activate = (selector, handler) => {
      for (const element of tab.querySelectorAll(selector)) {
        element.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          handler(element, event);
        });
      }
    };
    for (const head of tab.querySelectorAll(".ffg-force-head")) {
      const toggle = (event) => {
        // the roll, edit, refund and delete controls have handlers of their own
        if (event.target.closest(".item-control")) return;
        event.preventDefault();
        const card = cardOf(head);
        const open = card.classList.toggle("open");
        head.setAttribute("aria-expanded", String(open));
        state.powers[card.dataset.itemId] = open;
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", (event) => {
        if (["Enter", " "].includes(event.key)) toggle(event);
      });
    }
    activate(".ffg-force-upgrade", (chip) => {
      const card = cardOf(chip);
      const key = chip.dataset.upgradeKey;
      const open = !chip.classList.contains("open");
      for (const other of card.querySelectorAll(".ffg-force-upgrade")) {
        const own = open && other === chip;
        other.classList.toggle("open", own);
        other.setAttribute("aria-expanded", String(own));
      }
      for (const text of card.querySelectorAll(".ffg-force-text[data-upgrade-key]")) text.classList.toggle("open", open && text.dataset.upgradeKey === key);
      state.chips[card.dataset.itemId] = open ? key : null;
    });
    const guard = (work) => Promise.resolve(work).catch((err) => {
      console.error("Star Wars FFG | Force power failed", err);
      ui.notifications.error(err?.message || t("Errors.Failed"));
    });
    activate(".ffg-force-step", (button) => {
      const { max, committed } = dicePool(actor);
      const value = Math.clamp(committed + Number(button.dataset.dir), 0, max);
      if (value !== committed) guard(actor.update({ "system.stats.forcePool.value": value }));
    });
    activate(".ffg-force-send", (button) => guard(this.sendToChat(actor, itemOf(button), keyOf(button))));
    // one at a time: the sheet is redrawn between the dice and the marker, so a double click would commit twice
    const once = (work) => {
      if (this._busy.has(actor.uuid)) return;
      this._busy.add(actor.uuid);
      guard(work()).finally(() => this._busy.delete(actor.uuid));
    };
    activate(".ffg-force-check", (button) => guard(ForceChecks.open(actor, itemOf(button), button.dataset.check)));
    activate(".ffg-force-commit", (button) => once(() => this.commitFromSheet(actor, itemOf(button), keyOf(button))));
    activate(".ffg-force-end", (button) => once(() => this.endFromSheet(actor, itemOf(button), keyOf(button))));
    activate(".ffg-force-active-end", (button) => once(() => ForceEffects.endActive(actor, button.dataset.activeKey)));
  }

  /* -------------------------------------------- */
  /*  To chat                                     */
  /* -------------------------------------------- */

  /** One upgrade (or the basic power) as a chat card. */
  static async sendToChat(actor, item, key, { line = null } = {}) {
    const entry = item ? this.entries(item).find((candidate) => candidate.key === key) : null;
    if (!entry) return null;
    const cost = this._costLine(entry);
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card ffg-force-card">
        <div class="ffg-spend-card-title"><strong>${escapeHTML(entry.name)}${entry.rank > 1 ? ` ×${entry.rank}` : ""}</strong>${cost}</div>
        <div class="ffg-spend-card-desc">${escapeHTML(item.name)}</div>
        <div class="ffg-force-card-text">${symbols(entry.text)}</div>
        ${line ? `<div class="ffg-spend-card-auto"><i class="fa-solid fa-jedi"></i> ${escapeHTML(line)}</div>` : ""}
      </div>`,
    });
  }

  /* -------------------------------------------- */
  /*  Committing dice                             */
  /* -------------------------------------------- */

  /** Raise the committed dice and leave the marker. @returns {Promise<string>} the marker's tool key */
  static async _commit(actor, { itemId, power, img, key, name, dice, text, label = null, held = null }) {
    const tool = `${TOOL}${slug(name)}-${foundry.utils.randomID(6)}`;
    const effect = commitEffects(text);
    let changes = [];
    if (effect?.characteristic) {
      const raise = Math.min(effect.amount, MAX_CHARACTERISTIC - charOf(actor, effect.characteristic));
      if (raise > 0) changes = [{ key: `system.characteristics.${effect.characteristic}.value`, mode: AE_MODES.ADD, value: String(raise) }];
    } else if (effect?.skills) changes = skillChanges(actor, "upgrades", effect.amount, effect.skills.map(normalize));
    // what the upgrade does while the dice stay committed (force-rules.js)
    held ??= commitment(actor, actor.items?.get(itemId), name, { dice, label, text });
    const side = sideOf(power, label);
    await applyToTargetActor(actor, { type: "damage", path: "system.stats.forcePool.value", delta: dice });
    await mark(actor, { key: tool, name: t("Marker", { power, name, dice }), img: img || "icons/svg/aura.svg", changes: [...changes, ...(held.changes ?? [])], flags: { ...(held.flags ?? {}), dice, forcePower: { item: itemId, key, ...(side ? { side } : {}) } } });
    return tool;
  }

  /** Take committed dice back: the marker first, so _dropLapsed finds nothing to do. */
  static async _release(actor, tool) {
    const effect = actor?.effects?.find((candidate) => candidate.flags?.starwarsffg?.tool === tool);
    if (!effect) return 0;
    const dice = Math.min(n(effect.flags.starwarsffg.dice), n(actor.system?.stats?.forcePool?.value));
    await applyToTargetActor(actor, { type: "remove-marker", key: tool });
    if (dice) await applyToTargetActor(actor, { type: "damage", path: "system.stats.forcePool.value", delta: -dice, floor: true });
    return dice;
  }

  static async commitFromSheet(actor, item, key) {
    if (!actor?.isOwner || !actor.verifyEditModeIsNotEnabled()) return;
    const entry = item ? this.entries(item).find((candidate) => candidate.key === key) : null;
    const free = dicePool(actor).free;
    const options = (entry?.options ?? []).filter((option) => option.dice && this._roomFor(actor, item, entry, option) && !this._otherSide(actor, item, key, option));
    if (!options.length) return entry?.options.some((option) => option.dice) ? ui.notifications.warn(t("Blocked.Committed")) : undefined;
    if (!options.some((option) => option.dice <= free)) return ui.notifications.warn(t("Errors.NoDice"));
    let choice = { option: options[0], dice: options[0].dice };
    if (options.length > 1 || options[0].variable) {
      const answer = await this._ask({ actor, item, entry, options, free, remaining: null });
      if (!answer) return;
      choice = answer;
    }
    if (choice.dice > dicePool(actor).free) return ui.notifications.warn(t("Errors.NoDice"));
    const tool = await this._commit(actor, { itemId: item.id, power: item.name, img: item.img, key, name: entry.name, dice: choice.dice, text: choice.option.text, label: choice.option.label });
    // "When the user commits to Harm, they suffer 1 Conflict"
    if (choice.option.conflict && actor.system?.conflict !== undefined) await applyToTargetActor(actor, { type: "damage", path: "system.conflict.value", delta: choice.option.conflict });
    await this.sendToChat(actor, item, key, { line: t("Committed", { dice: choice.dice }) });
    await ForceEffects.sustain(actor, item, entry.name, tool);
    await afterCommit(actor, item, { id: foundry.utils.randomID(8), itemId: item.id, power: item.name, key, name: entry.name, label: choice.option.label, option: 0, text: choice.option.card, light: 0, dark: 0, dice: choice.dice, tool });
  }

  static async endFromSheet(actor, item, key) {
    if (!actor?.isOwner || !item || !actor.verifyEditModeIsNotEnabled()) return;
    let dice = 0;
    for (const effect of this.commitments(actor, item.id, key)) dice += await this._release(actor, effect.flags.starwarsffg.tool);
    if (!dice) return;
    const entry = this.entries(item).find((candidate) => candidate.key === key);
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-hand-holding"></i> ${escapeHTML(t("Released", { power: item.name, upgrade: entry?.name ?? "", dice }))}</div></div>`,
    });
  }

  /** Dice taken back on the sheet end the commitments they held, the latest first. Active GM only. */
  static async _dropLapsed(actor) {
    // dice the Mystic talents hold (helpers/talent-mystic.js ends those itself) are not free for a power's; a Force
    // talent's (force-talents.js) are committed through here
    const dice = (effect) => n(effect.flags?.starwarsffg?.dice);
    const others = actor.effects.reduce((sum, effect) => sum + (String(effect.flags?.starwarsffg?.tool ?? "").startsWith("talent-tm-") ? dice(effect) : 0), 0);
    const committed = Math.max(0, n(actor.system?.stats?.forcePool?.value) - others);
    const markers = this.commitments(actor).sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0));
    let total = markers.reduce((sum, effect) => sum + dice(effect), 0);
    const lapsed = [];
    for (const effect of markers) {
      if (total <= committed) break;
      total -= dice(effect);
      lapsed.push(effect.id);
    }
    if (lapsed.length) await actor.deleteEmbeddedDocuments("ActiveEffect", lapsed);
  }

  /* -------------------------------------------- */
  /*  Roll card                                   */
  /* -------------------------------------------- */

  /** @returns {{item: ?string, list: object[]}} */
  static record(message) {
    const flag = message?.flags?.starwarsffg?.[FLAG] ?? {};
    return { item: flag.item ?? null, list: Array.isArray(flag.list) ? flag.list : [] };
  }

  /** The power a card was rolled with: the actor's own, else the copy the roll keeps. */
  static _rolledPower(message, actor) {
    const data = ForcePoints.roll(message)?.data;
    // a check combined with a power, or an attack made with one (force-checks.js)
    const check = actor?.items?.get(message?.flags?.starwarsffg?.forceCheck?.itemId);
    if (check?.type === "forcepower") return check;
    if (data?.type !== "forcepower" || !data._id) return null;
    return actor?.items?.get(data._id) ?? { id: data._id, name: data.name, img: data.img, system: data.system ?? {} };
  }

  /** Whether the roll has dice other than Force dice: a combined check, whose result symbols can be added to. */
  static _combined(message) {
    return (ForcePoints.roll(message)?.terms ?? []).some((term) => term?.constructor?.DENOMINATION && term.constructor.DENOMINATION !== "f" && /^[abcdips]$/.test(term.constructor.DENOMINATION));
  }

  /** The power whose upgrades a card offers. */
  static powerFor(message, actor) {
    const rolled = this._rolledPower(message, actor);
    if (rolled) return rolled;
    const id = this._picked.has(message.id) ? this._picked.get(message.id) : this.record(message).item;
    const item = id ? actor?.items?.get(id) : null;
    return item?.type === "forcepower" ? item : null;
  }

  /**
   * Why an option cannot be used now, or null.
   * @returns {?string} localized
   */
  static _blocked(message, actor, power, entry, option, index) {
    const remaining = ForcePoints.remaining(message);
    const { list } = this.record(message);
    const once = this._spent(actor, power, entry, option, index, list);
    if (once) return t(once);
    if (option.points > remaining.light + remaining.dark) return t("Blocked.Points");
    if (option.dice > dicePool(actor).free) return t("Blocked.Dice");
    if (this._combined(message) && option.symbols.length && option.symbols.every((_add, symbol) => this._symbolUsed(list, power, entry, option, index, symbol))) return t("Blocked.Once");
    // once per session or encounter is the GM's to waive
    if (!game.user.isGM && this._limited(actor, power.name, entry, option, list)) return t("Blocked.Limit", { period: game.i18n.localize(`SWFFG.TalentUses.Period.${option.limit}`) });
    return null;
  }

  /**
   * Whether what a roll activates leaves no room for an option, for the GM as for anybody: it cannot be repeated and was
   * activated, its dice are committed already, or the roll is about the other side of the power (Heal, not Harm).
   * @returns {?string} the reason's key
   */
  static _spent(actor, power, entry, option, index, list) {
    const own = list.filter((record) => record.itemId === power.id);
    if (!option.repeat && own.some((record) => record.key === entry.key && record.option === index)) return "Blocked.Once";
    // "each symbol may only be added once": success and advantage, so twice at most, also where the card does not add them
    if (option.eachOnce && own.filter((record) => record.key === entry.key && record.option === index).length >= 2) return "Blocked.Once";
    // a Duration committed again holds another use of the power
    if (option.dice && !/^duration/i.test(entry.name) && !this._roomFor(actor, power, entry, option)) return "Blocked.Committed";
    if (option.dice && this._otherSide(actor, power, entry.key, option)) return "Blocked.Side";
    const kind = powerKind(power.name);
    const both = kind === "imbueexhaust" && own.some((record) => normalize(record.name) === "transference");
    const side = both ? null : sideOf(power.name, option.label);
    if (side && own.some((record) => (sideOf(power.name, record.label) ?? side) !== side)) return "Blocked.Side";
    // Alter's two uses at once are what Earth and Sky is for
    if (kind === "alter" && entry.key === BASIC && own.some((record) => record.key === BASIC || normalize(record.name) === "earthandsky")) return "Blocked.Once";
    return null;
  }

  /** Which half of a two-sided power (Protect / Unleash, Heal / Harm) a card is about: its check's, else the last one used. */
  static _half(message, power) {
    const check = message?.flags?.starwarsffg?.forceCheck;
    const own = check?.itemId === power.id ? { protect: "protect", unleash: "unleash", mend: "heal", mutilate: "harm" }[check.id] : null;
    return own ?? this.record(message).list.findLast((record) => record.itemId === power.id && record.label)?.label?.toLowerCase() ?? null;
  }

  /** "Each symbol may only be added once": whether this roll already has this one from the upgrade. */
  static _symbolUsed(list, power, entry, option, index, symbol) {
    const wanted = option.eachOnce ? this._tokens(option.symbols[symbol]) : "";
    return !!wanted && list.some((record) => record.itemId === power.id && record.key === entry.key && record.option === index && this._tokens(record.symbols) === wanted);
  }

  /** Fill the Force points strip with the activated upgrades and the chips. */
  static decorate(strip, message, actor) {
    const { list } = this.record(message);
    const canUse = ForcePoints.canUse(game.user, message);
    const power = this.powerFor(message, actor);
    const rolled = this._rolledPower(message, actor);
    const parts = [];

    const virtual = ForceTalents.virtualPower(message, actor);
    for (const record of list) {
      const paid = this._paidLine(record);
      const buttons = canUse && !ForceEffects.covers(record.power)
        ? (record.effects ?? []).map((effect, index) => `<button type="button" class="ffg-force-apply" data-effect="${index}"><i class="fa-solid fa-bolt"></i> ${escapeHTML(this._effectLabel(effect))}</button>`).join("")
        : "";
      parts.push(`
        <div class="ffg-force-activated" data-activation="${escapeHTML(record.id)}">
          <div class="ffg-force-activated-head">
            <strong>${escapeHTML(rolled && record.itemId === rolled.id ? record.name : `${record.power}: ${record.name}`)}${record.label ? ` (${escapeHTML(record.label)})` : ""}</strong>
            <span class="ffg-force-paid">${paid}</span>
            ${canUse ? `<a class="ffg-force-undo" role="button" tabindex="0" data-tooltip="${loc("SWFFG.PowerCards.Undo")}"><i class="fa-solid fa-rotate-left"></i></a>` : ""}
          </div>
          <div class="ffg-force-activated-text">${render(record.text)}${(record.notes ?? []).map((note) => `<p class="ffg-force-note"><b>${escapeHTML(note.name)}:</b> ${symbols(note.text)}</p>`).join("")}</div>
          ${(record.done ?? []).map((line) => `<div class="ffg-force-done"><i class="fa-solid fa-check"></i> ${escapeHTML(line)}</div>`).join("")}
          ${buttons ? `<div class="ffg-force-buttons">${buttons}</div>` : ""}
        </div>`);
    }

    if (canUse) {
      // what talents make of the pips ("Force Talents"), beside the power's own upgrades
      if (virtual) parts.push(this._chips(message, actor, virtual, list, t("Talents")));
      const owned = rolled ? [] : this.powers(actor);
      if (owned.length) {
        parts.push(`<label class="ffg-force-pick"><span>${loc("SWFFG.PowerCards.Pick")}</span><select class="ffg-force-power-select"><option value="">${loc("SWFFG.PowerCards.PickNone")}</option>${owned
          .map((item) => `<option value="${escapeHTML(item.id)}" ${item.id === power?.id ? "selected" : ""}>${escapeHTML(item.name)}</option>`)
          .join("")}</select></label>`);
      }
      if (power) {
        parts.push(this._chips(message, actor, power, list, t("Activate")));
        const passives = this.entries(power).filter((entry) => !entry.options.length && entry.key !== BASIC);
        if (passives.length) {
          parts.push(`<div class="ffg-force-passives"><span class="ffg-spend-label">${loc("SWFFG.PowerCards.Group.passive")}:</span> ${passives
            .map((entry) => `<span data-tooltip-html="${escapeHTML(`<div class="ffg-force-tip"><b>${escapeHTML(entry.name)}</b>${render(entry.lines.join("\n"))}</div>`)}">${escapeHTML(entry.name)}</span>`)
            .join(", ")}</div>`);
        }
      }
    }
    // what the activated upgrades can do now, and what was done
    parts.push(ForceEffects.cardHTML(message, actor, power, canUse));
    if (!parts.some(Boolean)) return;
    const box = document.createElement("div");
    box.className = "ffg-force-powers";
    box.innerHTML = parts.join("");
    strip.append(box);
    // the chips say everything the card's own list of upgrades did
    if (rolled && canUse) strip.closest(".message-content")?.querySelector(".item-details > .item-properties")?.remove();
  }

  /** The chips of one power's upgrades that cost something. */
  static _chips(message, actor, power, list, label) {
    const chips = this.entries(power)
      .filter((entry) => entry.options.length)
      .map((entry) => {
        const reasons = entry.options.map((option, index) => this._blocked(message, actor, power, entry, option, index));
        const blocked = reasons.every(Boolean);
        const count = list.filter((record) => record.itemId === power.id && record.key === entry.key).length;
        const tip = `<div class="ffg-force-tip"><b>${escapeHTML(entry.name)}</b>${blocked ? `<p><i>${escapeHTML(reasons[0])}</i></p>` : ""}${render(entry.lines.join("\n"))}</div>`;
        return `<button type="button" class="ffg-force-chip${count ? " used" : ""}" data-power="${escapeHTML(power.id)}" data-upgrade-key="${escapeHTML(entry.key)}" ${blocked ? "disabled" : ""} data-tooltip-html="${escapeHTML(tip)}">${escapeHTML(entry.name)} ${this._costLine(entry)}${count > 1 ? `<b>×${count}</b>` : ""}</button>`;
      });
    return chips.length ? `<div class="ffg-force-chips"><span class="ffg-spend-label">${escapeHTML(label)}</span>${chips.join("")}</div>` : "";
  }

  static _paidLine(record) {
    const parts = [];
    if (record.light) parts.push(symbols("[LI]".repeat(record.light)));
    if (record.dark) parts.push(symbols("[DA]".repeat(record.dark)));
    if (record.dice) parts.push(symbols("[FO]".repeat(record.dice)));
    if (record.strain) parts.push(loc(record.track === "wounds" ? "SWFFG.PowerCards.Cost.Wounds" : "SWFFG.PowerCards.Cost.Strain", { count: record.strain }));
    if (record.conflict) parts.push(loc("SWFFG.PowerCards.Cost.Conflict", { count: record.conflict }));
    if (record.destiny) parts.push(loc("SWFFG.PowerCards.Cost.Destiny"));
    return parts.join(" ");
  }

  static _effectLabel(effect) {
    if (effect.type === "status") return t("Apply.Immobilize");
    return t(`Apply.${effect.mode === "recover" ? "Recover" : "Suffer"}${effect.type === "wounds" ? "Wounds" : "Strain"}`, { count: effect.amount });
  }

  /* -------------------------------------------- */
  /*  Choosing                                    */
  /* -------------------------------------------- */

  /**
   * Which use of an upgrade, with which pips and how many dice.
   * @param {object} spec  `remaining` is null for a commitment made from the sheet, which spends no pips
   * @returns {Promise<?{option: object, index: number, symbol: number, light: number, dark: number, dice: number, free: boolean}>}
   */
  static async _ask({ actor, item, entry, options, free, remaining, blocked = [], combined = false, used = () => false, half = null }) {
    const dark = ForcePoints.isDarkSide(actor);
    const rows = [];
    options.forEach((option, index) => {
      const adds = combined && option.symbols.length > 1 ? option.symbols : [null];
      adds.forEach((add, symbol) => rows.push({ option, index, symbol, add, blocked: blocked[index] ?? (option.dice > free ? t("Blocked.Dice") : null) ?? (add && used(option, index, symbol) ? t("Blocked.Once") : null) }));
    });
    // the half of the power this roll is about, where the upgrade has both
    const own = half ? rows.findIndex((row) => !row.blocked && String(row.option.label ?? "").toLowerCase() === half) : -1;
    const first = own >= 0 ? own : rows.findIndex((row) => !row.blocked);
    const mayFree = !!remaining?.dark && PcAbilities.freeDark(actor);
    const list = rows
      .map((row, position) => {
        const { option } = row;
        const name = row.add ? `${t("Adds")} ${symbols(this._tokens(row.add))}` : option.label ? escapeHTML(option.label) : "";
        return `<label class="ffg-force-option${row.blocked ? " blocked" : ""}"><input type="radio" name="row" value="${position}" ${position === first ? "checked" : ""} ${row.blocked ? "disabled" : ""} />
          <span><span class="ffg-force-option-head">${name ? `<b>${name}</b> ` : ""}${costHTML(option)}${row.blocked ? ` <i>${escapeHTML(row.blocked)}</i>` : ""}</span><span class="ffg-force-option-text">${row.add ? "" : render(option.text)}</span></span></label>`;
      })
      .join("");
    const content = `
      <div class="ffg-force-dialog ffg-force-activate-dialog">
        ${rows.length > 1 ? `<div class="ffg-force-options">${list}</div>` : `<input type="radio" name="row" value="0" checked hidden /><div class="ffg-force-options">${render(options[0].text)}</div>`}
        ${remaining ? `<div class="form-group ffg-force-pips"><label>${symbols("[LI]")} ${loc("SWFFG.ForcePoints.Light")} (${remaining.light})</label><input type="number" name="light" min="0" max="${remaining.light}" step="1" value="0" /></div>
        <div class="form-group ffg-force-pips"><label>${symbols("[DA]")} ${loc("SWFFG.ForcePoints.Dark")} (${remaining.dark})</label><input type="number" name="dark" min="0" max="${remaining.dark}" step="1" value="0" disabled /></div>` : ""}
        ${mayFree ? `<div class="form-group ffg-force-pips"><label><input type="checkbox" name="free" /> ${loc("SWFFG.UniqueAbilities.FreeDark")}</label></div>` : ""}
        <div class="form-group ffg-force-dice"><label>${symbols("[FO]")} ${loc("SWFFG.PowerCards.DiceToCommit", { free })}</label><input type="number" name="dice" min="1" max="${Math.max(1, free)}" step="1" value="1" /></div>
        <p class="ffg-force-cost notes"></p>
      </div>`;

    const read = (element) => {
      const row = rows[Number(element.querySelector("[name=row]:checked")?.value ?? -1)];
      if (!row || row.blocked) return null;
      const { option } = row;
      let light = 0;
      if (remaining && option.points) light = Math.clamp(n(element.querySelector("[name=light]")?.value), Math.max(0, option.points - remaining.dark), Math.min(option.points, remaining.light));
      const darkUsed = remaining ? option.points - light : 0;
      const dice = option.variable ? Math.clamp(n(element.querySelector("[name=dice]")?.value), option.dice, Math.max(option.dice, free)) : option.dice;
      return { option, index: row.index, symbol: row.symbol, light, dark: darkUsed, dice, free: darkUsed > 0 && !!element.querySelector("[name=free]")?.checked };
    };
    const paint = (element, reset) => {
      const row = rows[Number(element.querySelector("[name=row]:checked")?.value ?? -1)];
      const option = row?.option;
      const lightInput = element.querySelector("[name=light]");
      if (reset && option && lightInput) {
        const own = dark ? Math.max(0, option.points - remaining.dark) : Math.min(option.points, remaining.light);
        lightInput.value = own;
      }
      for (const group of element.querySelectorAll(".ffg-force-pips")) group.style.display = option?.points ? "" : "none";
      for (const group of element.querySelectorAll(".ffg-force-dice")) group.style.display = option?.variable ? "" : "none";
      const choice = read(element);
      const darkInput = element.querySelector("[name=dark]");
      if (choice && lightInput) {
        lightInput.value = choice.light;
        darkInput.value = choice.dark;
      }
      const out = element.querySelector(".ffg-force-cost");
      if (!out || !choice || !remaining) return;
      const cost = ForcePoints.cost(actor, choice.light, choice.dark, dark, choice.free);
      out.textContent = t("DialogCost", { strain: cost.strain + option.strain, conflict: cost.conflict + option.conflict });
    };
    const answer = await DialogV2.wait({
      window: { title: `${item.name}: ${entry.name}`, icon: "fa-solid fa-jedi" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 460 },
      content,
      render: (_event, dialog) => {
        const element = dialog.element;
        for (const input of element.querySelectorAll("input")) input.addEventListener("change", () => paint(element, input.name === "row"));
        paint(element, true);
      },
      buttons: [
        { action: "use", icon: "fa-solid fa-jedi", label: t(remaining ? "ActivateButton" : "CommitButton"), default: true, callback: (_event, _button, dialog) => read(dialog.element) },
        { action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    return answer && typeof answer === "object" ? answer : null;
  }

  static _tokens(add) {
    return Object.entries(add ?? {}).map(([code, count]) => `[${code}]`.repeat(count)).join("");
  }

  /** A chip was clicked. */
  static async activate(message, key, { ask = false, powerId = null } = {}) {
    const actor = ForcePoints.rollerActor(message);
    const power = powerId === ForceTalents.ID ? ForceTalents.virtualPower(message, actor) : this.powerFor(message, actor);
    const entry = power ? this.entries(power).find((candidate) => candidate.key === key) : null;
    if (!entry?.options.length || !ForcePoints.canUse(game.user, message)) return;
    const combined = this._combined(message);
    const remaining = ForcePoints.remaining(message);
    const blocked = entry.options.map((option, index) => this._blocked(message, actor, power, entry, option, index));
    if (blocked.every(Boolean)) return ui.notifications.warn(blocked[0]);

    const [option] = entry.options;
    const own = ForcePoints.isDarkSide(actor) ? "dark" : "light";
    const several = entry.options.length > 1 || (combined && option.symbols.length > 1) || option.variable;
    const sides = option.points > 0 && (option.points > remaining[own] || (mentionsSide(entry.text) && remaining.light > 0 && remaining.dark > 0));
    let choice = { index: 0, symbol: 0, light: own === "light" ? option.points : 0, dark: own === "dark" ? option.points : 0, dice: option.dice, free: false };
    if (ask || several || sides) {
      choice = await this._ask({ actor, item: power, entry, options: entry.options, free: dicePool(actor).free, remaining, blocked, combined, half: this._half(message, power), used: (...at) => this._symbolUsed(this.record(message).list, power, entry, ...at) });
      if (!choice) return;
    }
    return ForcePoints.request({
      messageId: message.id,
      activation: { itemId: power.id, key, option: choice.index, symbol: choice.symbol, light: choice.light, dark: choice.dark, dice: choice.dice, free: choice.free },
    });
  }

  /* -------------------------------------------- */
  /*  Carrying it out (ForcePoints.process)       */
  /* -------------------------------------------- */

  /** Runs on the client that may write the message, with the message locked. Everything is checked again. */
  static async process(request, message, actor, user) {
    if (request.activation) return this._processActivation(request.activation, message, actor, user);
    if (request.undo) return this._processUndo(request.undo, message, actor);
    if (request.note) return this._processNote(request.note, message);
    if (request.applied || request.ended) return ForceEffects.process(request, message);
    if (request.choice) return this._processChoice(request.choice, message, actor);
  }

  static async _processActivation(wanted, message, actor, user) {
    const refuse = (key, data) => ForcePoints._feedback(user.id, t(key, data));
    const talents = wanted.itemId === ForceTalents.ID ? ForceTalents.virtualPower(message, actor) : null;
    const rolled = talents ?? this._rolledPower(message, actor);
    const power = rolled ?? actor.items.get(wanted.itemId);
    const entry = power ? this.entries(power).find((candidate) => candidate.key === wanted.key) : null;
    const index = n(wanted.option);
    const option = entry?.options[index];
    if (!option || (rolled && rolled.id !== wanted.itemId)) return refuse("Errors.Gone");

    const remaining = ForcePoints.remaining(message);
    const light = n(wanted.light);
    const dark = n(wanted.dark);
    if (light + dark !== option.points || light > remaining.light || dark > remaining.dark) return refuse("Blocked.Points");
    const dice = option.variable ? Math.max(option.dice, n(wanted.dice)) : option.dice;
    if (dice > dicePool(actor).free) return refuse("Blocked.Dice");
    const { list } = this.record(message);
    const once = this._spent(actor, power, entry, option, index, list);
    if (once) return refuse(once);
    if (this._combined(message) && this._symbolUsed(list, power, entry, option, index, n(wanted.symbol))) return refuse("Blocked.Once");
    if (!user.isGM && this._limited(actor, power.name, entry, option, list)) return refuse("Blocked.Limit", { period: game.i18n.localize(`SWFFG.TalentUses.Period.${option.limit}`) });

    const free = !!wanted.free && dark > 0 && PcAbilities.freeDark(actor);
    const cost = ForcePoints.cost(actor, light, dark, ForcePoints.isDarkSide(actor), free);
    const done = [];
    // the Destiny Point first: the pool may be empty, and nothing has been charged yet
    if (option.destiny) {
      try {
        const paid = await payDestiny(actor);
        if (paid?.side) done.push(DestinySession.spentText(paid.side, paid.pool));
      } catch (err) {
        return ForcePoints._feedback(user.id, err?.message || t("Errors.Failed"));
      }
    }
    const strain = cost.strain + option.strain;
    const track = strain ? strainTrack(actor, true) : null;
    const conflict = actor.system?.conflict !== undefined ? cost.conflict + option.conflict : 0;
    const deltas = [];
    if (track) deltas.push({ path: `system.stats.${track}.value`, delta: strain });
    if (conflict) deltas.push({ path: "system.conflict.value", delta: conflict });
    if (deltas.length && !(await applyToTargetActor(actor, { type: "damage", deltas }))) return;
    if (free) await PcAbilities.spendFreeDark(actor);

    const record = {
      id: foundry.utils.randomID(8),
      user: user.id,
      itemId: power.id,
      power: power.name,
      key: entry.key,
      option: index,
      name: entry.name,
      label: option.label,
      text: option.card,
      notes: entry.notes,
      light,
      dark,
      strain: track ? strain : 0,
      track,
      conflict,
      destiny: option.destiny,
      dice,
      time: Date.now(),
    };
    if (option.limit && TalentUses.enabled && actor.isOwner) {
      const period = TalentUses.period(option.limit);
      const key = this._limitKey(power.name, entry, option);
      if (period) {
        await actor.update({ [`flags.starwarsffg.talentUses.${key}`]: period });
        record.limit = { key, period };
      }
    }
    if (dice) {
      record.tool = await this._commit(actor, { itemId: power.id, power: power.name, img: power.img, key: entry.key, name: entry.name, dice, text: option.text, label: option.label });
      done.push(t("Committed", { dice }));
      if (await ForceEffects.sustain(actor, power, entry.name, record.tool)) done.push(game.i18n.localize("SWFFG.ForceEffects.Card.Sustained"));
    }
    const effects = option.effects.map((effect) => (effect.type === "status" ? effect : { ...effect, amount: figure(actor, effect.stat) })).filter((effect) => effect.type === "status" || effect.amount > 0);
    if (effects.length) record.effects = effects;

    const update = {};
    const add = this._combined(message) ? option.symbols[n(wanted.symbol)] ?? null : null;
    if (add) {
      const rolls = this._withSymbols(message, add, record.id);
      if (rolls) {
        update.rolls = rolls;
        record.symbols = add;
        done.push(t("Added", { symbols: Object.entries(add).map(([code, count]) => `${count} ${t(`Symbol.${code}`)}`).join(", ") }));
      }
    }
    if (done.length) record.done = done;

    const state = ForcePoints.state(message);
    state.used.light += light;
    state.used.dark += dark;
    update["flags.starwarsffg.forcePoints"] = state;
    // the Force talents' own chips do not change which power the card is about
    update[`flags.starwarsffg.${FLAG}`] = { item: talents ? this.record(message).item : power.id, list: [...list, record] };
    this._rewriteAttack(message, actor, power, [...list, record], update);
    await message.update(update);
    if (talents) await ForceTalents.afterActivate(message, actor, record);
    await ForceTalents.constrain(message, actor, dark);
  }

  /** Give everything an activation cost back, as far as it was charged. A Destiny Point stays flipped. */
  static async _processUndo(id, message, actor) {
    const { item, list } = this.record(message);
    const record = list.find((candidate) => candidate.id === id);
    if (!record) return;
    const deltas = [];
    if (record.track && record.strain) deltas.push({ path: `system.stats.${record.track}.value`, delta: -n(record.strain) });
    if (record.conflict) deltas.push({ path: "system.conflict.value", delta: -n(record.conflict) });
    if (deltas.length && !(await applyToTargetActor(actor, { type: "damage", deltas, floor: true }))) return;
    if (record.tool) await this._release(actor, record.tool);
    const again = record.limit && list.some((other) => other.id !== id && other.limit?.key === record.limit.key);
    if (record.limit && !again && actor.isOwner && actor.flags?.starwarsffg?.talentUses?.[record.limit.key] === record.limit.period) await actor.update({ [`flags.starwarsffg.talentUses.${record.limit.key}`]: null });

    const update = {};
    if (record.symbols) {
      const rolls = this._withSymbols(message, record.symbols, record.id, true);
      if (rolls) update.rolls = rolls;
    }
    const state = ForcePoints.state(message);
    state.used.light = Math.max(0, state.used.light - n(record.light));
    state.used.dark = Math.max(0, state.used.dark - n(record.dark));
    update["flags.starwarsffg.forcePoints"] = state;
    const left = list.filter((candidate) => candidate.id !== id);
    update[`flags.starwarsffg.${FLAG}`] = { item, list: left };
    this._rewriteAttack(message, actor, this._rolledPower(message, actor), left, update);
    await message.update(update);
    await ForceTalents.afterUndo(message, actor, record);
  }

  /** An attack made with a power follows what is activated on its card (force-checks.js). */
  static _rewriteAttack(message, actor, power, list, update, flag = undefined) {
    if (!power || !ForceEffects.enabled) return;
    const source = update.rolls ?? (message._source.rolls ?? []).map((roll) => (typeof roll === "string" ? roll : JSON.stringify(roll)));
    const rolls = ForceChecks.rewrite(message, actor, power, list, source, flag);
    if (rolls) update.rolls = rolls;
  }

  /** A choice an activated upgrade leaves open (Unleash's Mastery), or one about the attack itself (Move's as strain). */
  static async _processChoice({ id, value, check }, message, actor) {
    const { item, list } = this.record(message);
    const update = {};
    let next = list;
    let flag = message.flags?.starwarsffg?.forceCheck;
    if (id) {
      next = list.map((record) => (record.id === id ? { ...record, choice: String(value) } : record));
      update[`flags.starwarsffg.${FLAG}`] = { item, list: next };
    }
    if (check && flag) {
      flag = { ...flag, strain: !!check.strain };
      update["flags.starwarsffg.forceCheck.strain"] = flag.strain;
    }
    this._rewriteAttack(message, actor, this._rolledPower(message, actor), next, update, flag);
    if (!foundry.utils.isEmpty(update)) await message.update(update);
  }

  static async _processNote({ id, line }, message) {
    const { item, list } = this.record(message);
    if (!list.some((record) => record.id === id) || !line) return;
    await message.update({ [`flags.starwarsffg.${FLAG}`]: { item, list: list.map((record) => (record.id === id ? { ...record, done: [...(record.done ?? []), String(line).slice(0, 300)] } : record)) } });
  }

  /** The message's rolls with symbols added to the check (or an activation's taken out again). */
  static _withSymbols(message, add, id, remove = false) {
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return !!JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) return null;
    const data = JSON.parse(rolls[index]);
    const ffg = { ...(data.ffg ?? {}) };
    const net = (plus, minus, delta) => {
      const value = n(ffg[plus]) - n(ffg[minus]) + delta;
      ffg[plus] = Math.max(0, value);
      ffg[minus] = Math.max(0, -value);
    };
    const sign = remove ? -1 : 1;
    net("success", "failure", sign * n(add.SU));
    net("advantage", "threat", sign * n(add.AD));
    // a Triumph counts its success too (dice/pool.js counts both)
    if (add.TR) {
      ffg.triumph = Math.max(0, n(ffg.triumph) + sign * n(add.TR));
      net("success", "failure", sign * n(add.TR));
    }
    const kept = (Array.isArray(data.addedResults) ? data.addedResults : []).filter((entry) => !(remove && entry.activation === id));
    const entries = remove ? [] : [["SU", "Success"], ["AD", "Advantage"], ["TR", "Triumph"]].filter(([code]) => add[code]).map(([code, type]) => ({ type, symbol: `[${code}]`, value: n(add[code]), negative: false, source: "power", postRoll: true, activation: id }));
    data.ffg = ffg;
    data.addedResults = [...kept, ...entries];
    rolls[index] = JSON.stringify(data);
    return rolls;
  }

  /* -------------------------------------------- */
  /*  Applying what an upgrade does               */
  /* -------------------------------------------- */

  static async apply(message, id, index) {
    const actor = ForcePoints.rollerActor(message);
    const record = this.record(message).list.find((candidate) => candidate.id === id);
    const effect = record?.effects?.[index];
    if (!effect || !actor || !ForcePoints.canUse(game.user, message)) return;
    const recovering = effect.mode === "recover";
    let targets = targetsOf(actor).map((token) => ({ actor: token.actor, name: token.name }));
    // healing with nobody targeted is healing oneself
    if (!targets.length && recovering) targets = [{ actor, name: actor.name }];
    if (!targets.length) return ui.notifications.warn(t("Errors.NoTarget"));
    const names = targets.map((target) => target.name).join(", ");

    if (effect.type === "status") {
      const own = message.speaker?.token ? actor.uuid : (actor.getActiveTokens?.()[0]?.actor?.uuid ?? actor.uuid);
      for (const target of targets) await mark(target.actor, { statusId: STATUS.immobilized, life: { untilEndOfNextTurn: true, turnOf: own } });
      return ForcePoints.request({ messageId: message.id, note: { id, line: t("Done.Immobilized", { names }) } });
    }
    const label = this._effectLabel(effect);
    const amount = await DialogV2.prompt({
      window: { title: `${record.power}: ${record.name}`, icon: "fa-solid fa-jedi" },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${escapeHTML(t("Apply.To", { names }))}</p><div class="form-group"><label>${escapeHTML(t(effect.type === "wounds" ? "Apply.Wounds" : "Apply.Strain"))}</label><input type="number" name="amount" min="0" step="1" value="${n(effect.amount)}" autofocus /></div>`,
      ok: { label, callback: (_event, button) => ({ amount: n(button.form.elements.amount.value) }) },
      rejectClose: false,
    });
    if (!amount?.amount) return;
    for (const target of targets) {
      const track = effect.type === "wounds" ? "wounds" : strainTrack(target.actor, !recovering);
      if (!track) continue;
      await applyToTargetActor(target.actor, { type: "damage", path: `system.stats.${track}.value`, delta: recovering ? -amount.amount : amount.amount, floor: recovering });
    }
    const line = t(`Done.${recovering ? "Recover" : "Suffer"}${effect.type === "wounds" ? "Wounds" : "Strain"}`, { names, count: amount.amount });
    return ForcePoints.request({ messageId: message.id, note: { id, line } });
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** A click inside the strip that is ours. @returns {boolean} whether it was handled */
  static onClick(event, message) {
    const at = (selector) => event.target.closest(selector);
    const id = at("[data-activation]")?.dataset.activation;
    const guard = (work) => Promise.resolve(work).catch((err) => {
      console.error("Star Wars FFG | Activating a Force power failed", err);
      ui.notifications.error(err?.message || t("Errors.Failed"));
    });
    if (ForceEffects.onClick(event, message)) return true;
    const chip = at(".ffg-force-chip");
    if (chip) {
      if (!chip.disabled) guard(this.activate(message, chip.dataset.upgradeKey, { ask: event.shiftKey, powerId: chip.dataset.power }));
      return true;
    }
    if (at(".ffg-force-undo")) {
      guard(ForcePoints.request({ messageId: message.id, undo: id }));
      return true;
    }
    const apply = at(".ffg-force-apply");
    if (apply) {
      guard(this.apply(message, id, Number(apply.dataset.effect)));
      return true;
    }
    return false;
  }

  /** The power chosen for a combined check: this user's choice, so only this card is redrawn, and only here. */
  static onChange(event) {
    const select = typeof event.target?.closest === "function" ? event.target.closest(".ffg-force-power-select") : null;
    const message = select ? game.messages?.get(select.closest("[data-message-id]")?.dataset.messageId) : null;
    if (!message) return;
    event.stopPropagation();
    this._picked.set(message.id, select.value || null);
    const card = select.closest("[data-message-id]");
    card.querySelector(".ffg-force-strip")?.remove();
    ForcePoints.bindChatMessage(message, $(card));
  }

  static register() {
    Hooks.on("updateActor", (actor, changes) => {
      if (!game.users.activeGM?.isSelf || !foundry.utils.hasProperty(changes, "system.stats.forcePool")) return;
      this._dropLapsed(actor).catch((err) => CONFIG.logger?.warn?.("Could not end a Force power's commitment", err));
    });
    // a power taken off the sheet gives its committed dice back
    Hooks.on("deleteItem", async (item) => {
      if (!game.users.activeGM?.isSelf || item.type !== "forcepower" || !item.actor) return;
      try {
        for (const effect of this.commitments(item.actor, item.id)) await this._release(item.actor, effect.flags.starwarsffg.tool);
      } catch (err) {
        CONFIG.logger?.warn?.("Could not end a deleted Force power's commitment", err);
      }
    });
  }
}
