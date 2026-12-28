/**
 * Environmental hazards (Edge of the Empire p.213-215), applied by the GM to the selected tokens.
 *
 * Falling (Table 6-9): damage (less soak) and strain by the distance's range band; Long and Extreme
 * falls incapacitate and call for a Critical Injury at +50 / +75. An Average Athletics or Coordination
 * check can soften it: each success takes a point of damage off, each advantage a point of strain, and
 * a triumph shortens the fall by one band. With "Check first" ticked, each character's owner rolls it
 * (through a roll request) before the fall lands; otherwise it lands at once.
 *
 * Ongoing hazards, a marker on the actor (flag `hazard`) that does its work at the start of each of
 * the character's turns, on the active GM (or once per press of Apply a Round, out of combat):
 *   - Fire, acid or a corrosive atmosphere (rating 1-10+): wounds equal to the rating. A Coordination
 *     check (Average on a hard surface, Easy on soft ground) puts fire or acid out; a corrosive
 *     atmosphere only stops when the character leaves it.
 *   - Suffocation: 3 strain. Once past the strain threshold, a Critical Injury every turn.
 *   - Vacuum: 3 wounds a round; the breath runs out after Brawn rounds, then suffocation as well; once
 *     past the wound threshold, a Critical Injury every round.
 *   - Drowning: the breath runs out after Brawn rounds, then suffocation.
 * The Critical Injuries are offered on a card with a Roll Critical Injury button, as Bleeding Out does.
 */
import DiceHelpers from "./dice-helpers.js";
import RollBuilderFFG from "../dice/roll-builder.js";
import { strainTrack } from "./status-effects.js";
import { currentCombatant, turnKey } from "./combat-turns.js";
import { escapeHTML, loc } from "./html.js";
import ItemRules from "./item-rules.js";
import TalentVeterans from "./talent-veterans.js";
import immune from "./immunities.js";
import SceneConditions from "./scene-conditions.js";
import Traits from "./traits.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import CheckOutcome from "../dice/check-outcome.js";

const { ApplicationV2 } = foundry.applications.api;

const FLAG = "hazard";
const CARD_FLAG = "hazardCard";
const ROLL_FLAG = "hazardRoll";
const KINDS = ["falling", "fire", "acid", "corrosive", "suffocation", "vacuum", "drowning"];
const ONGOING = ["fire", "acid", "corrosive", "suffocation", "vacuum", "drowning"];
const ICONS = { fire: "icons/svg/fire.svg", acid: "icons/svg/acid.svg", corrosive: "icons/svg/poison.svg", suffocation: "icons/svg/unconscious.svg", vacuum: "icons/svg/frozen.svg", drowning: "icons/svg/waterfall.svg" };
const FALL = {
  short: { damage: 10, strain: 10, crit: 0 },
  medium: { damage: 30, strain: 20, crit: 0 },
  long: { damage: 0, strain: 30, crit: 50 },
  extreme: { damage: 0, strain: 40, crit: 75 },
};
const BANDS = ["short", "medium", "long", "extreme"];

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));

/** Soak, read the way Apply Damage reads it. */
function soakOf(actor) {
  return n(actor?.system?.stats?.soak?.value);
}

/** The online player who owns an actor, if any. */
function playerFor(actor) {
  return game.users.find((user) => user.active && !user.isGM && actor.testUserPermission?.(user, "OWNER")) ?? null;
}

export default class Hazards extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this._state = { kind: "falling", band: "short", rating: 3, check: true, soft: false };
  }

  static instance = null;

  static DEFAULT_OPTIONS = {
    id: "ffg-hazards",
    classes: ["starwarsffg", "ffg-hazards"],
    tag: "div",
    window: { title: "SWFFG.Hazards.Title", icon: "fa-solid fa-radiation", resizable: true },
    position: { width: 420 },
  };

  static get enabled() {
    return game.settings.get("starwarsffg", "enableHazards");
  }

  static open() {
    if (!game.user.isGM || !this.enabled) return null;
    this.instance ??= new this();
    this.instance.render({ force: true });
    return this.instance;
  }

  /** @override */
  async close(options) {
    Hazards.instance = null;
    return super.close(options);
  }

  /** The actors the tool acts on: the selected tokens', else the targeted ones'. */
  static chosenActors() {
    const tokens = canvas?.tokens?.controlled?.length ? canvas.tokens.controlled : Array.from(game.user.targets ?? []);
    const actors = new Map();
    for (const token of tokens) if (token.actor && token.actor.type !== "vehicle") actors.set(token.actor.uuid, { actor: token.actor, name: token.name });
    return [...actors.values()];
  }

  /** The ongoing hazards on an actor. */
  static markers(actor) {
    return actor?.effects?.filter?.((effect) => !effect.disabled && effect.flags?.starwarsffg?.[FLAG]?.kind) ?? [];
  }

  /** @override */
  async _renderHTML() {
    const state = this._state;
    const root = document.createElement("div");
    root.className = "ffg-hazards-body";
    const chosen = Hazards.chosenActors();
    const kinds = KINDS.map((kind) => `<option value="${kind}" ${kind === state.kind ? "selected" : ""}>${loc(`SWFFG.Hazards.Kind.${kind}`)}</option>`).join("");
    const bands = BANDS.map((band) => `<option value="${band}" ${band === state.band ? "selected" : ""}>${loc(`SWFFG.RangeBands.Band.${band}`)}</option>`).join("");
    const who = chosen.length
      ? chosen
          .map(({ actor, name }) => {
            const active = Hazards.markers(actor).map((effect) => effect.name).join(", ");
            return `<li><strong>${escapeHTML(name)}</strong>${active ? ` <small>(${escapeHTML(active)})</small>` : ""}</li>`;
          })
          .join("")
      : `<li class="notes">${loc("SWFFG.Hazards.SelectTokens")}</li>`;
    const falling = state.kind === "falling";
    const rated = ["fire", "acid", "corrosive"].includes(state.kind);
    root.innerHTML = `
      <section class="ffg-hazards-section"><h3>${loc("SWFFG.Hazards.Who")}</h3><ul class="ffg-hazards-who">${who}</ul></section>
      <section class="ffg-hazards-section">
        <div class="form-group"><label>${loc("SWFFG.Hazards.Hazard")}</label><select name="kind">${kinds}</select></div>
        ${falling ? `<div class="form-group"><label>${loc("SWFFG.Hazards.Distance")}</label><select name="band">${bands}</select></div>
          <div class="form-group"><label><input type="checkbox" name="check" ${state.check ? "checked" : ""} /> ${loc("SWFFG.Hazards.CheckFirst")}</label></div>` : ""}
        ${rated ? `<div class="form-group"><label>${loc("SWFFG.Hazards.Rating")}</label><input type="number" name="rating" min="1" max="20" step="1" value="${state.rating}" /></div>
          <p class="notes">${loc("SWFFG.Hazards.RatingHint")}</p>` : ""}
        <p class="notes">${loc(`SWFFG.Hazards.Explain.${state.kind}`)}</p>
      </section>
      ${SceneConditions.html()}
      <footer class="ffg-hazards-footer">
        <button type="button" data-hazard="apply"><i class="fa-solid fa-radiation"></i> ${loc(falling ? "SWFFG.Hazards.Fall" : "SWFFG.Hazards.Expose")}</button>
        <button type="button" data-hazard="tick"><i class="fa-solid fa-forward-step"></i> ${loc("SWFFG.Hazards.TickRound")}</button>
        <button type="button" data-hazard="clear"><i class="fa-solid fa-broom"></i> ${loc("SWFFG.Hazards.Clear")}</button>
      </footer>`;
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
    root.querySelector("[name=kind]")?.addEventListener("change", (event) => {
      state.kind = event.currentTarget.value;
      this.render();
    });
    root.querySelector("[name=band]")?.addEventListener("change", (event) => (state.band = event.currentTarget.value));
    root.querySelector("[name=check]")?.addEventListener("change", (event) => (state.check = event.currentTarget.checked));
    root.querySelector("[name=rating]")?.addEventListener("input", (event) => (state.rating = Math.max(1, n(event.currentTarget.value))));
    SceneConditions.bind(root);
    for (const button of root.querySelectorAll("[data-hazard]")) {
      button.addEventListener("click", async () => {
        const chosen = Hazards.chosenActors();
        if (!chosen.length) return ui.notifications.warn(game.i18n.localize("SWFFG.Hazards.SelectTokens"));
        try {
          // the players' checks are asked for first: the GM's own open one after another
          const first = (entry) => (playerFor(entry.actor) ? 0 : 1);
          const applied = { ...state };
          for (const { actor } of chosen.sort((a, b) => first(a) - first(b))) {
            if (button.dataset.hazard === "apply") {
              await Hazards.apply(actor, applied);
              if (applied.kind === "falling" && applied.check && !playerFor(actor)) await RollBuilderFFG.whenFree();
            } else if (button.dataset.hazard === "tick") await Hazards.tick(actor, { manual: true });
            else await actor.deleteEmbeddedDocuments("ActiveEffect", Hazards.markers(actor).map((effect) => effect.id));
          }
        } catch (err) {
          console.error("Star Wars FFG | Hazard failed", err);
          ui.notifications.error(err?.message || game.i18n.localize("SWFFG.Hazards.Failed"));
        }
        if (this.rendered) this.render();
      });
    }
  }

  /* -------------------------------------------- */
  /*  Applying                                    */
  /* -------------------------------------------- */

  /**
   * Put a hazard on an actor. Macro entry point:
   *   game.ffg.Hazards.apply(actor, { kind: "fire", rating: 4 })
   *   game.ffg.Hazards.apply(actor, { kind: "falling", band: "medium", check: false })
   */
  static async apply(actor, { kind, band = "short", rating = 3, check = true } = {}) {
    if (kind === "falling") {
      if (!check || Traits.fallsSafely(actor)) return this.fall(actor, band, null);
      const player = playerFor(actor);
      const skill = this.fallSkill(actor);
      const request = { actorUuid: actor.uuid, skill, difficulty: 2 - Traits.easierFall(actor), upgrades: 0, label: game.i18n.format("SWFFG.Hazards.FallLabel", { band: game.i18n.localize(`SWFFG.RangeBands.Band.${band}`) }), hazard: { kind: "falling", band } };
      if (player) {
        const { default: RollRequestApp } = await import("../apps/roll-request.js");
        return RollRequestApp.send({ ...request, userId: player.id });
      }
      return this.openRoll(request);
    }
    if (!ONGOING.includes(kind)) return;
    const safe = this.unharmed(actor, kind);
    if (safe) return this.card(actor, [game.i18n.format("SWFFG.Hazards.Unharmed", { name: actor.name, hazard: game.i18n.localize(`SWFFG.Hazards.Kind.${kind}`) })]);
    const hazard = { kind, rating: ["fire", "acid", "corrosive"].includes(kind) ? Math.max(1, n(rating)) : 0, held: 0, lastTurn: null };
    const name = hazard.rating ? game.i18n.format("SWFFG.Hazards.Marker.Rated", { kind: game.i18n.localize(`SWFFG.Hazards.Kind.${kind}`), rating: hazard.rating }) : game.i18n.localize(`SWFFG.Hazards.Kind.${kind}`);
    const existing = this.markers(actor).find((effect) => effect.flags.starwarsffg[FLAG].kind === kind);
    if (existing) return existing.update({ name, [`flags.starwarsffg.${FLAG}`]: hazard });
    const marker = { name, img: ICONS[kind], disabled: false, changes: [], flags: { starwarsffg: { tool: `ffgHazard-${kind}`, [FLAG]: hazard } } };
    const showAlways = CONST.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS;
    if (showAlways !== undefined) marker.showIcon = showAlways;
    await actor.createEmbeddedDocuments("ActiveEffect", [marker]);
    await this.card(actor, [game.i18n.format("SWFFG.Hazards.Exposed", { name: actor.name, hazard: name })]);
  }

  /** Whether a hazard does nothing to somebody: no lungs, gills, or a drug that keeps fire off (helpers/immunities.js). */
  static unharmed(actor, kind) {
    if (kind === "suffocation") return immune(actor, "breath");
    if (kind === "vacuum") return immune(actor, "vacuum");
    if (kind === "drowning") return immune(actor, "breath") || immune(actor, "water");
    return kind === "fire" && [...(actor.effects ?? [])].some((effect) => !effect.disabled && effect.flags?.starwarsffg?.fireproof);
  }

  /** The better of Athletics and Coordination, as the character would choose. */
  static fallSkill(actor) {
    const skills = actor.system?.skills ?? {};
    const score = (key) => {
      const skill = skills[key];
      if (!skill) return -1;
      const char = Number(actor.system?.characteristics?.[skill.characteristic]?.value) || 0;
      return Math.max(char, n(skill.rank)) * 10 + Math.min(char, n(skill.rank));
    };
    return score("Coordination") > score("Athletics") ? "Coordination" : "Athletics";
  }

  /** Open the softening check for a fall (or putting out fire / acid), on the owner's client. */
  static async openRoll(request) {
    if (request.hazard?.kind === "poison") {
      const { default: Substances } = await import("./substances.js");
      return Substances.openRoll(request);
    }
    const actor = await fromUuid(request.actorUuid);
    if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NotOwner"));
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: request.skill, baseDifficulty: n(request.difficulty) });
    const label = game.i18n.localize(rolled.label ?? request.skill);
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}: ${actor.name}`,
      rolled.label ?? request.skill,
      { name: label, type: "skill" },
      request.label,
      undefined,
      {
        rollMode: request.rollMode,
        messageFlags: { [ROLL_FLAG]: { actorUuid: actor.uuid, ...request.hazard } },
        outcome: { type: "hazard", data: { actorUuid: actor.uuid, hazard: request.hazard } },
      }
    );
  }

  /** @param {object} ctx  see CheckOutcome.define */
  static async _onRolled(actor, hazard, ctx) {
    const { ffg } = ctx;
    if (hazard?.kind === "falling") return this.fall(actor, hazard.band, ffg, ctx);
    if (hazard?.kind === "putOut") {
      if (n(ffg.success) > 0) {
        const marker = this.markers(actor).find((effect) => effect.flags.starwarsffg[FLAG].kind === hazard.of);
        if (marker) await this._write(actor, { deleteEffect: marker.id });
        return this.card(actor, [game.i18n.format("SWFFG.Hazards.PutOut", { name: actor.name, hazard: marker?.name ?? "" })]);
      }
      return this.card(actor, [game.i18n.format("SWFFG.Hazards.NotPutOut", { name: actor.name })]);
    }
  }

  /**
   * Land a fall.
   * @param {Actor} actor
   * @param {string} band  short / medium / long / extreme
   * @param {?object} ffg  the softening check's results, if one was rolled
   * @param {?object} [ctx]  that check's context (dice/check-outcome.js)
   */
  static async fall(actor, band, ffg, ctx = null) {
    actor = (await fromUuid(actor.uuid)) ?? actor;
    let index = Math.max(0, BANDS.indexOf(band));
    const lines = [];
    const glides = Traits.fallsSafely(actor);
    if (glides) return this.card(actor, [game.i18n.format("SWFFG.Traits.Done.glides", { name: actor.name, ability: glides })]);
    if (ffg && n(ffg.triumph) && index > 0) {
      index -= 1;
      lines.push(game.i18n.format("SWFFG.Hazards.Shorter", { band: game.i18n.localize(`SWFFG.RangeBands.Band.${BANDS[index]}`) }));
    }
    // Conditioned (Improved): a Destiny Point to fall fewer bands (helpers/talent-veterans.js)
    // once paid for, it shortens the fall of a reroll as well
    if (ctx?.memo.shorter && index > 0) {
      index = Math.max(0, index - ctx.memo.shorter);
      lines.push(game.i18n.format("SWFFG.Hazards.Shorter", { band: game.i18n.localize(`SWFFG.RangeBands.Band.${BANDS[index]}`) }));
    } else {
      const ask = () => TalentVeterans.shortenFall(actor, index);
      const shorter = await (ctx ? ctx.apart(ask) : ask());
      if (ctx) ctx.memo.shorter = index - shorter.index;
      index = shorter.index;
      lines.push(...shorter.lines);
    }
    // Freerunning (Supreme): one band less, and nothing at all from a short one
    if (TalentAutomation.enabled && talentRanks(actor, "Freerunning (Supreme)") > 0) {
      if (index <= 0) return this.card(actor, [...lines, game.i18n.format("SWFFG.TalentUpgrades.Done.freeFall", { name: actor.name })]);
      index -= 1;
      lines.push(game.i18n.format("SWFFG.Hazards.Shorter", { band: game.i18n.localize(`SWFFG.RangeBands.Band.${BANDS[index]}`) }));
    }
    const row = FALL[BANDS[index]];
    const softDamage = ffg ? n(ffg.success) : 0;
    const softStrain = ffg ? n(ffg.advantage) : 0;
    const stats = actor.system?.stats ?? {};
    const update = {};
    const wounds = n(stats.wounds?.value);
    const threshold = n(stats.wounds?.max);
    const strainKey = strainTrack(actor, true);
    // equipped gear that softens a fall (helpers/item-rules.js: armour's Impact Padding)
    const pad = ItemRules.fallReduction(actor);
    if (pad.names.length) lines.push(game.i18n.format("SWFFG.ItemRules.FallPadding", { items: pad.names.join(", "), damage: pad.damage, strain: pad.strain }));
    const ranks = TalentVeterans.fallRanks(actor);
    if (ranks) {
      pad.damage += ranks;
      pad.strain += ranks;
      lines.push(game.i18n.format("SWFFG.ItemRules.FallPadding", { items: "Conditioned", damage: ranks, strain: ranks }));
    }
    const strain = Math.max(0, row.strain - softStrain - pad.strain);
    let damage = 0;
    if (row.crit) {
      // incapacitated: past the wound threshold
      if (wounds <= threshold) update["system.stats.wounds.value"] = threshold + 1;
      lines.push(game.i18n.format("SWFFG.Hazards.FallIncapacitated", { name: actor.name, bonus: row.crit }));
    } else {
      damage = Math.max(0, row.damage - softDamage - pad.damage - soakOf(actor));
      if (damage) update["system.stats.wounds.value"] = wounds + damage;
      lines.push(game.i18n.format("SWFFG.Hazards.FallDamage", { name: actor.name, damage, soak: soakOf(actor), softened: softDamage }));
    }
    // going past the wound threshold brings a Critical Injury, as any wounds would
    const crossed = !row.crit && wounds <= threshold && wounds + damage > threshold;
    if (crossed) lines.push(game.i18n.format("SWFFG.Hazards.Crossed", { name: actor.name }));
    if (strain && strainKey) {
      const key = `system.stats.${strainKey}.value`;
      update[key] = (Number(update[key] ?? foundry.utils.getProperty(actor, key)) || 0) + strain;
      lines.push(game.i18n.format(strainKey === "wounds" ? "SWFFG.Hazards.FallStrainWounds" : "SWFFG.Hazards.FallStrain", { strain, softened: softStrain }));
    }
    // Surrender and Sacrifice asks a player character first, and rolls this injury itself (helpers/last-stand.js)
    const asked = wounds <= threshold && (row.crit || crossed) && (await this._lastStandAsks(actor));
    if (!foundry.utils.isEmpty(update)) await this._write(actor, { update, downBonus: row.crit ?? 0 });
    const buttons = (row.crit || crossed) && !asked && ["character", "nemesis", "rival"].includes(actor.type) ? [{ action: "crit", bonus: row.crit }] : [];
    await this.card(actor, lines, buttons);
  }

  /* -------------------------------------------- */
  /*  Ongoing hazards                             */
  /* -------------------------------------------- */

  /**
   * One round of every ongoing hazard on an actor: at the start of its turn in combat, or when the GM
   * presses Apply a Round.
   */
  static async tick(actor, { manual = false, key = null } = {}) {
    const markers = this.markers(actor);
    if (!markers.length) return;
    const stats = actor.system?.stats ?? {};
    const brawn = n(actor.system?.characteristics?.Brawn?.value) || 1;
    const lines = [];
    const buttons = [];
    const effectUpdates = [];
    const strainKey = strainTrack(actor, true);
    // past a threshold at the START of the turn: the turn's Critical Injury is due
    const wasOverWounds = n(stats.wounds?.value) > n(stats.wounds?.max);
    const wasOverStrain = strainKey === "strain" ? n(stats.strain?.value) > n(stats.strain?.max) : wasOverWounds;
    let addWounds = 0;
    let addStrain = 0;
    let crits = 0;
    // Meditative Trance: 1 strain or wound a round where others take 3
    const trance = TalentAutomation.enabled && talentRanks(actor, "Meditative Trance") > 0;

    for (const effect of markers) {
      const hazard = { ...effect.flags.starwarsffg[FLAG] };
      if (!manual && key && hazard.lastTurn === key) continue;
      hazard.lastTurn = key;
      const label = effect.name;
      if (["fire", "acid", "corrosive"].includes(hazard.kind)) {
        addWounds += hazard.rating;
        lines.push(game.i18n.format("SWFFG.Hazards.Tick.Rated", { name: actor.name, hazard: label, count: hazard.rating }));
        if (hazard.kind !== "corrosive") buttons.push({ action: "putout", of: hazard.kind });
      }
      if (hazard.kind === "vacuum") {
        addWounds += trance ? 1 : 3;
        lines.push(trance ? game.i18n.format("SWFFG.TalentUpgrades.Done.tranceVacuum", { name: actor.name }) : game.i18n.format("SWFFG.Hazards.Tick.Vacuum", { name: actor.name }));
        if (wasOverWounds) crits += 1;
      }
      let suffocating = hazard.kind === "suffocation";
      if (hazard.kind === "vacuum" || hazard.kind === "drowning") {
        hazard.held = n(hazard.held) + 1;
        if (hazard.held > brawn) suffocating = true;
        else lines.push(game.i18n.format("SWFFG.Hazards.Tick.Breath", { name: actor.name, left: brawn - hazard.held }));
      }
      if (suffocating) {
        addStrain += trance ? 1 : 3;
        lines.push(trance ? game.i18n.format("SWFFG.TalentUpgrades.Done.tranceBreath", { name: actor.name }) : game.i18n.format(strainKey === "wounds" ? "SWFFG.Hazards.Tick.SuffocateWounds" : "SWFFG.Hazards.Tick.Suffocate", { name: actor.name }));
        if (wasOverStrain) crits += 1;
      }
      effectUpdates.push({ _id: effect.id, [`flags.starwarsffg.${FLAG}`]: hazard });
    }
    if (!effectUpdates.length) return;

    // an adversary without a strain track takes the strain as wounds
    if (strainKey === "wounds") {
      addWounds += addStrain;
      addStrain = 0;
    }
    // going past the wound threshold this round brings its own Critical Injury, as any wounds would
    if (!wasOverWounds && n(stats.wounds?.value) + addWounds > n(stats.wounds?.max)) {
      // unless Surrender and Sacrifice asks a player character about it (helpers/last-stand.js)
      if (!(await this._lastStandAsks(actor))) crits += 1;
      lines.push(game.i18n.format("SWFFG.Hazards.Crossed", { name: actor.name }));
    }
    const update = {};
    if (addWounds) update["system.stats.wounds.value"] = n(stats.wounds?.value) + addWounds;
    if (addStrain && strainKey) update[`system.stats.${strainKey}.value`] = n(stats[strainKey]?.value) + addStrain;
    for (let i = 0; i < crits; i++) buttons.push({ action: "crit", bonus: 0 });
    if (crits) lines.push(game.i18n.format("SWFFG.Hazards.Tick.Crit", { name: actor.name, count: crits }));
    await this._write(actor, { update, effects: effectUpdates });
    await this.card(actor, lines, ["character", "nemesis", "rival"].includes(actor.type) ? buttons : buttons.filter((button) => button.action !== "crit"));
  }

  /** Whether going past the threshold brings the Surrender and Sacrifice card, with the Critical Injury on it. */
  static async _lastStandAsks(actor) {
    const { default: LastStand } = await import("./last-stand.js");
    return LastStand.asks(actor);
  }

  /** Every write lands on the GM's client or an owner's. `downBonus`: a fall's bonus to the Critical Injury of going down. */
  static async _write(actor, { update = null, effects = null, deleteEffect = null, downBonus = 0 }) {
    if (!actor.isOwner) {
      game.socket.emit("system.starwarsffg", { event: "ffgHazardWrite", actorUuid: actor.uuid, update, effects, deleteEffect, downBonus });
      return;
    }
    if (update && !foundry.utils.isEmpty(update)) await actor.update(update, downBonus ? { ffgDownBonus: downBonus } : {});
    if (effects?.length) await actor.updateEmbeddedDocuments("ActiveEffect", effects);
    if (deleteEffect && actor.effects.has(deleteEffect)) await actor.deleteEmbeddedDocuments("ActiveEffect", [deleteEffect]);
  }

  /** A card for the table: what the hazard did, and the buttons it leaves (crit, put out). */
  static async card(actor, lines, buttons = []) {
    const buttonHtml = buttons
      .map((button, index) => {
        const label = button.action === "crit" ? game.i18n.format("SWFFG.Hazards.RollCrit", { bonus: button.bonus ? ` +${button.bonus}` : "" }) : game.i18n.localize(`SWFFG.Hazards.PutOutButton.${button.of}`);
        return `<button type="button" data-hazard-card="${button.action}" data-index="${index}"><i class="fa-solid ${button.action === "crit" ? "fa-user-injured" : "fa-fire-extinguisher"}"></i> ${escapeHTML(label)}</button>`;
      })
      .join("");
    await ChatMessage.create({
      speaker: { alias: game.i18n.localize("SWFFG.Hazards.Title") },
      content: `<div class="starwarsffg ffg-crit-auto-card ffg-hazard-card">
        <header class="ffg-crit-auto-header"><i class="fa-solid fa-radiation"></i><span>${escapeHTML(actor.name)}</span></header>
        <ul class="ffg-crit-auto-done">${lines.map((line) => `<li><i class="fa-solid fa-check"></i> ${escapeHTML(line)}</li>`).join("")}</ul>
        ${buttonHtml ? `<div class="ffg-crit-auto-buttons">${buttonHtml}</div>` : ""}
      </div>`,
      flags: { starwarsffg: { [CARD_FLAG]: { actorUuid: actor.uuid, buttons } } },
    });
  }

  /** The card buttons, handled once for the page. */
  static async _onClick(event) {
    const button = typeof event.target?.closest === "function" ? event.target.closest("[data-hazard-card]") : null;
    if (!button) return;
    const message = game.messages?.get(button.closest("[data-message-id]")?.dataset.messageId);
    const data = message?.flags?.starwarsffg?.[CARD_FLAG];
    if (!data) return;
    event.preventDefault();
    event.stopPropagation();
    const entry = data.buttons?.[Number(button.dataset.index)];
    const actor = await fromUuid(data.actorUuid);
    if (!entry || !actor) return ui.notifications.warn(game.i18n.localize("SWFFG.ApplyCrit.TargetGone"));
    if (entry.action === "crit") {
      if (!game.user.isGM && !actor.isOwner) return;
      const { ApplyCrit } = await import("./apply-crit.js");
      return ApplyCrit.openRoller(actor, { bonus: n(entry.bonus) });
    }
    if (entry.action === "putout") {
      if (!actor.isOwner) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NotOwner"));
      return this.openRoll({ actorUuid: actor.uuid, skill: "Coordination", difficulty: 2, label: game.i18n.localize(`SWFFG.Hazards.PutOutButton.${entry.of}`), hazard: { kind: "putOut", of: entry.of } });
    }
  }

  /** Turn starts, the card buttons and forwarded writes. Call once at ready. */
  static register() {
    CheckOutcome.define("hazard", async ({ actorUuid, hazard }, ctx) => {
      const actor = await fromUuid(actorUuid);
      if (actor) await this._onRolled(actor, hazard, ctx);
    });
    document.addEventListener("click", (event) => this._onClick(event), { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", (event) => this._onClick(event), { capture: true }));
    // actor uuid -> the turn last handled. Two combat updates in quick succession (a slot claim and a
    // flag) would otherwise both see the turn as new before the first one's marker update lands.
    const handled = new Map();
    Hooks.on("updateCombat", async (combat) => {
      if (!this.enabled || !game.users.activeGM?.isSelf || !combat?.started) return;
      const actor = currentCombatant(combat)?.actor;
      if (!actor || !this.markers(actor).length) return;
      const key = turnKey(combat);
      if (handled.get(actor.uuid) === key) return;
      handled.set(actor.uuid, key);
      try {
        await this.tick(actor, { key });
      } catch (err) {
        console.warn("Star Wars FFG | Hazard turn effects failed", err);
      }
    });
    game.socket.on("system.starwarsffg", async (data) => {
      if (data?.event !== "ffgHazardWrite" || !game.users.activeGM?.isSelf) return;
      const actor = await fromUuid(data.actorUuid);
      if (!actor) return;
      // only hazard markers may be changed or removed this way
      const isHazard = (id) => !!actor.effects.get(id)?.flags?.starwarsffg?.[FLAG];
      const effects = (data.effects ?? []).filter((entry) => isHazard(entry?._id));
      const deleteEffect = data.deleteEffect && isHazard(data.deleteEffect) ? data.deleteEffect : null;
      const allowed = {};
      for (const [path, value] of Object.entries(data.update ?? {})) if (/^system\.stats\.(wounds|strain)\.value$/.test(path)) allowed[path] = value;
      await this._write(actor, { update: allowed, effects, deleteEffect, downBonus: n(data.downBonus) });
    });
  }
}
