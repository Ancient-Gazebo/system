/**
 * Attack Boosts: one-attack changes to a weapon, made in the roll dialog.
 *
 * Talents and attachments that say "your next attack deals +X damage", "reduce the Critical rating by
 * 1", "the attack gains Pierce 2" change one attack, not the weapon, so they are entered in the roll
 * dialog's Attack Boosts section and never written to the item.
 *
 * They are kept on the roll (`RollFFG#attackBoosts`, serialized with it) and laid over the weapon copy
 * the roll embeds (`roll.data`) every time that copy is built: in RollFFG#render, which refetches the
 * live weapon, and in RollFFG.fromData, for a message not drawn yet. Everything that reads the copy then
 * follows without knowing about boosts: the weapon card's damage and Critical lines and qualities,
 * Apply Damage (damage, Pierce, Breach), Apply Crit (Vicious), Spend Results (Critical cost, the active
 * qualities). A marker flag on the copy keeps a copy that was already boosted from being boosted twice
 * (a stored roll that is re-serialized, as Bond Invocations do).
 *
 * There is no Critical Injury roll bonus here: Vicious, added as a quality, is what raises that roll.
 * Only the qualities an attack can gain for a moment are offered (QUALITIES): the ones that act on the
 * hit, the damage or the Critical. Older rolls with other names still apply as they were stored.
 */
import { escapeHTML } from "./html.js";
import { shownStat } from "./shown-stat.js";
import { bareQualityName } from "./weapon-qualities.js";

/** Set on a weapon copy once the boosts are on it. */
const MARK = "attackBoostsApplied";

const WEAPON_TYPES = ["weapon", "shipweapon"];

/**
 * The qualities the dropdown offers, as the table uses them: the ones a talent or attachment adds to a
 * single attack. `ranked: false` ones have no rank to enter.
 */
const QUALITIES = [
  { name: "Blast", ranked: true },
  { name: "Breach", ranked: true },
  { name: "Burn", ranked: true },
  { name: "Concussive", ranked: true },
  { name: "Disorient", ranked: true },
  { name: "Ensnare", ranked: true },
  { name: "Guided", ranked: true },
  { name: "Ion", ranked: false },
  { name: "Knockdown", ranked: false },
  { name: "Linked", ranked: true },
  { name: "Pierce", ranked: true },
  { name: "Stun", ranked: true },
  { name: "Sunder", ranked: false },
  { name: "Tractor", ranked: true },
  { name: "Vicious", ranked: true },
];

/** Whether a quality takes a rank; one not in the list (an older roll's) is treated as ranked. */
const isRanked = (name) => QUALITIES.find((quality) => quality.name === name)?.ranked ?? true;

/** A listed quality's rank as it applies: none for Ion / Knockdown / Sunder, at least 1 for the rest. */
const rankFor = (name, rank) => {
  const listed = QUALITIES.find((quality) => quality.name === name);
  if (!listed) return rank;
  return listed.ranked ? Math.max(1, rank) : 0;
};

const int = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
};


const t = (key, data) => (data ? game.i18n.format(`SWFFG.AttackBoosts.${key}`, data) : game.i18n.localize(`SWFFG.AttackBoosts.${key}`));

export default class AttackBoosts {
  /** The qualities offered, with whether each takes a rank. */
  static list() {
    return QUALITIES.map((quality) => ({ ...quality }));
  }

  /** @returns {boolean} whether an item is something the boosts are for */
  static appliesTo(item) {
    // a vehicle's ram (helpers/ramming.js) is not a weapon a talent or attachment can boost
    return WEAPON_TYPES.includes(item?.type) && !item?.flags?.starwarsffg?.ram;
  }

  /**
   * The boosts with the empty parts dropped, or null when there is nothing left.
   * @param {?object} boosts
   * @returns {?{damage: number, crit: number, qualities: object[], note: string, range: string}} `range`: the longest
   *   range the attack has (a weapon on its Stun Setting: "Short", helpers/weapon-timing.js)
   */
  static normalize(boosts) {
    if (!boosts || typeof boosts !== "object") return null;
    const qualities = (Array.isArray(boosts.qualities) ? boosts.qualities : [])
      .map((quality) => {
        const name = String(quality?.name ?? "").trim();
        return {
          name,
          rank: rankFor(name, Math.max(0, int(quality?.rank))),
          description: String(quality?.description ?? ""),
          img: quality?.img ? String(quality.img) : null,
        };
      })
      .filter((quality) => quality.name);
    const out = {
      damage: int(boosts.damage),
      crit: int(boosts.crit),
      qualities,
      note: String(boosts.note ?? "").trim(),
    };
    if (!out.damage && !out.crit && !out.qualities.length) return null;
    if (boosts.range) out.range = String(boosts.range);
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
    for (const quality of b.qualities) parts.push(quality.rank ? `${quality.name} ${quality.rank}` : quality.name);
    return parts.join(", ");
  }

  /* -------------------------------------------- */
  /*  The weapon copy on the roll                 */
  /* -------------------------------------------- */

  /**
   * Lay the boosts over a roll's weapon copy. Returns the copy to use: the same object, changed, or a
   * plain copy when it was given a live document (which must never be changed).
   * Special Ammo (integrations/special-ammo.js) lays the loaded ammo over the copy through here too,
   * with a marker and a summary flag of its own, so the two never block each other.
   * @param {object|Item} data
   * @param {?object} boosts
   * @param {object} [options]
   * @param {string} [options.mark]  the flag that marks a copy as done
   * @param {string} [options.flag]  where the summary goes (`flags.starwarsffg.<flag>`)
   * @returns {object|Item}
   */
  static applyToItemData(data, boosts, { mark = MARK, flag = "attackBoosts" } = {}) {
    const b = this.normalize(boosts);
    if (!b || !data || !this.appliesTo(data)) return data;
    if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
    data.flags ??= {};
    data.flags.starwarsffg ??= {};
    if (data.flags.starwarsffg[mark]) return data;
    data.flags.starwarsffg[mark] = true;
    data.flags.starwarsffg[flag] = { summary: this.summary(b), note: b.note };

    const system = (data.system ??= {});
    const source = b.note || t("Title");

    if (b.damage) {
      const next = Math.max(0, shownStat(system.damage) + b.damage);
      system.damage = { ...(system.damage ?? {}), value: next, adjusted: next };
      (system.damage.sources ??= []).push({ name: source, value: b.damage > 0 ? `+${b.damage}` : `${b.damage}` });
    }

    if (b.range) {
      const bands = Object.values(CONFIG.FFG.ranges).map((band) => band.value);
      const now = system.range?.adjusted || system.range?.value;
      if (bands.indexOf(now) > bands.indexOf(b.range)) system.range = { ...system.range, value: b.range, adjusted: b.range, label: `SWFFG.WeaponRange${b.range}` };
    }

    // A weapon without a Critical rating stays without one; one with a rating never goes below 1.
    const crit = shownStat(system.crit);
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

  /**
   * An Item Modifier of this name, for its description, image and modifiers: the Items directory first,
   * then the compendiums. Best effort; a quality that matches nothing simply has none of them.
   * @param {string} name the quality, plain ("Superior") or with its kind ("Superior (Weapons)")
   * @param {?string} [kind] "weapon" (the default) or "armour": the version of a quality that has both; taken
   *   from the name when it says
   * @returns {Promise<?{description: string, img: ?string, attributes: object}>}
   */
  static async lookupQuality(name, kind = null) {
    // "Superior (Weapons)", "Inferior (Armor, Soak)" are the same quality as "Superior" / "Inferior"
    const kindSuffix = /\s*\(\s*(weapons?|armou?r)\b[^)]*\)\s*$/i;
    const asked = String(name ?? "").match(kindSuffix);
    if (asked && !kind) kind = /^arm/i.test(asked[1]) ? "armour" : "weapon";
    kind ??= "weapon";
    const bare = bareQualityName(String(name ?? "").replace(kindSuffix, ""));
    if (!bare) return null;
    // "Superior (Weapons)" / "Superior (Armor)": with a kind, the version for that kind of item wins, and
    // the other kind's version lends only its text (its modifiers are not for this item)
    const fit = (itemName) => {
      const lower = String(itemName ?? "").toLowerCase();
      const armour = /\(\s*armou?r/.test(lower), weapon = /\(\s*weapons?\b/.test(lower);
      if (kind === "armour") return armour ? 2 : weapon ? 0 : 1;
      return weapon ? 2 : armour ? 0 : 1;
    };
    const best = (list) => list.reduce((a, b) => (fit(b.name) > fit(a?.name) || !a ? b : a), null);
    const same = (itemName) => bareQualityName(String(itemName ?? "").replace(kindSuffix, "")) === bare;
    const pick = (item) => ({
      description: String(item?.system?.description ?? ""),
      img: item?.img ?? null,
      // the quality's own modifiers (Accurate's boost die, Superior's damage...), for code that builds an entry
      attributes: fit(item?.name) ? foundry.utils.deepClone(item?.system?.attributes ?? {}) : {},
    });
    const world = best((game.items ?? []).filter((item) => item.type === "itemmodifier" && same(item.name)));
    if (world) return pick(world);
    for (const pack of game.packs ?? []) {
      if (pack.documentName !== "Item") continue;
      const entry = best((pack.index ?? []).filter?.((e) => e.type === "itemmodifier" && same(e.name)) ?? []);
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

    const state = (app._attackBoosts ??= { damage: 0, crit: 0, qualities: [], note: "" });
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
      </div>
      <div class="ffg-boost-qualities-label">${escapeHTML(t("Qualities"))}</div>
      <div class="ffg-boost-qualities"></div>
      <button type="button" class="ffg-boost-add"><i class="fa-solid fa-plus"></i> ${escapeHTML(t("AddQuality"))}</button>
      <input type="text" class="ffg-boost-note" data-boost="note" value="${escapeHTML(state.note)}" placeholder="${escapeHTML(t("SourcePlaceholder"))}" />`;
    anchor.after(panel);

    const rows = panel.querySelector(".ffg-boost-qualities");
    const summary = panel.querySelector(".ffg-boost-summary");

    const refresh = () => {
      // with the special ammo loaded now, which the boosts go on top of (integrations/special-ammo.js, which imports this file)
      const { system } = game.ffg?.SpecialAmmo?.fired(item) ?? item;
      const baseDamage = shownStat(system?.damage);
      const baseCrit = shownStat(system?.crit);
      const text = this.summary(state);
      summary.textContent = text ? `(${text})` : "";
      const damage = panel.querySelector('[data-result="damage"]');
      damage.textContent = state.damage ? `${baseDamage} → ${Math.max(0, baseDamage + state.damage)}` : "";
      const crit = panel.querySelector('[data-result="crit"]');
      crit.textContent = state.crit && baseCrit > 0 ? `${baseCrit} → ${Math.max(1, baseCrit + state.crit)}` : baseCrit > 0 ? "" : t("NoCrit");
    };

    const options = (selected) => {
      const names = QUALITIES.map((quality) => quality.name);
      // a name from a pool sent before the list was narrowed keeps its place rather than vanishing
      if (selected && !names.includes(selected)) names.push(selected);
      return [`<option value="">${escapeHTML(t("QualityName"))}</option>`, ...names.map((name) => `<option value="${escapeHTML(name)}" ${name === selected ? "selected" : ""}>${escapeHTML(name)}</option>`)].join("");
    };
    const drawRows = () => {
      rows.innerHTML = state.qualities
        .map((quality, index) => `
          <div class="ffg-boost-quality" data-index="${index}">
            <select data-field="name">${options(quality.name)}</select>
            <input type="number" min="1" step="1" data-field="rank" value="${value(quality.rank)}" placeholder="${escapeHTML(t("Rank"))}" title="${escapeHTML(t("Rank"))}" ${isRanked(quality.name) ? "" : "hidden"} />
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
          // Ion, Knockdown and Sunder have no rank: hide the box and record none
          const ranked = isRanked(quality.name);
          const rankBox = input.closest(".ffg-boost-quality")?.querySelector("[data-field='rank']");
          if (rankBox) rankBox.hidden = !ranked;
          if (!ranked) quality.rank = 0;
          else if (!quality.rank) {
            quality.rank = 1;
            if (rankBox) rankBox.value = "1";
          }
        } else quality.rank = Math.max(0, int(input.value));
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
      refresh();
    });

    drawRows();
    refresh();
    app._refreshAttackBoosts = refresh;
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
