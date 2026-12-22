/**
 * GM Destiny: what the GM may spend Destiny Points on (house rules).
 *
 * At the end of a player character's turn:
 *   Attack     1 point for a rival, 2 for a nemesis; minions cannot
 *   Maneuver   1 point, any NPC; never to end Burn or Ensnare
 *   Power      2 points, an NPC uses a Force power that is not an attack
 *   Contest    1 point, an NPC checks against an effect it is under, to end it; not Burn or Ensnare
 * At any time:
 *   Cleanse    2 points take Winded, Knocked Senseless, The End is Nigh or Dead off an NPC
 *
 * One GM-only window per client. It follows the selected NPC token, else keeps the one last picked.
 * The points come from the dark side of the pool and flip to light, like every other spend
 * (helpers/destiny-session.js), and a chat line says what was bought. Anything with a roll is paid for
 * when the dice are rolled, so closing the roll dialog costs nothing.
 *
 * "The end of a player character's turn" is read off the combat, not remembered (see {@link moment}):
 * the turn before the current slot was a player character's and nobody has claimed the slot yet, or a
 * player character is still acting. At any other time the window asks before going ahead: the GM may
 * always decide otherwise.
 *
 * What is bought happens outside the NPC's own turn, so it uses up nothing of it: the Character Pilot's
 * action and maneuver count for the NPC stays as it is.
 */
import CharacterPilot from "./character-pilot.js";
import DestinySession from "../helpers/destiny-session.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import PcForms from "../helpers/pc-forms.js";
import TalentTactics from "../helpers/talent-tactics.js";
import WeaponAmmo from "../helpers/weapon-ammo.js";
import { critKey, isCrit, turnRestrictions } from "../helpers/crit-automation.js";
import { ATTACK_UPGRADE, STATUS, findStatusEffect, temporaryStatusEffects } from "../helpers/status-effects.js";
import { activeCombat, combatantHidden, currentCombatant, slotClaimant, usesSlots } from "../helpers/combat-turns.js";
import { escapeHTML, loc } from "../helpers/html.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";

const { ApplicationV2 } = foundry.applications.api;

const SETTING = "enableGmDestiny";
/** On a contest's roll card: the effect a success may end. Copied to a reroll's card (dice/reroll.js). */
const FLAG = "gmDestiny";
const END_BUTTON = ".ffg-gm-destiny-end";
/** The GM spends from the dark side, whoever the NPC is. */
const SIDE = "dark";

const COST = Object.freeze({ maneuver: 1, power: 2, contest: 1, cleanse: 2 });
/** What an attack costs by actor type; a type that is not here cannot buy one. */
const ATTACK_COST = Object.freeze({ rival: 1, nemesis: 2, character: 2 });
/** The Critical Injuries that can be cleansed (crit-automation.js critKey). */
const CLEANSABLE = new Set(["winded", "knockedsenseless", "theendisnigh", "dead"]);
/** ...and those that kill, which is when a Defeated mark goes with them. */
const LETHAL = new Set(["theendisnigh", "dead"]);
/** Qualities whose effect cannot be contested; Burn also goes by its status. */
const NOT_CONTESTABLE = new Set(["burn", "ensnare"]);

/** Statuses that help whoever has them, so there is nothing to contest; Prone is ended by standing up. */
const NOT_AN_AFFLICTION = new Set([
  ...["boost", "upgrade", "success", "advantage"].flatMap((die) => [`starwarsffg-${die}-once`, `starwarsffg-${die}-combat`]),
  ...Object.values(ATTACK_UPGRADE),
  "starwarsffg-pull-force-dark",
  "starwarsffg-pull-force-light",
  "starwarsffg-heavy-cover",
  "starwarsffg-concealed",
  STATUS.cover,
  STATUS.guardedStance,
  STATUS.invisible,
  STATUS.prone,
]);

const NPC_TYPES = ["minion", "rival", "nemesis", "character"];
const DIFFICULTIES = ["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"];

const int = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const t = (key, data) => (data ? game.i18n.format(`SWFFG.GmDestiny.${key}`, data) : game.i18n.localize(`SWFFG.GmDestiny.${key}`));

function isNpc(actor) {
  return !!actor && NPC_TYPES.includes(actor.type) && !actor.hasPlayerOwner;
}

function defeatedCombatants(actor) {
  return activeCombat()?.combatants.filter((combatant) => combatant.actor?.uuid === actor?.uuid && combatant.isDefeated) ?? [];
}

/** The NPCs on offer: those in the running combat, else those on the scene. */
function npcChoices() {
  const found = new Map();
  const add = (actor, name) => {
    if (isNpc(actor) && !found.has(actor.uuid)) found.set(actor.uuid, { actor, name: name || actor.name });
  };
  const combat = activeCombat();
  for (const combatant of combat?.combatants ?? []) add(combatant.actor, combatant.token?.name);
  if (!combat) for (const token of canvas?.scene?.tokens ?? []) add(token.actor, token.name);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

function tokenDocument(actor) {
  return actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
}

function nameOf(actor) {
  return tokenDocument(actor)?.name || actor?.name || "";
}

/** Whether the players are not to know of it. A linked NPC fighting on a scene not in view has only its combatant to tell. */
function isHidden(actor) {
  if (tokenDocument(actor)?.hidden) return true;
  return activeCombat()?.combatants.some((combatant) => combatant.actor?.uuid === actor?.uuid && combatantHidden(combatant)) ?? false;
}

/** Force dice not committed to anything. */
function freeForceDice(actor) {
  const pool = actor?.system?.stats?.forcePool ?? {};
  return Math.max(0, int(pool.max) - int(pool.value));
}

/** The effects a contest may be about: conditions and markers, less Burn and Ensnare and anything helpful. */
function contestable(actor) {
  return temporaryStatusEffects(actor).filter((effect) => {
    if (effect.disabled || effect.statuses?.has?.(CONFIG.specialStatusEffects?.DEFEATED)) return false;
    if ([...(effect.statuses ?? [])].some((id) => NOT_AN_AFFLICTION.has(id))) return false;
    return !effect.statuses?.has?.(STATUS.burning) && !NOT_CONTESTABLE.has(effect.flags?.starwarsffg?.quality);
  });
}

function skillOptions(actor, selected) {
  return Object.entries(actor.system?.skills ?? {})
    .map(([key, skill]) => ({ key, label: game.i18n.localize(skill?.label ?? key) }))
    .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang))
    .map((skill) => `<option value="${escapeHTML(skill.key)}" ${skill.key === selected ? "selected" : ""}>${escapeHTML(skill.label)}</option>`)
    .join("");
}

function difficultyOptions(selected) {
  return DIFFICULTIES.map((name, value) => `<option value="${value}" ${value === selected ? "selected" : ""}>${loc(`SWFFG.Difficulty${name}`)}</option>`).join("");
}

const formGroup = (label, control) => `<div class="form-group"><label>${escapeHTML(label)}</label>${control}</div>`;

export default class GmDestiny extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this.actorUuid = options.actorUuid ?? null;
  }

  static instance = null;

  /** A spend in progress: a second click must not pay twice. */
  static _busy = false;

  static DEFAULT_OPTIONS = {
    id: "ffg-gm-destiny",
    // the Character Pilot's class brings its layout along
    classes: ["starwarsffg", "ffg-character-pilot", "ffg-gm-destiny"],
    tag: "div",
    window: { title: "SWFFG.GmDestiny.Title", icon: "fa-solid fa-dharmachakra", resizable: true },
    position: { width: 440 },
  };

  static get enabled() {
    return game.settings.get("starwarsffg", SETTING);
  }

  /**
   * Open the window (GM).
   * @param {?Actor} [actor]  the NPC to show; the selected token's when left out
   */
  static open(actor = null) {
    if (!game.user.isGM || !this.enabled) return null;
    const picked = actor ?? canvas?.tokens?.controlled?.find((token) => isNpc(token.actor))?.actor;
    this.instance ??= new this();
    if (isNpc(picked)) this.instance.actorUuid = picked.uuid;
    this.instance.render({ force: true });
    return this.instance;
  }

  static refresh() {
    if (this.instance?.rendered) this.instance.render();
  }

  /** @override */
  async close(options) {
    GmDestiny.instance = null;
    return super.close(options);
  }

  get actor() {
    const actor = this.actorUuid ? fromUuidSync(this.actorUuid, { strict: false }) : null;
    if (isNpc(actor)) return actor;
    const first = npcChoices()[0]?.actor ?? null;
    this.actorUuid = first?.uuid ?? null;
    return first;
  }

  /* -------------------------------------------- */
  /*  When                                        */
  /* -------------------------------------------- */

  /** Whoever acted last before the current slot. Slots nobody claimed were passed over. */
  static _previousCombatant(combat) {
    const turns = combat.turns ?? [];
    for (let i = (combat.turn ?? 0) - 1; i >= 0; i--) {
      const claimant = slotClaimant(combat, turns[i]);
      if (claimant) return claimant;
    }
    if (combat.round <= 1) return null;
    for (let i = turns.length - 1; i >= 0; i--) {
      const claimant = slotClaimant(combat, turns[i], combat.round - 1);
      if (claimant) return claimant;
    }
    return null;
  }

  /**
   * Whether this is the end of a player character's turn.
   * @returns {{open: boolean, kind: "none"|"acting"|"ended"|"waiting", name: string}}
   */
  static moment(combat = activeCombat()) {
    if (!combat) return { open: false, kind: "none", name: "" };
    const acting = currentCombatant(combat);
    if (acting?.actor?.hasPlayerOwner) return { open: true, kind: "acting", name: acting.name };
    const previous = this._previousCombatant(combat);
    // without claimable slots the next combatant is up at once, so its turn cannot close the moment
    const open = !!previous?.actor?.hasPlayerOwner && (!acting || !usesSlots(combat));
    return { open, kind: open ? "ended" : "waiting", name: open ? previous.name : "" };
  }

  /** Whether the carousel's button lights up: the moment is here and there is a point to spend. */
  static get ready() {
    return this.enabled && this.moment().open && DestinySession.pool()[SIDE] > 0;
  }

  /** Go ahead now? Outside the moment the GM is asked. */
  static async _confirmMoment() {
    if (this.moment().open) return true;
    const confirmed = await DialogV2.confirm({
      window: { title: t("Title") },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${loc("SWFFG.GmDestiny.NotNow")}</p>`,
      rejectClose: false,
    });
    return confirmed === true;
  }

  /* -------------------------------------------- */
  /*  Paying                                      */
  /* -------------------------------------------- */

  static attackCost(actor) {
    return ATTACK_COST[actor?.type] ?? null;
  }

  static _canPay(cost) {
    const reason = DestinySession.emptyReason(SIDE, cost);
    if (reason) ui.notifications.warn(reason);
    return !reason;
  }

  /**
   * Flip the points and say what they bought. A hidden NPC's line goes to the GMs only; any other has
   * the visibility the GM's rolls have.
   * @returns {Promise<boolean>} whether it was paid
   */
  static async _pay(actor, cost, line) {
    if (!this._canPay(cost)) return false;
    const pool = await DestinySession.spend(SIDE, cost);
    const data = {
      user: game.user.id,
      speaker: { alias: t("Title") },
      content: `<div class="ffg-spend-card">
        <div class="ffg-spend-card-auto"><i class="fa-solid fa-dharmachakra"></i> ${escapeHTML(line)}</div>
        <div class="ffg-spend-card-auto">${escapeHTML(DestinySession.spentText(SIDE, pool, cost))}</div>
      </div>`,
    };
    const message = new ChatMessage.implementation(data);
    message.applyMode(isHidden(actor) ? "gm" : game.settings.get("core", "messageMode"));
    await ChatMessage.implementation.create(message.toObject());
    return true;
  }

  /* -------------------------------------------- */
  /*  Spending                                    */
  /* -------------------------------------------- */

  static _mayAct(actor) {
    if (!turnRestrictions(actor).noAction) return true;
    ui.notifications.warn(game.i18n.format("SWFFG.Pilot.Errors.Staggered", { name: nameOf(actor) }));
    return false;
  }

  static async attack(actor, itemId) {
    const cost = this.attackCost(actor);
    const item = actor.items.get(itemId);
    if (!cost || !item || !this._canPay(cost) || !this._mayAct(actor)) return;
    if (WeaponAmmo.isEmpty(item)) return ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.NoAmmo"));
    if (!(await this._confirmMoment())) return;
    return DiceHelpers.rollItem(item.id, actor, undefined, undefined, {
      onRolled: () => this._pay(actor, cost, t("Line.Attack", { name: nameOf(actor), weapon: item.name })),
    });
  }

  static async maneuver(actor, action) {
    if (!this._canPay(COST.maneuver)) return;
    if (findStatusEffect(actor, STATUS.immobilized)) return ui.notifications.warn(t("Errors.Immobilized", { name: nameOf(actor) }));
    if (!(await this._confirmMoment())) return;
    const label = { aim: "Aim", guarded: "GuardedStance", cover: "TakeCover", "stand-up": "StandUp", assist: "Assist", move: "Move", gear: "Gear" }[action];
    const pay = async () => {
      const line = label ? t("Line.Maneuver", { name: nameOf(actor), maneuver: game.i18n.localize(`SWFFG.Pilot.Maneuver.${label}`) }) : t("Line.OtherManeuver", { name: nameOf(actor) });
      if (!(await this._pay(actor, COST.maneuver, line))) return false;
      // a maneuver is a maneuver: what charges strain for one does so here too (see CharacterPilot.spendManeuver)
      await TalentTactics.onManeuver(actor).catch((err) => CONFIG.logger?.warn?.("Reach For the Sky failed", err));
      await PcForms.onManeuver(actor).catch((err) => CONFIG.logger?.warn?.("Strength of the Ancients failed", err));
      return true;
    };
    if (!label) return pay();
    return CharacterPilot.performManeuver(actor, action, { pay });
  }

  /** Open a check through the roll dialog, paid for once it is rolled. */
  static async _rollCheck(actor, { skill, difficulty, opponent = null, opposingSkill = null, force = 0, title, cost, line, flags = null }) {
    let base = difficulty;
    let upgrades = 0;
    if (opponent) {
      const theirs = opponent.system?.skills?.[opposingSkill];
      const characteristic = int(opponent.system?.characteristics?.[theirs?.characteristic]?.value);
      const rank = int(theirs?.rank);
      base = Math.max(characteristic, rank);
      upgrades = Math.min(characteristic, rank);
    }
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, baseDifficulty: base });
    if (upgrades) rolled.dicePool.upgradeDifficulty(upgrades);
    if (force) rolled.dicePool.force = int(rolled.dicePool.force) + force;
    const label = game.i18n.localize(rolled.label);
    return DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}`,
      rolled.label,
      { name: label, type: "skill" },
      title,
      undefined,
      { messageFlags: flags, onRolled: () => this._pay(actor, cost, line) }
    );
  }

  static async power(actor) {
    if (!this._canPay(COST.power) || !this._mayAct(actor)) return;
    if (!(await this._confirmMoment())) return;
    const powers = actor.items.filter((item) => item.type === "forcepower").sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    const answer = await DialogV2.prompt({
      window: { title: t("Section.Power") },
      classes: ["dialog", "starwarsffg"],
      content: `
        <p class="notes">${loc("SWFFG.GmDestiny.Ask.PowerHint")}</p>
        ${powers.length ? formGroup(t("Ask.Power"), `<select name="power">${powers.map((item) => `<option value="${item.id}">${escapeHTML(item.name)}</option>`).join("")}<option value="">${loc("SWFFG.GmDestiny.Ask.OtherPower")}</option></select>`) : ""}
        ${formGroup(t("Ask.PowerName"), `<input type="text" name="name" placeholder="${loc("SWFFG.GmDestiny.Ask.PowerNameHint")}" />`)}
        ${formGroup(t("Ask.ForceDice"), `<input type="number" name="force" min="1" step="1" value="${Math.max(1, freeForceDice(actor))}" />`)}
        ${formGroup(t("Ask.Skill"), `<select name="skill"><option value="">${loc("SWFFG.GmDestiny.Ask.ForceOnly")}</option>${skillOptions(actor, null)}</select>`)}
        ${formGroup(t("Ask.Difficulty"), `<select name="difficulty">${difficultyOptions(2)}</select>`)}`,
      ok: {
        label: t("Ask.Roll"),
        callback: (_event, button) => {
          const form = button.form.elements;
          return { powerId: form.power?.value ?? "", name: form.name.value.trim(), force: Math.max(1, int(form.force.value)), skill: form.skill.value, difficulty: int(form.difficulty.value) };
        },
      },
      rejectClose: false,
    });
    if (!answer) return;
    const item = actor.items.get(answer.powerId);
    const power = answer.name || item?.name || t("Ask.OtherPower");
    const line = t("Line.Power", { name: nameOf(actor), power });
    if (answer.skill) return this._rollCheck(actor, { ...answer, title: power, cost: COST.power, line });
    // Force dice alone, as the sheet rolls a power
    const { DicePoolFFG } = await import("../dice-pool-ffg.js");
    return DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      new DicePoolFFG({ force: answer.force }),
      `${game.i18n.localize("SWFFG.Rolling")} ${power}`,
      power,
      item ?? { name: power, type: "skill" },
      power,
      undefined,
      { onRolled: () => this._pay(actor, COST.power, line) }
    );
  }

  /** @param {?string} effectId  the effect to be rid of, or none for one the system does not track */
  static async contest(actor, effectId) {
    if (!this._canPay(COST.contest)) return;
    if (!(await this._confirmMoment())) return;
    const effect = effectId ? contestable(actor).find((entry) => entry.id === effectId) : null;
    if (effectId && !effect) return;
    const opponents = [];
    for (const combatant of activeCombat()?.combatants ?? canvas?.scene?.tokens ?? []) {
      const other = combatant.actor;
      if (!other || other.uuid === actor.uuid || !NPC_TYPES.includes(other.type) || opponents.some((entry) => entry.uuid === other.uuid)) continue;
      opponents.push({ uuid: other.uuid, name: combatant.name, pc: other.hasPlayerOwner });
    }
    // the player characters first: it is mostly their effects
    opponents.sort((a, b) => Number(b.pc) - Number(a.pc) || a.name.localeCompare(b.name, game.i18n.lang));
    const held = effect?.statuses?.has?.(STATUS.immobilized);
    const suggested = held ? "Athletics" : "Discipline";
    const answer = await DialogV2.prompt({
      window: { title: effect ? t("Ask.ContestTitle", { effect: effect.name }) : t("Section.Contest") },
      classes: ["dialog", "starwarsffg"],
      content: `
        ${effect ? "" : formGroup(t("Ask.Effect"), `<input type="text" name="name" placeholder="${loc("SWFFG.GmDestiny.Ask.EffectHint")}" />`)}
        ${formGroup(t("Ask.Skill"), `<select name="skill">${skillOptions(actor, suggested)}</select>`)}
        ${formGroup(t("Ask.Opponent"), `<select name="opponent"><option value="">${loc("SWFFG.GmDestiny.Ask.Unopposed")}</option>${opponents.map((entry) => `<option value="${escapeHTML(entry.uuid)}">${escapeHTML(entry.name)}</option>`).join("")}</select>`)}
        ${formGroup(t("Ask.OpposingSkill"), `<select name="opposingSkill">${skillOptions(actor, suggested)}</select>`)}
        ${formGroup(t("Ask.Difficulty"), `<select name="difficulty">${difficultyOptions(2)}</select>`)}
        <p class="notes">${loc("SWFFG.GmDestiny.Ask.ContestHint")}</p>`,
      ok: {
        label: t("Ask.Roll"),
        callback: (_event, button) => {
          const form = button.form.elements;
          return { name: form.name?.value.trim() ?? "", skill: form.skill.value, opponent: form.opponent.value, opposingSkill: form.opposingSkill.value, difficulty: int(form.difficulty.value) };
        },
      },
      rejectClose: false,
    });
    if (!answer) return;
    const name = effect?.name ?? (answer.name || t("Ask.OtherEffect"));
    return this._rollCheck(actor, {
      ...answer,
      opponent: answer.opponent ? await fromUuid(answer.opponent) : null,
      title: t("Ask.ContestTitle", { effect: name }),
      cost: COST.contest,
      line: t("Line.Contest", { name: nameOf(actor), effect: name }),
      flags: effect ? { [FLAG]: { actorUuid: actor.uuid, effectId: effect.id, effect: name } } : null,
    });
  }

  static async cleanse(actor, itemId) {
    const item = actor.items.get(itemId);
    if (!isCrit(item) || !CLEANSABLE.has(critKey(item)) || !this._canPay(COST.cleanse)) return;
    const defeated = LETHAL.has(critKey(item)) ? defeatedCombatants(actor) : [];
    const answer = await DialogV2.wait({
      window: { title: t("Section.Cleanse") },
      classes: ["dialog", "starwarsffg"],
      content: `
        <p>${loc("SWFFG.GmDestiny.Ask.Cleanse", { crit: item.name, name: nameOf(actor), cost: COST.cleanse, side: DestinySession.poolLabel(SIDE) })}</p>
        ${LETHAL.has(critKey(item)) ? `<p class="notes">${loc("SWFFG.GmDestiny.Ask.CleanseLethal")}</p>` : ""}
        ${defeated.length ? formGroup(t("Ask.ClearDefeated"), `<input type="checkbox" name="defeated" checked />`) : ""}`,
      buttons: [
        { action: "yes", icon: "fa-solid fa-dharmachakra", label: t("Ask.CleanseYes"), default: true, callback: (_event, button) => ({ defeated: button.form.elements.defeated?.checked ?? false }) },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
      ],
      rejectClose: false,
    });
    if (!answer || typeof answer !== "object" || !actor.items.has(item.id)) return;
    const line = t("Line.Cleanse", { name: nameOf(actor), crit: item.name });
    if (!(await this._pay(actor, COST.cleanse, line))) return;
    // its effects go with it (crit-automation.js onCritDeleted)
    await item.delete();
    if (answer.defeated) {
      // The status first: a module that keeps the two in step (Monk's Combat Details) deletes it when the
      // combatant changes, and deleting it a second time throws.
      await actor.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { active: false });
      for (const combatant of defeated) if (combatant.defeated) await combatant.update({ defeated: false });
    }
  }

  /* -------------------------------------------- */
  /*  The window                                  */
  /* -------------------------------------------- */

  /** @override */
  async _renderHTML(_context, _options) {
    const root = document.createElement("div");
    root.className = "ffg-pilot-body";
    const actor = this.actor;
    const points = DestinySession.pool()[SIDE];
    const side = DestinySession.poolLabel(SIDE);
    const poolLine = `<div class="ffg-gmd-pool"><i class="fa-solid fa-dharmachakra"></i> ${loc("SWFFG.GmDestiny.Pool", { points, side })}</div>`;
    if (!actor) {
      root.innerHTML = `${poolLine}<p class="notes">${loc("SWFFG.GmDestiny.Errors.NoNpc")}</p>`;
      return root;
    }

    const choices = npcChoices();
    if (!choices.some((entry) => entry.actor.uuid === actor.uuid)) choices.unshift({ actor, name: nameOf(actor) });
    const options = choices
      .map(({ actor: npc, name }) => {
        const type = game.i18n.localize(`TYPES.Actor.${npc.type}`);
        const out = defeatedCombatants(npc).length ? ` - ${t("Defeated")}` : "";
        return `<option value="${escapeHTML(npc.uuid)}" ${npc.uuid === actor.uuid ? "selected" : ""}>${escapeHTML(`${name} (${type})${out}`)}</option>`;
      })
      .join("");

    const down = defeatedCombatants(actor).length > 0;
    const limits = turnRestrictions(actor);
    const button = (action, label, icon, { cost, disabled = false, data = "" }) =>
      `<button type="button" data-gmd="${action}" ${data} ${disabled || points < cost ? "disabled" : ""}><i class="${icon}"></i><span>${escapeHTML(label)}</span></button>`;
    const section = (key, icon, cost, body) => `
      <section class="ffg-pilot-section">
        <h3 data-tooltip="${loc(`SWFFG.GmDestiny.Hint.${key}`)}"><i class="${icon}"></i> ${loc(`SWFFG.GmDestiny.Section.${key}`)}${cost ? `<span class="ffg-gmd-cost">${loc("SWFFG.GmDestiny.Cost", { cost, side })}</span>` : ""}</h3>
        ${body}
      </section>`;
    const grid = (buttons, three = false) => `<div class="ffg-pilot-grid${three ? " three" : ""}">${buttons.join("")}</div>`;
    const note = (key) => `<p class="notes">${loc(`SWFFG.GmDestiny.${key}`)}</p>`;

    // attack
    const attackCost = GmDestiny.attackCost(actor);
    const weapons = actor.items.filter((item) => item.type === "weapon" && item.system?.equippable?.carried !== false);
    let attack;
    if (!attackCost) attack = note("Errors.MinionAttack");
    else if (!weapons.length) attack = `<p class="notes">${loc("SWFFG.Pilot.NoWeapons")}</p>`;
    else attack = grid(weapons.map((item) => button("attack", item.name, "fa-solid fa-crosshairs", { cost: attackCost, disabled: down || limits.noAction, data: `data-item-id="${item.id}"` })));

    // maneuver
    const held = !!findStatusEffect(actor, STATUS.immobilized);
    const maneuvers = [
      ["aim", "Aim", "fa-solid fa-crosshairs", false],
      ["guarded", "GuardedStance", "fa-solid fa-shield-halved", !!findStatusEffect(actor, STATUS.guardedStance)],
      ["cover", "TakeCover", "fa-solid fa-shield", !!findStatusEffect(actor, STATUS.cover)],
      ["stand-up", "StandUp", "fa-solid fa-person", !findStatusEffect(actor, STATUS.prone)],
      ["assist", "Assist", "fa-solid fa-handshake-angle", false],
      ["move", "Move", "fa-solid fa-person-walking", false],
      ["gear", "Gear", "fa-solid fa-gun", false],
    ].map(([action, label, icon, off]) => button("maneuver", game.i18n.localize(`SWFFG.Pilot.Maneuver.${label}`), icon, { cost: COST.maneuver, disabled: down || held || off, data: `data-maneuver="${action}"` }));
    maneuvers.push(button("maneuver", t("OtherManeuver"), "fa-solid fa-ellipsis", { cost: COST.maneuver, disabled: down || held, data: `data-maneuver="other"` }));

    // power
    const power = grid([button("power", t("UsePower"), "fa-solid fa-hand-sparkles", { cost: COST.power, disabled: down || limits.noAction })]);

    // contest
    const effects = contestable(actor).map((effect) => button("contest", effect.name, "fa-solid fa-link-slash", { cost: COST.contest, disabled: down, data: `data-effect-id="${effect.id}"` }));
    effects.push(button("contest", t("OtherContest"), "fa-solid fa-ellipsis", { cost: COST.contest, disabled: down }));

    // cleanse: at any time, and for the defeated too
    const crits = actor.items.filter((item) => isCrit(item) && CLEANSABLE.has(critKey(item)));
    const cleanse = crits.length
      ? grid(crits.map((item) => button("cleanse", item.name, "fa-solid fa-user-injured", { cost: COST.cleanse, data: `data-item-id="${item.id}"` })))
      : note("NoCrits");

    const moment = GmDestiny.moment();
    root.innerHTML = `
      <header class="ffg-pilot-header">
        <img src="${escapeHTML(tokenDocument(actor)?.texture?.src ?? actor.img ?? "icons/svg/mystery-man.svg")}" alt="" />
        <div class="ffg-pilot-heading"><select data-gmd-actor aria-label="${loc("SWFFG.GmDestiny.ChooseNpc")}">${options}</select></div>
      </header>
      ${poolLine}
      <div class="ffg-pilot-banner${moment.open ? "" : " blocked"}"><i class="fa-solid ${moment.open ? "fa-bolt" : "fa-hourglass-half"}"></i> ${loc(`SWFFG.GmDestiny.Moment.${moment.kind}`, { name: moment.name })}</div>
      ${section("Attack", "fa-solid fa-burst", attackCost, attack)}
      ${section("Maneuver", "fa-solid fa-person-running", COST.maneuver, held ? note("HeldNote") + grid(maneuvers, true) : grid(maneuvers, true))}
      ${section("Power", "fa-solid fa-hand-sparkles", COST.power, power)}
      ${section("Contest", "fa-solid fa-link-slash", COST.contest, grid(effects))}
      ${section("Cleanse", "fa-solid fa-heart-pulse", COST.cleanse, cleanse)}`;
    return root;
  }

  /** @override */
  _replaceHTML(result, content, _options) {
    content.replaceChildren(result);
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.querySelector("[data-gmd-actor]")?.addEventListener("change", (event) => {
      this.actorUuid = event.currentTarget.value;
      this.render();
    });
    for (const control of this.element.querySelectorAll("[data-gmd]")) {
      control.addEventListener("click", (event) => {
        event.preventDefault();
        this._onAction(control.dataset);
      });
    }
  }

  async _onAction(data) {
    const actor = this.actor;
    if (!actor || !game.user.isGM || GmDestiny._busy) return;
    GmDestiny._busy = true;
    try {
      if (data.gmd === "attack") await GmDestiny.attack(actor, data.itemId);
      else if (data.gmd === "maneuver") await GmDestiny.maneuver(actor, data.maneuver);
      else if (data.gmd === "power") await GmDestiny.power(actor);
      else if (data.gmd === "contest") await GmDestiny.contest(actor, data.effectId ?? null);
      else if (data.gmd === "cleanse") await GmDestiny.cleanse(actor, data.itemId);
    } catch (err) {
      console.error("Star Wars FFG | GM Destiny spend failed", err);
      ui.notifications.error(err?.message || game.i18n.localize("SWFFG.Pilot.Errors.Failed"));
    } finally {
      GmDestiny._busy = false;
    }
    if (this.rendered) this.render();
  }

  /* -------------------------------------------- */
  /*  The contest's card                          */
  /* -------------------------------------------- */

  /** The effect a contest's card may still end, for the GM. */
  static _contestOf(message) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    if (!flag || !game.user.isGM || message.flags.starwarsffg.destinyRerolledAs) return null;
    const roll = message.rolls?.find?.((entry) => entry?.ffg && typeof entry.ffg === "object");
    if (!(Number(roll?.ffg?.success) > 0)) return null;
    const effect = fromUuidSync(flag.actorUuid, { strict: false })?.effects?.get(flag.effectId);
    return effect ? { flag, effect } : null;
  }

  /** Called from the system's chat render hook, after the card's content is rewritten. */
  static bindChatMessage(message, html) {
    const content = (html?.[0] ?? html)?.querySelector?.(".message-content");
    if (!content || content.querySelector(END_BUTTON)) return;
    const contest = this._contestOf(message);
    if (!contest) return;
    const actions = document.createElement("div");
    actions.className = "ffg-chat-actions ffg-talent-actions";
    actions.innerHTML = `<button type="button" class="${END_BUTTON.slice(1)}"><i class="fa-solid fa-link-slash"></i> ${loc("SWFFG.GmDestiny.EndEffect", { effect: contest.flag.effect })}</button>`;
    content.append(actions);
  }

  static async _onEndEffect(button) {
    const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
    const contest = this._contestOf(message);
    if (!contest) return ui.notifications.warn(t("Errors.EffectGone"));
    button.disabled = true;
    await contest.effect.delete();
    for (const copy of document.querySelectorAll(`[data-message-id="${CSS.escape(message.id)}"] ${END_BUTTON}`)) copy.remove();
    ui.notifications.info(t("EffectEnded", { effect: contest.flag.effect }));
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** Keep the window in step with the world, and catch the card's button. Call once at ready. */
  static register() {
    if (!game.user.isGM || !this.enabled) return;
    const refresh = foundry.utils.debounce(() => this.refresh(), 50);
    const forActor = (actor) => {
      if (this.instance?.actorUuid && actor?.uuid === this.instance.actorUuid) refresh();
    };
    Hooks.on("controlToken", (token, controlled) => {
      if (!controlled || !this.instance?.rendered || !isNpc(token.actor)) return;
      this.instance.actorUuid = token.actor.uuid;
      refresh();
    });
    Hooks.on("updateActor", forActor);
    for (const hook of ["createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(hook, (doc) => forActor(doc.parent));
    }
    for (const hook of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant", "deleteCombatant", "canvasReady"]) Hooks.on(hook, refresh);
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (DestinySession.WATCHED_SETTINGS.includes(setting?.key)) refresh();
      });
    }

    // one capture-phase listener for the page, ahead of the roll card's own click handling (attack-card-buttons.js)
    const onClick = (event) => {
      const button = typeof event.target?.closest === "function" ? event.target.closest(END_BUTTON) : null;
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      this._onEndEffect(button).catch((err) => console.error("Star Wars FFG | Ending a contested effect failed", err));
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
