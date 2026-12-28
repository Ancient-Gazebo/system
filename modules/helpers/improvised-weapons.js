/**
 * Improvised weapons (table tool), Table 6-5: Improvised Weapons.
 *
 * The weapon list on an actor sheet gets a button that adds one of the table's three templates:
 *
 *   Small   +1 damage, Crit 5, Engaged, encumbrance 1                  (bottle, fist-sized rock)
 *   Medium  +2 damage, Crit 5, Engaged, encumbrance 3, Cumbersome 2    (two-handed rock, chair)
 *   Large   +3 damage, Crit 5, Engaged, encumbrance 4, Cumbersome 4    (shovel, table, crate)
 *
 * Each is an ordinary Melee weapon that adds Brawn to its damage, flagged
 * `flags.starwarsffg.improvised = {size}`. What the rules add on top of that is handled here:
 *
 *  - one automatic threat on every check made with it (DiceHelpers.assemblePool), like Inferior;
 *  - a despair, or two threat left after cancelling, breaks it (RollBuilderFFG, after the roll). A
 *    broken weapon is flagged `improvised.broken`, cannot be rolled (DiceHelpers.getWeaponStatus) or
 *    picked as a second weapon, and its sheet row is marked; the mark discards or repairs it.
 *  - Cumbersome is a real quality on the item, so WeaponQualities works it out against Brawn.
 *
 * The Pit Fighter talents about improvised weapons:
 *
 *  - Creative Killer: the Critical rating of improvised weapons -2, to 1 at least (prepared stat).
 *  - Creative Killer (Improved): +2 base damage (prepared stat), and no automatic threat. The weapon
 *    no longer breaks on its own: Spend Results offers the GM to break it for 2 threat or a despair.
 *  - Anything Can Kill: the add dialog can make an Average Survival check instead. The check's card
 *    gets a Fashion Weapon button (following a Destiny Reroll), which builds the weapon with Disorient 3,
 *    Ensnare 2 or Vicious 2, one more quality per 3 advantage, and Crit -1 per triumph spent.
 *  - Anything Can Kill (Improved): a roll dialog tick box adds a proficiency die; the weapon is
 *    destroyed (broken) once the check is made.
 *  - Killer Instincts: Pierce equal to Survival ranks on improvised and unarmed (Brawl) attacks, laid
 *    over the attack like an Attack Boost so the card, Apply Damage and Blast read it. A two-weapon
 *    attack's second weapon gets it as well, as boosts kept on the pair (helpers/two-weapon.js).
 *
 * The talent effects also count for a weapon whose name says "(Improvised)" (the dataset's Entrenching
 * Tool (Improvised)); the automatic threat and breaking only for the templates, as such a weapon has
 * rules of its own (Inferior, or it does not break).
 *
 * Only light imports here: ActorFFG prepares data through this file. Everything else is loaded when used.
 */
import { escapeHTML, loc } from "./html.js";
import { skillKeyIn } from "./skill-keys.js";
import CheckOutcome from "../dice/check-outcome.js";

const ENABLE_SETTING = "enableImprovisedWeapons";
/** On the weapon: `{size, broken?: {reason, messageId, time}, anythingCanKill?: {...}}`. */
const FLAG = "improvised";
/** On an Anything Can Kill check's message: what to fashion, and `built` once it is on the sheet. */
const MESSAGE_FLAG = "anythingCanKill";

export const SIZES = {
  small: { damage: 1, crit: 5, encumbrance: 1, cumbersome: 0, img: "icons/consumables/drinks/bottle-modern-capped.webp" },
  medium: { damage: 2, crit: 5, encumbrance: 3, cumbersome: 2, img: "icons/commodities/stone/rock-chunk-grey.webp" },
  large: { damage: 3, crit: 5, encumbrance: 4, cumbersome: 4, img: "icons/containers/boxes/crate-heavy-brown.webp" },
};
const SIZE_KEYS = Object.keys(SIZES);

/** Anything Can Kill's qualities, in the talent's order. */
const ACK_QUALITIES = [
  { key: "disorient", name: "Disorient", rank: 3 },
  { key: "ensnare", name: "Ensnare", rank: 2 },
  { key: "vicious", name: "Vicious", rank: 2 },
];
const ACK_ADVANTAGE = 3;
const ACK_DIFFICULTY = 2;
const QUALITY_IMG = "icons/svg/item-bag.svg";

const norm = (value) => String(value ?? "").toLowerCase().replace(/[^a-z]/g, "");
const count = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const t = (key, data) => (data ? game.i18n.format(`SWFFG.ImprovisedWeapon.${key}`, data) : game.i18n.localize(`SWFFG.ImprovisedWeapon.${key}`));
const tl = (key, data) => escapeHTML(t(key, data));

/** The talents, by normalized name ("Creative Killer (Improved)" -> "creativekillerimproved"). */
const TALENTS = {
  creativeKiller: ["creativekiller"],
  creativeKillerImproved: ["creativekillerimproved", "improvedcreativekiller"],
  anythingCanKill: ["anythingcankill"],
  anythingCanKillImproved: ["anythingcankillimproved", "improvedanythingcankill"],
  killerInstincts: ["killerinstincts", "killerinstinct"],
};

export default class ImprovisedWeapons {
  /** @returns {boolean} whether the GM has the tool switched on */
  static get enabled() {
    try {
      return game.settings.get("starwarsffg", ENABLE_SETTING);
    } catch (err) {
      return false;
    }
  }

  /* -------------------------------------------- */
  /*  What a weapon is                            */
  /* -------------------------------------------- */

  /** @returns {?("small"|"medium"|"large")} the template a weapon was made from, if any */
  static sizeOf(item) {
    if (item?.type !== "weapon") return null;
    const size = item.flags?.starwarsffg?.[FLAG]?.size;
    return SIZE_KEYS.includes(size) ? size : null;
  }

  /** Whether the improvised weapon talents apply to a weapon: a template, or one named "(Improvised)". */
  static countsAsImprovised(item) {
    if (item?.type !== "weapon") return false;
    return Boolean(this.sizeOf(item)) || /\(\s*improvised\s*\)/i.test(String(item.name ?? ""));
  }

  /** Whether an attack with a weapon is an unarmed one (Killer Instincts): any weapon rolled with Brawl. */
  static isUnarmed(item) {
    return item?.type === "weapon" && norm(item.system?.skill?.value ?? item.system?.skill) === "brawl";
  }

  /** @returns {?{reason: string, messageId: ?string, time: number}} why a template weapon is broken */
  static brokenState(item) {
    if (!this.sizeOf(item)) return null;
    const broken = item.flags?.starwarsffg?.[FLAG]?.broken;
    return broken && typeof broken === "object" ? broken : null;
  }

  /** Whether a weapon is a broken template, with the tool on (what stops it being rolled). */
  static isBroken(item) {
    return this.enabled && Boolean(this.brokenState(item));
  }

  /* -------------------------------------------- */
  /*  Talents                                     */
  /* -------------------------------------------- */

  /**
   * Which of the talents an actor has, from every specialization tree and talent item.
   * @param {?Actor} actor
   * @returns {{creativeKiller: boolean, creativeKillerImproved: boolean, anythingCanKill: boolean, anythingCanKillImproved: boolean, killerInstincts: boolean}}
   */
  static talents(actor) {
    const names = new Set();
    for (const talent of actor?.talentList ?? []) names.add(norm(talent?.name));
    for (const item of actor?.items ?? []) if (item.type === "talent") names.add(norm(item.name));
    const out = {};
    for (const [key, aliases] of Object.entries(TALENTS)) out[key] = aliases.some((alias) => names.has(alias));
    return out;
  }

  /** The Pierce Killer Instincts gives an attack with this weapon: Survival ranks, or 0. */
  static killerInstincts(actor, item) {
    if (!this.enabled || !actor) return 0;
    if (!this.countsAsImprovised(item) && !this.isUnarmed(item)) return 0;
    if (!this.talents(actor).killerInstincts) return 0;
    const skills = actor.system?.skills ?? {};
    return count(skills[skillKeyIn(skills, "Survival") ?? "Survival"]?.rank);
  }

  /** Whether a template weapon adds its automatic threat for this wielder. */
  static addsThreat(item, actor = item?.actor) {
    return this.enabled && Boolean(this.sizeOf(item)) && !this.talents(actor).creativeKillerImproved;
  }

  /**
   * Creative Killer's two prepared stats, for every improvised weapon an actor carries. Called by
   * ActorFFG#prepareDerivedData once the talent list exists, next to the characteristic damage.
   * @param {Actor} actor
   */
  static applyTalents(actor) {
    if (!this.enabled) return;
    const weapons = (actor?.items ?? []).filter((item) => this.countsAsImprovised(item));
    if (!weapons.length) return;
    const talents = this.talents(actor);
    if (!talents.creativeKiller && !talents.creativeKillerImproved) return;
    const improved = game.i18n.localize("SWFFG.ImprovisedWeapon.Talent.CreativeKillerImproved");
    const base = game.i18n.localize("SWFFG.ImprovisedWeapon.Talent.CreativeKiller");
    for (const item of weapons) {
      const data = item.system;
      if (!data?.damage || !data?.crit) continue;
      if (talents.creativeKillerImproved) {
        data.damage.adjusted = (parseInt(data.damage.adjusted, 10) || 0) + 2;
        (data.damage.sources ??= []).push({ name: improved, value: "+2" });
      }
      if (talents.creativeKiller) {
        const crit = parseInt(data.crit.adjusted, 10) || 0;
        // a weapon without a Critical rating stays without one
        if (crit > 1) {
          const next = Math.max(1, crit - 2);
          data.crit.adjusted = next;
          (data.crit.sources ??= []).push({ name: base, value: `${next - crit}` });
        }
      }
    }
  }

  /* -------------------------------------------- */
  /*  Adding a template                           */
  /* -------------------------------------------- */

  /**
   * The weapon item for a template.
   * @param {"small"|"medium"|"large"} size
   * @param {object} [options]
   * @param {string} [options.name]
   * @param {string[]} [options.qualities]  Anything Can Kill's quality keys
   * @param {number} [options.critReduction] Anything Can Kill's triumphs spent on the Critical rating
   * @param {?object} [options.record]      what Anything Can Kill built it from, kept on the flag
   */
  static async weaponData(size, { name = "", qualities = [], critReduction = 0, record = null } = {}) {
    const stats = SIZES[size] ?? SIZES.small;
    const crit = Math.max(1, stats.crit - count(critReduction));
    const sizeLabel = t(`Size.${size}`);
    const itemmodifier = [];
    if (stats.cumbersome) itemmodifier.push(await this._qualityEntry("Cumbersome", stats.cumbersome));
    for (const key of qualities) {
      const quality = ACK_QUALITIES.find((entry) => entry.key === key);
      if (quality) itemmodifier.push(await this._qualityEntry(quality.name, quality.rank));
    }
    const lines = [t("Description.Rules", { size: sizeLabel })];
    if (record) lines.push(t("Description.AnythingCanKill", { actor: record.actor ?? "" }));
    return {
      name: String(name ?? "").trim() || t("DefaultName", { size: sizeLabel }),
      type: "weapon",
      img: stats.img,
      system: {
        description: lines.map((line) => `<p>${escapeHTML(line)}</p>`).join(""),
        skill: { value: "Melee", useBrawn: true },
        characteristic: { value: "Brawn" },
        damage: { value: stats.damage, adjusted: stats.damage },
        crit: { value: crit, adjusted: crit },
        range: { value: "Engaged", adjusted: "Engaged" },
        encumbrance: { value: stats.encumbrance, adjusted: stats.encumbrance },
        price: { value: 0, adjusted: 0 },
        rarity: { value: 0, adjusted: 0, isrestricted: false },
        hardpoints: { value: 0, adjusted: 0 },
        quantity: { value: 1 },
        special: { value: "" },
        status: "None",
        equippable: { carried: true, equipped: true },
        itemmodifier,
        itemattachment: [],
      },
      flags: { starwarsffg: { [FLAG]: { size, ...(record ? { anythingCanKill: record } : {}) } } },
    };
  }

  /**
   * A quality as embedded on an item, with the world's or a compendium's description, icon and modifiers
   * (Accurate's boost die, Inferior's threat...: the system counts each modifier once per rank). `kind`
   * ("weapon" / "armour") picks "Superior (Weapons)" over "Superior (Armor)".
   */
  static async _qualityEntry(name, rank, kind = "weapon") {
    let found = null;
    try {
      const { default: AttackBoosts } = await import("./attack-boosts.js");
      found = await AttackBoosts.lookupQuality(name, kind);
    } catch (err) {
      CONFIG.logger?.debug?.("Improvised weapons: no quality item found", err);
    }
    // every modifier needs a key of its own ("attr" + a number), as the importer gives them
    const attributes = {};
    for (const attr of Object.values(found?.attributes ?? {})) {
      if (!attr?.modtype) continue;
      ImprovisedWeapons._lastAttrKey = Math.max(Date.now(), (ImprovisedWeapons._lastAttrKey ?? 0) + 1);
      attributes[`attr${ImprovisedWeapons._lastAttrKey}`] = { ...attr };
    }
    return {
      _id: foundry.utils.randomID(),
      name,
      type: "itemmodifier",
      img: found?.img ?? QUALITY_IMG,
      system: {
        description: found?.description ?? "",
        attributes,
        type: "all",
        rank,
        showInQualities: true,
        itemmodifier: [],
        adjusteditemmodifer: [],
      },
    };
  }

  /** The three templates as dialog rows. */
  static _sizeRows(selected = "small") {
    return SIZE_KEYS.map((size) => {
      const stats = SIZES[size];
      const special = stats.cumbersome ? t("Cumbersome", { rank: stats.cumbersome }) : "—";
      return `<label class="ffg-improvised-size">
          <input type="radio" name="size" value="${size}" ${size === selected ? "checked" : ""} />
          <img src="${escapeHTML(stats.img)}" alt="" />
          <span class="ffg-improvised-size-name">${tl(`Size.${size}`)}</span>
          <span class="ffg-improvised-size-stats">${tl("Stats", { damage: stats.damage, crit: stats.crit, encumbrance: stats.encumbrance, special })}</span>
          <span class="ffg-improvised-size-example">${tl(`Example.${size}`)}</span>
        </label>`;
    }).join("");
  }

  /**
   * The add dialog: pick a template and add it, or (with Anything Can Kill) fashion one with a check.
   * @param {Actor} actor
   */
  static async openAddDialog(actor) {
    if (!this.enabled || !actor?.isOwner) return;
    if (actor.verifyEditModeIsNotEnabled && !actor.verifyEditModeIsNotEnabled()) return;
    const { DialogV2 } = foundry.applications.api;
    const ack = this.talents(actor).anythingCanKill;
    // "None" first: a quality only comes from the check, so picking one swaps Add to Sheet for the roll
    // (Add to Sheet used to take the dialog with a quality picked and quietly build a plain weapon).
    const qualityOptions = [
      `<option value="">${tl("Add.NoQuality")}</option>`,
      ...ACK_QUALITIES.map((quality) => `<option value="${quality.key}">${escapeHTML(`${game.i18n.localize(`SWFFG.Qualities.Name.${quality.key}`)} ${quality.rank}`)}</option>`),
    ].join("");
    const content = `<div class="ffg-improvised-dialog">
        <p class="ffg-improvised-note">${tl("Add.Hint")}</p>
        <div class="ffg-improvised-sizes">${this._sizeRows()}</div>
        <div class="ffg-improvised-row"><label>${tl("Add.Name")}</label><input type="text" name="name" placeholder="${tl("Add.NamePlaceholder")}" /></div>
        ${
          ack
            ? `<div class="ffg-improvised-ack">
                <p class="ffg-improvised-note">${tl("Add.AnythingCanKill", { difficulty: game.i18n.localize("SWFFG.DifficultyAverage") })}</p>
                <div class="ffg-improvised-row"><label>${tl("Add.Quality")}</label><select name="quality">${qualityOptions}</select></div>
                <p class="ffg-improvised-note">${tl("Add.QualityHint")}</p>
              </div>`
            : ""
        }
      </div>`;
    const read = (dialog) => {
      const root = dialog.element;
      return {
        size: root.querySelector("[name=size]:checked")?.value ?? "small",
        name: root.querySelector("[name=name]")?.value ?? "",
        quality: root.querySelector("[name=quality]")?.value ?? "",
      };
    };
    const buttons = [{ action: "add", icon: "fa-solid fa-plus", label: t("Add.Add"), default: true, callback: (_e, _b, dialog) => ({ mode: "add", ...read(dialog) }) }];
    if (ack) buttons.push({ action: "fashion", icon: "fa-solid fa-dice-d20", label: t("Add.Fashion"), disabled: true, callback: (_e, _b, dialog) => ({ mode: "fashion", ...read(dialog) }) });
    buttons.push({ action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel") });

    // With a quality picked only the roll can make the weapon; with none, only Add to Sheet. The button
    // that cannot be used is hidden, not just disabled: the Space Opera theme draws a disabled button
    // exactly like an enabled one, so a disabled Add to Sheet looked like it silently did nothing.
    // (Inline display, since the theme's own display rule would beat the `hidden` attribute.)
    const syncButtons = (dialog) => {
      const root = dialog.element;
      const picked = Boolean(root?.querySelector("[name=quality]")?.value);
      const show = (button, on) => {
        if (!button) return;
        button.disabled = !on;
        button.style.display = on ? "" : "none";
      };
      show(root?.querySelector("button[data-action=add]"), !picked);
      show(root?.querySelector("button[data-action=fashion]"), picked);
    };

    const choice = await DialogV2.wait({
      window: { title: t("Add.Title", { actor: actor.name }), icon: "fa-solid fa-wine-bottle" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 480 },
      content,
      buttons,
      rejectClose: false,
      render: (_event, dialog) => {
        dialog.element.querySelector("[name=quality]")?.addEventListener("change", () => syncButtons(dialog));
        syncButtons(dialog);
      },
    });
    if (!choice || typeof choice !== "object" || !SIZE_KEYS.includes(choice.size)) return;
    if (choice.mode === "fashion") {
      if (!ACK_QUALITIES.some((quality) => quality.key === choice.quality)) return;
      return this.rollAnythingCanKill(actor, choice);
    }
    const data = await this.weaponData(choice.size, { name: choice.name });
    const [item] = await actor.createEmbeddedDocuments("Item", [data]);
    if (item) ui.notifications.info(t("Added", { name: item.name, actor: actor.name }));
  }

  /* -------------------------------------------- */
  /*  Anything Can Kill                           */
  /* -------------------------------------------- */

  /** Roll Anything Can Kill's Average Survival check through the ordinary roll dialog. */
  static async rollAnythingCanKill(actor, { size, name, quality }) {
    const { default: DiceHelpers } = await import("./dice-helpers.js");
    const skill = skillKeyIn(actor.system?.skills ?? {}, "Survival") ?? "Survival";
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, baseDifficulty: ACK_DIFFICULTY });
    const label = game.i18n.localize(rolled.label);
    const qualityName = ACK_QUALITIES.find((entry) => entry.key === quality) ?? ACK_QUALITIES[0];
    const flavor = t("AnythingCanKill.Flavor", { size: t(`Size.${size}`), quality: `${game.i18n.localize(`SWFFG.Qualities.Name.${qualityName.key}`)} ${qualityName.rank}` });
    await DiceHelpers.displayRollDialog(await actor.sheet.getData(), rolled.dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${label}`, rolled.label, { name: label, type: "skill" }, flavor, undefined, {
      messageFlags: { [MESSAGE_FLAG]: { actorUuid: actor.uuid, size, name: String(name ?? "").trim(), quality: qualityName.key } },
    });
  }

  /** The card carrying the check's flag: this one, or the one a chain of Destiny Rerolls began at. */
  static origin(message) {
    const seen = new Set();
    let current = message;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      if (current.flags?.starwarsffg?.[MESSAGE_FLAG]) return current;
      current = game.messages.get(current.flags?.starwarsffg?.destinyReroll?.of);
    }
    return null;
  }

  static _roll(message) {
    return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object") ?? null;
  }

  /** The check's result, as it stands on the card (a bond invoked on it included). */
  static _result(message) {
    if (!message || message.isContentVisible === false) return null;
    const ffg = this._roll(message)?.ffg;
    if (!ffg) return null;
    return { success: count(ffg.success), advantage: count(ffg.advantage), triumph: count(ffg.triumph) };
  }

  /**
   * Spend the check's result and add the weapon: the extra qualities its advantage buys and the
   * triumphs spent on the Critical rating.
   */
  static async _fashion(message) {
    const origin = this.origin(message);
    const flag = origin?.flags?.starwarsffg?.[MESSAGE_FLAG];
    if (!flag || flag.built) return;
    const actor = await fromUuid(flag.actorUuid);
    if (!actor?.isOwner) return;
    const result = this._result(message);
    if (!result?.success) return ui.notifications.warn(t("AnythingCanKill.Failed"));

    const extras = Math.floor(result.advantage / ACK_ADVANTAGE);
    const others = ACK_QUALITIES.filter((quality) => quality.key !== flag.quality);
    const chosen = ACK_QUALITIES.find((quality) => quality.key === flag.quality) ?? ACK_QUALITIES[0];
    const qualityLabel = (quality) => `${game.i18n.localize(`SWFFG.Qualities.Name.${quality.key}`)} ${quality.rank}`;
    const content = `<div class="ffg-improvised-dialog">
        <p class="ffg-improvised-note">${tl("AnythingCanKill.Result", { size: t(`Size.${flag.size}`), quality: qualityLabel(chosen), success: result.success, advantage: result.advantage, triumph: result.triumph })}</p>
        ${
          extras
            ? `<p class="ffg-improvised-note">${tl("AnythingCanKill.Extras", { count: Math.min(extras, others.length) })}</p>
               ${others.map((quality) => `<label class="ffg-improvised-check"><input type="checkbox" name="extra" value="${quality.key}" /> ${escapeHTML(qualityLabel(quality))}</label>`).join("")}`
            : ""
        }
        ${
          result.triumph
            ? `<div class="ffg-improvised-row"><label>${tl("AnythingCanKill.Triumphs", { crit: SIZES[flag.size]?.crit ?? 5 })}</label><input type="number" name="triumphs" min="0" max="${result.triumph}" value="${result.triumph}" /></div>`
            : ""
        }
      </div>`;
    const { DialogV2 } = foundry.applications.api;
    const choice = await DialogV2.wait({
      window: { title: t("AnythingCanKill.Title"), icon: "fa-solid fa-wine-bottle" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 440 },
      content,
      buttons: [
        {
          action: "build",
          icon: "fa-solid fa-plus",
          label: t("Add.Add"),
          default: true,
          callback: (_e, _b, dialog) => ({
            extras: [...dialog.element.querySelectorAll("[name=extra]:checked")].map((input) => input.value),
            triumphs: Number(dialog.element.querySelector("[name=triumphs]")?.value) || 0,
          }),
        },
        { action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel") },
      ],
      rejectClose: false,
    });
    if (!choice || typeof choice !== "object") return;
    const extraKeys = choice.extras.filter((key) => others.some((quality) => quality.key === key));
    if (extraKeys.length > extras) return ui.notifications.warn(t("AnythingCanKill.TooMany", { count: extras }));
    const triumphs = Math.clamp(Math.trunc(choice.triumphs), 0, result.triumph);
    const data = await this.weaponData(flag.size, {
      name: flag.name,
      qualities: [chosen.key, ...extraKeys],
      critReduction: triumphs,
      record: { actor: actor.name, messageId: message.id, success: result.success, advantage: result.advantage, triumphsSpent: triumphs },
    });
    const [item] = await actor.createEmbeddedDocuments("Item", [data]);
    if (!item) return;
    if (origin.canUserModify(game.user, "update")) await origin.setFlag("starwarsffg", `${MESSAGE_FLAG}.built`, item.id);
    ui.notifications.info(t("Added", { name: item.name, actor: actor.name }));
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  /**
   * The improvised weapon panel of the roll dialog: the automatic threat and when the weapon breaks,
   * Killer Instincts' Pierce, and Anything Can Kill (Improved)'s tick box.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    if (!this.enabled) return;
    const item = app?.roll?.item;
    if (item?.type !== "weapon") return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-improvised-panel")) return;
    const actor = item.actor ?? app.roll.data?.document ?? null;
    const talents = this.talents(actor);
    const size = this.sizeOf(item);
    const lines = [];
    const note = (icon, text) => lines.push(`<div class="ffg-quality-line"><i class="${icon}"></i><span>${escapeHTML(text)}</span></div>`);
    if (size) note("fa-solid fa-wine-bottle", talents.creativeKillerImproved ? t("Roll.CreativeKiller") : t("Roll.Threat"));
    const pierce = this.killerInstincts(actor, item);
    if (pierce) note("fa-solid fa-bullseye", t("Roll.KillerInstincts", { rank: pierce }));
    const ack = Boolean(size) && talents.anythingCanKillImproved;
    if (!lines.length && !ack) return;

    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-improvised-panel";
    panel.innerHTML = `${ack ? `<label class="ffg-quality-autofire"><input type="checkbox" ${app._improvisedAck ? "checked" : ""} /> ${tl("Roll.AnythingCanKill")}</label>` : ""}${lines.join("")}`;
    anchor.before(panel);
    panel.querySelector(".ffg-quality-autofire input")?.addEventListener("change", (event) => {
      const wanted = event.currentTarget.checked;
      if (wanted === Boolean(app._improvisedAck)) return;
      app._improvisedAck = wanted;
      app.dicePool.proficiency = Math.max(0, app.dicePool.proficiency + (wanted ? 1 : -1));
      app._initializeInputs(html);
    });
  }

  /** After the roll dialog rebuilt its pool (a skill swap): put the ticked proficiency die back. */
  static reapply(app) {
    if (app?._improvisedAck) app.dicePool.proficiency += 1;
  }

  /**
   * The attack's boosts with Killer Instincts' Pierce added. Called by the roll dialog when it rolls, so
   * it rides on the roll like any boost and every later reader (card, Apply Damage, Blast) sees it.
   * @param {RollBuilderFFG} app
   * @param {?object} boosts  AttackBoosts.forRoll's result
   * @returns {Promise<?object>}
   */
  static async withKillerInstincts(app, boosts) {
    const item = app?.roll?.item;
    if (item?.flags?.starwarsffg?.ram) return boosts;
    const actor = item?.actor ?? app?.roll?.data?.document ?? null;
    const rank = this.killerInstincts(actor, item);
    if (!rank) return boosts;
    return this._addPierce(boosts, rank);
  }

  /**
   * Killer Instincts for a two-weapon attack's second weapon, as boosts of its own (Attack Boosts
   * change the primary weapon only), or null when it does not apply.
   * @param {?Actor} actor   the attacker
   * @param {?Item} second   the second weapon
   * @returns {Promise<?object>}
   */
  static async secondWeaponBoosts(actor, second) {
    const rank = this.killerInstincts(actor ?? second?.actor ?? null, second);
    return rank ? this._addPierce(null, rank) : null;
  }

  /** Boosts with Killer Instincts' Pierce added to them. */
  static async _addPierce(boosts, rank) {
    const { default: AttackBoosts } = await import("./attack-boosts.js");
    const found = await AttackBoosts.lookupQuality("Pierce");
    const merged = { damage: boosts?.damage ?? 0, crit: boosts?.crit ?? 0, qualities: [...(boosts?.qualities ?? [])], note: boosts?.note ?? "" };
    merged.qualities.push({ name: "Pierce", rank, description: found?.description ?? "", img: found?.img ?? null });
    // the note names the source of a damage boost; only take it over when there is nothing else to name
    if (!merged.note && !merged.damage && !merged.crit && merged.qualities.length === 1) merged.note = t("Talent.KillerInstincts");
    return AttackBoosts.normalize(merged);
  }

  /**
   * Once the roll is made: a template weapon breaks on a despair or two threat (not with Creative
   * Killer (Improved)), and is destroyed by Anything Can Kill (Improved)'s die.
   * @param {RollBuilderFFG} app
   * @param {?ChatMessage} message
   * @param {Roll} roll
   */
  static async afterRoll(app, message, roll) {
    if (!this.enabled) return;
    const rolled = app?.roll?.item;
    if (!this.sizeOf(rolled) || !rolled.uuid) return;
    await CheckOutcome.settle(message, "improvisedWeapon", { itemUuid: rolled.uuid, used: Boolean(app._improvisedAck) });
  }

  /** Whether the weapon broke in the check. */
  static async _wear({ itemUuid, used }, { message, ffg }) {
    const item = await fromUuid(itemUuid);
    if (!item || this.brokenState(item)) return;
    let reason = null;
    if (used) reason = "anythingCanKill";
    else if (!this.talents(item.actor).creativeKillerImproved) {
      if (count(ffg.despair) > 0) reason = "despair";
      else if (count(ffg.threat) >= 2) reason = "threat";
    }
    if (!reason) return;
    await this.setBroken(item, { reason, messageId: message?.id ?? null });
    await this._announce(item, reason, message);
  }

  /**
   * Break a template weapon, or mend it (`state` null). The owner writes it; for anyone else the active
   * GM does (a pool sent to a player for an NPC's weapon).
   */
  static async setBroken(item, state) {
    const value = state ? { reason: String(state.reason ?? "despair"), messageId: state.messageId ?? null, time: Date.now() } : null;
    if (item.isOwner) return item.update({ [`flags.starwarsffg.${FLAG}.broken`]: value });
    const actor = item.actor;
    if (!actor) return null;
    const { applyToTargetActor } = await import("./gm-bridge.js");
    return applyToTargetActor(actor, { type: "improvised-broken", itemId: item.id, state: value });
  }

  /** Say on the table that the weapon broke. */
  static async _announce(item, reason, message) {
    const data = {
      speaker: message?.speaker ?? ChatMessage.getSpeaker({ actor: item.actor }),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-heart-crack"></i> ${tl(`Broken.${reason}`, { item: item.name })}</div></div>`,
    };
    const whisper = (message?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = whisper;
    await ChatMessage.create(data);
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  /** The live template weapon an attack was made with, when it still exists and is not broken. */
  static _attackWeapon(message) {
    const data = this._roll(message)?.data;
    if (!this.sizeOf(data)) return null;
    const uuid = data.flags?.starwarsffg?.uuid ?? data.flags?.starwarsffg?.ffgUuid;
    const item = uuid ? fromUuidSync(uuid) : null;
    return item && !this.brokenState(item) ? item : null;
  }

  /**
   * Breaking the weapon with threat, for the GM: offered while the attack's template weapon is whole
   * (with Creative Killer (Improved) it no longer breaks on its own).
   * @param {ChatMessage} message
   */
  static spendOptions(message) {
    if (!this.enabled) return [];
    const item = this._attackWeapon(message);
    if (!item) return [];
    return [
      {
        id: "improvised-break",
        group: "weapon",
        title: t("Spend.Title", { item: item.name }),
        description: t("Spend.Description"),
        costs: { threat: 2, despair: 1 },
        max: 1,
        automation: { type: "improvisedBreak" },
      },
    ];
  }

  /** Spend Results' automation for the option above. */
  static async breakFromSpend(message) {
    const item = this._attackWeapon(message);
    if (!item) throw new Error(t("Spend.Gone"));
    await this.setBroken(item, { reason: "spent", messageId: message.id });
    return { summary: t("Broken.spent", { item: item.name }) };
  }

  /* -------------------------------------------- */
  /*  Sheets and chat                             */
  /* -------------------------------------------- */

  /** The add button in the weapon list's header, and the mark on broken weapons. */
  static decorateSheet(app, element) {
    if (!this.enabled) return;
    const actor = app?.actor ?? app?.document;
    const root = element?.[0] ?? element;
    if (!actor?.items || !root?.querySelectorAll || !["character", "nemesis", "rival", "minion"].includes(actor.type)) return;

    if (actor.isOwner) {
      for (const add of root.querySelectorAll(".items-header .item-add.weapon")) {
        if (add.parentElement?.querySelector(".ffg-improvised-add")) continue;
        const button = document.createElement("a");
        button.className = "ffg-improvised-add";
        button.title = t("Add.Button");
        button.innerHTML = `<i class="fa-solid fa-wine-bottle"></i>`;
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.openAddDialog(actor);
        });
        add.before(button);
      }
    }

    for (const row of root.querySelectorAll("li.item[data-item-id]")) {
      const item = actor.items.get(row.dataset.itemId);
      const broken = this.brokenState(item);
      if (!broken || row.querySelector(".ffg-improvised-badge")) continue;
      row.classList.add("ffg-improvised-broken");
      const badge = document.createElement("a");
      badge.className = "ffg-improvised-badge";
      badge.title = t("Badge", { item: item.name });
      badge.innerHTML = `<i class="fa-solid fa-heart-crack"></i>`;
      badge.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this._brokenMenu(actor, item);
      });
      (row.querySelector(".item-name") ?? row).append(badge);
    }
  }

  /** A broken weapon's mark: throw it away, or call it usable again (a GM ruling, a reroll). */
  static async _brokenMenu(actor, item) {
    if (!actor.isOwner) return ui.notifications.info(t("Badge", { item: item.name }));
    const { DialogV2 } = foundry.applications.api;
    const choice = await DialogV2.wait({
      window: { title: t("Menu.Title", { item: item.name }), icon: "fa-solid fa-heart-crack" },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${tl("Menu.Hint", { item: item.name })}</p>`,
      buttons: [
        { action: "discard", icon: "fa-solid fa-trash", label: t("Menu.Discard") },
        { action: "mend", icon: "fa-solid fa-hammer", label: t("Menu.Mend") },
        { action: "cancel", icon: "fa-solid fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel"), default: true },
      ],
      rejectClose: false,
    });
    if (choice === "mend") return this.setBroken(item, null);
    if (choice !== "discard") return;
    if (actor.verifyEditModeIsNotEnabled && !actor.verifyEditModeIsNotEnabled()) return;
    await item.delete();
  }

  /**
   * The Fashion Weapon button on an Anything Can Kill check, for the character's owners, until the
   * weapon has been added. Called from the system's chat render hook.
   */
  static bindChatMessage(message, html) {
    if (!this.enabled || message.isContentVisible === false) return;
    const origin = this.origin(message);
    if (!origin) return;
    // the card that replaced this one carries the button now
    if (message.flags?.starwarsffg?.destinyRerolledAs) return;
    const flag = origin.flags.starwarsffg[MESSAGE_FLAG];
    if (flag.built) return;
    const actor = fromUuidSync(flag.actorUuid);
    if (!actor?.isOwner || !this._result(message)?.success) return;
    const root = html?.[0] ?? html;
    const content = root?.querySelector?.(".message-content");
    if (!content || content.querySelector(".ffg-improvised-actions")) return;
    const actions = document.createElement("div");
    actions.className = "ffg-chat-actions ffg-improvised-actions";
    // Clicked through the page-wide capture listener (register): a listener bound here is lost when the
    // card's dice symbols are redrawn after this hook, which on a slow table left the button dead.
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ffg-improvised-fashion";
    button.innerHTML = `<i class="fa-solid fa-wine-bottle"></i> ${loc("SWFFG.ImprovisedWeapon.AnythingCanKill.Button")}`;
    actions.append(button);
    content.append(actions);
  }

  /** Messages whose Fashion Weapon dialog is open, so a second click does not build a second weapon. */
  static _fashioning = new Set();

  /** The Fashion Weapon button, for the whole page (capture phase, before the card or core see it). */
  static _onFashionClick(event) {
    const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-improvised-fashion") : null;
    if (!button) return;
    const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
    if (!message) return;
    event.preventDefault();
    event.stopPropagation();
    const origin = this.origin(message);
    const key = origin?.id ?? message.id;
    if (this._fashioning.has(key)) return;
    this._fashioning.add(key);
    this._fashion(message)
      .catch((err) => {
        CONFIG.logger?.error?.("Improvised weapons: could not fashion the weapon", err);
        ui.notifications.error(t("Errors.Failed"));
      })
      .finally(() => this._fashioning.delete(key));
  }

  /** Hooks. Call once at ready. */
  static register() {
    CheckOutcome.define("improvisedWeapon", (data, ctx) => this._wear(data, ctx));
    if (!this.enabled) return;
    Hooks.on("renderActorSheetFFG", (app, element) => this.decorateSheet(app, element));
    const onClick = (event) => this._onFashionClick(event);
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
