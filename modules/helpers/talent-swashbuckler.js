/**
 * Talent Automation for the Swashbuckler folio (reSpecialized beta, December 2026; same toggle as
 * helpers/talent-automation.js). Talents are found by name, so any data set's talent of the same name works the same way.
 *
 *   Bladeslinger          Spend Results, from an attack aimed at the character, hit or miss: 3 threat or a despair. A
 *                         melee attack: a hit on the attacker with an equipped Ranged (Light) weapon. A Ranged (Light /
 *                         Heavy) attack: a hit on an engaged foe with an equipped melee weapon
 *   Bladeslinger (Improved)  asked for before a melee attack is rolled (helpers/defense-prompt.js): once per encounter, a
 *                         Destiny Point, and the attack is opposed by the character's Ranged (Light). When it misses, a
 *                         card offers to disarm the attacker and hit it
 *   Devil May Care        roll dialog: once per encounter, a difficulty die more; a success adds advantage equal to
 *                         Cunning (written into the rolled result by helpers/talent-checks.js)
 *   Expect The Unexpected!  Character Pilot: once per session, a maneuver, Coordination vs Vigilance; staggers the foe
 *   Parting Shot          once per round: a foe the character moved away from suffers half its Cunning in strain. Offered on
 *                         a card when the token leaves an engaged foe in combat, and in the Character Pilot
 *   Thrill of Victory     once per round: strain recovered for a defeated adversary. Offered on the card Apply Damage
 *                         posts, and in the Character Pilot for a foe beaten any other way
 *   Versatile Fighter (+ Improved)  the roll dialog's Second Weapon section and Apply Damage: helpers/two-weapon.js
 *
 * Tokens are moved by hand.
 */
import RangeBands from "./range-bands.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentChecks from "./talent-checks.js";
import TalentReactions, { equippedWeapons, hitWith, incapacitated, pickWeapon, postReactions } from "./talent-reactions.js";
import TalentUses from "./talent-uses.js";
import { askChoices, chargeStrain, mayUse, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, mark, oneTarget, rankOf, recover, rollTalentCheck, skillKeyOf, warnBand } from "./talent-tactics.js";
import { MARKER } from "./status-effects.js";
import { activeCombat } from "./combat-turns.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { involuntaryStrain } from "./talent-upgrades.js";

const { DialogV2 } = foundry.applications.api;

const SLINGER = "Bladeslinger";
const SLINGER_IMPROVED = "Bladeslinger (Improved)";
const CARE = "Devil May Care";
const UNEXPECTED = "Expect The Unexpected!";
const PARTING = "Parting Shot";
const THRILL = "Thrill of Victory";
const LIGHT = ["rangedlight"];
const MELEE = ["melee", "brawl", "lightsaber"];
/** What a melee attack's difficulty is before anything raises it: what an opposed check stands in for. */
const MELEE_DIFFICULTY = 2;
/** Strain recovered for a defeated foe, by its actor type. */
const THRILL_STRAIN = { minion: 2, rival: 2, nemesis: 5, character: 5 };

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentSwashbuckler.${key}`, data) : game.i18n.localize(`SWFFG.TalentSwashbuckler.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
const attackData = (message) => message?.rolls?.[0]?.data ?? {};
const attackSkill = (message) => attackData(message).system?.skill?.value ?? message?.flags?.starwarsffg?.check?.skill ?? "";

export default class TalentSwashbuckler {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("sb-");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => has(actor, talent) && out.push({ key: `sb-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`, { count: this._partingStrain(actor) }), ...extra });
    entry("expectTheUnexpected", UNEXPECTED, "fa-solid fa-person-running", { maneuver: true, used: used(actor, UNEXPECTED, "session") });
    entry("partingShot", PARTING, "fa-solid fa-person-walking-arrow-loop-left", { used: used(actor, PARTING, "round") });
    entry("thrillOfVictory", THRILL, "fa-solid fa-trophy", { used: used(actor, THRILL, "round") });
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    switch (String(fullKey).replace(/^sb-/, "")) {
      case "expectTheUnexpected": {
        const target = oneTarget(actor);
        if (!target || !(await mayUse(actor, UNEXPECTED, "session"))) return;
        warnBand(actor, target, "medium");
        return rollTalentCheck(actor, {
          key: fullKey,
          talent: UNEXPECTED,
          skills: ["Coordination"],
          opposed: { actor: target.actor, skill: "Vigilance" },
          period: "session",
          asManeuver: true,
          pilot,
          data: { targetUuid: target.document.uuid, targetName: target.name },
        });
      }
      case "partingShot":
        return this._partingShotFromPilot(actor);
      case "thrillOfVictory":
        return this._thrillFromPilot(actor);
    }
    return null;
  }

  /** The Apply button of a talent's check (talent-actions.js). */
  static async apply(_message, actor, flag) {
    if (flag.key !== "sb-expectTheUnexpected") return null;
    const target = await fromUuid(flag.targetUuid).catch(() => null);
    if (!target?.actor) return void ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
    // "until the end of their next turn": the foe's own
    await mark(target.actor, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg", life: { untilEndOfNextTurn: true, turnOf: target.actor.uuid } });
    return { lines: [t("Done.ExpectTheUnexpected", { name: actor.name, foe: target.name })] };
  }

  /* -------------------------------------------- */
  /*  Devil May Care                              */
  /* -------------------------------------------- */

  static options({ app, actor, item, skill, add }) {
    if (!this.enabled || !skill || item?.type === "forcepower" || !has(actor, CARE)) return;
    // checks that take no action: recovering strain, a fear check, a hazard
    if (["strainRecovery", "fearRoll", "hazardRoll"].some((key) => key in (app.messageFlags ?? {}))) return;
    const count = charOf(actor, "Cunning");
    if (count > 0) add({ key: "devilMayCare", talent: CARE, label: t("Option.DevilMayCare", { count }), period: "encounter", after: "devilMayCare", data: { count }, apply: (pool) => (pool.difficulty += 1) });
  }

  /* -------------------------------------------- */
  /*  Bladeslinger                                */
  /* -------------------------------------------- */

  /** The damage talents add to one hit by the weapon on this foe (Point Blank, Prey on the Weak). */
  static _talentDamage(actor, weapon, foe) {
    const out = { damage: 0, boost: 0, lines: [] };
    try {
      if (foe) TalentChecks.passives(actor, weapon, [foe], out);
    } catch (err) {
      CONFIG.logger?.warn?.("Bladeslinger: could not read the talents' damage", err);
    }
    return nat(out.damage);
  }

  /** Hit a foe with a weapon outside a check. @returns {Promise<string>} the line for the chat */
  static async _strike(defender, name, weapon, foe) {
    const hit = await hitWith(weapon, foe.actor, this._talentDamage(defender, weapon, foe.object ?? foe));
    return game.i18n.format("SWFFG.TalentReactions.Done.HitBack", { name: foe.name, from: name, weapon: weapon.name, damage: hit.damage, count: hit.applied });
  }

  /** Bladeslinger, for each target of an attack that has it. The wording asks for an attack at the character, not a hit. */
  static spendOptions(message, { attack, roller }) {
    if (!this.enabled || !attack || !roller) return [];
    const skill = normalize(attackSkill(message));
    const melee = MELEE.includes(skill);
    if (!melee && !["rangedlight", "rangedheavy"].includes(skill)) return [];
    const out = [];
    for (const uuid of message.flags?.starwarsffg?.attack?.targets ?? []) {
      const token = fromUuidSync(uuid, { strict: false });
      if (!token?.actor || !has(token.actor, SLINGER) || incapacitated(token.actor)) continue;
      if (!equippedWeapons(token.actor, melee ? LIGHT : MELEE).length) continue;
      if (!melee && !this._engagedFoes(token).length) continue;
      const text = melee ? "BladeslingerMelee" : "BladeslingerRanged";
      out.push({
        id: `talent-sb-bladeslinger-${token.id}`,
        by: [token.actor],
        group: "talent",
        title: t("Spend.Bladeslinger.Title", { name: token.name }),
        description: t(`Spend.${text}.Description`, { name: token.name }),
        costs: { threat: 3, despair: 1 },
        max: 1,
        target: "self",
        automation: { type: melee ? "sb-shootBack" : "sb-cutBack", tokenUuid: uuid, from: token.name },
      });
    }
    return out;
  }

  static _engagedFoes(token) {
    return token?.object ? tokensNear(token.object, { side: "enemy", band: "engaged" }).filter((foe) => foe.actor.type !== "vehicle") : [];
  }

  static async automate(message, automation, roller, rollerToken) {
    const defender = await fromUuid(automation.tokenUuid).catch(() => null);
    if (!defender?.actor || !roller) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
    const back = automation.type === "sb-shootBack";
    let foe = rollerToken ?? { actor: roller, name: roller.name };
    if (!back) {
      const foes = this._engagedFoes(defender);
      if (!foes.length) throw new Error(game.i18n.localize("SWFFG.TalentReactions.Errors.NoEngagedFoe"));
      foe = await TalentReactions._pickFoe(SLINGER, foes, roller, automation.asker);
      if (!foe) throw new Error(t("Errors.NothingPicked"));
    }
    const weapon = await pickWeapon(SLINGER, equippedWeapons(defender.actor, back ? LIGHT : MELEE), automation.asker);
    if (!weapon) throw new Error(game.i18n.localize("SWFFG.TalentReactions.Errors.NoWeapon"));
    return { summary: await this._strike(defender.actor, automation.from, weapon, foe) };
  }

  /* -------------------------------------------- */
  /*  Bladeslinger (Improved)                     */
  /* -------------------------------------------- */

  /**
   * What an attack is opposed with: Ranged (Light) as a difficulty.
   * @returns {?{dice: number, upgrades: number}} null when the character cannot use the talent now
   */
  static opposition(actor) {
    if (!this.enabled || !has(actor, SLINGER_IMPROVED) || used(actor, SLINGER_IMPROVED, "encounter") || !equippedWeapons(actor, LIGHT).length) return null;
    const key = skillKeyOf(actor, "Ranged: Light");
    if (!key) return null;
    const characteristic = charOf(actor, actor.system.skills[key].characteristic || "Agility");
    const ranks = rankOf(actor, key);
    const dice = Math.max(characteristic, ranks);
    return dice > 0 ? { dice, upgrades: Math.min(characteristic, ranks) } : null;
  }

  /** Lay the opposing skill over a melee attack's pool, in place of its Average difficulty. */
  static oppose(pool, { dice, upgrades }) {
    const change = dice - MELEE_DIFFICULTY;
    if (change >= 0) pool.difficulty = nat(pool.difficulty) + change;
    else {
      const purple = Math.min(-change, nat(pool.difficulty));
      pool.difficulty = nat(pool.difficulty) - purple;
      pool.challenge = Math.max(0, nat(pool.challenge) - (-change - purple));
    }
    if (upgrades > 0) pool.upgradeDifficulty(upgrades);
  }

  /** After the opposed attack: a miss lets each character that opposed it disarm and hit the attacker. */
  static async afterRoll(extras, attacker, message) {
    if (!extras?.bladeslinger?.length || !attacker || extras.testOfMettle) return;
    if (Number(message?.rolls?.find?.((roll) => roll?.ffg)?.ffg?.success) > 0) return;
    for (const entry of extras.bladeslinger) {
      const token = await fromUuid(entry.tokenUuid).catch(() => null);
      if (!token?.actor) continue;
      await postReactions([{ reaction: "sb-disarm", actorUuid: token.actor.uuid, tokenUuid: entry.tokenUuid, label: t("Card.Disarm", { name: token.name, foe: message.speaker?.alias ?? attacker.name }) }], {
        speaker: ChatMessage.getSpeaker({ token }),
        sourceMessageId: message.id,
        attackerUuid: attacker.uuid,
        intro: t("Card.DisarmIntro", { name: token.name }),
      });
    }
  }

  /** The weapon an attack was made with, when it is one that can be dropped. */
  static async attackWeapon(message, attacker) {
    const data = attackData(message);
    const uuid = data.flags?.starwarsffg?.uuid;
    const item = (uuid ? await fromUuid(uuid).catch(() => null) : null) ?? attacker.items?.get?.(data._id) ?? null;
    if (item?.type !== "weapon" || item.actor?.uuid !== attacker.uuid || item.system?.equippable?.equipped === false) return null;
    // fists, claws and the like stay where they are
    return normalize(item.system?.skill?.value) === "brawl" ? null : item;
  }

  static async _disarm(row, actor, data, attacker) {
    if (!attacker) {
      ui.notifications.warn(game.i18n.localize("SWFFG.TalentReactions.Errors.NoAttacker"));
      return false;
    }
    const weapon = await pickWeapon(SLINGER_IMPROVED, equippedWeapons(actor, LIGHT));
    if (!weapon) {
      ui.notifications.warn(game.i18n.localize("SWFFG.TalentReactions.Errors.NoWeapon"));
      return false;
    }
    const message = game.messages.get(data.sourceMessageId);
    const foe = tokenOf(attacker) ?? { actor: attacker, name: message?.speaker?.alias ?? attacker.name };
    const own = await fromUuid(row.tokenUuid).catch(() => null);
    const dropped = message ? await this.attackWeapon(message, attacker) : null;
    if (dropped) await applyToTargetActor(attacker, { type: "drop-weapon", itemId: dropped.id });
    const hit = await this._strike(actor, own?.name ?? actor.name, weapon, { actor: attacker, name: foe.name, object: foe.document ? foe : null });
    return [t(dropped ? "Done.Disarmed" : "Done.DisarmedByHand", { name: foe.name, weapon: dropped?.name ?? "" }), hit];
  }

  /* -------------------------------------------- */
  /*  Thrill of Victory                           */
  /* -------------------------------------------- */

  /** Whether this damage is what took the target out: over a threshold now, and over none before it. */
  static _defeatedBy(actor, applied, pool) {
    if (!incapacitated(actor)) return false;
    const stats = actor.system?.stats ?? {};
    const over = (track, less = 0) => Number(stats[track]?.max) > 0 && Number(stats[track]?.value) - less > Number(stats[track]?.max);
    // a rival or minion suffers strain as wounds
    const track = pool === "strain" && Number(stats.strain?.max) > 0 ? "strain" : "wounds";
    return !over(track, applied) && !over(track === "strain" ? "wounds" : "strain");
  }

  static damageRows(_message, { attacker, target, applied, pool }) {
    const foe = target?.actor;
    const count = THRILL_STRAIN[foe?.type] ?? 0;
    if (!this.enabled || !count || !attacker || attacker.uuid === foe.uuid || !has(attacker, THRILL) || used(attacker, THRILL, "round")) return [];
    if (!(nat(attacker.system?.stats?.strain?.value) > 0) || !this._defeatedBy(foe, applied, pool)) return [];
    return [{ reaction: "sb-thrill", actorUuid: attacker.uuid, amount: count, foeName: target.name, label: t("Card.Thrill", { name: attacker.token?.name ?? attacker.name, foe: target.name, count }) }];
  }

  static async _thrill(actor, count, foe = null) {
    if (!(await mayUse(actor, THRILL, "round"))) return null;
    const healed = await recover(actor, "strain", count);
    await stampUse(actor, THRILL, "round");
    return t(foe ? "Done.ThrillOver" : "Done.Thrill", { name: actor.name, foe: foe ?? "", count: healed });
  }

  static async _thrillFromPilot(actor) {
    if (!(nat(actor.system?.stats?.strain?.value) > 0)) return ui.notifications.info(t("Errors.NoStrain", { name: actor.name }));
    const pick = await DialogV2.wait({
      window: { title: THRILL },
      content: `<p>${t("Ask.Thrill")}</p>`,
      buttons: [
        { action: "minor", label: t("Ask.ThrillMinor", { count: THRILL_STRAIN.rival }), default: true },
        { action: "nemesis", label: t("Ask.ThrillNemesis", { count: THRILL_STRAIN.nemesis }) },
      ],
      rejectClose: false,
    });
    if (pick !== "minor" && pick !== "nemesis") return;
    const line = await this._thrill(actor, pick === "nemesis" ? THRILL_STRAIN.nemesis : THRILL_STRAIN.rival);
    return line ? postLines([line], { speaker: speakerOf(actor), icon: "fa-solid fa-trophy" }) : null;
  }

  /* -------------------------------------------- */
  /*  Parting Shot                                */
  /* -------------------------------------------- */

  /** Half of Cunning, rounded up. */
  static _partingStrain(actor) {
    return Math.ceil(charOf(actor, "Cunning") / 2);
  }

  static async _partingShot(actor, foe, name) {
    const count = this._partingStrain(actor);
    if (!count || !foe || !(await mayUse(actor, PARTING, "round"))) return null;
    const suffered = involuntaryStrain(foe, count).amount;
    const track = await chargeStrain(foe, suffered);
    await stampUse(actor, PARTING, "round");
    return t(track === "wounds" ? "Done.PartingShotWounds" : "Done.PartingShot", { name: actor.name, foe: name, count: suffered });
  }

  /** From the Pilot: the targeted foes, else those still close by. */
  static async _partingShotFromPilot(actor) {
    const own = tokenOf(actor);
    const targets = targetsOf(actor);
    const foes = (targets.length ? targets : own ? tokensNear(own, { side: "enemy", band: "medium" }) : []).filter((token) => token.actor.type !== "vehicle");
    if (!foes.length) return ui.notifications.warn(t("Errors.NoFoe"));
    let foe = foes[0];
    if (foes.length > 1) {
      const picked = await askChoices({ title: PARTING, hint: t("Ask.PartingShot"), choices: foes.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: index === 0 })), one: true });
      foe = foes.find((token) => picked?.values?.includes(token.document.uuid));
    }
    if (!foe) return;
    const line = await this._partingShot(actor, foe.actor, foe.name);
    return line ? postLines([line], { speaker: speakerOf(actor), icon: "fa-solid fa-person-walking-arrow-loop-left" }) : null;
  }

  /** The foes a token is engaged with, where leaving them could matter: in combat, the talent not used this round. */
  static _mayPart(document) {
    const actor = document.actor;
    if (!this.enabled || !activeCombat()?.started || !document.object || document.parent?.id !== canvas?.scene?.id) return [];
    if (!has(actor, PARTING) || used(actor, PARTING, "round") || incapacitated(actor) || !this._partingStrain(actor)) return [];
    // the card names them, so not a foe the players cannot see
    return this._engagedFoes(document).filter((foe) => !foe.document.hidden);
  }

  /** The foes already offered: a move in steps, or the same foe left twice in a round, asks once. */
  static _offered = new Set();

  static async _onMoved(document, foes) {
    const combat = activeCombat();
    const key = (foe) => `${combat?.id}:${combat?.round}:${document.uuid}:${foe.document.uuid}`;
    const left = foes.filter((foe) => foe.actor && !incapacitated(foe.actor) && !this._offered.has(key(foe)) && RangeBands.measure(document, foe).band !== "engaged");
    if (!left.length) return;
    for (const foe of left) this._offered.add(key(foe));
    const actor = document.actor;
    const count = this._partingStrain(actor);
    const rows = left.map((foe) => ({ reaction: "sb-parting", group: "parting", actorUuid: actor.uuid, foeUuid: foe.actor.uuid, foeName: foe.name, label: t("Card.PartingShot", { foe: foe.name, count }) }));
    await postReactions(rows, { speaker: ChatMessage.getSpeaker({ token: document }), intro: t("Card.PartingShotIntro", { name: document.name }) });
  }

  /* -------------------------------------------- */
  /*  Reaction cards                              */
  /* -------------------------------------------- */

  /** @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async react(row, actor, data, attacker) {
    if (row.reaction === "sb-disarm") return this._disarm(row, actor, data, attacker);
    let line = null;
    if (row.reaction === "sb-thrill") line = await this._thrill(actor, nat(row.amount), row.foeName);
    if (row.reaction === "sb-parting") line = await this._partingShot(actor, await fromUuid(row.foeUuid).catch(() => null), row.foeName);
    return line ? [line] : false;
  }

  /** Call once, at ready. */
  static register() {
    if (!this.enabled) return;
    // both on the client that moves the token: who it was engaged with, then who it no longer is
    Hooks.on("preUpdateToken", (document, changes, options) => {
      if (!("x" in changes || "y" in changes || "elevation" in changes)) return;
      const foes = this._mayPart(document);
      if (foes.length) (this._leaving ??= new Map()).set(document.uuid, foes);
    });
    Hooks.on("updateToken", (document, changes, _options, userId) => {
      const foes = this._leaving?.get(document.uuid);
      if (!foes || userId !== game.user.id) return;
      this._leaving.delete(document.uuid);
      this._onMoved(document, foes).catch((err) => CONFIG.logger?.warn?.("Parting Shot: could not offer it", err));
    });
  }
}
