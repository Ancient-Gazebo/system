/**
 * Weapon quality automation.
 *
 * Most of what a quality does was already covered before this file existed, and is left alone:
 *
 *  - Accurate / Inaccurate / Superior / Inferior and anything else that changes the dice pool are
 *    ordinary modifiers on the quality item, read by DiceHelpers.getModifiers.
 *  - Pierce and Breach are read by Apply Damage; Vicious by Apply Crit.
 *
 * What was missing, and is handled here:
 *
 *  - Cumbersome: the difficulty increase when the wielder's Brawn is short of the rating.
 *  - Unwieldy: the same for Agility.
 *  - Auto-fire: the declared +1 difficulty, as a tick box in the roll dialog.
 *  - A reminder in the roll dialog for the qualities that are rules about WHEN a weapon may fire
 *    (Prepare, Slow-Firing, Limited Ammo), which no dice pool change can express.
 *  - The ACTIVE qualities - the ones triggered by spending advantage or a triumph after the roll
 *    (Auto-fire's extra hits, Blast, Burn, Concussive, Disorient, Ensnare, Guided, Knockdown,
 *    Linked, Stun, Sunder). These are offered by the Spend Results dialog, and where the effect is
 *    mechanical it is applied: a status on the target, strain, or an extra hit that Apply Damage
 *    picks up.
 *
 * Damage itself is deliberately NOT applied from here. Apply Damage is the single place a hit is
 * resolved (soak, Pierce / Breach, vehicle scale, Block / Deflect), and a second path that skipped
 * any of that would disagree with it.
 */
import { applyToTargetActor } from "./gm-bridge.js";
import { STATUS, strainTrack } from "./status-effects.js";
import { activeCombat } from "./combat-turns.js";
import { escapeHTML } from "./html.js";
import TalentAutomation from "./talent-automation.js";
import TalentTactics from "./talent-tactics.js";
import ItemRules from "./item-rules.js";
import GearRules from "./gear-rules.js";
import { isDroid } from "./talent-upgrades.js";
import { workingAttachments } from "./working-attachments.js";
import CreatureSize from "./creature-size.js";
import Sunder from "./sunder.js";
import { shownStat } from "./shown-stat.js";

/**
 * House rule: how often one attack may trigger a weapon's Critical rating. The first gives the Critical, each further
 * one +10 on its roll, so +50 at most (Lethal Blows, Vicious and earlier injuries are on top).
 */
export const CRIT_ACTIVATION_MAX = 6;

/**
 * Canonical quality keys and the names they are recognised by.
 *
 * A name matches when it is the quality's name and nothing else, give or take a rank and the word
 * "Quality": "Burn", "Burn 2", "Burn Quality" and "Burn Quality 2" are all Burn. It is NOT matched
 * on its first word - "Stun Setting" (the weapon may be switched to stun) is a different quality
 * from "Stun 3" (advantage inflicts strain), and reading one as the other offered a Stun activation
 * on weapons that have none. Anything unrecognised is simply left alone.
 */
const QUALITY_ALIASES = [
  ["stundamage", ["stun damage", "stun damage droid only", "stun damage droids only", "stun damage droids"]],
  // recognised only so that it is never mistaken for Stun; nothing is automated for it
  ["stunsetting", ["stun setting"]],
  ["slowfiring", ["slow-firing", "slow firing"]],
  ["limitedammo", ["limited ammo"]],
  ["autofire", ["auto-fire", "auto fire", "autofire"]],
  ["blast", ["blast"]],
  ["burn", ["burn"]],
  ["concussive", ["concussive"]],
  ["cumbersome", ["cumbersome"]],
  ["disorient", ["disorient"]],
  ["ensnare", ["ensnare"]],
  ["guided", ["guided"]],
  ["ion", ["ion"]],
  ["knockdown", ["knockdown"]],
  ["linked", ["linked"]],
  ["prepare", ["prepare"]],
  ["stun", ["stun"]],
  ["sunder", ["sunder"]],
  ["unwieldy", ["unwieldy"]],
  ["vicious", ["vicious"]],
];

/**
 * The active qualities: what they cost, how often they can be triggered on one attack, whether they
 * need the attack to have hit, and what they act on.
 *
 * `advantage` is the standard cost; every one of them can instead be paid for with a single triumph.
 * `personal` marks the ones that act on a body - knocked prone, staggered, disoriented, strain -
 * and so are not offered when the attack was made against a vehicle.
 */
const ACTIVE_QUALITIES = {
  autofire: { advantage: 2, max: null, when: "hit", needsDeclared: true },
  linked: { advantage: 2, max: "rank", when: "hit" },
  blast: { advantage: 2, missAdvantage: 3, max: 1, when: "any", target: true },
  burn: { advantage: 2, max: 1, when: "hit", target: true },
  concussive: { advantage: 2, max: 1, when: "hit", target: true, personal: true },
  disorient: { advantage: 2, max: 1, when: "hit", target: true, personal: true },
  ensnare: { advantage: 2, max: 1, when: "hit", target: true },
  knockdown: { advantage: 2, perSilhouette: true, max: 1, when: "hit", target: true, personal: true },
  stun: { advantage: 2, max: 1, when: "hit", target: true, personal: true },
  sunder: { advantage: 1, max: null, when: "hit", target: true },
  guided: { advantage: 3, max: 1, when: "miss" },
};

function normalizeName(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A quality's name with any rank and any "Quality" taken off, lower case: "Burn Quality 2" -> "burn".
 * @param {string} name
 * @returns {string}
 */
export function bareQualityName(name) {
  return normalizeName(name)
    .split(" ")
    .filter((word) => word && word !== "quality" && !/^[0-9]+$/.test(word))
    .join(" ");
}

/**
 * Whether a weapon's damage is already final, so an attack with it does not add the roll's successes.
 * Set on devices whose damage was settled by the check that built them (apps/improvised-detonation.js).
 * Works on a live Item and on the copy embedded in an attack's chat message alike.
 * @param {Item|object} item
 * @returns {boolean}
 */
export function hasFixedDamage(item) {
  return Boolean(item?.flags?.starwarsffg?.fixedDamage);
}

export function canonicalQuality(name) {
  const bare = bareQualityName(name);
  if (!bare) return null;
  for (const [key, aliases] of QUALITY_ALIASES) {
    if (aliases.includes(bare)) return key;
  }
  return null;
}

/**
 * A target's silhouette: a vehicle's own, or a creature's when its sheet, species or an ability states
 * one (helpers/creature-size.js). For everything else the token's footprint in grid
 * squares stands in for it - a 2x2 token is treated as silhouette 2 - rounded down, so a token that
 * is merely drawn a little large is never charged for.
 * @param {?Actor} actor
 * @returns {number} 1 or more
 */
function silhouetteOf(actor) {
  const recorded = Number(actor?.system?.stats?.silhouette?.value);
  if (Number.isFinite(recorded) && recorded > 0) return recorded;
  const creature = CreatureSize.recorded(actor);
  if (creature !== null) return Math.max(1, creature);
  const token = actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
  const footprint = Math.max(Number(token?.width) || 1, Number(token?.height) || 1);
  return Math.max(1, Math.floor(footprint));
}

export default class WeaponQualities {
  /** @returns {boolean} whether the GM has the feature switched on */
  static get enabled() {
    return game.settings.get("starwarsffg", "enableWeaponQualities");
  }

  /**
   * The recognised qualities on a weapon, keyed canonically, with ranks summed across the weapon's
   * own qualities and the active modifications of its attachments - the same aggregation the item
   * sheet shows ("Burn 3" rather than "Burn 1" plus "Burn 2 from an attachment").
   *
   * Works on a live Item and on the plain copy embedded in an attack's chat message alike.
   *
   * @param {Item|object} item
   * @returns {Object<string, {key: string, name: string, rank: number, configured: boolean}>}
   */
  static qualities(item) {
    const system = item?.system ?? {};
    const found = {};
    const less = {};
    const visit = (mod) => {
      if (!mod) return;
      const rank = Number(mod.system?.rank);
      // one that takes some away (a Weapon Harness's Cumbersome -2) counts even where it is not listed
      if (mod.system?.showInQualities === false && !(rank < 0)) return;
      const key = canonicalQuality(mod.name);
      if (!key) return;
      if (rank < 0) {
        less[key] = (less[key] ?? 0) + rank;
        return;
      }
      const entry = (found[key] ??= { key, name: String(mod.name ?? key).replace(/<[^>]*>/g, "").trim(), rank: 0, configured: false });
      entry.rank += Number.isFinite(rank) && rank > 0 ? rank : 0;
      // A quality the GM has given modifiers of its own already does whatever it is meant to do;
      // nothing here should then be layered on top of it.
      if (Object.keys(mod.system?.attributes ?? {}).length) entry.configured = true;
    };
    // a quality switched off on the weapon itself (Delicate Circuits while damaged) does nothing
    for (const mod of system.itemmodifier ?? []) if (mod?.system?.active !== false) visit(mod);
    for (const attachment of workingAttachments(item)) {
      for (const mod of attachment?.system?.itemmodifier ?? []) {
        if (mod?.system?.active) visit(mod);
      }
    }
    // An unranked quality (Auto-fire, Knockdown) stores no rank; treat its presence as rank 1.
    for (const entry of Object.values(found)) {
      entry.rank = Math.max(1, entry.rank) + (less[entry.key] ?? 0);
      if (entry.rank < 1) delete found[entry.key];
    }
    // Easily Overheated: "may not gain the Auto-Fire quality by any means" (helpers/item-rules.js)
    if (item?.flags?.starwarsffg?.noAutoFire) delete found.autofire;
    return found;
  }

  /**
   * The qualities a weapon in hand attacks with: its own and those of the special ammo loaded in it
   * (integrations/special-ammo.js, which imports this file). The copy on a card has the ammo's already.
   */
  static fired(item) {
    return this.qualities(game.ffg?.SpecialAmmo?.withAmmo(item) ?? item);
  }

  /**
   * Cumbersome X: each point the wielder's Brawn falls short of X adds a difficulty die to every
   * check made with the weapon. Burly lowers X for whoever wields it (helpers/talent-automation.js).
   *
   * @param {?Item} item
   * @param {?object} actorData  the wielder's `system` data
   * @param {object} [options]
   * @param {?Actor} [options.wielder]  who holds the weapon, when it is not its owner's own item
   * @param {boolean} [options.burly=true]  false: what it would be without Burly
   * @returns {number} difficulty dice to add
   */
  static cumbersomePenalty(item, actorData, { wielder = item?.actor, burly = true } = {}) {
    if (item?.type !== "weapon" || !this.enabled) return 0;
    const cumbersome = this.fired(item).cumbersome;
    if (!cumbersome || cumbersome.configured) return 0;
    const brawn = Number(actorData?.characteristics?.Brawn?.value);
    if (!Number.isFinite(brawn)) return 0;
    const rank = burly ? TalentAutomation.burly(wielder, cumbersome.rank) : cumbersome.rank;
    return Math.max(0, rank - brawn);
  }

  /** Unwieldy X: as Cumbersome, for the wielder's Agility. Burly does nothing for it. */
  static unwieldyPenalty(item, actorData) {
    if (item?.type !== "weapon" || !this.enabled) return 0;
    const unwieldy = this.fired(item).unwieldy;
    if (!unwieldy || unwieldy.configured) return 0;
    const agility = Number(actorData?.characteristics?.Agility?.value);
    return Number.isFinite(agility) ? Math.max(0, unwieldy.rank - agility) : 0;
  }

  /** The difficulty dice a weapon adds for a wielder too weak or too clumsy for it: Cumbersome and Unwieldy. */
  static handlingPenalty(item, actorData) {
    return this.cumbersomePenalty(item, actorData) + this.unwieldyPenalty(item, actorData);
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  /**
   * Add the quality panel to the roll dialog: what was applied for the wielder, the Auto-fire tick
   * box, and reminders for qualities that restrict when the weapon can be used. Called on every
   * render of the dialog; renders nothing when there is nothing to say.
   *
   * @param {RollBuilderFFG} app
   * @param {jQuery} html
   */
  static decorateRollBuilder(app, html) {
    const item = app?.roll?.item;
    if (!item || !["weapon", "shipweapon"].includes(item.type) || !this.enabled) return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    // Other panels (attack options, Talents, second weapon, improvised weapons, Called Shot) share the
    // .ffg-quality-panel look, so this one carries its own marker and looks only for that. An exclusion
    // list missed the Talents panel, which is drawn first, and hid Auto-fire and Cumbersome whenever a
    // talent option was offered.
    if (!anchor) return;
    // drawn again when other ammo is picked: in the place of the old one
    const old = root.querySelector(".ffg-weapon-qualities");
    const qualities = this.fired(item);
    const lines = [];
    const note = (icon, text) => lines.push(`<div class="ffg-quality-line"><i class="${icon}"></i><span>${escapeHTML(text)}</span></div>`);

    const actorData = app.roll.data?.data ?? app.roll.data?.document?.system;
    const wielder = item.actor ?? app.roll.data?.document ?? null;
    const penalty = this.cumbersomePenalty(item, actorData, { wielder });
    if (penalty < this.cumbersomePenalty(item, actorData, { burly: false })) {
      note("fa-solid fa-weight-hanging", game.i18n.format(`SWFFG.Qualities.RollDialog.${penalty > 0 ? "CumbersomeBurly" : "CumbersomeBurlyNone"}`, {
        rank: qualities.cumbersome.rank,
        lowered: TalentAutomation.burly(wielder, qualities.cumbersome.rank),
        brawn: Number(actorData?.characteristics?.Brawn?.value) || 0,
        count: penalty,
      }));
    } else if (penalty > 0) {
      note("fa-solid fa-weight-hanging", game.i18n.format("SWFFG.Qualities.RollDialog.Cumbersome", {
        rank: qualities.cumbersome.rank,
        brawn: Number(actorData?.characteristics?.Brawn?.value) || 0,
        count: penalty,
      }));
    }
    const clumsy = this.unwieldyPenalty(item, actorData);
    if (clumsy > 0) {
      note("fa-solid fa-weight-hanging", game.i18n.format("SWFFG.Qualities.RollDialog.Unwieldy", {
        rank: qualities.unwieldy.rank,
        agility: Number(actorData?.characteristics?.Agility?.value) || 0,
        count: clumsy,
      }));
    }
    // in combat the timing panel says where the first two stand (helpers/weapon-timing.js)
    for (const key of activeCombat() ? ["limitedammo"] : ["prepare", "slowfiring", "limitedammo"]) {
      if (!qualities[key]) continue;
      // a weapon given another magazine size holds that many (integrations/special-ammo.js)
      const rank = (key === "limitedammo" && game.ffg?.SpecialAmmo?.magazineSize(item)) || qualities[key].rank;
      note("fa-solid fa-triangle-exclamation", game.i18n.format(`SWFFG.Qualities.RollDialog.${key}`, { rank }));
    }
    if (qualities.linked) note("fa-solid fa-link", game.i18n.format("SWFFG.Qualities.RollDialog.linked", { rank: qualities.linked.rank }));

    const autofire = qualities.autofire
      ? `<label class="ffg-quality-autofire"><input type="checkbox" ${app._autoFire ? "checked" : ""} /> ${escapeHTML(game.i18n.localize("SWFFG.Qualities.RollDialog.AutoFire"))}</label>`
      : "";

    if (!lines.length && !autofire) return void old?.remove();

    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-weapon-qualities";
    panel.innerHTML = `${autofire}${lines.join("")}`;
    if (old) old.replaceWith(panel);
    else anchor.before(panel);

    panel.querySelector(".ffg-quality-autofire input")?.addEventListener("change", (event) => {
      const wanted = event.currentTarget.checked;
      if (wanted === Boolean(app._autoFire)) return;
      app._autoFire = wanted;
      this.addAutoFire(app, wanted ? 1 : -1);
      app._initializeInputs(html);
    });
  }

  /**
   * Declared Auto-fire's dice, on the dialog's pool or (`sign` -1) off it. A pool built again needs them once more.
   * @param {RollBuilderFFG} app
   */
  static addAutoFire(app, sign = 1) {
    const item = app.roll?.item;
    // Rain of Death: declared Auto-fire adds no difficulty this turn (helpers/talent-tactics.js)
    if (!TalentTactics.ignoresAutoFire(app.roll?.data?.document) && !GearRules.freeAutoFire(app.options?.crewVehicle ?? item?.actor)) app.dicePool.difficulty = Math.max(0, app.dicePool.difficulty + sign);
    // Poor Recoil: setback per rank on an Auto-fire attack (flags.starwarsffg.poorRecoil, helpers/item-rules.js)
    const recoil = Math.max(0, Math.trunc(Number(item?.flags?.starwarsffg?.poorRecoil)) || 0);
    if (recoil) app.dicePool.setback = Math.max(0, app.dicePool.setback + sign * recoil);
  }

  /* -------------------------------------------- */
  /*  Attack context                              */
  /* -------------------------------------------- */

  /**
   * What an attack's chat message says about the weapon that made it.
   *
   * A two-weapon attack (helpers/two-weapon.js) has a second weapon on the roll: `weapon` "second"
   * reads that one. It only counts as hitting once its hit was bought on Spend Results.
   * @param {ChatMessage} message
   * @param {"primary"|"second"} [weapon="primary"]
   * @returns {?object} null when the message is not a weapon attack (or has no second weapon)
   */
  static attackContext(message, weapon = "primary") {
    const roll = message?.rolls?.find?.((r) => r?.ffg && typeof r.ffg === "object");
    const second = weapon === "second";
    const item = second ? roll?.twoWeapon?.data : roll?.data;
    if (!item || !["weapon", "shipweapon"].includes(item.type)) return null;
    const system = item.system ?? {};
    const successes = Number(roll.ffg.success) || 0;
    return {
      item,
      // the loaded ammo's record (integrations/special-ammo.js), whose rules count with the weapon's (item-rules.js)
      ammo: (second ? roll?.twoWeapon?.specialAmmo : roll?.specialAmmo) ?? null,
      name: item.name ?? "",
      baseDamage: shownStat(system.damage),
      crit: shownStat(system.crit),
      successes,
      // what the roll adds to the damage: nothing for a device whose damage is already final
      damageSuccesses: hasFixedDamage(item) ? 0 : successes,
      hit: successes > 0 && (!second || Number(message.flags?.starwarsffg?.spend?.secondHits) > 0),
      qualities: this.qualities(item),
      // Auto-fire is declared for the primary weapon only
      autofireDeclared: second ? false : message.flags?.starwarsffg?.attack?.autofire,
      weapon: second ? "second" : "primary",
      pair: Boolean(roll?.twoWeapon?.data),
    };
  }

  /**
   * The options Spend Results offers for this attack's active qualities.
   * @param {ChatMessage} message
   * @param {?Actor} [targetActor]  the attack's target, when known (Knockdown's cost depends on it)
   * @param {"primary"|"second"} [weapon="primary"]  which weapon of a two-weapon attack
   * @returns {object[]} option definitions in the shape SpendResults expects
   */
  static spendOptions(message, targetActor = null, weapon = "primary") {
    if (!this.enabled) return [];
    const context = this.attackContext(message, weapon);
    if (!context) return [];
    // a two-weapon attack names the weapon on each option, and keeps the second's apart
    const suffix = context.pair ? ` (${context.name})` : "";
    const prefix = context.weapon === "second" ? "quality2" : "quality";

    // the attacker's talents for Blast: Master Grenadier's cheaper activation, Powerful Blast's damage
    const attacker = TalentAutomation.attacker(message);
    const grenadier = TalentAutomation.blastDiscount(attacker);
    context.blastBonus = TalentAutomation.blastBonus(attacker, context.item);

    const options = [];
    for (const [key, definition] of Object.entries(ACTIVE_QUALITIES)) {
      const quality = context.qualities[key];
      if (!quality) continue;
      if (definition.when === "hit" && !context.hit) continue;
      if (definition.when === "miss" && context.hit) continue;
      // Auto-fire only generates extra hits when it was declared (and paid for with the extra
      // difficulty) before the roll. Messages rolled before that was recorded are given the
      // benefit of the doubt.
      if (definition.needsDeclared && context.autofireDeclared === false) continue;
      if (definition.personal && targetActor?.type === "vehicle") continue;

      let advantage = definition.advantage;
      if (key === "blast" && !context.hit) advantage = definition.missAdvantage;
      // a Blast bought on a miss reaches the original target too
      const missBlast = key === "blast" && !context.hit;
      let description = game.i18n.format(`SWFFG.Spend.Quality.${key}.${missBlast ? "DescriptionMiss" : "Description"}`, this._qualityData(context, key, quality.rank));
      if (key === "blast" && grenadier) {
        advantage = Math.max(1, advantage - grenadier);
        description += ` ${game.i18n.localize("SWFFG.TalentAutomation.MasterGrenadier")}`;
      }
      if (definition.perSilhouette) {
        const silhouette = silhouetteOf(targetActor);
        advantage += silhouette - 1;
        // say where the higher price came from, since nothing on the sheet shows it
        if (silhouette > 1) description += ` ${game.i18n.format("SWFFG.Spend.Quality.Silhouette", { silhouette })}`;
      }
      // the weapon's (or its ammo's) own cheaper or dearer activation, and the target's gear (helpers/item-rules.js)
      const itemDelta = ItemRules.costDelta(context.item, context.ammo, targetActor, key);
      if (itemDelta) {
        advantage = Math.max(1, advantage + itemDelta);
        description += ` ${game.i18n.format("SWFFG.ItemRules.Cost", { delta: itemDelta > 0 ? `+${itemDelta}` : String(itemDelta) })}`;
      }
      // the target stands in Heavy Stance (helpers/talent-tactics.js)
      const stance = TalentTactics.stanceCost(targetActor);
      if (stance) {
        advantage += stance;
        description += ` ${game.i18n.localize("SWFFG.TalentTactics.StanceCost")}`;
      }

      const ranked = quality.rank > 1 || ["blast", "burn", "concussive", "disorient", "ensnare", "linked", "stun", "guided"].includes(key);
      options.push({
        id: `${prefix}-${key}`,
        group: "weapon",
        title: game.i18n.format("SWFFG.Spend.Quality.Activate", { quality: ranked ? `${game.i18n.localize(`SWFFG.Qualities.Name.${key}`)} ${quality.rank}` : game.i18n.localize(`SWFFG.Qualities.Name.${key}`) }) + suffix,
        description,
        costs: { advantage, triumph: 1 },
        max: definition.max === "rank" ? quality.rank : definition.max,
        target: definition.target ? "target" : null,
        automation: { type: "quality", quality: key, rank: quality.rank, weapon: context.weapon },
      });
    }
    return options;
  }

  static _qualityData(context, key, rank) {
    return {
      rank,
      weapon: context.name,
      damage: key === "blast" ? rank + (context.hit ? context.damageSuccesses : 0) + (context.blastBonus ?? 0) : context.baseDamage,
    };
  }

  /**
   * Carry out an activated quality.
   *
   * @param {ChatMessage} message          the attack
   * @param {object} automation            `{quality, rank}` from the option
   * @param {?{actor: Actor, name: string}} target
   * @returns {Promise<{summary: string, extraHits?: number, secondHits?: number}>}
   */
  static async applyQuality(message, automation, target) {
    const context = this.attackContext(message, automation.weapon === "second" ? "second" : "primary");
    if (!context) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NotAnAttack"));
    const key = automation.quality;
    const rank = Math.max(1, Number(automation.rank) || 1);
    // Powerful Blast's damage, as on the option (spendOptions): the summary must name the same figure
    if (key === "blast") context.blastBonus = TalentAutomation.blastBonus(TalentAutomation.attacker(message), context.item);
    const data = { ...this._qualityData(context, key, rank), target: target?.name ?? game.i18n.localize("SWFFG.Spend.Target.Unknown") };
    const summary = (suffix = "Summary") => game.i18n.format(`SWFFG.Spend.Quality.${key}.${suffix}`, data);

    // an extra hit of the weapon that has the quality (two-weapon attacks count the second weapon's apart)
    // and fires one more round (integrations/special-ammo.js, table ruling)
    if (key === "autofire" || key === "linked") {
      const rounds = (await game.ffg?.SpecialAmmo?.extraRound(message.rolls.find((r) => r?.ffg), context.weapon)) ?? null;
      const text = rounds ? `${summary()} ${game.i18n.format("SWFFG.SpecialAmmo.Rounds.Extra", { weapon: rounds.name })}` : summary();
      return { summary: text, rounds, ...(context.weapon === "second" ? { secondHits: 1 } : { extraHits: 1 }) };
    }
    // Blast's damage is dealt from the card's Apply Blast button (helpers/blast.js)
    if (key === "blast") return { summary: summary(context.hit ? "Summary" : "SummaryMiss") };
    if (key === "guided") {
      const { default: WeaponTiming } = await import("./weapon-timing.js");
      await WeaponTiming.guided(message, target, rank, context.weapon);
      return { summary: summary() };
    }
    // Sunder: one of the target's items, picked, one step - or a card asking whether it is resisted (helpers/sunder.js)
    if (key === "sunder") {
      const result = await Sunder.strike(message, target, context);
      return { summary: result?.summary ?? summary() };
    }

    const actor = target?.actor;
    if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));

    // gear that shrugs Burn or Disorient off, or shortens them (helpers/gear-rules.js)
    const resists = GearRules.resists(actor, key);
    if (resists.immune) return { summary: game.i18n.format("SWFFG.GearRules.Done.immune", { name: target.name, item: resists.immune }) };
    const lasts = Math.max(1, rank - resists.less);

    const applyStatus = async (status) => {
      const result = await applyToTargetActor(actor, { type: "status", status });
      if (!result) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    };

    switch (key) {
      case "burn":
        await applyStatus({
          statusId: STATUS.burning,
          name: game.i18n.format("SWFFG.Spend.Quality.burn.EffectName", data),
          rounds: lasts,
          flags: { quality: key },
        });
        break;
      case "concussive":
        await applyStatus({
          key: "staggered",
          name: game.i18n.localize("SWFFG.Status.Staggered"),
          img: "icons/svg/daze.svg",
          rounds: lasts,
        });
        break;
      case "disorient":
        await applyStatus({ statusId: STATUS.disoriented, rounds: lasts });
        break;
      case "ensnare":
        // flagged: a GM's Destiny Point cannot contest it (apps/gm-destiny.js)
        await applyStatus({ statusId: STATUS.immobilized, rounds: rank, flags: { quality: key } });
        break;
      case "knockdown":
        await applyStatus({ statusId: STATUS.prone });
        break;
      case "stun": {
        // Strain, or wounds for the adversaries (minions, rivals) that take strain that way.
        const track = strainTrack(actor, true);
        if (!track) throw new Error(summary("NoTrack"));
        const result = await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: rank });
        if (!result) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
        return { summary: summary(track === "wounds" ? "SummaryWounds" : "Summary") };
      }
    }
    return { summary: summary() };
  }

  /**
   * Which track Apply Damage should open on for this weapon: strain for a Stun Damage weapon, and
   * system strain for an Ion weapon striking a vehicle.
   * @param {object} itemData   the weapon data embedded in the attack's chat message
   * @param {boolean} vehicleTarget
   * @returns {"wounds"|"strain"}
   */
  static defaultDamagePool(itemData, vehicleTarget, target = null) {
    if (!this.enabled) return "wounds";
    const qualities = this.qualities(itemData);
    if (vehicleTarget) return qualities.ion ? "strain" : "wounds";
    if (qualities.stundamage && /droid|antique/i.test(qualities.stundamage.name) && target) return isDroid(target) ? "strain" : "wounds";
    return qualities.stundamage ? "strain" : "wounds";
  }
}
