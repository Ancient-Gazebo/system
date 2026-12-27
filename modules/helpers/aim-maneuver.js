/**
 * The Aim maneuver in a weapon attack's roll dialog, for whoever forgot to aim before opening it.
 *
 * The Aim row takes up to two aims, or three with Dead-Eye (the Sharpshooter's talent; Ranged (Light) and
 * Ranged (Heavy) only). Aims already made, on the Character Pilot or with True Aim, count towards that: they
 * wait on the character as "Boost Next Check" and are in the pool already.
 *
 * Each aim is a boost die, or all of them go into a Called Shot (helpers/ion.js offers the targets): 2 setback
 * for one aim, 1 for two, none for three, instead of the boost dice.
 *
 * Nothing is spent until the roll is made. Then the aims are taken as maneuvers of the turn
 * (CharacterPilot.planManeuvers says what they cost): the free one and granted ones first, then strain for the
 * second. Dead-Eye's third aim may go past the turn's maneuver limit, for the strain of another maneuver. "Pay
 * the Strain" unticked takes them for nothing and past the limit.
 *
 * A ship weapon fired with no gunner has nobody to charge: its aims are free and the dialog says so.
 */
import IonRules from "./ion.js";
import TalentAttacks from "./talent-attacks.js";
import TalentCombat from "./talent-combat.js";
import { talentRanks } from "./talent-automation.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { strainTrack } from "./status-effects.js";
import { activeCombat, isActorsTurn } from "./combat-turns.js";
import { escapeHTML } from "./html.js";

const ACTOR_TYPES = ["character", "nemesis", "rival", "minion"];
const DEAD_EYE = "Dead-Eye";
const DEAD_EYE_SKILLS = ["rangedlight", "rangedheavy"];
const TIMES = ["None", "Once", "Twice", "Thrice"];
const t = (key, data) => (data ? game.i18n.format(`SWFFG.AimManeuver.${key}`, data) : game.i18n.localize(`SWFFG.AimManeuver.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const skillOf = (item) => String(item?.system?.skill?.value ?? item?.system?.skill ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export default class AimManeuver {
  /** Whether the dialog is for a weapon attack that can be aimed. A vehicle's ram (helpers/ramming.js) cannot. */
  static applies(app) {
    const item = app?.roll?.item;
    return !!item && ["weapon", "shipweapon"].includes(item.type) && !item.flags?.starwarsffg?.ram;
  }

  /** Who aims and pays: the character rolling. null for a ship weapon with no gunner. */
  static payer(app) {
    const actor = app?._roller?.();
    return ACTOR_TYPES.includes(actor?.type) ? actor : null;
  }

  /** The most aims an attack benefits from. */
  static most(actor, item) {
    return actor && talentRanks(actor, DEAD_EYE) > 0 && DEAD_EYE_SKILLS.includes(skillOf(item)) ? 3 : 2;
  }

  /** How the aims are taken: what CharacterPilot.planManeuvers asks for. */
  static _terms(state) {
    return { free: !state.pay, beyondLimit: this._beyondLimit(state.held), before: state.held };
  }

  /** What `count` more aims cost now, or null when the turn has no room for them. */
  static _plan(app, count) {
    const state = app._aim;
    const actor = this.payer(app);
    if (!actor || !count) return { strain: 0 };
    return game.ffg.CharacterPilot.planManeuvers(actor, count, this._terms(state));
  }

  /** Which of the new aims is Dead-Eye's third, the one allowed past the maneuver limit. */
  static _beyondLimit(held) {
    return Math.max(0, 3 - held);
  }

  /** Read the aims already made again, and lower the choice to what is still possible. */
  static _read(app) {
    const state = app._aim;
    const actor = this.payer(app);
    state.held = actor ? TalentAttacks.heldAims(actor) : 0;
    state.max = Math.max(0, this.most(actor, app.roll.item) - state.held);
    state.count = Math.min(state.count, state.max);
    while (state.count && !this._plan(app, state.count)) state.count -= 1;
    const shot = app._calledShot;
    if (shot?.value && !(state.held + state.count)) shot.value = "";
    if (shot) shot.aim = state.held + state.count;
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  static decorateRollBuilder(app, html) {
    if (!this.applies(app)) return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-aim-panel")) return;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-aim-panel";
    anchor.before(panel);
    app._aim ??= { count: 0, held: 0, max: 2, pay: true, diff: null };
    // the dice of a pool somebody sent are in it already
    if (app._aim.sent) return this._paintSent(app, panel);
    IonRules.prepareCalledShot(app);
    this._read(app);
    // the talents around the check were read as the dialog opened, with the aims made by then
    app._aim.known ??= app._aim.held;
    this._paint(app, panel);
  }

  static _strainText(app, strain) {
    return t(strainTrack(this.payer(app), true) === "wounds" ? "Wounds" : "Strain", { count: strain });
  }

  static _paint(app, panel) {
    const state = app._aim;
    const actor = this.payer(app);
    const shot = app._calledShot;
    const options = [`<option value="0">${escapeHTML(t("Times.None"))}</option>`];
    let full = false;
    for (let count = 1; count <= state.max; count++) {
      const plan = this._plan(app, count);
      if (!plan) {
        full = true;
        break;
      }
      const label = !actor ? t(`Times.${TIMES[count]}`) : t("Option", { times: t(`Times.${TIMES[count]}`), cost: plan.strain ? this._strainText(app, plan.strain) : t("Free") });
      options.push(`<option value="${count}" ${count === state.count ? "selected" : ""}>${escapeHTML(label)}</option>`);
    }
    state.shown = this._plan(app, state.count)?.strain ?? 0;

    const notes = [];
    if (state.held) notes.push(t("Held", { count: state.held }));
    if (full) notes.push(t("NoManeuver"));
    if (!actor) notes.push(t("NoGunner"));
    else if (activeCombat() && !isActorsTurn(actor)) notes.push(t("NotTurn", { name: actor.name }));
    if (shot?.value) notes.push(t("CalledShot", { count: this._setback(state) }));

    panel.innerHTML = `<label class="ffg-aim-row"><span><i class="fa-solid fa-crosshairs"></i> ${escapeHTML(t("Label"))}</span><select data-aim="count">${options.join("")}</select></label>
      ${
        shot
          ? `<label class="ffg-aim-row"><span>${escapeHTML(game.i18n.format("SWFFG.Ion.CalledShot.Label", { target: shot.targetName }))}</span><select data-aim="target" ${options.length > 1 || state.held ? "" : "disabled"}><option value="">${escapeHTML(game.i18n.localize("SWFFG.Ion.CalledShot.None"))}</option>${shot.choices
              .map((choice) => `<option value="${escapeHTML(choice.id)}" ${choice.id === shot.value ? "selected" : ""}>${escapeHTML(choice.name)}</option>`)
              .join("")}</select></label>`
          : ""
      }
      ${actor ? `<label class="ffg-quality-autofire" data-tooltip="${escapeHTML(t("PayHint"))}"><input type="checkbox" data-aim="pay" ${state.pay ? "checked" : ""} /> ${escapeHTML(t("Pay"))}</label>` : ""}
      ${notes.map((note) => `<div class="notes">${escapeHTML(note)}</div>`).join("")}`;

    for (const control of panel.querySelectorAll("[data-aim]")) {
      control.addEventListener("change", () => {
        const which = control.dataset.aim;
        if (which === "count") state.count = nat(control.value);
        else if (which === "pay") state.pay = control.checked;
        else {
          shot.value = control.value;
          // a Called Shot takes an aim
          if (shot.value && !(state.held + state.count)) state.count = 1;
        }
        this.refresh(app);
        panel.querySelector(`[data-aim="${which}"]`)?.focus();
      });
    }
  }

  static _paintSent(app, panel) {
    const state = app._aim;
    const parts = [t("Sent", { times: t(`Times.${TIMES[Math.min(state.count, 3)]}`) })];
    if (state.pay && this.payer(app)) parts.push(t("SentCost", { cost: this._strainText(app, this._plan(app, state.count)?.strain ?? 0) }));
    panel.innerHTML = `<div><i class="fa-solid fa-crosshairs"></i> ${escapeHTML(parts.join(" "))}</div>`;
  }

  /** The setback dice of a Called Shot. */
  static _setback(state) {
    return Math.max(0, 3 - state.held - state.count);
  }

  /** The aims whose boost dice are in a check: none behind a Called Shot, and only for what an aim can be made with. */
  static boostAims(app) {
    const state = app?._aim;
    return state && !app._calledShot?.value ? state.held + state.count : 0;
  }

  /** Lay the choice over the pool, remembering exactly what was changed. */
  static _lay(app) {
    const state = app._aim;
    const pool = app.dicePool;
    const called = !!app._calledShot?.value;
    // a Called Shot takes the aims' boost dice, those of the aims made earlier too
    const wanted = called ? { boost: -state.held, setback: this._setback(state) } : { boost: state.count, setback: 0 };
    state.diff = {};
    for (const [field, change] of Object.entries(wanted)) {
      const before = nat(pool[field]);
      pool[field] = Math.max(0, before + change);
      state.diff[field] = pool[field] - before;
    }
  }

  /** Take the dice back off the pool. */
  static lift(app) {
    const state = app?._aim;
    if (!state?.diff) return;
    for (const [field, change] of Object.entries(state.diff)) app.dicePool[field] = Math.max(0, nat(app.dicePool[field]) - change);
    state.diff = null;
  }

  /** The choice, the character or the turn changed: take the dice back, read everything again, put them on. */
  static refresh(app) {
    const state = app?._aim;
    if (!state || state.sent || !app.element) return;
    const panel = app.element.querySelector(".ffg-aim-panel");
    if (!panel) return;
    this.lift(app);
    this._read(app);
    this._lay(app);
    this._paint(app, panel);
    app._initializeInputs($(app.element));
  }

  /** After the roll dialog rebuilt its pool: put the dice back. */
  static reapply(app) {
    if (app?._aim && !app._aim.sent) this._lay(app);
  }

  /* -------------------------------------------- */
  /*  The roll                                    */
  /* -------------------------------------------- */

  /**
   * The Roll button: whether the aims can still be taken for what the dialog says. The turn may have moved on
   * since it was drawn; then it is drawn again and stays open.
   */
  static ready(app) {
    const state = app?._aim;
    if (!state?.count || state.sent) return true;
    const before = { count: state.count, strain: state.shown };
    this.refresh(app);
    if (state.count === before.count && state.shown === before.strain) return true;
    ui.notifications.warn(t("Changed"));
    return false;
  }

  /** Low Blow and One Shot, One Kill count the aims made here. Read before the roll uses "Boost Next Check" up. */
  static beforeRoll(app) {
    const state = app?._aim;
    if (!state || state.settled) return;
    state.settled = true;
    if (state.count) state.strain = this._plan(app, state.count)?.strain ?? 0;
    // and those made on the Character Pilot since the dialog opened; a sent pool brings none of its talents along
    const aims = state.count + Math.max(0, state.held - (state.known ?? 0));
    if (aims) TalentCombat.addAims(app, this.payer(app), aims);
  }

  /** For a pool sent to a player: what to put in the message. */
  static sendable(app) {
    const state = app?._aim;
    const shot = app?._calledShot;
    if (!state || (!state.count && !shot?.value)) return null;
    return JSON.parse(JSON.stringify({ count: state.count, held: state.held, pay: state.pay, shot: shot?.value ? shot : null }));
  }

  /** On the receiving side of a sent pool. */
  static receive(app, sent) {
    if (!sent || typeof sent !== "object") return;
    app._aim = { count: Math.min(3, nat(sent.count)), held: nat(sent.held), pay: sent.pay !== false, sent: true };
    if (sent.shot?.value && Array.isArray(sent.shot.choices)) app._calledShot = sent.shot;
  }

  /** Once the roll is made: take the maneuvers, charge the strain, and say so. */
  static async afterRoll(app, message) {
    const state = app?._aim;
    const actor = this.payer(app);
    if (!state?.count || !actor) return;
    const taken = await applyToTargetActor(actor, { type: "take-maneuvers", count: state.count, ...this._terms(state) });
    if (!taken) return;
    const wounds = strainTrack(actor, true) === "wounds";
    const text = state.strain ? t(wounds ? "PaidWounds" : "Paid", { name: actor.name, times: t(`Done.${TIMES[state.count]}`), count: state.strain }) : t("Aimed", { name: actor.name, times: t(`Done.${TIMES[state.count]}`) });
    const data = {
      speaker: message?.speaker ?? ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-crosshairs"></i> ${escapeHTML(text)}</div></div>`,
    };
    const whisper = (message?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = whisper;
    await ChatMessage.create(data);
  }
}
