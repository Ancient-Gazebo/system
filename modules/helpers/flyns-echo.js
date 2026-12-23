/**
 * Flyn's Echo (house rule).
 *
 * At the start of every session the GM rolls 1d10 and compares it to each Force user's Force Presence
 * (the balance-point scale on the character sheet, `system.forcePresence`):
 *   - more points on the majority side than the roll: a pip of the OTHER side ([DA] for a light side
 *     majority, [LI] for a dark side one) on the first Force power check of each encounter
 *   - fewer than the roll: a pip of the majority's own side
 *   - as many as the roll, or no majority (as many of each): both [LI] and [DA]
 * So everybody has an echo, and the stronger a character's side, the more often the other one pulls: the
 * book's rule (Morality above the result adds [DA], below it [LI], equal to it both) read off balance points.
 * Only player characters with a Force rating of 1 or more take part.
 *
 * The echo rides on the Flyn's Echo (Light) / (Dark) statuses. They have no changes of their own and
 * last until the next check that includes Force dice (`flags.starwarsffg.duration: "forcePower"`): a
 * Force power check, or a skill check combined with one. The roll dialog lays the pips over such a pool
 * ({@link FlynsEcho.layer}) and the roll uses the status up, so an ordinary check never touches it.
 *
 * The session's roll and results are one world setting, written by a GM. A new session (the
 * destiny tracker's Start New Session) rolls again; a combat starting and the end
 * of an encounter (a fought combat ending, or the GM's End Encounter) give every character their echo
 * back.
 */
import PopoutEditor from "../popout-editor.js";
import { DicePoolFFG } from "../dice/pool.js";
import { applyStatusLocal, findStatusEffect } from "./status-effects.js";
import { escapeHTML, loc } from "./html.js";

const ENABLE_SETTING = "enableFlynsEcho";
const STATE_SETTING = "flynsEcho";
const CARD_FLAG = "flynsEcho";

/** The statuses, by side. Their ids are older than the rule's name (they were "Pull of the Force"). */
export const ECHO_STATUS = Object.freeze({
  light: "starwarsffg-pull-force-light",
  dark: "starwarsffg-pull-force-dark",
});

/** The lifetime flag of a status used up by the next check that includes Force dice. */
export const FORCE_POWER_DURATION = "forcePower";

/** Pools the dialog has laid an echo over -> the pips it added; read when the pool is rolled. */
const layered = new WeakMap();

/** Fights this client has seen start: one rewound to round 0 and started again is still the same encounter. */
const startedCombats = new Set();

export default class FlynsEcho {
  /** The session roll and the refreshes, one after another: two at once each added the same missing status. */
  static _queue = Promise.resolve();

  static _enqueue(task) {
    const run = this._queue.then(task);
    this._queue = run.catch(() => {});
    return run;
  }

  static get enabled() {
    return game.settings.get("starwarsffg", ENABLE_SETTING);
  }

  static registerSettings() {
    game.settings.register("starwarsffg", STATE_SETTING, {
      scope: "world",
      config: false,
      default: {},
      type: Object,
    });
  }

  /** @returns {{roll: ?number, time: ?number, results: Object<string, string>}} */
  static state() {
    const stored = game.settings.get("starwarsffg", STATE_SETTING);
    const results = stored?.results && typeof stored.results === "object" ? stored.results : {};
    return { roll: Number(stored?.roll) || null, time: stored?.time ?? null, results };
  }

  /* -------------------------------------------- */
  /*  Who echoes                                  */
  /* -------------------------------------------- */

  /** @returns {number} the actor's Force rating, as the sheet reads it to show the Force Presence scale */
  static forceRating(actor) {
    const pool = actor?.system?.stats?.forcePool ?? {};
    return Math.max(Number(pool.max) || 0, Number(pool.adjusted) || 0);
  }

  /** @returns {{light: number, dark: number}} the actor's balance points, clamped as the sheet draws them */
  static presence(actor) {
    const fp = actor?.system?.forcePresence ?? {};
    const max = Number(fp.max) || 10;
    const dark = Math.max(0, Math.min(Number(fp.dark) || 0, max));
    let light = Math.max(0, Math.min(Number(fp.light) || 0, max));
    if (dark + light > max) light = max - dark;
    return { light, dark };
  }

  /** The player characters that take part: a Force rating, and so a Force Presence scale. */
  static participants() {
    return game.actors
      .filter((actor) => actor.type === "character" && actor.hasPlayerOwner && actor.system?.forcePresence && this.forceRating(actor) >= 1)
      .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
  }

  /**
   * @param {{light: number, dark: number}} presence
   * @param {number} roll  the session's 1d10
   * @returns {"light"|"dark"|"both"}
   */
  static outcome({ light, dark }, roll) {
    if (light === dark) return "both";
    const [own, other] = light > dark ? ["light", "dark"] : ["dark", "light"];
    const points = Math.max(light, dark);
    if (points === roll) return "both";
    return points > roll ? other : own;
  }

  /** @returns {string[]} the statuses an outcome gives (a session rolled before 6.0.7 may hold "none") */
  static statusesFor(outcome) {
    if (outcome === "both") return [ECHO_STATUS.light, ECHO_STATUS.dark];
    return ECHO_STATUS[outcome] ? [ECHO_STATUS[outcome]] : [];
  }

  /* -------------------------------------------- */
  /*  The session roll and the encounter refresh  */
  /* -------------------------------------------- */

  /**
   * Roll for a new session: every taking part character's echo is decided again, the old echo
   * statuses are cleared, the new ones applied, and the result posted. GM only.
   */
  static async rollSession() {
    if (!game.user.isGM || !this.enabled) return;
    return this._enqueue(() => this._rollSession());
  }

  static async _rollSession() {
    const previous = this.state();
    const roll = await new Roll("1d10").evaluate();
    const value = roll.total;

    const rows = [];
    const results = {};
    for (const actor of this.participants()) {
      const presence = this.presence(actor);
      const outcome = this.outcome(presence, value);
      results[actor.uuid] = outcome;
      rows.push({ actor, presence, outcome });
    }

    // last session's echo goes, unused or not; anyone still holding one by hand keeps it only if rolled again
    const holders = new Map();
    for (const uuid of Object.keys(previous.results)) {
      const actor = this._actor(uuid);
      if (actor) holders.set(actor.uuid, actor);
    }
    for (const { actor } of rows) holders.set(actor.uuid, actor);
    for (const actor of holders.values()) await this._clear(actor);

    for (const { actor, outcome } of rows) await this._grant(actor, outcome);
    await game.settings.set("starwarsffg", STATE_SETTING, { roll: value, time: Date.now(), results });
    await this._postCard(roll, rows);
  }

  /**
   * A combat is an encounter of its own (helpers/talent-uses.js counts it so too): an echo used up
   * before the fight is back when the fight starts. Call once at ready.
   */
  static register() {
    Hooks.on("updateCombat", (combat, changes) => {
      if (!(Number(changes.round) > 0) || Number(combat.previous?.round) > 0 || startedCombats.has(combat.id)) return;
      startedCombats.add(combat.id);
      if (!game.users.activeGM?.isSelf) return;
      this.refresh().catch((err) => CONFIG.logger?.warn?.("Refreshing Flyn's Echo failed", err));
    });
  }

  /** A new encounter: everyone gets this session's echo back. GM only. */
  static async refresh() {
    if (!game.user.isGM || !this.enabled) return;
    return this._enqueue(async () => {
      for (const [uuid, outcome] of Object.entries(this.state().results)) {
        const actor = this._actor(uuid);
        if (actor) await this._grant(actor, outcome);
      }
    });
  }

  static _actor(uuid) {
    try {
      return fromUuidSync(uuid) ?? null;
    } catch (err) {
      return null;
    }
  }

  /** Apply what is missing of an outcome's statuses; one switched off by hand is switched on again. */
  static async _grant(actor, outcome) {
    for (const statusId of this.statusesFor(outcome)) {
      if (findStatusEffect(actor, statusId)) continue;
      const off = actor.effects.find((effect) => effect.disabled && effect.statuses?.has?.(statusId));
      if (off) await off.update({ disabled: false });
      else await applyStatusLocal(actor, { statusId });
    }
  }

  static async _clear(actor) {
    const ids = actor.effects
      .filter((effect) => Object.values(ECHO_STATUS).some((statusId) => effect.statuses?.has?.(statusId)))
      .map((effect) => effect.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  }

  static _pips(outcome) {
    const light = PopoutEditor.replaceDiceSymbols("[LI]");
    const dark = PopoutEditor.replaceDiceSymbols("[DA]");
    if (outcome === "both") return `${light}${dark}`;
    return outcome === "light" ? light : dark;
  }

  static async _postCard(roll, rows) {
    const list = rows.length
      ? `<ul>${rows
          .map(
            ({ actor, presence, outcome }) => `
          <li class="ffg-echo-row">
            <img src="${escapeHTML(actor.img ?? "icons/svg/mystery-man.svg")}" alt="" />
            <span class="ffg-echo-name">${escapeHTML(actor.name)}</span>
            <span class="ffg-echo-state">${loc("SWFFG.FlynsEcho.Presence", { light: presence.light, dark: presence.dark })} · ${loc(`SWFFG.FlynsEcho.Outcome.${outcome}`)}</span>
            <span class="ffg-echo-pips">${this._pips(outcome)}</span>
          </li>`
          )
          .join("")}</ul>`
      : `<p>${loc("SWFFG.FlynsEcho.Card.Nobody")}</p>`;
    // Styled like the Encounter Over card, but its rows are not .ffg-recovery-row: that card repaints
    // every such row on the page. A div title, not an <h3>: Chat Portrait moves the first picture of a
    // card with an h3 into it.
    await ChatMessage.create({
      speaker: { alias: game.i18n.localize("SWFFG.FlynsEcho.Card.Speaker") },
      content: `
        <div class="ffg-recovery-card ffg-echo-card">
          <div class="ffg-recovery-title" role="heading" aria-level="3"><i class="fa-solid fa-wave-square"></i> ${loc("SWFFG.FlynsEcho.Card.Title", { roll: roll.total })}</div>
          <p>${loc("SWFFG.FlynsEcho.Card.Hint")}</p>
          ${list}
        </div>`,
      rolls: [roll],
      sound: CONFIG.sounds.dice,
      flags: { starwarsffg: { [CARD_FLAG]: { roll: roll.total } } },
    });
  }

  /* -------------------------------------------- */
  /*  The roll dialog                             */
  /* -------------------------------------------- */

  /**
   * @param {?Actor} actor
   * @returns {{light: number, dark: number}} the echo pips the actor has waiting for a Force power check
   */
  static waiting(actor) {
    const out = { light: 0, dark: 0 };
    if (!(actor instanceof Actor)) return out;
    for (const [side, statusId] of Object.entries(ECHO_STATUS)) {
      // An echo made before 5.0.11 adds its pip through skill changes and goes with the next check
      // of any kind; it is left to do that rather than add a second pip here.
      const effect = actor.effects.find((e) => !e.disabled && e.statuses?.has?.(statusId) && e.flags?.starwarsffg?.duration === FORCE_POWER_DURATION);
      if (effect) out[side] = 1;
    }
    return out;
  }

  /**
   * The pool with the roller's echo laid over it, when it includes Force dice; the pool itself
   * otherwise. Never changes the pool it is given, so the dialog's manual edits stay as they were.
   * @param {RollBuilderFFG} builder
   * @param {DicePoolFFG} pool
   * @returns {DicePoolFFG}
   */
  static layer(builder, pool) {
    if (!(Number(pool?.force) > 0)) return pool;
    const echo = this.waiting(builder?.roll?.data?.document);
    if (!echo.light && !echo.dark) return pool;
    const copy = new DicePoolFFG(pool);
    copy.source = pool.source;
    copy.light += echo.light;
    copy.dark += echo.dark;
    layered.set(copy, echo);
    return copy;
  }

  /** @returns {?{light: number, dark: number}} the echo a pool was given by {@link layer} */
  static appliedTo(pool) {
    return (pool && layered.get(pool)) ?? null;
  }
}
