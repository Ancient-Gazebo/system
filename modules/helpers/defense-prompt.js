/**
 * Dodge prompts (their own toggle, enableDodgePrompts, under Talent Automation).
 *
 * Dodge, Coordination Dodge and Unnatural Reflexes are used "when targeted by a combat check", so once for every
 * attack. When an attacker presses Roll, whoever plays a target that has one of them is asked first, and the roll
 * waits for the answer:
 *
 *   attacker's client   {@link DefensePrompt.before}: works out whom to ask, waits (the roll dialog shows it, with a
 *                       Roll Now button), lays the answer over the dialog's pool and lets the roll go on
 *   target's client     {@link DefensePrompt._answer}: one dialog for all of that user's targets, which charges the
 *                       strain and Destiny Points there and returns the upgrades and failures
 *
 * Asked: a connected player who owns the target (the one whose character it is, first), else the active GM. Nobody
 * pays for an attack that is not rolled: Roll Now, the time running out and closing the roll dialog all take the
 * question off the other screen.
 *
 * Declaring a Dodge ahead of time with the Character Pilot still works; a target that has is not asked again. A Dodge
 * made here joins the roll dialog's `talentCombat.dodges`, so Tactical Dodge follows from a miss as before.
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentCombat, { MARK, chargeStrain, marker, payDestiny, postLines, skillKind, stampUse, targetsOf } from "./talent-combat.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import { rankOf } from "./talent-tactics.js";
import { RMARK } from "./talent-reactions.js";
import { incapacitated } from "./pc-forms.js";
import { attackUpgradesAgainst, strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";

const { DialogV2 } = foundry.applications.api;

const QUERY = "starwarsffg.dodgePrompt";
const SOCKET = "system.starwarsffg";
const CANCEL_EVENT = "ffgDodgeCancel";
/** How long an attack waits for an answer. */
const WAIT_MS = 60000;
const REFLEXES = "Unnatural Reflexes";

const t = (key, data) => (data ? game.i18n.format(`SWFFG.DodgePrompt.${key}`, data) : game.i18n.localize(`SWFFG.DodgePrompt.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);

export default class DefensePrompt {
  static get enabled() {
    return TalentAutomation.enabled && game.settings.get("starwarsffg", "enableDodgePrompts");
  }

  /** Questions on this client's screen: id -> the dialog. */
  static _open = new Map();
  /** Questions called off before they were answered. */
  static _cancelled = new Set();
  /** Actor uuid -> the encounter this user does not want to be asked about it in. */
  static _muted = new Map();

  /* -------------------------------------------- */
  /*  What a target can do                        */
  /* -------------------------------------------- */

  /**
   * The defences a target may use against an attack now.
   * @param {?Actor} actor
   * @returns {?{dodge: number, coordination: number, reflexes: number}} null when it has none
   */
  static defences(actor) {
    if (!actor || !["character", "nemesis", "rival", "minion"].includes(actor.type) || incapacitated(actor)) return null;
    const destiny = !DestinySession.emptyReason(DestinySession.side(actor));
    const dodge = marker(actor, MARK.dodge) || !strainTrack(actor, true) ? 0 : nat(talentRanks(actor, "Dodge"));
    const coordination = destiny && talentRanks(actor, "Coordination Dodge") > 0 && !marker(actor, MARK.coordinationDodge) ? nat(TalentCombat._skillRank(actor, "Coordination")) : 0;
    const usedReflexes = TalentUses.enabled && TalentUses.used(actor, "unnatural-reflexes", "round");
    const reflexes = destiny && !usedReflexes && talentRanks(actor, REFLEXES) > 0 && !marker(actor, RMARK.unnaturalReflexes) ? nat(rankOf(actor, "Vigilance")) : 0;
    return dodge || coordination || reflexes ? { dodge, coordination, reflexes } : null;
  }

  /** The user who answers for an actor. */
  static responder(actor) {
    const owners = game.users.filter((user) => user.active && !user.isGM && actor.testUserPermission(user, "OWNER"));
    const base = actor.token?.baseActor?.id ?? actor.id;
    return owners.find((user) => user.character?.id === base) ?? owners.find((user) => user.isSelf) ?? owners[0] ?? game.users.activeGM ?? null;
  }

  /* -------------------------------------------- */
  /*  The attacker's side                         */
  /* -------------------------------------------- */

  /**
   * Ask the targets of the attack in a roll dialog, and lay their answers over its pool.
   * @param {RollBuilderFFG} app
   * @returns {Promise<boolean>} false when the dialog was closed while waiting: nothing is rolled
   */
  static async before(app) {
    const item = app.roll.item;
    if (!this.enabled || item?.type !== "weapon") return true;
    const attacker = app.roll.data?.document instanceof Actor ? app.roll.data.document : null;
    const targets = targetsOf(attacker);
    const asked = new Map();
    for (const token of targets) {
      const user = this.defences(token.actor) ? this.responder(token.actor) : null;
      if (!user) continue;
      if (!asked.has(user)) asked.set(user, []);
      asked.get(user).push(token);
    }
    if (!asked.size) return true;

    const kind = skillKind(item.system?.skill?.value ?? item.system?.skill) ?? "other";
    const upgradesAt = (token, extra = 0) => attackUpgradesAgainst(token.actor, kind) + extra;
    // the dialog's pool already has the upgrades of the hardest target to hit (DiceHelpers.getDefenseUpgrades)
    const before = Math.max(0, ...targets.map((token) => upgradesAt(token)));

    const id = foundry.utils.randomID();
    const speaker = app.roll.data?.token?.name ?? attacker?.token?.name ?? attacker?.name ?? game.user.name;
    const answers = Promise.allSettled(
      [...asked].map(([user, tokens]) => {
        const question = { id, attacker: speaker, weapon: item.name ?? "", targets: tokens.map((token) => token.document.uuid) };
        return user.isSelf ? this._answer(question) : user.query(QUERY, question, { timeout: WAIT_MS + 5000 });
      })
    );
    const names = [...asked.values()].flat().map((token) => token.name).join(", ");
    const result = await this._wait(app, answers, t("Waiting", { names }));
    if (!Array.isArray(result)) this._cancel(id, [...asked.keys()]);
    if (result === "closed") return false;
    if (!Array.isArray(result)) return true;

    const used = new Map();
    for (const answer of result) {
      if (answer.status === "rejected") CONFIG.logger?.warn?.("Dodge prompt: no answer", answer.reason);
      for (const entry of Array.isArray(answer.value) ? answer.value : []) used.set(entry.uuid, entry);
    }
    if (!used.size) return true;

    const extraAt = (token) => nat(used.get(token.document.uuid)?.dodge) + nat(used.get(token.document.uuid)?.reflexes);
    const after = Math.max(0, ...targets.map((token) => upgradesAt(token, extraAt(token))));
    const upgrades = Math.max(0, after - before);
    const extras = (app.talentCombat ??= TalentCombat._blankExtras(attacker ?? { uuid: null }, targets));
    const failures = Math.max(0, ...[...used.values()].map((entry) => nat(entry.coordination))) - nat(extras.failure);
    if (upgrades) app.dicePool.upgradeDifficulty(upgrades);
    if (failures > 0) app.dicePool.failure = nat(app.dicePool.failure) + failures;
    for (const token of targets) {
      const count = nat(used.get(token.document.uuid)?.dodge);
      if (count) extras.dodges.push({ actorUuid: token.actor.uuid, name: token.name, count, asked: true });
    }
    return true;
  }

  /**
   * Hold the roll dialog until the answers are in, the time runs out, the attacker rolls anyway or the dialog closes.
   * @returns {Promise<PromiseSettledResult[]|"now"|"closed">}
   */
  static async _wait(app, answers, text) {
    const bar = document.createElement("div");
    bar.className = "ffg-dodge-wait";
    bar.innerHTML = `<i class="fa-solid fa-person-running fa-fade"></i> <span>${escapeHTML(text)}</span> <button type="button">${escapeHTML(t("RollNow"))}</button>`;
    (app.element?.querySelector(".window-content") ?? app.element)?.prepend(bar);
    let timer;
    try {
      return await Promise.race([
        answers,
        new Promise((resolve) => bar.querySelector("button").addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          resolve("now");
        })),
        new Promise((resolve) => (timer = setTimeout(() => resolve("now"), WAIT_MS))),
        app.finished.then(() => "closed"),
      ]);
    } finally {
      clearTimeout(timer);
      bar.remove();
    }
  }

  static _cancel(id, users) {
    if (users.some((user) => user.isSelf)) this._withdraw(id);
    if (users.some((user) => !user.isSelf)) game.socket.emit(SOCKET, { event: CANCEL_EVENT, id });
  }

  static _withdraw(id) {
    this._cancelled.add(id);
    this._open.get(id)?.close();
  }

  /* -------------------------------------------- */
  /*  The target's side                           */
  /* -------------------------------------------- */

  /**
   * Ask this user about the targets it plays, and charge what is used.
   * @param {{id: string, attacker: string, weapon: string, targets: string[]}} question
   * @returns {Promise<{uuid: string, dodge: number, coordination: number, reflexes: number}[]>}
   */
  static async _answer({ id, attacker, weapon, targets }) {
    const encounter = TalentUses.period("encounter");
    const rows = [];
    for (const uuid of targets ?? []) {
      const token = await fromUuid(uuid).catch(() => null);
      const actor = token?.actor;
      if (!actor?.isOwner || this._muted.get(actor.uuid) === encounter) continue;
      const defences = this.defences(actor);
      if (defences) rows.push({ uuid, token, actor, defences });
    }
    if (!rows.length || this._cancelled.has(id)) return [];

    const picked = await this._ask({ id, attacker, weapon, rows });
    if (!picked || this._cancelled.has(id)) return [];
    const out = [];
    for (const [index, row] of rows.entries()) {
      const choice = picked[index];
      if (choice.mute) this._muted.set(row.actor.uuid, encounter);
      if (!choice.dodge && !choice.coordination && !choice.reflexes) continue;
      out.push(await this._use(row, choice));
    }
    return out.filter(Boolean);
  }

  static async _ask({ id, attacker, weapon, rows }) {
    const sections = rows.map(({ token, actor, defences }, index) => {
      const track = actor.system?.stats?.[strainTrack(actor, true)];
      const trackName = game.i18n.localize(strainTrack(actor, true) === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain");
      const parts = [];
      if (defences.dodge) {
        const options = Array.from({ length: defences.dodge + 1 }, (_, count) => `<option value="${count}" ${count === defences.dodge ? "selected" : ""}>${escapeHTML(t(count ? "DodgeOption" : "DodgeNone", { count, track: trackName }))}</option>`);
        parts.push(`<div class="form-group"><label>Dodge</label><select name="dodge-${index}">${options.join("")}</select></div>`);
      }
      if (defences.coordination) parts.push(`<label class="checkbox"><input type="checkbox" name="coordination-${index}" /> ${escapeHTML(t("Coordination", { count: defences.coordination }))}</label>`);
      if (defences.reflexes) parts.push(`<label class="checkbox"><input type="checkbox" name="reflexes-${index}" /> ${escapeHTML(t("Reflexes", { count: defences.reflexes }))}</label>`);
      return `<fieldset class="ffg-dodge-target"><legend>${escapeHTML(token.name)}${track ? ` (${escapeHTML(trackName)} ${nat(track.value)} / ${nat(track.max)})` : ""}</legend>${parts.join("")}
        <label class="checkbox notes"><input type="checkbox" name="mute-${index}" /> ${escapeHTML(t("Mute"))}</label></fieldset>`;
    });
    const read = (button, use) => rows.map((_row, index) => {
      const field = (name) => button.form.elements[`${name}-${index}`];
      return {
        dodge: use ? nat(field("dodge")?.value) : 0,
        coordination: use && Boolean(field("coordination")?.checked),
        reflexes: use && Boolean(field("reflexes")?.checked),
        mute: Boolean(field("mute")?.checked),
      };
    });
    foundry.audio.AudioHelper.play({ src: CONFIG.sounds.notification, volume: 0.6 }, false);
    const timer = setTimeout(() => this._open.get(id)?.close(), WAIT_MS);
    try {
      const answer = await DialogV2.wait({
        window: { title: t("Title"), icon: "fa-solid fa-person-running" },
        classes: ["dialog", "starwarsffg", "ffg-dodge-prompt"],
        position: { width: 420 },
        content: `<p>${escapeHTML(t(weapon ? "AttackWith" : "Attack", { attacker, weapon, targets: rows.map((row) => row.token.name).join(", ") }))}</p>${sections.join("")}`,
        buttons: [
          { action: "use", icon: "fa-solid fa-person-running", label: t("Use"), default: true, callback: (_event, button) => read(button, true) },
          { action: "skip", icon: "fa-solid fa-xmark", label: t("Skip"), callback: (_event, button) => read(button, false) },
        ],
        render: (_event, dialog) => {
          this._open.set(id, dialog);
          // called off while the window was being drawn
          if (this._cancelled.has(id)) dialog.close();
        },
        rejectClose: false,
      });
      return Array.isArray(answer) ? answer : null;
    } finally {
      clearTimeout(timer);
      this._open.delete(id);
    }
  }

  /** Charge one target's choices; what could not be paid for is not used. */
  static async _use({ uuid, actor, token, defences }, choice) {
    const result = { uuid, dodge: 0, coordination: 0, reflexes: 0 };
    const lines = [];
    const destiny = async () => {
      try {
        const paid = await payDestiny(actor);
        return DestinySession.spentText(paid.side, paid.pool);
      } catch (err) {
        ui.notifications.warn(err?.message ?? String(err));
        return null;
      }
    };
    if (choice.dodge) {
      result.dodge = Math.min(choice.dodge, defences.dodge);
      const track = await chargeStrain(actor, result.dodge);
      lines.push(t("Done.Dodge", { name: token.name, count: result.dodge, track: game.i18n.localize(track === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain") }));
    }
    if (choice.coordination) {
      const spent = await destiny();
      if (spent) {
        result.coordination = defences.coordination;
        lines.push(t("Done.Coordination", { name: token.name, count: result.coordination }), spent);
      }
    }
    if (choice.reflexes) {
      const spent = await destiny();
      if (spent) {
        result.reflexes = defences.reflexes;
        await stampUse(actor, REFLEXES, "round");
        lines.push(t("Done.Reflexes", { name: token.name, count: result.reflexes }), spent);
      }
    }
    if (lines.length) await postLines(lines, { speaker: ChatMessage.getSpeaker({ token }), icon: "fa-solid fa-person-running" });
    return result;
  }

  /** Call once, at ready. */
  static register() {
    if (CONFIG.queries) CONFIG.queries[QUERY] = (question) => this._answer(question ?? {});
    game.socket.on(SOCKET, (data) => {
      if (data?.event === CANCEL_EVENT && data.id) this._withdraw(data.id);
    });
  }
}
