/**
 * Dice passed on to "the next character to roll" (Spend Results, out of combat).
 *
 * In combat a boost for the next ally waits on an initiative slot (SpendResults#_grantNextAlly). Out of
 * combat there is no turn order, and the ally picker only lists tokens on the scene, which outside a
 * fight is often nobody but the roller - so a boost passed on landed on no one. Out of combat such a
 * spend can instead wait for the next check made by a character on the roller's side (the roller
 * excluded): the roll dialog lays it over that character's pool ({@link PassedDice.layer}) and the
 * roll uses it up ({@link PassedDice.useOn}).
 *
 * Side: a player-owned actor is the party's side, anything else the GM's, so a threat spent on "an ally
 * of the roller" from an NPC's check waits for the next NPC check and never touches a player's roll.
 *
 * The waiting grants are one world setting, written by the active GM only. A roller claims them over a
 * query before the dice are rolled, so two characters rolling at once cannot both use one grant. A new
 * session (the destiny tracker's Start New Session) clears what is left.
 */
import { DicePoolFFG } from "../dice/pool.js";
import { NEXT_CHECK, statusLabel } from "./status-effects.js";
import { loc } from "./html.js";

const SETTING = "passedDice";
const CLAIM_QUERY = "starwarsffg.claimPassedDice";
/** The dialog's target value for "the next character to roll". */
export const NEXT_CHARACTER = "next-character";

/** Serializes the GM's writes, so two claims (or a claim and a queue) never overwrite each other. */
let writing = Promise.resolve();
function serialized(task) {
  const run = writing.then(task, task);
  writing = run.catch(() => {});
  return run;
}

export default class PassedDice {
  static registerSettings() {
    game.settings.register("starwarsffg", SETTING, {
      scope: "world",
      config: false,
      default: [],
      type: Object,
    });
    if (CONFIG.queries) CONFIG.queries[CLAIM_QUERY] = ({ ids } = {}) => this._claimLocal(ids);
  }

  /** @returns {object[]} every grant still waiting: `{id, kind, side, from, fromName, time}` */
  static all() {
    const stored = game.settings.get("starwarsffg", SETTING);
    return Array.isArray(stored) ? stored.filter((grant) => NEXT_CHECK[grant?.kind] && grant?.id) : [];
  }

  /** @returns {"party"|"gm"} */
  static side(actor) {
    return actor?.hasPlayerOwner ? "party" : "gm";
  }

  /** Same actor, whether it was named by its own uuid or by a token's synthetic actor. */
  static _same(actor, uuid) {
    if (!actor || !uuid) return false;
    if (actor.uuid === uuid) return true;
    return !!actor.isToken && actor.token?.baseActor?.uuid === uuid;
  }

  /**
   * The grants a character's next check would use.
   * @param {?Actor} actor
   * @returns {object[]}
   */
  static waiting(actor) {
    if (!(actor instanceof Actor) || actor.type === "vehicle" || actor.type === "homestead") return [];
    const side = this.side(actor);
    return this.all().filter((grant) => grant.side === side && !this._same(actor, grant.from));
  }

  /**
   * Queue a grant for the next character on the roller's side. GM only (the setting is the world's).
   * @param {?Actor} roller
   * @param {string} kind  a key of NEXT_CHECK
   * @param {object} [options]
   * @param {string} [options.name]  the roller's name as the card showed it
   * @param {?User} [options.author]  who rolled; decides the side of a roll made without an actor
   * @returns {Promise<string>} the grant's id
   */
  static async queue(roller, kind, { name, author } = {}) {
    if (!game.user.isGM) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return serialized(async () => {
      const grants = this.all();
      const id = foundry.utils.randomID();
      grants.push({
        id,
        kind,
        side: roller ? this.side(roller) : author?.isGM ? "gm" : "party",
        from: roller?.isToken ? roller.token?.baseActor?.uuid ?? roller.uuid : roller?.uuid ?? null,
        fromName: name || roller?.name || author?.name || "",
        time: Date.now(),
      });
      await game.settings.set("starwarsffg", SETTING, grants);
      return id;
    });
  }

  /** Take a waiting grant back (an undone spend). GM only. @returns {Promise<number>} 0 when a roll has used it */
  static async takeBack(id) {
    if (!game.user.isGM) return 0;
    return (await this._claimLocal([id])).length;
  }

  /** A new session: dice passed on last session and never rolled are gone. GM only. */
  static async clear() {
    if (!game.user.isGM) return;
    return serialized(async () => {
      if (this.all().length) await game.settings.set("starwarsffg", SETTING, []);
    });
  }

  /** Runs on the active GM: take these grants off the list, returning the ones that were still there. */
  static async _claimLocal(ids) {
    const wanted = new Set(Array.isArray(ids) ? ids : []);
    if (!wanted.size) return [];
    return serialized(async () => {
      const grants = this.all();
      const claimed = grants.filter((grant) => wanted.has(grant.id));
      if (claimed.length) await game.settings.set("starwarsffg", SETTING, grants.filter((grant) => !wanted.has(grant.id)));
      return claimed;
    });
  }

  /** Claim grants for a roll, through the active GM. Nothing is claimed without one. */
  static async claim(grants) {
    const ids = grants.map((grant) => grant.id);
    if (!ids.length) return [];
    const gm = game.users.activeGM;
    if (!gm) return [];
    if (gm.isSelf) return this._claimLocal(ids);
    try {
      const claimed = await gm.query(CLAIM_QUERY, { ids }, { timeout: 10000 });
      return Array.isArray(claimed) ? claimed : [];
    } catch (err) {
      CONFIG.logger?.warn?.("Passed dice: the claim failed", err);
      return [];
    }
  }

  /** A copy of the pool with the grants' dice added. */
  static _apply(pool, grants) {
    if (!grants.length) return pool;
    const copy = new DicePoolFFG(pool);
    copy.source = pool.source;
    for (const grant of grants) {
      if (grant.kind === "boost") copy.boost += 1;
      else if (grant.kind === "setback") copy.setback += 1;
      else if (grant.kind === "upgradeAbility") copy.upgrade(1);
      else if (grant.kind === "upgradeDifficulty") copy.upgradeDifficulty(1);
      else if (grant.kind === "difficulty") copy.difficulty += 1;
      else if (grant.kind === "advantage") copy.advantage += 1;
    }
    return copy;
  }

  /**
   * The pool with the roller's waiting grants laid over it, for the dialog's preview. Never changes the
   * pool it is given.
   * @param {RollBuilderFFG} builder
   * @param {DicePoolFFG} pool
   */
  static layer(builder, pool) {
    return this._apply(pool, this.waiting(builder?.roll?.data?.document));
  }

  /**
   * At the Roll button: claim the grants the preview showed and lay over the pool only those still
   * there (another character may have rolled with one meanwhile).
   * @param {RollBuilderFFG} builder
   * @param {DicePoolFFG} pool  the pool without them
   * @returns {Promise<DicePoolFFG>}
   */
  static async useOn(builder, pool) {
    const grants = this.waiting(builder?.roll?.data?.document);
    if (!grants.length) return pool;
    const claimed = await this.claim(grants);
    // no GM to hand them over (or another character rolled first): say so, rather than drop them silently
    if (claimed.length < grants.length) ui.notifications.warn(game.i18n.localize("SWFFG.Spend.PassedDice.NotClaimed"));
    return this._apply(pool, claimed);
  }

  /** The dialog's note of what has been passed on to this check, above the dice pool. */
  static decorateRollBuilder(builder, html) {
    const grants = this.waiting(builder?.roll?.data?.document);
    const root = html?.[0] ?? html;
    if (!grants.length || root?.querySelector?.(".ffg-passed-dice")) return;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor) return;
    const panel = document.createElement("div");
    panel.className = "ffg-passed-dice";
    panel.innerHTML = grants
      .map((grant) => `<div class="ffg-passed-line"><i class="fa-solid fa-hand-holding"></i><span>${loc("SWFFG.Spend.PassedDice.Line", { effect: statusLabel(NEXT_CHECK[grant.kind]), from: grant.fromName || "?" })}</span></div>`)
      .join("");
    anchor.before(panel);
  }
}
