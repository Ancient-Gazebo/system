/**
 * Fear checks (Force and Destiny p.327-328; the same rules in Edge of the Empire and Age of Rebellion).
 *
 * The GM picks who faces the fear, how frightening it is (Easy to Formidable, upgraded once to three
 * times for something known to be dangerous, rare or unique) and whether it is a Discipline or a Cool
 * check. Player characters get a roll request (apps/roll-request.js); characters no player owns are
 * rolled at once in the GM's roll dialog. A summary card follows the results as they come in.
 *
 * What a result does, applied as soon as the check is rolled:
 *   - Failure: a setback die on every check until the end of the encounter. With "Conflict instead"
 *     ticked, a character with a Force rating gains Conflict equal to the difficulty instead.
 *   - Threat: 1 strain each. With "Stagger on three threat" ticked, three or more threat stagger the
 *     character for its first turn instead.
 *   - Despair: every check is one difficulty harder until the end of the encounter, and a character
 *     with a Force rating gains Conflict equal to the difficulty.
 *   - Advantage: a boost die on the fear check of another character in the same group, one per advantage.
 *   - Triumph: clears every earlier fear penalty and makes the character immune to fear for the rest of
 *     the encounter.
 * The penalties are markers on the actor (flag `fear`); they go when the combat ends, or when the GM
 * ends a narrative encounter (the Encounter Recovery counter moves on).
 */
import DiceHelpers from "../helpers/dice-helpers.js";
import RollBuilderFFG from "../dice/roll-builder.js";
import RollRequestApp from "./roll-request.js";
import ForcePoints from "../helpers/force-points.js";
import TalentAutomation from "../helpers/talent-automation.js";
import PcAbilities from "../helpers/pc-abilities.js";
import TalentMystic from "../helpers/talent-mystic.js";
import { fearAura } from "../helpers/force-rules.js";
import { payDestiny } from "../helpers/talent-combat.js";
import DestinySession from "../helpers/destiny-session.js";
import { MARKER, applyStatusLocal, strainTrack } from "../helpers/status-effects.js";
import { escapeHTML, loc } from "../helpers/html.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import TalentUpgrades from "../helpers/talent-upgrades.js";
import { applyToTargetActor } from "../helpers/gm-bridge.js";
import CheckOutcome from "../dice/check-outcome.js";

const { ApplicationV2 } = foundry.applications.api;

const SOCKET = "system.starwarsffg";
const RESULT_EVENT = "ffgFearResult";
const BOOST_EVENT = "ffgFearBoost";
const CARD_FLAG = "fearCheck";
const ROLL_FLAG = "fearRoll";
const MARK = { afraid: "ffgFearAfraid", terrified: "ffgFearTerrified" };
const IMMUNE_FLAG = "fearImmune";
const COUNTER = "recoveryEncounter";
const LEVELS = [1, 2, 3, 4, 5];
const SKILLS = ["Discipline", "Cool"];

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));

function encounter() {
  try {
    return Math.max(1, Math.trunc(Number(game.settings.get("starwarsffg", COUNTER))) || 1);
  } catch (err) {
    return 1;
  }
}

/** Every skill's `field`, +1: how a marker adds a die to all checks. */
function allSkills(field) {
  return Object.keys(CONFIG.FFG.skills ?? {}).map((key) => ({ key: `system.skills.${key}.${field}`, type: AE_TYPES.ADD, value: "1" }));
}

/** The online player who owns an actor, if any. */
function playerFor(actor) {
  return game.users.find((user) => user.active && !user.isGM && (user.character?.id === actor.id || actor.testUserPermission?.(user, "OWNER"))) ?? null;
}

export default class FearCheck extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this._state = { selected: new Set(), level: 2, upgrades: 0, skill: "Discipline", label: "", conflictInstead: false, stagger: false, cause: "", destiny: false };
  }

  static instance = null;

  static DEFAULT_OPTIONS = {
    id: "ffg-fear-check",
    classes: ["starwarsffg", "ffg-fear-check"],
    tag: "div",
    window: { title: "SWFFG.FearCheck.Title", icon: "fa-solid fa-face-scream", resizable: true },
    position: { width: 480 },
  };

  static get enabled() {
    return game.settings.get("starwarsffg", "enableFearChecks");
  }

  static open() {
    if (!game.user.isGM || !this.enabled) return null;
    this.instance ??= new this();
    this.instance.render({ force: true });
    return this.instance;
  }

  /** @override */
  async close(options) {
    FearCheck.instance = null;
    return super.close(options);
  }

  /** @returns {boolean} whether a Triumph has made the actor fearless this encounter */
  static immune(actor) {
    // or a drug that leaves no room for fear (helpers/substances.js: Yarrock)
    return Number(actor?.getFlag?.("starwarsffg", IMMUNE_FLAG)) === encounter() || Boolean(actor?.effects?.some?.((effect) => !effect.disabled && effect.flags?.starwarsffg?.fearless));
  }

  /** The characters on offer: every player's character, then the actors of the scene's tokens. */
  _candidates() {
    const out = new Map();
    for (const user of game.users.filter((u) => !u.isGM && u.character)) out.set(user.character.uuid, user.character);
    for (const token of canvas?.tokens?.placeables ?? []) {
      const actor = token.actor;
      if (actor && ["character", "nemesis", "rival", "minion"].includes(actor.type) && !out.has(actor.uuid)) out.set(actor.uuid, actor);
    }
    return [...out.values()];
  }

  /** @override */
  async _renderHTML() {
    const state = this._state;
    const root = document.createElement("div");
    root.className = "ffg-fear-body";
    const candidates = this._candidates();
    // the selected tokens are ticked the first time the window opens
    if (!this._seeded) {
      this._seeded = true;
      for (const token of canvas?.tokens?.controlled ?? []) if (token.actor) state.selected.add(token.actor.uuid);
    }
    const rows = candidates
      .map((actor) => {
        const player = playerFor(actor);
        const immune = FearCheck.immune(actor);
        const note = immune ? loc("SWFFG.FearCheck.Immune") : player ? escapeHTML(player.name) : actor.hasPlayerOwner ? loc("SWFFG.FearCheck.Offline") : loc("SWFFG.FearCheck.GMRolls");
        return `<label class="ffg-fear-row${immune ? " immune" : ""}"><input type="checkbox" data-fear-actor="${escapeHTML(actor.uuid)}" ${state.selected.has(actor.uuid) ? "checked" : ""} />
          <img src="${escapeHTML(actor.img ?? "icons/svg/mystery-man.svg")}" alt="" /><span>${escapeHTML(actor.name)}</span><small>${note}</small></label>`;
      })
      .join("");
    const levels = LEVELS.map((level) => `<option value="${level}" ${level === state.level ? "selected" : ""}>${loc(`SWFFG.FearCheck.Level.${level}`)}</option>`).join("");
    const upgrades = [0, 1, 2, 3].map((value) => `<option value="${value}" ${value === state.upgrades ? "selected" : ""}>${loc(`SWFFG.FearCheck.Upgrades.${value}`)}</option>`).join("");
    const skills = SKILLS.map((skill) => `<option value="${skill}" ${skill === state.skill ? "selected" : ""}>${escapeHTML(game.i18n.localize(CONFIG.FFG.skills?.[skill]?.label ?? skill))}</option>`).join("");
    // Magical Imbalance: whose magic is feared, and a Destiny Point to make it worse (helpers/pc-abilities.js)
    const sources = PcAbilities.fearSources();
    const cause = sources.length
      ? `<div class="form-group"><label>${loc("SWFFG.UniqueAbilities.Fear.Cause")}</label><select name="cause"><option value="">${loc("SWFFG.UniqueAbilities.Fear.Nobody")}</option>${sources.map((source) => `<option value="${escapeHTML(source.uuid)}" ${source.uuid === state.cause ? "selected" : ""}>${escapeHTML(source.name)}</option>`).join("")}</select></div>
        <div class="form-group"><label><input type="checkbox" name="destiny" ${state.destiny ? "checked" : ""} /> ${escapeHTML(game.i18n.format("SWFFG.UniqueAbilities.Fear.Destiny", { count: (sources.find((source) => source.uuid === state.cause) ?? sources[0]).upgrades }))}</label></div>`
      : "";
    root.innerHTML = `
      <section class="ffg-fear-section"><h3>${loc("SWFFG.FearCheck.Who")}</h3><div class="ffg-fear-list">${rows || `<p class="notes">${loc("SWFFG.FearCheck.NoOne")}</p>`}</div></section>
      <section class="ffg-fear-section ffg-fear-form">
        <div class="form-group"><label>${loc("SWFFG.FearCheck.Source")}</label><input type="text" name="label" value="${escapeHTML(state.label)}" placeholder="${loc("SWFFG.FearCheck.SourceHint")}" /></div>
        <div class="form-group"><label>${loc("SWFFG.FearCheck.Difficulty")}</label><select name="level">${levels}</select></div>
        <div class="form-group"><label>${loc("SWFFG.FearCheck.Reputation")}</label><select name="upgrades">${upgrades}</select></div>
        <div class="form-group"><label>${loc("SWFFG.FearCheck.Skill")}</label><select name="skill">${skills}</select></div>
        <div class="form-group"><label><input type="checkbox" name="conflictInstead" ${state.conflictInstead ? "checked" : ""} /> ${loc("SWFFG.FearCheck.ConflictInstead")}</label></div>
        <div class="form-group"><label><input type="checkbox" name="stagger" ${state.stagger ? "checked" : ""} /> ${loc("SWFFG.FearCheck.Stagger")}</label></div>
        ${cause}
      </section>
      <footer class="ffg-fear-footer"><button type="button" data-fear-send><i class="fa-solid fa-face-scream"></i> ${loc("SWFFG.FearCheck.Send")}</button></footer>`;
    return root;
  }

  /** @override */
  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    const state = this._state;
    for (const box of root.querySelectorAll("[data-fear-actor]")) {
      box.addEventListener("change", () => {
        if (box.checked) state.selected.add(box.dataset.fearActor);
        else state.selected.delete(box.dataset.fearActor);
      });
    }
    root.querySelector("[name=label]")?.addEventListener("input", (event) => (state.label = event.currentTarget.value));
    root.querySelector("[name=level]")?.addEventListener("change", (event) => (state.level = n(event.currentTarget.value) || 2));
    root.querySelector("[name=upgrades]")?.addEventListener("change", (event) => (state.upgrades = n(event.currentTarget.value)));
    root.querySelector("[name=skill]")?.addEventListener("change", (event) => (state.skill = event.currentTarget.value));
    root.querySelector("[name=conflictInstead]")?.addEventListener("change", (event) => (state.conflictInstead = event.currentTarget.checked));
    root.querySelector("[name=stagger]")?.addEventListener("change", (event) => (state.stagger = event.currentTarget.checked));
    root.querySelector("[name=cause]")?.addEventListener("change", (event) => (state.cause = event.currentTarget.value));
    root.querySelector("[name=destiny]")?.addEventListener("change", (event) => (state.destiny = event.currentTarget.checked));
    root.querySelector("[data-fear-send]")?.addEventListener("click", () => this._send());
  }

  async _send() {
    const state = this._state;
    const actors = [];
    for (const uuid of state.selected) {
      const actor = await fromUuid(uuid);
      if (actor && !FearCheck.immune(actor)) actors.push(actor);
    }
    if (!actors.length) return ui.notifications.warn(game.i18n.localize("SWFFG.FearCheck.Errors.NoOne"));
    let upgrades = state.upgrades;
    const source = PcAbilities.fearSources().find((entry) => entry.uuid === state.cause);
    if (source && state.destiny && source.upgrades > 0) {
      try {
        const actor = await fromUuid(source.uuid);
        const paid = await payDestiny(actor);
        upgrades += source.upgrades;
        await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-face-scream"></i> ${escapeHTML(`${game.i18n.format("SWFFG.UniqueAbilities.Done.Fear", { name: source.name, count: source.upgrades })} ${DestinySession.spentText(paid.side, paid.pool)}`)}</div></div>` });
      } catch (err) {
        return ui.notifications.warn(err?.message ?? String(err));
      }
    }
    this.close();
    await FearCheck.start(actors, { sourceUuid: source?.uuid ?? null, level: state.level, upgrades, skill: state.skill, label: state.label.trim(), conflictInstead: state.conflictInstead, stagger: state.stagger });
  }

  /* -------------------------------------------- */
  /*  Running a group of checks                   */
  /* -------------------------------------------- */

  /**
   * Ask a group of characters for a fear check. Macro entry point:
   *   game.ffg.FearCheck.start([actor], { level: 3, upgrades: 1, label: "Darth Vader" })
   * The players are asked at once; the GM's own rolls open one after another.
   */
  static async start(actors, { level = 2, upgrades = 0, skill = "Discipline", label = "", conflictInstead = false, stagger = false, sourceUuid = null } = {}) {
    if (!game.user.isGM) return;
    const spec = { level: Math.clamp(n(level) || 2, 1, 5), upgrades: Math.clamp(n(upgrades), 0, 5), skill, label, conflictInstead: !!conflictInstead, stagger: !!stagger, sourceUuid };
    const rows = actors.map((actor) => ({ uuid: actor.uuid, name: actor.name, result: null }));
    const card = await ChatMessage.create({
      speaker: { alias: game.i18n.localize("SWFFG.FearCheck.Title") },
      content: this._cardHTML(spec, rows, 0),
      flags: { starwarsffg: { [CARD_FLAG]: { spec, rows, boost: 0 } } },
    });
    const mine = [];
    const fear = { ...spec, cardId: card.id };
    for (const actor of actors) {
      const player = playerFor(actor);
      if (player && actor.hasPlayerOwner) {
        await RollRequestApp.send({ userId: player.id, actorUuid: actor.uuid, skill, difficulty: spec.level, upgrades: spec.upgrades, label: label || game.i18n.localize("SWFFG.FearCheck.Title"), fear });
      } else mine.push(actor);
    }
    for (const actor of mine) {
      await this.openRoll({ actorUuid: actor.uuid, skill, difficulty: spec.level, upgrades: spec.upgrades, boost: 0, setback: 0, label, fear });
      await RollBuilderFFG.whenFree();
    }
  }

  static _cardHTML(spec, rows, boost) {
    const difficulty = game.i18n.localize(`SWFFG.FearCheck.Level.${spec.level}`);
    const list = rows
      .map((row) => `<li><strong>${escapeHTML(row.name)}</strong>: ${row.result ? escapeHTML(row.result) : `<em>${loc("SWFFG.FearCheck.Waiting")}</em>`}</li>`)
      .join("");
    return `<div class="ffg-spend-card ffg-fear-card">
      <div class="ffg-spend-card-title"><i class="fa-solid fa-face-scream"></i> <strong>${loc("SWFFG.FearCheck.Card.Title", { source: spec.label || game.i18n.localize("SWFFG.FearCheck.Title") })}</strong></div>
      <div class="ffg-spend-card-desc">${(spec.upgrades ? loc("SWFFG.FearCheck.Card.Check", { difficulty, upgrades: spec.upgrades }) : loc("SWFFG.FearCheck.Card.CheckPlain", { difficulty }))}</div>
      <ul class="ffg-fear-results">${list}</ul>
      ${boost ? `<div class="ffg-spend-card-auto"><i class="fa-solid fa-plus"></i> ${loc("SWFFG.FearCheck.Card.Boost", { count: boost })}</div>` : ""}
    </div>`;
  }

  /** The group's summary card. */
  static card(cardId) {
    const message = game.messages.get(cardId);
    return message?.flags?.starwarsffg?.[CARD_FLAG] ? message : null;
  }

  /**
   * Open the roll dialog for one character's fear check (the answer to a roll request, or the GM
   * rolling for an NPC). Boost dice left by earlier advantages in the group are added here.
   */
  static async openRoll(request) {
    const actor = await fromUuid(request.actorUuid);
    if (!actor) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NoActor"));
    if (!actor.isOwner) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NotOwner"));
    const fear = request.fear;
    const card = this.card(fear?.cardId);
    const boost = n(card?.flags?.starwarsffg?.[CARD_FLAG]?.boost) ? 1 : 0;
    // one boost per character: taken off the group's card as the dialog opens
    if (boost) {
      if (game.user.isGM) await this._changeBoost(fear.cardId, -1);
      else game.socket.emit(SOCKET, { event: BOOST_EVENT, cardId: fear.cardId, delta: -1 });
    }

    const skill = actor.system?.skills?.[request.skill] ? request.skill : SKILLS.find((key) => actor.system?.skills?.[key]) ?? request.skill;
    // Confidence makes a Discipline check against fear easier, before the dread upgrades it
    const confidence = TalentAutomation.confidence(actor, skill);
    // Valor / Horrify's Buoy and Bane, from anybody near enough
    const aura = fearAura(actor);
    // Confidence (Improved), Overwhelming Aura (Improved) (helpers/talent-upgrades.js)
    const steady = TalentUpgrades.fear(actor, fear?.label ?? "");
    const assemble = async (overrides) => {
      const assembled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, overrides, baseDifficulty: Math.max(0, n(request.difficulty) - confidence) });
      assembled.dicePool.upgradeDifficulty(n(request.upgrades) + aura.difficulty);
      if (aura.ability) assembled.dicePool.upgrade(aura.ability);
      // Vutalamine (helpers/substances.js)
      const drug = actor.effects.find((effect) => !effect.disabled && effect.flags?.starwarsffg?.fearUpgrade);
      if (drug) assembled.dicePool.upgrade(n(drug.flags.starwarsffg.fearUpgrade));
      assembled.dicePool.boost += n(request.boost) + boost;
      assembled.dicePool.success += steady.success;
      assembled.dicePool.failure += steady.failure;
      assembled.dicePool.setback += n(request.setback);
      return assembled;
    };
    const rolled = await assemble(null);
    const pool = rolled.dicePool;
    const label = game.i18n.localize(rolled.label ?? skill);
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}: ${actor.name}`,
      rolled.label ?? skill,
      { name: label, type: "skill" },
      game.i18n.format("SWFFG.FearCheck.Flavor", { source: fear?.label || game.i18n.localize("SWFFG.FearCheck.Title") }) +
        (confidence ? ` ${game.i18n.format("SWFFG.TalentAutomation.Confidence", { count: confidence })}` : "") +
        [...aura.names, ...steady.names].map((line) => ` (${line})`).join(""),
      undefined,
      {
        rollMode: request.rollMode,
        // Force of Personality rolls Discipline with Presence (helpers/talent-mystic.js)
        ...(TalentMystic.swapsDiscipline(actor, skill) ? { profile: DiceHelpers.buildProfileOptions(actor.system, null, rolled, assemble) } : {}),
        messageFlags: { [ROLL_FLAG]: { actorUuid: actor.uuid, cardId: fear?.cardId ?? null } },
        outcome: { type: "fear", data: { actorUuid: actor.uuid, fear } },
        onRolled: async () => {
          if (steady.used) await applyToTargetActor(actor, { type: "remove-marker", key: steady.used });
        },
      }
    );
  }

  /**
   * Apply a fear check's result to the actor that rolled it. Runs on the roller's client.
   * @param {?object} [previous]  the symbols of the check this one rerolls
   */
  static async apply(actor, fear, roll, previous = null) {
    actor = (await fromUuid(actor.uuid)) ?? actor;
    const ffg = roll?.ffg ?? {};
    const success = n(ffg.success) > 0;
    const threat = n(ffg.threat);
    const despair = n(ffg.despair);
    const triumph = n(ffg.triumph);
    const advantage = n(ffg.advantage);
    const difficulty = n(fear?.level) || 2;
    // "Fear leads to anger" is for player characters who track Conflict (Force users here)
    const forceUser = actor.type === "character" && ForcePoints.isForceUser(actor) && actor.system?.conflict !== undefined;
    const lines = [];
    const update = {};
    let conflict = 0;
    const current = encounter();
    // With "Conflict instead", a failed check costs a Force user Conflict in place of the failure and
    // threat penalties (Force and Destiny p.328).
    const asConflict = !success && !triumph && !!fear?.conflictInstead && forceUser;

    // A triumph cancels the earlier fear penalties, or, when there are none, spares the character any
    // further fear checks this encounter (one or the other, as the rules offer).
    if (triumph) {
      const ids = actor.effects.filter((effect) => Object.values(MARK).includes(effect.flags?.starwarsffg?.tool)).map((effect) => effect.id);
      if (ids.length) {
        await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
        lines.push(game.i18n.localize("SWFFG.FearCheck.Result.TriumphCancel"));
      } else {
        update[`flags.starwarsffg.${IMMUNE_FLAG}`] = current;
        lines.push(game.i18n.localize("SWFFG.FearCheck.Result.Triumph"));
      }
    }

    if (!success && !triumph) {
      if (asConflict) {
        conflict += difficulty;
        lines.push(game.i18n.format("SWFFG.FearCheck.Result.FailureConflict", { count: difficulty }));
      } else {
        await applyStatusLocal(actor, {
          key: MARK.afraid,
          name: game.i18n.format("SWFFG.FearCheck.Marker.Afraid", { source: fear?.label || game.i18n.localize("SWFFG.FearCheck.Title") }),
          img: "icons/svg/terror.svg",
          changes: allSkills("setback"),
          untilEndOfEncounter: true,
          flags: { fear: current },
        });
        lines.push(game.i18n.localize("SWFFG.FearCheck.Result.Failure"));
      }
      // Magical Imbalance: Antiques and cybernetics are struck by Ion once
      const again = Boolean(previous) && !n(previous.success) && !n(previous.triumph);
      const ion = await PcAbilities.fearFailed(actor, fear?.sourceUuid, fear?.cardId, { again }).catch((err) => CONFIG.logger?.warn?.("Magical Imbalance failed", err));
      if (ion) lines.push(ion);
    } else if (success && !triumph) lines.push(game.i18n.localize("SWFFG.FearCheck.Result.Success"));

    if (threat && !asConflict) {
      if (fear?.stagger && threat >= 3) {
        await applyStatusLocal(actor, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.FearCheck.Marker.Staggered"), img: "icons/svg/daze.svg", untilEndOfNextTurn: true });
        lines.push(game.i18n.localize("SWFFG.FearCheck.Result.Staggered"));
      } else {
        const track = strainTrack(actor, true);
        if (track) {
          update[`system.stats.${track}.value`] = (Number(actor.system.stats[track]?.value) || 0) + threat;
          lines.push(game.i18n.format(track === "wounds" ? "SWFFG.FearCheck.Result.ThreatWounds" : "SWFFG.FearCheck.Result.Threat", { count: threat }));
        }
      }
    }

    if (despair) {
      await applyStatusLocal(actor, {
        key: MARK.terrified,
        name: game.i18n.format("SWFFG.FearCheck.Marker.Terrified", { source: fear?.label || game.i18n.localize("SWFFG.FearCheck.Title") }),
        img: "icons/svg/skull.svg",
        changes: allSkills("difficulty"),
        untilEndOfEncounter: true,
        flags: { fear: current },
      });
      lines.push(game.i18n.localize("SWFFG.FearCheck.Result.Despair"));
      if (forceUser) conflict += difficulty;
    }

    if (conflict) {
      update["system.conflict.value"] = (Number(actor.system.conflict?.value) || 0) + conflict;
      if (despair && forceUser) lines.push(game.i18n.format("SWFFG.FearCheck.Result.Conflict", { count: conflict }));
    }
    if (!foundry.utils.isEmpty(update)) await actor.update(update);

    if (advantage) lines.push(game.i18n.format("SWFFG.FearCheck.Result.Advantage", { count: advantage }));
    const summary = lines.join(" ");
    const payload = { cardId: fear?.cardId, actorUuid: actor.uuid, summary, boost: advantage - n(previous?.advantage) };
    if (game.user.isGM) await this._record(payload);
    else game.socket.emit(SOCKET, { event: RESULT_EVENT, ...payload });
  }

  /** Changes to the group cards run one after another: two results landing together would undo each other. */
  static _cardWrites = Promise.resolve();

  static _changeCard(cardId, change) {
    const run = this._cardWrites.then(async () => {
      const message = this.card(cardId);
      if (!message) return;
      const data = foundry.utils.deepClone(message.flags.starwarsffg[CARD_FLAG]);
      change(data);
      await message.update({ content: this._cardHTML(data.spec, data.rows, data.boost), [`flags.starwarsffg.${CARD_FLAG}`]: data });
    });
    this._cardWrites = run.catch(() => null);
    return run;
  }

  /** Write one character's result onto the group's card. Active GM only. */
  static async _record({ cardId, actorUuid, summary, boost }) {
    return this._changeCard(cardId, (data) => {
      const row = data.rows.find((entry) => entry.uuid === actorUuid);
      if (row) row.result = summary || game.i18n.localize("SWFFG.FearCheck.Result.Nothing");
      // less than before after a reroll with fewer advantages
      data.boost = Math.max(0, n(data.boost) + (Number(boost) || 0));
    });
  }

  static async _changeBoost(cardId, delta) {
    return this._changeCard(cardId, (data) => (data.boost = Math.max(0, n(data.boost) + delta)));
  }

  /** Fear penalties left over from an encounter that has ended. Active GM only. */
  static async _sweep() {
    if (!game.users.activeGM?.isSelf) return;
    const current = encounter();
    const isFear = (effect) => Object.values(MARK).includes(effect.flags?.starwarsffg?.tool);
    const actors = new Map();
    for (const actor of game.actors) actors.set(actor.uuid, actor);
    // An unlinked token keeps its own effects in its delta: only build the token's actor when the
    // delta holds a fear marker, rather than for every token in the world.
    for (const scene of game.scenes) {
      for (const token of scene.tokens) {
        if (token.actorLink || !token.delta?.effects?.some?.(isFear)) continue;
        if (token.actor) actors.set(token.actor.uuid, token.actor);
      }
    }
    for (const actor of actors.values()) {
      const ids = actor.effects.filter((effect) => Object.values(MARK).includes(effect.flags?.starwarsffg?.tool) && Number(effect.flags.starwarsffg.fear) < current).map((effect) => effect.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids).catch(() => null);
    }
  }

  /** Socket and the end-of-encounter sweep. Call once at ready. */
  static register() {
    CheckOutcome.define("fear", async ({ actorUuid, fear }, { roll, previous }) => {
      const actor = await fromUuid(actorUuid);
      if (actor) await this.apply(actor, fear, roll, previous);
    });
    game.socket.on(SOCKET, async (data) => {
      if (!game.users.activeGM?.isSelf) return;
      if (data?.event === RESULT_EVENT) await this._record(data);
      else if (data?.event === BOOST_EVENT) await this._changeBoost(data.cardId, Number(data.delta) || 0);
    });
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (setting?.key === `starwarsffg.${COUNTER}`) this._sweep();
      });
    }
  }
}
