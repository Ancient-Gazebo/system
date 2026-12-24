/**
 * Using a talent where it is read: from the character sheet, or from the card it was sent to chat as.
 *
 * What a use does is decided elsewhere: the automated talents are the Character Pilot's Talent Actions
 * (helpers/talent-actions.js), and a talent that is only limited ("once per session") is marked by
 * helpers/talent-uses.js. This file finds what belongs to a name and puts the buttons on:
 *
 *   sheet   a bolt on the rows of automated talents and abilities (in place of the star of a limited one),
 *           and Use Talent in the row's context menu
 *   chat    a Use button on the card, for whoever owns the character (`flags.starwarsffg.talentCard`)
 */
import CharacterPilot from "../apps/character-pilot.js";
import TalentActions from "./talent-actions.js";
import TalentUses from "./talent-uses.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML, loc } from "./html.js";

const FLAG = "talentCard";
const BUTTON = "ffg-talent-card-use";

const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentCards.${key}`, data) : game.i18n.localize(`SWFFG.TalentCards.${key}`));
/** Names compare without accents, case or punctuation (Swing 'Em Right 'Round). */
const normalize = (name) => String(name ?? "").normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");

export default class TalentCards {
  /**
   * The automated entries of a talent or ability. One talent may have several, told apart by a tail in brackets
   * ("Hunter (Undetected)"); "(Improved)" and "(Supreme)" are talents of their own.
   * @param {Actor} actor
   * @param {string} name
   * @param {object[]} [entries]
   */
  static entriesFor(actor, name, entries = TalentActions.entries(actor)) {
    const wanted = normalize(name);
    if (!wanted) return [];
    return entries.filter((entry) => {
      if (String(entry.key).startsWith("sig-")) return false;
      const talent = String(entry.talent ?? "");
      if (normalize(talent) === wanted) return true;
      const tail = /^(.*\S)\s*\(([^()]*)\)$/.exec(talent);
      return !!tail && !/^(improved|supreme)$/i.test(tail[2]) && normalize(tail[1]) === wanted;
    });
  }

  static _limited(actor, name) {
    return TalentUses.enabled ? TalentUses.limited(actor).find((entry) => normalize(entry.name) === normalize(name)) ?? null : null;
  }

  /** Whether there is anything to use a talent for. */
  static usable(actor, name) {
    if (!actor?.isOwner || !name) return false;
    try {
      return this.entriesFor(actor, name).length > 0 || !!this._limited(actor, name);
    } catch (err) {
      CONFIG.logger?.warn?.("Talent cards: could not look a talent up", err);
      return false;
    }
  }

  /**
   * Use a talent: run its automation, or mark a limited one used.
   * @param {Actor} actor
   * @param {string} name
   */
  static async use(actor, name) {
    if (!actor?.isOwner) return;
    const entries = this.entriesFor(actor, name);
    if (!entries.length) {
      if (this._limited(actor, name)) return TalentUses.use(actor, this._limited(actor, name).name);
      return ui.notifications.warn(t("NotNow", { talent: name, name: actor.name }));
    }
    let entry = entries[0];
    if (entries.length > 1) {
      const picked = await DialogV2.wait({
        window: { title: name },
        content: `<p>${loc("SWFFG.TalentCards.Which", { talent: name })}</p>`,
        classes: ["dialog", "starwarsffg"],
        buttons: entries.map((candidate, index) => ({ action: candidate.key, label: candidate.label, icon: candidate.icon, default: index === 0 })),
        rejectClose: false,
      });
      entry = entries.find((candidate) => candidate.key === picked);
      if (!entry) return;
    }
    return CharacterPilot.runTalent(actor, entry.key);
  }

  static _run(actor, name) {
    return this.use(actor, name).catch((err) => {
      console.error("Star Wars FFG | Using a talent failed", err);
      ui.notifications.error(err?.message || game.i18n.localize("SWFFG.Pilot.Errors.Failed"));
    });
  }

  /* -------------------------------------------- */
  /*  Chat                                        */
  /* -------------------------------------------- */

  /** The flags for the chat card of an item, `{}` when it is nothing that can be used. */
  static flags(actor, item) {
    if (!["talent", "ability"].includes(item?.type) || !this.usable(actor, item.name)) return {};
    return { starwarsffg: { [FLAG]: { actorUuid: actor.uuid, name: item.name } } };
  }

  static bindChatMessage(message, html) {
    const card = message.flags?.starwarsffg?.[FLAG];
    if (!card) return;
    const content = html.find(".message-content")[0];
    if (!content || content.querySelector(`.${BUTTON}`)) return;
    let actor = null;
    try {
      actor = fromUuidSync(card.actorUuid);
    } catch (err) {
      return;
    }
    if (!actor?.isOwner) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = BUTTON;
    button.innerHTML = `<i class="fa-solid fa-bolt"></i> ${escapeHTML(t("Use", { talent: card.name }))}`;
    content.append(button);
  }

  /* -------------------------------------------- */
  /*  Sheet                                       */
  /* -------------------------------------------- */

  static _rowName(actor, row) {
    return row.dataset.itemName || actor.items.get(row.dataset.itemId)?.name || "";
  }

  static contextItem(actor) {
    return {
      label: game.i18n.localize("SWFFG.TalentCards.Menu"),
      icon: '<i class="fa-solid fa-bolt"></i>',
      visible: (el) => el.matches(".talent-list li, .ability-items li") && this.usable(actor, this._rowName(actor, el)),
      onClick: (_event, el) => this._run(actor, this._rowName(actor, el)),
    };
  }

  static decorateSheet(app, element) {
    const actor = app?.document;
    if (!(actor instanceof Actor) || !actor.isOwner) return;
    const root = element instanceof HTMLElement ? element : element?.[0] ?? app.element;
    const rows = root?.querySelectorAll(".talent-list li.item, .ability-items li.item") ?? [];
    if (!rows.length) return;
    const all = TalentActions.entries(actor);
    for (const old of root.querySelectorAll(".ffg-talent-run")) old.remove();
    if (!all.length) return;
    for (const row of rows) {
      const controls = row.querySelector(".item-controls");
      const name = this._rowName(actor, row);
      const entries = controls ? this.entriesFor(actor, name, all) : [];
      if (!entries.length) continue;
      const used = entries.every((entry) => entry.used);
      controls.querySelector(".ffg-talent-use")?.remove();
      const button = document.createElement("a");
      button.className = `item-control ffg-talent-run${used ? " used" : ""}`;
      button.dataset.tooltip = entries.length === 1 && entries[0].tooltip ? entries[0].tooltip : t("Use", { talent: name });
      button.innerHTML = `<i class="fa-solid ${used ? "fa-hourglass-end" : "fa-bolt"}"></i>`;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this._run(actor, name);
      });
      controls.prepend(button);
    }
  }

  /** Call once, at ready, after TalentUses: its stars are on the rows by then. */
  static register() {
    const decorate = (app, element) => {
      try {
        this.decorateSheet(app, element);
      } catch (err) {
        CONFIG.logger?.warn?.("Talent cards: could not decorate a sheet", err);
      }
    };
    Hooks.on("renderActorSheetFFG", decorate);
    Hooks.on("ffgTalentUsesChanged", () => {
      for (const app of foundry.applications.instances.values()) {
        if (app.document instanceof Actor && app.rendered) decorate(app, app.element);
      }
    });
    const listen = (target) => target?.addEventListener("click", (event) => this._onClick(event), true);
    listen(document);
    Hooks.on("openDetachedWindow", (_id, win) => listen(win.document));
  }

  static _onClick(event) {
    const button = event.target.closest?.(`.${BUTTON}`);
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const card = game.messages.get(button.closest("[data-message-id]")?.dataset.messageId)?.flags?.starwarsffg?.[FLAG];
    const actor = card ? fromUuidSync(card.actorUuid) : null;
    if (!actor) return;
    button.disabled = true;
    this._run(actor, card.name).finally(() => (button.disabled = false));
  }
}
