/**
 * Dodge prompts (their own toggle, enableDodgePrompts, under Talent Automation).
 *
 * Some talents are used "when targeted by a combat check", so once for every attack. When an attacker presses Roll,
 * whoever plays a target that has one of them is asked first, and the roll waits for the answer:
 *
 *   Dodge                 strain up to ranks: the difficulty upgraded as often
 *   Coordination Dodge    a Destiny Point: failures equal to Coordination ranks
 *   Unnatural Reflexes    once per round, attacker within long range, a Destiny Point: upgraded per Vigilance rank
 *   Baleful Gaze          attacker within medium range, a Destiny Point: upgraded per Coercion rank
 *   Strong Roots          once per round, melee attacks, strain up to Athletics ranks: as many setback dice
 *   Fade Away             once per encounter, a Destiny Point: setback dice equal to Stealth ranks, and a miss means
 *                         no attacks at the character until its next turn (TalentReactions.afterRoll)
 *   Test of Mettle        once per encounter, a Destiny Point: the attack succeeds with at least one success
 *   Bladeslinger (Improved)  once per encounter, melee attacks, a Destiny Point: opposed by Ranged (Light); a miss lets the
 *                         character disarm and hit the attacker (helpers/talent-swashbuckler.js)
 *   Congenial             a Charm or Negotiation check at the character, not an attack: strain up to ranks, the difficulty
 *                         upgraded as often (helpers/talent-misc.js)
 *   Personal Body Guard   asked of an ally within short range of the target, once per encounter: Body Guard on it
 *
 *   attacker's client   {@link DefensePrompt.before}: works out whom to ask, waits (the roll dialog shows it, with a
 *                       Roll Now button), lays the answer over the dialog's pool and lets the roll go on
 *   target's client     {@link DefensePrompt._answer}: one dialog for all of that user's targets and guards, which
 *                       charges the strain and Destiny Points there and returns what the attack gets
 *
 * Asked: a connected player who owns the target (the one whose character it is, first), else the active GM. Nobody
 * pays for an attack that is not rolled: Roll Now, the time running out and closing the roll dialog all take the
 * question off the other screen.
 *
 * Declaring one ahead of time with the Character Pilot still works; a target that has is not asked about it again. A Dodge
 * made here joins the roll dialog's `talentCombat.dodges`, so Tactical Dodge follows from a miss as before.
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentCombat, { MARK, chargeStrain, marker, payDestiny, postLines, skillKind, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import RangeBands from "./range-bands.js";
import { mark, rankOf } from "./talent-tactics.js";
import { RMARK } from "./talent-reactions.js";
import { MMARK } from "./talent-mystic.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentMisc from "./talent-misc.js";
import { baseSkillOf } from "./talent-options.js";
import PcAbilities from "./pc-abilities.js";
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
const GAZE = "Baleful Gaze";
const ROOTS = "Strong Roots";
const FADE = "Fade Away";
const METTLE = "Test of Mettle";
const GUARD = "Personal Body Guard";
const SLINGER = "Bladeslinger (Improved)";
const PEOPLE = ["character", "nemesis", "rival", "minion"];
const BANDS = ["engaged", "short", "medium", "long", "extreme", "beyond"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.DodgePrompt.${key}`, data) : game.i18n.localize(`SWFFG.DodgePrompt.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
/** Whether the attacker is close enough; a distance nobody can measure is left to the table. */
const within = (band, reach) => !band || BANDS.indexOf(band) <= BANDS.indexOf(reach);
const used = (actor, talent, period) => TalentUses.enabled && TalentUses.used(actor, slug(talent), period);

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
   * @param {{kind?: ?string, band?: ?string}} [attack]  ranged / melee / other, or social for a check that is no attack, and how far away the attacker is
   * @returns {?object} dodge, roots: the most strain; the others: what they add. null when it has none
   */
  static defences(actor, { kind = null, band = null } = {}) {
    if (!PEOPLE.includes(actor?.type) || incapacitated(actor)) return null;
    if (kind === "social") {
      const congenial = strainTrack(actor, true) ? nat(TalentMisc.congenialRanks(actor)) : 0;
      return congenial ? { congenial } : null;
    }
    const has = (talent) => talentRanks(actor, talent) > 0;
    const destiny = !DestinySession.emptyReason(DestinySession.side(actor));
    const strain = Boolean(strainTrack(actor, true));
    const out = {
      dodge: strain && !marker(actor, MARK.dodge) ? nat(talentRanks(actor, "Dodge")) : 0,
      roots: strain && kind === "melee" && has(ROOTS) && !used(actor, ROOTS, "round") && !marker(actor, MMARK.strongRoots) ? nat(rankOf(actor, "Athletics")) : 0,
      coordination: destiny && has("Coordination Dodge") && !marker(actor, MARK.coordinationDodge) ? nat(TalentCombat._skillRank(actor, "Coordination")) : 0,
      reflexes: destiny && has(REFLEXES) && within(band, "long") && !used(actor, REFLEXES, "round") && !marker(actor, RMARK.unnaturalReflexes) ? nat(rankOf(actor, "Vigilance")) : 0,
      gaze: destiny && has(GAZE) && within(band, "medium") ? nat(rankOf(actor, "Coercion")) : 0,
      fade: destiny && has(FADE) && !used(actor, FADE, "encounter") ? nat(rankOf(actor, "Stealth")) : 0,
      mettle: destiny && has(METTLE) && !used(actor, METTLE, "encounter") && !marker(actor, RMARK.testOfMettle) ? 1 : 0,
      sling: destiny && kind === "melee" && TalentSwashbuckler.opposition(actor) ? 1 : 0,
    };
    return Object.values(out).some(Boolean) ? out : null;
  }

  /** How many times a character may upgrade an attack with Personal Body Guard now. */
  static guardRanks(actor) {
    if (!PEOPLE.includes(actor?.type) || incapacitated(actor) || !strainTrack(actor, true)) return 0;
    if (talentRanks(actor, GUARD) <= 0 || used(actor, GUARD, "encounter")) return 0;
    return nat(PcAbilities.bodyGuardRanks(actor));
  }

  /** The allies that may still step in front of a target nobody guards yet. */
  static guardsOf(token, attacker) {
    if (!PEOPLE.includes(token.actor?.type) || marker(token.actor, MARK.bodyGuard)) return [];
    return tokensNear(token, { side: "ally", band: "short" }).filter((ally) => ally.actor.uuid !== token.actor.uuid && ally.actor.uuid !== attacker?.uuid && this.guardRanks(ally.actor) > 0);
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
    if (!this.enabled) return true;
    const attacker = app.roll.data?.document instanceof Actor ? app.roll.data.document : null;
    const social = item?.type !== "weapon";
    const skill = social ? app._profileSelection?.skill || baseSkillOf(app, attacker) : null;
    if (social && !TalentMisc.congenialAnswers(skill)) return true;
    const targets = targetsOf(attacker);
    const kind = social ? "social" : skillKind(item.system?.skill?.value ?? item.system?.skill) ?? "other";
    const own = tokenOf(attacker);
    const asked = new Map();
    const ask = (user, list, entry) => {
      if (!user) return;
      if (!asked.has(user)) asked.set(user, { targets: [], guards: [], names: new Set() });
      asked.get(user)[list].push(entry.data);
      asked.get(user).names.add(entry.name);
    };
    for (const token of targets) {
      const band = own ? RangeBands.measure(own, token)?.band ?? null : null;
      if (this.defences(token.actor, { kind, band })) ask(this.responder(token.actor), "targets", { name: token.name, data: { uuid: token.document.uuid, band } });
      if (!social) for (const guard of this.guardsOf(token, attacker)) ask(this.responder(guard.actor), "guards", { name: guard.name, data: { uuid: guard.document.uuid, ally: token.document.uuid } });
    }
    if (!asked.size) return true;

    // read now: a guard's answer puts its marker on the target before the answers are added up
    const upgrades = new Map(targets.map((token) => [token, social ? 0 : attackUpgradesAgainst(token.actor, kind)]));
    // the dialog's pool already has the upgrades of the hardest target to hit (DiceHelpers.getDefenseUpgrades)
    const before = Math.max(0, ...upgrades.values());

    const id = foundry.utils.randomID();
    const speaker = app.roll.data?.token?.name ?? attacker?.token?.name ?? attacker?.name ?? game.user.name;
    const answers = Promise.allSettled(
      [...asked].map(([user, entry]) => {
        const question = { id, attacker: speaker, weapon: social ? game.i18n.localize(attacker?.system?.skills?.[skill]?.label ?? skill) : item.name ?? "", kind, targets: entry.targets, guards: entry.guards };
        return user.isSelf ? this._answer(question) : user.query(QUERY, question, { timeout: WAIT_MS + 5000 });
      })
    );
    const names = [...new Set([...asked.values()].flatMap((entry) => [...entry.names]))].join(", ");
    const result = await this._wait(app, answers, t(social ? "WaitingSocial" : "Waiting", { names }));
    if (!Array.isArray(result)) this._cancel(id, [...asked.keys()]);
    if (result === "closed") return false;
    if (!Array.isArray(result)) return true;

    if (!result.some((answer) => answer.status === "rejected" || answer.value?.length)) return true;
    const answered = new Map(targets.map((token) => [token.document.uuid, { upgrades: 0, setback: 0, failures: 0, guard: 0 }]));
    const extras = (app.talentCombat ??= TalentCombat._blankExtras(attacker ?? { uuid: null }, targets));
    let opposed = null;
    for (const answer of result) {
      if (answer.status === "rejected") CONFIG.logger?.warn?.("Dodge prompt: no answer", answer.reason);
      for (const entry of Array.isArray(answer.value) ? answer.value : []) {
        const sum = answered.get(entry.uuid);
        const token = targets.find((target) => target.document.uuid === entry.uuid);
        if (!sum) continue;
        sum.guard = Math.max(sum.guard, nat(entry.guard));
        sum.upgrades += nat(entry.dodge) + nat(entry.reflexes) + nat(entry.gaze) + nat(entry.congenial);
        sum.setback += nat(entry.roots) + nat(entry.fade);
        sum.failures += nat(entry.coordination);
        const who = { actorUuid: token.actor.uuid, name: token.name };
        if (nat(entry.dodge)) (extras.dodges ??= []).push({ ...who, count: nat(entry.dodge), asked: true });
        if (nat(entry.roots) && talentRanks(token.actor, "Strong Roots (Improved)") > 0) (extras.roots ??= []).push(who);
        if (nat(entry.fade)) (extras.fadeAway ??= []).push(who);
        if (entry.mettle) extras.testOfMettle ??= who;
        if (entry.sling?.dice) {
          (extras.bladeslinger ??= []).push({ ...who, tokenUuid: entry.uuid });
          // several opposing it: the hardest of them
          if (!opposed || entry.sling.dice > opposed.dice || (entry.sling.dice === opposed.dice && entry.sling.upgrades > opposed.upgrades)) opposed = entry.sling;
        }
      }
    }

    // one pool for every target, so the worst of each counts, as with their defence
    const after = Math.max(0, ...targets.map((token) => upgrades.get(token) + answered.get(token.document.uuid).upgrades + answered.get(token.document.uuid).guard));
    const setback = Math.max(0, ...[...answered.values()].map((entry) => entry.setback));
    const failures = Math.max(0, ...[...answered.values()].map((entry) => entry.failures)) - nat(extras.failure);
    if (opposed) TalentSwashbuckler.oppose(app.dicePool, { dice: nat(opposed.dice), upgrades: nat(opposed.upgrades) });
    if (after > before) app.dicePool.upgradeDifficulty(after - before);
    if (setback) app.dicePool.setback = nat(app.dicePool.setback) + setback;
    if (failures > 0) app.dicePool.failure = nat(app.dicePool.failure) + failures;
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
   * Ask this user about the targets and guards it plays, and charge what is used.
   * @param {{id: string, attacker: string, weapon: string, kind: string, targets: {uuid: string, band: ?string}[], guards: {uuid: string, ally: string}[]}} question
   * @returns {Promise<object[]>}  per target `{uuid, dodge, congenial, roots, coordination, reflexes, gaze, fade, mettle, sling}`, per guard `{uuid, guard}` with the target's uuid
   */
  static async _answer({ id, attacker, weapon, kind, targets, guards }) {
    const encounter = TalentUses.period("encounter");
    const rows = [];
    for (const { uuid, band } of targets ?? []) {
      const token = await fromUuid(uuid).catch(() => null);
      const actor = token?.actor;
      if (!actor?.isOwner || this._muted.get(actor.uuid) === encounter) continue;
      const defences = this.defences(actor, { kind, band });
      if (defences) rows.push({ uuid, token, actor, defences, muteKey: actor.uuid });
    }
    for (const { uuid, ally: allyUuid } of guards ?? []) {
      const token = await fromUuid(uuid).catch(() => null);
      const ally = await fromUuid(allyUuid).catch(() => null);
      const actor = token?.actor;
      const muteKey = `${actor?.uuid}:guard`;
      if (!actor?.isOwner || !ally?.actor || this._muted.get(muteKey) === encounter) continue;
      const guard = this.guardRanks(actor);
      if (guard) rows.push({ uuid: allyUuid, token, actor, ally, defences: { guard }, muteKey });
    }
    if (!rows.length || this._cancelled.has(id)) return [];

    const names = [...new Set((targets ?? []).map((entry) => entry.uuid).concat((guards ?? []).map((entry) => entry.ally)))].map((uuid) => fromUuidSync(uuid, { strict: false })?.name).filter(Boolean).join(", ");
    const picked = await this._ask({ id, attacker, weapon, names, rows, social: kind === "social" });
    if (!picked || this._cancelled.has(id)) return [];
    const out = [];
    const guarding = new Set();
    for (const [index, row] of rows.entries()) {
      const choice = picked[index];
      if (choice.mute) this._muted.set(row.muteKey, encounter);
      if (row.ally) {
        // once per encounter: one of the targets
        if (!choice.guard || guarding.has(row.actor.uuid)) continue;
        guarding.add(row.actor.uuid);
        out.push(await this._guard(row, choice.guard));
      } else if (Object.keys(row.defences).some((key) => choice[key])) out.push(await this._use(row, choice));
    }
    return out.filter(Boolean);
  }

  static async _ask({ id, attacker, weapon, names, rows, social = false }) {
    const sections = rows.map(({ token, actor, ally, defences }, index) => {
      const track = actor.system?.stats?.[strainTrack(actor, true)];
      const trackName = game.i18n.localize(strainTrack(actor, true) === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain");
      const parts = [];
      // the whole of the first strain talent is offered ready to use, when it is all the window asks about
      const select = (key, label, option, none, initial) => {
        const max = defences[key];
        if (!max) return;
        const options = Array.from({ length: max + 1 }, (_, count) => `<option value="${count}" ${count === initial ? "selected" : ""}>${escapeHTML(t(count ? option : none, { count, track: trackName }))}</option>`);
        parts.push(`<div class="form-group"><label>${escapeHTML(label)}</label><select name="${key}-${index}">${options.join("")}</select></div>`);
      };
      const tick = (key, label, data = {}) => {
        if (defences[key]) parts.push(`<label class="checkbox"><input type="checkbox" name="${key}-${index}" /> ${escapeHTML(t(label, { count: defences[key], ...data }))}</label>`);
      };
      select("dodge", "Dodge", "DodgeOption", "DodgeNone", defences.dodge);
      select("congenial", "Congenial", "DodgeOption", "RootsNone", defences.congenial);
      select("roots", ROOTS, "RootsOption", "RootsNone", 0);
      select("guard", GUARD, "DodgeOption", "GuardNone", rows.length === 1 ? defences.guard : 0);
      tick("coordination", "Coordination");
      tick("reflexes", "Reflexes");
      tick("gaze", "Gaze");
      tick("fade", "Fade");
      tick("mettle", "Mettle");
      const sling = defences.sling ? TalentSwashbuckler.opposition(actor) : null;
      if (sling) tick("sling", sling.upgrades ? "SlingUpgraded" : "Sling", sling);
      const title = ally ? t("GuardLegend", { name: token.name, ally: ally.name }) : token.name;
      return `<fieldset class="ffg-dodge-target"><legend>${escapeHTML(title)}${track ? ` (${escapeHTML(trackName)} ${nat(track.value)} / ${nat(track.max)})` : ""}</legend>${parts.join("")}
        <label class="checkbox notes"><input type="checkbox" name="mute-${index}" /> ${escapeHTML(t("Mute"))}</label></fieldset>`;
    });
    const read = (button, use) => rows.map(({ defences }, index) => {
      const field = (name) => button.form.elements[`${name}-${index}`];
      const choice = { mute: Boolean(field("mute")?.checked) };
      for (const key of Object.keys(defences)) {
        const input = field(key);
        choice[key] = !use || !input ? 0 : input.type === "checkbox" ? input.checked : nat(input.value);
      }
      return choice;
    });
    foundry.audio.AudioHelper.play({ src: CONFIG.sounds.notification, volume: 0.6 }, false);
    const timer = setTimeout(() => this._open.get(id)?.close(), WAIT_MS);
    try {
      const answer = await DialogV2.wait({
        window: { title: t(social ? "TitleSocial" : "Title"), icon: "fa-solid fa-person-running" },
        classes: ["dialog", "starwarsffg", "ffg-dodge-prompt"],
        position: { width: 420 },
        content: `<p>${escapeHTML(t(social ? "Social" : weapon ? "AttackWith" : "Attack", { attacker, weapon, targets: names }))}</p>${sections.join("")}`,
        buttons: [
          { action: "use", icon: "fa-solid fa-person-running", label: t(social ? "UseSocial" : "Use"), default: true, callback: (_event, button) => read(button, true) },
          { action: "skip", icon: "fa-solid fa-xmark", label: t(social ? "SkipSocial" : "Skip"), callback: (_event, button) => read(button, false) },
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
    const result = { uuid };
    const lines = [];
    const trackName = (track) => game.i18n.localize(track === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain");
    if (choice.dodge) {
      result.dodge = Math.min(choice.dodge, defences.dodge);
      const track = await chargeStrain(actor, result.dodge);
      lines.push(t("Done.Dodge", { name: token.name, count: result.dodge, track: trackName(track) }));
    }
    if (choice.congenial) {
      result.congenial = Math.min(choice.congenial, defences.congenial);
      const track = await chargeStrain(actor, result.congenial);
      lines.push(t("Done.Congenial", { name: token.name, count: result.congenial, track: trackName(track) }));
    }
    if (choice.roots) {
      result.roots = Math.min(choice.roots, defences.roots);
      const track = await chargeStrain(actor, result.roots);
      await stampUse(actor, ROOTS, "round");
      lines.push(t("Done.Roots", { name: token.name, count: result.roots, track: trackName(track) }));
    }
    // a Destiny Point each
    const paid = [
      { key: "coordination", line: "Done.Coordination" },
      { key: "reflexes", line: "Done.Reflexes", talent: REFLEXES, period: "round" },
      { key: "gaze", line: "Done.Gaze" },
      { key: "fade", line: "Done.Fade", talent: FADE, period: "encounter" },
      { key: "mettle", line: "Done.Mettle", talent: METTLE, period: "encounter" },
      { key: "sling", line: "Done.Sling", talent: SLINGER, period: "encounter" },
    ];
    for (const { key, line, talent, period } of paid) {
      if (!choice[key]) continue;
      // the dice it opposes with, before the use is marked
      const sling = key === "sling" ? TalentSwashbuckler.opposition(actor) : null;
      if (key === "sling" && !sling) continue;
      let spent;
      try {
        const point = await payDestiny(actor);
        spent = DestinySession.spentText(point.side, point.pool);
      } catch (err) {
        ui.notifications.warn(err?.message ?? String(err));
        continue;
      }
      result[key] = sling ?? defences[key];
      if (talent) await stampUse(actor, talent, period);
      lines.push(t(line, { name: token.name, count: result[key] }), spent);
    }
    if (lines.length) await postLines(lines, { speaker: ChatMessage.getSpeaker({ token }), icon: "fa-solid fa-person-running" });
    return result;
  }

  /** Personal Body Guard: the Body Guard maneuver on the target, for this attack and until the guard's next turn. */
  static async _guard({ uuid, actor, token, ally, defences }, choice) {
    const count = Math.min(choice, defences.guard);
    const track = await chargeStrain(actor, count);
    await mark(ally.actor, PcAbilities.guardMarker(actor, ally.actor, count));
    await stampUse(actor, GUARD, "encounter");
    await postLines([game.i18n.format(track === "wounds" ? "SWFFG.TalentCombat.Done.BodyGuardWounds" : "SWFFG.TalentCombat.Done.BodyGuard", { name: token.name, ally: ally.name, count })], { speaker: ChatMessage.getSpeaker({ token }), icon: "fa-solid fa-user-shield" });
    return { uuid, guard: count };
  }

  /** Call once, at ready. */
  static register() {
    if (CONFIG.queries) CONFIG.queries[QUERY] = (question) => this._answer(question ?? {});
    game.socket.on(SOCKET, (data) => {
      if (data?.event === CANCEL_EVENT && data.id) this._withdraw(data.id);
    });
  }
}
