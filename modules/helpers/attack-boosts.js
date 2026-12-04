/**
 * Attack Boosts: one-attack changes to a weapon, made in the roll dialog.
 *
 * Talents and attachments that say "your next attack deals +X damage", "reduce the Critical rating by
 * 1", "the attack gains Pierce 2", "add +10 to the Critical Injury roll" change one attack, not the
 * weapon, so they are entered in the roll dialog's Attack Boosts section and never written to the item.
 *
 * They are kept on the roll (`RollFFG#attackBoosts`, serialized with it) and laid over the weapon copy
 * the roll embeds (`roll.data`) every time that copy is built: in RollFFG#render, which refetches the
 * live weapon, and in RollFFG.fromData, for a message not drawn yet. Everything that reads the copy then
 * follows without knowing about boosts: the weapon card's damage and Critical lines and qualities,
 * Apply Damage (damage, Pierce, Breach), Apply Crit (Vicious), Spend Results (Critical cost, the active
 * qualities). A marker flag on the copy keeps a copy that was already boosted from being boosted twice
 * (a stored roll that is re-serialized, as Bond Invocations do).
 *
 * The Critical Injury roll bonus is not part of the weapon; Apply Crit reads it off the roll.
 * Accurate and Inaccurate change the dice, so adding them adds boost / setback dice to the pool at once.
 */
import { escapeHTML } from "./html.js";
import { bareQualityName } from "./weapon-qualities.js";

/** Set on a weapon copy once the boosts are on it. */
const MARK = "attackBoostsApplied";

const WEAPON_TYPES = ["weapon", "shipweapon"];

/** The qualities offered in the name box, besides every Item Modifier the world knows. */
const STANDARD_QUALITIES = [
  "Accurate", "Auto-fire", "Blast", "Breach", "Burn", "Concussive", "Cortosis", "Cumbersome", "Defensive",
  "Deflection", "Disorient", "Ensnare", "Guided", "Inaccurate", "Inferior", "Ion", "Knockdown", "Limited Ammo",
  "Linked", "Pierce", "Prepare", "Slow-Firing", "Stun", "Stun Damage", "Sunder", "Superior", "Tractor",
  "Unwieldy", "Vicious",
];

/** Qualities that change the dice: the pool die added per rank. */
const DICE_QUALITIES = { accurate: "boost", inaccurate: "setback" };

const int = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
};

/** A stat as the weapon card shows it: the derived value unless that is 0. */
const shown = (stat) => {
  const adjusted = Number(stat?.adjusted) || 0;
  return adjusted !== 0 ? adjusted : Number(stat?.value) || 0;
};

const t = (key, data) => (data ? game.i18n.format(`SWFFG.AttackBoosts.${key}`, data) : game.i18n.localize(`SWFFG.AttackBoosts.${key}`));

export default class AttackBoosts {
  /** @returns {boolean} whether an item is something the boosts are for */
  static appliesTo(item) {
    return WEAPON_TYPES.includes(item?.type);
  }

  /**
   * The boosts with the empty parts dropped, or null when there is nothing left.
   * @param {?object} boosts
   * @returns {?{damage: number, crit: number, critRoll: number, qualities: object[], note: string}}
   */
  static normalize(boosts) {
    if (!boosts || typeof boosts !== "object") return null;
    const qualities = (Array.isArray(boosts.qualities) ? boosts.qualities : [])
      .map((quality) => ({
        name: String(quality?.name ?? "").trim(),
        rank: Math.max(0, int(quality?.rank)),
        description: String(quality?.description ?? ""),
        img: quality?.img ? String(quality.img) : null,
      }))
      .filter((quality) => quality.name);
    const out = {
      damage: int(boosts.damage),
      crit: int(boosts.crit),
      critRoll: int(boosts.critRoll),
      qualities,
      note: String(boosts.note ?? "").trim(),
    };
    if (!out.damage && !out.crit && !out.critRoll && !out.qualities.length) return null;
    return out;
  }

  /** One line saying what the boosts are: "+2 damage, Critical -1, Pierce 2". */
  static summary(boosts) {
    const b = this.normalize(boosts);
    if (!b) return "";
    const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
    const parts = [];
    if (b.damage) parts.push(t("Summary.Damage", { value: signed(b.damage) }));
    if (b.crit) parts.push(t("Summary.Crit", { value: signed(b.crit) }));
    if (b.critRoll) parts.push(t("Summary.CritRoll", { value: signed(b.critRoll) }));
    for (const quality of b.qualities) parts.push(quality.rank ? `${quality.name} ${quality.rank}` : quality.name);
    return parts.join(", ");
  }

  /** Boost and setback dice the boosts' Accurate / Inaccurate qualities add. */
  static dice(boosts) {
    const out = { boost: 0, setback: 0 };
    for (const quality of this.normalize(boosts)?.qualities ?? []) {
      const die = DICE_QUALITIES[bareQualityName(quality.name)];
      if (die) out[die] += Math.max(1, quality.rank);
    }
    return out;
  }

  /* -------------------------------------------- */
  /*  The weapon copy on the roll                 */
  /* -------------------------------------------- */

  /**
   * Lay the boosts over a roll's weapon copy. Returns the copy to use: the same object, changed, or a
   * plain copy when it was given a live document (which must never be changed).
   * @param {object|Item} data
   * @param {?object} boosts
   * @returns {object|Item}
   */
  static applyToItemData(data, boosts) {
    const b = this.normalize(boosts);
    if (!b || !data || !this.appliesTo(data)) return data;
    if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
    data.flags ??= {};
    data.flags.starwarsffg ??= {};
    if (data.flags.starwarsffg[MARK]) return data;
    data.flags.starwarsffg[MARK] = true;
    data.flags.starwarsffg.attackBoosts = { summary: this.summary(b), note: b.note, critRoll: b.critRoll };

    const system = (data.system ??= {});
    const source = b.note || t("Title");

    if (b.damage) {
      const next = Math.max(0, shown(system.damage) + b.damage);
      system.damage = { ...(system.damage ?? {}), value: next, adjusted: next };
      (system.damage.sources ??= []).push({ name: source, value: b.damage > 0 ? `+${b.damage}` : `${b.damage}` });
    }

    // A weapon without a Critical rating stays without one; one with a rating never goes below 1.
    const crit = shown(system.crit);
    if (b.crit && crit > 0) {
      const next = Math.max(1, crit + b.crit);
      system.crit = { ...(system.crit ?? {}), value: next, adjusted: next };
    }

    for (const quality of b.qualities) {
      // what WeaponQualities and Spend Results read: ranks of one quality are summed across entries
      (system.itemmodifier ??= []).push({
        name: quality.name,
        type: "itemmodifier",
        img: quality.img ?? "icons/svg/item-bag.svg",
        system: { rank: quality.rank, description: quality.description, attributes: {}, showInQualities: true },
        flags: { starwarsffg: { attackBoost: true } },
      });
      // what the weapon card, Apply Damage and Apply Crit read: the summarized list built by
      // getItemDetails, absent on a copy that has not been rendered yet
      const summarized = system.doNotSubmit?.qualities;
      if (!Array.isArray(summarized)) continue;
      const bare = bareQualityName(quality.name);
      const existing = summarized.find((entry) => bareQualityName(entry?.name) === bare);
      if (existing) {
        if (quality.rank) existing.totalRanks = (Number(existing.totalRanks) || 0) + quality.rank;
      } else {
        summarized.push({
          name: quality.name,
          img: quality.img ?? "icons/svg/item-bag.svg",
          description: quality.description,
          totalRanks: quality.rank || null,
          summarizedRanks: {},
        });
      }
    }
    return data;
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  /** Quality names for the name box: the standard list and every Item Modifier in the world and its compendiums. */
  static qualityNames() {
    const names = new Map();
    const add = (name) => {
      const clean = String(name ?? "").replace(/<[^>]*>/g, "").trim();
      const key = bareQualityName(clean);
      if (clean && key && !names.has(key)) names.set(key, clean);
    };
    for (const name of STANDARD_QUALITIES) add(name);
    for (const item of game.items ?? []) if (item.type === "itemmodifier") add(item.name);
    for (const pack of game.packs ?? []) {
      if (pack.documentName !== "Item") continue;
      for (const entry of pack.index ?? []) if (entry.type === "itemmodifier") add(entry.name);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }

  /**
   * An Item Modifier of this name, for its description and image: the Items directory first, then
   * the compendiums. Best effort; a quality typed by hand that matches nothing simply has neither.
   * @returns {Promise<?{description: string, img: ?string}>}
   */
  static async lookupQuality(name) {
    const bare = bareQualityName(name);
    if (!bare) return null;
    const pick = (item) => ({ description: String(item?.system?.description ?? ""), img: item?.img ?? null });
    const world = (game.items ?? []).find((item) => item.type === "itemmodifier" && bareQualityName(item.name) === bare);
    if (world) return pick(world);
    for (const pack of game.packs ?? []) {
      if (pack.documentName !== "Item") continue;
      const entry = (pack.index ?? []).find?.((e) => e.type === "itemmodifier" && bareQualityName(e.name) === bare);
      if (!entry) continue;
      try {
        const doc = await pack.getDocument(entry._id);
        if (doc) return pick(doc);
      } catch (err) {
        CONFIG.logger?.debug?.("Attack boosts: could not read a quality from a compendium", err);
      }
    }
    return null;
  }

  /**
   * The Attack Boosts section of the roll dialog, below the upgrade buttons. Its state lives on the
   * dialog (`app._attackBoosts`), so a re-render draws it back as it was.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    const item = app?.roll?.item;
    if (!this.appliesTo(item)) return;
    const root = html?.[0] ?? html;
    if (!root?.querySelector || root.querySelector(".ffg-attack-boosts")) return;
    const buttons = root.querySelectorAll(".dice-pool-dialog .upgrade-buttons");
    const anchor = buttons[buttons.length - 1];
    if (!anchor) return;

    const state = (app._attackBoosts ??= { damage: 0, crit: 0, critRoll: 0, qualities: [], note: "" });
    app._attackBoostDice ??= { boost: 0, setback: 0 };

    const listId = `ffg-boost-qualities-${app.id ?? "roll"}`;
    const baseDamage = shown(item.system?.damage);
    const baseCrit = shown(item.system?.crit);
    const value = (n) => (n ? String(n) : "");

    const panel = document.createElement("details");
    panel.className = "ffg-attack-boosts";
    if (this.normalize(state)) panel.open = true;
    panel.innerHTML = `
      <summary><i class="fa-solid fa-bolt"></i> ${escapeHTML(t("Title"))} <span class="ffg-boost-summary"></span></summary>
      <div class="ffg-boost-hint">${escapeHTML(t("Hint"))}</div>
      <div class="ffg-boost-grid">
        <label>${escapeHTML(t("Damage"))}</label>
        <input type="number" step="1" data-boost="damage" value="${value(state.damage)}" placeholder="+0" />
        <span class="ffg-boost-result" data-result="damage"></span>
        <label>${escapeHTML(t("Crit"))}</label>
        <input type="number" step="1" data-boost="crit" value="${value(state.crit)}" placeholder="0" />
        <span class="ffg-boost-result" data-result="crit"></span>
        <label>${escapeHTML(t("CritRoll"))}</label>
        <input type="number" step="10" data-boost="critRoll" value="${value(state.critRoll)}" placeholder="+0" />
        <span class="ffg-boost-result">${escapeHTML(t("CritRollHint"))}</span>
      </div>
      <div class="ffg-boost-qualities-label">${escapeHTML(t("Qualities"))}</div>
      <div class="ffg-boost-qualities"></div>
      <button type="button" class="ffg-boost-add"><i class="fa-solid fa-plus"></i> ${escapeHTML(t("AddQuality"))}</button>
      <input type="text" class="ffg-boost-note" data-boost="note" value="${escapeHTML(state.note)}" placeholder="${escapeHTML(t("SourcePlaceholder"))}" />
      <datalist id="${escapeHTML(listId)}">${this.qualityNames().map((name) => `<option value="${escapeHTML(name)}"></option>`).join("")}</datalist>`;
    anchor.after(panel);

    const rows = panel.querySelector(".ffg-boost-qualities");
    const summary = panel.querySelector(".ffg-boost-summary");

    const refresh = () => {
      const text = this.summary(state);
      summary.textContent = text ? `(${text})` : "";
      const damage = panel.querySelector('[data-result="damage"]');
      damage.textContent = state.damage ? `${baseDamage} → ${Math.max(0, baseDamage + state.damage)}` : "";
      const crit = panel.querySelector('[data-result="crit"]');
      crit.textContent = state.crit && baseCrit > 0 ? `${baseCrit} → ${Math.max(1, baseCrit + state.crit)}` : baseCrit > 0 ? "" : t("NoCrit");
    };

    // Accurate / Inaccurate: the pool carries exactly the dice they ask for, whatever was there before
    const syncDice = () => {
      const wanted = this.dice(state);
      const applied = app._attackBoostDice;
      let changed = false;
      for (const die of ["boost", "setback"]) {
        const delta = wanted[die] - applied[die];
        if (!delta) continue;
        app.dicePool[die] = Math.max(0, (Number(app.dicePool[die]) || 0) + delta);
        applied[die] = wanted[die];
        changed = true;
      }
      if (changed) app._initializeInputs(html);
    };

    const drawRows = () => {
      rows.innerHTML = state.qualities
        .map((quality, index) => `
          <div class="ffg-boost-quality" data-index="${index}">
            <input type="text" list="${escapeHTML(listId)}" data-field="name" value="${escapeHTML(quality.name)}" placeholder="${escapeHTML(t("QualityName"))}" />
            <input type="number" min="0" step="1" data-field="rank" value="${value(quality.rank)}" placeholder="${escapeHTML(t("Rank"))}" title="${escapeHTML(t("Rank"))}" />
            <a class="ffg-boost-remove" title="${escapeHTML(t("Remove"))}"><i class="fa-solid fa-xmark"></i></a>
          </div>`)
        .join("");
    };

    panel.addEventListener("input", (event) => {
      const input = event.target;
      if (input.dataset.boost) {
        state[input.dataset.boost] = input.dataset.boost === "note" ? input.value : int(input.value);
      } else if (input.dataset.field) {
        const quality = state.qualities[Number(input.closest(".ffg-boost-quality")?.dataset.index)];
        if (!quality) return;
        if (input.dataset.field === "name") {
          quality.name = input.value;
          // a description looked up for the old name does not belong to the new one
          quality.description = "";
          quality.img = null;
        } else quality.rank = Math.max(0, int(input.value));
        syncDice();
      }
      refresh();
    });
    panel.querySelector(".ffg-boost-add").addEventListener("click", (event) => {
      event.preventDefault();
      state.qualities.push({ name: "", rank: 1 });
      drawRows();
      rows.querySelector(".ffg-boost-quality:last-child [data-field='name']")?.focus();
      refresh();
    });
    rows.addEventListener("click", (event) => {
      const remove = event.target.closest(".ffg-boost-remove");
      if (!remove) return;
      event.preventDefault();
      state.qualities.splice(Number(remove.closest(".ffg-boost-quality")?.dataset.index), 1);
      drawRows();
      syncDice();
      refresh();
    });

    drawRows();
    refresh();
  }

  /** After the roll dialog rebuilt its pool (a skill swap): put the Accurate / Inaccurate dice back. */
  static reapply(app) {
    if (!app?._attackBoostDice) return;
    const wanted = this.dice(app._attackBoosts);
    for (const die of ["boost", "setback"]) {
      app.dicePool[die] = Math.max(0, (Number(app.dicePool[die]) || 0) + wanted[die]);
      app._attackBoostDice[die] = wanted[die];
    }
  }

  /**
   * The boosts to put on the roll, with each added quality's description and image filled in from
   * the matching Item Modifier so the card's hover tooltip works. null when nothing was entered.
   * @param {RollBuilderFFG} app
   */
  static async forRoll(app) {
    if (!this.appliesTo(app?.roll?.item)) return null;
    const boosts = this.normalize(app._attackBoosts);
    if (!boosts) return null;
    for (const quality of boosts.qualities) {
      if (quality.description) continue;
      const found = await this.lookupQuality(quality.name);
      if (found) Object.assign(quality, { description: found.description, img: quality.img ?? found.img });
    }
    return boosts;
  }
}
