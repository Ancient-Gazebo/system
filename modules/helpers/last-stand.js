/**
 * Surrender and Sacrifice. House rule, table tool, setting `enableLastStand`.
 *
 * A player character whose wounds pass their threshold gets a chat card with three ways on:
 *   Go Down     as the rules have it: the Critical Injury, through the Critical Roller
 *   Surrender   no Critical Injury, but Unconscious until the encounter ends even if healed, and one dark side
 *               Destiny Point flips to light. The GM cannot kill them, but may set a narrative consequence.
 *   Sacrifice   their life for one impossible deed. The GM agrees to it on the card, which marks them Defeated.
 *
 * Dying: Dead and The End is Nigh kill only the third time either is suffered, counted on the Death Tracker's dots
 * (helpers/death-tracker.js). Dead fills one by itself. For The End is Nigh the player chooses: count it, or let it
 * play out by the rules (dead at the end of the next round) and leave the tracker alone. Only an injury that does kill
 * offers Sacrifice. A nemesis dies as usual, but the GM gets a private card to count it instead.
 *
 * A surrendered character comes to when the encounter is over and their wounds are within the threshold, or at the
 * latest when the next encounter starts, which also heals them to half the threshold.
 *
 * State:
 *   the card    `flags.starwarsffg.lastStand` {actorUuid, kind: "wounds"|"lethal", crit, itemId, npc, mark, count, bonus, state, deed, returnable}
 *   the actor   `flags.starwarsffg.lastStand` {state: "surrendered"|"sacrificed", combat, encounter, card}, and
 *               `flags.starwarsffg.resurrected` once they were brought back: a second time is not on offer
 * The active GM posts the cards and carries the answers out (a query from players), so two clicks cannot both count.
 * The Critical Injury is told from any other by its `critContext.sourceMessageId`, the card it was rolled from, so
 * closing the roller without rolling leaves the choice open.
 */
import { ApplyCrit } from "./apply-crit.js";
import DestinySession from "./destiny-session.js";
import EncounterRecovery from "./encounter-recovery.js";
import { critKey, isCrit, resolveDoom, startDoom } from "./crit-automation.js";
import { DEATH_TRACKER_SIZE, deathCount, markDeath, unmarkDeath } from "./death-tracker.js";
import { applyStatusLocal } from "./status-effects.js";
import { escapeHTML, loc } from "./html.js";

const { DialogV2 } = foundry.applications.api;

const SETTING = "enableLastStand";
const FLAG = "lastStand";
const RETURNED_FLAG = "resurrected";
const COUNTER_SETTING = "starwarsffg.recoveryEncounter";
const QUERY = "starwarsffg.lastStandAnswer";
const UNCONSCIOUS = "unconscious";
/** The Critical Injuries that end in death. */
const LETHAL = new Set(["dead", "theendisnigh"]);

/** The card's buttons: who may press them, and the card states each belongs to (null: the choice is open). */
const ACTIONS = {
  count: { states: ["nigh", "npc"], icon: "fa-solid fa-circle-dot", label: "Count" },
  playOut: { states: ["nigh"], icon: "fa-solid fa-hourglass-end", label: "PlayOut" },
  down: { states: [null], icon: "fa-solid fa-user-injured", label: "Down" },
  surrender: { states: [null], icon: "fa-solid fa-flag", label: "Surrender" },
  sacrifice: { states: [null], icon: "fa-solid fa-hand-holding-heart", label: "Sacrifice" },
  unmark: { states: ["survived"], gm: true, icon: "fa-solid fa-rotate-left", label: "Unmark" },
  dismiss: { states: [null, "nigh", "npc"], gm: true, icon: "fa-solid fa-xmark", label: "Dismiss" },
  fulfil: { states: ["sacrifice"], gm: true, icon: "fa-solid fa-skull", label: "Fulfil" },
  undo: { states: ["sacrifice"], gm: true, icon: "fa-solid fa-rotate-left", label: "Undo" },
  revive: { states: ["fallen"], gm: true, icon: "fa-solid fa-heart-pulse", label: "Revive" },
};

const t = (key, data) => (data ? game.i18n.format(`SWFFG.LastStand.${key}`, data) : game.i18n.localize(`SWFFG.LastStand.${key}`));
const int = (value) => Math.trunc(Number(value)) || 0;

/** Whether a card in this state offers a button. */
function offers(flag, key) {
  if (!ACTIONS[key]?.states.includes(flag.state ?? null)) return false;
  if (["down", "surrender"].includes(key)) return flag.kind !== "lethal";
  if (key === "sacrifice") return !flag.npc;
  if (key === "revive") return Boolean(flag.returnable);
  return true;
}

function woundsOf(actor) {
  const wounds = actor?.system?.stats?.wounds;
  return { value: int(wounds?.value), max: int(wounds?.max) };
}

/** A player character: only they get the choice. */
function isPC(actor) {
  return actor?.type === "character" && actor.hasPlayerOwner;
}

export default class LastStand {
  /** Message ids being answered on this client (the active GM's). */
  static _answering = new Set();

  /** Wake-ups run one after another: the end of an encounter arrives as several hooks at once. */
  static _queue = Promise.resolve();

  /** So do injuries landing and leaving, and the answers that mark a dot: two at once would fill the same one. */
  static _injuries = Promise.resolve();

  static get enabled() {
    try {
      return game.settings.get("starwarsffg", SETTING);
    } catch (err) {
      return false;
    }
  }

  /**
   * The actor's record: surrendered or sacrificed. A sacrifice holds while its card is open or the character is
   * Defeated: one whose card was deleted, or who was brought back by hand, is a living character again.
   * @returns {?object}
   */
  static record(actor) {
    const record = actor?.flags?.starwarsffg?.[FLAG];
    if (!record?.state) return null;
    if (record.state === "sacrificed" && !actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED)) {
      const card = game.messages.get(record.card)?.flags?.starwarsffg?.[FLAG];
      if (card?.state !== "sacrifice") return null;
    }
    return record;
  }

  /**
   * Whether passing the threshold will bring this character the card, whose Go Down is then the Critical Injury for
   * it: whoever offers one of their own (helpers/hazards.js) leaves it out, and hands a bonus to it over with the
   * wounds, as the update option `ffgDownBonus`.
   */
  static asks(actor) {
    if (!this.enabled || !isPC(actor) || !game.users.activeGM || actor.getFlag("starwarsffg", "config.enableEditMode")) return false;
    const record = this.record(actor);
    return !record || (record.state === "surrendered" && this._over(record));
  }

  /** Whether the encounter a character surrendered in is over. */
  static _over(record) {
    if (record.combat) return !game.combats.has(record.combat);
    return EncounterRecovery.current > int(record.encounter);
  }

  /* -------------------------------------------- */
  /*  The card                                    */
  /* -------------------------------------------- */

  /**
   * Post the card for a character. The hooks below do; a GM can by hand (`game.ffg.LastStand.offer(actor)`).
   * @param {Actor} actor
   * @param {object} [options]  fields of the card's flag; `bonus` is to the Critical Injury of going down
   */
  static async offer(actor, { kind = "wounds", crit = "", itemId = null, npc = false, mark = -1, count = 0, bonus = 0, state = null } = {}) {
    if (!actor || !game.user.isGM) return null;
    const flag = { actorUuid: actor.uuid, kind, crit, itemId, npc, mark, count, bonus: Math.max(0, int(bonus)), state, deed: "", returnable: false };
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: this._content(actor, flag),
      ...(npc ? { whisper: game.users.filter((user) => user.isGM).map((user) => user.id) } : {}),
      flags: { starwarsffg: { [FLAG]: flag } },
    });
  }

  /**
   * The card as it reads in a state. Rewritten whole at every answer. A styled div title: Chat Portrait takes an <h3> over.
   * @param {Actor} actor
   * @param {object} flag     the card's flag
   * @param {string[]} [lines]  what the answer did
   */
  static _content(actor, flag, lines = []) {
    const name = actor.name;
    const lethal = flag.kind === "lethal";
    const title = { null: lethal ? "Lethal" : "Open", nigh: "Nigh", npc: "Nigh", survived: "Survived", down: "Down", surrender: "Surrender", sacrifice: "Sacrifice", fallen: "Fallen", returned: "Returned", dismissed: lethal ? "LethalDismissed" : "Dismissed" }[flag.state];
    const icon = { surrender: "fa-solid fa-flag", sacrifice: "fa-solid fa-hand-holding-heart", fallen: "fa-solid fa-skull", returned: "fa-solid fa-heart-pulse" }[flag.state] ?? "fa-solid fa-heart-crack";
    const text = [];
    const tracker = { name, crit: flag.crit, count: flag.count, size: DEATH_TRACKER_SIZE };
    if (flag.state === null) text.push(t(lethal ? (flag.npc ? "Text.LethalNpc" : "Text.Lethal") : "Text.Open", tracker));
    if (["nigh", "npc"].includes(flag.state)) text.push(t(flag.state === "npc" ? "Text.Npc" : "Text.Nigh", tracker));
    if (flag.state === "survived") text.push(t("Text.Survived", tracker));
    if (lethal && ["nigh", "npc", "survived", null].includes(flag.state)) text.push(t("Text.Tracker", tracker));
    if (flag.state === null && flag.bonus) text.push(t("Text.Bonus", { bonus: flag.bonus }));
    if (flag.state === "surrender") text.push(t("Text.Surrender", { name }));
    if (flag.deed) text.push(flag.deed);
    if (flag.state === "sacrifice") text.push(t("Text.Sacrifice", { name }));
    if (["sacrifice", "fallen"].includes(flag.state)) text.push(t(flag.returnable ? "Text.MayReturn" : "Text.NoReturn", { name }));

    const actions = Object.entries(ACTIONS).filter(([key]) => offers(flag, key));
    const buttons = actions.map(
      ([key, action]) => `<button type="button" class="ffg-last-stand-action" data-last-stand-action="${key}" data-tooltip="${loc(`SWFFG.LastStand.Hint.${action.label}`)}"><i class="${action.icon}"></i> <span>${loc(`SWFFG.LastStand.Button.${action.label}`)}</span></button>`
    );
    return `<div class="ffg-spend-card ffg-last-stand-card">
      <div class="ffg-spend-card-title"><i class="${icon}"></i> <strong>${escapeHTML(t(`Title.${title}`, { name }))}</strong></div>
      ${text.map((line) => `<div class="ffg-spend-card-desc">${escapeHTML(line).replace(/\n/g, "<br>")}</div>`).join("")}
      ${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(line)}</div>`).join("")}
      ${buttons.length ? `<div class="ffg-chat-actions">${buttons.join("")}</div>` : ""}
    </div>`;
  }

  /** Move a card to a state. */
  static async _setCard(message, actor, changes, lines = []) {
    const flag = { ...message.flags.starwarsffg[FLAG], ...changes };
    await message.update({ content: this._content(actor, flag, lines), [`flags.starwarsffg.${FLAG}`]: flag });
  }

  static async _note(actor, line, icon = "fa-solid fa-flag") {
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="${icon}"></i> ${escapeHTML(line)}</div></div>`,
    });
  }

  static _mayPress(actor, action, user = game.user) {
    if (!ACTIONS[action] || !actor || !user) return false;
    return user.isGM || (!ACTIONS[action].gm && actor.testUserPermission(user, "OWNER"));
  }

  /** Keep the buttons for those who may press them. Called from the chat render hook. */
  static bindChatMessage(message, html) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!flag || !root) return;
    const actor = fromUuidSync(flag.actorUuid, { strict: false });
    for (const button of root.querySelectorAll(".ffg-last-stand-action")) {
      if (!this.enabled || !this._mayPress(actor, button.dataset.lastStandAction)) button.remove();
    }
  }

  /* -------------------------------------------- */
  /*  Answers                                     */
  /* -------------------------------------------- */

  /** A button pressed on this client: ask what has to be asked, then hand it to the active GM. */
  static async press(message, action) {
    const flag = message.flags?.starwarsffg?.[FLAG];
    const actor = flag ? await fromUuid(flag.actorUuid) : null;
    if (!actor) throw new Error(game.i18n.localize("SWFFG.ApplyDamage.TargetGone"));
    if (!this._mayPress(actor, action) || !offers(flag, action)) return;
    // answered once the injury lands (the createItem hook)
    if (action === "down") return ApplyCrit.openRoller(actor, { sourceMessageId: message.id, bonus: int(flag.bonus) + ApplyCrit.ownModifier(actor) });

    let details = {};
    if (action === "surrender") {
      const sure = await DialogV2.confirm({
        window: { title: t("Title.Surrender", { name: actor.name }), icon: "fa-solid fa-flag" },
        classes: ["dialog", "starwarsffg"],
        position: { width: 420 },
        content: `<p>${loc("SWFFG.LastStand.Ask.Surrender", { name: actor.name })}</p>`,
        rejectClose: false,
      });
      if (sure !== true) return;
    } else if (action === "sacrifice") {
      details = await this._askSacrifice(actor);
      if (!details) return;
    }

    const gm = game.users.activeGM;
    if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    if (gm.isSelf) return this._resolve(message, action, details);
    return gm.query(QUERY, { messageId: message.id, action, details }, { timeout: 15000 });
  }

  /** What the deed is, and whether the character may come back from it. @returns {Promise<?{deed: string, returnable: boolean}>} */
  static async _askSacrifice(actor) {
    const before = Boolean(actor.flags?.starwarsffg?.[RETURNED_FLAG]);
    const answer = await DialogV2.wait({
      window: { title: t("Title.Sacrifice", { name: actor.name }), icon: "fa-solid fa-hand-holding-heart" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 440 },
      content: `<p>${loc("SWFFG.LastStand.Ask.Sacrifice", { name: actor.name })}</p>
        <div class="form-group stacked"><label>${loc("SWFFG.LastStand.Ask.Deed")}</label><textarea name="deed" rows="4" style="width:100%;resize:vertical;"></textarea></div>
        ${before ? `<p class="notes">${loc("SWFFG.LastStand.Ask.ReturnedBefore", { name: actor.name })}</p>` : `<div class="form-group"><label>${loc("SWFFG.LastStand.Ask.Returnable")}</label><input type="checkbox" name="returnable" /></div>`}`,
      buttons: [
        {
          action: "yes",
          icon: "fa-solid fa-hand-holding-heart",
          label: t("Button.Sacrifice"),
          callback: (_event, button) => ({ deed: button.form.elements.deed.value.trim(), returnable: button.form.elements.returnable?.checked ?? false }),
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), default: true, callback: () => null },
      ],
      rejectClose: false,
    });
    return answer && typeof answer === "object" ? answer : null;
  }

  /** Carry an answer out. The active GM's client only. */
  static async _resolve(message, action, details = {}) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    if (!flag || !offers(flag, action) || this._answering.has(message.id)) return false;
    this._answering.add(message.id);
    try {
      const actor = await fromUuid(flag.actorUuid);
      if (!actor) throw new Error(game.i18n.localize("SWFFG.ApplyDamage.TargetGone"));
      if (action === "surrender") {
        await this._surrender(message, actor);
      } else if (action === "sacrifice") {
        const returnable = Boolean(details?.returnable) && !actor.flags?.starwarsffg?.[RETURNED_FLAG];
        await this._setCard(message, actor, { state: "sacrifice", deed: String(details?.deed ?? "").slice(0, 2000), returnable });
        await this._setRecord(actor, "sacrificed", message);
        // the deed is what they die of now
        await resolveDoom(actor.items.get(flag.itemId));
      } else if (action === "undo") {
        await actor.unsetFlag("starwarsffg", FLAG);
        await resolveDoom(actor.items.get(flag.itemId), false);
        await this._setCard(message, actor, { state: null, deed: "", returnable: false });
      } else if (action === "count") {
        const item = actor.items.get(flag.itemId);
        const { index, count, final } = await this._oneByOne(() => markDeath(actor));
        // the last dot: it kills, The End is Nigh when its round is over. A nemesis' countdown runs already.
        if (!final) await resolveDoom(item);
        else if (!flag.npc && critKey(item) === "theendisnigh") await startDoom(item);
        await this._setCard(message, actor, { state: final ? null : "survived", mark: index, count });
      } else if (action === "playOut") {
        await startDoom(actor.items.get(flag.itemId));
        await this._setCard(message, actor, { state: null });
      } else if (action === "unmark") {
        await unmarkDeath(actor, flag.mark);
        await this._setCard(message, actor, { state: "dismissed" });
      } else if (action === "fulfil") {
        const dead = CONFIG.specialStatusEffects.DEFEATED;
        if (!actor.statuses.has(dead)) await actor.toggleStatusEffect(dead, { active: true, overlay: true });
        await this._setCard(message, actor, { state: "fallen" });
      } else if (action === "revive") {
        // the status first: a module that keeps the two in step deletes it when the combatant changes (gm-destiny.js)
        await actor.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { active: false });
        for (const combat of game.combats) {
          for (const combatant of combat.combatants) if (combatant.actor?.uuid === actor.uuid && combatant.defeated) await combatant.update({ defeated: false });
        }
        await actor.unsetFlag("starwarsffg", FLAG);
        await actor.setFlag("starwarsffg", RETURNED_FLAG, true);
        await this._setCard(message, actor, { state: "returned" });
      } else if (action === "dismiss") await this._setCard(message, actor, { state: "dismissed" });
      return true;
    } finally {
      this._answering.delete(message.id);
    }
  }

  static async _setRecord(actor, state, message) {
    const combat = game.combats.find((entry) => entry.started && entry.combatants.some((combatant) => combatant.actor?.uuid === actor.uuid));
    await actor.update({ [`flags.starwarsffg.${FLAG}`]: { state, combat: combat?.id ?? null, encounter: EncounterRecovery.current, card: message.id } });
  }

  /** Run after whatever else is changing the dots. */
  static _oneByOne(work) {
    const run = this._injuries.then(work);
    this._injuries = run.catch(() => null);
    return run;
  }

  static async _surrender(message, actor) {
    await this._setRecord(actor, "surrendered", message);
    await applyStatusLocal(actor, { statusId: UNCONSCIOUS, name: t("Effect"), flags: { surrendered: true } });
    const labels = { dark: DestinySession.poolLabel("dark"), light: DestinySession.poolLabel("light") };
    let line = t("Line.NoPoint", labels);
    if (DestinySession.pool().dark > 0) {
      const pool = await DestinySession.spend("dark");
      line = t("Line.Flipped", { ...labels, lightCount: pool.light, darkCount: pool.dark });
    }
    await this._setCard(message, actor, { state: "surrender" }, [t("Line.Unconscious", { name: actor.name }), line]);
  }

  /* -------------------------------------------- */
  /*  Coming to                                   */
  /* -------------------------------------------- */

  /** Take the surrender's Unconscious off. @returns {Promise<boolean>} whether it was there */
  static async _wake(actor) {
    const ids = actor.effects.filter((effect) => effect.flags?.starwarsffg?.surrendered).map((effect) => effect.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    return ids.length > 0;
  }

  static _surrendered() {
    return game.actors.filter((actor) => this.record(actor)?.state === "surrendered");
  }

  static _enqueue(work) {
    this._queue = this._queue.then(work).catch((err) => console.error("Star Wars FFG | Waking a surrendered character failed", err));
    return this._queue;
  }

  /**
   * The encounter is over: whoever has been healed within their threshold comes to. The record stays, for the
   * healing at the start of the next encounter.
   */
  static _settle(actors = this._surrendered()) {
    return this._enqueue(async () => {
      for (const actor of actors) {
        const record = this.record(actor);
        const wounds = woundsOf(actor);
        if (record?.state !== "surrendered" || !this._over(record) || wounds.value > wounds.max) continue;
        if (await this._wake(actor)) await this._note(actor, t("Line.Awake", { name: actor.name }), "fa-solid fa-sun");
      }
    });
  }

  /** The next encounter starts: awake, and healed to half the threshold. */
  static _nextEncounter(combat) {
    return this._enqueue(async () => {
      for (const actor of this._surrendered()) {
        const record = this.record(actor);
        if (record.combat === combat.id) continue;
        // a second fight elsewhere, while the one they surrendered in still runs, is not their next encounter
        if (record.combat && !this._over(record) && !combat.combatants.some((combatant) => combatant.actor?.uuid === actor.uuid)) continue;
        const wounds = woundsOf(actor);
        const half = Math.floor(wounds.max / 2);
        const healed = Math.max(0, wounds.value - half);
        const woke = await this._wake(actor);
        if (healed) await actor.update({ "system.stats.wounds.value": half });
        await actor.unsetFlag("starwarsffg", FLAG);
        if (healed) await this._note(actor, t(woke ? "Line.AwakeHealed" : "Line.Healed", { name: actor.name, count: healed, wounds: half, max: wounds.max }), "fa-solid fa-sun");
        else if (woke) await this._note(actor, t("Line.Awake", { name: actor.name }), "fa-solid fa-sun");
      }
    });
  }

  /* -------------------------------------------- */
  /*  Hooks                                       */
  /* -------------------------------------------- */

  /** Wounds changed. The active GM's client only. */
  static async _onWounds(actor, options) {
    const before = options?.ffgWoundsBefore?.[actor.uuid];
    const { value, max } = woundsOf(actor);
    const record = this.record(actor);
    if (value <= max) {
      // the hit was undone (Agility's and Willpower's special abilities): nobody went down
      if (options?.ffgNotDown) {
        const message = game.messages.filter((entry) => this._isOpen(entry, actor)).at(-1);
        if (message) await this._resolve(message, "dismiss");
      }
      if (record?.state === "surrendered") await this._settle([actor]);
      return;
    }
    // healing taken back by a reroll is no new hit (dice/check-outcome.js)
    if (options?.ffgOutcomeUndo) return;
    // (not in edit mode either, which suspends the effects the threshold is made of)
    if (!(max > 0) || before === undefined || before > max || !this.asks(actor)) return;
    if (record) {
      // came to since, and down again before the next encounter: a new choice, and no healing left over from the old one
      await this._wake(actor);
      await actor.unsetFlag("starwarsffg", FLAG);
    }
    await this.offer(actor, { bonus: options.ffgDownBonus });
  }

  static _isOpen(message, actor) {
    const flag = message.flags?.starwarsffg?.[FLAG];
    return Boolean(flag) && (flag.state ?? null) === null && flag.kind === "wounds" && flag.actorUuid === actor.uuid;
  }

  /** A Critical Injury landed: the one a card asked for, or one that kills. The active GM's client only. */
  static async _onInjury(item) {
    const actor = item.actor;
    const source = game.messages.get(item.flags?.starwarsffg?.critContext?.sourceMessageId);
    if (source && this._isOpen(source, actor)) await this._setCard(source, actor, { state: "down" }, [t("Line.Injury", { name: actor.name, crit: item.name })]);
    if (!LETHAL.has(critKey(item))) return;
    const record = this.record(actor);
    if (record?.state === "sacrificed") return;
    if (record?.state === "surrendered" && !this._over(record)) return this._note(actor, t("Line.CannotDie", { name: actor.name, crit: item.name }));
    const card = { kind: "lethal", crit: item.name, itemId: item.id, count: deathCount(actor) };
    if (!isPC(actor)) return this.offer(actor, { ...card, npc: true, state: "npc" });
    if (critKey(item) !== "dead") return this.offer(actor, { ...card, state: "nigh" });
    const { index, count, final } = await markDeath(actor);
    await this.offer(actor, { ...card, count, mark: index, state: final ? null : "survived" });
  }

  /** A talent replaced or cancelled an injury (Precision Strike, Stronger Than Flesh, ...): its dot and its card go too. */
  static async _onUndone(item) {
    const actor = item.actor;
    const message = game.messages.filter((entry) => {
      const flag = entry.flags?.starwarsffg?.[FLAG];
      return flag?.kind === "lethal" && flag.itemId === item.id && flag.actorUuid === actor.uuid;
    }).at(-1);
    const flag = message?.flags.starwarsffg[FLAG];
    if (!flag || ![null, "nigh", "npc", "survived"].includes(flag.state ?? null)) return;
    if (flag.mark >= 0) await unmarkDeath(actor, flag.mark);
    await this._setCard(message, actor, { state: "dismissed" });
  }

  /** The hooks, the query players answer through and the page-wide button listener. Call once at ready. */
  static register() {
    if (!this.enabled) return;
    const failed = (err) => console.error("Star Wars FFG | Surrender and Sacrifice failed", err);

    // on the client that writes: the wounds before, for the active GM's to compare with
    Hooks.on("preUpdateActor", (actor, changes, options) => {
      if (actor.type !== "character" || !foundry.utils.hasProperty(changes, "system.stats.wounds.value")) return;
      options.ffgWoundsBefore = { ...(options.ffgWoundsBefore ?? {}), [actor.uuid]: woundsOf(actor).value };
    });
    Hooks.on("updateActor", (actor, changes, options) => {
      if (!game.users.activeGM?.isSelf || !isPC(actor) || !foundry.utils.hasProperty(changes, "system.stats.wounds.value")) return;
      this._onWounds(actor, options).catch(failed);
    });
    Hooks.on("createItem", (item, options) => {
      if (options?.ffgCritAutomation === false || !game.users.activeGM?.isSelf || !(isPC(item.actor) || item.actor?.type === "nemesis") || !isCrit(item) || item.type !== "criticalinjury") return;
      this._oneByOne(() => this._onInjury(item)).catch(failed);
    });
    Hooks.on("deleteItem", (item, options) => {
      if (options?.ffgCritUndone && item.type === "criticalinjury" && LETHAL.has(critKey(item)) && item.actor && game.users.activeGM?.isSelf) this._oneByOne(() => this._onUndone(item)).catch(failed);
    });
    Hooks.on("updateCombat", (combat, changes) => {
      if (game.users.activeGM?.isSelf && changes.round === 1 && combat.started) this._nextEncounter(combat);
    });
    Hooks.on("deleteCombat", () => {
      if (game.users.activeGM?.isSelf) this._settle();
    });
    // a narrative encounter ended by hand
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (setting?.key === COUNTER_SETTING && game.users.activeGM?.isSelf) this._settle();
      });
    }

    CONFIG.queries ??= {};
    CONFIG.queries[QUERY] = async ({ messageId, action, details } = {}, { user } = {}) => {
      const message = game.messages.get(messageId);
      const uuid = message?.flags?.starwarsffg?.[FLAG]?.actorUuid;
      const actor = uuid ? await fromUuid(uuid) : null;
      if (!this._mayPress(actor, action, user)) throw new Error("Not allowed");
      return this._resolve(message, action, details);
    };

    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-last-stand-action") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this.press(message, button.dataset.lastStandAction)
        .catch((err) => {
          failed(err);
          ui.notifications.warn(err?.message || t("Failed"));
        })
        .finally(() => {
          button.disabled = false;
        });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
