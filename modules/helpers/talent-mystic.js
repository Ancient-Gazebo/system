/**
 * Talent Automation for the Mystic beta folios' talents (same toggle as helpers/talent-automation.js). Written
 * for the Rene data set's wording; talents are found by name, so another set's talent of the same name works
 * the same way.
 *
 *   Character Pilot ("tm-..." entries)
 *     Close Confidant          once per round, strain up to Force rating: an ally's next social check gets as many
 *                              boost dice (short; Improved: medium, and once per session a combined Force power check)
 *     Strong Roots             once per round, strain up to Athletics ranks: as many setback on the next melee
 *                              attack at the character. Improved: that attack (or an opposed Athletics check)
 *                              failing offers prone + Disoriented for the encounter on a card
 *     Doomed To Fail           Hard Perception / Vigilance on a foe within medium range, each foe once per session
 *     Overwhelming Visions     Discipline vs. Discipline with the Force dice; Immobilized
 *     Nature's Balance         once per session, Force dice only: soak +2 and / or Critical ratings -1
 *     Power From Beyond        a committed Force die: Cunning as damage on one hit of each attack (Apply Damage)
 *     Primal Wrath             once per encounter, a Destiny Point: wounds to everyone within short range
 *     Spiritual Weapon         choosing the weapon; Improved: a pip or a success on the next attack
 *     Sphere of Influence      committed Force dice: advantage on own social checks, threat on foes' in range
 *     Naturopath (Improved)    a Destiny Point: wounds healed at the start of each of the patient's turns
 *   Roll dialog (Talents panel): Alone With The Force, Force of Personality, and the markers a check may use
 *   Roll cards: Reversal of Fate, Display of Power, the Spiritual Weapon's Supreme qualities
 *   Spend Results: Sphere of Influence (Improved), Overwhelming Visions
 *   Recover Strain: Unnatural Vitality
 *
 * "Force rating" is the dice not committed: committing a die lowers the rating while it lasts. A talent that
 * commits dice raises `forcePool.value` and leaves a marker with `flags.starwarsffg.dice`; it counts only while
 * that many dice are still committed, and goes when they are taken back on the sheet.
 */
import DiceHelpers from "./dice-helpers.js";
import DestinySession from "./destiny-session.js";
import ForcePoints from "./force-points.js";
import ItemHelpers from "./item-helpers.js";
import RangeBands from "./range-bands.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import { workingAttachments } from "./working-attachments.js";
import { askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, mark, oneTarget, rankOf, recover, rollTalentCheck, skillChanges, spendForcePips, warnBand } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { MARKER, STATUS, findStatusEffect } from "./status-effects.js";
import { activeCombat, atTurnStart, currentCombatant, isActorsTurn, turnKey } from "./combat-turns.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { DicePoolFFG } from "../dice/pool.js";
import { escapeHTML } from "./html.js";
import TextTalents from "./text-talents.js";
import CheckOutcome from "../dice/check-outcome.js";

const { DialogV2 } = foundry.applications.api;

const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const BANDS = ["engaged", "short", "medium", "long", "extreme"];
const MODIFIERS = ["Boost", "Light", "Dark"];

/** The markers' `tool` keys. */
export const MMARK = Object.freeze({
  closeConfidant: "talent-tm-close-confidant",
  strongRoots: "talent-tm-strong-roots",
  sphere: "talent-tm-sphere-of-influence",
  doomed: "talent-tm-doomed-to-fail",
  doomedThreat: "talent-tm-doomed-to-fail-threat",
  visions: "talent-tm-overwhelming-visions",
  balanceSoak: "talent-tm-natures-balance-soak",
  balanceCrit: "talent-tm-natures-balance-crit",
  beyond: "talent-tm-power-from-beyond",
  spiritPower: "talent-tm-spiritual-weapon",
  spiritHeld: "talent-tm-spiritual-weapon-supreme",
  naturopath: "talent-tm-naturopath",
});

/** The markers that hold committed Force dice. */
const COMMITS = [MMARK.sphere, MMARK.beyond, MMARK.spiritHeld];

const IMG = {
  ally: "icons/svg/upgrade.svg",
  roots: "icons/svg/oak.svg",
  sphere: "icons/svg/aura.svg",
  doom: "icons/svg/skull.svg",
  visions: "icons/svg/eye.svg",
  soak: "icons/svg/shield.svg",
  crit: "icons/svg/blood.svg",
  beyond: "icons/svg/lightning.svg",
  sword: "icons/svg/sword.svg",
  heal: "icons/svg/regen.svg",
};

/** What Spiritual Weapon (Supreme) may grant. */
const GRANTS = [
  { name: "Burn", rank: 2 },
  { name: "Ensnare", rank: 3 },
  { name: "Linked", rank: 1 },
  { name: "Pierce", rank: 3 },
  { name: "Stun Damage", rank: 0 },
  { name: "Stun", rank: 4 },
];

/** The qualities a Spiritual Weapon gains. The folio's "Deflective" is the Deflection quality. */
const SPIRIT_QUALITIES = [
  { name: "Cortosis" },
  { name: "Defensive", attribute: { modtype: "Stat", mod: "Defence-Melee", value: 1 } },
  { name: "Deflection", aliases: ["deflective"], attribute: { modtype: "Stat", mod: "Defence-Ranged", value: 1 } },
  { name: "Accurate", attribute: { modtype: "Roll Modifiers", mod: "Add Boost", value: 1 } },
];

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const bareName = (name) => String(name ?? "").replace(/<[^>]*>/g, "").replace(/\([^)]*\)/g, "").replace(/\d+\s*$/, "").toLowerCase().replace(/[^a-z]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentMystic.${key}`, data) : game.i18n.localize(`SWFFG.TalentMystic.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
/** "... 3 strain" or, for an actor without a strain track, "... 3 wounds". */
const paid = (count, track) => t(track === "wounds" ? "Paid.Wounds" : "Paid.Strain", { count });

/** The Force dice an actor has not committed. */
export function availableForce(actor) {
  const pool = actor?.system?.stats?.forcePool ?? {};
  return Math.max(0, nat(pool.max) - nat(pool.value));
}

function ffgOf(message) {
  return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object")?.ffg ?? {};
}

/** A marker that holds committed dice, while they are still committed. */
function held(actor, key) {
  const effect = marker(actor, key);
  if (!effect) return null;
  return nat(actor.system?.stats?.forcePool?.value) >= nat(effect.flags.starwarsffg.dice) ? effect : null;
}

async function moveForce(actor, delta) {
  return applyToTargetActor(actor, { type: "damage", path: "system.stats.forcePool.value", delta, floor: true });
}

/** Take a commitment back: the marker first, so the sheet's own clean-up finds nothing to do. */
async function release(actor, key) {
  const effect = marker(actor, key);
  if (!effect) return false;
  const dice = nat(effect.flags.starwarsffg.dice);
  await applyToTargetActor(actor, { type: "remove-marker", key });
  if (dice) await moveForce(actor, -dice);
  return true;
}

/** Whether a weapon is the actor's Spiritual Weapon. */
function isSpiritual(actor, weapon) {
  return Boolean(weapon?.flags?.starwarsffg?.spiritualWeapon) && has(actor, "Spiritual Weapon");
}

/** The actor's Spiritual Weapons that are in hand. */
function wielded(actor) {
  return (actor?.items ?? []).filter((item) => item.type === "weapon" && isSpiritual(actor, item) && ItemHelpers.isEffectivelyEquipped(item));
}

/** The rank a weapon has of a quality, its attachments' included (as weapon-qualities.js counts them); null without it. */
function ownRank(weapon, name) {
  weapon = game.ffg?.SpecialAmmo?.withAmmo(weapon) ?? weapon;
  let rank = null;
  const visit = (mod) => {
    if (bareName(mod?.name) === bareName(name)) rank = (rank ?? 0) + nat(mod.system?.rank);
  };
  for (const mod of Object.values(weapon?.system?.itemmodifier ?? [])) if (mod?.system?.active !== false) visit(mod);
  for (const attachment of workingAttachments(weapon)) for (const mod of attachment?.system?.itemmodifier ?? []) if (mod?.system?.active) visit(mod);
  return rank;
}

/** What a granted quality adds to a weapon: nothing over a better one, the difference over a lesser one. */
function grantFor(weapon, name) {
  const grant = GRANTS.find((entry) => entry.name === name);
  if (!grant) return null;
  const owned = ownRank(weapon, grant.name);
  if (owned === null) return { name: grant.name, rank: grant.rank };
  const rank = grant.rank - owned;
  return grant.rank && rank > 0 ? { name: grant.name, rank } : null;
}

const grantLabel = (name) => {
  const grant = GRANTS.find((entry) => entry.name === name);
  return grant?.rank ? `${grant.name} ${grant.rank}` : name;
};

export default class TalentMystic {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("tm-");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => out.push({ key: `tm-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    const end = (key, talent, marked) => marker(actor, marked) && entry(key, talent, "fa-solid fa-hand-holding", { label: t("EndLabel", { talent }), active: true });

    if (has(actor, "Close Confidant")) entry("closeConfidant", "Close Confidant", "fa-solid fa-comments", { used: used(actor, "Close Confidant", "round") });
    if (has(actor, "Strong Roots")) entry("strongRoots", "Strong Roots", "fa-solid fa-tree", { used: used(actor, "Strong Roots", "round"), active: !!marker(actor, MMARK.strongRoots) });
    if (has(actor, "Doomed To Fail")) entry("doomedToFail", "Doomed To Fail", "fa-solid fa-skull", { action: true });
    if (has(actor, "Overwhelming Visions")) entry("overwhelmingVisions", "Overwhelming Visions", "fa-solid fa-eye", { action: true });
    if (has(actor, "Nature's Balance")) entry("naturesBalance", "Nature's Balance", "fa-solid fa-scale-balanced", { action: true, used: used(actor, "Nature's Balance", "session"), active: !!marker(actor, MMARK.balanceSoak) || !!marker(actor, MMARK.balanceCrit) });
    if (has(actor, "Power From Beyond") && !marker(actor, MMARK.beyond)) entry("powerFromBeyond", "Power From Beyond", "fa-solid fa-bolt", { maneuver: true, used: used(actor, "Power From Beyond", "encounter") });
    end("powerFromBeyondEnd", "Power From Beyond", MMARK.beyond);
    if (has(actor, "Primal Wrath")) entry("primalWrath", "Primal Wrath", "fa-solid fa-paw", { used: used(actor, "Primal Wrath", "encounter") });
    if (has(actor, "Spiritual Weapon")) entry("spiritualWeapon", "Spiritual Weapon", "fa-solid fa-khanda", { label: t("ChooseLabel", { talent: "Spiritual Weapon" }), active: (actor.items ?? []).some((item) => isSpiritual(actor, item)) });
    if (has(actor, "Spiritual Weapon (Improved)")) entry("spiritualPower", "Spiritual Weapon (Improved)", "fa-solid fa-wand-sparkles", { maneuver: true, used: used(actor, "Spiritual Weapon (Improved)", "round"), active: !!marker(actor, MMARK.spiritPower) });
    end("spiritualEnd", "Spiritual Weapon (Supreme)", MMARK.spiritHeld);
    if (has(actor, "Sphere of Influence") && !marker(actor, MMARK.sphere)) entry("sphere", "Sphere of Influence", "fa-solid fa-circle-nodes", { maneuver: true });
    end("sphereEnd", "Sphere of Influence", MMARK.sphere);
    if (has(actor, "Naturopath (Improved)")) entry("naturopath", "Naturopath (Improved)", "fa-solid fa-mortar-pestle");
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const speaker = speakerOf(actor);
    const maneuver = async () => (await (pilot.spendManeuver ?? (async () => true))()) !== false;
    switch (String(fullKey).replace(/^tm-/, "")) {
      case "closeConfidant":
        return this._closeConfidant(actor);
      case "strongRoots": {
        if (!(await mayUse(actor, "Strong Roots", "round"))) return;
        const max = rankOf(actor, "Athletics");
        if (!max) return ui.notifications.warn(t("Errors.NoAthletics"));
        const count = await askCount("Strong Roots", t("Ask.StrongRoots", { max }), max);
        if (!count) return;
        const track = await chargeStrain(actor, count);
        await mark(actor, { key: MMARK.strongRoots, name: t("Marker.StrongRoots", { count }), img: IMG.roots, flags: { count }, life: { thisRound: true } });
        await stampUse(actor, "Strong Roots", "round");
        return postLines([t("Done.StrongRoots", { name: actor.name, count, paid: paid(count, track) })], { speaker, icon: "fa-solid fa-tree" });
      }
      case "doomedToFail":
        return this._doomedToFail(actor, fullKey, pilot);
      case "overwhelmingVisions": {
        const target = oneTarget(actor);
        if (!target) return;
        warnBand(actor, target, "medium");
        return rollTalentCheck(actor, {
          key: fullKey,
          talent: "Overwhelming Visions",
          skills: ["Discipline"],
          opposed: { actor: target.actor, skill: "Discipline" },
          force: availableForce(actor),
          swap: true,
          pilot,
          data: { targetUuid: target.document.uuid, targetName: target.name },
        });
      }
      case "naturesBalance": {
        if (!(await mayUse(actor, "Nature's Balance", "session"))) return;
        const force = availableForce(actor);
        if (!force) return ui.notifications.warn(t("Errors.NoForce"));
        const talent = "Nature's Balance";
        return DiceHelpers.displayRollDialog(await actor.sheet.getData(), new DicePoolFFG({ force }), `${game.i18n.localize("SWFFG.Rolling")} ${talent}`, talent, { name: talent, type: "forcepower" }, talent, undefined, {
          messageFlags: { talentAction: { key: fullKey, talent, actorUuid: actor.uuid, pips: true } },
          onRolled: async () => {
            await stampUse(actor, talent, "session");
            await pilot.spendAction?.();
          },
        });
      }
      case "powerFromBeyond": {
        if (!(await mayUse(actor, "Power From Beyond", "encounter"))) return;
        if (!availableForce(actor)) return ui.notifications.warn(t("Errors.NoForce"));
        if (!(await maneuver())) return;
        await moveForce(actor, 1);
        await mark(actor, { key: MMARK.beyond, name: t("Marker.PowerFromBeyond"), img: IMG.beyond, flags: { dice: 1 } });
        await stampUse(actor, "Power From Beyond", "encounter");
        return postLines([t("Done.PowerFromBeyond", { name: actor.name, damage: charOf(actor, "Cunning") })], { speaker, icon: "fa-solid fa-bolt" });
      }
      case "powerFromBeyondEnd":
        return this._end(actor, "Power From Beyond", MMARK.beyond);
      case "spiritualEnd":
        return this._end(actor, "Spiritual Weapon (Supreme)", MMARK.spiritHeld);
      case "sphereEnd":
        return this._end(actor, "Sphere of Influence", MMARK.sphere);
      case "primalWrath": {
        const lines = await this._primalWrath(actor);
        return lines ? postLines(lines, { speaker, icon: "fa-solid fa-paw" }) : null;
      }
      case "spiritualWeapon":
        return this._chooseWeapon(actor);
      case "spiritualPower": {
        if (!wielded(actor).length) return ui.notifications.warn(t("Errors.NotWielding"));
        if (!(await mayUse(actor, "Spiritual Weapon (Improved)", "round"))) return;
        const symbol = await this._pick("Spiritual Weapon (Improved)", t("Ask.SpiritualPower"), ["Light", "Dark", "Success"].map((value) => ({ value: value.toLowerCase(), label: t(`Symbol.${value}`) })));
        if (!symbol || !(await maneuver())) return;
        const track = await chargeStrain(actor, 2);
        const label = this._symbolLabel(symbol);
        await mark(actor, { key: MMARK.spiritPower, name: t("Marker.SpiritualPower", { symbol: label }), img: IMG.sword, flags: { symbol }, life: { untilEndOfTurn: true, turnOf: actor.uuid } });
        await stampUse(actor, "Spiritual Weapon (Improved)", "round");
        return postLines([t("Done.SpiritualPower", { name: actor.name, symbol: label, paid: paid(2, track) })], { speaker, icon: "fa-solid fa-khanda" });
      }
      case "sphere": {
        const ranks = talentRanks(actor, "Sphere of Influence");
        const max = Math.min(ranks, availableForce(actor));
        if (!max) return ui.notifications.warn(t("Errors.NoForce"));
        const count = await askCount("Sphere of Influence", t("Ask.Sphere", { max }), max);
        if (!count || !(await maneuver())) return;
        await moveForce(actor, count);
        await mark(actor, { key: MMARK.sphere, name: t("Marker.Sphere", { count }), img: IMG.sphere, flags: { dice: count } });
        return postLines([t("Done.Sphere", { name: actor.name, count, band: this._bandLabel(this._sphereBand(actor)) })], { speaker, icon: "fa-solid fa-circle-nodes" });
      }
      case "naturopath":
        return this._naturopathPilot(actor);
    }
    return null;
  }

  static async _end(actor, talent, key) {
    if (await release(actor, key)) return postLines([t("Done.Ended", { name: actor.name, talent })], { speaker: speakerOf(actor), icon: "fa-solid fa-hand-holding" });
  }

  /** One value out of a dropdown. @returns {Promise<?string>} */
  static async _pick(title, label, choices, { hint = "" } = {}) {
    const value = await DialogV2.prompt({
      window: { title },
      classes: ["dialog", "starwarsffg"],
      content: `${hint ? `<p class="notes">${escapeHTML(hint)}</p>` : ""}<div class="form-group"><label>${escapeHTML(label)}</label><select name="pick">${choices.map((choice) => `<option value="${escapeHTML(choice.value)}">${escapeHTML(choice.label)}</option>`).join("")}</select></div>`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.pick.value },
      rejectClose: false,
    });
    return typeof value === "string" ? value : null;
  }

  static _symbolLabel(symbol) {
    return t(`Symbol.${symbol[0].toUpperCase()}${symbol.slice(1)}`);
  }

  static _bandLabel(band) {
    return t(`Band.${band}`);
  }

  /* -------------------------------------------- */
  /*  Close Confidant                             */
  /* -------------------------------------------- */

  static async _closeConfidant(actor) {
    if (!(await mayUse(actor, "Close Confidant", "round"))) return;
    const improved = has(actor, "Close Confidant (Improved)");
    const band = improved ? "medium" : "short";
    const max = availableForce(actor);
    if (!max) return ui.notifications.warn(t("Errors.NoForce"));
    const own = tokenOf(actor);
    const allies = own ? tokensNear(own, { side: "ally", band }).filter((token) => token.actor.type !== "vehicle" && token.actor.uuid !== actor.uuid) : [];
    if (!allies.length) return ui.notifications.warn(t("Errors.NoAlly", { band: this._bandLabel(band) }));
    const forceUse = improved && (game.user.isGM || !used(actor, "Close Confidant (Improved)", "session"));
    const answer = await askChoices({
      title: "Close Confidant",
      hint: t("Ask.CloseConfidant"),
      choices: allies.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index === 0 })),
      max: 1,
      extra: `<div class="form-group"><label>${escapeHTML(game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max }))}</label><input type="number" name="count" min="1" max="${max}" value="${max}" /></div>${
        forceUse ? `<div class="form-group"><label>${escapeHTML(t("Ask.CheckKind"))}</label><select name="kind"><option value="social">${escapeHTML(t("Kind.social"))}</option><option value="force">${escapeHTML(t("Kind.force"))}</option></select></div>` : ""
      }`,
    });
    const ally = allies.find((token) => token.document.uuid === answer?.values?.[0]);
    const count = Math.min(max, nat(answer?.form?.count));
    if (!ally || !count) return;
    const kind = answer.form.kind === "force" ? "force" : "social";
    if (kind === "force" && !(await mayUse(actor, "Close Confidant (Improved)", "session"))) return;
    const track = await chargeStrain(actor, count);
    await mark(ally.actor, { key: MMARK.closeConfidant, name: t("Marker.CloseConfidant", { name: actor.name, count, kind: t(`Kind.${kind}`) }), img: IMG.ally, flags: { count, kind, from: actor.name }, life: { thisRound: true } });
    await stampUse(actor, "Close Confidant", "round");
    if (kind === "force") await stampUse(actor, "Close Confidant (Improved)", "session");
    return postLines([t("Done.CloseConfidant", { name: actor.name, ally: ally.name, count, kind: t(`Kind.${kind}`), paid: paid(count, track) })], { speaker: speakerOf(actor), icon: "fa-solid fa-comments" });
  }

  /* -------------------------------------------- */
  /*  Doomed To Fail                              */
  /* -------------------------------------------- */

  /** Whether anyone has already used Doomed To Fail on this character this session. */
  static _wasDoomed(uuid) {
    const period = TalentUses.period("session");
    const actors = new Set([...game.actors, ...(canvas?.tokens?.placeables ?? []).map((token) => token.actor).filter(Boolean)]);
    return [...actors].some((actor) => {
      const record = actor.flags?.starwarsffg?.doomedTargets;
      return record?.period === period && Array.isArray(record.uuids) && record.uuids.includes(uuid);
    });
  }

  static async _doomedToFail(actor, key, pilot) {
    const talent = "Doomed To Fail";
    const target = oneTarget(actor);
    if (!target) return;
    if (TalentUses.enabled && this._wasDoomed(target.actor.uuid)) {
      if (!game.user.isGM) return ui.notifications.warn(t("Errors.AlreadyDoomed", { name: target.name }));
      const again = await DialogV2.confirm({ window: { title: talent }, content: `<p>${escapeHTML(t("Ask.DoomAgain", { name: target.name }))}</p>`, rejectClose: false });
      if (again !== true) return;
    }
    warnBand(actor, target, "medium");
    return rollTalentCheck(actor, {
      key,
      talent,
      skills: ["Perception", "Vigilance"],
      difficulty: 3,
      swap: true,
      pilot,
      data: { targetUuid: target.document.uuid, targetName: target.name },
      after: async () => {
        const period = TalentUses.period("session");
        const record = actor.flags?.starwarsffg?.doomedTargets;
        const uuids = record?.period === period && Array.isArray(record.uuids) ? record.uuids : [];
        if (!uuids.includes(target.actor.uuid)) await actor.update({ "flags.starwarsffg.doomedTargets": { period, uuids: [...uuids, target.actor.uuid] } });
      },
    });
  }

  /* -------------------------------------------- */
  /*  The checks' Apply button                    */
  /* -------------------------------------------- */

  /** @returns {Promise<?{lines: string[], flags?: object}>} */
  static async apply(message, actor, flag, ffg) {
    const key = String(flag.key).replace(/^tm-/, "");
    if (key === "naturesBalance") return this._applyBalance(actor, ffg);
    const token = flag.targetUuid ? await fromUuid(flag.targetUuid).catch(() => null) : null;
    const foe = token?.actor;
    if (!foe) {
      ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      return null;
    }
    if (key === "doomedToFail") {
      const count = 1 + Math.floor((Math.max(1, nat(ffg.success)) - 1) / 2);
      await mark(foe, { key: MMARK.doomed, name: t("Marker.Doomed", { count }), img: IMG.doom, changes: skillChanges(foe, "upgradeDifficulty", count), flags: { from: actor.uuid }, life: { once: true, encounter: true } });
      return { lines: [t("Done.Doomed", { name: token.name, count })] };
    }
    if (key === "overwhelmingVisions") {
      const lines = [];
      let extraTurns = 0;
      const pips = ForcePoints.remaining(message);
      if (pips.light + pips.dark >= 2) {
        const answer = await DialogV2.wait({
          window: { title: "Overwhelming Visions" },
          content: `<p>${escapeHTML(t("Ask.VisionsLonger", { name: token.name, light: pips.light, dark: pips.dark }))}</p>`,
          buttons: [
            { action: "longer", label: t("Ask.VisionsYes"), default: true },
            { action: "plain", label: t("Ask.VisionsNo") },
          ],
          rejectClose: false,
        });
        if (!answer) return null;
        if (answer === "longer") {
          extraTurns = 1;
          lines.push(...(await spendForcePips(message, actor, pips, 2)));
        }
      }
      await mark(foe, { statusId: STATUS.immobilized, flags: { visions: actor.uuid }, life: { untilEndOfNextTurn: true, extraTurns, turnOf: foe.uuid } });
      return { lines: [t(extraTurns ? "Done.VisionsLonger" : "Done.Visions", { name: token.name }), ...lines] };
    }
    return null;
  }

  static async _applyBalance(actor, ffg) {
    const light = nat(ffg.light);
    const dark = nat(ffg.dark);
    const lines = [];
    if (light >= dark) {
      await mark(actor, { key: MMARK.balanceSoak, name: t("Marker.BalanceSoak"), img: IMG.soak, changes: [{ key: "system.stats.soak.value", type: AE_TYPES.ADD, value: "2" }], life: { encounter: true } });
      lines.push(t("Done.BalanceSoak", { name: actor.name }));
    }
    if (dark >= light) {
      await mark(actor, { key: MMARK.balanceCrit, name: t("Marker.BalanceCrit"), img: IMG.crit, life: { encounter: true } });
      lines.push(t("Done.BalanceCrit", { name: actor.name }));
    }
    return { lines };
  }

  /* -------------------------------------------- */
  /*  Primal Wrath                                */
  /* -------------------------------------------- */

  /** @returns {Promise<?string[]>} the chat lines, or null when nothing was done */
  static async _primalWrath(actor) {
    const talent = "Primal Wrath";
    if (!(await mayUse(actor, talent, "encounter"))) return null;
    const own = tokenOf(actor);
    const reached = own ? tokensNear(own, { side: "any", band: "short" }).filter((token) => token.actor.type !== "vehicle" && token.actor.system?.stats?.wounds) : [];
    // two tokens of one linked actor are one character
    const tokens = [...new Map(reached.filter((token) => token.actor.uuid !== actor.uuid).map((token) => [token.actor.uuid, token])).values()];
    if (!tokens.length) {
      ui.notifications.warn(t("Errors.NobodyShort"));
      return null;
    }
    const count = rankOf(actor, "Survival") + availableForce(actor);
    if (!count) {
      ui.notifications.warn(t("Errors.NoWrath"));
      return null;
    }
    const names = tokens.map((token) => token.name).join(", ");
    const sure = await DialogV2.confirm({ window: { title: talent }, content: `<p>${escapeHTML(t("Ask.PrimalWrath", { count, names }))}</p>`, rejectClose: false });
    if (sure !== true) return null;
    const point = await payDestiny(actor);
    await stampUse(actor, talent, "encounter");
    // a minion group is hit once, as a group: its one wound track takes it
    for (const token of tokens) await applyToTargetActor(token.actor, { type: "damage", path: "system.stats.wounds.value", delta: count });
    return [t("Done.PrimalWrath", { name: actor.name, count, names }), DestinySession.spentText(point.side, point.pool)];
  }

  /** The reaction card after Apply Damage (talent-reactions.js): Primal Wrath of the one hit. */
  static damageRows(_message, { target }) {
    const actor = target?.actor;
    if (!this.enabled || !actor || !has(actor, "Primal Wrath") || used(actor, "Primal Wrath", "encounter")) return [];
    return [{ reaction: "tm-primalWrath", actorUuid: actor.uuid, label: t("Card.PrimalWrath", { name: target.name }) }];
  }

  /** @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async react(row, actor) {
    if (row.reaction === "tm-primalWrath") return (await this._primalWrath(actor)) ?? false;
    if (row.reaction === "tm-strongRoots") {
      const foe = await fromUuid(row.foeUuid).catch(() => null);
      if (!foe) return false;
      await mark(foe, { statusId: STATUS.prone });
      await mark(foe, { statusId: STATUS.disoriented, life: { encounter: true } });
      return [t("Done.RootsFail", { name: actor.name, foe: row.foeName })];
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  Spiritual Weapon                            */
  /* -------------------------------------------- */

  static async _chooseWeapon(actor) {
    const talent = "Spiritual Weapon";
    const weapons = actor.items.filter((item) => item.type === "weapon");
    const current = weapons.filter((item) => item.flags?.starwarsffg?.spiritualWeapon);
    const choices = weapons.filter((item) => !current.includes(item));
    if (!choices.length) return ui.notifications.warn(t("Errors.NoWeapon"));
    const id = await this._pick(talent, t("Ask.Weapon"), choices.map((item) => ({ value: item.id, label: item.name })), {
      hint: current.length ? t("Ask.WeaponAgain", { name: current.map((item) => item.name).join(", ") }) : t("Ask.WeaponHint"),
    });
    const item = actor.items.get(id);
    if (!item) return;
    for (const old of current) await this._unbless(old);
    await this._bless(item);
    const lines = [t("Done.SpiritualWeapon", { name: actor.name, weapon: item.name })];
    if (current.length) lines.push(t("Done.SpiritualWeaponOld", { weapon: current.map((old) => old.name).join(", ") }));
    return postLines(lines, { speaker: speakerOf(actor), icon: "fa-solid fa-khanda" });
  }

  static _modifierList(item) {
    const mods = foundry.utils.deepClone(item._source.system?.itemmodifier ?? []);
    return Array.isArray(mods) ? mods : Object.values(mods ?? {});
  }

  /** Give a weapon its qualities, and remember on it what was added so a new choice can take them back. */
  static async _bless(item) {
    const { default: ImprovisedWeapons } = await import("./improvised-weapons.js");
    const mods = this._modifierList(item);
    const changed = [];
    const fresh = [];
    let stamp = Date.now();
    for (const quality of SPIRIT_QUALITIES) {
      const names = [normalize(quality.name), ...(quality.aliases ?? [])];
      const found = mods.find((mod) => names.includes(bareName(mod?.name)) && mod?.system?.active !== false);
      if (found) {
        // Cortosis has no rating: a weapon that has it already gains nothing
        if (!quality.attribute) continue;
        found._id ??= foundry.utils.randomID();
        found.system.rank = Math.max(1, nat(found.system.rank)) + 1;
        changed.push({ id: found._id, name: quality.name, raised: true });
        continue;
      }
      const entry = await ImprovisedWeapons._qualityEntry(quality.name, 1, "weapon");
      // no quality of that name in the world or a compendium: the modifier it stands for
      if (quality.attribute && !Object.keys(entry.system.attributes).length) entry.system.attributes = { [`attr${++stamp}`]: { ...quality.attribute } };
      mods.push(entry);
      fresh.push(entry);
      changed.push({ id: entry._id, name: quality.name, raised: false });
    }
    await item.update({ "system.itemmodifier": mods, "flags.starwarsffg.spiritualWeapon": { added: changed } });
    if (fresh.length) await ItemHelpers.createMissingModifierEffects(item, fresh);
    await ItemHelpers.syncAEStatus(item, item.effects);
  }

  static async _unbless(item) {
    const added = item.flags?.starwarsffg?.spiritualWeapon?.added ?? [];
    let mods = this._modifierList(item);
    const gone = [];
    for (const change of added) {
      const mod = mods.find((entry) => entry?._id === change.id);
      if (!mod) continue;
      const rank = nat(mod.system?.rank);
      if (rank > 1) mod.system.rank = rank - 1;
      else if (!change.raised) {
        gone.push(...Object.keys(mod.system?.attributes ?? {}));
        mods = mods.filter((entry) => entry !== mod);
      }
    }
    await item.update({ "system.itemmodifier": mods });
    const effects = item.effects.filter((effect) => gone.includes(effect.name)).map((effect) => effect.id);
    if (effects.length) await item.deleteEmbeddedDocuments("ActiveEffect", effects);
    await item.unsetFlag("starwarsffg", "spiritualWeapon");
    await ItemHelpers.syncAEStatus(item, item.effects);
  }

  /**
   * Spiritual Weapon (Supreme) on an attack's card: what it may still be granted.
   * @returns {?{actor: Actor, roll: object, granted: string[], bought: string[], pips: {light: number, dark: number}}}
   */
  static _supreme(message) {
    if (!this._cardUsable(message) || !message.isOwner) return null;
    const roll = message.rolls?.find?.((entry) => entry?.ffg && typeof entry.ffg === "object");
    if (roll?.data?.type !== "weapon" || !roll.data.flags?.starwarsffg?.spiritualWeapon) return null;
    const actor = ForcePoints.rollerActor(message);
    if (!(game.user.isGM || actor?.isOwner) || !isSpiritual(actor, roll.data) || !has(actor, "Spiritual Weapon (Supreme)")) return null;
    const flag = message.flags?.starwarsffg?.spiritualQualities ?? {};
    const bought = Array.isArray(flag.bought) ? flag.bought : [];
    return { actor, roll, bought, granted: [...new Set([...(Array.isArray(flag.held) ? flag.held : []), ...bought])], kept: Boolean(flag.kept), pips: ForcePoints.remaining(message) };
  }

  /** Force points for the next `count` qualities: each costs one more for every quality already granted. */
  static _grantCost(granted, count) {
    let cost = 0;
    for (let i = 0; i < count; i++) cost += 1 + granted + i;
    return cost;
  }

  static async _buyQualities(message) {
    const state = this._supreme(message);
    if (!state) return;
    const { actor, roll, granted, pips } = state;
    const points = pips.light + pips.dark;
    const open = GRANTS.filter((grant) => !granted.includes(grant.name) && grantFor(roll.data, grant.name));
    if (!open.length) return ui.notifications.warn(t("Errors.NoQualityLeft"));
    const answer = await askChoices({
      title: "Spiritual Weapon (Supreme)",
      hint: t("Ask.Qualities", { light: pips.light, dark: pips.dark, next: this._grantCost(granted.length, 1) }),
      choices: open.map((grant) => ({ value: grant.name, label: grantLabel(grant.name) })),
    });
    const picked = answer?.values ?? [];
    if (!picked.length) return;
    const cost = this._grantCost(granted.length, picked.length);
    if (cost > points) return ui.notifications.warn(t("Errors.TooFewPoints", { cost, points }));
    const { default: TalentAttacks } = await import("./talent-attacks.js");
    await TalentAttacks.addQualities(message, picked.map((name) => grantFor(roll.data, name)).filter(Boolean), "Spiritual Weapon (Supreme)");
    const costs = await spendForcePips(message, actor, pips, cost);
    await message.update({ "flags.starwarsffg.spiritualQualities.bought": [...state.bought, ...picked] });
    await postLines([t("Done.Qualities", { name: actor.name, qualities: picked.map(grantLabel).join(", "), cost }), ...costs], { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-khanda" });
  }

  /** Two dice committed keep the qualities granted; with them already committed the new ones are kept along. */
  static async _keepQualities(message) {
    const state = this._supreme(message);
    if (!state?.bought.length || state.kept) return;
    const { actor, granted } = state;
    const running = held(actor, MMARK.spiritHeld);
    if (!running && availableForce(actor) < 2) return ui.notifications.warn(t("Errors.TwoDice"));
    if (!running) await moveForce(actor, 2);
    const qualities = [...new Set([...(running?.flags.starwarsffg.qualities ?? []), ...granted])];
    const list = qualities.map(grantLabel).join(", ");
    await mark(actor, { key: MMARK.spiritHeld, name: t("Marker.SpiritualHeld", { qualities: list }), img: IMG.sword, flags: { dice: 2, qualities } });
    await message.update({ "flags.starwarsffg.spiritualQualities.kept": true });
    await postLines([t("Done.QualitiesKept", { name: actor.name, qualities: list })], { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-khanda" });
  }

  /* -------------------------------------------- */
  /*  Around a check                              */
  /* -------------------------------------------- */

  /** Bands Sphere of Influence reaches: short, one further for each rank beyond the first. */
  static _sphereBand(actor) {
    return BANDS[Math.min(BANDS.length - 1, Math.max(1, talentRanks(actor, "Sphere of Influence")))];
  }

  /**
   * The markers and passives around a check, written into TalentCombat.situation's extras.
   * @param {Actor} actor      the roller
   * @param {?Item} weapon     the weapon, for an attack
   * @param {?string} kind     "ranged" / "melee" for an attack
   * @param {Token[]} targets
   * @param {string} skill     the skill's normalized key
   * @param {object} out       the extras
   */
  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !actor) return;
    const own = tokenOf(actor);
    const add = (field, count, line) => {
      out[field] = (out[field] ?? 0) + count;
      if (line) out.lines.push(line);
    };

    if (!weapon && SOCIAL.includes(skill)) {
      const sphere = held(actor, MMARK.sphere);
      if (sphere) add("advantage", nat(sphere.flags.starwarsffg.dice), t("Lines.SphereOwn", { count: nat(sphere.flags.starwarsffg.dice) }));
      let worst = null;
      for (const foe of own ? tokensNear(own, { side: "enemy", band: "extreme" }) : []) {
        const effect = held(foe.actor, MMARK.sphere);
        const count = nat(effect?.flags?.starwarsffg?.dice);
        if (!count || BANDS.indexOf(RangeBands.measure(own, foe)?.band) > BANDS.indexOf(this._sphereBand(foe.actor))) continue;
        if (count > (worst?.count ?? 0)) worst = { count, name: foe.name };
      }
      if (worst) add("threat", worst.count, t("Lines.SphereFoe", worst));
      const confidant = marker(actor, MMARK.closeConfidant);
      if (confidant && confidant.flags.starwarsffg.kind !== "force") {
        const count = nat(confidant.flags.starwarsffg.count);
        add("boost", count, t("Lines.CloseConfidant", { name: confidant.flags.starwarsffg.from ?? "", count }));
        out.consumeOwn.push(MMARK.closeConfidant);
      }
    }

    const roots = [];
    for (const target of targets) {
      const improved = has(target.actor, "Strong Roots (Improved)");
      if (weapon && kind === "melee") {
        const effect = marker(target.actor, MMARK.strongRoots);
        if (!effect) continue;
        const count = nat(effect.flags.starwarsffg.count);
        add("setback", count, t("Lines.StrongRoots", { name: target.name, count }));
        out.consumeTargets.push({ actorUuid: target.actor.uuid, key: MMARK.strongRoots });
        if (improved) roots.push({ actorUuid: target.actor.uuid, name: target.name });
      } else if (!weapon && skill === "athletics" && improved) roots.push({ actorUuid: target.actor.uuid, name: target.name });
    }
    if (roots.length) {
      out.roots = roots;
      if (!weapon) out.lines.push(t("Lines.RootsOpposing", { names: roots.map((entry) => entry.name).join(", ") }));
    }

    if (!weapon) return;
    const power = marker(actor, MMARK.spiritPower);
    if (power && ["light", "dark", "success"].includes(power.flags.starwarsffg.symbol)) {
      add(power.flags.starwarsffg.symbol, 1, t("Lines.SpiritualPower", { symbol: this._symbolLabel(power.flags.starwarsffg.symbol) }));
      out.consumeOwn.push(MMARK.spiritPower);
    }
    if (!isSpiritual(actor, weapon)) return;
    if (has(actor, "Spiritual Weapon (Supreme)")) {
      const force = availableForce(actor);
      if (force) {
        out.force = force;
        out.lines.push(t("Lines.SpiritualForce", { count: force }));
      }
      const keeping = held(actor, MMARK.spiritHeld)?.flags.starwarsffg.qualities ?? [];
      if (keeping.length) {
        out.spiritHeld = [...keeping];
        out.qualities ??= [];
        out.qualities.push(...keeping.map((name) => grantFor(weapon, name)).filter(Boolean));
        out.lines.push(t("Lines.SpiritualHeld", { qualities: keeping.map(grantLabel).join(", ") }));
      }
    }
  }

  /**
   * These talents' extras for a check rolled outside a sheet's skill row: a talent's own check, a GM roll request.
   * Rides on the dialog as `talentCombat`, so TalentCombat.afterRoll uses the markers up.
   */
  static checkExtras(actor, skill) {
    if (!this.enabled || !actor) return null;
    const targets = targetsOf(actor);
    const out = { attackerUuid: actor.uuid, targets: targets.map((token) => token.document?.uuid).filter(Boolean), consumeTargets: [], consumeOwn: [], lines: [], warnings: [] };
    this.situation(actor, null, null, targets, normalize(skill), out);
    TextTalents.situation(actor, targets, normalize(skill), out);
    return out.lines.length ? out : null;
  }

  /** The roll dialog's notice for {@link checkExtras}. */
  static notice(extras) {
    return extras?.lines?.length ? { lines: extras.lines, warnings: [] } : null;
  }

  /** Whether a Discipline check's dialog needs its characteristic control, for Force of Personality. */
  static swapsDiscipline(actor, skill) {
    return this.enabled && normalize(skill) === "discipline" && has(actor, "Force of Personality");
  }

  /** Lay these talents' extras over a pool (from TalentCombat.applyExtras). */
  static applyExtras(pool, extras) {
    for (const field of ["light", "dark"]) if (extras[field]) pool[field] = nat(pool[field]) + extras[field];
    // "adding Force dice no greater than Force rating": not on top of the ones a modifier already gave the check
    if (extras.force) pool.force = Math.max(nat(pool.force), extras.force);
  }

  static anything(extras) {
    return Boolean(extras.light || extras.dark || extras.force || extras.roots?.length || extras.spiritHeld?.length);
  }

  /** Extra message flags: the qualities the Spiritual Weapon was keeping when it attacked. */
  static messageFlags(app) {
    const keeping = app?.talentCombat?.spiritHeld;
    return keeping?.length ? { spiritualQualities: { held: keeping } } : {};
  }

  /** After the check: Strong Roots (Improved)'s offer on a failure. */
  static async afterRoll(extras, attacker, message) {
    if (!extras?.roots?.length || !attacker || nat(ffgOf(message).success) > 0) return [];
    const { postReactions } = await import("./talent-reactions.js");
    const token = tokenOf(attacker);
    const foeName = token?.name ?? attacker.name;
    await postReactions(
      extras.roots.map((entry) => ({ reaction: "tm-strongRoots", actorUuid: entry.actorUuid, foeUuid: attacker.uuid, foeName, label: t("Card.StrongRoots", { name: entry.name, foe: foeName }) })),
      { speaker: message?.speaker ?? speakerOf(attacker), sourceMessageId: message?.id ?? null, attackerUuid: attacker.uuid }
    );
    return [];
  }

  /**
   * Read before any roll dialog's dice are rolled, while the one-time statuses are still on the roller
   * (dice/roll-builder.js): whether Doomed To Fail is on this check.
   */
  static beforeRoll(app) {
    const actor = app?.roll?.data?.document;
    if (!this.enabled || !(actor instanceof Actor)) return null;
    return { actor, doomed: app.roll.item?.type !== "forcepower" && !!marker(actor, MMARK.doomed) };
  }

  /** After any roll dialog's roll: Doomed To Fail on a failure, Overwhelming Visions' strain for an action. */
  static async afterAnyRoll(before, app, message, roll) {
    if (!before) return;
    const { actor, doomed } = before;
    if (doomed) await CheckOutcome.settle(message, "doomedToFail", { actorUuid: actor.uuid });
    // checks that are not an action: strain recovery, fear, a hazard's check, a check made as a maneuver
    const flags = app?.messageFlags ?? {};
    if (["strainRecovery", "fearRoll", "hazardRoll"].some((key) => key in flags) || flags.talentAction?.asManeuver) return;
    await this.onAction(actor, message);
  }

  /** The turn each actor was last charged for, so a check and the Pilot's action button count once. */
  static _acted = new Map();

  /** The actor takes an action: Overwhelming Visions' strain, while it is still immobilized. */
  static async onAction(actor, message = null) {
    if (!this.enabled || !actor) return;
    const visions = marker(actor, MMARK.visions);
    if (!visions || !findStatusEffect(actor, STATUS.immobilized)) return;
    const combat = activeCombat();
    if (combat) {
      if (!isActorsTurn(actor, combat)) return;
      const key = turnKey(combat);
      if (this._acted.get(actor.uuid) === key) return;
      this._acted.set(actor.uuid, key);
    } else if (!message) return;
    const count = nat(visions.flags.starwarsffg.strain);
    if (!count) return;
    const track = await chargeStrain(actor, count);
    await postLines([t("Done.VisionsStrain", { name: tokenOf(actor)?.name ?? actor.name, paid: paid(count, track) })], { speaker: speakerOf(actor), whisperLike: message, icon: "fa-solid fa-eye" });
  }

  /* -------------------------------------------- */
  /*  Roll dialog Talents panel                   */
  /* -------------------------------------------- */

  static options({ app, actor, item, skill, add }) {
    if (!this.enabled) return;
    const kind = normalize(skill);
    const forcePower = item?.type === "forcepower";
    if ((skill || forcePower) && has(actor, "Alone With The Force")) {
      add({
        key: "aloneWithTheForce",
        talent: "Alone With The Force",
        label: t("Option.Alone"),
        period: "encounter",
        modes: MODIFIERS.map((value) => ({ value: value.toLowerCase(), label: t(`Symbol.${value}`) })),
        apply: (pool, _count, mode) => (pool[mode] = nat(pool[mode]) + (mode === "boost" ? 2 : 1)),
      });
    }
    if (kind === "discipline" && app.profile?.rebuild && has(actor, "Force of Personality")) {
      add({ key: "forceOfPersonality", talent: "Force of Personality", label: t("Option.ForceOfPersonality"), strain: 2, swap: { skill, characteristic: "Presence" } });
    }
    const confidant = marker(actor, MMARK.closeConfidant);
    if (confidant?.flags.starwarsffg.kind === "force" && (skill || forcePower)) {
      const count = nat(confidant.flags.starwarsffg.count);
      add({ key: "closeConfidantForce", talent: "Close Confidant (Improved)", label: t("Option.CloseConfidant", { name: confidant.flags.starwarsffg.from ?? "", count }), consumeMarker: MMARK.closeConfidant, apply: (pool) => (pool.boost += count) });
    }
    // on an attack it is added by itself (situation); only the player knows which other check is a Force power check
    const symbol = marker(actor, MMARK.spiritPower)?.flags.starwarsffg.symbol;
    if (symbol && item?.type !== "weapon" && (skill || forcePower)) {
      add({ key: "spiritualPower", talent: "Spiritual Weapon (Improved)", label: t("Option.SpiritualPower", { symbol: this._symbolLabel(symbol) }), consumeMarker: MMARK.spiritPower, apply: (pool) => (pool[symbol] = nat(pool[symbol]) + 1) });
    }
  }

  /* -------------------------------------------- */
  /*  Roll card buttons                           */
  /* -------------------------------------------- */

  /** A visible roll card whose result still stands. */
  static _cardUsable(message) {
    const flags = message?.flags ?? {};
    if (!this.enabled || !message || message.isContentVisible === false) return false;
    return !flags.core?.initiativeRoll && !flags.starwarsffg?.destinyRerolledAs && !flags.starwarsffg?.strainRecovery;
  }

  /** Reversal of Fate: a roll with Force dice, before its pips are used. */
  static _reversal(message) {
    if (!this._cardUsable(message) || !message.isOwner) return null;
    const flags = message.flags?.starwarsffg ?? {};
    const pips = ForcePoints.rolled(message);
    // an even split turns into itself
    if (flags.reversalOfFate || (flags.talentAction?.pips && flags.talentAction.done) || pips.light === pips.dark) return null;
    const { used: spent } = ForcePoints.state(message);
    if (spent.light || spent.dark) return null;
    const actor = ForcePoints.rollerActor(message);
    if (!(game.user.isGM || actor?.isOwner) || !has(actor, "Reversal of Fate") || used(actor, "Reversal of Fate", "encounter")) return null;
    return { actor, pips };
  }

  static async _reverse(message) {
    const state = this._reversal(message);
    if (!state) return ui.notifications.warn(t("Errors.CardSpent"));
    const { actor, pips } = state;
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) return;
    const data = JSON.parse(rolls[index]);
    data.ffg.light = pips.dark;
    data.ffg.dark = pips.light;
    const change = pips.dark - pips.light;
    data.addedResults = [
      ...(Array.isArray(data.addedResults) ? data.addedResults : []),
      { type: "Light", symbol: "[LI]", value: Math.abs(change), negative: change < 0, source: "talent", postRoll: true },
      { type: "Dark", symbol: "[DA]", value: Math.abs(change), negative: change > 0, source: "talent", postRoll: true },
    ];
    rolls[index] = JSON.stringify(data);
    const track = await chargeStrain(actor, 3);
    await message.update({ rolls, "flags.starwarsffg.reversalOfFate": true });
    await stampUse(actor, "Reversal of Fate", "encounter");
    await postLines([t("Done.Reversal", { name: actor.name, light: pips.dark, dark: pips.light, paid: paid(3, track) })], { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-yin-yang" });
  }

  /** Display of Power: a check with Force dice, with advantage or Force points left to spend. */
  static _display(message) {
    if (!this._cardUsable(message) || !message.isOwner) return null;
    const rolled = ForcePoints.rolled(message);
    if (!rolled.light && !rolled.dark) return null;
    const actor = ForcePoints.rollerActor(message);
    if (!(game.user.isGM || actor?.isOwner) || !has(actor, "Display of Power") || used(actor, "Display of Power", "encounter")) return null;
    const ranks = rankOf(actor, "Coercion");
    const pips = ForcePoints.remaining(message);
    const pairs = Math.floor(nat(this._remaining(message).advantage) / 2);
    if (!ranks || (!pairs && !pips.light && !pips.dark)) return null;
    return { actor, ranks, pips, pairs };
  }

  /** What is left of the roll's symbols. SpendResults is filled in by register(): it imports this helper. */
  static _remaining(message) {
    return this._spendResults?.remaining(message) ?? ffgOf(message);
  }

  static async _displayPower(message) {
    const state = this._display(message);
    if (!state) return ui.notifications.warn(t("Errors.CardSpent"));
    const { actor, ranks, pips, pairs } = state;
    const talent = "Display of Power";
    const own = tokenOf(actor);
    const foes = own ? tokensNear(own, { side: "enemy", band: "medium" }).filter((token) => token.actor.type !== "vehicle") : targetsOf(actor);
    if (!foes.length) return ui.notifications.warn(t("Errors.NoFoe"));
    const points = pips.light + pips.dark;
    const max = Math.min(ranks, pairs + points, foes.length);
    const answer = await askChoices({
      title: talent,
      hint: t("Ask.DisplayOfPower", { max, light: pips.light, dark: pips.dark, pairs }),
      choices: foes.map((token) => ({ value: token.document.uuid, label: token.name })),
      max,
      extra: pairs ? `<div class="form-group"><label>${escapeHTML(t("Ask.DisplayPairs"))}</label><input type="number" name="pairs" min="0" max="${Math.min(pairs, max)}" value="${Math.min(pairs, max)}" /></div>` : "",
    });
    const chosen = foes.filter((token) => answer?.values?.includes(token.document.uuid));
    if (!chosen.length) return;
    // whatever the Force points cannot cover has to come out of the advantage
    const byAdvantage = Math.clamp(nat(answer.form.pairs), Math.max(0, chosen.length - points), Math.min(pairs, chosen.length));
    const byForce = chosen.length - byAdvantage;
    // stamped first: the card is redrawn by the payments below, and its button goes with the use
    await stampUse(actor, talent, "encounter");
    const costs = byForce ? await spendForcePips(message, actor, pips, byForce) : [];
    if (byAdvantage) await this._spendAdvantage(message, 2 * byAdvantage, talent, chosen.map((token) => token.name).join(", "));
    for (const token of chosen) await mark(token.actor, { statusId: STATUS.immobilized, life: { untilEndOfNextTurn: true, turnOf: token.actor.uuid } });
    await postLines([t("Done.DisplayOfPower", { name: actor.name, names: chosen.map((token) => token.name).join(", "), advantage: 2 * byAdvantage, points: byForce }), ...costs], { speaker: message.speaker, whisperLike: message, icon: "fa-solid fa-hand" });
  }

  /** Record advantage as spent on the roll, so Spend Results does not offer it again. */
  static async _spendAdvantage(message, cost, title, target) {
    const state = this._spendResults?.state(message);
    if (!state || !message.isOwner) return;
    state.spent.advantage += cost;
    state.history.push({ option: "talent-tm-display", title, symbol: "advantage", cost, user: game.user.id, target, time: Date.now() });
    await message.update({ "flags.starwarsffg.spend": state });
  }

  /** The buttons a card gets (talent-actions.js draws them and catches their clicks). */
  static cardButtons(message) {
    const out = [];
    const button = (key, icon, label) => out.push({ key: `tm-${key}`, icon, label });
    const supreme = this._supreme(message);
    if (supreme) {
      const left = GRANTS.some((grant) => !supreme.granted.includes(grant.name));
      if (left && supreme.pips.light + supreme.pips.dark >= this._grantCost(supreme.granted.length, 1)) button("qualities", "fa-solid fa-khanda", t("Card.Qualities"));
      if (supreme.bought.length && !supreme.kept) button("keepQualities", "fa-solid fa-link", t(marker(supreme.actor, MMARK.spiritHeld) ? "Card.KeepAlong" : "Card.Keep"));
    }
    if (this._display(message)) button("display", "fa-solid fa-hand", t("Card.DisplayOfPower"));
    if (this._reversal(message)) button("reversal", "fa-solid fa-yin-yang", t("Card.Reversal"));
    return out;
  }

  static async onCardButton(message, key) {
    switch (String(key).replace(/^tm-/, "")) {
      case "qualities":
        return this._buyQualities(message);
      case "keepQualities":
        return this._keepQualities(message);
      case "display":
        return this._displayPower(message);
      case "reversal":
        return this._reverse(message);
    }
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { attack, roller, rollerToken, targetActor, history = [] }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const flags = message.flags?.starwarsffg ?? {};
    const add = (id, name, costs, target, automation, data = {}, by = null) => out.push({ id: `talent-tm-${id}`, by, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, max: 1, target, automation });

    if (!attack && SOCIAL.includes(normalize(flags.check?.skill)) && targetActor) {
      const improved = "Sphere of Influence (Improved)";
      const free = (holder, id) => !used(holder, improved, "round") || history.includes(id);
      const targetToken = targetActor.getActiveTokens?.()[0] ?? null;
      const from = rollerToken?.object ?? null;
      const foes = !targetToken || !rollerToken || targetToken.document.disposition !== rollerToken.disposition;
      if (foes && has(roller, improved) && free(roller, "talent-tm-sphere")) {
        const band = from && targetToken ? RangeBands.measure(from, targetToken)?.band : null;
        if (!band || BANDS.indexOf(band) <= BANDS.indexOf("medium")) add("sphere", "Sphere", { advantage: 4, triumph: 1 }, "target", { type: "tm-stagger", holder: roller.uuid });
      }
      if (foes && has(targetActor, improved) && free(targetActor, "talent-tm-sphere-foe")) {
        add("sphere-foe", "SphereFoe", { threat: 4, despair: 1 }, "self", { type: "tm-stagger", holder: targetActor.uuid }, { name: targetToken?.name ?? targetActor.name }, [targetActor]);
      }
    }
    if (flags.talentAction?.key === "tm-overwhelmingVisions" && nat(ffgOf(message).success) > 0) {
      add("visions", "Visions", { advantage: 3, triumph: 1 }, null, { type: "tm-visions", targetUuid: flags.talentAction.targetUuid }, { name: flags.talentAction.targetName ?? "", count: charOf(roller, "Willpower") });
    }
    return out;
  }

  static async automate(_message, automation, target, roller) {
    if (automation.type === "tm-stagger") {
      const foe = target?.actor;
      if (!foe) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
      const holder = await fromUuid(automation.holder).catch(() => null);
      await mark(foe, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg", life: { untilEndOfNextTurn: true, turnOf: foe.uuid } });
      if (holder) await stampUse(holder, "Sphere of Influence (Improved)", "round");
      return { summary: t("Done.SphereStagger", { name: target.name, from: holder?.name ?? "" }) };
    }
    if (automation.type === "tm-visions") {
      const token = await fromUuid(automation.targetUuid).catch(() => null);
      const foe = token?.actor;
      const effect = foe ? findStatusEffect(foe, STATUS.immobilized) : null;
      if (!effect?.flags?.starwarsffg?.visions) throw new Error(t("Errors.ApplyFirst"));
      const strain = charOf(roller, "Willpower");
      // as long as the immobilization itself lasts
      const lasts = {};
      for (const key of ["expiry", "talentEncounter"]) if (effect.flags.starwarsffg[key] !== undefined) lasts[key] = foundry.utils.deepClone(effect.flags.starwarsffg[key]);
      await mark(foe, { key: MMARK.visions, name: t("Marker.Visions", { count: strain }), img: IMG.visions, flags: { strain, ...lasts } });
      return { summary: t("Done.VisionsSpend", { name: token.name, count: strain }) };
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Power From Beyond (Apply Damage)            */
  /* -------------------------------------------- */

  /** The free row in Apply Damage's talents, once for each attack. */
  static damageRow(message, attacker) {
    if (!this.enabled || !held(attacker, MMARK.beyond) || message?.flags?.starwarsffg?.powerFromBeyond) return null;
    const damage = charOf(attacker, "Cunning");
    return damage > 0 ? { key: "powerFromBeyond", talent: "Power From Beyond", damage, free: true, checked: true, label: t("Card.PowerFromBeyond", { count: damage }) } : null;
  }

  static async damageRowUsed(message, attacker, damage) {
    if (message?.isOwner) await message.update({ "flags.starwarsffg.powerFromBeyond": true });
    return t("Done.PowerFromBeyondHit", { name: attacker.name, count: damage });
  }

  /* -------------------------------------------- */
  /*  Unnatural Vitality (Recover Strain)         */
  /* -------------------------------------------- */

  static vitalityDice(actor) {
    return this.enabled && has(actor, "Unnatural Vitality") ? availableForce(actor) : 0;
  }

  /** After the strain is recovered: Force points into wounds, and with Improved four into a Critical Injury. */
  static async afterStrainRecovery(actor, message, ffg) {
    if (!this.enabled || !actor || !has(actor, "Unnatural Vitality")) return;
    const pips = { light: nat(ffg?.light), dark: nat(ffg?.dark) };
    const points = pips.light + pips.dark;
    if (!points) return;
    const wounds = nat(actor.system?.stats?.wounds?.value);
    const crits = points >= 4 && has(actor, "Unnatural Vitality (Improved)") ? actor.items.filter((item) => item.type === "criticalinjury") : [];
    if (!wounds && !crits.length) return;
    const ownSide = ForcePoints.isDarkSide(actor) ? pips.dark : pips.light;
    const max = Math.min(points, wounds);
    const answer = await askChoices({
      title: "Unnatural Vitality",
      hint: t("Ask.Vitality", pips),
      choices: [],
      extra: `${wounds ? `<div class="form-group"><label>${escapeHTML(t("Ask.VitalityWounds"))}</label><input type="number" name="wounds" min="0" max="${max}" value="${Math.min(ownSide, max)}" /></div>` : ""}${
        crits.length ? `<div class="form-group"><label>${escapeHTML(t("Ask.VitalityCrit"))}</label><select name="crit"><option value="">${escapeHTML(t("Ask.VitalityNoCrit"))}</option>${crits.map((item) => `<option value="${item.id}">${escapeHTML(item.name)}</option>`).join("")}</select></div>` : ""
      }`,
    });
    if (!answer) return;
    const crit = crits.find((item) => item.id === answer.form.crit) ?? null;
    const heal = Math.min(max, nat(answer.form.wounds));
    const cost = heal + (crit ? 4 : 0);
    if (!cost) return;
    if (cost > points) return ui.notifications.warn(t("Errors.TooFewPoints", { cost, points }));
    const costs = await spendForcePips(message, actor, pips, cost);
    const lines = [];
    if (heal) lines.push(t("Done.VitalityWounds", { name: actor.name, count: await recover(actor, "wounds", heal) }));
    if (crit) {
      await applyToTargetActor(actor, { type: "heal-crit", itemIds: [crit.id] });
      lines.push(t("Done.VitalityCrit", { name: actor.name, crit: crit.name }));
    }
    return postLines([...lines, ...costs], { speaker: speakerOf(actor), whisperLike: message, icon: "fa-solid fa-heart-pulse" });
  }

  /* -------------------------------------------- */
  /*  Naturopath (Improved, Supreme)              */
  /* -------------------------------------------- */

  /** After a Medicine check that healed wounds, in a fight: a Destiny Point for healing every turn. */
  /** @returns {Promise<?boolean>} true when it was paid for (`paid`: by the check this one rerolls) */
  static async naturopathOffer(healer, patient, { paid = false } = {}) {
    const ranks = talentRanks(healer, "Naturopath");
    if (!this.enabled || !patient || !has(healer, "Naturopath (Improved)") || !ranks || !activeCombat()) return;
    if (nat(marker(patient, MMARK.naturopath)?.flags.starwarsffg.ranks) >= ranks) return;
    const yes = paid || await DialogV2.confirm({ window: { title: "Naturopath (Improved)" }, content: `<p>${escapeHTML(t("Ask.Naturopath", { name: patient.name, count: ranks }))}</p>`, rejectClose: false });
    if (yes !== true) return;
    await this._naturopath(healer, patient, patient.name, paid);
    return true;
  }

  /** The Pilot's button: a drug or potion the character made or gave, taken by the character or an ally. */
  static async _naturopathPilot(actor) {
    if (!talentRanks(actor, "Naturopath")) return ui.notifications.warn(t("Errors.NoNaturopath"));
    if (!activeCombat() && !has(actor, "Naturopath (Supreme)")) return ui.notifications.warn(t("Errors.NoTurns"));
    const own = tokenOf(actor);
    const allies = own ? tokensNear(own, { side: "ally", band: "extreme" }).filter((token) => token.actor.type !== "vehicle" && token.actor.uuid !== actor.uuid) : [];
    const uuid = await this._pick("Naturopath (Improved)", t("Ask.NaturopathWho"), [{ value: actor.uuid, label: actor.name }, ...allies.map((token) => ({ value: token.actor.uuid, label: token.name }))], { hint: t("Ask.NaturopathHint") });
    if (!uuid) return;
    const patient = uuid === actor.uuid ? actor : allies.find((token) => token.actor.uuid === uuid)?.actor;
    if (patient) return this._naturopath(actor, patient, patient === actor ? actor.name : allies.find((token) => token.actor.uuid === uuid).name);
  }

  static async _naturopath(healer, patient, name, paid = false) {
    const ranks = talentRanks(healer, "Naturopath");
    const supreme = has(healer, "Naturopath (Supreme)");
    const point = paid ? null : await payDestiny(healer);
    await mark(patient, {
      key: MMARK.naturopath,
      name: t(supreme ? "Marker.NaturopathSupreme" : "Marker.Naturopath", { count: ranks }),
      img: IMG.heal,
      changes: supreme ? skillChanges(patient, "success", 1) : [],
      // healing given during the patient's own turn starts with the next one
      flags: { ranks, turn: turnKey() },
      life: { encounter: true },
    });
    return postLines([t(supreme ? "Done.NaturopathSupreme" : "Done.Naturopath", { name: healer.name, patient: name, count: ranks }), ...(point ? [DestinySession.spentText(point.side, point.pool)] : [])], { speaker: speakerOf(healer), icon: "fa-solid fa-mortar-pestle" });
  }

  /** The start of a turn (active GM): the patient's wounds. */
  static async _turnStart(combat) {
    const combatant = currentCombatant(combat);
    const actor = combatant?.actor;
    const effect = marker(actor, MMARK.naturopath);
    if (!effect) return;
    const key = turnKey(combat);
    if (effect.flags.starwarsffg.turn === key || this._healedAt.get(actor.uuid) === key) return;
    // two combat updates in quick succession both see the turn as new before the flag lands
    this._healedAt.set(actor.uuid, key);
    await atTurnStart(async () => {
      await effect.update({ "flags.starwarsffg.turn": key });
      const count = await recover(actor, "wounds", nat(effect.flags.starwarsffg.ranks));
      if (count) await postLines([t("Done.NaturopathTurn", { name: combatant.name ?? actor.name, count })], { speaker: speakerOf(actor), icon: "fa-solid fa-mortar-pestle" });
    });
  }

  static _healedAt = new Map();

  /** Dice taken back on the sheet end the talents they were committed to, the latest first. */
  static async _dropLapsed(actor) {
    const committed = nat(actor.system?.stats?.forcePool?.value);
    const markers = COMMITS.map((key) => marker(actor, key)).filter(Boolean).sort((a, b) => (b._stats?.createdTime ?? 0) - (a._stats?.createdTime ?? 0));
    let total = markers.reduce((sum, effect) => sum + nat(effect.flags.starwarsffg.dice), 0);
    const lapsed = [];
    for (const effect of markers) {
      if (total <= committed) break;
      total -= nat(effect.flags.starwarsffg.dice);
      lapsed.push(effect.id);
    }
    if (lapsed.length) await actor.deleteEmbeddedDocuments("ActiveEffect", lapsed);
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** SpendResults is handed in at init (it imports this helper), before the chat log draws its first cards. */
  static connect(SpendResults) {
    this._spendResults = SpendResults;
  }

  static register() {
    CheckOutcome.define("doomedToFail", async ({ actorUuid }, { message, ffg }) => {
      const actor = await fromUuid(actorUuid);
      if (!actor || nat(ffg.success) > 0) return;
      await mark(actor, { key: MMARK.doomedThreat, name: t("Marker.DoomedThreat"), img: IMG.doom, changes: skillChanges(actor, "threat", 2), life: { encounter: true } });
      await postLines([t("Done.DoomedFailed", { name: tokenOf(actor)?.name ?? actor.name })], { speaker: speakerOf(actor), whisperLike: message, icon: "fa-solid fa-skull" });
    });
    if (!this.enabled) return;
    const guard = (work) => work.catch((err) => CONFIG.logger?.warn?.("Talent Automation (Mystic) failed", err));
    Hooks.on("updateCombat", (combat) => {
      if (game.users.activeGM?.isSelf && combat?.started && combat === activeCombat()) guard(this._turnStart(combat));
    });
    Hooks.on("updateActor", (actor, changes) => {
      if (game.users.activeGM?.isSelf && foundry.utils.hasProperty(changes, "system.stats.forcePool")) guard(this._dropLapsed(actor));
    });
  }
}
