/**
 * Talents used once an attack has hit, and what they do (Talent Automation toggle). Whom to ask, and when, is
 * helpers/block-prompt.js; the talents that change the damage itself are Apply Damage's tick boxes
 * (TalentReactions.damageTalents: Heroic Resilience, Stronger Than Flesh (Supreme), Hold Together, Barrel Roll).
 *
 *   Body Guard (Improved)   once per session: whoever guards the target suffers the hit instead (one hit of several)
 *   Lead From the Back      once per round, a Destiny Point: an allied NPC near the target becomes the attack's target
 *   Unyielding              hit by a ranged attack, 2 strain: a Move maneuver toward the attacker, out of turn
 *   Hit The Deck            caught by an explosive (a weapon with Blast), a Destiny Point: a Move maneuver into cover or
 *                           out of the blast; Improved: allies nearby as well
 *
 * A hit that goes to somebody else is recorded on the attack's card by the active GM ({@link HitTalents.redirect}):
 * `attack.targets` names the new target and `attack.redirects` lists `{from, to}`, which attackTarget follows, so Apply
 * Crit and Spend Results act on the new target too. Barrel Roll leaves `barrelRoll`, the vehicles that used it on the attack.
 * `deckOut` lists who got out of a blast with Hit The Deck, whom Apply Blast then leaves unticked. Tokens are moved by hand.
 */
import { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import { MARK, askChoices, chargeStrain, marker, payDestiny, postLines, skillKind, slug, stampUse, tokenOf, tokensNear } from "./talent-combat.js";
import { rankOf } from "./talent-tactics.js";
import { incapacitated } from "./pc-forms.js";
import { STATUS, applyStatusLocal, findStatusEffect, strainTrack } from "./status-effects.js";

const QUERY = "starwarsffg.hitTalent";
const PEOPLE = ["character", "nemesis", "rival", "minion"];
const NPCS = ["nemesis", "rival", "minion"];
export const TAKE = "Body Guard (Improved)";
export const LEAD = "Lead From the Back";
export const UNYIELDING = "Unyielding";
export const DECK = "Hit The Deck";
export const UNYIELDING_STRAIN = 2;

const t = (key, data) => (data ? game.i18n.format(`SWFFG.HitTalents.${key}`, data) : game.i18n.localize(`SWFFG.HitTalents.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const used = (actor, talent, period) => TalentUses.enabled && TalentUses.used(actor, slug(talent), period);
const able = (actor) => PEOPLE.includes(actor?.type) && !incapacitated(actor);
const mobile = (actor) => able(actor) && !findStatusEffect(actor, STATUS.immobilized);

/**
 * Wait until an attack's card has been drawn again: a change to the message drops its weapon's summed qualities (Pierce,
 * Blast; `system.doNotSubmit`) until then, and whatever reads them in between finds none.
 */
export async function cardDrawn(message) {
  for (let tries = 0; !message?.rolls?.[0]?.data?.system?.doNotSubmit && tries < 40; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
}

export default class HitTalents {
  /** Whether an actor's side has a Destiny Point to spend. */
  static hasDestiny(actor) {
    return !DestinySession.emptyReason(DestinySession.side(actor));
  }

  /** A weapon with the Blast quality; a vehicle's ram borrows the quality, but is no explosion. */
  static explosive(itemData) {
    if (!itemData || itemData.flags?.starwarsffg?.ram) return false;
    return (itemData.system?.doNotSubmit?.qualities ?? []).some((quality) => /\bblast\b/i.test(quality?.name ?? "") && Number(quality?.totalRanks) > 0);
  }

  /* -------------------------------------------- */
  /*  Who may do what                             */
  /* -------------------------------------------- */

  static mayUnyield(actor, itemData) {
    return mobile(actor) && talentRanks(actor, UNYIELDING) > 0 && Boolean(strainTrack(actor, true)) && skillKind(itemData?.system?.skill?.value ?? itemData?.system?.skill) === "ranged";
  }

  static mayHitTheDeck(actor, itemData) {
    return mobile(actor) && talentRanks(actor, DECK) > 0 && this.hasDestiny(actor) && this.explosive(itemData);
  }

  /** How many allies may move along with Hit The Deck (Improved). */
  static deckAllies(actor) {
    return talentRanks(actor, `${DECK} (Improved)`) > 0 ? Math.max(nat(rankOf(actor, "Cool")), nat(rankOf(actor, "Vigilance"))) : 0;
  }

  /**
   * What Hit The Deck offers somebody: how many allies may come along, and which of them are near.
   * @param {TokenDocument} token
   * @param {Actor} actor
   * @returns {{count: number, allies: {uuid: string, name: string}[]}}
   */
  static deckOffer(token, actor) {
    const count = this.deckAllies(actor);
    const own = count ? token?.object ?? tokenOf(actor) : null;
    const near = own ? tokensNear(own, { side: "ally", band: "short" }).filter((ally) => mobile(ally.actor)) : [];
    return { count, allies: near.map((ally) => ({ uuid: ally.document.uuid, name: ally.name })) };
  }

  /** The one guarding an actor that may suffer the hit in its place. @returns {?{actor: Actor, token: Token}} */
  static interposer(actor) {
    const uuid = marker(actor, MARK.bodyGuard)?.flags?.starwarsffg?.guard;
    const found = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    const guard = found?.documentName === "Token" ? found.actor : found;
    if (!able(guard) || guard.uuid === actor.uuid || talentRanks(guard, TAKE) <= 0 || used(guard, TAKE, "session")) return null;
    const token = tokenOf(guard);
    return token ? { actor: guard, token } : null;
  }

  /**
   * The allied NPCs Lead From the Back may put in the way: within short range, or within medium for a GM to judge.
   * @returns {{uuid: string, name: string, far: boolean}[]}
   */
  static subordinates(actor, attackerUuid = null) {
    if (!able(actor) || talentRanks(actor, LEAD) <= 0 || used(actor, LEAD, "round") || !this.hasDestiny(actor)) return [];
    const own = tokenOf(actor);
    if (!own) return [];
    const near = (band) => tokensNear(own, { side: "ally", band }).filter((token) => NPCS.includes(token.actor.type) && token.actor.uuid !== actor.uuid && token.actor.uuid !== attackerUuid && !incapacitated(token.actor));
    const short = near("short");
    const far = game.user.isGM ? near("medium").filter((token) => !short.includes(token)) : [];
    return [...short, ...far].map((token) => ({ uuid: token.document.uuid, name: token.name, far: far.includes(token) }));
  }

  /* -------------------------------------------- */
  /*  Using them                                  */
  /* -------------------------------------------- */

  /** Whether an actor can move at all, telling the user when it cannot. */
  static _mayMove(actor) {
    if (mobile(actor)) return true;
    ui.notifications.warn(t("CannotMove", { name: actor.name }));
    return false;
  }

  /** A Move maneuver with a cost of its own. @returns {Promise<boolean>} false when it could not be made or paid */
  static async _move(actor, pay) {
    if (!this._mayMove(actor)) return false;
    const { default: CharacterPilot } = await import("../apps/character-pilot.js");
    let done = false;
    await CharacterPilot.performManeuver(actor, "move", {
      pay: async () => {
        try {
          await pay();
          done = true;
        } catch (err) {
          ui.notifications.warn(err?.message ?? String(err));
        }
        return done;
      },
    });
    return done;
  }

  static async unyielding(actor, name = actor.name) {
    let track;
    if (!(await this._move(actor, async () => (track = await chargeStrain(actor, UNYIELDING_STRAIN))))) return false;
    await postLines([t("Done.Unyielding", { name, count: UNYIELDING_STRAIN, track: game.i18n.localize(track === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain") })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-person-running" });
    return true;
  }

  /**
   * @param {Actor} actor
   * @param {"out"|"cover"} where
   * @param {{name?: string, allies?: string[]}} [options]  allies: the names of those moving along (Improved)
   */
  static async hitTheDeck(actor, where, { name = actor.name, allies = [] } = {}) {
    let paid;
    if (!(await this._move(actor, async () => (paid = await payDestiny(actor))))) return false;
    if (where === "cover" && !findStatusEffect(actor, STATUS.cover)) await applyStatusLocal(actor, { statusId: STATUS.cover });
    const lines = [t(where === "cover" ? "Done.DeckCover" : "Done.DeckOut", { name })];
    if (allies.length) lines.push(t("Done.DeckAllies", { names: allies.join(", ") }));
    lines.push(DestinySession.spentText(paid.side, paid.pool));
    await postLines(lines, { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-person-falling-burst" });
    return true;
  }

  /** From the Character Pilot or the talent's Use button: for an explosion no attack card stands for. */
  static async askTheDeck(actor) {
    if (!this._mayMove(actor)) return false;
    const count = this.deckAllies(actor);
    const picked = await askChoices({
      title: DECK,
      hint: count ? t("AlliesHint", { count }) : "",
      choices: ["out", "cover"].map((value, index) => ({ value, label: t(`Deck.${value}`), checked: index === 0 })),
      max: 1,
    });
    return picked?.values?.length ? this.hitTheDeck(actor, picked.values[0]) : false;
  }

  /* -------------------------------------------- */
  /*  On the attack's card                        */
  /* -------------------------------------------- */

  /** Have the active GM do it: a player writes neither the card nor someone else's character. */
  static async _asGM(data) {
    if (game.user.isGM) return this._local(data);
    const gm = game.users.activeGM;
    if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    const answer = await gm.query(QUERY, data, { timeout: 10000 });
    if (answer?.error) throw new Error(answer.error);
    return answer?.done;
  }

  /**
   * Somebody else takes the hit: paid for, stamped, and written on the card when the whole attack moves with it.
   * @param {ChatMessage} message
   * @param {object} data
   * @param {string} data.talent     TAKE or LEAD
   * @param {string} data.actorUuid  who uses it
   * @param {string} data.from       the token hit
   * @param {string} data.to         the token that takes the hit
   * @param {boolean} data.all       false when other hits of the attack stay where they were
   */
  static redirect(message, data) {
    return this._asGM({ ...data, op: "redirect", messageId: message.id });
  }

  static recordBarrelRoll(message, tokenUuid) {
    return this._asGM({ op: "barrelRoll", messageId: message.id, tokenUuid });
  }

  /** Who got out of the blast. */
  static recordDeck(message, tokenUuids) {
    return this._asGM({ op: "deckOut", messageId: message.id, tokenUuids });
  }

  static async _local(data) {
    const message = game.messages.get(data.messageId);
    if (!message) throw new Error(game.i18n.localize("SWFFG.TalentReactions.Errors.NoAttack"));
    const lists = { barrelRoll: [data.tokenUuid], deckOut: data.tokenUuids ?? [] };
    if (lists[data.op]) {
      const list = message.flags?.starwarsffg?.[data.op] ?? [];
      const added = lists[data.op].filter((uuid) => uuid && !list.includes(uuid));
      if (added.length) await message.update({ [`flags.starwarsffg.${data.op}`]: [...list, ...added] });
      return true;
    }
    if (data.op !== "redirect" || ![TAKE, LEAD].includes(data.talent)) return false;
    const [actor, from, to] = await Promise.all([data.actorUuid, data.from, data.to].map((uuid) => fromUuid(uuid ?? "").catch(() => null)));
    const lead = data.talent === LEAD;
    const period = lead ? "round" : "session";
    if (!actor || !from || !to?.actor || talentRanks(actor, data.talent) <= 0) throw new Error(game.i18n.localize("SWFFG.TalentReactions.Errors.Failed"));
    if (used(actor, data.talent, period)) {
      throw new Error(game.i18n.format("SWFFG.TalentUses.AlreadyUsed", { talent: data.talent, period: game.i18n.localize(`SWFFG.TalentUses.Period.${period}`) }));
    }
    const lines = [t(`Done.${lead ? "Lead" : "Take"}${data.all ? "" : "One"}`, { name: actor.name, from: from.name, to: to.name })];
    if (lead) {
      const paid = await payDestiny(actor);
      lines.push(DestinySession.spentText(paid.side, paid.pool));
    }
    await stampUse(actor, data.talent, period);
    if (data.all) {
      const attack = message.flags?.starwarsffg?.attack ?? {};
      const targets = [...new Set((attack.targets ?? []).map((uuid) => (uuid === data.from ? data.to : uuid)))];
      const redirects = [...(attack.redirects ?? []).filter((entry) => entry.from !== data.from && entry.from !== data.to), { from: data.from, to: data.to }];
      await message.update({ "flags.starwarsffg.attack.targets": targets, "flags.starwarsffg.attack.redirects": redirects });
    }
    await postLines(lines, { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-user-shield" });
    return true;
  }

  /** Call once, at ready. */
  static register() {
    if (!CONFIG.queries) return;
    CONFIG.queries[QUERY] = async (data) => {
      if (!game.user.isGM) return { error: game.i18n.localize("SWFFG.GMBridge.NoGM") };
      try {
        return { done: await this._local(data ?? {}) };
      } catch (err) {
        return { error: err?.message ?? String(err) };
      }
    };
  }
}
