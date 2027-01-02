/**
 * Talent Automation, the talents the December 2026 scan found left over (same toggle as helpers/talent-automation.js).
 * Found by name; keys "tx-...", markers "talent-tx-...".
 *
 *   Army of One           once per encounter, after a Critical Injury or a defeated foe: a Destiny Point, and an attack on
 *                         another foe an equipped weapon reaches. Offered on a card, and in the Character Pilot
 *   Bad Info              Pilot: once per session, an opposed Knowledge check; until the session ends, one of that target's
 *                         roll cards may be given a despair (a button on the card, for the character's player and the GM)
 *   Bloodlust             a Critical Injury or a defeated foe: boost dice equal to ranks on the next check, by itself
 *   Congenial             the Talents panel, on the character's Charm and Negotiation; as a target of one, asked for before
 *                         the roll (helpers/defense-prompt.js)
 *   Danger Close          the token moving up to a foe in combat: a failure on that foe's next check; Improved: a success on
 *                         the character's own
 *   Defensive Stance      Pilot: a maneuver, once per round; melee attacks at the character upgraded until its next turn
 *   Duelist's Training    a boost on Melee (and Lightsaber) checks while engaged with exactly one enemy
 *   From the Shadows      initiative: a tick box for the two boosts of an ambush, where the character's own copy of the
 *                         talent has them (older copies have not). (Stealth is offered for initiative to everybody: combat-ffg.js)
 *   Greased Palms         the Talents panel, on social checks: 50 credits per upgrade, and a maneuver
 *   Loom                  an ally engaged with the character: advantage equal to Coercion ranks on its successful Charm,
 *                         Deception or Negotiation, by itself; a tick box where nothing can be measured
 *   Nexus Search          Pilot: a maneuver; the next Knowledge check this turn upgraded twice, its difficulty once
 *   No Escape             Spend Results, on the character's Coercion or a foe's Discipline: no free maneuver next turn
 *   No Witnesses          once per encounter, after a defeated foe: a Hard Stealth check; undetected, on a success
 *   ...They Can't Refuse  the Talents panel, on social checks: once per session, 3 strain, rolled with Coercion; a success
 *                         gives a target a despair on its next check
 *
 * Tokens are moved by hand.
 */
import RangeBands from "./range-bands.js";
import DiceHelpers from "./dice-helpers.js";
import SpendResults from "./spend-results.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentChecks from "./talent-checks.js";
import TalentReactions, { equippedWeapons, incapacitated, pickWeapon, postReactions } from "./talent-reactions.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentUses from "./talent-uses.js";
import TalentUpgrades from "./talent-upgrades.js";
import DestinySession from "./destiny-session.js";
import PcAbilities, { tookDown } from "./pc-abilities.js";
import CurrencyManager from "./currency.js";
import { askChoices, askCount, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, tokenOf, tokensNear } from "./talent-combat.js";
import { mark, oneTarget, rankOf, rollTalentCheck, skillChanges, skillKeyOf } from "./talent-tactics.js";
import { activeCombat } from "./combat-turns.js";
import { applyToTargetActor } from "./gm-bridge.js";

const ARMY = "Army of One";
const BAD_INFO = "Bad Info";
const BLOODLUST = "Bloodlust";
const CONGENIAL = "Congenial";
const CLOSE = "Danger Close";
const CLOSE_IMPROVED = "Danger Close (Improved)";
const STANCE = "Defensive Stance";
const DUELIST = "Duelist's Training";
const SHADOWS = "From the Shadows";
const PALMS = "Greased Palms";
const LOOM = "Loom";
const NEXUS = "Nexus Search";
const NO_ESCAPE = "No Escape";
const WITNESSES = "No Witnesses";
const REFUSE = "...They Can't Refuse";

/** The markers' `tool` keys. */
export const XMARK = Object.freeze({
  badInfo: "talent-tx-bad-info",
  bloodlust: "talent-tx-bloodlust",
  dangerClose: "talent-tx-danger-close",
  dangerCloseOwn: "talent-tx-danger-close-own",
  stance: "talent-tx-defensive-stance",
  nexus: "talent-tx-nexus-search",
  noEscape: "talent-tx-no-escape",
  refuse: "talent-tx-cant-refuse",
});

const BAD_INFO_QUERY = "starwarsffg.badInfo";
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const CONGENIAL_SKILLS = ["charm", "negotiation"];
const LOOM_SKILLS = ["charm", "deception", "negotiation"];
const DUEL_SKILLS = ["melee", "lightsaber"];
const MELEE = ["melee", "brawl", "lightsaber"];
const WEAPON_SKILLS = [...MELEE, "rangedlight", "rangedheavy", "gunnery"];
const BANDS = ["engaged", "short", "medium", "long", "extreme"];
const PALMS_COST = 50;
const REFUSE_STRAIN = 3;
const NEXUS_UPGRADES = 2;
const AMBUSH_BOOST = 2;
/** How long a card or a Critical counts as fresh. */
const CARD_AGE = 60 * 60 * 1000;

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentMisc.${key}`, data) : game.i18n.localize(`SWFFG.TalentMisc.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
const nameOf = (actor) => tokenOf(actor)?.name ?? actor?.token?.name ?? actor?.name ?? "";
const checkSkill = (message) => normalize(message?.flags?.starwarsffg?.check?.skill);
const succeeded = (message) => Number(message?.rolls?.find?.((roll) => roll?.ffg)?.ffg?.success) > 0;
const recent = (message) => Date.now() - (Number(message?.timestamp) || 0) <= CARD_AGE;

/** The markers of a kind that several characters may each have put on somebody. */
const markersLike = (actor, prefix) => (actor?.effects ?? []).filter((effect) => !effect.disabled && String(effect.flags?.starwarsffg?.tool ?? "").startsWith(prefix));

export default class TalentMisc {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("tx-");
  }

  /** Whether a skill (its normalized key) is one of the actor's Knowledge skills. */
  static _isKnowledge(actor, skill) {
    if (!skill) return false;
    if (skill.startsWith("knowledge")) return true;
    return Object.entries(actor?.system?.skills ?? {}).some(([key, entry]) => normalize(key) === skill && entry?.type === "Knowledge");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => has(actor, talent) && out.push({ key: `tx-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    entry("defensiveStance", STANCE, "fa-solid fa-shield-halved", { maneuver: true, used: used(actor, STANCE, "round"), active: !!marker(actor, XMARK.stance) });
    entry("nexusSearch", NEXUS, "fa-solid fa-magnifying-glass", { maneuver: true, active: !!marker(actor, XMARK.nexus) });
    entry("badInfo", BAD_INFO, "fa-solid fa-file-circle-question", { action: true, used: used(actor, BAD_INFO, "session") });
    entry("armyOfOne", ARMY, "fa-solid fa-person-military-rifle", { used: used(actor, ARMY, "encounter") });
    entry("noWitnesses", WITNESSES, "fa-solid fa-user-ninja", { used: used(actor, WITNESSES, "encounter") });
    entry("bloodlust", BLOODLUST, "fa-solid fa-droplet", { active: !!marker(actor, XMARK.bloodlust) });
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    const say = (lines, icon) => postLines(lines, { speaker: speakerOf(actor), icon });
    switch (String(fullKey).replace(/^tx-/, "")) {
      case "defensiveStance": {
        if (!(await mayUse(actor, STANCE, "round"))) return;
        const max = talentRanks(actor, STANCE);
        const count = await askCount(STANCE, game.i18n.format("SWFFG.TalentCombat.Ask.Strain", { max }), max);
        if (!count || !(await spendManeuver())) return;
        const track = await chargeStrain(actor, count);
        // as Side Step, its ranged twin: until the character's next turn
        await mark(actor, { key: XMARK.stance, name: t("Marker.DefensiveStance", { count }), img: "icons/svg/shield.svg", flags: { incomingUpgradesMelee: count }, life: { untilNextTurnStart: true, turnOf: actor.uuid } });
        await stampUse(actor, STANCE, "round");
        return say([t(track === "wounds" ? "Done.DefensiveStanceWounds" : "Done.DefensiveStance", { name: nameOf(actor), count })], "fa-solid fa-shield-halved");
      }
      case "nexusSearch":
        if (!(await spendManeuver())) return;
        await mark(actor, { key: XMARK.nexus, name: t("Marker.NexusSearch"), img: "icons/svg/eye.svg", life: { untilEndOfTurn: true, turnOf: actor.uuid } });
        return say([t("Done.NexusSearch", { name: nameOf(actor) })], "fa-solid fa-magnifying-glass");
      case "badInfo":
        return this._badInfoCheck(actor, fullKey, pilot);
      case "armyOfOne": {
        const lines = await this._armyOfOne(actor);
        return lines ? say(lines, "fa-solid fa-person-military-rifle") : null;
      }
      case "noWitnesses":
        return this._noWitnesses(actor);
      case "bloodlust":
        return say([await this._bloodlust(actor)].filter(Boolean), "fa-solid fa-droplet");
    }
    return null;
  }

  /** The Apply button of a talent's check (talent-actions.js). */
  static async apply(_message, actor, flag) {
    if (flag.key === "tx-noWitnesses") {
      await PcAbilities._hide(actor, WITNESSES);
      return { lines: [t("Done.NoWitnesses", { name: nameOf(actor) })] };
    }
    if (flag.key === "tx-badInfo") {
      const target = await fromUuid(flag.targetUuid).catch(() => null);
      if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
      await mark(target.actor, { key: `${XMARK.badInfo}-${slug(actor.id)}`, name: t("Marker.BadInfo", { name: nameOf(actor) }), img: "icons/svg/hazard.svg", flags: { badInfoFrom: actor.uuid, since: Date.now() }, life: { session: true } });
      return { lines: [t("Done.BadInfo", { name: nameOf(actor), foe: target.name })] };
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Read around a check                         */
  /* -------------------------------------------- */

  /** TalentCombat.situation's part for these talents; `skill` is the normalized key. */
  static situation(actor, weapon, _kind, _targets, skill, out) {
    if (!this.enabled || !actor) return;
    const own = tokenOf(actor);

    if (DUEL_SKILLS.includes(skill) && own && has(actor, DUELIST)) {
      const foes = tokensNear(own, { side: "enemy", band: "engaged" }).filter((token) => !incapacitated(token.actor));
      if (foes.length === 1) {
        out.boost += 1;
        out.lines.push(t("Lines.DuelistsTraining", { foe: foes[0].name }));
      }
    }
    if (weapon) return;

    if (marker(actor, XMARK.nexus) && this._isKnowledge(actor, skill)) {
      out.upgrade += NEXUS_UPGRADES;
      out.upgradeDifficulty += 1;
      out.consumeOwn.push(XMARK.nexus);
      out.nexusSearch = true;
      out.lines.push(t("Lines.NexusSearch"));
    }
    if (LOOM_SKILLS.includes(skill) && own) {
      const holders = tokensNear(own, { side: "ally", band: "engaged" }).filter((token) => token.actor.uuid !== actor.uuid && has(token.actor, LOOM));
      const best = holders.map((token) => ({ name: token.name, count: rankOf(token.actor, "Coercion") })).sort((a, b) => b.count - a.count)[0];
      if (best?.count) {
        out.loom = best;
        out.lines.push(t("Lines.Loom", best));
      }
    }
  }

  /** The message flag the Nexus Search spend reads. */
  static messageFlags(app) {
    return app?.talentCombat?.nexusSearch ? { nexusSearch: true } : {};
  }

  /** Once the check is rolled: Loom on a success. @returns {Promise<string[]>} */
  static async afterRoll(extras, message) {
    if (!extras?.loom || !succeeded(message)) return [];
    // rolled with another skill after all
    const rolled = checkSkill(message);
    if (rolled && !LOOM_SKILLS.includes(rolled)) return [];
    return TalentChecks.afterEffects(message, [{ after: "loom", data: extras.loom }]);
  }

  /* -------------------------------------------- */
  /*  The roll dialog's Talents panel             */
  /* -------------------------------------------- */

  static options({ app, actor, skill, item, add }) {
    if (!this.enabled || !skill || !actor || item?.type === "weapon") return;
    const kind = normalize(skill);

    const congenial = CONGENIAL_SKILLS.includes(kind) ? talentRanks(actor, CONGENIAL) : 0;
    if (congenial) {
      add({ key: "congenial", talent: CONGENIAL, label: t("Option.Congenial"), kind: "count", max: congenial, strainPer: 1, limit: (pool) => pool.challenge, apply: (pool, count) => {
        const change = Math.min(count, nat(pool.challenge));
        pool.challenge -= change;
        pool.difficulty = nat(pool.difficulty) + change;
      } });
    }

    const palms = SOCIAL.includes(kind) ? talentRanks(actor, PALMS) : 0;
    if (palms) {
      // an adversary's purse is the GM's to say; a player's character needs the money
      const purse = Math.floor(CurrencyManager.getBalance(actor) / PALMS_COST);
      const max = actor.hasPlayerOwner ? Math.min(palms, purse) : palms;
      if (max > 0) {
        add({ key: "greasedPalms", talent: PALMS, label: t("Option.GreasedPalms", { cost: CurrencyManager.format(PALMS_COST) }), kind: "count", max, strainPer: 0, after: "greasedPalms", quiet: true, apply: (pool, count) => pool.upgrade(count), refuse: () => (this._maneuverFor(actor) ? null : t("Errors.NoManeuver", { talent: PALMS })) });
      }
    }

    if (SOCIAL.includes(kind) && kind !== "coercion" && app.profile?.rebuild && has(actor, REFUSE)) {
      const coercion = skillKeyOf(actor, "Coercion");
      if (coercion) add({ key: "cantRefuse", talent: REFUSE, label: t("Option.CantRefuse", { count: REFUSE_STRAIN }), strain: REFUSE_STRAIN, period: "session", swap: { skill: coercion, characteristic: null }, after: "cantRefuse" });
    }

    // Loom where nothing says who is engaged with whom: the table's call
    if (LOOM_SKILLS.includes(kind) && actor.hasPlayerOwner) {
      const holders = game.actors.filter((other) => other.type === "character" && other.hasPlayerOwner && other.id !== actor.id && has(other, LOOM) && !(tokenOf(actor) && tokenOf(other)));
      const best = holders.map((holder) => ({ holder, count: rankOf(holder, "Coercion") })).sort((a, b) => b.count - a.count)[0];
      if (best?.count) add({ key: `loom-${best.holder.id}`, talent: LOOM, label: t("Option.Loom", { name: best.holder.name, count: best.count }), actorUuid: best.holder.uuid, quiet: true, after: "loom", data: { name: best.holder.name, count: best.count } });
    }
  }

  /** What the maneuver of Greased Palms would cost now; null when there is none left to take. */
  static _maneuverFor(actor) {
    const pilot = game.ffg?.CharacterPilot;
    return pilot?.enabled ? pilot.planManeuvers(actor, 1) : { strain: 0 };
  }

  /** What the ticked options do once the check is rolled (TalentOptions.afterRoll). @returns {Promise<string[]>} */
  static async afterOptions(message, chosen) {
    const lines = [];
    for (const choice of chosen) {
      if (choice.after !== "greasedPalms" && choice.after !== "cantRefuse") continue;
      const actor = await fromUuid(choice.actorUuid).catch(() => null);
      if (!actor) continue;
      if (choice.after === "greasedPalms") {
        const cost = nat(choice.count) * PALMS_COST;
        const paid = CurrencyManager.getBalance(actor) >= cost;
        if (paid) await CurrencyManager.deduct(actor, cost);
        const strain = nat(this._maneuverFor(actor)?.strain);
        if (game.ffg?.CharacterPilot?.enabled) await applyToTargetActor(actor, { type: "take-maneuvers", count: 1 });
        lines.push(t(paid ? "Done.GreasedPalms" : "Done.GreasedPalmsUnpaid", { name: nameOf(actor), cost: CurrencyManager.format(cost), count: nat(choice.count) }));
        if (strain) lines.push(t("Done.ManeuverStrain", { name: nameOf(actor), count: strain }));
      } else if (succeeded(message)) {
        const targets = (message.flags?.starwarsffg?.attack?.targets ?? []).map((uuid) => fromUuidSync(uuid, { strict: false })).filter((token) => token?.actor && token.actor.uuid !== actor.uuid);
        let target = targets[0] ?? null;
        if (targets.length > 1) {
          const picked = await askChoices({ title: REFUSE, hint: t("Ask.CantRefuse"), choices: targets.map((token, index) => ({ value: token.uuid, label: token.name, checked: index === 0 })), one: true });
          target = targets.find((token) => picked?.values?.includes(token.uuid)) ?? target;
        }
        if (target) await mark(target.actor, { key: XMARK.refuse, name: t("Marker.CantRefuse"), img: "icons/svg/hazard.svg", changes: skillChanges(target.actor, "despair", 1), life: { once: true, encounter: true } });
        lines.push(t(target ? "Done.CantRefuse" : "Done.CantRefuseByHand", { foe: target?.name ?? "" }));
      } else lines.push(t("Done.CantRefuseFailed"));
    }
    return lines;
  }

  /* -------------------------------------------- */
  /*  A foe defeated, or critically injured       */
  /* -------------------------------------------- */

  /**
   * @param {Actor} actor
   * @param {{quiet?: boolean}} [options]  say nothing when the dice already wait: a hit and its Critical are two occasions
   * @returns {Promise<?string>} the line to post
   */
  static async _bloodlust(actor, { quiet = false } = {}) {
    const count = talentRanks(actor, BLOODLUST);
    if (!count || (quiet && marker(actor, XMARK.bloodlust))) return null;
    await mark(actor, { key: XMARK.bloodlust, name: t("Marker.Bloodlust", { count }), img: "icons/svg/blood.svg", changes: skillChanges(actor, "boost", count), life: { once: true, encounter: true } });
    return t("Done.Bloodlust", { name: nameOf(actor), count });
  }

  /** The buttons a character gets for a foe it has just defeated (or only injured). */
  static _downRows(attacker, target, defeated) {
    const rows = [];
    // the rest of a minion group are foes of their own
    const exceptUuid = target.actor?.type === "minion" ? null : (target.document ?? target).uuid ?? null;
    const name = nameOf(attacker);
    if (has(attacker, ARMY) && !used(attacker, ARMY, "encounter") && equippedWeapons(attacker, WEAPON_SKILLS).length) rows.push({ reaction: "tx-army", actorUuid: attacker.uuid, exceptUuid, label: t("Card.ArmyOfOne", { name }) });
    if (defeated && has(attacker, WITNESSES) && !used(attacker, WITNESSES, "encounter")) rows.push({ reaction: "tx-witnesses", actorUuid: attacker.uuid, label: t("Card.NoWitnesses", { name }) });
    return rows;
  }

  /** Whether damage just taken defeated someone: over a threshold by it, or a member of a minion group lost. */
  static tookDown(actor, applied, pool) {
    return incapacitated(actor) ? TalentSwashbuckler._defeatedBy(actor, applied, pool) : tookDown(actor, applied, pool);
  }

  /** Apply Damage: Bloodlust by itself, the rest as rows for its reaction card. */
  static async afterDamage({ message = null, attacker, target, applied, pool }) {
    const foe = target?.actor;
    if (!this.enabled || !attacker || !foe || foe.uuid === attacker.uuid || !this.tookDown(foe, applied, pool)) return [];
    const line = await this._bloodlust(attacker, { quiet: true });
    if (line) await postLines([line], { speaker: speakerOf(attacker), icon: "fa-solid fa-droplet" });
    await TalentUpgrades.felled(message, attacker);
    return this._downRows(attacker, target, true);
  }

  /**
   * A foe taken down or injured outside Apply Damage: a minion killed by a Critical, a blast, a Critical Injury.
   * @param {ChatMessage} message  the attack
   * @param {object} target        the foe's token (or `{actor, name}`)
   */
  static async felled(message, target, { defeated = true } = {}) {
    const attacker = message ? TalentAutomation.attacker(message) : null;
    if (!this.enabled || !attacker || !target?.actor || target.actor.uuid === attacker.uuid) return;
    // Hunter (Improved) (helpers/talent-upgrades.js)
    await TalentUpgrades.felled(message, attacker);
    const line = await this._bloodlust(attacker, { quiet: true });
    if (line) await postLines([line], { speaker: speakerOf(attacker), icon: "fa-solid fa-droplet" });
    const rows = this._downRows(attacker, target, defeated);
    // the damage card of the same attack may have offered it already
    const asked = game.messages.contents.slice(-20).some((card) => (card.flags?.starwarsffg?.talentReactions?.rows ?? []).some((row) => row.reaction === "tx-army") && card.flags.starwarsffg.talentReactions.sourceMessageId === message.id);
    await postReactions(asked ? rows.filter((row) => row.reaction !== "tx-army") : rows, { speaker: speakerOf(attacker), sourceMessageId: message.id, attackerUuid: attacker.uuid });
  }

  /** Criticals already answered, so one that a talent replaces is not answered twice. */
  static _crits = new Set();

  static async _onCrit(item) {
    const context = item.flags?.starwarsffg?.critContext;
    const target = item.parent;
    if (item.type !== "criticalinjury" || context?.appliedBy !== game.user.id || !context.sourceMessageId || !(target instanceof Actor)) return;
    const message = game.messages.get(context.sourceMessageId);
    const key = `${context.sourceMessageId}:${target.uuid}`;
    if (!message || !recent(message) || this._crits.has(key)) return;
    this._crits.add(key);
    await this.felled(message, tokenOf(target) ?? { actor: target, name: target.name }, { defeated: false });
  }

  /** @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async react(row, actor) {
    if (row.reaction === "tx-army") return (await this._armyOfOne(actor, row.exceptUuid)) ?? false;
    if (row.reaction === "tx-witnesses") await this._noWitnesses(actor);
    // the check itself says it was used; a dialog closed without rolling leaves the button
    return false;
  }

  /** A foe an equipped weapon reaches, a Destiny Point, and the attack's roll dialog (no action spent). */
  static async _armyOfOne(actor, exceptUuid = null) {
    if (!(await mayUse(actor, ARMY, "encounter"))) return null;
    const own = tokenOf(actor);
    const weapons = equippedWeapons(actor, WEAPON_SKILLS);
    if (!weapons.length) return void ui.notifications.warn(game.i18n.localize("SWFFG.TalentReactions.Errors.NoWeapon")) ?? null;
    let choices = weapons;
    let foe = null;
    if (own) {
      const reaches = (weapon, token) => {
        const band = BANDS.indexOf(RangeBands.measure(own, token)?.band);
        const reach = RangeBands.isMelee(weapon) ? "engaged" : RangeBands.weaponReach(weapon);
        return band >= 0 && (!reach || band <= BANDS.indexOf(reach));
      };
      const foes = tokensNear(own, { side: "enemy", band: "extreme" }).filter((token) => token.document.uuid !== exceptUuid && !incapacitated(token.actor) && weapons.some((weapon) => reaches(weapon, token)));
      if (!foes.length) return void ui.notifications.warn(t("Errors.NoOtherFoe")) ?? null;
      foes.sort((a, b) => RangeBands.measure(own, a).distance - RangeBands.measure(own, b).distance);
      foe = foes[0];
      if (foes.length > 1) {
        const picked = await askChoices({ title: ARMY, hint: t("Ask.ArmyOfOne"), choices: foes.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index === 0 })), one: true });
        foe = foes.find((token) => picked?.values?.includes(token.document.uuid)) ?? null;
        if (!foe) return null;
      }
      choices = weapons.filter((weapon) => reaches(weapon, foe));
    }
    const weapon = await pickWeapon(ARMY, choices);
    if (!weapon) return null;
    let paid;
    try {
      paid = await payDestiny(actor);
    } catch (err) {
      return void ui.notifications.warn(err?.message ?? String(err)) ?? null;
    }
    await stampUse(actor, ARMY, "encounter");
    foe?.setTarget(true, { releaseOthers: true });
    // not waited for: the dialog stays open as long as its player likes
    DiceHelpers.rollItem(weapon.id, actor).catch((err) => CONFIG.logger?.warn?.("Army of One: could not open the attack", err));
    return [t(foe ? "Done.ArmyOfOne" : "Done.ArmyOfOneAny", { name: nameOf(actor), foe: foe?.name ?? "", weapon: weapon.name }), DestinySession.spentText(paid.side, paid.pool)];
  }

  static async _noWitnesses(actor) {
    if (!(await mayUse(actor, WITNESSES, "encounter"))) return null;
    return rollTalentCheck(actor, { key: "tx-noWitnesses", talent: WITNESSES, skills: ["Stealth"], difficulty: 3, period: "encounter" });
  }

  /* -------------------------------------------- */
  /*  Bad Info                                    */
  /* -------------------------------------------- */

  static async _badInfoCheck(actor, key, pilot) {
    const target = oneTarget(actor);
    if (!target || !(await mayUse(actor, BAD_INFO, "session"))) return null;
    const dice = (skill) => Math.max(nat(skill.rank), nat(actor.system.characteristics?.[skill.characteristic]?.value)) * 10 + Math.min(nat(skill.rank), nat(actor.system.characteristics?.[skill.characteristic]?.value));
    const skills = Object.entries(actor.system?.skills ?? {})
      .filter(([name]) => this._isKnowledge(actor, normalize(name)))
      .sort((a, b) => dice(b[1]) - dice(a[1]))
      .map(([name]) => name);
    if (!skills.length) return ui.notifications.warn(game.i18n.format("SWFFG.TalentActions.Errors.NoSkill", { skill: "Knowledge" }));
    // opposed by the target's own ranks in the Knowledge skill picked
    return rollTalentCheck(actor, { key, talent: BAD_INFO, skills, opposed: { actor: target.actor, sameSkill: true }, period: "session", pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
  }

  /** Bad Info on whoever made this card's check, put there before it: one entry per character that knows better. */
  static _badInfo(message) {
    if (!this.enabled || !message || message.isContentVisible === false || !recent(message)) return [];
    const flags = message.flags ?? {};
    if (flags.core?.initiativeRoll || flags.starwarsffg?.destinyRerolledAs || !message.rolls?.some?.((roll) => roll?.hasFFG)) return [];
    const roller = SpendResults.rollerActor(message);
    return markersLike(roller, XMARK.badInfo)
      .filter((effect) => Number(message.timestamp) >= (Number(effect.flags.starwarsffg.since) || 0))
      .map((effect) => ({ effect, roller, actor: fromUuidSync(effect.flags.starwarsffg.badInfoFrom, { strict: false }) }))
      .filter((entry) => entry.actor);
  }

  /** The buttons a card gets (talent-actions.js draws them and catches their clicks). */
  static cardButtons(message) {
    return this._badInfo(message)
      .filter(({ actor }) => actor.isOwner)
      .map(({ actor }) => ({ key: `tx-badInfo:${actor.uuid}`, icon: "fa-solid fa-file-circle-question", label: t("Card.BadInfo", { name: nameOf(actor) }) }));
  }

  static async onCardButton(message, key) {
    const uuid = String(key).replace(/^tx-badInfo:/, "");
    const entry = this._badInfo(message).find(({ actor }) => actor.uuid === uuid && actor.isOwner);
    if (!entry) return ui.notifications.warn(t("Errors.BadInfoSpent"));
    if (game.user.isGM) await this._spendBadInfo(message, uuid);
    else {
      const gm = game.users.activeGM;
      if (!gm) return ui.notifications.warn(game.i18n.localize("SWFFG.GMBridge.NoGM"));
      await gm.query(BAD_INFO_QUERY, { messageId: message.id, actorUuid: uuid }, { timeout: 10000 });
    }
    return postLines([t("Done.BadInfoUsed", { name: nameOf(entry.actor), foe: nameOf(entry.roller) })], { speaker: speakerOf(entry.actor), whisperLike: message, icon: "fa-solid fa-file-circle-question" });
  }

  /** On a GM's client: the despair written into the roll, and the marker used up. */
  static async _spendBadInfo(message, uuid) {
    const entry = this._badInfo(message).find(({ actor }) => actor.uuid === uuid);
    if (!entry) throw new Error(t("Errors.BadInfoSpent"));
    // the marker first: two clicks that land together must not both find it
    await entry.effect.delete();
    await TalentReactions._rewriteLocal(message, "badInfo");
    return true;
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { roller, rollerToken }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const add = (id, name, costs, extra = {}, data = {}) => out.push({ id: `talent-tx-${id}`, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, automation: null, ...extra });
    const skill = checkSkill(message);
    if (skill === "coercion" && has(roller, NO_ESCAPE)) add("no-escape", "NoEscape", { advantage: 2 }, { max: 1, target: "target", automation: { type: "tx-noEscape" } });
    if (skill === "discipline") {
      const holder = this._warden(message, roller, rollerToken);
      if (holder) add("no-escape-foe", "NoEscapeFoe", { threat: 2 }, { max: 1, target: "self", by: [holder.actor], automation: { type: "tx-noEscape", self: true } }, { name: holder.name });
    }
    if (message.flags?.starwarsffg?.nexusSearch) add("nexus-search", "NexusSearch", { despair: 1 }, { max: 1 });
    const check = message.flags?.starwarsffg?.talentAction;
    if (check?.key === "tx-noWitnesses" && succeeded(message)) {
      add("witnesses-away", "NoWitnessesAway", { advantage: 1 });
      add("witnesses-gone", "NoWitnessesGone", { triumph: 1 }, { max: 1 });
    }
    return out;
  }

  /** An enemy's token of the roller with No Escape: a target of the check, or one on the map. */
  static _warden(message, roller, rollerToken) {
    const targets = (message.flags?.starwarsffg?.attack?.targets ?? []).map((uuid) => fromUuidSync(uuid, { strict: false })).filter((token) => token?.actor && token.actor.uuid !== roller.uuid);
    const near = rollerToken?.object ? tokensNear(rollerToken.object, { side: "enemy", band: "extreme" }) : [];
    return [...targets, ...near].find((token) => has(token.actor, NO_ESCAPE)) ?? null;
  }

  static async automate(_message, automation, target, roller) {
    if (automation.type !== "tx-noEscape") return null;
    const actor = automation.self ? roller : target?.actor;
    const name = automation.self ? nameOf(roller) : target?.name;
    if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
    // out of combat there is no next turn to hold it to
    if (!activeCombat()?.started) return { summary: t("Done.NoEscapeByHand", { name }) };
    await mark(actor, { key: XMARK.noEscape, name: t("Marker.NoEscape"), img: "icons/svg/net.svg", flags: { critRestrict: { noFreeManeuver: true }, fromNextTurn: true }, life: { untilEndOfNextTurn: true } });
    return { summary: t("Done.NoEscape", { name }) };
  }

  /* -------------------------------------------- */
  /*  From the Shadows                            */
  /* -------------------------------------------- */

  /** Whether the character's own copy of the talent has the ambush's boosts (older copies have not). */
  static ambusher(actor) {
    if (!this.enabled || !has(actor, SHADOWS)) return false;
    const wanted = normalize(SHADOWS);
    const texts = [];
    for (const item of actor.items ?? []) {
      if (item.type === "talent" && normalize(item.name) === wanted) texts.push(item.system?.description);
      else if (item.type === "specialization") for (const talent of Object.values(item.system?.talents ?? {})) if (talent?.islearned && normalize(talent.name) === wanted) texts.push(talent.description);
    }
    return texts.some((text) => /ambush/i.test(String(text ?? "")));
  }

  static get ambushBoost() {
    return AMBUSH_BOOST;
  }

  static ambushLabel() {
    return t("Initiative.FromTheShadows", { count: AMBUSH_BOOST });
  }

  /* -------------------------------------------- */
  /*  Danger Close                                */
  /* -------------------------------------------- */

  static _engagedFoes(token) {
    return token?.object ? tokensNear(token.object, { side: "enemy", band: "engaged" }).filter((foe) => foe.actor.type !== "vehicle") : [];
  }

  /** Whether a token's move could engage somebody that matters. */
  static _watches(document) {
    const actor = document.actor;
    return this.enabled && Boolean(activeCombat()?.started) && Boolean(document.object) && document.parent?.id === canvas?.scene?.id && (has(actor, CLOSE) || has(actor, CLOSE_IMPROVED)) && !incapacitated(actor);
  }

  static async _onEngaged(document, before) {
    const actor = document.actor;
    // measured from where the token now is, not from where its picture still is
    const reached = tokensNear(document.object, { side: "enemy", band: "extreme" })
      .concat(before)
      .filter((foe, index, list) => list.indexOf(foe) === index && foe.actor && foe.actor.type !== "vehicle" && !incapacitated(foe.actor) && RangeBands.measure(document, foe).band === "engaged");
    const fresh = reached.filter((foe) => !before.includes(foe));
    if (!fresh.length) return;
    const lines = [];
    if (has(actor, CLOSE)) {
      for (const foe of fresh) await mark(foe.actor, { key: `${XMARK.dangerClose}-${slug(actor.id)}`, name: t("Marker.DangerClose"), img: "icons/svg/downgrade.svg", changes: skillChanges(foe.actor, "failure", 1), life: { once: true, encounter: true } });
      lines.push(t("Done.DangerClose", { name: document.name, foes: fresh.map((foe) => foe.name).join(", ") }));
    }
    if (has(actor, CLOSE_IMPROVED)) {
      await mark(actor, { key: XMARK.dangerCloseOwn, name: t("Marker.DangerCloseOwn"), img: "icons/svg/upgrade.svg", changes: skillChanges(actor, "success", 1), life: { once: true, encounter: true } });
      lines.push(t("Done.DangerCloseImproved", { name: document.name }));
    }
    // nothing about a token the players cannot see
    const secret = document.hidden || fresh.some((foe) => foe.document.hidden);
    await postLines(lines, { speaker: ChatMessage.getSpeaker({ token: document }), whisperLike: secret ? { whisper: ChatMessage.getWhisperRecipients("GM") } : null, icon: "fa-solid fa-person-falling-burst" });
  }

  /* -------------------------------------------- */
  /*  Congenial, as a target                      */
  /* -------------------------------------------- */

  /** Whether a skill is one a target's Congenial answers (helpers/defense-prompt.js). */
  static congenialAnswers(skill) {
    return this.enabled && CONGENIAL_SKILLS.includes(normalize(skill));
  }

  static congenialRanks(actor) {
    return this.enabled ? talentRanks(actor, CONGENIAL) : 0;
  }

  /** Call once, at ready. */
  static register() {
    if (CONFIG.queries) {
      CONFIG.queries[BAD_INFO_QUERY] = async ({ messageId, actorUuid } = {}, { user } = {}) => {
        const message = game.messages.get(messageId);
        const actor = actorUuid ? await fromUuid(actorUuid) : null;
        if (!message || !user || !actor?.testUserPermission?.(user, "OWNER")) throw new Error("Not allowed");
        return this._spendBadInfo(message, actorUuid);
      };
    }
    if (!this.enabled) return;
    Hooks.on("createItem", (item, options) => {
      if (options?.ffgOutcomeUndo) return;
      this._onCrit(item).catch((err) => CONFIG.logger?.warn?.("Talents after a Critical Injury failed", err));
    });
    // both on the client that moves the token: who it was engaged with, then who it newly is
    const engaged = new Map();
    Hooks.on("preUpdateToken", (document, changes) => {
      if (!("x" in changes || "y" in changes || "elevation" in changes) || !this._watches(document)) return;
      engaged.set(document.uuid, this._engagedFoes(document));
    });
    Hooks.on("updateToken", (document, _changes, _options, userId) => {
      const before = engaged.get(document.uuid);
      if (!before || userId !== game.user.id) return;
      engaged.delete(document.uuid);
      this._onEngaged(document, before).catch((err) => CONFIG.logger?.warn?.("Danger Close failed", err));
    });
  }
}
