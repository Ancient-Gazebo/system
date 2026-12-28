/**
 * Boost dice limit (house rule, setting `enableBoostCap`): a check rolls at most 4 boost dice.
 *
 * Boosts from a talent that can only be used once per encounter or session go over it. They are read from:
 *  - the roll dialog's Talents panel: an option with such a limit, or paid from a per-session pool of uses;
 *  - the markers on the roller: signature abilities, the characters' unique abilities, and any other whose talent's own
 *    text names the limit (`limited`);
 *  - what a signature ability on the field adds to the check (`TalentCombat.situation`'s `boostOver`).
 * Whatever the system cannot tell is the player's tick box under the pool. Item rules, aims and boosts passed on by
 * somebody else count towards the limit.
 *
 * Dead-Eye's third aim raises the limit to 5 on a Ranged (Light) or Ranged (Heavy) attack.
 *
 * Like the attack's minimum difficulty, the limit is laid over the finished pool (RollBuilderFFG#_effectivePool, always
 * last), never into the pool being edited: the box keeps what was put in, and trading boosts away (Trigger Discipline)
 * still works on all of them. A pool sent to a player carries what may go over (`sendable`).
 */
import TalentUses from "./talent-uses.js";
import AimManeuver from "./aim-maneuver.js";

const SETTING = "enableBoostCap";
export const BOOST_CAP = 4;
const DEAD_EYE_CAP = 5;
/** What "no limit" is as a number a message can store. */
const NO_LIMIT = 99;
const LIMITED = ["encounter", "session"];
/** Markers of abilities that are limited whatever their text says. */
const LIMITED_TOOLS = ["talent-sig-", "talent-ua-", "talent-ca-"];

const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const t = (key, data) => (data ? game.i18n.format(`SWFFG.BoostCap.${key}`, data) : game.i18n.localize(`SWFFG.BoostCap.${key}`));

export default class BoostCap {
  static get enabled() {
    return game.settings.get("starwarsffg", SETTING);
  }

  static _roller(app) {
    const actor = app?.roll?.data?.document;
    return actor instanceof Actor ? actor : null;
  }

  /** The limit for a check, without what goes over it. */
  static limit(app) {
    const aims = AimManeuver.boostAims(app);
    // three aims are only possible with Dead-Eye, and only on those skills
    return aims >= 3 && AimManeuver.most(this._roller(app), app.roll?.item) >= 3 ? DEAD_EYE_CAP : BOOST_CAP;
  }

  /** @returns {boolean} whether a marker comes from something used once per encounter or session */
  static limited(effect) {
    const tool = String(effect?.flags?.starwarsffg?.tool ?? "");
    if (!tool.startsWith("talent-")) return false;
    if (LIMITED_TOOLS.some((prefix) => tool.startsWith(prefix))) return true;
    // "Inspiring Rhetoric (2)" is named after its talent; whoever used it may be somebody else at the table
    const name = String(effect.name ?? "").toLowerCase();
    const holders = [effect.parent, ...(game.actors ?? []).filter((actor) => actor.type === "character")];
    let best = null;
    for (const actor of holders) {
      for (const talent of actor?.talentList ?? []) {
        const own = String(talent?.name ?? "").toLowerCase();
        if (own.length > 3 && name.startsWith(own) && (!best || own.length > best.name.length)) best = { name: own, talent };
      }
    }
    return Boolean(best) && LIMITED.includes(TalentUses.frequency(best.talent));
  }

  /** The boosts an actor's markers give a skill that may go over the limit. */
  static fromMarkers(actor, skill) {
    if (!actor || !skill) return 0;
    const path = `system.skills.${skill}.boost`;
    let total = 0;
    for (const effect of actor.effects ?? []) {
      if (effect.disabled || effect.isSuppressed) continue;
      const boost = (effect._source.system?.changes ?? []).filter((change) => change.key === path && !effect.isConditionalChange?.(change)).reduce((sum, change) => sum + (Number(change.value) || 0), 0);
      if (boost > 0 && this.limited(effect)) total += boost;
    }
    return total;
  }

  /** How many boosts of a check may go over the limit. */
  static over(app) {
    if (app?._boostAny) return NO_LIMIT;
    let total = nat(app?._boostOverSent);
    for (const choice of Object.values(app?._talentChoices ?? {})) {
      const option = app._talentOptionList?.find((entry) => entry.key === choice.key);
      if (option && (LIMITED.includes(option.period) || option.characteristicUse || option.limited)) total += Math.max(0, Number(choice.diff?.boost) || 0);
    }
    total += nat(app?.talentCombat?.boostOver);
    // a pool sent here has the sender's reading of the same character in it
    if (app?._boostOverSent === undefined) total += this.fromMarkers(this._roller(app), app?._rolledSkillKey?.(this._roller(app)?.system?.skills ?? {}));
    return total;
  }

  /** How many boosts a check may roll. */
  static most(app) {
    return this.limit(app) + this.over(app);
  }

  /**
   * The pool with no more boosts than it may have, on a copy.
   * @param {RollBuilderFFG} app
   * @param {DicePoolFFG} pool
   * @param {number} [most]  read earlier: once a check is rolled, its one-time markers are gone
   */
  static layer(app, pool, most = null) {
    if (!this.enabled) return pool;
    const boost = nat(pool.boost);
    if (boost <= BOOST_CAP) return pool;
    most ??= this.most(app);
    if (boost <= most) return pool;
    const copy = pool === app.dicePool ? app._clonePool() : pool;
    copy.source = pool.source;
    copy.boost = most;
    return copy;
  }

  /** For rolls made without the dialog (initiative). */
  static capPool(pool, actor, skill) {
    if (this.enabled && nat(pool.boost) > BOOST_CAP) pool.boost = Math.min(nat(pool.boost), BOOST_CAP + this.fromMarkers(actor, skill));
    return pool;
  }

  static sendable(app) {
    return this.enabled ? this.over(app) : 0;
  }

  /** The line under the pool that says dice were left out, with the tick box that puts them back. */
  static paint(app, poolDiv, wanted, shown) {
    const host = poolDiv?.parentElement;
    const old = host?.querySelector(".ffg-boost-cap");
    if (!poolDiv || !this.enabled || (wanted <= shown && !app._boostAny)) return old?.remove();
    const line = old ?? document.createElement("label");
    line.className = "ffg-boost-cap";
    line.innerHTML = `<span>${t(app._boostAny ? "Lifted" : "Notice", { shown, wanted })}</span>
      <span class="ffg-boost-cap-tick"><input type="checkbox" ${app._boostAny ? "checked" : ""} /> ${t("Lift")}</span>`;
    line.querySelector("input").addEventListener("change", (event) => {
      event.stopPropagation();
      app._boostAny = event.currentTarget.checked;
      app._updatePreview($(app.element));
    });
    if (!old) poolDiv.after(line);
  }
}
