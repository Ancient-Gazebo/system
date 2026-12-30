/**
 * Caretaker (homebrew talent, Talent Automation): "After you have healed a specific character this
 * encounter, you may attempt to heal that character again repeatedly, though you may only restore
 * strain via advantage. In addition, if successful, that character may reroll two positive dice on
 * their next check. This may only be used on a character once per encounter if out of combat."
 *
 * Rulings (the table's, 5.0.12):
 *   - "Healed" is a wound treatment that healed at least one wound or strain, whoever made it (6.0.39; it had to be the
 *     character with the talent before). Medicine records who healed a patient, per encounter, in
 *     `flags.starwarsffg.recovery.healedBy` (`{encounter, healers}`, written by gm-bridge's "medicine"
 *     op with the healing; a healer is keyed by actor id, a token's own actor by uuid).
 *   - A repeat is an ordinary wound treatment at the usual difficulty that heals no wounds: advantage
 *     heals strain, and Physician's extra strain still applies on a success; Surgeon does not.
 *   - Out of combat (no running combat with the patient or the healer in it) one repeat per patient per
 *     encounter, recorded in `flags.starwarsffg.recovery.caretaker`. In combat there is no limit.
 *   - A repeat with a net success puts the Caretaker status on the patient: a "once" marker (tool
 *     `caretaker-reroll`, no changes) that the patient's next check uses up like the other one-time
 *     statuses. Several successes before that check still give one reroll of two dice.
 *   - The roll builder stamps that check's card with `flags.starwarsffg.caretaker`; the card shows a
 *     Reroll Two Dice button (one capture-phase listener, as for the other card buttons). The roller
 *     picks up to two of the Ability, Proficiency and Boost dice; only those are rolled again, the rest
 *     of the check (its other dice, the symbols added to it) is kept. The result is posted as a new card
 *     marked as a Talent Reroll, and the old card is marked replaced (helpers/talent-rerolls.js).
 */
import TalentAutomation from "./talent-automation.js";
import TalentRerolls from "./talent-rerolls.js";
import { rerollFlags } from "../dice/reroll.js";
import SpendResults from "./spend-results.js";
import EncounterRecovery from "./encounter-recovery.js";
import { activeCombat } from "./combat-turns.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";
import { hasAbility } from "./unique-abilities.js";
import CheckOutcome from "../dice/check-outcome.js";

const TALENT = "Caretaker";
/** The marker the patient carries until their next check. */
const STATUS_KEY = "caretaker-reroll";
/** Message flag on the check that used it up. */
const FLAG = "caretaker";
const BUTTON = ".ffg-caretaker-reroll";
const REROLL_COUNT = 2;
/** The positive dice, by term class, and their face tables. */
const POSITIVE = { AbilityDie: "ABILITY_RESULTS", ProficiencyDie: "PROFICIENCY_RESULTS", BoostDie: "BOOST_RESULTS" };
const TABLES = {
  ...POSITIVE,
  ChallengeDie: "CHALLENGE_RESULTS",
  DifficultyDie: "DIFFICULTY_RESULTS",
  SetbackDie: "SETBACK_RESULTS",
  ForceDie: "FORCE_RESULTS",
};
const SYMBOLS = ["success", "failure", "advantage", "threat", "triumph", "despair", "light", "dark"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.Caretaker.${key}`, data) : game.i18n.localize(`SWFFG.Caretaker.${key}`));
const n = (value) => Number(value) || 0;

export default class Caretaker {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static get talent() {
    return TALENT;
  }

  /** @returns {?string} how a healer is recorded on a patient */
  static healerKey(actor) {
    if (!actor) return null;
    return actor.isToken ? actor.uuid : actor.id;
  }

  /**
   * @returns {boolean} whether the actor has it: as a talent, or as an ability item (P.N.C.A.'s PNCA
   *   Model species gives it as an ability)
   */
  static has(actor) {
    return hasAbility(actor, TALENT);
  }

  /** @returns {string[]} the healers who healed the patient this encounter */
  static healedBy(patient) {
    const record = patient?.flags?.starwarsffg?.recovery?.healedBy;
    if (!record || Number(record.encounter) !== EncounterRecovery.current) return [];
    return Array.isArray(record.healers) ? record.healers : [];
  }

  /** @returns {boolean} whether a running combat has the patient or the healer in it */
  static inCombat(...actors) {
    const combat = activeCombat();
    if (!combat) return false;
    const same = (a, b) => !!a && !!b && (a.uuid === b.uuid || (!a.isToken && !b.isToken && a.id === b.id));
    return combat.combatants.some((combatant) => actors.some((actor) => same(combatant.actor, actor)));
  }

  /** @returns {boolean} whether the patient has had its out-of-combat repeat this encounter */
  static usedOutOfCombat(patient) {
    const recorded = patient?.flags?.starwarsffg?.recovery?.[FLAG];
    return recorded !== undefined && recorded !== null && Number(recorded) === EncounterRecovery.current;
  }

  /**
   * Whether a wound treatment of a patient who has had one this encounter is a Caretaker repeat.
   * @param {Actor} healer
   * @param {Actor} patient
   * @returns {{ok: boolean, outOfCombat?: boolean, reason?: string}} `reason` is a note for the
   *   dialog when the talent would apply but cannot ("UsedOutOfCombat", "NotHealed")
   */
  static repeat(healer, patient) {
    if (!this.enabled || !healer || !patient || !this.has(healer)) return { ok: false };
    if (!EncounterRecovery.used(patient, "medicine")) return { ok: false };
    if (!this.healedBy(patient).length) return { ok: false, reason: "NotHealed" };
    const outOfCombat = !this.inCombat(patient, healer);
    if (outOfCombat && this.usedOutOfCombat(patient)) return { ok: false, reason: "UsedOutOfCombat" };
    return { ok: true, outOfCombat };
  }

  /** What a repeat is, or why there is none, for the dialog and the chat. @returns {string} "" when there is nothing to say */
  static note(care, name) {
    const key = care?.ok ? (care.outOfCombat ? "OutOfCombat" : "InCombat") : { UsedOutOfCombat: "Used", NotHealed: "NotHealed" }[care?.reason];
    return key ? t(`Note.${key}`, { name }) : "";
  }

  /** Give the patient the reroll for their next check (a successful repeat). */
  static async grant(healer, patient) {
    return applyToTargetActor(patient, {
      type: "status",
      status: {
        key: STATUS_KEY,
        name: t("StatusName"),
        img: "icons/svg/regen.svg",
        flags: { duration: "once", [FLAG]: { healer: healer?.token?.name ?? healer?.name ?? "" } },
      },
    });
  }

  /* -------------------------------------------- */
  /*  The patient's next check                    */
  /* -------------------------------------------- */

  /**
   * Read before the roll builder uses up the roller's one-time statuses: the flag for the card when the
   * roller has the Caretaker marker.
   * @param {?Actor} roller
   * @returns {object} `flags.starwarsffg` keys, empty when there is none
   */
  static messageFlags(roller) {
    const effect = roller?.effects?.find?.((candidate) => candidate.flags?.starwarsffg?.tool === STATUS_KEY);
    if (!effect) return {};
    return { [FLAG]: { healer: effect.flags.starwarsffg[FLAG]?.healer ?? "" } };
  }

  /** @returns {?string} why the card's dice cannot be rerolled now */
  static _problem(message) {
    if (!message?.flags?.starwarsffg?.[FLAG]) return "NoReroll";
    const other = TalentRerolls._problem(message);
    if (other) return other === "Replaced" ? "Replaced" : "NoReroll";
    if (!this._positiveDice(message).length) return "NoDice";
    return null;
  }

  /** @returns {boolean} whether the user may take the card's reroll: the GM, its author, the roller's owner */
  static _mayUse(message, user = game.user) {
    if (user.isGM) return true;
    const authorId = message.author?.id ?? message.user?.id ?? message.user;
    if (authorId === user.id) return true;
    return Boolean(SpendResults.rollerActor(message)?.testUserPermission?.(user, "OWNER"));
  }

  /** The stored FFG roll's JSON and its index among the message's rolls. */
  static _stored(message) {
    const rolls = (message?._source?.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    for (let index = 0; index < rolls.length; index++) {
      let data;
      try {
        data = JSON.parse(rolls[index]);
      } catch (err) {
        continue;
      }
      if (data?.hasFFG && data.ffg && Array.isArray(data.terms)) return { data, index, rolls };
    }
    return null;
  }

  /** @returns {{term: number, result: number, table: string, face: object}[]} the card's positive dice */
  static _positiveDice(message) {
    const stored = this._stored(message);
    if (!stored) return [];
    const out = [];
    stored.data.terms.forEach((term, termIndex) => {
      const table = POSITIVE[term?.class];
      if (!table) return;
      (term.results ?? []).forEach((result, resultIndex) => {
        if (result?.active === false || result?.discarded) return;
        const face = CONFIG.FFG[table]?.[result.result];
        if (face) out.push({ term: termIndex, result: resultIndex, table, face });
      });
    });
    return out;
  }

  /* -------------------------------------------- */
  /*  Rerolling                                   */
  /* -------------------------------------------- */

  /** Ask which dice, then reroll them. */
  static async prompt(message) {
    const problem = this._problem(message);
    if (problem) return ui.notifications.warn(t(`Errors.${problem}`));
    if (!this._mayUse(message)) return;
    const dice = this._positiveDice(message);
    const names = { ABILITY_RESULTS: "Ability", PROFICIENCY_RESULTS: "Proficiency", BOOST_RESULTS: "Boost" };
    const rows = dice
      .map((die, index) => {
        const label = `${game.i18n.localize(`SWFFG.Dice${names[die.table]}`)}: ${game.i18n.localize(die.face.label)}`;
        return `<label style="display:flex;align-items:center;gap:6px;margin:2px 0;">
          <input type="checkbox" name="die" value="${index}" ${dice.length <= REROLL_COUNT ? "checked" : ""} />
          <img src="${escapeHTML(die.face.image)}" alt="" style="width:24px;height:24px;border:none;" />
          <span>${escapeHTML(label)}</span>
        </label>`;
      })
      .join("");
    const chosen = await DialogV2.wait({
      window: { title: t("Title"), icon: "fa-solid fa-hand-holding-medical" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 360 },
      content: `<p class="notes">${escapeHTML(t("Ask", { count: REROLL_COUNT }))}</p><div class="ffg-caretaker-dice">${rows}</div>`,
      render: (_event, dialog) => {
        const root = dialog?.element;
        const boxes = [...(root?.querySelectorAll?.("input[name='die']") ?? [])];
        const sync = () => {
          const count = boxes.filter((box) => box.checked).length;
          for (const box of boxes) box.disabled = !box.checked && count >= REROLL_COUNT;
          const ok = root?.querySelector?.("button[data-action='reroll']");
          if (ok) ok.disabled = count === 0;
        };
        for (const box of boxes) box.addEventListener("change", sync);
        sync();
      },
      buttons: [
        {
          action: "reroll",
          icon: "fa-solid fa-rotate",
          label: t("Confirm"),
          default: true,
          callback: (_event, button) => ({ picks: [...button.form.querySelectorAll("input[name='die']:checked")].map((box) => Number(box.value)) }),
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel") },
      ],
      rejectClose: false,
    });
    const picks = (chosen && typeof chosen === "object" ? chosen.picks : [])
      .map((index) => dice[index])
      .filter(Boolean)
      .slice(0, REROLL_COUNT);
    if (!picks.length) return;
    try {
      await this.reroll(message, picks);
    } catch (err) {
      console.error("Star Wars FFG | Caretaker reroll failed", err);
      ui.notifications.error(t("Errors.Failed"));
    }
  }

  /**
   * Roll the chosen dice again and post the check as a new card.
   * @param {ChatMessage} message
   * @param {{term: number, result: number}[]} picks
   */
  static async reroll(message, picks) {
    const problem = this._problem(message);
    if (problem) return ui.notifications.warn(t(`Errors.${problem}`));
    const stored = this._stored(message);
    const data = foundry.utils.deepClone(stored.data);

    const changes = [];
    const dieNames = { AbilityDie: "SWFFG.DiceAbility", ProficiencyDie: "SWFFG.DiceProficiency", BoostDie: "SWFFG.DiceBoost" };
    for (const pick of picks) {
      const termData = data.terms[pick.term];
      const cls = game.ffg.diceterms.find((candidate) => candidate.name === termData?.class);
      const old = termData?.results?.[pick.result];
      if (!cls || !old) continue;
      const fresh = new cls({ number: 1 });
      await fresh.evaluate();
      const rolled = fresh.results[0];
      const table = CONFIG.FFG[TABLES[termData.class]];
      // "Ability: 1 success, 1 advantage → blank" (a face label can hold a comma itself)
      changes.push(
        t("Change", {
          die: game.i18n.localize(dieNames[termData.class] ?? termData.class),
          before: game.i18n.localize(table?.[old.result]?.label ?? ""),
          after: game.i18n.localize(table?.[rolled.result]?.label ?? ""),
        })
      );
      termData.results[pick.result] = { ...old, result: rolled.result, active: true, ffg: rolled.ffg ?? table?.[rolled.result] };
    }
    if (!changes.length) return;
    this._recount(data);

    const created = await this.repost(message, data, TALENT);
    if (!created) return;

    const roller = SpendResults.rollerActor(message);
    const line = t("Done", { name: roller?.name ?? message.speaker?.alias ?? "", changes: changes.join("; ") });
    const card = { speaker: message.speaker, content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-hand-holding-medical"></i> ${escapeHTML(line)}</div></div>` };
    const whisper = (message.whisper ?? []).map((user) => user?.id ?? user).filter(Boolean);
    if (whisper.length) card.whisper = whisper;
    await ChatMessage.create(card);
  }

  /**
   * Post a check again with the dice changed in its stored roll, the old card marked as replaced (also for
   * helpers/signature-dice.js).
   * @param {ChatMessage} message
   * @param {object} data    the changed roll, its totals recounted
   * @param {string} talent  what changed it
   * @returns {Promise<?ChatMessage>}
   */
  static async repost(message, data, talent) {
    const roll = game.ffg.RollFFG.fromData(data);
    const tag = game.i18n.format("SWFFG.TalentRerolls.Tag", { talent });
    // a reroll of a reroll replaces the earlier tag rather than stacking a second one
    const tagStart = game.i18n.format("SWFFG.TalentRerolls.Tag", { talent: "\u0000" }).split("\u0000")[0];
    const escaped = tagStart.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const base = (message.flavor ?? "").replace(new RegExp(`\\s*\\(${escaped}[^)]*\\)`, "g"), "");
    const flavor = base ? `${base} (${tag})` : tag;
    const roller = SpendResults.rollerActor(message);
    const flags = {
      starwarsffg: {
        // marked as a Talent Reroll, so the old card is replaced through talent-rerolls' GM query
        talentReroll: { of: message.id, talent, by: roller?.uuid ?? null, userId: game.user.id },
        // the attack and talent details of the card (dice/reroll.js)
        ...rerollFlags(message),
      },
    };
    const draft = await roll.toMessage({ user: game.user.id, author: game.user.id, speaker: message.speaker, flavor, flags }, { create: false });
    draft.updateSource({ whisper: (message.whisper ?? []).map((user) => user?.id ?? user).filter(Boolean), blind: Boolean(message.blind) });
    const created = await ChatMessage.implementation.create(draft.toObject());
    if (!created) return null;
    await TalentRerolls._markReplaced(message, created);
    await CheckOutcome.replay(message, created);
    return created;
  }

  /**
   * Work the roll's totals out again from its dice and the symbols added to it, as RollFFG does: the
   * added symbols first (a triumph is also a success, a despair a failure), then every die, then
   * successes cancel failures and advantages threats.
   */
  static _recount(data) {
    const totals = Object.fromEntries(SYMBOLS.map((symbol) => [symbol, 0]));
    for (const added of Array.isArray(data.addedResults) ? data.addedResults : []) {
      const key = String(added?.type ?? "").toLowerCase();
      if (!SYMBOLS.includes(key)) continue;
      const value = (added.negative ? -1 : 1) * Math.abs(n(added.value));
      totals[key] += value;
      if (key === "triumph") totals.success += value;
      if (key === "despair") totals.failure += value;
    }
    for (const term of data.terms) {
      const table = CONFIG.FFG[TABLES[term?.class]];
      if (!table) continue;
      const termTotals = Object.fromEntries(SYMBOLS.map((symbol) => [symbol, 0]));
      for (const result of term.results ?? []) {
        if (result?.active === false || result?.discarded) continue;
        const face = table[result.result];
        if (!face) continue;
        for (const symbol of SYMBOLS) termTotals[symbol] += n(face[symbol]);
      }
      if (term.ffg && typeof term.ffg === "object") term.ffg = { ...termTotals };
      for (const symbol of SYMBOLS) totals[symbol] += termTotals[symbol];
    }
    if (totals.success < totals.failure) {
      totals.failure -= totals.success;
      totals.success = 0;
    } else {
      totals.success -= totals.failure;
      totals.failure = 0;
    }
    if (totals.advantage < totals.threat) {
      totals.threat -= totals.advantage;
      totals.advantage = 0;
    } else {
      totals.advantage -= totals.threat;
      totals.threat = 0;
    }
    data.ffg = totals;
  }

  /* -------------------------------------------- */
  /*  Chat                                        */
  /* -------------------------------------------- */

  /** The card's Reroll Two Dice strip. Called from the system's chat render hook. */
  static bindChatMessage(message, html) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    if (!flag || message.isContentVisible === false || !this.enabled) return;
    const content = (html?.[0] ?? html)?.querySelector?.(".message-content");
    if (!content || content.querySelector(".ffg-caretaker-strip")) return;
    if (this._problem(message) || !this._mayUse(message)) return;
    const strip = document.createElement("div");
    strip.className = "ffg-destiny-reroll-strip ffg-caretaker-strip";
    strip.innerHTML = `<i class="fa-solid fa-hand-holding-medical"></i>
      <span>${escapeHTML(t("Strip", { healer: flag.healer || "?", count: REROLL_COUNT }))}</span>
      <button type="button" class="ffg-caretaker-reroll" style="flex:0 0 auto;width:auto;line-height:1.4;margin-left:auto;">${escapeHTML(t("Button"))}</button>`;
    content.append(strip);
  }

  /** The button's page-wide listener. Call at ready. */
  static register() {
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(BUTTON) : null;
      if (!button) return;
      const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      button.disabled = true;
      this.prompt(message).finally(() => {
        button.disabled = false;
      });
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
