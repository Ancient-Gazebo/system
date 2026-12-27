/**
 * Built-in weapons (6.0.20): an attachment that carries a weapon of its own - an under-barrel grenade launcher, a
 * bayonet, a wrist blade - gives its holder that weapon, as an ordinary weapon item, so its roll, ammunition,
 * qualities and card work like any other's.
 *
 * What an attachment carries is `flags.starwarsffg.builtInWeapon` on it: a profile (config/ffg-built-in-weapons.js,
 * which also covers older copies by name), or `{item}`, the data of a weapon the GM dropped on the attachment's sheet,
 * which is how any weapon at all becomes an underbarrel one.
 *
 * The weapon item is flagged `flags.starwarsffg.builtIn` `{host, attachment}`. It is made when the attachment is fitted
 * (or the item arrives with it), is worn and put away with its host, weighs nothing, and goes when the attachment or
 * the host goes. It is the player's to rename and change: nothing rewrites it. Attachments fitted before 6.0.20 get
 * theirs from the crosshairs button on the host's sheet, which can also take over a weapon that was made by hand.
 *
 * The attachment's modifications for that weapon (Limited Ammo on a rocket rack) do not touch the host
 * (`workingAttachments` leaves them out); the installed ones sit on the weapon in one attachment entry, `OPTIONS_ID`.
 */
import { OPTIONS_ID, builtInProfile, isBuiltInOption } from "../config/ffg-built-in-weapons.js";
import { skillKeyIn } from "./skill-keys.js";
import ItemHelpers from "./item-helpers.js";
import ImprovisedWeapons from "./improvised-weapons.js";
import { canonicalQuality } from "./weapon-qualities.js";
import { escapeHTML } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";

const FLAG = "builtIn";
const PROFILE_FLAG = "builtInWeapon";
const HOSTS = ["weapon", "armour"];
/** What the options say by name, for copies imported before 6.0.20: those hold no modifier. */
const OPTION_MODIFIERS = {
  "remove setback +1": { modtype: "Roll Modifiers", mod: "Remove Setback", value: 1 },
  "damage +1": { modtype: "Weapon Stat", mod: "damage", value: 1 },
};
const MODULE_ID = "ffg-star-wars-enhancements";

const t = (key, data) => (data ? game.i18n.format(`SWFFG.BuiltInWeapon.${key}`, data) : game.i18n.localize(`SWFFG.BuiltInWeapon.${key}`));
const idOf = (attachment) => attachment?._id ?? attachment?.id ?? null;
const attachmentsOf = (item) => (Array.isArray(item?.system?.itemattachment) ? item.system.itemattachment.filter(Boolean) : []);

export default class BuiltInWeapons {
  static register() {
    Hooks.on("preUpdateItem", (item, changed, options) => {
      if (!HOSTS.includes(item.type) || !item.actor || !changed?.system?.itemattachment) return;
      options.ffgAttachmentsBefore = attachmentsOf(item).map(idOf);
    });
    Hooks.on("updateItem", (item, changed, options, userId) => {
      if (userId !== game.user.id || !HOSTS.includes(item.type) || !item.actor) return;
      const work = [];
      if (options.ffgAttachmentsBefore) work.push(() => this._onAttachments(item, new Set(options.ffgAttachmentsBefore)));
      if (changed?.system?.equippable) work.push(() => this._follow(item));
      for (const run of work) run().catch((err) => CONFIG.logger?.warn?.("Built-in weapons failed", err));
    });
    Hooks.on("createItem", (item, options, userId) => {
      if (userId !== game.user.id || !HOSTS.includes(item.type) || !item.actor) return;
      this._onAttachments(item, new Set()).catch((err) => CONFIG.logger?.warn?.("Built-in weapons failed", err));
    });
    Hooks.on("deleteItem", (item, options, userId) => {
      if (userId !== game.user.id || !HOSTS.includes(item.type) || !item.actor) return;
      const ids = this.weaponsOf(item).map((weapon) => weapon.id);
      if (ids.length) item.actor.deleteEmbeddedDocuments("Item", ids).catch((err) => CONFIG.logger?.warn?.("Built-in weapons failed", err));
    });
  }

  /** What weapon an attachment carries: `{name, skill, ...}`, `{item}` or null. */
  static profileOf(attachment) {
    if (attachment?._id === OPTIONS_ID) return null;
    const own = attachment?.flags?.starwarsffg?.[PROFILE_FLAG];
    if (own?.item || own?.skill) return own;
    // taken off by the GM on the attachment's sheet
    if (own?.none) return null;
    return builtInProfile(attachment?.name);
  }

  static linkOf(weapon) {
    return weapon?.flags?.starwarsffg?.[FLAG] ?? null;
  }

  /** The item a built-in weapon is part of. */
  static hostOf(weapon) {
    const link = this.linkOf(weapon);
    return link?.host ? weapon.actor?.items?.get(link.host) ?? null : null;
  }

  /** The built-in weapons of an item's attachments. */
  static weaponsOf(host) {
    return host?.actor?.items?.filter((item) => item.type === "weapon" && this.linkOf(item)?.host === host.id) ?? [];
  }

  static _weaponFor(host, attachment) {
    return this.weaponsOf(host).find((weapon) => this.linkOf(weapon).attachment === idOf(attachment)) ?? null;
  }

  /* -------------------------------------------- */
  /*  Keeping them in step                        */
  /* -------------------------------------------- */

  static async _onAttachments(host, before) {
    // a vehicle's or homestead's cargo gets none: there is nobody to use them
    if (["vehicle", "homestead"].includes(host.actor?.type)) return;
    // nor does a built-in weapon: it would give itself another, and that one the next
    if (this.linkOf(host)) return;
    const attachments = attachmentsOf(host);
    const now = new Set(attachments.map(idOf));
    const gone = this.weaponsOf(host).filter((weapon) => !now.has(this.linkOf(weapon).attachment)).map((weapon) => weapon.id);
    if (gone.length) await host.actor.deleteEmbeddedDocuments("Item", gone);
    for (const attachment of attachments) {
      const weapon = this._weaponFor(host, attachment);
      if (weapon) await this._syncOptions(weapon, attachment);
      else if (!before.has(idOf(attachment)) && this.profileOf(attachment)) await this.create(host, attachment);
    }
  }

  /** Worn, carried and put away with the item they are part of. */
  static async _follow(host) {
    const { equipped, carried } = host.system.equippable ?? {};
    const updates = this.weaponsOf(host)
      .filter((weapon) => weapon.system.equippable?.equipped !== equipped || weapon.system.equippable?.carried !== carried)
      .map((weapon) => ({ _id: weapon.id, "system.equippable": { equipped, carried } }));
    if (updates.length) await host.actor.updateEmbeddedDocuments("Item", updates);
  }

  /** The installed modifications that are the weapon's, as one attachment on it. */
  static _optionsEntry(attachment) {
    const installed = (attachment.system?.itemmodifier ?? []).filter((mod) => mod?.system?.active && isBuiltInOption(attachment, mod));
    if (!installed.length) return null;
    return {
      _id: OPTIONS_ID,
      name: attachment.name,
      type: "itemattachment",
      img: attachment.img,
      system: {
        description: "",
        type: "weapon",
        attributes: {},
        hardpoints: { value: 0 },
        price: { value: 0 },
        rarity: { value: 0 },
        itemmodifier: installed.map((mod, index) => {
          const copy = foundry.utils.deepClone(mod);
          const own = copy.flags?.starwarsffg?.forBuiltIn?.attributes;
          if (own) copy.system.attributes = own;
          const plain = OPTION_MODIFIERS[String(copy.name ?? "").trim().toLowerCase()];
          if (plain && !Object.keys(copy.system.attributes ?? {}).length) copy.system.attributes = { [`attrBuiltIn${index}`]: { ...plain } };
          // older imports marked an attachment's options as not listed, and an unlisted Limited Ammo does not count
          if (canonicalQuality(copy.name)) copy.system.showInQualities = true;
          return copy;
        }),
      },
    };
  }

  static async _syncOptions(weapon, attachment) {
    const list = foundry.utils.deepClone(weapon._source.system.itemattachment ?? []);
    const entry = this._optionsEntry(attachment);
    const old = list.find((other) => other?._id === OPTIONS_ID);
    const signature = (value) => JSON.stringify((value?.system?.itemmodifier ?? []).map((mod) => [mod._id, mod.name, mod.system?.rank, mod.system?.showInQualities !== false, Object.keys(mod.system?.attributes ?? {}).length]));
    if (signature(old) === signature(entry)) return;
    await weapon.update({ "system.itemattachment": [...list.filter((other) => other?._id !== OPTIONS_ID), ...(entry ? [entry] : [])] });
    await ItemHelpers.createMissingModifierEffects(weapon);
  }

  /* -------------------------------------------- */
  /*  Making one                                  */
  /* -------------------------------------------- */

  /** The weapon's item data. */
  static async itemData(host, attachment) {
    const profile = this.profileOf(attachment);
    if (!profile) return null;
    const { equipped = false, carried = true } = host?.system?.equippable ?? {};
    let data;
    if (profile.item) {
      data = foundry.utils.deepClone(profile.item);
      for (const field of ["_id", "folder", "sort", "ownership", "_stats"]) delete data[field];
    } else {
      const ranged = !profile.brawn;
      data = {
        name: profile.name ?? attachment.name,
        type: "weapon",
        img: attachment.img && !/mod-|item-bag|default/i.test(attachment.img) ? attachment.img : "systems/starwarsffg/images/defaults/items/weapon.png",
        system: {
          description: "",
          skill: { value: skillKeyIn(host?.actor?.system?.skills ?? CONFIG.FFG.skills, profile.skill), useBrawn: !ranged },
          characteristic: { value: ranged ? "" : "Brawn" },
          damage: { value: profile.damage ?? 0 },
          crit: { value: profile.crit ?? 0 },
          range: { value: profile.range ?? "Engaged" },
          itemmodifier: [],
          itemattachment: [],
        },
        flags: {},
      };
      for (const [name, rank] of profile.qualities ?? []) data.system.itemmodifier.push(await ImprovisedWeapons._qualityEntry(name, rank));
      if (profile.ammo?.length) data.flags[MODULE_ID] = { "special-ammo": { hasSpecialAmmo: true, types: [...profile.ammo] } };
    }
    const description = t("Description", { attachment: escapeHTML(attachment.name), host: escapeHTML(host?.name ?? "") });
    foundry.utils.mergeObject(data, {
      system: {
        description: `<p>${description}</p>${data.system.description ?? ""}`,
        // the attachment's weight is on the item it is fitted to
        encumbrance: { value: 0 },
        price: { value: 0 },
        rarity: { value: 0 },
        quantity: { value: 1 },
        equippable: { equipped, carried },
      },
      flags: { starwarsffg: { [FLAG]: { host: host?.id ?? null, attachment: idOf(attachment) } } },
    });
    const options = this._optionsEntry(attachment);
    if (options) data.system.itemattachment = [...(data.system.itemattachment ?? []), options];
    return data;
  }

  static async create(host, attachment) {
    const data = await this.itemData(host, attachment);
    if (!data) return null;
    const [weapon] = await host.actor.createEmbeddedDocuments("Item", [data]);
    if (weapon) ui.notifications.info(t("Made", { weapon: weapon.name, host: host.name }));
    return weapon;
  }

  /** The crosshairs button: open the weapon, or make one / take over one the player already made by hand. */
  static async open(host, attachment) {
    const weapon = this._weaponFor(host, attachment);
    if (weapon) return weapon.sheet.render(true);
    const spare = host.actor.items.filter((item) => item.type === "weapon" && item.id !== host.id && !this.linkOf(item)).sort((a, b) => a.name.localeCompare(b.name));
    let choice = "";
    if (spare.length) {
      const name = this.profileOf(attachment)?.name ?? attachment.name;
      const answer = await DialogV2.wait({
        window: { title: attachment.name },
        content: `<p>${t("Ask", { attachment: escapeHTML(attachment.name), host: escapeHTML(host.name) })}</p>
          <select name="weapon"><option value="">${escapeHTML(t("New", { name }))}</option>${spare.map((item) => `<option value="${item.id}">${escapeHTML(item.name)}</option>`).join("")}</select>`,
        buttons: [
          { action: "ok", label: t("Add"), icon: "fa-solid fa-crosshairs", default: true, callback: (event, button) => ({ id: button.form.elements.weapon.value }) },
          { action: "cancel", label: game.i18n.localize("Cancel"), icon: "fa-solid fa-xmark" },
        ],
        rejectClose: false,
      });
      if (!answer || typeof answer !== "object") return null;
      choice = answer.id;
    }
    if (!choice) return this.create(host, attachment);
    const taken = host.actor.items.get(choice);
    await taken.update({
      "system.encumbrance.value": 0,
      flags: { starwarsffg: { [FLAG]: { host: host.id, attachment: idOf(attachment) } } },
    });
    await this._syncOptions(taken, attachment);
    await this._follow(host);
    return taken;
  }

  /* -------------------------------------------- */
  /*  Sheets                                      */
  /* -------------------------------------------- */

  /** The crosshairs button on the attachments of a weapon or armour a character has. */
  static decorateHost(app, root) {
    const host = app?.object ?? app?.document;
    if (!host?.actor || !HOSTS.includes(host.type) || !host.isOwner || this.linkOf(host) || ["vehicle", "homestead"].includes(host.actor.type)) return;
    for (const row of root?.querySelectorAll?.('li.item[data-item-type="itemattachment"]') ?? []) {
      const attachment = attachmentsOf(host)[Number(row.dataset.itemIndex)];
      const controls = row.querySelector(".item-controls");
      if (!controls || !attachment || !this.profileOf(attachment)) continue;
      const has = this._weaponFor(host, attachment);
      const button = document.createElement("a");
      button.className = `item-control ffg-built-in-button${has ? " ffg-built-in-on" : ""}`;
      button.dataset.tooltip = has ? t("OpenHint", { weapon: has.name }) : t("AddHint");
      button.innerHTML = '<i class="fa-solid fa-crosshairs"></i>';
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.open(host, attachment);
      });
      controls.prepend(button);
    }
  }

  /** The Built-In Weapon box on an attachment's own sheet: drop any weapon on it. */
  static decorateAttachment(app, root) {
    const item = app?.object ?? app?.document;
    if (item?.type !== "itemattachment") return;
    const tab = root?.querySelector?.('.tab[data-tab="configuration"]');
    if (!tab || tab.querySelector(".ffg-built-in-box")) return;
    const profile = this.profileOf(item);
    const editable = app.isEditable !== false && Boolean(item.id) && item.isOwner;
    const box = document.createElement("div");
    box.className = "ffg-built-in-box";
    const name = profile ? profile.item?.name ?? profile.name ?? item.name : null;
    box.innerHTML = `<div class="ffg-built-in-title"><i class="fa-solid fa-crosshairs"></i> ${escapeHTML(t("Title"))}</div>
      <div class="ffg-built-in-weapon">${name ? escapeHTML(name) : `<em>${escapeHTML(t("None"))}</em>`}
        ${profile && editable ? `<a class="ffg-built-in-remove" data-tooltip="${escapeHTML(t("Remove"))}"><i class="fa-solid fa-xmark"></i></a>` : ""}</div>
      <div class="ffg-built-in-hint">${escapeHTML(t("Hint"))}</div>`;
    box.querySelector(".ffg-built-in-remove")?.addEventListener("click", () => this.setProfile(item, { none: true }));
    if (editable) {
      box.addEventListener("dragover", (event) => event.preventDefault());
      box.addEventListener("drop", (event) => {
        const weapon = this._dropped(event);
        if (!weapon) return;
        event.preventDefault();
        event.stopPropagation();
        weapon.then((source) => source && this.takeWeapon(item, source));
      });
    }
    tab.append(box);
  }

  static _dropped(event) {
    try {
      const data = JSON.parse(event.dataTransfer.getData("text/plain"));
      return data?.type === "Item" ? fromUuid(data.uuid) : null;
    } catch (err) {
      return null;
    }
  }

  /** Make a weapon what an attachment carries. */
  static async takeWeapon(attachment, source) {
    if (source?.type !== "weapon") return ui.notifications.warn(t("OnlyWeapons"));
    const data = source.toObject();
    for (const field of ["_id", "folder", "sort", "ownership", "_stats", "effects"]) delete data[field];
    if (data.flags?.starwarsffg) delete data.flags.starwarsffg[FLAG];
    await this.setProfile(attachment, { item: data });
    ui.notifications.info(t("Set", { weapon: source.name, attachment: attachment.name }));
  }

  /** Replaced whole: a flag update merges, and a profile left under a weapon's data would be read first. */
  static async setProfile(attachment, profile) {
    await attachment.update({ flags: { starwarsffg: { [PROFILE_FLAG]: new foundry.data.operators.ForcedReplacement(profile) } } });
  }

  /** On the actor sheet: a built-in weapon stands under its host, tagged with the host's name. */
  static decorateActorSheet(app, root) {
    const actor = app?.actor;
    if (!actor || !root?.querySelectorAll) return;
    for (const row of root.querySelectorAll("li.item[data-item-id]")) {
      const weapon = actor.items.get(row.dataset.itemId);
      if (!this.linkOf(weapon)) continue;
      const host = this.hostOf(weapon);
      const place = row.querySelector(":scope > .item-name");
      if (!host || !place || place.querySelector(".ffg-built-in-tag")) continue;
      const tag = document.createElement("div");
      tag.className = "ffg-built-in-tag";
      tag.dataset.tooltip = t("TagHint", { host: host.name });
      tag.innerHTML = `<i class="fa-solid fa-link"></i> ${escapeHTML(host.name)}`;
      place.append(tag);
      place.classList.add("ffg-has-ammo-tag");
      const hostRow = row.parentElement?.querySelector(`:scope > li.item[data-item-id="${host.id}"]`);
      if (hostRow && hostRow !== row) hostRow.after(row);
    }
  }
}
