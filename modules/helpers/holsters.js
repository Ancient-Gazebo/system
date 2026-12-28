/**
 * Integrated Holsters (6.0.27): armour that holds weapons. "The character may holster up to two weapons of encumbrance 3
 * or lower in the armor. While holstered, these weapons do not count toward the character's encumbrance value."
 *
 *  - Which weapons are in them is picked by the player (the holster tag on the armour's row, or the button on the
 *    attachment) and kept on the ARMOUR, `flags.starwarsffg.holsters` `{weapon id: how many}`, so every suit remembers its own.
 *    Read it through `loadout`, never directly: picks whose weapon is gone, left behind, too heavy or over the number of
 *    holsters are kept but do nothing.
 *  - A picked weapon weighs nothing while the armour is worn and the weapon is not drawn (equipped). A drawn one counts again, and
 *    its holster stays its own. What Burly takes off a weapon counts for what fits, so all of this needs the actor's talents.
 *  - The attachment's own numbers (threshold +4, armour encumbrance +4) are not in the data sets. They are added here, unless
 *    the attachment has a modifier for them.
 *  - Installed options: one more holster each, a setback on others' checks to find the weapons (Talents panel, offered to the
 *    GM and the wearer's owner), and the Quick Draw talent (ItemRules.grantedTalents).
 *
 * Options and custom copies are read by their wording, since each data set names them differently ("Unique Mod 1").
 * Item and actor preparation use this file: keep its imports light.
 */
import { workingAttachments } from "./working-attachments.js";
import { escapeHTML } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import TalentAutomation from "./talent-automation.js";

const FLAG = "holsters";
const NAME = /\bintegrated holsters?\b/i;
const BASE = /\bholsters? (?:up to )?(\d+|one|two|three|four|five) weapons?(?:\(s\))? (?:up to|of) encumbrance (\d+)/i;
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const HOLSTERS = 2;
const LIMIT = 3;
/** What the attachment adds to the encumbrance threshold, and to the armour's own encumbrance. */
const BULK = 4;

const int = (value) => Math.trunc(Number(value)) || 0;
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Holsters.${key}`, data) : game.i18n.localize(`SWFFG.Holsters.${key}`));
const textOf = (part) => `${part?.name ?? ""} ${part?.system?.description ?? ""}`.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const activeMods = (attachment) => (attachment?.system?.itemmodifier ?? []).filter((mod) => mod?.system?.active);
const weightOf = (weapon) => Number(weapon?.system?.encumbrance?.adjusted ?? weapon?.system?.encumbrance?.value) || 0;
/** What a weapon weighs for whoever holds it, with Burly. */
const heldWeight = (weapon) => TalentAutomation.burly(weapon?.actor, weightOf(weapon));
const isDrawn = (weapon) => Boolean(weapon?.system?.equippable?.equipped);
const quantityOf = (weapon) => Math.max(0, int(weapon?.system?.quantity?.value));
const isWorn = (armour) => Boolean(armour?.system?.equippable?.equipped) && armour.system.equippable.carried !== false;
/** Not shut down by Ion or wrecked: what its modifiers would need to count. The holsters themselves hold either way. */
const isWorking = (armour) => !armour.flags?.starwarsffg?.ionDisabled && (armour.system?.status ?? "None") !== "Major";

/** Whether an attachment, or one of its installed options, already has a modifier of this kind. */
const hasRow = (attachment, mod) => [attachment, ...activeMods(attachment)].some((part) => Object.values(part?.system?.attributes ?? {}).some((row) => row?.mod === mod));

export default class Holsters {
  static isHolster(attachment) {
    return NAME.test(attachment?.name ?? "") || BASE.test(textOf(attachment));
  }

  /**
   * The holsters of an armour, with the installed options counted.
   * @returns {{count: number, limit: number, hidden: number, quickDraw: boolean, threshold: number, weight: number}}
   */
  static of(armour) {
    const out = { count: 0, limit: 0, hidden: 0, quickDraw: false, threshold: 0, weight: 0 };
    if (armour?.type !== "armour") return out;
    for (const attachment of workingAttachments(armour)) {
      if (!this.isHolster(attachment)) continue;
      const base = BASE.exec(textOf(attachment));
      out.count += base ? WORDS[base[1].toLowerCase()] ?? int(base[1]) : HOLSTERS;
      out.limit = Math.max(out.limit, base ? int(base[2]) : LIMIT);
      if (NAME.test(attachment.name ?? "")) {
        if (!hasRow(attachment, "EncumbranceMax")) out.threshold += BULK;
        if (!hasRow(attachment, "encumbrance")) out.weight += BULK;
      }
      for (const mod of activeMods(attachment)) {
        const text = textOf(mod);
        const rank = Math.max(1, int(mod.system.rank));
        // first: what hides the weapons may speak of holsters too
        if (/\b(?:perception|detect)\b/i.test(text)) out.hidden += rank;
        else if (/\bquick ?draw\b/i.test(text)) out.quickDraw = true;
        else if (/\bholsters?\b/i.test(text)) out.count += rank;
      }
    }
    return out;
  }

  /** Whether a weapon can be in a holster: carried, light enough, and not part of something else (a bayonet). */
  static fits(weapon, limit) {
    return this._candidate(weapon) && Boolean(weapon.system.equippable?.carried) && heldWeight(weapon) <= limit;
  }

  static _candidate(weapon) {
    return weapon?.type === "weapon" && quantityOf(weapon) > 0 && !weapon.flags?.starwarsffg?.builtIn;
  }

  /** @returns {{weapon: Item, count: number}[]} the weapons that have an armour's holsters, worn or not, drawn or not */
  static loadout(armour) {
    const picks = armour?.flags?.starwarsffg?.[FLAG];
    const items = armour?.actor?.items;
    if (!picks || typeof picks !== "object" || !items) return [];
    const { count, limit } = this.of(armour);
    const out = [];
    let room = count;
    for (const [id, picked] of Object.entries(picks)) {
      const weapon = items.get(id);
      const held = this.fits(weapon, limit) ? Math.min(room, int(picked), quantityOf(weapon)) : 0;
      if (held <= 0) continue;
      out.push({ weapon, count: held });
      room -= held;
    }
    return out;
  }

  static _worn(actor) {
    return [...(actor?.items ?? [])].filter((item) => item.type === "armour" && isWorn(item));
  }

  /** @returns {Map<string, number>} how many of each weapon are in the holsters of what an actor wears (none of a drawn one), by item id */
  static holstered(actor) {
    const out = new Map();
    if (!actor || actor.type === "vehicle") return out;
    for (const armour of this._worn(actor)) {
      for (const { weapon, count } of this.loadout(armour)) if (!isDrawn(weapon)) out.set(weapon.id, Math.min(quantityOf(weapon), (out.get(weapon.id) ?? 0) + count));
    }
    return out;
  }

  /** Take the holstered weapons off the carried total. Follows the actor's talents, which come after the total is added up. */
  static applyWeight(actor) {
    const stats = actor?.system?.stats;
    if (!Number.isFinite(stats?.encumbranceCarried)) return;
    let relief = 0;
    for (const [id, count] of this.holstered(actor)) relief += weightOf(actor.items.get(id)) * count;
    if (!relief) return;
    stats.encumbranceCarried -= relief;
    stats.encumbrance.value -= relief;
    stats.encumbranceHolstered = relief;
  }

  /** The encumbrance threshold's share, laid on after the Active Effects (ActorFFG#prepareDerivedData). */
  static applyThreshold(actor) {
    const encumbrance = actor?.system?.stats?.encumbrance;
    if (!encumbrance) return;
    for (const armour of this._worn(actor).filter(isWorking)) encumbrance.max = int(encumbrance.max) + this.of(armour).threshold;
  }

  /** The Quick Draw option, as ItemRules.grantedTalents' entries. */
  static grantedTalents(actor) {
    return this._worn(actor).filter((armour) => isWorking(armour) && this.of(armour).quickDraw).map((item) => ({ name: "Quick Draw", rank: 1, ranked: false, item }));
  }

  /** The Talents panel's tick box on a Perception check against somebody with weapons in hidden holsters. */
  static options({ actor, targets, skill, add }) {
    if (!/^perception$/i.test(String(skill ?? "").trim())) return;
    for (const token of targets ?? []) {
      // telling a player would find the weapons for them
      if (!token.actor || token.actor === actor || !(game.user.isGM || token.actor.isOwner)) continue;
      const hidden = this._worn(token.actor).filter((armour) => this.loadout(armour).some(({ weapon }) => !isDrawn(weapon))).reduce((sum, armour) => sum + this.of(armour).hidden, 0);
      if (!hidden) continue;
      add({
        key: `holsters-${token.id}`,
        talent: `${t("Title")} (${token.name})`,
        label: t("Search", { count: hidden }),
        tooltip: t("SearchHint"),
        quiet: true,
        apply: (pool) => {
          pool.setback = int(pool.setback) + hidden;
        },
      });
    }
  }

  /* -------------------------------------------- */
  /*  Picking the weapons                         */
  /* -------------------------------------------- */

  /** The window: every weapon, ticked (or counted, for a stack) when it has a holster. One left behind is picked up with it. */
  static async open(armour) {
    if (!armour?.isOwner || !armour.actor) return;
    const { count: capacity, limit } = this.of(armour);
    if (!capacity) return;
    const now = new Map(this.loadout(armour).map(({ weapon, count }) => [weapon.id, count]));
    const rows = armour.actor.items
      .filter((item) => this._candidate(item))
      .map((weapon) => ({ weapon, weight: heldWeight(weapon), stack: quantityOf(weapon), carried: Boolean(weapon.system.equippable?.carried), fits: heldWeight(weapon) <= limit, count: now.get(weapon.id) ?? 0 }))
      .sort((a, b) => Number(b.fits) - Number(a.fits) || Number(b.carried) - Number(a.carried) || a.weapon.name.localeCompare(b.weapon.name, game.i18n.lang));
    if (!rows.length) return ui.notifications.warn(t("NoWeapons", { name: armour.actor.name }));

    // an element, which DialogV2 does not sanitize; it copies the HTML out of it, so it is wired up once drawn
    const content = document.createElement("div");
    content.innerHTML = `<div class="ffg-ammo-loader ffg-holster-picker">
      <p class="hint">${escapeHTML(t("Hint", { count: capacity, limit }))}</p>
      ${isWorn(armour) ? "" : `<p class="hint"><strong>${escapeHTML(t("NotWorn"))}</strong></p>`}
      <div class="ffg-holster-rows">${rows.map(({ weapon, weight, stack, carried, fits, count }, index) => {
    const id = `ffg-holster-${armour.id}-${index}`;
    const input = stack > 1
      ? `<input id="${id}" type="number" min="0" max="${stack}" step="1" value="${count}" ${fits ? "" : "disabled"} />`
      : `<input id="${id}" type="checkbox" ${count ? "checked" : ""} ${fits ? "" : "disabled"} />`;
    const own = weightOf(weapon);
    const notes = [t(fits ? "Weight" : "TooHeavy", { weight }), own === weight ? "" : t("Burly", { weight: own }), carried ? "" : t(fits ? "PickUp" : "NotCarried"), count && isDrawn(weapon) ? t("Drawn") : ""];
    return `<div class="ffg-ammo-loader-row${fits ? "" : " ffg-holster-heavy"}">
          <img src="${escapeHTML(weapon.img)}" alt="" />
          <label for="${id}"><span>${escapeHTML(weapon.name)}${stack > 1 ? ` (${stack})` : ""}</span>
            <small>${escapeHTML(notes.filter(Boolean).join(". "))}</small></label>
          ${input}
        </div>`;
  }).join("")}</div>
      <div class="ffg-ammo-loader-total"></div></div>`;

    let inputs = [];
    const valueOf = (input, index) => (input.type === "checkbox" ? Number(input.checked) : Math.max(0, Math.min(int(input.value), rows[index].stack)));
    const wire = (dialog) => {
      const root = dialog.element.querySelector(".ffg-holster-picker");
      inputs = [...root.querySelectorAll("input")];
      const paint = () => {
        const used = inputs.reduce((sum, input, index) => sum + valueOf(input, index), 0);
        root.querySelector(".ffg-ammo-loader-total").textContent = t("Total", { count: used, capacity });
        // a full suit takes no more; what is in it can still be taken out
        for (const [index, input] of inputs.entries()) if (rows[index].fits) input.disabled = used >= capacity && !valueOf(input, index);
      };
      for (const [index, input] of inputs.entries()) {
        input.addEventListener("input", () => {
          const others = inputs.reduce((sum, other, at) => (at === index ? sum : sum + valueOf(other, at)), 0);
          if (input.type === "number" && input.value !== "") input.value = Math.min(valueOf(input, index), Math.max(0, capacity - others));
          paint();
        });
      }
      paint();
    };

    const answer = await DialogV2.wait({
      window: { title: t("Window", { armour: armour.name }), icon: "fa-solid fa-gun" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 420 },
      content,
      render: (_event, dialog) => wire(dialog),
      buttons: [
        {
          action: "save",
          icon: "fa-solid fa-check",
          label: t("Save"),
          default: true,
          callback: () => ({ picks: Object.fromEntries(inputs.map((input, index) => [rows[index].weapon.id, valueOf(input, index)]).filter(([, count]) => count > 0)) }),
        },
        { action: "cancel", icon: "fa-solid fa-xmark", label: game.i18n.localize("SWFFG.Cancel") },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object") return;
    // what is put in a holster is carried from now on
    const left = rows.filter(({ weapon, carried }) => !carried && answer.picks[weapon.id]).map(({ weapon }) => ({ _id: weapon.id, "system.equippable.carried": true }));
    if (left.length) await armour.actor.updateEmbeddedDocuments("Item", left);
    await this.set(armour, answer.picks);
  }

  /** Put weapons in an armour's holsters: `{weapon id: how many}`. Replaced whole, since a flag update merges. */
  static async set(armour, picks) {
    await armour.update({ flags: { starwarsffg: { [FLAG]: new foundry.data.operators.ForcedReplacement(picks) } } });
  }

  /* -------------------------------------------- */
  /*  Sheets                                      */
  /* -------------------------------------------- */

  /** The holster button on the attachment, in the sheet of an armour a character has. */
  static decorateHost(app, root) {
    const armour = app?.object ?? app?.document;
    if (armour?.type !== "armour" || !armour.actor || !armour.isOwner || ["vehicle", "homestead"].includes(armour.actor.type)) return;
    const working = workingAttachments(armour).map((attachment) => attachment._id);
    for (const row of root?.querySelectorAll?.('li.item[data-item-type="itemattachment"]') ?? []) {
      const attachment = armour.system.itemattachment?.[Number(row.dataset.itemIndex)];
      const controls = row.querySelector(".item-controls");
      if (!controls || !this.isHolster(attachment) || !working.includes(attachment._id)) continue;
      const button = document.createElement("a");
      button.className = "item-control ffg-holster-button";
      button.dataset.tooltip = t("Open");
      button.innerHTML = '<i class="fa-solid fa-gun"></i>';
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.open(armour);
      });
      controls.prepend(button);
    }
  }

  /** On the actor sheet: the armour's holsters under its name, and where a holstered weapon is under the weapon's. */
  static decorateActorSheet(app, root) {
    const actor = app?.actor;
    if (!actor || !root?.querySelectorAll || ["vehicle", "homestead"].includes(actor.type)) return;
    const inside = new Map();
    for (const armour of this._worn(actor)) for (const { weapon } of this.loadout(armour)) if (!inside.has(weapon.id)) inside.set(weapon.id, armour);
    for (const row of root.querySelectorAll("li.item[data-item-id]")) {
      const item = actor.items.get(row.dataset.itemId);
      const place = row.querySelector(":scope > .item-name");
      if (!item || !place || place.querySelector(".ffg-holster-tag")) continue;
      const tag = document.createElement("div");
      tag.className = "ffg-holster-tag";
      if (item.type === "armour") {
        const { count: capacity } = this.of(item);
        if (!capacity) continue;
        const loadout = this.loadout(item);
        const used = loadout.reduce((sum, { count }) => sum + count, 0);
        const names = loadout.map(({ weapon, count }) => (count > 1 ? `${weapon.name} x${count}` : weapon.name)).join(", ");
        const editable = item.isOwner && app.isEditable !== false;
        tag.dataset.tooltip = [names, isWorn(item) ? "" : t("NotWorn"), editable ? t("Open") : ""].filter(Boolean).map(escapeHTML).join("<br>");
        tag.innerHTML = `<${editable ? "a" : "span"}><i class="fa-solid fa-gun"></i> ${escapeHTML(t("Total", { count: used, capacity }))}</${editable ? "a" : "span"}>`;
        // the row opens its details on a click, which is not meant here
        for (const type of ["click", "mousedown"]) tag.addEventListener(type, (event) => event.stopPropagation());
        if (editable) tag.querySelector("a").addEventListener("click", () => this.open(item));
      } else if (inside.has(item.id)) {
        const armour = inside.get(item.id);
        const drawn = isDrawn(item);
        tag.dataset.tooltip = escapeHTML(t(drawn ? "TagDrawnHint" : "TagHint", { armour: armour.name }));
        tag.innerHTML = `<i class="fa-solid fa-gun"></i> ${escapeHTML(t(drawn ? "TagDrawn" : "Tag", { armour: armour.name }))}`;
      } else continue;
      place.append(tag);
      place.classList.add("ffg-has-ammo-tag");
    }
  }
}
