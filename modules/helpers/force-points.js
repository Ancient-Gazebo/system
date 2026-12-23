/**
 * Force points on roll cards (Force and Destiny p.52-53, p.280).
 *
 * A roll that came up with light or dark side results, made by a character with a Force rating, gets a
 * strip showing the pips and a Use Force Points button. The player says how many of each they turn
 * into Force points, and the cost is charged:
 *   - a light side Force user pays 1 strain and gains 1 Conflict for every dark side pip used;
 *   - a dark side Force user pays 1 strain for every light side pip used, and gains 1 Conflict for
 *     every dark side pip used (the Conflict the rules attach to every dark pip).
 * House rule: using the "wrong" pips flips no Destiny Point. The table removed that cost.
 *
 * A character is a dark side Force user when the sheet's Mystic Alignment has given it the Dark Side
 * Alignment effect, or when the box in the dialog says so (remembered on the actor as
 * `flags.starwarsffg.forceSide`).
 *
 * The same strip offers the upgrades of the Force power rolled (or, on a combined check, of one the user picks):
 * activating one spends its pips, see helpers/force-powers.js. Those requests come through `request` / `process`
 * here too, so they wait for the same lock and count the same pips.
 *
 * What was used is recorded on the roll message (`flags.starwarsffg.forcePoints`), so a pip can never
 * be used twice. Strain and Conflict go through the GM bridge when the player does not own the actor,
 * and the record through the active GM when the player does not own the message.
 */
import ForcePowers from "./force-powers.js";
import ForceTalents from "./force-talents.js";
import PcAbilities from "./pc-abilities.js";
import PopoutEditor from "../popout-editor.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML, loc } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { powerKind } from "./force-effects.js";

const SOCKET = "system.starwarsffg";
const REQUEST_EVENT = "ffgForcePointsRequest";
const FEEDBACK_EVENT = "ffgForcePointsFeedback";
const FLAG = "forcePoints";
const SIDE_FLAG = "forceSide";
const STRIP = "ffg-force-strip";
const BUTTON = ".ffg-force-use";

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));

export default class ForcePoints {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableForcePoints");
  }

  static _locks = new Set();

  /* -------------------------------------------- */
  /*  State                                       */
  /* -------------------------------------------- */

  static roll(message) {
    return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object") ?? null;
  }

  /** @returns {{light: number, dark: number}} pips as rolled */
  static rolled(message) {
    const ffg = this.roll(message)?.ffg ?? {};
    return { light: n(ffg.light), dark: n(ffg.dark) };
  }

  /** @returns {{used: {light: number, dark: number}, history: object[]}} */
  static state(message) {
    const flag = message?.flags?.starwarsffg?.[FLAG] ?? {};
    const rolled = this.rolled(message);
    return {
      used: { light: Math.min(n(flag.used?.light), rolled.light), dark: Math.min(n(flag.used?.dark), rolled.dark) },
      history: Array.isArray(flag.history) ? flag.history.slice(-20) : [],
    };
  }

  static remaining(message) {
    const rolled = this.rolled(message);
    const { used } = this.state(message);
    // pips a target's Total Suppression or Calming Aura takes away
    return ForceTalents.calmed(message, { light: rolled.light - used.light, dark: rolled.dark - used.dark });
  }

  /** The actor that made the roll (an unlinked token's own actor). */
  static rollerActor(message) {
    const speaker = message?.speaker ?? {};
    if (speaker.token) {
      const scene = game.scenes.get(speaker.scene) ?? canvas?.scene;
      const token = scene?.tokens?.get(speaker.token);
      if (token?.actor) return token.actor;
    }
    return game.actors.get(speaker.actor) ?? null;
  }

  /** Whether an actor uses the Force at all: a Force rating of 1 or more. */
  static isForceUser(actor) {
    const pool = actor?.system?.stats?.forcePool ?? {};
    return Math.max(Number(pool.max) || 0, Number(pool.adjusted) || 0) > 0;
  }

  /** @returns {boolean} whether the actor is a dark side Force user */
  static isDarkSide(actor) {
    const stored = actor?.flags?.starwarsffg?.[SIDE_FLAG];
    if (stored === "dark") return true;
    if (stored === "light") return false;
    return !!actor?.effects?.some?.((effect) => !effect.disabled && effect.flags?.starwarsffg?.mysticAlignment === "dark");
  }

  /**
   * What using pips costs.
   * @returns {{strain: number, conflict: number}}
   */
  static cost(actor, light, dark, darkSide = this.isDarkSide(actor), free = false) {
    // Gadencian Training: one dark pip per encounter costs neither (helpers/pc-abilities.js)
    if (free) dark = Math.max(0, n(dark) - 1);
    return darkSide ? { strain: n(light), conflict: n(dark) } : { strain: n(dark), conflict: n(dark) };
  }

  static canUse(user, message) {
    if (!user || !message) return false;
    // a roll a Destiny Reroll replaced has none left
    if (message.flags?.starwarsffg?.destinyRerolledAs || !this._initiativeAllowed(message)) return false;
    if (user.isGM) return true;
    const actor = this.rollerActor(message);
    return !!actor?.testUserPermission?.(user, "OWNER");
  }

  /* -------------------------------------------- */
  /*  Chat card strip                             */
  /* -------------------------------------------- */

  /** An initiative roll has no Force points to use, except for a power made for it (Insight, Foresee). */
  static _initiativeAllowed(message) {
    if (!message.flags?.core?.initiativeRoll) return true;
    return ForcePowers.powers(this.rollerActor(message)).some((item) => ["insight", "foresee"].includes(powerKind(item.name)));
  }

  static bindChatMessage(message, html) {
    if (!this.enabled || message?.isContentVisible === false) return;
    if (!this._initiativeAllowed(message)) return;
    // Balance's Force dice in Recover Strain count their light side pips as strain, not Force points
    if (message.flags?.starwarsffg?.strainRecovery) return;
    const rolled = this.rolled(message);
    if (!rolled.light && !rolled.dark) return;
    const actor = this.rollerActor(message);
    if (!actor || !this.isForceUser(actor)) return;
    const content = html.find(".message-content")[0];
    if (!content || content.querySelector(`.${STRIP}`)) return;

    const { used } = this.state(message);
    const remaining = this.remaining(message);
    const badge = (code, total, left, side) =>
      total ? `<span class="ffg-spend-badge${left ? "" : " spent"}" data-tooltip="${loc(`SWFFG.ForcePoints.${side}`)}">${PopoutEditor.replaceDiceSymbols(code)}<b>${left}</b></span>` : "";
    const usedText = used.light || used.dark ? `<span class="ffg-force-used">${loc("SWFFG.ForcePoints.UsedSoFar", { light: used.light, dark: used.dark })}</span>` : "";
    const canUse = this.canUse(game.user, message) && (remaining.light || remaining.dark);

    const strip = document.createElement("div");
    strip.className = `ffg-spend-strip ${STRIP}`;
    strip.innerHTML = `
      <span class="ffg-spend-label">${loc("SWFFG.ForcePoints.Label")}</span>
      <span class="ffg-spend-badges">${badge("[LI]", rolled.light, remaining.light, "Light")}${badge("[DA]", rolled.dark, remaining.dark, "Dark")}</span>
      ${usedText}
      ${canUse ? `<button type="button" class="ffg-force-use"><i class="fa-solid fa-jedi"></i> ${loc("SWFFG.ForcePoints.Button")}</button>` : ""}`;
    content.append(strip);
    ForcePowers.decorate(strip, message, actor);
  }

  /** The strip's button, handled once for the page (a roll card's own listeners are unreliable). */
  static _onClick(event) {
    const strip = typeof event.target?.closest === "function" ? event.target.closest(`.${STRIP}`) : null;
    const message = strip ? game.messages?.get(strip.closest("[data-message-id]")?.dataset.messageId) : null;
    if (!message) return;
    if (event.target.closest(BUTTON)) ForcePoints.open(message);
    else if (!ForcePowers.onClick(event, message)) return;
    event.preventDefault();
    event.stopPropagation();
  }

  /* -------------------------------------------- */
  /*  Dialog                                      */
  /* -------------------------------------------- */

  static async open(message) {
    const actor = this.rollerActor(message);
    if (!actor || !this.canUse(game.user, message)) return;
    const remaining = this.remaining(message);
    if (!remaining.light && !remaining.dark) return;
    const darkSide = this.isDarkSide(actor);
    const icon = (code) => PopoutEditor.replaceDiceSymbols(code);
    const mayFree = remaining.dark > 0 && PcAbilities.freeDark(actor);

    const content = `
      <div class="ffg-force-dialog">
        <p>${loc("SWFFG.ForcePoints.Dialog.Intro", { name: actor.name })}</p>
        <div class="form-group"><label>${icon("[LI]")} ${loc("SWFFG.ForcePoints.Light")}</label>
          <input type="number" name="light" min="0" max="${remaining.light}" step="1" value="${darkSide ? 0 : remaining.light}" ${remaining.light ? "" : "disabled"} /></div>
        <div class="form-group"><label>${icon("[DA]")} ${loc("SWFFG.ForcePoints.Dark")}</label>
          <input type="number" name="dark" min="0" max="${remaining.dark}" step="1" value="${darkSide ? remaining.dark : 0}" ${remaining.dark ? "" : "disabled"} /></div>
        <div class="form-group"><label><input type="checkbox" name="darkSide" ${darkSide ? "checked" : ""} /> ${loc("SWFFG.ForcePoints.Dialog.DarkSide")}</label></div>
        ${mayFree ? `<div class="form-group"><label><input type="checkbox" name="free" /> ${loc("SWFFG.UniqueAbilities.FreeDark")}</label></div>` : ""}
        <p class="ffg-force-cost notes"></p>
      </div>`;

    const read = (element) => {
      const light = Math.min(n(element.querySelector("[name=light]")?.value), remaining.light);
      const dark = Math.min(n(element.querySelector("[name=dark]")?.value), remaining.dark);
      const dark_side = !!element.querySelector("[name=darkSide]")?.checked;
      return { light, dark, darkSide: dark_side, free: dark > 0 && !!element.querySelector("[name=free]")?.checked };
    };
    const paint = (element) => {
      const choice = read(element);
      const cost = this.cost(actor, choice.light, choice.dark, choice.darkSide, choice.free);
      const out = element.querySelector(".ffg-force-cost");
      if (out) out.textContent = game.i18n.format("SWFFG.ForcePoints.Dialog.Cost", { points: choice.light + choice.dark, strain: cost.strain, conflict: cost.conflict });
    };

    const answer = await DialogV2.wait({
      window: { title: game.i18n.localize("SWFFG.ForcePoints.Dialog.Title"), icon: "fa-solid fa-jedi" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 380 },
      content,
      render: (_event, dialog) => {
        const element = dialog.element;
        for (const input of element.querySelectorAll("input")) input.addEventListener("input", () => paint(element));
        paint(element);
      },
      buttons: [
        { action: "use", icon: "fa-solid fa-jedi", label: game.i18n.localize("SWFFG.ForcePoints.Dialog.Use"), default: true, callback: (_event, _button, dialog) => read(dialog.element) },
        { action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object" || (!answer.light && !answer.dark)) return;
    await this.request({ messageId: message.id, ...answer });
  }

  /* -------------------------------------------- */
  /*  Using pips                                  */
  /* -------------------------------------------- */

  static async request(payload) {
    const request = { ...payload, userId: game.user.id };
    const message = game.messages.get(payload.messageId);
    if (game.user.isGM || message?.isOwner || !game.users.activeGM) return this.process(request);
    game.socket.emit(SOCKET, { event: REQUEST_EVENT, request });
  }

  static _feedback(userId, text) {
    if (userId === game.user.id) ui.notifications.warn(text);
    else game.socket.emit(SOCKET, { event: FEEDBACK_EVENT, userId, text });
  }

  /** Charge the cost and record the use. Checked again here: it may have come over the socket. */
  static async process(request) {
    const user = game.users.get(request.userId);
    const message = game.messages.get(request.messageId);
    if (!user || !message) return;
    if (!this.canUse(user, message)) return this._feedback(user.id, game.i18n.localize("SWFFG.ForcePoints.Errors.NoPermission"));
    const actor = this.rollerActor(message);
    if (!actor) return;
    if (this._locks.has(message.id)) return;
    this._locks.add(message.id);
    try {
      if (request.activation || request.undo || request.note || request.applied || request.ended || request.choice) return await ForcePowers.process(request, message, actor, user);
      const remaining = this.remaining(message);
      const light = Math.min(n(request.light), remaining.light);
      const dark = Math.min(n(request.dark), remaining.dark);
      if (!light && !dark) return this._feedback(user.id, game.i18n.localize("SWFFG.ForcePoints.Errors.NothingLeft"));
      const darkSide = !!request.darkSide;
      const free = !!request.free && dark > 0 && PcAbilities.freeDark(actor);
      const cost = this.cost(actor, light, dark, darkSide, free);

      const deltas = [];
      const track = cost.strain ? strainTrack(actor, true) : null;
      if (track) deltas.push({ path: `system.stats.${track}.value`, delta: cost.strain });
      const hasConflict = actor.system?.conflict !== undefined;
      if (cost.conflict && hasConflict) deltas.push({ path: "system.conflict.value", delta: cost.conflict });
      // the side ticked in the dialog is remembered, so the next roll opens on it
      const sideChanged = this.isDarkSide(actor) !== darkSide;
      if (deltas.length) {
        const applied = await applyToTargetActor(actor, { type: "damage", deltas });
        if (!applied) return;
      }
      if (sideChanged && actor.isOwner) await actor.setFlag("starwarsffg", SIDE_FLAG, darkSide ? "dark" : "light");

      if (free) await PcAbilities.spendFreeDark(actor);

      const state = this.state(message);
      state.used.light += light;
      state.used.dark += dark;
      state.history.push({ user: user.id, light, dark, strain: cost.strain, conflict: cost.conflict, time: Date.now() });
      await message.update({ [`flags.starwarsffg.${FLAG}`]: state });
      await ForceTalents.constrain(message, actor, dark);

      const parts = [];
      if (free) parts.push(game.i18n.localize("SWFFG.UniqueAbilities.Done.FreeDark"));
      if (cost.strain) parts.push(game.i18n.format(track === "wounds" ? "SWFFG.ForcePoints.Card.Wounds" : "SWFFG.ForcePoints.Card.Strain", { count: cost.strain }));
      if (cost.conflict) parts.push(game.i18n.format(hasConflict ? "SWFFG.ForcePoints.Card.Conflict" : "SWFFG.ForcePoints.Card.NoConflict", { count: cost.conflict }));
      const icons = `${light ? `${PopoutEditor.replaceDiceSymbols("[LI]")}<b>${light}</b> ` : ""}${dark ? `${PopoutEditor.replaceDiceSymbols("[DA]")}<b>${dark}</b>` : ""}`;
      const data = {
        speaker: message.speaker,
        content: `<div class="ffg-spend-card">
          <div class="ffg-spend-card-title"><span class="ffg-spend-badge">${icons}</span> <strong>${loc("SWFFG.ForcePoints.Card.Title", { name: actor.name, points: light + dark })}</strong></div>
          <div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(parts.length ? parts.join(" ") : game.i18n.localize("SWFFG.ForcePoints.Card.Free"))}</div>
        </div>`,
      };
      const whisper = (message.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
      if (whisper.length) data.whisper = whisper;
      await ChatMessage.create(data);
    } catch (err) {
      console.error("Star Wars FFG | Using Force points failed", err);
      this._feedback(user.id, game.i18n.localize("SWFFG.ForcePoints.Errors.Failed"));
    } finally {
      this._locks.delete(message.id);
    }
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** Socket, and the page-wide button listener. Call once, at ready. */
  static register() {
    const listen = (doc) => {
      doc?.addEventListener("click", (event) => this._onClick(event), { capture: true });
      doc?.addEventListener("change", (event) => ForcePowers.onChange(event), { capture: true });
    };
    listen(document);
    Hooks.on("openDetachedWindow", (_id, win) => listen(win?.document));
    ForcePowers.register();
    game.socket.on(SOCKET, async (data) => {
      if (data?.event === REQUEST_EVENT) {
        if (game.users.activeGM?.isSelf) await this.process(data.request);
      } else if (data?.event === FEEDBACK_EVENT && data.userId === game.user.id) {
        ui.notifications.warn(data.text);
      }
    });
  }
}
