/**
 * Medicine: treating wounds and Critical Injuries with a Medicine check.
 *
 *   Wounds    The difficulty follows how hurt the patient is: Easy at half its wound threshold or
 *             less, Average above half, Hard once past the threshold. Each net success heals one
 *             wound and each net advantage one strain. A check that succeeds also heals one more
 *             wound per rank of the healer's Surgeon and one more strain per rank of Physician
 *             ("the target heals 1 additional wound / strain per rank"; "additional" is read as
 *             needing a success). The talents' strain goes first, so as few advantages as possible
 *             are used up. The advantages that went on strain are marked spent on the roll, so Spend
 *             Results does not offer them again; any the patient had no strain for stay on the card.
 *             A patient gets one such check per encounter (see encounter-recovery.js; a GM can allow
 *             another).
 *   Critical  The difficulty is the injury's severity. Success removes it, and crit-automation.js
 *             then takes away everything it put on the actor. A failure leaves that injury unable to
 *             be treated again for a week of world time (a GM can allow it sooner).
 *
 * Treating yourself adds two difficulty, working without a medical kit one; five is the most.
 *
 * Droids are treated with Mechanics instead (their Inorganic ability: no benefit from Medicine), and a
 * character with Engineered Redundancies with either. The dialog offers the skills the patient allows;
 * a GM may use either on anyone. With Mechanics, Machine Mender adds its ranks in wounds as Surgeon
 * does for Medicine, and Physician does not apply.
 *
 * The check is an ordinary roll dialog, so talents, roll profiles and boost dice still apply, and the
 * result is applied as soon as it is rolled. The patient is often someone else's character, so the
 * write goes through the GM bridge, as Spend Results' writes do.
 */
import { ANTIQUE } from "./ion.js";
import ItemRules from "./item-rules.js";
import DiceHelpers from "./dice-helpers.js";
import EncounterRecovery from "./encounter-recovery.js";
import Caretaker from "./caretaker.js";
import SpendResults from "./spend-results.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML, loc } from "./html.js";
import { strainTrack } from "./status-effects.js";
import CheckOutcome from "../dice/check-outcome.js";
import AnimalCompanion from "./animal-companion.js";

const SETTING = "enableMedicine";
/** Message flag marking a Medicine check's card. */
const FLAG = "medicine";
/** Crit item flag: the world time of the last failed treatment. */
const ATTEMPT_FLAG = "treatmentAttempt";
/** Spend Results history id for the advantages that healed strain. */
const SPEND_OPTION = "medicineStrain";
const CRIT_TYPES = ["criticalinjury"];
const PATIENT_TYPES = ["character", "nemesis", "rival"];
const MAX_DIFFICULTY = 5;
const RETRY_DAYS = 7;
const DIFFICULTY_NAMES = ["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"];
/**
 * The healer's talents that add to what a successful wound treatment heals, by name (the Improved
 * versions are separate talents and do something else).
 */
const HEALING_TALENTS = { wounds: "Surgeon", strain: "Physician" };
/** The same for a Mechanics check on a droid or a character with Engineered Redundancies. */
const MECHANICS_TALENTS = { wounds: "Machine Mender", strain: null };
/** A droid: its species, or the droid species' Inorganic ability (also on droid adversaries). */
const DROID_SPECIES = /\bdroid\b/i;
const INORGANIC = /^\s*inorganic\s*$/i;
const DROID_ABILITY = /^\s*droid\s*$/i;
/** The PNCA antique droids: anything named Antique (the species, its abilities, an ability item). */
const METHODS = ["medicine", "mechanics"];
/** A stat block made by hand may say it in the name only: "Battle Droid 2", but not "Droid Engineer". Zyraitix calls droids Antiques. */
const DROID_NAME = /\b(droid|antique)s?(\s*\([^)]*\)|\s*#?\d+|\s+[a-z]\b)*\s*$/i;

const n = (value) => Number(value) || 0;

export default class Medicine {
  static get enabled() {
    return game.settings.get("starwarsffg", SETTING);
  }

  /* -------------------------------------------- */
  /*  Rules                                       */
  /* -------------------------------------------- */

  /** @returns {?string} the actor's Medicine skill key */
  static skillKey(actor) {
    const skills = actor?.system?.skills ?? {};
    if (skills.Medicine) return "Medicine";
    const pattern = /^medic|medicine|médecine|medizin|medicina/i;
    return Object.keys(skills).find((key) => pattern.test(key) || pattern.test(game.i18n.localize(skills[key]?.label ?? ""))) ?? null;
  }

  /** @returns {?string} the actor's Mechanics skill key */
  static mechanicsKey(actor) {
    const skills = actor?.system?.skills ?? {};
    if (skills.Mechanics) return "Mechanics";
    const pattern = /mechanic|mécanique|mechanik|mecánica|mecanica/i;
    return Object.keys(skills).find((key) => pattern.test(key) || pattern.test(game.i18n.localize(skills[key]?.label ?? ""))) ?? null;
  }

  /** @returns {boolean} whether an actor can treat anyone: it has Medicine or Mechanics */
  static canHeal(actor) {
    return !!(this.skillKey(actor) || this.mechanicsKey(actor));
  }

  /** @returns {boolean} whether an actor is a droid: a droid or Antique species, or the Inorganic, Droid or Antique ability, or built with the Crafting Wizard */
  static isDroid(actor) {
    if (actor?.flags?.["swffg-crafting"]?.droid) return true;
    for (const item of actor?.items ?? []) {
      if (item.type === "species") {
        if (DROID_SPECIES.test(item.name ?? "") || ANTIQUE.test(item.name ?? "")) return true;
        if (Object.values(item.system?.abilities ?? {}).some((ability) => INORGANIC.test(ability?.name ?? "") || ANTIQUE.test(ability?.name ?? ""))) return true;
      }
      if (item.type === "ability" && ANTIQUE.test(item.name ?? "")) return true;
      // adversary stat blocks: the droid species' Inorganic ability, or a plain "Droid" ability
      if (item.type === "ability" && (INORGANIC.test(item.name ?? "") || DROID_ABILITY.test(item.name ?? ""))) return true;
    }
    return false;
  }

  /** @returns {boolean} whether an actor can be healed with Mechanics as well (Engineered Redundancies) */
  static hasRedundancies(actor) {
    return this.talentRanks(actor, "Engineered Redundancies") > 0 || (actor?.items ?? []).some((item) => item.type === "ability" && /engineered redundanc/i.test(item.name ?? ""));
  }

  /** @returns {boolean} whether an actor is a droid, or an NPC whose name says so */
  static isOrSoundsDroid(actor) {
    return !!actor && (this.isDroid(actor) || (actor.type !== "character" && [actor.name, actor.token?.name].some((name) => DROID_NAME.test(name ?? ""))));
  }

  /**
   * How a patient can be treated, the usual way first: Mechanics for a droid, Medicine and Mechanics
   * for a character with Engineered Redundancies, Medicine for anyone else. A GM may use either.
   * @param {?Actor} patient
   * @returns {("medicine"|"mechanics")[]}
   */
  static methods(patient) {
    const allowed = this.isDroid(patient) ? ["mechanics"] : this.hasRedundancies(patient) ? ["medicine", "mechanics"] : ["medicine"];
    if (game.user.isGM) for (const method of METHODS) if (!allowed.includes(method)) allowed.push(method);
    return allowed;
  }

  /** @returns {string} the healer's skill for a method (an untrained one when the sheet lacks it) */
  static methodSkill(healer, method) {
    return method === "mechanics" ? this.mechanicsKey(healer) ?? "Mechanics" : this.skillKey(healer) ?? "Medicine";
  }

  /** @returns {string} "Average (2)" */
  static difficultyLabel(difficulty) {
    const name = DIFFICULTY_NAMES[Math.clamp(Math.trunc(difficulty), 0, 5)];
    return `${game.i18n.localize(`SWFFG.Difficulty${name}`)} (${difficulty})`;
  }

  /** Treating yourself, and working without a kit. */
  static _modifiers({ self = false, noKit = false } = {}) {
    return (self ? 2 : 0) + (noKit ? 1 : 0);
  }

  /** @returns {number} the difficulty of healing the patient's wounds */
  static woundDifficulty(patient, options = {}) {
    const wounds = patient?.system?.stats?.wounds ?? {};
    const value = n(wounds.value);
    const max = Math.max(1, n(wounds.max));
    const base = value > max ? 3 : value > max / 2 ? 2 : 1;
    // Neural Static on the patient (helpers/item-rules.js)
    return Math.min(MAX_DIFFICULTY, base + this._modifiers(options) + ItemRules.healDifficulty(patient));
  }

  /**
   * A talent's ranks on an actor, from its prepared talent list: that already adds up a ranked
   * talent's ranks across specialization trees, species talents and talents added on their own.
   * @param {?Actor} actor
   * @param {string} name
   * @returns {number}
   */
  static talentRanks(actor, name) {
    const wanted = name.trim().toLowerCase();
    let ranks = 0;
    for (const talent of actor?.talentList ?? []) {
      if (String(talent?.name ?? "").trim().toLowerCase() !== wanted) continue;
      const rank = Number(talent.rank);
      // an entry stored as unranked still counts once
      ranks += Number.isFinite(rank) ? Math.max(0, rank) : 1;
    }
    return ranks;
  }

  /**
   * What a successful wound treatment heals on top of its successes and advantages: Surgeon's ranks
   * in wounds, Physician's in strain.
   * @param {?Actor} healer
   * @returns {{wounds: number, strain: number}}
   */
  static talentBonus(healer, method = "medicine") {
    const names = this.talentNames(method);
    return {
      wounds: names.wounds ? this.talentRanks(healer, names.wounds) : 0,
      strain: names.strain ? this.talentRanks(healer, names.strain) : 0,
    };
  }

  /** The healer's talents that add to a successful wound treatment with a method. */
  static talentNames(method) {
    return method === "mechanics" ? MECHANICS_TALENTS : HEALING_TALENTS;
  }

  /** @returns {number} the injury's severity, 0 for those that cannot be treated (Dead, Vaporized) */
  static severity(crit) {
    return Math.clamp(Math.trunc(n(crit?.system?.severity)), 0, 5);
  }

  /** @returns {number} the difficulty of treating a Critical Injury */
  static critDifficulty(crit, options = {}) {
    return Math.min(MAX_DIFFICULTY, Math.max(1, this.severity(crit)) + this._modifiers(options) + ItemRules.healDifficulty(crit?.parent));
  }

  /** @returns {number} seconds in a day of the world's calendar */
  static _secondsPerDay() {
    const days = game.time?.calendar?.days;
    const seconds = n(days?.hoursPerDay) * n(days?.minutesPerHour) * n(days?.secondsPerMinute);
    return seconds > 0 ? seconds : 86400;
  }

  /** @returns {number} world-time seconds left before a failed treatment may be tried again, 0 if none */
  static retryIn(crit) {
    const last = crit?.getFlag?.("starwarsffg", ATTEMPT_FLAG);
    if (last === undefined || last === null || !Number.isFinite(Number(last))) return 0;
    const wait = RETRY_DAYS * this._secondsPerDay() - (n(game.time?.worldTime) - Number(last));
    return Math.max(0, wait);
  }

  /** @returns {string} "3 days" / "5 hours", rounded up */
  static _formatWait(seconds) {
    const day = this._secondsPerDay();
    if (seconds >= day) return game.i18n.format("SWFFG.Medicine.Days", { count: Math.ceil(seconds / day) });
    const hour = day / Math.max(1, n(game.time?.calendar?.days?.hoursPerDay) || 24);
    return game.i18n.format("SWFFG.Medicine.Hours", { count: Math.max(1, Math.ceil(seconds / hour)) });
  }

  /** Same character, whether the sheet or a token of it was used. */
  static _same(a, b) {
    if (!a || !b) return false;
    if (a.uuid === b.uuid) return true;
    return !a.isToken && !b.isToken && a.id === b.id;
  }

  /* -------------------------------------------- */
  /*  Patients                                    */
  /* -------------------------------------------- */

  /**
   * Who can be treated: the healer, then the user's targets and selected tokens, then the other
   * characters on the viewed scene and every player's character.
   * @returns {{actor: Actor, name: string}[]}
   */
  static patients(healer) {
    const list = new Map();
    const add = (actor, name) => {
      if (!actor || !PATIENT_TYPES.includes(actor.type) || !actor.system?.stats?.wounds) return;
      if ([...list.values()].some((entry) => this._same(entry.actor, actor))) return;
      list.set(actor.uuid, { actor, name: name || actor.name });
    };
    add(healer, healer?.token?.name);
    for (const token of game.user.targets ?? []) add(token.actor, token.name);
    for (const token of canvas?.tokens?.controlled ?? []) add(token.actor, token.name);
    for (const token of canvas?.scene?.tokens ?? []) {
      if (!token.hidden || game.user.isGM) add(token.actor, token.name);
    }
    for (const user of game.users) {
      if (!user.isGM) add(user.character);
    }
    return [...list.values()];
  }

  /** The patient the dialog opens on: a target, else a selected token other than the healer, else the healer. */
  static _defaultPatient(healer, patients) {
    const pick = (actor) => actor && patients.find((entry) => this._same(entry.actor, actor));
    for (const token of game.user.targets ?? []) {
      const entry = pick(token.actor);
      if (entry) return entry;
    }
    for (const token of canvas?.tokens?.controlled ?? []) {
      if (this._same(token.actor, healer)) continue;
      const entry = pick(token.actor);
      if (entry) return entry;
    }
    return patients[0];
  }

  /** Wound and strain numbers are only shown to those who could see them on the sheet. */
  static _mayView(actor) {
    return game.user.isGM || actor.testUserPermission?.(game.user, "OBSERVER");
  }

  /* -------------------------------------------- */
  /*  Dialog                                      */
  /* -------------------------------------------- */

  /**
   * Open the treatment dialog for a healer.
   * @param {?Actor} healer
   * @param {object} [options]
   * @param {Function} [options.onRoll]  called just before the roll dialog opens (the Pilot spends
   *   the action there)
   */
  static async open(healer, { onRoll = null } = {}) {
    if (!this.enabled || !healer) return;
    if (!healer.isOwner) return ui.notifications.warn(game.i18n.format("SWFFG.Medicine.Errors.NotOwner", { name: healer.name }));
    if (healer.verifyEditModeIsNotEnabled && !healer.verifyEditModeIsNotEnabled()) return;
    if (!this.canHeal(healer)) return ui.notifications.warn(game.i18n.format("SWFFG.Medicine.Errors.NoSkill", { name: healer.name }));

    const patients = this.patients(healer);
    const initial = this._defaultPatient(healer, patients);
    const options = patients
      .map((entry) => {
        const label = this._mayView(entry.actor)
          ? game.i18n.format("SWFFG.Medicine.PatientOption", {
              name: entry.name,
              wounds: n(entry.actor.system.stats.wounds.value),
              threshold: n(entry.actor.system.stats.wounds.max),
            })
          : entry.name;
        return `<option value="${escapeHTML(entry.actor.uuid)}" ${entry === initial ? "selected" : ""}>${escapeHTML(label)}</option>`;
      })
      .join("");

    const content = `
      <div class="ffg-medicine-dialog">
        <p class="ffg-medicine-hint">${loc("SWFFG.Medicine.Hint")}</p>
        <div class="ffg-medicine-row">
          <span class="ffg-medicine-label">${loc("SWFFG.Medicine.Healer")}</span>
          <span class="ffg-medicine-healer">${escapeHTML(healer.token?.name ?? healer.name)}</span>
        </div>
        <div class="ffg-medicine-row">
          <label class="ffg-medicine-label">${loc("SWFFG.Medicine.Patient")}</label>
          <select name="patient">${options}</select>
        </div>
        <div class="ffg-medicine-row">
          <label class="ffg-medicine-label">${loc("SWFFG.Medicine.Skill")}</label>
          <select name="method"></select>
        </div>
        <div class="ffg-medicine-modes">
          <label><input type="radio" name="mode" value="wounds" checked /> ${loc("SWFFG.Medicine.Mode.Wounds")}</label>
          <label><input type="radio" name="mode" value="crit" /> ${loc("SWFFG.Medicine.Mode.Critical")}</label>
          <select name="crit" disabled></select>
        </div>
        <label class="ffg-medicine-kit"><input type="checkbox" name="noKit" /> <span class="ffg-medicine-kit-label">${loc("SWFFG.Medicine.NoKit")}</span></label>
        <div class="ffg-medicine-summary">
          <div class="ffg-medicine-difficulty"></div>
          <div class="ffg-medicine-talents" hidden></div>
          <div class="ffg-medicine-pool"></div>
        </div>
        <p class="ffg-medicine-note" hidden></p>
      </div>`;

    const choice = await DialogV2.wait({
      window: { title: game.i18n.format("SWFFG.Medicine.Title", { name: healer.token?.name ?? healer.name }), icon: "fas fa-kit-medical" },
      classes: ["dialog", "starwarsffg"],
      position: { width: 420 },
      content,
      render: (event, dialog) => this._activateDialog(healer, dialog),
      buttons: [
        {
          action: "roll",
          icon: "fas fa-dice-d20",
          label: game.i18n.localize("SWFFG.Medicine.Roll"),
          default: true,
          // Answers with an object: a callback returning nothing would make `wait` resolve with the
          // button's action name instead.
          callback: (_event, _button, dialog) => this._readChoice(dialog.element),
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel") },
      ],
      rejectClose: false,
    });
    if (choice && typeof choice === "object") await this.roll(healer, choice, { onRoll });
  }

  static _readChoice(element) {
    const form = element?.querySelector?.(".ffg-medicine-dialog");
    if (!form) return null;
    return {
      patientUuid: form.querySelector("select[name='patient']")?.value ?? null,
      mode: form.querySelector("input[name='mode']:checked")?.value === "crit" ? "crit" : "wounds",
      critId: form.querySelector("select[name='crit']")?.value || null,
      noKit: !!form.querySelector("input[name='noKit']")?.checked,
      method: form.querySelector("select[name='method']")?.value || null,
    };
  }

  /** Keep the crit list, difficulty, dice and notes following the patient and the options. */
  static _activateDialog(healer, dialog) {
    const element = dialog?.element;
    const form = element?.querySelector?.(".ffg-medicine-dialog");
    if (!form) return;
    const patientSelect = form.querySelector("select[name='patient']");
    const critSelect = form.querySelector("select[name='crit']");
    const difficultyView = form.querySelector(".ffg-medicine-difficulty");
    const talentView = form.querySelector(".ffg-medicine-talents");
    const poolView = form.querySelector(".ffg-medicine-pool");
    const methodSelect = form.querySelector("select[name='method']");
    const kitLabel = form.querySelector(".ffg-medicine-kit-label");
    const note = form.querySelector(".ffg-medicine-note");
    const rollButton = element.querySelector("button[data-action='roll']");
    let previewToken = 0;

    const fillCrits = () => {
      const patient = fromUuidSync(patientSelect.value);
      const crits = (patient?.items ?? []).filter((item) => CRIT_TYPES.includes(item.type));
      const previous = critSelect.value;
      critSelect.innerHTML = crits.length
        ? crits
            .map((crit) => {
              const severity = this.severity(crit);
              const label = severity
                ? game.i18n.format("SWFFG.Medicine.CritOption", { name: crit.name, severity: this.difficultyLabel(severity) })
                : game.i18n.format("SWFFG.Medicine.CritUntreatable", { name: crit.name });
              return `<option value="${escapeHTML(crit.id)}" ${crit.id === previous ? "selected" : ""}>${escapeHTML(label)}</option>`;
            })
            .join("")
        : `<option value="">${loc("SWFFG.Medicine.NoCrits")}</option>`;
      critSelect.dataset.empty = crits.length ? "" : "true";
    };

    // the skills the patient can be treated with; a choice already made is kept when still offered
    const fillMethods = () => {
      const patient = fromUuidSync(patientSelect.value);
      const methods = this.methods(patient);
      const previous = methodSelect.value;
      const keep = methods.includes(previous) && methodSelect.dataset.patient === patientSelect.value;
      methodSelect.innerHTML = methods
        .map((method) => `<option value="${method}" ${(keep ? method === previous : method === methods[0]) ? "selected" : ""}>${loc(`SWFFG.Medicine.Method.${method}`)}</option>`)
        .join("");
      methodSelect.dataset.patient = patientSelect.value;
    };

    const update = async () => {
      const patient = fromUuidSync(patientSelect.value);
      const method = METHODS.includes(methodSelect.value) ? methodSelect.value : "medicine";
      const skill = this.methodSkill(healer, method);
      const bonus = this.talentBonus(healer, method);
      const names = this.talentNames(method);
      if (kitLabel) kitLabel.textContent = game.i18n.localize(method === "mechanics" ? "SWFFG.Medicine.NoTools" : "SWFFG.Medicine.NoKit");
      const mode = form.querySelector("input[name='mode']:checked")?.value === "crit" ? "crit" : "wounds";
      const noKit = !!form.querySelector("input[name='noKit']")?.checked;
      const self = this._same(patient, healer);
      critSelect.disabled = mode !== "crit" || critSelect.dataset.empty === "true";

      const reasons = [];
      const notes = [];
      let difficulty = null;
      let blocked = !patient;
      let caretaker = false;
      if (patient && mode === "wounds") {
        difficulty = this.woundDifficulty(patient, { self, noKit });
        if (ItemRules.healDifficulty(patient)) reasons.push(game.i18n.localize("SWFFG.ItemRules.NeuralStatic"));
        const wounds = patient.system.stats.wounds;
        const strain = strainTrack(patient, false) === "strain" ? n(patient.system.stats.strain?.value) : 0;
        reasons.push(game.i18n.localize(n(wounds.value) > n(wounds.max) ? "SWFFG.Medicine.Reason.Over" : n(wounds.value) > n(wounds.max) / 2 ? "SWFFG.Medicine.Reason.AboveHalf" : "SWFFG.Medicine.Reason.HalfOrLess"));
        if (n(wounds.value) <= 0 && strain <= 0) notes.push(game.i18n.format("SWFFG.Medicine.Errors.Healthy", { name: patient.name }));
        if (EncounterRecovery.used(patient, "medicine")) {
          // Caretaker: a patient who was healed may be treated again, for strain only
          const care = Caretaker.repeat(healer, patient);
          caretaker = care.ok;
          if (!care.ok) {
            notes.push(game.i18n.format("SWFFG.EncounterRecovery.Already.Medicine", { name: patient.name }));
            if (!game.user.isGM) blocked = true;
          }
          const note = Caretaker.note(care, patient.name);
          if (note) notes.push(note);
        }
      } else if (patient) {
        const crit = patient.items.get(critSelect.value);
        if (!crit) blocked = true;
        else if (!this.severity(crit)) {
          blocked = true;
          notes.push(game.i18n.format("SWFFG.Medicine.Errors.Untreatable", { name: crit.name }));
        } else {
          difficulty = this.critDifficulty(crit, { self, noKit });
          if (ItemRules.healDifficulty(patient)) reasons.push(game.i18n.localize("SWFFG.ItemRules.NeuralStatic"));
          reasons.push(game.i18n.format("SWFFG.Medicine.Reason.Severity", { severity: this.severity(crit) }));
          const wait = this.retryIn(crit);
          if (wait > 0) {
            notes.push(game.i18n.format("SWFFG.Medicine.Errors.Retry", { name: crit.name, time: this._formatWait(wait) }));
            if (!game.user.isGM) blocked = true;
          }
        }
      }
      if (self) reasons.push(game.i18n.localize("SWFFG.Medicine.Reason.Self"));
      if (noKit) reasons.push(game.i18n.localize(method === "mechanics" ? "SWFFG.Medicine.Reason.NoTools" : "SWFFG.Medicine.Reason.NoKit"));
      // a GM treating a droid with Medicine, or a living patient with Mechanics, is told it is unusual
      if (patient && !this.methods(patient).slice(0, this.hasRedundancies(patient) ? 2 : 1).includes(method)) {
        notes.push(game.i18n.format(method === "medicine" ? "SWFFG.Medicine.Errors.DroidMedicine" : "SWFFG.Medicine.Errors.LivingMechanics", { name: patient.name }));
      }

      difficultyView.innerHTML =
        difficulty === null
          ? ""
          : `<strong>${loc("SWFFG.Medicine.Difficulty", { difficulty: this.difficultyLabel(difficulty) })}</strong> <span>(${escapeHTML(reasons.join(", "))})</span>`;
      note.hidden = !notes.length;
      note.textContent = notes.join(" ");
      if (rollButton) rollButton.disabled = blocked;

      // Surgeon / Physician: what a success heals on top (wound treatment only; Physician only for a
      // patient with a strain track)
      const talents = [];
      if (patient && mode === "wounds") {
        // a Caretaker repeat heals no wounds, so Surgeon / Machine Mender add nothing to it
        if (bonus.wounds && !caretaker) talents.push(game.i18n.format(names.wounds === "Machine Mender" ? "SWFFG.Medicine.Talent.MachineMender" : "SWFFG.Medicine.Talent.Surgeon", { rank: bonus.wounds }));
        if (bonus.strain && strainTrack(patient, false) === "strain") talents.push(game.i18n.format("SWFFG.Medicine.Talent.Physician", { rank: bonus.strain }));
      }
      talentView.hidden = !talents.length;
      talentView.textContent = talents.join(" · ");

      // the dice the healer would roll, difficulty included (assembled async; only the latest counts)
      const token = ++previewToken;
      poolView.replaceChildren();
      if (difficulty === null) return;
      try {
        const { dicePool } = await DiceHelpers.assemblePool({ actorData: healer.system, baseSkillKey: skill, baseDifficulty: difficulty });
        if (token === previewToken) dicePool.renderPreview(poolView);
      } catch (err) {
        CONFIG.logger?.debug?.("Medicine: dice preview failed", err);
      }
    };

    patientSelect.addEventListener("change", () => {
      fillCrits();
      fillMethods();
      update();
    });
    methodSelect.addEventListener("change", update);
    critSelect.addEventListener("change", update);
    for (const input of form.querySelectorAll("input[name='mode'], input[name='noKit']")) input.addEventListener("change", update);
    fillCrits();
    fillMethods();
    update();
  }

  /* -------------------------------------------- */
  /*  Rolling                                     */
  /* -------------------------------------------- */

  /**
   * Check the choice again, then open the roll dialog for it.
   * @param {Actor} healer
   * @param {{patientUuid: string, mode: "wounds"|"crit", critId: ?string, noKit: boolean}} choice
   */
  static async roll(healer, choice, { onRoll = null } = {}) {
    const patient = choice?.patientUuid ? await fromUuid(choice.patientUuid) : null;
    if (!patient) return ui.notifications.warn(game.i18n.localize("SWFFG.Medicine.Errors.NoPatient"));
    if (!this.canHeal(healer)) return ui.notifications.warn(game.i18n.format("SWFFG.Medicine.Errors.NoSkill", { name: healer.name }));
    // checked again: a player may only use a skill the patient allows
    const allowed = this.methods(patient);
    const method = allowed.includes(choice.method) ? choice.method : allowed[0];
    const skill = this.methodSkill(healer, method);
    const self = this._same(patient, healer);
    const options = { self, noKit: !!choice.noKit };

    let difficulty;
    let override = false;
    let caretaker = null;
    let crit = null;
    if (choice.mode === "crit") {
      crit = patient.items.get(choice.critId);
      if (!crit || !CRIT_TYPES.includes(crit.type)) return ui.notifications.warn(game.i18n.localize("SWFFG.Medicine.Errors.NoCrit"));
      if (!this.severity(crit)) return ui.notifications.warn(game.i18n.format("SWFFG.Medicine.Errors.Untreatable", { name: crit.name }));
      const wait = this.retryIn(crit);
      if (wait > 0) {
        const text = game.i18n.format("SWFFG.Medicine.Errors.Retry", { name: crit.name, time: this._formatWait(wait) });
        if (!game.user.isGM) return ui.notifications.warn(text);
        const confirmed = await DialogV2.confirm({
          window: { title: game.i18n.localize("SWFFG.Medicine.RetryTitle") },
          content: `<p>${escapeHTML(text)}</p><p>${loc("SWFFG.EncounterRecovery.Override.Hint")}</p>`,
          classes: ["dialog", "starwarsffg"],
          rejectClose: false,
        });
        if (confirmed !== true) return;
      }
      difficulty = this.critDifficulty(crit, options);
    } else {
      // Caretaker: a repeat on a patient who was healed, for strain only (helpers/caretaker.js)
      const care = Caretaker.repeat(healer, patient);
      if (care.ok) {
        caretaker = { outOfCombat: care.outOfCombat };
      } else {
        override = EncounterRecovery.used(patient, "medicine");
        if (!(await EncounterRecovery.allow(patient, "medicine"))) return;
      }
      difficulty = this.woundDifficulty(patient, options);
    }

    await onRoll?.();
    // Animal Companion: a check to heal it is upgraded once
    const companion = AnimalCompanion.owners(patient).length ? { upgrade: 1, lines: [game.i18n.format("SWFFG.TalentSeeker.Lines.Heal", { name: patient.token?.name ?? patient.name })], warnings: [] } : null;
    const assemble = async (overrides) => DiceHelpers.assemblePool({ actorData: healer.system, baseSkillKey: skill, overrides, baseDifficulty: difficulty, talentExtras: companion });
    const rolled = await assemble(null);
    const label = game.i18n.localize(rolled.label);
    const patientName = patient.token?.name ?? patient.name;
    const flavorKey = method === "mechanics" ? "Repair" : "";
    const flavor = crit
      ? game.i18n.format(`SWFFG.Medicine.Flavor.Critical${flavorKey}`, { crit: crit.name, patient: patientName })
      : game.i18n.format(`SWFFG.Medicine.Flavor.Wounds${flavorKey}`, { patient: patientName });
    const plan = { patientUuid: patient.uuid, mode: crit ? "crit" : "wounds", critId: crit?.id ?? null, override, method, caretaker };

    await DiceHelpers.displayRollDialog(
      await healer.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label,
      { name: label, type: "skill" },
      flavor,
      undefined,
      {
        profile: DiceHelpers.buildProfileOptions(healer.system, null, rolled, assemble),
        rangeNotice: companion,
        messageFlags: { [FLAG]: { healerUuid: healer.uuid, ...plan } },
        outcome: { type: "medicine", data: { actorUuid: healer.uuid, plan } },
      }
    );
  }

  /** Call once at ready. */
  static register() {
    CheckOutcome.define("medicine", async ({ actorUuid, plan }, ctx) => {
      const healer = await fromUuid(actorUuid);
      if (healer) await this._onRolled(healer, plan, ctx);
    });
  }

  /**
   * Apply the result to the patient, and say what it did.
   * @param {object} ctx  see CheckOutcome.define
   */
  static async _onRolled(healer, plan, { message, roll, memo, rerolled }) {
    const patient = await fromUuid(plan.patientUuid);
    if (!patient) return;
    const ffg = (roll ?? message?.rolls?.[0])?.ffg ?? {};
    const successes = Math.max(0, Math.trunc(n(ffg.success)));
    const advantages = Math.max(0, Math.trunc(n(ffg.advantage)));
    const name = patient.token?.name ?? patient.name;
    const post = (text) =>
      ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: healer }),
        content: `<i>${escapeHTML(text)}</i>`,
        // a check rolled privately reports privately
        whisper: message?.whisper ?? [],
      });

    if (plan.mode === "crit") {
      const crit = patient.items.get(plan.critId);
      if (!crit) return;
      if (successes >= 1) {
        if (!(await applyToTargetActor(patient, { type: "heal-crit", itemIds: [crit.id] }))) return;
        return post(game.i18n.format("SWFFG.Medicine.Result.CritHealed", { crit: crit.name, patient: name }));
      }
      if (!(await applyToTargetActor(patient, { type: "crit-attempt", itemId: crit.id, time: n(game.time?.worldTime) }))) return;
      return post(game.i18n.format("SWFFG.Medicine.Result.CritFailed", { crit: crit.name, patient: name, days: RETRY_DAYS }));
    }

    // What the check is, decided as it is rolled: the patient may have been treated, or the encounter may have ended,
    // while the roll dialog was open. A reroll is what the first roll was (cards from before 6.0.39 have no record).
    if (!memo.treatment) {
      const treatment = { caretaker: plan.caretaker ?? null, refused: null, encounter: EncounterRecovery.current };
      if (!rerolled) {
        const care = !plan.override && EncounterRecovery.used(patient, "medicine") ? Caretaker.repeat(healer, patient) : null;
        treatment.caretaker = care?.ok ? { outOfCombat: care.outOfCombat } : null;
        if (care && !care.ok) treatment.refused = care.reason ?? "Already";
        // rolled as an ordinary treatment: say that it heals strain only
        else if (care && !plan.caretaker) await post(Caretaker.note(care, name));
      }
      memo.treatment = treatment;
    }
    const { caretaker, refused } = memo.treatment;
    if (refused) return post(refused === "UsedOutOfCombat" ? Caretaker.note({ reason: refused }, name) : game.i18n.format("SWFFG.EncounterRecovery.Already.Medicine", { name }));
    const stats = patient.system?.stats ?? {};
    const wounds = Math.max(0, n(stats.wounds?.value));
    const strain = strainTrack(patient, false) === "strain" ? Math.max(0, n(stats.strain?.value)) : 0;
    // Surgeon and Physician add to a check that succeeds
    const bonus = successes >= 1 ? this.talentBonus(healer, plan.method) : { wounds: 0, strain: 0 };
    // a Caretaker repeat restores strain only: no wounds from successes or Surgeon
    const healWounds = caretaker ? 0 : Math.min(successes + bonus.wounds, wounds);
    const surgeonWounds = caretaker ? 0 : healWounds - Math.min(successes, wounds);
    // Physician's strain first, so the fewest advantages are used up; the rest stay on the card
    const physicianStrain = Math.min(bonus.strain, strain);
    const advantageStrain = Math.min(advantages, strain - physicianStrain);
    const healStrain = physicianStrain + advantageStrain;
    // a reroll made in a later encounter leaves that one's treatment alone
    const encounter = EncounterRecovery.tracked && memo.treatment.encounter === EncounterRecovery.current ? EncounterRecovery.current : null;
    const applied = await applyToTargetActor(patient, {
      type: "medicine",
      wounds: healWounds,
      strain: healStrain,
      encounter,
      // who healed the patient, for Caretaker's repeats; and the out-of-combat repeat used up
      healer: healWounds + healStrain > 0 ? Caretaker.healerKey(healer) : null,
      caretaker: Boolean(caretaker?.outOfCombat),
    });
    if (!applied) return;
    if (advantageStrain > 0) await this._spendAdvantages(message, advantageStrain, name);

    const names = this.talentNames(plan.method);
    const fromTalent = (key, count) => (count > 0 ? game.i18n.format("SWFFG.Medicine.Result.Talent", { talent: names[key], count }) : "");
    const parts = [];
    if (healWounds) {
      parts.push(game.i18n.format("SWFFG.Medicine.Result.Wounds", { count: healWounds, from: wounds, to: wounds - healWounds, talent: fromTalent("wounds", surgeonWounds) }));
    }
    if (healStrain) {
      parts.push(game.i18n.format("SWFFG.Medicine.Result.Strain", { count: healStrain, from: strain, to: strain - healStrain, talent: fromTalent("strain", physicianStrain) }));
    }
    const text = parts.length
      ? game.i18n.format("SWFFG.Medicine.Result.Healed", { patient: name, healed: parts.join(game.i18n.localize("SWFFG.Medicine.Result.And")) })
      : game.i18n.format("SWFFG.Medicine.Result.Nothing", { patient: name });
    await post(text);
    // Caretaker: a repeat that succeeds lets the patient reroll two positive dice on their next check
    if (caretaker && successes >= 1) {
      try {
        if (await Caretaker.grant(healer, patient)) await post(game.i18n.format("SWFFG.Caretaker.Granted", { name, count: 2 }));
      } catch (err) {
        CONFIG.logger?.warn?.("Caretaker: could not give the reroll", err);
      }
    }
    // Knowledgeable Healing: a Destiny Point for more wounds healed (helpers/talent-reactions.js)
    if (healWounds > 0) {
      try {
        const { default: TalentReactions } = await import("./talent-reactions.js");
        const fresh = (await fromUuid(patient.uuid)) ?? patient;
        // the Destiny Points these ask for are paid once, however often the check is rerolled
        memo.knowledge = Boolean(await TalentReactions.knowledgeableHealing(healer, fresh, { remaining: Math.max(0, n(fresh.system?.stats?.wounds?.value)), paid: memo.knowledge })) || memo.knowledge;
      } catch (err) {
        CONFIG.logger?.warn?.("Knowledgeable Healing failed", err);
      }
      // Naturopath (Improved): a Destiny Point for healing every turn (helpers/talent-mystic.js)
      try {
        const { default: TalentMystic } = await import("./talent-mystic.js");
        memo.naturopath = Boolean(await TalentMystic.naturopathOffer(healer, (await fromUuid(patient.uuid)) ?? patient, { paid: memo.naturopath })) || memo.naturopath;
      } catch (err) {
        CONFIG.logger?.warn?.("Naturopath (Improved) failed", err);
      }
    }
  }

  /**
   * Record the advantages that healed strain as spent on the roll, so Spend Results neither offers
   * them again nor lets them be spent twice. The roller wrote the message, so may update it.
   */
  static async _spendAdvantages(message, count, patientName) {
    if (!message?.isOwner) return;
    try {
      const state = SpendResults.state(message);
      const available = SpendResults.rolled(message).advantage - state.spent.advantage;
      const cost = Math.min(count, available);
      if (cost <= 0) return;
      state.spent.advantage += cost;
      state.history.push({
        option: SPEND_OPTION,
        title: game.i18n.localize("SWFFG.Medicine.SpendTitle"),
        symbol: "advantage",
        cost,
        user: game.user.id,
        target: patientName,
        time: Date.now(),
      });
      await message.update({ "flags.starwarsffg.spend": state });
    } catch (err) {
      CONFIG.logger?.warn?.("Medicine: could not mark the advantages spent", err);
    }
  }
}
