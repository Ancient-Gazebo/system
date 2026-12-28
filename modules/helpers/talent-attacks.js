/**
 * Talent Automation, tier B of the compendium survey (same toggle as helpers/talent-automation.js): the
 * attack side.
 *
 * Roll dialog Talents panel (helpers/talent-options.js draws, charges and stamps them):
 *   Temple Training        Melee: a Destiny Point, +Knowledge (Lore) ranks damage
 *   Stunning Blow          Melee: the damage is strain (Stun Damage)
 *   Hunter                 tick box, the check involves a beast: a boost per rank, and an attack's
 *                          Critical Injuries +10 per rank (Apply Crit, `talentCritBonus`)
 *   Sarlacc Sweep          Melee: the difficulty increased once; opens its Spend Results option
 *
 * Read around an attack (TalentCombat.situation):
 *   One Shot, One Kill     Ranged (Light / Heavy): +2 Pierce per Aim maneuver behind the boost
 *   Precise Aim (Improved) the rest of the round after a Precise Aim: +Precise Aim ranks Pierce (not Gunnery)
 *   Where It Hurts         Pilot maneuver, once per encounter: strain up to Perception ranks at one foe;
 *                          attacks at it gain as much Pierce until the encounter ends
 *   Feint                  the defender's marker: the next attack by the one it feinted is upgraded
 *   Nowhere is Safe        the target's defence counts lower (as Precise Aim's does)
 *
 * Spend Results ({@link TalentAttacks.spendOptions}): Feint, Sum Djem, Knockdown, Suppressing Fire (+
 * Improved), Nowhere is Safe, Selective Detonation and Master Demolitionist (read by helpers/blast.js),
 * Sarlacc Sweep, Push Aside, Merciful Shot (Improved), Stunning Blow (Improved), Heavy Hitter, Fearsome
 * (Improved), Most Impressive, Learning Opportunity, Good Cop, Physician (Improved), Skilled Orator.
 *
 * Critical Injuries: Juyo Savagery, Hunter, To the Death! and Tenacious change Apply Crit's roll
 * ({@link TalentAttacks.critBonus}); Unstoppable stops a result of 1; the crit card offers the target's
 * Juggernaut and Survivor's Instincts ({@link TalentAttacks.decorateCritCard}); One in a Million and
 * Precision Strike (Supreme) are tiers of the Precision Strike button (helpers/talent-combat.js).
 *
 * Apply Damage: Soft Spot, Targeted Blow, Walk the Walk and There Are More Of Us add damage to one hit for
 * a Destiny Point ({@link TalentAttacks.damageTalents}); Overkill offers the spill-over hit afterwards.
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import RangeBands from "./range-bands.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { NEXT_CHECK, STATUS, findStatusEffect, stackCount, statusLabel } from "./status-effects.js";
import { MARK, askCount, chargeStrain, marker, mayUse, outOfCombatLifetime, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { skillKeyIn } from "./skill-keys.js";
import { escapeHTML } from "./html.js";
import TalentTactics from "./talent-tactics.js";
import TalentReactions from "./talent-reactions.js";
import TalentMystic from "./talent-mystic.js";
import CrewActions from "./crew-actions.js";
import TalentVeterans from "./talent-veterans.js";
import TalentUpgrades, { involuntaryStrain } from "./talent-upgrades.js";
import ForceTalents from "./force-talents.js";
import SignatureRules from "./signature-rules.js";

const { DialogV2 } = foundry.applications.api;

/** This tier's marker `tool` keys (the "talent-" prefix lets gm-bridge's remove-marker and the sweeps reach them). */
export const MARK_B = Object.freeze({
  feint: "talent-feint",
  nowhereIsSafe: "talent-nowhere-is-safe",
  whereItHurts: "talent-where-it-hurts",
  toTheDeath: "talent-to-the-death",
});

const IMG = {
  feint: "icons/svg/mystery-man.svg",
  nowhereIsSafe: "icons/svg/eye.svg",
  whereItHurts: "icons/svg/blood.svg",
  toTheDeath: "icons/svg/skull.svg",
  staggered: "icons/svg/daze.svg",
};

const MELEE = ["melee", "brawl", "lightsaber"];
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const FLAVOR_SKILLS = ["coercion", "charm", "negotiation", "deception", "leadership", "medicine", "discipline"];
const DESTINY_DAMAGE = [
  { key: "softSpot", talent: "Soft Spot", characteristic: "Cunning" },
  { key: "targetedBlow", talent: "Targeted Blow", characteristic: "Agility" },
  { key: "walkTheWalk", talent: "Walk the Walk", skill: "Streetwise", brawl: true },
  { key: "moreOfUs", talent: "There Are More Of Us", perAlly: 2 },
];
const ARMOR_SUPREME = "Armor Master (Supreme)";
const CRIT_QUERY = "starwarsffg.talentCritCard";

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentAttacks.${key}`, data) : game.i18n.localize(`SWFFG.TalentAttacks.${key}`));
const weaponSkill = (item) => normalize(item?.system?.skill?.value ?? item?.system?.skill);

/** The Encounter Recovery counter: a marker stamped with it is swept when the encounter ends. */
function encounterLifetime() {
  let counter = 1;
  try {
    counter = Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", "recoveryEncounter"))) || 1);
  } catch (err) {
    counter = 1;
  }
  return { talentEncounter: counter };
}

function skillRank(actor, name) {
  const skills = actor?.system?.skills ?? {};
  return Math.max(0, Number(skills[skillKeyIn(skills, name) ?? name]?.rank) || 0);
}

function characteristic(actor, name) {
  return Math.max(0, Number(actor?.system?.characteristics?.[name]?.value) || 0);
}

function ffgOf(message) {
  return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object")?.ffg ?? {};
}

/** The skill a card was rolled with, normalized: the weapon's, the recorded one, else read off the flavor. */
function skillOf(message, attack) {
  if (attack?.item) return weaponSkill(attack.item);
  const recorded = message?.flags?.starwarsffg?.check?.skill;
  if (recorded) return normalize(recorded);
  const flavor = normalize(message?.flavor);
  return FLAVOR_SKILLS.find((skill) => flavor.includes(`rolling${skill}`)) ?? "";
}

export default class TalentAttacks {
  /* -------------------------------------------- */
  /*  Roll dialog Talents panel                   */
  /* -------------------------------------------- */

  /**
   * The tier-B options a check offers (TalentOptions.optionsFor owns the panel).
   * @param {{app: object, actor: Actor, item: ?Item, skill: ?string, add: Function}} context
   */
  static options({ actor, item, skill, add }) {
    const kind = normalize(skill);
    const ranks = (name) => talentRanks(actor, name);
    const weapon = ["weapon", "shipweapon"].includes(item?.type) ? item : null;
    if (weapon && kind === "melee" && ranks("Temple Training") > 0) {
      const damage = skillRank(actor, "Knowledge (Lore)");
      if (damage > 0) add({ key: "templeTraining", talent: "Temple Training", label: t("Options.TempleTraining", { damage }), destiny: true, damage });
    }
    if (weapon && kind === "melee" && ranks("Stunning Blow") > 0) add({ key: "stunningBlow", talent: "Stunning Blow", label: t("Options.StunningBlow"), stunDamage: true });
    const hunter = ranks("Hunter");
    if (skill && hunter > 0) {
      add({ key: "hunter", talent: "Hunter", label: t(weapon ? "Options.HunterAttack" : "Options.Hunter", { count: hunter, crit: 10 * hunter }), critBonus: weapon ? 10 * hunter : 0, apply: (pool) => (pool.boost += hunter) });
    }
    if (weapon && kind === "melee" && ranks("Sarlacc Sweep") > 0) add({ key: "sarlaccSweep", talent: "Sarlacc Sweep", label: t("Options.SarlaccSweep"), apply: (pool) => (pool.difficulty += 1) });
  }

  /* -------------------------------------------- */
  /*  Read around an attack                       */
  /* -------------------------------------------- */

  /**
   * The attacker's own Pierce: One Shot, One Kill, Precise Aim (Improved), Where It Hurts. Laid into
   * TalentCombat.situation's extras (`pierce`, `pierceFrom`, `lines`).
   */
  static passives(actor, weapon, targets, out) {
    const kind = weaponSkill(weapon);
    let pierce = 0;
    const from = [];

    const oneShot = talentRanks(actor, "One Shot, One Kill");
    if (oneShot > 0 && ["rangedlight", "rangedheavy"].includes(kind)) {
      const aims = this.heldAims(actor);
      if (aims > 0) {
        pierce += 2 * aims;
        from.push("One Shot, One Kill");
        out.lines.push(t("Lines.OneShotOneKill", { count: 2 * aims }));
      }
    }

    if (talentRanks(actor, "Precise Aim (Improved)") > 0 && kind !== "gunnery" && weapon.type !== "shipweapon" && marker(actor, MARK.preciseAimPierce)) {
      const count = talentRanks(actor, "Precise Aim");
      if (count > 0) {
        pierce += count;
        from.push("Precise Aim (Improved)");
        out.lines.push(t("Lines.PreciseAimImproved", { count }));
      }
    }

    const hurts = marker(actor, MARK_B.whereItHurts);
    const at = hurts?.flags?.starwarsffg?.actorUuid;
    if (hurts && targets.length && targets.every((target) => target.actor?.uuid === at)) {
      const count = Math.max(0, Number(hurts.flags.starwarsffg.pierce) || 0);
      if (count) {
        pierce += count;
        from.push("Where It Hurts");
        out.lines.push(t("Lines.WhereItHurts", { name: hurts.flags.starwarsffg.name ?? "", count }));
      }
    }

    if (pierce) {
      out.pierce = (out.pierce ?? 0) + pierce;
      out.pierceFrom = [...(out.pierceFrom ?? []), ...from];
    }
  }

  /** One Shot, One Kill for aims made in the roll dialog (helpers/aim-maneuver.js), on top of those `passives` read. */
  static addAims(actor, weapon, count, out) {
    if (!(talentRanks(actor, "One Shot, One Kill") > 0) || !["rangedlight", "rangedheavy"].includes(weaponSkill(weapon))) return;
    out.pierce = (out.pierce ?? 0) + 2 * count;
    out.pierceFrom = [...new Set([...(out.pierceFrom ?? []), "One Shot, One Kill"])];
  }

  /** Feint: an attack at someone who feinted the attacker is upgraded, and uses the Feint up. */
  static targetSide(actor, targets, out) {
    for (const target of targets) {
      const feint = marker(target.actor, MARK_B.feint);
      if (!feint || feint.flags.starwarsffg.against !== actor.uuid) continue;
      const count = Math.max(0, Number(feint.flags.starwarsffg.upgrades) || 0);
      if (!count) continue;
      out.upgradeDifficulty += count;
      out.consumeTargets.push({ actorUuid: target.actor.uuid, key: MARK_B.feint });
      out.lines.push(t("Lines.Feint", { name: target.name, count }));
    }
  }

  /** Nowhere is Safe: how much lower an actor's defence counts. */
  static defenceDown(actor) {
    const effect = marker(actor, MARK_B.nowhereIsSafe);
    return Math.max(0, Number(effect?.flags?.starwarsffg?.defenceDown) || 0);
  }

  /** The aims waiting on the character: the Pilot counts them on the boost (`aims`); older boosts say only `aim`. */
  static heldAims(actor) {
    const boost = findStatusEffect(actor, NEXT_CHECK.boost);
    const flags = boost?.flags?.starwarsffg ?? {};
    return Math.min(stackCount(boost), Math.max(0, Math.trunc(Number(flags.aims)) || (flags.aim ? 1 : 0)));
  }

  /** The Aim maneuver's count, kept on the boost it gives (One Shot, One Kill). */
  static async countAim(effect) {
    if (!effect) return;
    const flags = effect.flags?.starwarsffg ?? {};
    const before = Math.max(0, Math.trunc(Number(flags.aims)) || (flags.aim ? 1 : 0));
    await effect.update({ "flags.starwarsffg.aim": true, "flags.starwarsffg.aims": before + 1 });
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  /**
   * @param {ChatMessage} message
   * @param {{attack: ?object, roller: ?Actor, rollerToken: ?TokenDocument, targetActor: ?Actor, history: string[]}} context
   * @returns {object[]}
   */
  static spendOptions(message, { attack, roller, rollerToken, targetActor, history = [] }) {
    if (!roller) return [];
    const out = [];
    const ffg = ffgOf(message);
    const success = Number(ffg.success) > 0;
    const ranks = (name) => talentRanks(roller, name);
    const kind = skillOf(message, attack);
    const melee = Boolean(attack) && MELEE.includes(kind);
    const hit = Boolean(attack?.hit);
    const personal = Boolean(attack) && attack.item?.type !== "shipweapon" && roller.type !== "vehicle";
    const chosen = message.flags?.starwarsffg?.talentOptions ?? [];
    const blast = Boolean(attack?.qualities?.blast);
    // a limited spend already used this period (by this card or another) is not offered again
    const usedUp = (talent, id, period) => !history.includes(id) && TalentUses.enabled && TalentUses.used(roller, slug(talent), period);
    const add = (id, name, costs, extra = {}, data = {}) =>
      out.push({ id: `talent-${id}`, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, automation: null, ...extra });

    if (melee && !hit && targetActor && ranks("Feint") > 0) {
      add("feint", "Feint", { advantage: 3, triumph: 1 }, { max: 1, target: "target", automation: { type: "tb-feint", upgrades: ranks("Feint") } }, { count: ranks("Feint") });
    }
    if (attack && ["melee", "lightsaber"].includes(kind) && hit && ranks("Sum Djem") > 0) {
      add("sum-djem", "SumDjem", { advantage: 2, triumph: 1 }, { max: 1, target: "target", automation: { type: "tb-narrative", key: "SumDjem" } });
    }
    if (melee && hit && ranks("Knockdown") > 0) add("knockdown", "Knockdown", { triumph: 1 }, { max: 1, target: "target", automation: { type: "status", status: "prone" } });
    if (["melee", "brawl"].includes(kind) && attack && hit && ranks("Push Aside") > 0) add("push-aside", "PushAside", { triumph: 1 }, { max: 1, target: "target", automation: { type: "status", status: "prone" } });

    // Suppressing Fire: the roller's ranks, or an ally's within short range
    if (attack && !hit && targetActor && !usedUp("Suppressing Fire", "talent-suppressing-fire", "round")) {
      const source = this._suppressingSource(roller, rollerToken);
      if (source) {
        add("suppressing-fire", source.improved ? "SuppressingFireImproved" : "SuppressingFire", { advantage: 1 }, { max: 1, target: "target", automation: { type: "tb-suppressing", strain: source.ranks, improved: source.improved, from: source.name } }, { count: source.ranks, name: source.name });
      }
    }

    if (personal && targetActor && ranks("Nowhere is Safe") > 0) {
      const amount = skillRank(roller, "Perception");
      if (amount > 0) add("nowhere-is-safe", "NowhereIsSafe", { advantage: 2, triumph: 1 }, { max: 1, target: "target", automation: { type: "tb-nowhere", amount } }, { count: amount });
    }
    if (blast && ranks("Selective Detonation") > 0) add("selective-detonation", "SelectiveDetonation", { advantage: 1 }, { max: ranks("Selective Detonation") });
    if (blast && personal && ranks("Master Demolitionist") > 0) add("master-demolitionist", "MasterDemolitionist", { advantage: 1, triumph: 1 }, { max: 1 });
    if (melee && chosen.includes("sarlaccSweep")) add("sarlacc-sweep", "SarlaccSweep", { advantage: 2 });

    // a non-Gunnery ranged attack dealing its damage as strain (Merciful Shot's Stun Damage)
    if (hit && ["rangedlight", "rangedheavy"].includes(kind) && chosen.includes("mercifulShot") && ranks("Merciful Shot (Improved)") > 0) {
      add("merciful-stagger", "MercifulStagger", { advantage: 3, triumph: 1 }, { max: 1, target: "target", automation: { type: "tb-stagger", rounds: 1 } });
      add("merciful-immobilize", "MercifulImmobilize", { advantage: 3, triumph: 1 }, { max: 1, target: "target", automation: { type: "tb-status", statusId: STATUS.immobilized, rounds: 1 } });
    }
    const stunDamage = attack?.qualities?.stundamage;
    const strainDamage = Boolean(stunDamage && (!/droid|antique/i.test(stunDamage.name ?? "") || TalentAutomation.isDroid(targetActor))) || chosen.includes("stunningBlow");
    if (hit && ["melee", "brawl"].includes(kind) && strainDamage && ranks("Stunning Blow (Improved)") > 0) {
      add("stunning-blow", "StunningBlowImproved", { triumph: 1 }, { max: Math.max(1, Number(ffg.triumph) || 0), target: "target", automation: { type: "tb-stagger", stacking: true } });
    }
    if (hit && ["rangedheavy", "gunnery"].includes(kind) && ranks("Heavy Hitter") > 0 && !usedUp("Heavy Hitter", "talent-heavy-hitter", "session")) {
      add("heavy-hitter", "HeavyHitter", { triumph: 1 }, { max: 1, automation: { type: "tb-heavyHitter" } });
    }

    // Fearsome (Improved): advantage from Coercion, or the GM's threat from a fear check it caused
    if (!attack && kind === "coercion" && targetActor && ranks("Fearsome (Improved)") > 0) {
      const amount = Math.max(1, ranks("Fearsome"));
      add("fearsome", "Fearsome", { advantage: 2 }, { max: 1, target: "target", automation: { type: "tb-strain", amount } }, { count: amount });
    }
    const fearSource = this._fearsomeSource(message);
    if (fearSource) {
      add("fearsome-fear", "FearsomeFear", { threat: 2 }, { max: 1, target: "self", automation: { type: "tb-strain", amount: fearSource.ranks } }, { count: fearSource.ranks, name: fearSource.name });
    }

    if (ranks("Most Impressive") > 0) {
      const count = characteristic(roller, "Presence");
      if (count > 0) add("most-impressive", "MostImpressive", { triumph: 1 }, { max: 1, automation: { type: "tb-mostImpressive", count } }, { count });
    }
    if (!success && ranks("Learning Opportunity") > 0 && !usedUp("Learning Opportunity", "talent-learning-opportunity", "round")) {
      add("learning-opportunity", "LearningOpportunity", { advantage: 3 }, { max: 1, target: "self", automation: { type: "tb-nextCheck", kind: "upgradeAbility", amount: 1, stamp: "Learning Opportunity", period: "round" } });
    }
    if (["charm", "negotiation"].includes(kind) && ranks("Good Cop") > 0) {
      add("good-cop", "GoodCop", { advantage: 2 }, { max: 1, target: "ally", automation: { type: "tb-nextCheck", kind: "upgradeAbility", amount: ranks("Good Cop") } }, { count: ranks("Good Cop") });
    }
    if (kind === "medicine" && ranks("Physician (Improved)") > 0 && !usedUp("Physician (Improved)", "talent-physician", "encounter")) {
      const amount = Math.max(1, ranks("Physician"));
      add("physician", "Physician", { advantage: 2, triumph: 1 }, { max: 1, target: "ally", automation: { type: "tb-nextCheck", kind: "advantage", amount, stamp: "Physician (Improved)", period: "encounter" } }, { count: amount });
    }
    if (SOCIAL.includes(kind) && ranks("Skilled Orator") > 0 && !usedUp("Skilled Orator", "talent-skilled-orator", "round")) {
      add("skilled-orator", "SkilledOrator", { triumph: 1 }, { max: 1, automation: { type: "tb-narrative", key: "SkilledOrator", stamp: "Skilled Orator", period: "round" } });
    }
    return out;
  }

  /** Who lends Suppressing Fire to a failed attack: the roller, or an ally within short range. */
  static _suppressingSource(roller, rollerToken) {
    const own = talentRanks(roller, "Suppressing Fire");
    let best = own > 0 ? { ranks: own, improved: talentRanks(roller, "Suppressing Fire (Improved)") > 0, name: roller.name } : null;
    const placeable = rollerToken?.object ?? null;
    if (placeable) {
      for (const ally of tokensNear(placeable, { side: "ally", band: "short" })) {
        const count = talentRanks(ally.actor, "Suppressing Fire");
        if (count > (best?.ranks ?? 0)) best = { ranks: count, improved: talentRanks(ally.actor, "Suppressing Fire (Improved)") > 0, name: ally.name };
      }
    }
    return best;
  }

  /** A fear check caused by someone with Fearsome (Improved): matched by the fear's name on the scene. */
  static _fearsomeSource(message) {
    if (!message?.flags?.starwarsffg?.fearRoll) return null;
    const card = game.messages.get(message.flags.starwarsffg.fearRoll.cardId);
    const label = normalize(card?.flags?.starwarsffg?.fearCheck?.spec?.label);
    if (!label) return null;
    const token = (canvas?.tokens?.placeables ?? []).find((other) => other.actor && normalize(other.name) === label && talentRanks(other.actor, "Fearsome (Improved)") > 0);
    return token ? { name: token.name, ranks: Math.max(1, talentRanks(token.actor, "Fearsome")) } : null;
  }

  /**
   * Carry out a tier-B spend (SpendResults._automate hands over every "tb-" automation).
   * @returns {Promise<?{summary: string}>}
   */
  static async automate(message, automation, target, roller, rollerToken) {
    const noGM = () => new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    const apply = async (actor, op) => {
      if (!(await applyToTargetActor(actor, op))) throw noGM();
    };
    const stamp = async () => {
      if (automation.stamp && roller) await stampUse(roller, automation.stamp, automation.period);
    };

    switch (automation.type) {
      case "tb-feint": {
        if (!target?.actor || !roller) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        await apply(roller, { type: "status", status: { key: MARK_B.feint, name: t("Marker.Feint", { name: target.name, count: automation.upgrades }), img: IMG.feint, flags: { against: target.actor.uuid, againstName: target.name, upgrades: automation.upgrades, ...encounterLifetime() } } });
        return { summary: t("Done.Feint", { name: target.name, count: automation.upgrades }) };
      }
      case "tb-narrative":
        await stamp();
        return { summary: t(`Done.${automation.key}`, { name: target?.name ?? "", actor: roller?.name ?? "" }) };
      case "tb-suppressing": {
        if (!target?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        const suffered = involuntaryStrain(target.actor, automation.strain).amount;
        const track = await chargeStrain(target.actor, suffered);
        if (roller) await stampUse(roller, "Suppressing Fire", "round");
        const lines = [t(track === "wounds" ? "Done.SuppressingWounds" : "Done.Suppressing", { name: target.name, count: suffered })];
        if (automation.improved) {
          const placeable = target.actor.getActiveTokens?.()[0] ?? null;
          const others = placeable ? tokensNear(placeable, { side: "ally", band: "short" }) : [];
          const reached = [{ actor: target.actor, name: target.name }, ...others.map((token) => ({ actor: token.actor, name: token.name }))];
          for (const entry of reached) await apply(entry.actor, { type: "next-check", kind: "upgradeDifficulty", amount: 1 });
          lines.push(t("Done.SuppressingImproved", { names: reached.map((entry) => entry.name).join(", ") }));
        }
        return { summary: lines.join(" ") };
      }
      case "tb-nowhere": {
        if (!target?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        await apply(target.actor, {
          type: "status",
          status: { key: MARK_B.nowhereIsSafe, name: t("Marker.NowhereIsSafe", { count: automation.amount }), img: IMG.nowhereIsSafe, untilEndOfNextTurn: true, turnOf: roller?.uuid ?? null, flags: { defenceDown: automation.amount, from: roller?.uuid ?? null, ...outOfCombatLifetime() } },
        });
        return { summary: t("Done.NowhereIsSafe", { name: target.name, count: automation.amount }) };
      }
      case "tb-stagger": {
        if (!target?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        // Stunning Blow (Improved): a round per triumph spent on it
        const rounds = automation.stacking ? 1 + (message.flags?.starwarsffg?.spend?.history ?? []).filter((entry) => entry.option === "talent-stunning-blow").length : automation.rounds ?? 1;
        await apply(target.actor, { type: "status", status: { key: "staggered", name: game.i18n.localize("SWFFG.Status.Staggered"), img: IMG.staggered, rounds } });
        return { summary: t("Done.Staggered", { name: target.name, count: rounds }) };
      }
      case "tb-status": {
        if (!target?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        await apply(target.actor, { type: "status", status: { statusId: automation.statusId, rounds: automation.rounds ?? null } });
        return { summary: game.i18n.format("SWFFG.Spend.Summary.Status", { actor: target.name, status: statusLabel(automation.statusId) }) };
      }
      case "tb-heavyHitter": {
        await this._addBreach(message);
        if (roller) await stampUse(roller, "Heavy Hitter", "session");
        return { summary: t("Done.HeavyHitter") };
      }
      case "tb-strain": {
        if (!target?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        const suffered = involuntaryStrain(target.actor, automation.amount).amount;
        const track = await chargeStrain(target.actor, suffered);
        return { summary: t(track === "wounds" ? "Done.StrainWounds" : "Done.Strain", { name: target.name, count: suffered }) };
      }
      case "tb-mostImpressive": {
        const placeable = rollerToken?.object ?? null;
        if (!placeable) throw new Error(t("Errors.NoToken"));
        const allies = tokensNear(placeable, { side: "ally", band: "short" })
          .map((token) => ({ token, distance: RangeBands.measure(placeable, token)?.distance ?? 0 }))
          .sort((a, b) => a.distance - b.distance)
          .slice(0, automation.count)
          .map((entry) => entry.token);
        if (!allies.length) throw new Error(t("Errors.NoAllies"));
        for (const ally of allies) await apply(ally.actor, { type: "next-check", kind: "advantage", amount: 1 });
        return { summary: t("Done.MostImpressive", { names: allies.map((token) => token.name).join(", ") }) };
      }
      case "tb-nextCheck": {
        if (!target?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
        await apply(target.actor, { type: "next-check", kind: automation.kind, amount: automation.amount });
        await stamp();
        return { summary: game.i18n.format("SWFFG.Spend.Summary.NextCheck", { effect: statusLabel(NEXT_CHECK[automation.kind]), actor: target.name, count: automation.amount }) };
      }
    }
    return null;
  }

  /** Heavy Hitter: Breach 1 more on the attack, written into the stored roll's Attack Boosts. */
  static async _addBreach(message) {
    return this.addQualities(message, [{ name: "Breach", rank: 1 }], "Heavy Hitter");
  }

  /**
   * Put qualities on an attack already rolled, written into the stored roll's Attack Boosts.
   * @param {ChatMessage} message
   * @param {{name: string, rank: number}[]} list  ranks add to the same quality on the weapon
   * @param {string} source  what gave them
   */
  static async addQualities(message, list, source) {
    const { default: AttackBoosts } = await import("./attack-boosts.js");
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) throw new Error(t("Errors.NoWeapon"));
    const data = JSON.parse(rolls[index]);
    const added = [];
    for (const entry of list) {
      const found = await AttackBoosts.lookupQuality(entry.name);
      added.push({ name: entry.name, rank: entry.rank, description: found?.description ?? "", img: found?.img ?? null });
    }
    const before = AttackBoosts.normalize(data.attackBoosts) ?? { damage: 0, crit: 0, qualities: [], note: "" };
    const merged = AttackBoosts.normalize({ ...before, qualities: [...before.qualities, ...added], note: [before.note, source].filter(Boolean).join(", ") });
    data.attackBoosts = merged;
    // the stored weapon copy already carries the earlier boosts: lay only the new one over it
    if (data.data) {
      const marks = data.data.flags?.starwarsffg ?? {};
      delete marks.attackBoostsApplied;
      data.data = AttackBoosts.applyToItemData(data.data, { qualities: added, note: source });
      data.data.flags.starwarsffg.attackBoosts = { summary: AttackBoosts.summary(merged), note: merged.note };
    }
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls });
  }

  /* -------------------------------------------- */
  /*  Critical Injuries                           */
  /* -------------------------------------------- */

  /**
   * What the attacker's and the target's talents add to Apply Crit's roll.
   * @returns {{bonus: number, lines: string[]}}
   */
  static critBonus(message, attacker, target) {
    const out = { bonus: 0, lines: [] };
    const add = (amount, line) => {
      if (!amount) return;
      out.bonus += amount;
      out.lines.push(line);
    };
    const item = message?.rolls?.[0]?.data;
    if (attacker && MELEE.includes(weaponSkill(item)) && talentRanks(attacker, "Juyo Savagery") > 0) {
      const dark = DestinySession.pool().dark;
      add(5 * dark, t("Crit.Juyo", { count: 5 * dark }));
    }
    const recorded = Math.max(0, Number(message?.flags?.starwarsffg?.talentCritBonus?.amount) || 0);
    if (recorded) add(recorded, t("Crit.Recorded", { count: recorded, from: message.flags.starwarsffg.talentCritBonus.from ?? "" }));
    // Makashi Finish: +10 for each Force point spent on the card (helpers/force-talents.js)
    const finish = ForceTalents.critBonus(message);
    if (finish) add(finish, t("Crit.Recorded", { count: finish, from: "Makashi Finish" }));
    // Deadly Crescendo: +10 for each successful combat check this round (helpers/signature-rules.js)
    const crescendo = SignatureRules.critBonus(attacker);
    if (crescendo) add(crescendo, t("Crit.Recorded", { count: crescendo, from: "Deadly Crescendo" }));
    const dealt = Math.max(0, Number(marker(attacker, MARK_B.toTheDeath)?.flags?.starwarsffg?.crit) || 0);
    if (dealt) add(dealt, t("Crit.ToTheDeath", { name: attacker.name, count: dealt }));
    const suffered = Math.max(0, Number(marker(target, MARK_B.toTheDeath)?.flags?.starwarsffg?.crit) || 0);
    if (suffered) add(suffered, t("Crit.ToTheDeath", { name: target.name, count: suffered }));
    const tenacious = talentRanks(target, "Tenacious");
    if (tenacious) add(-10 * tenacious, t("Crit.Tenacious", { name: target.name, count: 10 * tenacious }));
    return out;
  }

  /** Tenacious and Heavy Stance: how many more advantage a Critical against this target costs. */
  static critCost(targetActor) {
    return talentRanks(targetActor, "Tenacious") + TalentTactics.stanceCost(targetActor);
  }

  /** Unstoppable: whether a Critical Injury with this total does nothing to the actor. */
  static unstoppable(actor, total, critType = "criticalinjury") {
    return critType === "criticalinjury" && Number(total) <= 1 && talentRanks(actor, "Unstoppable") > 0;
  }

  /** Say that Unstoppable kept a Critical Injury off. */
  static async postUnstoppable(actor) {
    return postLines([t("Crit.Unstoppable", { name: actor?.name ?? "" })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-shield-heart" });
  }

  /** The target's crit-card talents still open, for the current user. */
  static _critOffers(message) {
    const data = message?.flags?.starwarsffg?.criticalRoller;
    // a result Precision Strike already changed is the attacker's, not the roll's
    if (!data?.applied || !data.target?.actorUuid || data.critType !== "criticalinjury" || data.precisionUsed) return [];
    if (!Number.isFinite(Number(data.total))) return [];
    const target = fromUuidSync(data.target.actorUuid, { strict: false });
    if (!target) return [];
    // tier D: Stronger Than Flesh, Savage Response, an ally's Return Fire! (helpers/talent-reactions.js)
    const reactions = TalentReactions.critOffers(message, data);
    if (!(game.user.isGM || target.isOwner)) return reactions;
    const used = data.defenderUsed ?? [];
    const offers = [...reactions];
    if (!used.includes("juggernaut") && talentRanks(target, "Juggernaut") > 0 && skillRank(target, "Resilience") > 0 && Number(data.total) > 1) offers.push({ key: "juggernaut", label: t("CritCard.Juggernaut", { count: 10 * skillRank(target, "Resilience") }) });
    // Armor Master (Supreme): 3 strain, once per round, while wearing armour
    const soak = 10 * Math.max(0, Math.trunc(Number(target.system?.stats?.soak?.value)) || 0);
    const armorUsed = !game.user.isGM && TalentUses.enabled && TalentUses.used(target, slug(ARMOR_SUPREME), "round");
    if (!used.includes("armorMaster") && !armorUsed && soak && Number(data.total) > 1 && talentRanks(target, ARMOR_SUPREME) > 0 && target.items.some((item) => item.type === "armour" && item.system?.equippable?.equipped)) offers.push({ key: "armorMaster", label: t("CritCard.ArmorMaster", { count: soak }) });
    // once per session: hidden from players once used (the GM may still allow it)
    const survivorUsed = !game.user.isGM && TalentUses.enabled && TalentUses.used(target, slug("Survivor's Instincts"), "session");
    if (!used.includes("survivor") && !survivorUsed && talentRanks(target, "Survivor's Instincts") > 0) offers.push({ key: "survivor", label: t("CritCard.Survivor") });
    return offers;
  }

  /** The crit card's buttons for the target's talents (clicked through the page-wide listener in register()). */
  static decorateCritCard(message, html) {
    const root = html instanceof HTMLElement ? html : html?.[0];
    const offers = this._critOffers(message);
    if (!offers.length || !root || root.querySelector(".ffg-talent-crit")) return;
    const card = root.querySelector(".ffg-critical-card") ?? root.querySelector(".message-content");
    if (!card) return;
    for (const offer of offers) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ffg-talent-crit";
      button.dataset.talent = offer.key;
      button.innerHTML = `<i class="fa-solid fa-shield-heart"></i> ${escapeHTML(offer.label)}`;
      card.append(button);
    }
  }

  /** Run a crit-card talent: Juggernaut or Survivor's Instincts. */
  static async critCardTalent(message, key) {
    const offer = this._critOffers(message).find((entry) => entry.key === key);
    if (!offer) return;
    if (TalentReactions.handles(key)) return TalentReactions.critCardTalent(message, key, { markCard: (...args) => this._markCard(...args) });
    const data = message.flags.starwarsffg.criticalRoller;
    const target = await fromUuid(data.target.actorUuid).catch(() => null);
    if (!target) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
    const total = Number(data.total);

    if (key === "juggernaut") {
      const reduce = 10 * skillRank(target, "Resilience");
      const next = Math.max(1, total - reduce);
      const paid = await payDestiny(target);
      const lines = [t("CritCard.JuggernautDone", { name: target.name, from: total, to: next }), DestinySession.spentText(paid.side, paid.pool)];
      lines.push(...(await this._replaceCrit(message, data, target, next, null)));
      return postLines(lines, { speaker: ChatMessage.getSpeaker({ actor: target }), icon: "fa-solid fa-shield-heart" });
    }

    if (key === "armorMaster") {
      if (!(await mayUse(target, ARMOR_SUPREME, "round"))) return;
      const next = Math.max(1, total - 10 * Math.max(0, Math.trunc(Number(target.system?.stats?.soak?.value)) || 0));
      await chargeStrain(target, 3);
      await stampUse(target, ARMOR_SUPREME, "round");
      const lines = [t("CritCard.ArmorMasterDone", { name: target.name, from: total, to: next }), ...(await this._replaceCrit(message, data, target, next, null, "armorMaster"))];
      return postLines(lines, { speaker: ChatMessage.getSpeaker({ actor: target }), icon: "fa-solid fa-shield-heart" });
    }

    if (key === "survivor") {
      if (!(await mayUse(target, "Survivor's Instincts", "session"))) return;
      const roller = await this._roller(data.critType);
      const table = roller._resolveApplyTable();
      if (!table) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.NoTable"));
      const modifier = Number(data.modifier) || 0;
      const roll = await new Roll(modifier === 0 ? "1d100" : `1d100 ${modifier > 0 ? "+" : "-"} ${Math.abs(modifier)}`).evaluate();
      const second = Math.max(1, roll.total);
      const item = await roller._resolveTableCritical(table, second);
      if (!item) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.NoItem"));
      // paid once there is a second result to choose from
      const paid = await payDestiny(target);
      await stampUse(target, "Survivor's Instincts", "session");
      const keepLabel = `${data.applied.name} (${total})`;
      const newLabel = this.unstoppable(target, second) ? t("CritCard.NoInjury", { total: second }) : `${item.name} (${second})`;
      const pick = await DialogV2.wait({
        window: { title: "Survivor's Instincts" },
        content: `<p>${escapeHTML(t("CritCard.SurvivorAsk", { name: target.name }))}</p>`,
        buttons: [
          { action: "keep", label: keepLabel, default: true },
          { action: "new", label: newLabel },
        ],
        rejectClose: false,
      });
      const lines = [t("CritCard.SurvivorRolled", { name: target.name, crit: newLabel }), DestinySession.spentText(paid.side, paid.pool)];
      if (pick === "new") lines.push(...(await this._replaceCrit(message, data, target, second, item, "survivor")));
      else {
        lines.push(t("CritCard.SurvivorKept", { name: target.name, crit: data.applied.name }));
        await this._markCard(message, data, "survivor", data.applied, total);
      }
      return postLines(lines, { speaker: ChatMessage.getSpeaker({ actor: target }), icon: "fa-solid fa-shield-heart" });
    }
  }

  /** A Critical Roller in apply mode, never drawn: only its table lookups are used. */
  static async _roller(critType) {
    const { default: CriticalRollerFFG } = await import("./critical-roller.js");
    return new CriticalRollerFFG({ applyContext: { critType, preferredTableName: critType === "criticaldamage" ? "Critical Damage" : "Critical Injuries" } });
  }

  /**
   * Take the card's Critical Injury off its target and put the one for a new total on (none when
   * Unstoppable stops it).
   * @returns {Promise<string[]>} lines for the card
   */
  static async _replaceCrit(message, data, target, total, item = null, usedKey = "juggernaut") {
    const lines = [];
    const stopped = this.unstoppable(target, total, data.critType);
    if (!item && !stopped) {
      const roller = await this._roller(data.critType);
      const table = roller._resolveApplyTable();
      item = table ? await roller._resolveTableCritical(table, total) : null;
      if (!item) throw new Error(game.i18n.localize("SWFFG.ApplyCrit.NoItem"));
    }
    if (!stopped && item?.name === data.applied.name) {
      lines.push(t("CritCard.Same", { crit: item.name }));
      await this._markCard(message, data, usedKey, data.applied, total);
      return lines;
    }
    const old = target.items.filter((owned) => owned.type === data.critType && (owned.flags?.starwarsffg?.critContext?.sourceMessageId ?? null) === (data.sourceMessageId ?? null) && owned.name === data.applied.name).at(-1);
    if (old) await applyToTargetActor(target, { type: "heal-crit", itemIds: [old.id], undone: true });
    if (stopped) {
      lines.push(t("Crit.Unstoppable", { name: target.name }));
      await this._markCard(message, data, usedKey, null, total);
      return lines;
    }
    const { default: CriticalRollerFFG } = await import("./critical-roller.js");
    await CriticalRollerFFG.applyCriticalTo(target.uuid, item, data.sourceMessageId ?? null);
    lines.push(t("CritCard.Replaced", { name: target.name, from: data.applied.name, to: item.name }));
    await this._markCard(message, data, usedKey, { uuid: item.uuid, name: item.name }, total);
    return lines;
  }

  /** Record on the crit card what the target's talent did (the active GM writes a card someone else made). */
  static async _markCard(message, data, usedKey, applied, total) {
    const update = {
      "flags.starwarsffg.criticalRoller.defenderUsed": [...(data.defenderUsed ?? []), usedKey],
      "flags.starwarsffg.criticalRoller.applied": applied,
      "flags.starwarsffg.criticalRoller.total": total,
    };
    if (message.isOwner) return message.update(update);
    const gm = game.users.activeGM;
    if (!gm) return;
    try {
      await gm.query(CRIT_QUERY, { messageId: message.id, usedKey, applied, total }, { timeout: 10000 });
    } catch (err) {
      CONFIG.logger?.warn?.("Talent Automation: the GM could not mark the crit card", err);
    }
  }

  /* -------------------------------------------- */
  /*  Apply Damage                                */
  /* -------------------------------------------- */

  /**
   * The Destiny Point damage talents an attack may use on one of its hits.
   * @param {ChatMessage} message
   * @param {?Actor} attacker
   * @param {object} itemData  the weapon copy
   * @returns {{key: string, talent: string, damage: number, perAlly?: number, label: string}[]}
   */
  static damageTalents(message, attacker, itemData) {
    if (!attacker || !(game.user.isGM || attacker.isOwner)) return [];
    if (!(Number(ffgOf(message).success) > 0)) return [];
    const kind = weaponSkill(itemData);
    const rows = [];
    for (const entry of DESTINY_DAMAGE) {
      if (talentRanks(attacker, entry.talent) <= 0) continue;
      if (entry.brawl && kind !== "brawl") continue;
      if (entry.perAlly) {
        if (itemData?.type === "shipweapon") continue;
        if (TalentUses.enabled && TalentUses.used(attacker, slug(entry.talent), "round")) continue;
        rows.push({ key: entry.key, talent: entry.talent, damage: 0, perAlly: entry.perAlly, label: t("Damage.MoreOfUs") });
        continue;
      }
      const damage = entry.characteristic ? characteristic(attacker, entry.characteristic) : skillRank(attacker, entry.skill);
      if (damage > 0) rows.push({ key: entry.key, talent: entry.talent, damage, label: t("Damage.OneHit", { count: damage }) });
    }
    // Anatomy Lessons, Deathblow, Dead to Rights, Barrage, Deadly Accuracy (helpers/talent-veterans.js)
    rows.push(...TalentVeterans.damageRows(message, attacker, itemData));
    // Ride Down, Drive By, Ambush, Pressure Point... (helpers/talent-upgrades.js)
    rows.push(...TalentUpgrades.damageRows(message, attacker, itemData));
    // Concentrated Barrage (helpers/crew-actions.js)
    rows.push(...CrewActions.damageRows(message));
    // Power From Beyond: no Destiny Point, a committed Force die (helpers/talent-mystic.js)
    const beyond = TalentMystic.damageRow(message, attacker);
    if (beyond) rows.push(beyond);
    // Finish the Job: damage for the attacker's own Critical Injuries (helpers/signature-rules.js)
    const finish = SignatureRules.damageRow(attacker);
    if (finish) rows.push(finish);
    return rows;
  }

  /** Apply Damage's rows for {@link damageTalents}. */
  static damageTalentsHTML(rows) {
    if (!rows.length) return "";
    const lines = (free) => rows
      .filter((row) => Boolean(row.free) === free)
      .map((row) => {
        const allies = row.perAlly ? ` <input type="number" name="talentdmg-allies-${row.key}" value="1" min="0" style="width:3.5em;" title="${escapeHTML(t("Damage.AlliesHint"))}" />` : "";
        return `<label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="talentdmg-${row.key}" ${row.checked ? "checked" : ""} /> <strong>${escapeHTML(row.talent)}</strong> ${escapeHTML(row.label)}${allies}</label>`;
      })
      .join("");
    const section = (legend, body) => (body ? `<fieldset style="margin-top:6px;"><legend>${escapeHTML(legend)}</legend>${body}</fieldset>` : "");
    return section(t("Damage.Legend"), lines(false)) + section(t("Damage.LegendFree"), lines(true));
  }

  /** What was ticked in Apply Damage: `{total, chosen: [{talent, damage}]}`. */
  static readDamageTalents(root, rows) {
    const chosen = [];
    for (const row of rows) {
      if (!root.querySelector(`[name="talentdmg-${row.key}"]`)?.checked) continue;
      const allies = row.perAlly ? Math.max(0, parseInt(root.querySelector(`[name="talentdmg-allies-${row.key}"]`)?.value, 10) || 0) : 0;
      const damage = row.perAlly ? row.perAlly * allies : row.damage;
      if (damage > 0 || row.pressure) chosen.push({ key: row.key, talent: row.talent, damage, perRound: Boolean(row.perAlly), free: Boolean(row.free), signature: Boolean(row.signature), veteran: Boolean(row.veteran), crew: Boolean(row.crew), upgrade: Boolean(row.upgrade), pressure: Boolean(row.pressure), payer: row.payer ?? null });
    }
    return { total: chosen.reduce((sum, entry) => sum + entry.damage, 0), chosen };
  }

  /** Pay the Destiny Points for the ticked talents (before the damage lands). @returns {Promise<string[]>} */
  static async payDamageTalents(attacker, chosen, message = null, itemData = null) {
    const lines = [];
    for (const entry of chosen) {
      if (entry.free) {
        if (entry.crew) continue;
        lines.push(entry.upgrade ? await TalentUpgrades.damageRowUsed(attacker, entry) : entry.veteran ? await TalentVeterans.damageRowUsed(attacker, entry, itemData) : entry.signature ? SignatureRules.damageRowUsed(attacker, entry.damage) : await TalentMystic.damageRowUsed(message, attacker, entry.damage));
        continue;
      }
      const paid = await payDestiny(attacker);
      lines.push(t("Damage.Paid", { name: attacker.name, talent: entry.talent, count: entry.damage }), DestinySession.spentText(paid.side, paid.pool));
      if (entry.perRound) await stampUse(attacker, entry.talent, "round");
    }
    return lines;
  }

  /**
   * Overkill, once the damage is in: a foe pushed past its wound threshold lets the attacker, for 2 strain,
   * put a hit on another foe within short range (engaged for melee). The talent: the incapacitating hit's
   * damage minus the original target's soak, which as a hit the other foe soaks (Pierce as on the attack).
   * @param {ChatMessage} message
   * @param {{attacker: ?Actor, target: TokenDocument, itemData: object, damage: number, pierce: number}} context
   */
  static async offerOverkill(message, { attacker, target, itemData, damage, pierce = 0 }) {
    if (!attacker || !target?.actor || !(damage > 0) || talentRanks(attacker, "Overkill") <= 0) return;
    if (message.flags?.starwarsffg?.overkillUsed) return;
    const actor = target.actor;
    if (actor.type === "vehicle") return;
    const wounds = actor.system?.stats?.wounds ?? {};
    if (!(Number(wounds.value) > Number(wounds.max))) return;
    const placeable = target.object ?? null;
    if (!placeable) return;
    const band = MELEE.includes(weaponSkill(itemData)) ? "engaged" : "short";
    const foes = tokensNear(placeable, { side: "ally", band }).filter((token) => token.actor && token.actor.type !== "vehicle");
    if (!foes.length) return;
    const choice = await DialogV2.wait({
      window: { title: "Overkill" },
      content: `<p>${escapeHTML(t("Overkill.Ask", { name: target.name, count: damage, attacker: attacker.name }))}</p>
        <div class="form-group"><label>${escapeHTML(t("Overkill.Foe"))}</label><select name="foe">${foes.map((token) => `<option value="${escapeHTML(token.document.uuid)}">${escapeHTML(token.name)}</option>`).join("")}</select></div>`,
      buttons: [
        { action: "yes", label: t("Overkill.Apply"), default: true, callback: (_event, button) => button.form.elements.foe.value },
        { action: "no", label: t("Overkill.Skip") },
      ],
      rejectClose: false,
    });
    if (!choice || choice === "no") return;
    const foe = foes.find((token) => token.document.uuid === choice);
    if (!foe) return;
    const soak = Number(foe.actor.system?.stats?.soak?.value) || 0;
    const applied = Math.max(0, damage - Math.max(0, soak - Math.max(0, Number(pierce) || 0)));
    if (applied > 0) await applyToTargetActor(foe.actor, { type: "damage", path: "system.stats.wounds.value", delta: applied });
    const track = await chargeStrain(attacker, 2);
    if (message.isOwner) await message.update({ "flags.starwarsffg.overkillUsed": true });
    return postLines([t(track === "wounds" ? "Overkill.DoneWounds" : "Overkill.Done", { attacker: attacker.name, foe: foe.name, damage, count: applied })], { speaker: ChatMessage.getSpeaker({ actor: attacker }), icon: "fa-solid fa-burst" });
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!actor) return [];
    const out = [];
    const used = (talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
    if (talentRanks(actor, "Where It Hurts") > 0 && skillRank(actor, "Perception") > 0) {
      out.push({ key: "whereItHurts", talent: "Where It Hurts", label: t("Pilot.WhereItHurts"), icon: "fa-solid fa-droplet", used: used("Where It Hurts", "encounter"), maneuver: true, active: !!marker(actor, MARK_B.whereItHurts), tooltip: t("Pilot.WhereItHurtsHint") });
    }
    if (talentRanks(actor, "To the Death!") > 0) {
      out.push({ key: "toTheDeath", talent: "To the Death!", label: t("Pilot.ToTheDeath"), icon: "fa-solid fa-skull", used: used("To the Death!", "session"), maneuver: true, active: !!marker(actor, MARK_B.toTheDeath), tooltip: t("Pilot.ToTheDeathHint") });
    }
    return out;
  }

  static async run(actor, key, pilot = {}) {
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    if (key === "whereItHurts") {
      if (!(await mayUse(actor, "Where It Hurts", "encounter"))) return;
      const targets = targetsOf(actor);
      if (targets.length !== 1) return ui.notifications.warn(game.i18n.localize("SWFFG.TalentCombat.Errors.OneTarget"));
      const target = targets[0];
      const own = tokenOf(actor);
      const band = own ? RangeBands.measure(own, target)?.band : null;
      if (band && !["engaged", "short", "medium", "long"].includes(band)) return ui.notifications.warn(t("Errors.TooFar", { name: target.name }));
      const max = skillRank(actor, "Perception");
      const count = await askCount("Where It Hurts", game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max }), max);
      if (!count) return;
      if (!(await spendManeuver())) return;
      const track = await chargeStrain(actor, count);
      await applyToTargetActor(actor, { type: "status", status: { key: MARK_B.whereItHurts, name: t("Marker.WhereItHurts", { name: target.name, count }), img: IMG.whereItHurts, flags: { actorUuid: target.actor.uuid, name: target.name, pierce: count, ...encounterLifetime() } } });
      await stampUse(actor, "Where It Hurts", "encounter");
      return postLines([t(track === "wounds" ? "Done.WhereItHurtsWounds" : "Done.WhereItHurts", { name: actor.name, target: target.name, count })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-droplet" });
    }
    if (key === "toTheDeath") {
      if (!(await mayUse(actor, "To the Death!", "session"))) return;
      const max = characteristic(actor, "Willpower");
      if (!max) return;
      const count = await askCount("To the Death!", game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max }), max);
      if (!count) return;
      if (!(await spendManeuver())) return;
      const track = await chargeStrain(actor, count);
      await applyToTargetActor(actor, { type: "status", status: { key: MARK_B.toTheDeath, name: t("Marker.ToTheDeath", { count: 10 * count }), img: IMG.toTheDeath, flags: { crit: 10 * count, ...encounterLifetime() } } });
      await stampUse(actor, "To the Death!", "session");
      return postLines([t(track === "wounds" ? "Done.ToTheDeathWounds" : "Done.ToTheDeath", { name: actor.name, count, crit: 10 * count })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-skull" });
    }
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** Call once at ready (after TalentCombat.register). */
  static register(enabled) {
    if (CONFIG.queries) {
      CONFIG.queries[CRIT_QUERY] = async ({ messageId, usedKey, applied, total } = {}, { user } = {}) => {
        const message = game.messages.get(messageId);
        const data = message?.flags?.starwarsffg?.criticalRoller;
        const target = data?.target?.actorUuid ? await fromUuid(data.target.actorUuid) : null;
        // only for the owner of the crit's target
        if (!message || !target || !user || !target.testUserPermission?.(user, "OWNER")) throw new Error("Not allowed");
        await message.update({
          "flags.starwarsffg.criticalRoller.defenderUsed": [...(data.defenderUsed ?? []), String(usedKey)],
          "flags.starwarsffg.criticalRoller.applied": applied ?? null,
          "flags.starwarsffg.criticalRoller.total": Number(total) || null,
        });
        return true;
      };
    }
    if (!enabled) return;
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(".ffg-talent-crit") : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this.critCardTalent(message, button.dataset.talent)
        .catch((err) => {
          console.error("Star Wars FFG | Talent crit button failed", err);
          ui.notifications.error(err?.message || t("Errors.Failed"));
        })
        .finally(() => {
          button.disabled = false;
        });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
