/**
 * Checks that carry out their own result (fear, hazards, strain recovery, Medicine, repairs, crew actions ...), and
 * what happens to that result when the check is rerolled: it is taken back, and the new roll's result is applied.
 *
 * A check of this kind names its kind and the plain data it needs instead of applying the result in a callback:
 *
 *     CheckOutcome.define("hazard", async ({ actorUuid, hazard }, ctx) => { ... });
 *     DiceHelpers.displayRollDialog(..., { outcome: { type: "hazard", data: { actorUuid, hazard } } });
 *
 * The roll dialog hands the rolled card to {@link CheckOutcome.settle}. While the kind's function runs, every change this
 * client makes to an actor, an item or an effect is written down, and so are those the GM makes for it (gm-bridge.js).
 * The card keeps that list with the kind and its data in `flags.starwarsffg.outcome`:
 *
 *     { parts: [{ type, data, memo, symbols }], undo: { <id>: { at, entries, cards, part } }, of, replacedBy, undone }
 *
 * {@link CheckOutcome.replay} is called by everything that rerolls a card. A card whose symbols are changed where they
 * stand (a Bond Invocation, According to My Design, a despair of the GM's) has the check's own result, the part with
 * `symbols`, taken back and applied again with what the card says now ({@link CheckOutcome._again}). What a check COST (a Destiny Point, a use per
 * session, a maneuver) is not part of its result: pay it in `onRolled`, or inside `ctx.once`.
 *
 * This file imports nothing but small helpers, so that every rule can import it.
 */
import { markDeleted } from "../helpers/update-operators.js";

const FLAG = "outcome";
/** On a card that reported a result which was taken back since. */
const UNDONE = "outcomeUndone";
const REPLAY_QUERY = "starwarsffg.outcomeReplay";
const HAND_OVER_QUERY = "starwarsffg.outcomeHandOver";
const UNDO_QUERY = "starwarsffg.outcomeUndo";
const NOTE_QUERY = "starwarsffg.outcomeNote";
const DOCUMENTS = ["Actor", "Item", "ActiveEffect"];
const CRITS = ["criticalinjury", "criticaldamage"];

/** The kinds of result: name -> function(data, ctx). */
const kinds = new Map();
/** What is being written down on this client right now. */
const recordings = [];
/** Results still being worked out here, by message id. */
const pending = new Map();
/** Rerolls are settled one after the other. */
let queue = Promise.resolve();

const isPlain = (value) => value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const outcomeOf = (message) => message?.flags?.starwarsffg?.[FLAG] ?? null;
const rollOf = (message) => message?.rolls?.find?.((roll) => roll?.ffg) ?? null;
/** A roll's net symbols, as they are kept with the result applied for them. */
const symbolsOf = (roll) => Object.fromEntries(["success", "failure", "advantage", "threat", "triumph", "despair", "light", "dark"].map((key) => [key, Number(roll?.ffg?.[key]) || 0]));

/** The actor a document belongs to. */
function actorOf(document) {
  if (document?.documentName === "Actor") return document;
  return document?.actor ?? document?.parent?.actor ?? (document?.parent?.documentName === "Actor" ? document.parent : null);
}

/** The parts of a document whose changes are written down. */
function snapshot(document) {
  const source = document._source;
  const out = { system: source.system ?? {}, flags: source.flags ?? {} };
  if (document.documentName !== "Actor") for (const key of ["name", "img", "disabled", "statuses", "changes"]) if (source[key] !== undefined) out[key] = source[key];
  return foundry.utils.deepClone(out);
}

/** Every value that differs between two snapshots, as `{path, from, to}`; a missing side is left out. */
function differences(before, after, path = [], out = []) {
  if (isPlain(before) && isPlain(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) differences(before[key], after[key], [...path, key], out);
  } else if (!same(before, after)) {
    const entry = { path };
    if (before !== undefined) entry.from = before;
    if (after !== undefined) entry.to = after;
    out.push(entry);
  }
  return out;
}

const valueAt = (object, path) => path.reduce((value, key) => value?.[key], object);

/** The recording a change belongs to: the latest one about that actor, else the latest. */
function recordingFor(actor) {
  const open = recordings.filter((entry) => !entry.paused);
  return open.findLast((entry) => actor && entry.about.includes(actor.uuid)) ?? open.at(-1) ?? null;
}

export default class CheckOutcome {
  /**
   * Name a kind of result.
   * @param {string} type
   * @param {(data: object, ctx: object) => Promise<any>} apply  carries the result out. `ctx`: `message` (the rolled card),
   *   `roll`, `ffg` (its net symbols), `rerolled`, `previous` (the symbols of the roll it replaces), `memo` (kept from
   *   roll to reroll), `once(key, fn)` (asked or paid on the first roll only; returns the same answer on a reroll),
   *   `apart(fn)` (changes the kind takes back itself), `symbolsKept` (the new card kept the symbols talents had added to
   *   the old roll: single dice were changed, not the whole check)
   */
  static define(type, apply) {
    kinds.set(type, apply);
  }

  /** The card whose result is being applied on this client, for changes the GM makes for it (gm-bridge.js). */
  static recordingId(actor) {
    return recordingFor(actor)?.messageId ?? null;
  }

  /** The part of the result being applied for that card, so that what the GM does for it is taken back with that part. */
  static recordingPart(actor) {
    return recordingFor(actor)?.part ?? null;
  }

  /* -------------------------------------------- */
  /*  Applying                                    */
  /* -------------------------------------------- */

  /**
   * Apply a rolled check's result and keep what it changed on the check's card.
   * @param {?ChatMessage} message
   * @param {string} type
   * @param {object} data  plain data (uuids, numbers): it is stored on the card
   * @param {{main?: boolean}} [options]  `main`: what the check was made for, which follows the card's symbols when they change
   * @returns {Promise<any>}  what the kind's function returned
   */
  static async settle(message, type, data, { main = false } = {}) {
    if (!message) return undefined;
    const work = this._apply(message, { type, data: foundry.utils.deepClone(data), memo: {}, ...(main ? { symbols: {} } : {}) });
    const all = Promise.allSettled([pending.get(message.id), work]);
    pending.set(message.id, all);
    all.then(() => pending.get(message.id) === all && pending.delete(message.id));
    return work;
  }

  static async _apply(message, part, { previous = null, symbolsKept = false } = {}) {
    // read here, since an earlier part of the result may have added symbols to it
    const roll = rollOf(message);
    const apply = kinds.get(part.type);
    if (!apply) throw new Error(`Unknown kind of check result: ${part.type}`);
    const memo = foundry.utils.deepClone(part.memo ?? {});
    const recording = this._open(message.id, part.data, part.type);
    const ctx = {
      message,
      roll,
      ffg: roll?.ffg ?? {},
      rerolled: previous !== null,
      previous,
      memo,
      symbolsKept,
      apart: (fn) => this._unrecorded(recording, fn),
      once: async (key, fn) => {
        if (!(key in memo)) memo[key] = (await this._unrecorded(recording, fn)) ?? null;
        return memo[key];
      },
    };
    try {
      return await apply(part.data, ctx);
    } finally {
      await this._store(message, recording, { type: part.type, data: part.data, memo, ...(part.apart ? { apart: true } : {}), ...(part.symbols ? { symbols: symbolsOf(roll) } : {}) });
    }
  }

  static async _unrecorded(recording, fn) {
    const before = recording.paused;
    recording.paused = true;
    try {
      return await fn();
    } finally {
      recording.paused = before;
    }
  }

  /**
   * Run something that belongs to the result of a check rolled earlier (a button on the card that reported it), so that a
   * reroll takes it back too.
   * @param {?string} messageId  the check's card
   * @param {Function} fn
   * @param {?string} [part]  the kind of the part it belongs to, when it is known
   * @param {{follows?: boolean}} [options]  `follows`: a part of its own, taken back when the card's symbols change, after which
   *   the kind's function runs (a talent check's Apply button, which is offered again)
   */
  static async extend(messageId, fn, part = null, { follows = false } = {}) {
    const message = messageId ? game.messages.get(messageId) : null;
    if (!message) return fn();
    const recording = this._open(messageId, {}, part);
    try {
      return await fn();
    } finally {
      await this._store(message, recording, follows ? { type: part, data: {}, memo: {}, apart: true, symbols: symbolsOf(rollOf(message)) } : null);
    }
  }

  /* -------------------------------------------- */
  /*  Writing down                                */
  /* -------------------------------------------- */

  static _open(messageId, data, part = null) {
    const recording = { messageId, part, about: JSON.stringify(data ?? {}), entries: [], cards: [], known: new Map(), paused: false };
    recordings.push(recording);
    return recording;
  }

  /** Stop writing down, and keep the list on the card. */
  static async _store(message, recording, part = null) {
    const index = recordings.indexOf(recording);
    if (index >= 0) recordings.splice(index, 1);
    const chunk = recording.entries.length || recording.cards.length ? { at: Date.now(), entries: recording.entries, cards: recording.cards, ...(recording.part ? { part: recording.part } : {}) } : null;
    if (!chunk && !part) return;
    try {
      if (message.isOwner) await this._note(message, chunk, part);
      else if (chunk) await game.users.activeGM?.query(NOTE_QUERY, { messageId: message.id, chunk }, { timeout: 10000 });
    } catch (err) {
      CONFIG.logger?.warn?.("Could not record what a check changed", err);
    }
  }

  static async _note(message, chunk, part) {
    if (!game.messages.has(message.id)) return;
    const update = {};
    if (chunk) update[`flags.starwarsffg.${FLAG}.undo.${foundry.utils.randomID()}`] = chunk;
    if (part) update[`flags.starwarsffg.${FLAG}.parts`] = [...(outcomeOf(message)?.parts ?? []).filter((entry) => entry.type !== part.type), part];
    await message.update(update);
  }

  static _watch() {
    for (const name of DOCUMENTS) {
      Hooks.on(`preUpdate${name}`, (document) => {
        for (const recording of recordings) if (!recording.known.has(document.uuid)) recording.known.set(document.uuid, snapshot(document));
      });
      Hooks.on(`update${name}`, (document, _changes, _options, userId) => {
        if (!recordings.length) return;
        const own = userId === game.user.id ? recordingFor(actorOf(document)) : null;
        const after = snapshot(document);
        for (const recording of recordings) {
          const before = recording.known.get(document.uuid);
          if (!before) continue;
          recording.known.set(document.uuid, after);
          if (recording !== own) continue;
          const changes = differences(before, after);
          if (changes.length) recording.entries.push({ op: "update", uuid: document.uuid, changes });
        }
      });
      if (name === "Actor") continue;
      Hooks.on(`create${name}`, (document, _options, userId) => {
        if (userId === game.user.id) recordingFor(actorOf(document))?.entries.push({ op: "create", uuid: document.uuid });
      });
      Hooks.on(`preDelete${name}`, (document) => {
        const recording = recordingFor(actorOf(document));
        if (!recording || !document.parent) return;
        const entry = { op: "delete", uuid: document.uuid, parentUuid: document.parent.uuid, name, data: document.toObject() };
        // healing a Critical Injury takes its effects along (helpers/crit-automation.js), possibly on another client
        if (CRITS.includes(document.type)) entry.effects = [...(document.actor?.effects ?? [])].filter((effect) => effect.flags?.starwarsffg?.critSource === document.id).map((effect) => effect.toObject());
        recording.entries.push(entry);
      });
    }
    // the cards that report the result
    Hooks.on("createChatMessage", (message, _options, userId) => {
      if (userId === game.user.id && !message.rolls?.some?.((roll) => roll?.hasFFG)) recordingFor(null)?.cards.push(message.id);
    });
  }

  /* -------------------------------------------- */
  /*  Taking back                                 */
  /* -------------------------------------------- */

  /**
   * What is written down on a card: all of it, or only what one part of the result did, with what its cards' buttons did after
   * (not for a part that is a button's own).
   */
  static _chunks(message, only = null) {
    const apart = Boolean(only && outcomeOf(message)?.parts?.some((part) => part.type === only && part.apart));
    return Object.entries(outcomeOf(message)?.undo ?? {})
      .filter(([, chunk]) => !only || chunk.part === only || (!chunk.part && !apart))
      .sort(([, a], [, b]) => a.at - b.at);
  }

  /**
   * Take back what is written down on a card, the last change first.
   * @param {ChatMessage} message
   * @param {?string} [only]  the kind of the one part to take back, when the card stays (see {@link _again})
   */
  static async _undo(message, only = null) {
    const chunks = this._chunks(message, only).map(([, chunk]) => chunk);
    const entries = chunks.flatMap((chunk) => chunk.entries ?? []);
    const cards = chunks.flatMap((chunk) => chunk.cards ?? []).map((id) => game.messages.get(id)).filter(Boolean);
    const documents = await Promise.all(entries.map((entry) => fromUuid(entry.op === "delete" ? entry.parentUuid : entry.uuid).catch(() => null)));
    if (!game.user.isGM && [message, ...cards, ...documents].some((document) => document && !document.isOwner)) {
      const gm = game.users.activeGM;
      if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
      return gm.query(UNDO_QUERY, { messageId: message.id, only }, { timeout: 30000 });
    }
    return this._undoLocal(message, entries, cards, only);
  }

  static async _undoLocal(message, entries, cards, only = null) {
    if (only) {
      const undo = {};
      for (const [id] of this._chunks(message, only)) markDeleted(undo, id);
      await message.update({ flags: { starwarsffg: { [FLAG]: { undo } } } });
    } else await message.update({ [`flags.starwarsffg.${FLAG}.undone`]: true });
    for (const entry of [...entries].reverse()) {
      try {
        await this._revert(entry);
      } catch (err) {
        CONFIG.logger?.warn?.("Could not take back a change a check made", entry, err);
      }
    }
    for (const card of cards) await card.update({ [`flags.starwarsffg.${UNDONE}`]: only ? "changed" : true });
  }

  static async _revert(entry) {
    // hooks that announce or act on such a change leave this one alone
    const options = { ffgOutcomeUndo: true };
    if (entry.op === "create") {
      const document = await fromUuid(entry.uuid);
      if (document) await document.delete({ ...options, ffgCured: true, ffgCritUndone: true });
      return;
    }
    if (entry.op === "delete") {
      const parent = await fromUuid(entry.parentUuid);
      if (!parent) return;
      const back = async (name, list) => {
        const missing = list.filter((data) => !parent.getEmbeddedCollection(name).has(data._id));
        if (missing.length) await parent.createEmbeddedDocuments(name, missing, { ...options, keepId: true, ffgCritAutomation: false });
      };
      await back(entry.name, [entry.data]);
      if (entry.effects?.length) await back("ActiveEffect", entry.effects);
      return;
    }
    const document = await fromUuid(entry.uuid);
    if (!document) return;
    const update = {};
    for (const change of entry.changes) {
      const now = valueAt(document._source, change.path);
      let value = change.from;
      if (!same(now, change.to)) {
        // changed again since: a number keeps the later change, anything else stays as it is now
        if (change.path[0] !== "system" || ![now, change.from, change.to].every((number) => typeof number === "number")) continue;
        value = now + change.from - change.to;
        // no wounds, strain or items below none; a vehicle's shields may be
        if (!/shields/i.test(change.path.join("."))) value = Math.max(0, value);
      }
      let target = update;
      for (const key of change.path.slice(0, -1)) target = target[key] ??= {};
      const key = change.path.at(-1);
      if (value === undefined) markDeleted(target, key);
      else target[key] = value;
    }
    // the wounds taken back or given back leave nobody incapacitated (helpers/last-stand.js)
    if (!foundry.utils.isEmpty(update)) await document.update(update, { ...options, ffgNotDown: true });
  }

  /* -------------------------------------------- */
  /*  Rerolls                                     */
  /* -------------------------------------------- */

  /** The card that now stands for a check: the last of its rerolls. null when one of them was deleted. */
  static _live(message) {
    const seen = new Set();
    let current = message;
    while (current && outcomeOf(current)?.replacedBy && !seen.has(current.id)) {
      seen.add(current.id);
      current = game.messages.get(outcomeOf(current).replacedBy) ?? null;
    }
    return current ?? null;
  }

  /**
   * A check was rerolled: take back what it did, and apply what the new roll says.
   * @param {?ChatMessage} original  the card that was rerolled
   * @param {?ChatMessage} created   the reroll's card
   */
  static async replay(original, created) {
    if (!original || !created) return;
    const work = queue.then(() => this._replay(original, created));
    queue = work.catch(() => {});
    try {
      await work;
    } catch (err) {
      console.error("Star Wars FFG | Applying a reroll's result failed", err);
      ui.notifications.error(game.i18n.localize("SWFFG.CheckOutcome.Failed"));
    }
  }

  /** {@link replay} on the client of the player who asked the GM for the reroll. */
  static async handOver(user, original, created) {
    if (user.isSelf || !user.active) return this.replay(original, created);
    try {
      await user.query(HAND_OVER_QUERY, { originalId: original.id, createdId: created.id }, { timeout: 600000 });
    } catch (err) {
      CONFIG.logger?.warn?.("The player's client could not apply a reroll's result", err);
    }
  }

  static async _replay(original, created) {
    await pending.get(original.id);
    const live = this._live(original);
    if (!live) return ui.notifications.warn(game.i18n.localize("SWFFG.CheckOutcome.Lost"));
    await pending.get(live.id);
    const parts = outcomeOf(live)?.parts ?? [];
    if (!parts.length && !outcomeOf(live)?.undo && !live.flags?.starwarsffg?.talentAction) return;
    const mine = [live, created, ...parts.map((part) => (part.data?.actorUuid ? fromUuidSync(part.data.actorUuid, { strict: false }) : null))];
    if (!game.user.isGM && mine.some((document) => document && !document.isOwner)) {
      const gm = game.users.activeGM;
      if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
      return gm.query(REPLAY_QUERY, { originalId: original.id, createdId: created.id }, { timeout: 60000 });
    }
    return this._replayHere(live, created);
  }

  static async _replayHere(live, created) {
    const { parts = [], undone } = outcomeOf(live) ?? {};
    await live.update({ [`flags.starwarsffg.${FLAG}.replacedBy`]: created.id });
    await created.update({ [`flags.starwarsffg.${FLAG}.of`]: live.id });
    if (!undone) await this._undo(live);
    const previous = rollOf(live)?.ffg ?? {};
    const symbolsKept = Boolean(rollOf(created)?.addedResults?.some?.((entry) => entry.postRoll));
    for (const part of parts) {
      try {
        await this._apply(created, part, { previous, symbolsKept });
      } catch (err) {
        console.error(`Star Wars FFG | Applying a reroll's result (${part.type}) failed`, err);
        ui.notifications.error(game.i18n.localize("SWFFG.CheckOutcome.Failed"));
      }
    }
  }

  /* -------------------------------------------- */
  /*  Symbols changed on the card itself          */
  /* -------------------------------------------- */

  /** A roll card was updated: the roller's client, or the GM's without them, sees to its result. */
  static _onRollChanged(message) {
    if (!outcomeOf(message)?.parts?.some((part) => part.symbols)) return;
    const author = message.author?.active ? message.author : game.users.activeGM;
    // a result that changes its own card's symbols while it is applied is not applied again for it
    if (!author?.isSelf || recordings.some((recording) => recording.messageId === message.id)) return;
    const work = queue.then(() => this._again(message));
    queue = work.catch((err) => {
      console.error("Star Wars FFG | Applying a changed check's result failed", err);
      ui.notifications.error(game.i18n.localize("SWFFG.CheckOutcome.FailedChange"));
    });
  }

  /** Take back what the check itself did and apply what its card says now, as a reroll would; the talents around it stay. */
  static async _again(message) {
    await pending.get(message.id);
    const { parts = [], undone, replacedBy } = outcomeOf(game.messages.get(message.id)) ?? {};
    if (undone || replacedBy) return;
    for (const part of parts) {
      if (!part.symbols || foundry.utils.objectsEqual(part.symbols, symbolsOf(rollOf(message)))) continue;
      await this._undo(message, part.type);
      await this._apply(message, part, { previous: part.symbols, symbolsKept: true });
    }
  }

  /** Whether a card's result was replaced by a reroll's. */
  static replaced(message) {
    return Boolean(outcomeOf(message)?.replacedBy);
  }

  /* -------------------------------------------- */
  /*  Chat                                        */
  /* -------------------------------------------- */

  /** Grey out the report of a result that was taken back, and say so on the rerolled card. */
  static bindChatMessage(message, html) {
    const flags = message.flags?.starwarsffg ?? {};
    const content = (html?.[0] ?? html)?.querySelector?.(".message-content");
    if (!content) return;
    if (flags[UNDONE]) {
      content.classList.add("ffg-outcome-undone");
      for (const button of content.querySelectorAll("button")) button.disabled = true;
    }
    // a Destiny or Talent Reroll says so itself (helpers/destiny-reroll.js)
    const rerolled = flags[FLAG]?.replacedBy && !flags.destinyRerolledAs;
    if ((!flags[UNDONE] && !rerolled) || message.isContentVisible === false || content.querySelector(".ffg-destiny-reroll-strip.replaced")) return;
    const strip = document.createElement("div");
    strip.className = "ffg-destiny-reroll-strip replaced";
    strip.innerHTML = `<i class="fa-solid fa-rotate"></i> <span></span>`;
    strip.querySelector("span").textContent = game.i18n.localize(`SWFFG.CheckOutcome.${flags[UNDONE] === "changed" ? "Changed" : flags[UNDONE] ? "Undone" : "Rerolled"}`);
    content.append(strip);
  }

  /** The hooks and the queries players' rerolls go through. Call once at ready. */
  static register() {
    this._watch();
    Hooks.on("updateChatMessage", (message, changes) => "rolls" in changes && this._onRollChanged(message));
    CONFIG.queries ??= {};
    const may = (user, message) => Boolean(message && user && (user.isGM || message.testUserPermission(user, "OWNER")));
    CONFIG.queries[REPLAY_QUERY] = async ({ originalId, createdId } = {}, { user } = {}) => {
      const created = game.messages.get(createdId);
      const live = this._live(game.messages.get(originalId));
      if (!live || !may(user, created) || outcomeOf(created)?.parts) throw new Error("Not allowed");
      await this._replayHere(live, created);
      return true;
    };
    CONFIG.queries[HAND_OVER_QUERY] = async ({ originalId, createdId } = {}, { user } = {}) => {
      if (!user?.isGM) throw new Error("Not allowed");
      await this.replay(game.messages.get(originalId), game.messages.get(createdId));
      return true;
    };
    CONFIG.queries[UNDO_QUERY] = async ({ messageId, only = null } = {}, { user } = {}) => {
      const message = game.messages.get(messageId);
      if (!may(user, message) || outcomeOf(message)?.undone) throw new Error("Not allowed");
      await this._undo(message, typeof only === "string" ? only : null);
      return true;
    };
    CONFIG.queries[NOTE_QUERY] = async ({ messageId, chunk } = {}) => {
      const message = game.messages.get(messageId);
      if (!message || !Array.isArray(chunk?.entries)) throw new Error("Not allowed");
      await this._note(message, { at: Number(chunk.at) || Date.now(), entries: chunk.entries, cards: chunk.cards ?? [], ...(typeof chunk.part === "string" ? { part: chunk.part } : {}) });
      return true;
    };
  }
}
