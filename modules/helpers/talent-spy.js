/**
 * Talent Automation for the Spy talents confirmed in December 2026 (same toggle as helpers/talent-automation.js).
 * Talents are found by name, so any data set's talent of the same name works the same way.
 *
 *   Under The Gun         roll dialog: once per encounter, a social check rolled with a wielded weapon's skill.
 *                         Improved: 3 advantage or a triumph staggers and immobilizes the target (Spend Results)
 *   Bedside Manners       roll dialog: 1 strain on a social check, 2 advantage or a success and a threat
 *   According to My Design  a button on the card of a check with a despair, the character's own or that of an ally
 *                         within medium range: once per session, 4 strain adds a triumph to the result
 *   Compromised           Character Pilot: once per session, Coercion or Deception vs Discipline
 *   Package Secured       once per session, a Destiny Point: a triumph on the character's own check (roll dialog), or a
 *                         triumph or despair on somebody's next check (Character Pilot)
 *   No Loose Ends         a button on the character's own card: once per session, a Destiny Point removes threat or adds
 *                         successes until the check succeeds; the network is out of reach until the next session
 *   False Trail           roll dialog of whoever checks the character: setback, or (Improved) upgrades instead. On the
 *                         character's own checks as many boost dice. The spends are Spend Results options
 *
 * Whether a check is the kind a talent speaks of (a surprised enemy, an interrogation, a contact network) is the
 * table's call, so everything here is offered and never applied by itself.
 */
import DestinySession from "./destiny-session.js";
import ItemHelpers from "./item-helpers.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import { askChoices, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, mark, oneTarget, rollTalentCheck } from "./talent-tactics.js";
import { MARKER, STATUS } from "./status-effects.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { skillKeyIn } from "./skill-keys.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { escapeHTML } from "./html.js";

const { DialogV2 } = foundry.applications.api;

const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const DESIGN = "According to My Design";
const DESIGN_QUERY = "starwarsffg.accordingToMyDesign";
const DESIGN_STRAIN = 4;
const GUN = "Under The Gun";
const LOOSE_ENDS = "No Loose Ends";
/** How long a card offers to change its result: both talents answer the check as it is made, not old chat. */
const CARD_AGE = 60 * 60 * 1000;

/** The markers' `tool` keys. */
export const SMARK = Object.freeze({
  compromised: "talent-ts-compromised",
  packageSecured: "talent-ts-package-secured",
  network: "talent-ts-no-loose-ends",
});

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentSpy.${key}`, data) : game.i18n.localize(`SWFFG.TalentSpy.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value) || 0));
const has = (actor, name) => talentRanks(actor, name) > 0;
const used = (actor, talent, kind) => TalentUses.enabled && TalentUses.used(actor, slug(talent), kind);
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
/** "4 strain" or, for an actor without a strain track, "4 wounds". */
const paid = (count, track) => t(track === "wounds" ? "Paid.Wounds" : "Paid.Strain", { count });

const rollOf = (message) => message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object") ?? null;
const ffgOf = (message) => rollOf(message)?.ffg ?? {};
const tokenDoc = (uuid) => {
  try {
    return fromUuidSync(uuid, { strict: false });
  } catch (err) {
    return null;
  }
};

/** The personal weapons an actor has in hand, with the skill each is used with. */
function wieldedWeapons(actor) {
  const skills = actor?.system?.skills ?? {};
  return (actor?.items ?? [])
    .filter((item) => item.type === "weapon" && ItemHelpers.isEffectivelyEquipped(item))
    .map((item) => ({ item, skill: skillKeyIn(skills, item.system?.skill?.value ?? item.system?.skill) }))
    .filter((entry) => entry.skill && skills[entry.skill]);
}

export default class TalentSpy {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("ts-");
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon, extra = {}) => out.push({ key: `ts-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    if (has(actor, "Compromised")) entry("compromised", "Compromised", "fa-solid fa-user-secret", { used: used(actor, "Compromised", "session") });
    if (has(actor, "Package Secured")) entry("packageSecured", "Package Secured", "fa-solid fa-box", { used: used(actor, "Package Secured", "session") });
    return out;
  }

  static async run(actor, fullKey) {
    switch (String(fullKey).replace(/^ts-/, "")) {
      case "compromised": {
        const target = oneTarget(actor);
        if (!target || !(await mayUse(actor, "Compromised", "session"))) return;
        // an incidental: no action is spent, and it does not count as one for whatever charges for actions
        return rollTalentCheck(actor, {
          key: fullKey,
          talent: "Compromised",
          skills: ["Coercion", "Deception"],
          opposed: { actor: target.actor, skill: "Discipline", characteristic: null },
          period: "session",
          data: { targetUuid: target.document.uuid, targetName: target.name, asManeuver: true },
        });
      }
      case "packageSecured":
        return this._packageSecured(actor);
    }
  }

  /** Package Secured on a check somebody else (or the character) is about to make. */
  static async _packageSecured(actor) {
    const talent = "Package Secured";
    if (!(await mayUse(actor, talent, "session"))) return;
    const own = tokenOf(actor);
    const targets = targetsOf(actor);
    const allies = own ? tokensNear(own, { side: "ally", band: "extreme", includeSelf: true }) : [];
    const tokens = [...new Map([...targets, ...allies].map((token) => [token.document.uuid, token])).values()].filter((token) => token.actor && token.actor.type !== "vehicle");
    if (!tokens.length) return ui.notifications.warn(t("Errors.TargetRoller"));
    const answer = await askChoices({
      title: talent,
      hint: t("Ask.PackageSecured"),
      choices: tokens.map((token) => ({ value: token.document.uuid, label: token.name })),
      max: 1,
      extra: `<div class="form-group"><label>${escapeHTML(t("Ask.Symbol"))}</label><select name="symbol"><option value="triumph">${escapeHTML(t("Symbol.Triumph"))}</option><option value="despair">${escapeHTML(t("Symbol.Despair"))}</option></select></div>`,
    });
    const token = tokens.find((entry) => answer?.values?.includes(entry.document.uuid));
    if (!token) return;
    const symbol = answer.form.symbol === "despair" ? "despair" : "triumph";
    const label = t(symbol === "despair" ? "Symbol.Despair" : "Symbol.Triumph");
    const point = await payDestiny(actor);
    await mark(token.actor, {
      key: `${SMARK.packageSecured}-${actor.id}`,
      name: t("Marker.PackageSecured", { symbol: label }),
      img: "icons/svg/chest.svg",
      changes: Object.keys(token.actor.system?.skills ?? {}).map((key) => ({ key: `system.skills.${key}.${symbol}`, mode: AE_MODES.ADD, value: "1" })),
      life: { once: true, session: true },
    });
    await stampUse(actor, talent, "session");
    return postLines([t("Done.PackageSecured", { name: actor.name, target: token.name, symbol: label }), DestinySession.spentText(point.side, point.pool)], { speaker: speakerOf(actor), icon: "fa-solid fa-box" });
  }

  /** The Apply button of a talent's check (talent-actions.js). */
  static async apply(message, actor, flag) {
    if (flag.key !== "ts-compromised") return null;
    const long = this._spent(message, "talent-ts-compromised");
    const token = await this._compromise(actor, flag, long);
    return token ? { lines: [t(long ? "Done.CompromisedSession" : "Done.Compromised", { name: token.name, actor: actor.name })] } : null;
  }

  /** The foe helps for the encounter, or for the session once that was bought. */
  static async _compromise(actor, flag, long) {
    const token = tokenDoc(flag.targetUuid);
    if (!token?.actor) {
      ui.notifications.warn(t("Errors.TargetGone"));
      return null;
    }
    // the marker anew: a lifetime laid over the old one would keep the old one's end too
    await applyToTargetActor(token.actor, { type: "remove-marker", key: SMARK.compromised });
    await mark(token.actor, { key: SMARK.compromised, name: t(long ? "Marker.CompromisedSession" : "Marker.Compromised", { name: actor.name }), img: "icons/svg/eye.svg", life: long ? { session: true } : { encounter: true } });
    return token;
  }

  static _spent(message, id) {
    return Boolean(this._spendResults?.state(message).history.some((entry) => entry.option === id));
  }

  /* -------------------------------------------- */
  /*  Roll dialog Talents panel                   */
  /* -------------------------------------------- */

  /** Whether a social check's dialog needs its skill control, for Under The Gun. */
  static swapsSocial(actor, skill) {
    return this.enabled && SOCIAL.includes(normalize(skill)) && has(actor, GUN) && wieldedWeapons(actor).length > 0;
  }

  static options({ app, actor, item, skill, add }) {
    if (!this.enabled || !skill || ["weapon", "shipweapon", "forcepower"].includes(item?.type)) return;
    // recovering strain, a fear check and a hazard are nobody's scrutiny
    if (["strainRecovery", "fearRoll", "hazardRoll"].some((key) => key in (app.messageFlags ?? {}))) return;
    this._falseTrailAgainst(actor, add);
    // a minion has no talents of its own, but may well be the one asking the questions
    if (actor.type === "minion") return;

    if (SOCIAL.includes(normalize(skill))) {
      if (app.profile?.rebuild && has(actor, GUN)) {
        const weapons = wieldedWeapons(actor);
        if (weapons.length) {
          const skillOf = new Map(weapons.map((entry) => [entry.item.id, entry.skill]));
          add({
            key: "underTheGun",
            talent: GUN,
            label: t("Option.UnderTheGun"),
            period: "encounter",
            modes: weapons.map((entry) => ({ value: entry.item.id, label: `${entry.item.name} (${this._skillLabel(actor, entry.skill)})` })),
            // the skill's own characteristic comes with it
            swap: (mode) => ({ skill: skillOf.get(mode) ?? weapons[0].skill, characteristic: null }),
          });
        }
      }
      if (has(actor, "Bedside Manners")) {
        add({
          key: "bedsideManners",
          talent: "Bedside Manners",
          label: t("Option.BedsideManners"),
          strain: 1,
          modes: [
            { value: "treated", label: t("Option.Treated") },
            { value: "tortured", label: t("Option.Tortured") },
          ],
          apply: (pool, _count, mode) => {
            if (mode === "tortured") {
              pool.success = nat(pool.success) + 1;
              pool.threat = nat(pool.threat) + 1;
            } else pool.advantage = nat(pool.advantage) + 2;
          },
        });
      }
    }
    if (has(actor, "Package Secured")) {
      add({ key: "packageSecured", talent: "Package Secured", label: t("Option.PackageSecured"), period: "session", destiny: true, apply: (pool) => (pool.triumph = nat(pool.triumph) + 1) });
    }
    const ranks = talentRanks(actor, "False Trail");
    if (ranks) {
      add({
        key: "falseTrail",
        talent: "False Trail",
        label: t("Option.FalseTrailOwn", { count: ranks }),
        data: { side: "own", name: actor.name, improved: has(actor, "False Trail (Improved)") },
        apply: (pool) => (pool.boost = nat(pool.boost) + ranks),
      });
    }
  }

  /** A check aimed at somebody with False Trail: theirs to apply, on the roller's dialog. */
  static _falseTrailAgainst(actor, add) {
    const target = targetsOf(actor)
      .filter((token) => token.actor && token.actor.uuid !== actor.uuid && has(token.actor, "False Trail"))
      .sort((a, b) => talentRanks(b.actor, "False Trail") - talentRanks(a.actor, "False Trail"))[0];
    if (!target) return;
    const count = talentRanks(target.actor, "False Trail");
    const improved = has(target.actor, "False Trail (Improved)");
    add({
      key: "falseTrailFoe",
      talent: "False Trail",
      label: t(improved ? "Option.FalseTrailFoeImproved" : "Option.FalseTrailFoe", { name: target.name, count }),
      actorUuid: target.actor.uuid,
      data: { side: "foe", name: target.name, improved },
      ...(improved
        ? {
            modes: [
              { value: "setback", label: t("Option.Setback", { count }) },
              { value: "upgrade", label: t("Option.Upgrade", { count }) },
            ],
          }
        : {}),
      apply: (pool, _count, mode) => {
        if (mode === "upgrade") pool.upgradeDifficulty(count);
        else pool.setback = nat(pool.setback) + count;
      },
    });
  }

  static _skillLabel(actor, key) {
    const label = actor?.system?.skills?.[key]?.label;
    return label ? game.i18n.localize(label) : key;
  }

  /** What Spend Results needs to know of a rolled check: whose False Trail it was, and how it was applied. */
  static messageFlags(chosen) {
    const trails = chosen
      .filter((choice) => ["falseTrail", "falseTrailFoe"].includes(choice.key) && choice.data)
      .map((choice) => ({ side: choice.data.side === "own" ? "own" : "foe", name: String(choice.data.name ?? ""), improved: Boolean(choice.data.improved), mode: choice.mode === "upgrade" ? "upgrade" : "setback" }));
    return trails.length ? { falseTrail: trails } : {};
  }

  /* -------------------------------------------- */
  /*  Roll card buttons                           */
  /* -------------------------------------------- */

  /** A visible, recent check whose result still stands. */
  static _cardUsable(message) {
    const flags = message?.flags ?? {};
    if (!this.enabled || !message || message.isContentVisible === false) return false;
    if (Date.now() - (Number(message.timestamp) || 0) > CARD_AGE) return false;
    return !flags.core?.initiativeRoll && !flags.starwarsffg?.destinyRerolledAs && Boolean(rollOf(message));
  }

  /** Whether an actor's According to My Design may still answer this card's despair. */
  static _mayDesign(message, actor) {
    if (!actor || !this._cardUsable(message) || nat(ffgOf(message).despair) < 1 || !has(actor, DESIGN)) return false;
    return !(message.flags?.starwarsffg?.accordingToMyDesign ?? []).includes(actor.uuid) && !used(actor, DESIGN, "session");
  }

  /**
   * Everybody whose According to My Design may answer a card's despair: the roller, and the roller's allies within
   * medium range.
   * @returns {{actor: Actor, name: string}[]}
   */
  static _designers(message) {
    if (!this._cardUsable(message) || nat(ffgOf(message).despair) < 1) return [];
    const roller = this._spendResults?.rollerActor(message);
    if (!roller) return [];
    const token = this._spendResults.rollerToken(message)?.object ?? null;
    const list = [{ actor: roller, name: token?.name ?? roller.name }];
    if (token) for (const ally of tokensNear(token, { side: "ally", band: "medium" })) list.push({ actor: ally.actor, name: ally.name });
    const seen = new Set();
    return list.filter(({ actor }) => {
      if (!actor || seen.has(actor.uuid)) return false;
      seen.add(actor.uuid);
      return this._mayDesign(message, actor);
    });
  }

  static async _design(message, uuid) {
    const holder = this._designers(message).find((entry) => entry.actor.uuid === uuid && entry.actor.isOwner);
    if (!holder) return ui.notifications.warn(t("Errors.CardSpent"));
    // the roll first: nothing is paid for a result that could not be changed
    if (message.isOwner) await this._designLocal(message, uuid);
    else {
      const gm = game.users.activeGM;
      if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
      await gm.query(DESIGN_QUERY, { messageId: message.id, actorUuid: uuid }, { timeout: 10000 });
    }
    const track = await chargeStrain(holder.actor, DESIGN_STRAIN);
    await stampUse(holder.actor, DESIGN, "session");
    await postLines([t("Done.Design", { name: holder.name, paid: paid(DESIGN_STRAIN, track) })], { speaker: speakerOf(holder.actor), whisperLike: message, icon: "fa-solid fa-chess" });
  }

  static async _designLocal(message, uuid) {
    const done = message.flags?.starwarsffg?.accordingToMyDesign ?? [];
    await this._rewrite(message, [{ type: "Triumph", count: 1 }], { "flags.starwarsffg.accordingToMyDesign": [...done, uuid] });
  }

  /** No Loose Ends: the character's own check, when it has threat left or did not succeed. */
  static _looseEnds(message) {
    if (!this._cardUsable(message) || !message.isOwner) return null;
    const flags = message.flags?.starwarsffg ?? {};
    const type = rollOf(message)?.data?.type;
    if (["weapon", "shipweapon", "forcepower"].includes(type) || ["strainRecovery", "fearRoll", "hazardRoll", "noLooseEnds"].some((key) => key in flags)) return null;
    const actor = this._spendResults?.rollerActor(message);
    if (!actor?.isOwner || !has(actor, LOOSE_ENDS) || used(actor, LOOSE_ENDS, "session") || marker(actor, SMARK.network)) return null;
    const ffg = ffgOf(message);
    const threat = Math.min(nat(this._spendResults.remaining(message).threat), charOf(actor, "Willpower"));
    const short = nat(ffg.success) > 0 ? 0 : nat(ffg.failure) + 1;
    return threat || short ? { actor, threat, short } : null;
  }

  static async _tieLooseEnds(message) {
    const state = this._looseEnds(message);
    if (!state) return ui.notifications.warn(t("Errors.CardSpent"));
    const { actor, threat, short } = state;
    const buttons = [];
    if (short) buttons.push({ action: "success", label: t("Ask.LooseEndsSuccess", { count: short }) });
    if (threat) buttons.push({ action: "threat", label: t("Ask.LooseEndsThreat", { count: threat }) });
    buttons.push({ action: "cancel", label: game.i18n.localize("SWFFG.Cancel") });
    const answer = await DialogV2.wait({ window: { title: LOOSE_ENDS }, content: `<p>${escapeHTML(t("Ask.LooseEnds"))}</p>`, buttons, rejectClose: false });
    if (answer !== "success" && answer !== "threat") return;
    const point = await payDestiny(actor);
    await this._rewrite(message, [answer === "success" ? { type: "Success", count: short } : { type: "Threat", count: -threat }], { "flags.starwarsffg.noLooseEnds": true });
    await mark(actor, { key: SMARK.network, name: t("Marker.Network"), img: "icons/svg/cancel.svg", life: { session: true } });
    await stampUse(actor, LOOSE_ENDS, "session");
    await postLines([t(answer === "success" ? "Done.LooseEndsSuccess" : "Done.LooseEndsThreat", { name: actor.name, count: answer === "success" ? short : threat }), DestinySession.spentText(point.side, point.pool)], {
      speaker: message.speaker,
      whisperLike: message,
      icon: "fa-solid fa-scissors",
    });
  }

  /** Write symbols into the stored roll (a negative count takes them away); a reroll drops them (`postRoll`). */
  static async _rewrite(message, changes, extra = {}) {
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) throw new Error(t("Errors.NoRoll"));
    const data = JSON.parse(rolls[index]);
    const ffg = { ...(data.ffg ?? {}) };
    const net = (plus, minus, delta) => {
      const value = nat(ffg[plus]) - nat(ffg[minus]) + delta;
      ffg[plus] = Math.max(0, value);
      ffg[minus] = Math.max(0, -value);
    };
    const added = [];
    for (const { type, count } of changes) {
      if (!count) continue;
      if (type === "Triumph") {
        // a triumph is also a success, as it is on the die
        ffg.triumph = nat(ffg.triumph) + count;
        net("success", "failure", count);
      } else if (type === "Success") net("success", "failure", count);
      else if (type === "Threat") net("threat", "advantage", count);
      added.push({ type, symbol: { Triumph: "[TR]", Success: "[SU]", Threat: "[TH]" }[type], value: Math.abs(count), negative: count < 0, source: "talent", postRoll: true });
    }
    data.ffg = ffg;
    data.addedResults = [...(Array.isArray(data.addedResults) ? data.addedResults : []), ...added];
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls, ...extra });
  }

  /** The buttons a card gets (talent-actions.js draws them and catches their clicks). */
  static cardButtons(message) {
    const out = [];
    const designers = this._designers(message).filter(({ actor }) => actor.isOwner);
    const roller = this._spendResults?.rollerActor(message)?.uuid;
    for (const { actor, name } of designers) out.push({ key: `ts-design:${actor.uuid}`, icon: "fa-solid fa-chess", label: t(actor.uuid === roller ? "Card.Design" : "Card.DesignFor", { name, count: DESIGN_STRAIN }) });
    if (this._looseEnds(message)) out.push({ key: "ts-looseEnds", icon: "fa-solid fa-scissors", label: t("Card.LooseEnds") });
    return out;
  }

  static async onCardButton(message, key) {
    if (String(key).startsWith("ts-design:")) return this._design(message, String(key).slice("ts-design:".length));
    if (key === "ts-looseEnds") return this._tieLooseEnds(message);
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { roller, targetActor }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const flags = message.flags?.starwarsffg ?? {};
    const add = (id, name, costs, target, automation, data = {}) => out.push({ id: `talent-ts-${id}`, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, max: 1, target, automation });
    if ((flags.talentOptions ?? []).includes("underTheGun") && targetActor && has(roller, "Under The Gun (Improved)")) add("gun", "UnderTheGun", { advantage: 3, triumph: 1 }, "target", { type: "ts-gun" });
    const check = flags.talentAction;
    if (check?.key === "ts-compromised" && nat(ffgOf(message).success) > 0) add("compromised", "Compromised", { advantage: 3, triumph: 1 }, null, { type: "ts-compromised" }, { name: check.targetName ?? "" });
    for (const trail of Array.isArray(flags.falseTrail) ? flags.falseTrail : []) {
      const own = trail.side === "own";
      const suffix = own ? "own" : "foe";
      // Improved's upgrades come "instead of applying its normal effects"
      if (trail.mode !== "upgrade") add(`trail-${suffix}`, "FalseTrail", own ? { advantage: 3, triumph: 1 } : { threat: 3, despair: 1 }, null, null, { name: trail.name });
      if (trail.improved) add(`trap-${suffix}`, "FalseTrailTrap", own ? { triumph: 1 } : { despair: 1 }, null, null, { name: trail.name });
    }
    return out;
  }

  static async automate(message, automation, target, roller) {
    if (automation.type === "ts-gun") {
      const foe = target?.actor;
      if (!foe) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
      const life = { untilEndOfNextTurn: true, turnOf: foe.uuid };
      await mark(foe, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg", life });
      await mark(foe, { statusId: STATUS.immobilized, life });
      return { summary: t("Done.UnderTheGun", { name: target.name }) };
    }
    if (automation.type === "ts-compromised") {
      const token = await this._compromise(roller, message.flags.starwarsffg.talentAction, true);
      if (!token) throw new Error(t("Errors.TargetGone"));
      return { summary: t("Done.CompromisedSession", { name: token.name, actor: roller.name }) };
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** SpendResults is handed in at init (it imports this helper), before the chat log draws its first cards. */
  static connect(SpendResults) {
    this._spendResults = SpendResults;
  }

  /** The chat log is drawn before the map is, so an ally's range was not known yet: draw those cards again. */
  static _redrawCards() {
    if (!this.enabled) return;
    for (const message of game.messages.contents.slice(-50)) {
      const roller = this._spendResults.rollerActor(message)?.uuid;
      if (this._designers(message).some(({ actor }) => actor.isOwner && actor.uuid !== roller)) ui.chat?.updateMessage?.(message);
    }
  }

  static register() {
    if (canvas?.ready) this._redrawCards();
    Hooks.on("canvasReady", () => this._redrawCards());
    CONFIG.queries ??= {};
    CONFIG.queries[DESIGN_QUERY] = async ({ messageId, actorUuid } = {}, { user } = {}) => {
      const message = game.messages.get(messageId);
      const actor = actorUuid ? await fromUuid(actorUuid) : null;
      if (!message || !user || !actor?.testUserPermission?.(user, "OWNER")) throw new Error("Not allowed");
      // the asking player's client measured the range: the GM may be looking at another scene
      if (!this._mayDesign(message, actor)) throw new Error(t("Errors.CardSpent"));
      await this._designLocal(message, actor.uuid);
      return true;
    };
  }
}
