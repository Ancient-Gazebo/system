/**
 * House rules for the Sunder quality. Table tool, setting `enableSunderRules`.
 *
 *   - A vehicle cannot be Sundered unless the attack damages it: the option on Spend Results waits until the
 *     attack's figures get past its Armour, or Apply Damage has put damage on it (Destiny Point damage).
 *   - A player character or nemesis may suffer strain to keep the item whole: 1 the first time in an encounter,
 *     one more each time after. Their item is not damaged when Sunder is bought; a card asks, with a button each
 *     way, and the owner or the GM answers it.
 *
 * What was resisted is counted on the actor, `flags.starwarsffg.sunderResist` `{period, count}`, stamped with the
 * encounter like limited talents (helpers/talent-uses.js), so nothing has to be cleared. The card carries
 * `flags.starwarsffg.sunder` `{actorUuid, itemId, resolved}`. The active GM carries an answer out (a query from
 * players), so two clicks at once cannot both count.
 *
 * Which item is hit is helpers/item-damage.js; the option itself is helpers/weapon-qualities.js.
 */
import ItemDamage from "./item-damage.js";
import TalentUses from "./talent-uses.js";
import { resolveHitDamage, scaleProfile } from "./apply-damage.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";

const SETTING = "enableSunderRules";
const CARD_FLAG = "sunder";
const COUNT_FLAG = "sunderResist";
const DAMAGED_FLAG = "vehicleDamaged";
const QUERY = "starwarsffg.sunderAnswer";
const ACTIONS = ["resist", "take"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.Sunder.${key}`, data) : game.i18n.localize(`SWFFG.Sunder.${key}`));
/** A uuid as a flag key: no dots, which would nest. */
const uuidKey = (actor) => String(actor?.uuid ?? "").replaceAll(".", "-");

export default class Sunder {
  /** Message ids being answered on this client (the GM's). */
  static _answering = new Set();

  static get enabled() {
    try {
      return game.settings.get("starwarsffg", SETTING);
    } catch (err) {
      return false;
    }
  }

  /* -------------------------------------------- */
  /*  Vehicles                                    */
  /* -------------------------------------------- */

  /**
   * Why this attack cannot Sunder the target, or null when it can.
   * @param {ChatMessage} message
   * @param {?Actor} actor    the target
   * @param {?object} context  WeaponQualities.attackContext of the weapon with Sunder
   */
  static blocked(message, actor, context) {
    if (!this.enabled || actor?.type !== "vehicle" || !context) return null;
    if (message.flags?.starwarsffg?.[DAMAGED_FLAG]?.[uuidKey(actor)]) return null;
    const profile = scaleProfile(context.item, true);
    const down = Math.max(0, parseInt(message.flags?.starwarsffg?.spend?.damageDown, 10) || 0);
    const damage = Math.max(0, context.baseDamage + context.damageSuccesses - down);
    const armour = Number(actor.system?.stats?.armour?.value) || 0;
    if (resolveHitDamage(damage, armour, profile.autoPierce, profile).applied > 0) return null;
    return t("Errors.VehicleUndamaged", { name: actor.name });
  }

  /** Apply Damage got damage through to a vehicle. */
  static async recordVehicleDamage(message, actor) {
    if (!this.enabled || actor?.type !== "vehicle" || !message?.canUserModify?.(game.user, "update")) return;
    await message.update({ [`flags.starwarsffg.${DAMAGED_FLAG}.${uuidKey(actor)}`]: true });
  }

  /* -------------------------------------------- */
  /*  Sunder bought                               */
  /* -------------------------------------------- */

  /** Player characters and nemeses may resist, on strain (or wounds, for one whose strain track is off). */
  static mayResist(actor) {
    return this.enabled && ["character", "nemesis"].includes(actor?.type) && Boolean(strainTrack(actor, true));
  }

  static _count(actor) {
    const record = actor?.flags?.starwarsffg?.[COUNT_FLAG];
    return record?.period === TalentUses.period("encounter") ? Math.max(0, Math.trunc(Number(record.count)) || 0) : 0;
  }

  /** The strain resisting costs the actor now. */
  static cost(actor) {
    return 1 + this._count(actor);
  }

  /**
   * One activation of Sunder on a target.
   * @returns {Promise<{summary: ?string}>}  what Spend Results says
   */
  static async strike(message, target, context) {
    const actor = target?.actor;
    if (!actor) return { summary: null };
    const blocked = this.blocked(message, actor, context);
    if (blocked) throw new Error(blocked);
    // Sunder (Improved), the attacker's talent: each activation damages two steps
    const steps = TalentAutomation.enabled && talentRanks(TalentAutomation.attacker(message), "Sunder (Improved)") > 0 ? 2 : 1;
    if (!this.mayResist(actor)) return ItemDamage.fromSpend(message, "target", target, null, steps);

    const item = await ItemDamage.pickSunder(actor);
    if (!item) return { summary: game.i18n.localize("SWFFG.ItemDamage.NoItem") };
    await this._ask(message, actor, item, { name: target.name, weapon: context?.name ?? "", steps });
    return { summary: t("Waiting", { name: target.name, item: item.name }) };
  }

  /** The card asking whether the item is saved. A styled div title: Chat Portrait takes an <h3> over. */
  static async _ask(message, actor, item, { name, weapon, steps = 1 }) {
    const button = (action, icon, label) => `<button type="button" class="ffg-sunder-action" data-sunder-action="${action}"><i class="${icon}"></i> <span>${escapeHTML(label)}</span></button>`;
    const data = {
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card ffg-sunder-card">
        <div class="ffg-spend-card-title"><i class="fa-solid fa-hammer"></i> <strong>${escapeHTML(t("Card.Title", { weapon }))}</strong></div>
        <div class="ffg-spend-card-desc">${escapeHTML(t(steps > 1 ? "Card.AskTwo" : "Card.Ask", { name, item: item.name }))}</div>
        <div class="ffg-chat-actions">${button("resist", "fa-solid fa-shield-halved", this._resistLabel(actor))}${button("take", "fa-solid fa-hammer", t("Card.Take"))}</div>
      </div>`,
      flags: { starwarsffg: { [CARD_FLAG]: { actorUuid: actor.uuid, itemId: item.id, resolved: null, ...(steps > 1 ? { steps } : {}) } } },
    };
    // as private as the attack was, but whoever has to answer sees it
    const whisper = (message.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = [...new Set([...whisper, ...game.users.filter((user) => user.isGM || actor.testUserPermission(user, "OWNER")).map((user) => user.id)])];
    await ChatMessage.create(data);
  }

  static _resistLabel(actor) {
    return t(strainTrack(actor, true) === "wounds" ? "Card.ResistWounds" : "Card.Resist", { count: this.cost(actor) });
  }

  /* -------------------------------------------- */
  /*  The card's buttons                          */
  /* -------------------------------------------- */

  static _actorOf(message) {
    const uuid = message?.flags?.starwarsffg?.[CARD_FLAG]?.actorUuid;
    if (!uuid) return null;
    try {
      return fromUuidSync(uuid);
    } catch (err) {
      return null;
    }
  }

  /** Keep the buttons for those who may answer, with the price as it is now. Called from the chat render hook. */
  static bindChatMessage(message, html) {
    const flag = message?.flags?.starwarsffg?.[CARD_FLAG];
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!flag || !root) return;
    const actor = this._actorOf(message);
    const mine = !flag.resolved && actor && (game.user.isGM || actor.isOwner);
    for (const button of root.querySelectorAll(".ffg-sunder-action")) {
      if (!mine) button.remove();
      else if (button.dataset.sunderAction === "resist") button.querySelector("span").textContent = this._resistLabel(actor);
    }
  }

  /** Another card was answered: the price on the ones still open went up. */
  static _refreshLabels() {
    for (const button of document.querySelectorAll('.ffg-sunder-action[data-sunder-action="resist"]')) {
      const actor = this._actorOf(game.messages.get(button.closest("[data-message-id]")?.dataset.messageId));
      const label = button.querySelector("span");
      if (actor && label) label.textContent = this._resistLabel(actor);
    }
  }

  static async answer(message, action) {
    if (game.user.isGM) return this._resolve(message, action);
    const gm = game.users.activeGM;
    if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return gm.query(QUERY, { messageId: message.id, action }, { timeout: 15000 });
  }

  /** Carry an answer out. GM only. */
  static async _resolve(message, action) {
    const flag = message?.flags?.starwarsffg?.[CARD_FLAG];
    if (!flag || flag.resolved || !ACTIONS.includes(action) || this._answering.has(message.id)) return false;
    this._answering.add(message.id);
    try {
      const actor = await fromUuid(flag.actorUuid);
      if (!actor) throw new Error(game.i18n.localize("SWFFG.ApplyDamage.TargetGone"));
      const item = actor.items.get(flag.itemId);
      if (!item) {
        await message.update({ [`flags.starwarsffg.${CARD_FLAG}.resolved`]: "gone" });
        throw new Error(t("Errors.ItemGone"));
      }
      if (action === "resist") {
        const cost = this.cost(actor);
        const track = strainTrack(actor, true);
        await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: cost });
        await actor.update({ [`flags.starwarsffg.${COUNT_FLAG}`]: { period: TalentUses.period("encounter"), count: cost } });
        await message.update({ [`flags.starwarsffg.${CARD_FLAG}.resolved`]: action });
        await this._say(message, actor, t(track === "wounds" ? "Card.ResistedWounds" : "Card.Resisted", { name: actor.name, item: item.name, count: cost, next: cost + 1 }));
      } else {
        await message.update({ [`flags.starwarsffg.${CARD_FLAG}.resolved`]: action });
        // posts its own card, with what the item's own rules add
        await ItemDamage.damage(item, Math.max(1, Math.trunc(Number(message.flags.starwarsffg[CARD_FLAG].steps)) || 1));
      }
      return true;
    } finally {
      this._answering.delete(message.id);
    }
  }

  static async _say(message, actor, line) {
    const data = {
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-shield-halved"></i> ${escapeHTML(line)}</div></div>`,
    };
    const whisper = (message.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = whisper;
    await ChatMessage.create(data);
  }

  /** The query players answer through and the page-wide button listener. Call once at ready. */
  static register() {
    if (!this.enabled) return;
    CONFIG.queries ??= {};
    CONFIG.queries[QUERY] = async ({ messageId, action } = {}, { user } = {}) => {
      const message = game.messages.get(messageId);
      const uuid = message?.flags?.starwarsffg?.[CARD_FLAG]?.actorUuid;
      const actor = uuid ? await fromUuid(uuid) : null;
      if (!actor || !user || !actor.testUserPermission?.(user, "OWNER")) throw new Error("Not allowed");
      return this._resolve(message, action);
    };
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-sunder-action") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this.answer(message, button.dataset.sunderAction)
        .catch((err) => {
          console.error("Star Wars FFG | Sunder answer failed", err);
          ui.notifications.warn(err?.message || t("Errors.Failed"));
        })
        .finally(() => {
          button.disabled = false;
        });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
    Hooks.on("updateChatMessage", (_message, changes) => {
      if (foundry.utils.hasProperty(changes, `flags.starwarsffg.${CARD_FLAG}`)) this._refreshLabels();
    });
  }
}
