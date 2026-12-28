/**
 * Situational attack modifiers, read off the map when an attack's roll dialog opens.
 *
 * Personal attacks (setting enableAttackModifiers, Edge of the Empire p.210-213, Age of Rebellion p.207):
 *   - A ranged attack made while an enemy is engaged with the attacker: +1 difficulty with Ranged
 *     (Light), +2 with Ranged (Heavy). Gunnery cannot be used at all while engaged; the dialog says so.
 *   - A prone target: a boost die on a Melee / Brawl / Lightsaber attack, a setback die on a ranged one.
 *   - A prone attacker: a setback die on its own melee attacks.
 *   - A concealed target (the Concealed status, one stack per die): setback dice on ranged attacks.
 *   - Size: a target whose silhouette is 2 or more larger than the attacker's makes the attack one
 *     difficulty easier; 2 or more smaller, one harder.
 * The table has ruled out the rule that shooting at a target engaged with an ally upgrades the
 * difficulty, so that one is not here.
 *
 * What changes the engaged penalty (matched by name, from the world's data set):
 *   - Unerring Shot (talent): no engaged penalty at all.
 *   - Panic Pistol, Ascian Throwing Dagger (weapons): no engaged penalty with that weapon.
 *   - Forearm Grip (attachment): Ranged (Heavy) is +1 instead of +2.
 *   - A weapon's Sheet Options "Engaged Penalty" (normal / reduced by 1 / none), for anything else.
 *   - Dynamic Fire (talent): a tick box in the roll dialog, 2 strain to reduce the penalty by 1.
 *   - It's Personal (talent): a tick box in the roll dialog, 2 strain to fire Gunnery at an opponent
 *     engaged with the character, from a Hard base difficulty.
 * The tick boxes change the dice at once; their strain is charged when the roll is made.
 *
 * Targets that have not acted yet this encounter (helpers/first-strike.js):
 *   - Quick Strike (talent): a boost die per rank.
 *   - Sorry About the Mess (talent): noted here; the Critical rating is lowered when the roll is made.
 *   - Shoot First (talent): a tick box, offered when the targets HAVE acted, that counts them as not
 *     having acted for this attack (the boosts go on at once; Sorry About the Mess follows at the roll).
 *
 * Talent Automation (helpers/talent-automation.js, its own setting): Exploit Weakness's two boost dice
 * against weakened targets and Design Flaw's advantage against droids, every target counting.
 *
 * Ship weapons (setting enableShipSilhouetteDifficulty, Age of Rebellion Table 7-5): the difficulty
 * comes from the firing vessel's silhouette against the target's, not from range: Average within one
 * silhouette either way, Easy when the target is 2 or more bigger, Hard / Daunting / Formidable when it
 * is 2 / 3 / 4+ smaller.
 *
 * With several targets the hardest one sets the difficulty, as with range. Prone and concealment count
 * only when every target has them, so a boost is never given for one prone target among several.
 */
import SceneConditions from "./scene-conditions.js";
import RangeBands from "./range-bands.js";
import { STATUS, findStatusEffect, stackCount, strainTrack } from "./status-effects.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { escapeHTML } from "./html.js";
import { QUICK_STRIKE, SHOOT_FIRST, SHOOT_FIRST_OPTION, SORRY_ABOUT_THE_MESS, allFresh } from "./first-strike.js";
import TalentAutomation from "./talent-automation.js";
import TalentReactions from "./talent-reactions.js";
import TalentUpgrades from "./talent-upgrades.js";
import GearRules from "./gear-rules.js";
import CreatureSize from "./creature-size.js";
import { workingAttachments } from "./working-attachments.js";

/** Concealment's status; each stack is one setback die, at most three. */
export const CONCEALED = "starwarsffg-concealed";
const MAX_CONCEALMENT = 3;
const DIFFICULTY_NAMES = ["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"];

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Weapons that ignore the engaged penalty, and attachments that reduce it, by normalized name. */
const NO_ENGAGED_PENALTY = ["panicpistol", "ascianthrowingdagger"];
const GRIP_ATTACHMENTS = ["forearmgrip"];
/** The weapon Sheet Option: 0 normal, 1 reduced by one, 2 none. */
const PENALTY_OPTION = "engagedPenalty";

/** Ranks of a talent an actor has, from every specialization tree and talent item (by name). */
function talentRanks(actor, name) {
  const wanted = normalize(name);
  let ranks = 0;
  for (const talent of actor?.talentList ?? []) {
    if (normalize(talent?.name) !== wanted) continue;
    const rank = Number(talent.rank);
    ranks += Number.isFinite(rank) ? Math.max(0, rank) : 1;
  }
  return ranks;
}

/** @returns {?("ranged"|"melee")} the kind of attack a skill makes, by name */
function skillKind(skill) {
  const key = normalize(skill);
  if (["rangedlight", "rangedheavy", "gunnery"].includes(key)) return "ranged";
  if (["melee", "brawl", "lightsaber"].includes(key)) return "melee";
  return null;
}

/** A token's silhouette: a vehicle's own, a creature's if one is on record (helpers/creature-size.js), else its footprint (a 2x2 token counts as 2). */
export function silhouetteOf(actor, token = null) {
  const recorded = Number(actor?.system?.stats?.silhouette?.value);
  if (actor?.type === "vehicle" && Number.isFinite(recorded)) return recorded;
  const creature = CreatureSize.recorded(actor);
  if (creature !== null) return creature;
  const doc = token?.document ?? token ?? actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0] ?? null;
  const footprint = Math.max(Number(doc?.width) || 1, Number(doc?.height) || 1);
  // a token under a full space is a small creature: silhouette 0
  if (footprint < 1) return 0;
  return Math.max(1, Math.floor(footprint));
}

function isDefeated(actor) {
  const defeated = CONFIG.specialStatusEffects?.DEFEATED;
  return !!defeated && !!actor?.statuses?.has?.(defeated);
}

const difficultyName = (value) => game.i18n.localize(`SWFFG.Difficulty${DIFFICULTY_NAMES[Math.clamp(value, 0, 5)]}`);

export default class AttackModifiers {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableAttackModifiers");
  }

  static get shipEnabled() {
    return game.settings.get("starwarsffg", "enableShipSilhouetteDifficulty");
  }

  /**
   * Enemies engaged with a token: tokens of the opposite side, in view, not defeated, within the
   * Engaged band.
   * @param {Token} token
   * @returns {Token[]}
   */
  static engagedEnemies(token) {
    const side = token?.document?.disposition;
    const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
    if (side !== FRIENDLY && side !== HOSTILE) return [];
    const enemy = side === FRIENDLY ? HOSTILE : FRIENDLY;
    return (canvas?.tokens?.placeables ?? []).filter((other) => {
      if (other === token || other.document?.disposition !== enemy || !other.actor) return false;
      if (other.document.hidden || isDefeated(other.actor)) return false;
      return RangeBands.measure(token, other).band === "engaged";
    });
  }

  /**
   * What the situation does to a personal weapon attack.
   * @param {?Actor} actor  the attacker (a token actor for an unlinked token)
   * @param {?Item} item    the weapon
   * @returns {?{difficulty: number, boost: number, setback: number, advantage: number, lines: string[], warnings: string[]}}
   *   difficulty is a change to the base difficulty; null when nothing applies
   */
  static personal(actor, item, { base = 2 } = {}) {
    try {
      if (!this.enabled || item?.type !== "weapon") return null;
      const kind = skillKind(item.system?.skill?.value ?? item.system?.skill);
      if (!kind) return null;
      const token = RangeBands.tokenFor(actor);
      if (!token) return null;
      const targets = RangeBands._targets(token);
      const skill = normalize(item.system?.skill?.value ?? item.system?.skill);
      const out = { difficulty: 0, boost: 0, setback: 0, advantage: 0, lines: [], warnings: [], options: [] };
      const t = (key, data) => game.i18n.format(`SWFFG.AttackModifiers.${key}`, data ?? {});

      // firing while engaged
      if (kind === "ranged") {
        const engaged = this.engagedEnemies(token);
        if (engaged.length) {
          const names = engaged.map((other) => other.name).join(", ");
          if (skill === "gunnery") {
            // It's Personal: Gunnery at an opponent engaged with the character, for 2 strain, from Hard
            const personal = targets.length > 0 && targets.every((target) => engaged.includes(target)) && talentRanks(actor, "It's Personal") > 0;
            if (personal) {
              out.options.push({ key: "itsPersonal", name: "It's Personal", label: t("Option.ItsPersonal"), strain: 2, difficulty: 3 - base, actorUuid: actor.uuid });
              out.lines.push(t("ItsPersonalOffered", { names }));
            } else out.warnings.push(t("EngagedGunnery", { names }));
          } else {
            const penalty = this.engagedPenalty(actor, item, skill);
            if (penalty.value > 0) {
              out.difficulty += penalty.value;
              out.lines.push(t("Engaged", { names, count: penalty.value, reasons: penalty.reasons.length ? ` (${penalty.reasons.join(", ")})` : "" }));
              if (talentRanks(actor, "Dynamic Fire") > 0) {
                out.options.push({ key: "dynamicFire", name: "Dynamic Fire", label: t("Option.DynamicFire"), strain: 2, difficulty: -1, actorUuid: actor.uuid });
              }
            } else out.lines.push(t("EngagedIgnored", { names, reasons: penalty.reasons.join(", ") }));
          }
        }
      }

      // the attacker lying down
      if (kind === "melee" && findStatusEffect(actor, STATUS.prone)) {
        out.setback += 1;
        out.lines.push(t("AttackerProne"));
      }

      if (targets.length) {
        // prone, only when every target is
        if (targets.every((target) => findStatusEffect(target.actor, STATUS.prone))) {
          if (kind === "melee") {
            out.boost += 1;
            out.lines.push(t("TargetProneMelee"));
          } else {
            out.setback += 1;
            out.lines.push(t("TargetProneRanged"));
          }
        }

        // concealment, the least any target has
        if (kind === "ranged") {
          const dice = Math.min(MAX_CONCEALMENT, ...targets.map((target) => Math.max(SceneConditions.concealment, stackCount(findStatusEffect(target.actor, CONCEALED)))));
          if (dice > 0) {
            out.setback += dice;
            out.lines.push(t("Concealed", { count: dice }));
          }
        }

        // targets that have not acted yet this encounter, or Shoot First to count them so
        const quick = talentRanks(actor, QUICK_STRIKE);
        const mess = talentRanks(actor, SORRY_ABOUT_THE_MESS) > 0;
        if (quick > 0 || mess) {
          if (allFresh(targets)) {
            if (quick > 0) {
              out.boost += quick;
              out.lines.push(t("QuickStrike", { count: quick }));
            }
            if (mess) out.lines.push(t("SorryAboutTheMess"));
          } else if (talentRanks(actor, SHOOT_FIRST) > 0) {
            out.options.push({ key: SHOOT_FIRST_OPTION, name: SHOOT_FIRST, label: t("Option.ShootFirst"), strain: 0, difficulty: 0, boost: quick, actorUuid: actor.uuid });
          }
        }

        // the attacker's talents against these targets (Exploit Weakness, Design Flaw)
        const talents = TalentAutomation.attack(actor, targets);
        out.boost += talents.boost;
        out.advantage += talents.advantage;
        out.lines.push(...talents.lines);

        // size, the hardest target
        const own = silhouetteOf(actor, token);
        let worst = null;
        for (const target of targets) {
          const theirs = Math.max(0, silhouetteOf(target.actor, target) - TalentUpgrades.wily(target));
          const delta = theirs >= own + 2 ? -1 : theirs <= own - 2 ? 1 : 0;
          if (!worst || delta > worst.delta) worst = { delta, theirs, name: target.name };
        }
        if (worst?.delta) {
          out.difficulty += worst.delta;
          out.lines.push(t(worst.delta < 0 ? "SizeLarger" : "SizeSmaller", { target: worst.name, theirs: worst.theirs, own }));
        }
      }

      if (!out.difficulty && !out.boost && !out.setback && !out.advantage && !out.warnings.length && !out.lines.length && !out.options.length) return null;
      return out;
    } catch (err) {
      CONFIG.logger?.warn?.("Attack modifiers: could not read the situation", err);
      return null;
    }
  }

  /**
   * The difficulty firing a Ranged (Light) or Ranged (Heavy) weapon while engaged adds, after what
   * the character and the weapon do to it.
   * @returns {{value: number, reasons: string[]}}
   */
  static engagedPenalty(actor, item, skill) {
    const reason = (key) => game.i18n.localize(`SWFFG.AttackModifiers.Reason.${key}`);
    const reasons = [];
    let value = skill === "rangedheavy" ? 2 : 1;
    const option = Number(item?.flags?.starwarsffg?.config?.[PENALTY_OPTION]) || 0;
    if (talentRanks(actor, "Unerring Shot") > 0) return { value: 0, reasons: [reason("UnerringShot")] };
    if (NO_ENGAGED_PENALTY.includes(normalize(item?.name))) return { value: 0, reasons: [item.name] };
    if (option === 2) return { value: 0, reasons: [reason("SheetOption")] };
    if (option === 1) {
      value -= 1;
      reasons.push(reason("SheetOption"));
    }
    if (skill === "rangedheavy") {
      const grip = workingAttachments(item).find((attachment) => GRIP_ATTACHMENTS.includes(normalize(attachment?.name)));
      if (grip) {
        value -= 1;
        reasons.push(grip.name);
      }
    }
    return { value: Math.max(0, value), reasons };
  }

  /* -------------------------------------------- */
  /*  Roll dialog tick boxes                      */
  /* -------------------------------------------- */

  /**
   * The talents' tick boxes (Dynamic Fire, It's Personal) in the roll dialog. Ticking one changes the
   * difficulty at once; the change actually made is remembered, so unticking takes back exactly that.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    const options = app?.attackOptions;
    if (!options?.length) return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-attack-options")) return;
    app._attackChoices ??= {};
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-attack-options";
    panel.innerHTML = options
      .map((option) => `<label class="ffg-quality-autofire"><input type="checkbox" data-attack-option="${escapeHTML(option.key)}" ${option.key in app._attackChoices ? "checked" : ""} /> ${escapeHTML(option.label)}</label>`)
      .join("");
    anchor.before(panel);
    for (const input of panel.querySelectorAll("[data-attack-option]")) {
      input.addEventListener("change", (event) => {
        const option = options.find((entry) => entry.key === input.dataset.attackOption);
        if (!option) return;
        if (event.currentTarget.checked && !(option.key in app._attackChoices)) {
          const before = app.dicePool.difficulty;
          app.dicePool.difficulty = Math.max(0, before + option.difficulty);
          app._attackChoices[option.key] = app.dicePool.difficulty - before;
          // Shoot First brings Quick Strike's boost dice with it
          if (option.boost) app.dicePool.boost += option.boost;
        } else if (!event.currentTarget.checked && option.key in app._attackChoices) {
          app.dicePool.difficulty = Math.max(0, app.dicePool.difficulty - app._attackChoices[option.key]);
          if (option.boost) app.dicePool.boost = Math.max(0, app.dicePool.boost - option.boost);
          delete app._attackChoices[option.key];
        }
        app._initializeInputs(html);
      });
    }
  }

  /** After the roll dialog rebuilt its pool (a skill swap): put the ticked options' dice back. */
  static reapply(app) {
    for (const key of Object.keys(app?._attackChoices ?? {})) {
      const option = app.attackOptions?.find((entry) => entry.key === key);
      if (!option) continue;
      const before = app.dicePool.difficulty;
      app.dicePool.difficulty = Math.max(0, before + option.difficulty);
      app._attackChoices[key] = app.dicePool.difficulty - before;
      if (option.boost) app.dicePool.boost += option.boost;
    }
  }

  /** Once the roll is made: charge the strain of the ticked options, and say so. */
  static async afterRoll(app, message) {
    const chosen = (app?.attackOptions ?? []).filter((option) => option.key in (app._attackChoices ?? {}));
    for (const option of chosen) {
      const actor = option.actorUuid ? await fromUuid(option.actorUuid) : null;
      const track = strainTrack(actor, true);
      if (!actor || !track || !option.strain) continue;
      await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: option.strain });
      const data = {
        speaker: message?.speaker ?? ChatMessage.getSpeaker({ actor }),
        content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(game.i18n.format(track === "wounds" ? "SWFFG.AttackModifiers.PaidWounds" : "SWFFG.AttackModifiers.Paid", { name: actor.name, option: option.name ?? option.label, count: option.strain }))}</div></div>`,
      };
      const whisper = (message?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
      if (whisper.length) data.whisper = whisper;
      await ChatMessage.create(data);
    }
  }

  /**
   * A ship weapon's difficulty from the silhouettes (Age of Rebellion Table 7-5).
   * @param {number} firing  the firing vessel's silhouette
   * @param {number} target  the target's silhouette
   * @returns {number} difficulty dice
   */
  static shipDifficulty(firing, target) {
    const larger = firing - target;
    if (larger <= -2) return 1;
    if (larger >= 4) return 5;
    if (larger === 3) return 4;
    if (larger === 2) return 3;
    return 2;
  }

  /**
   * A ship weapon attack's starting difficulty against the user's targets.
   * @param {?Actor} vehicle  the firing vehicle
   * @returns {?{difficulty: number, lines: string[], warnings: string[]}} null without a target
   */
  static ship(vehicle) {
    try {
      if (!this.shipEnabled || vehicle?.type !== "vehicle") return null;
      const targets = Array.from(game.user.targets ?? []).filter((target) => target?.actor && target.actor.uuid !== vehicle.uuid);
      if (!targets.length) return null;
      const firing = silhouetteOf(vehicle);
      let worst = null;
      for (const target of targets) {
        // Fire Control on the firing vessel, Tricky Target on the target's pilot (helpers/talent-reactions.js)
        const theirs = Math.max(0, silhouetteOf(target.actor, target) + TalentReactions.silhouetteShift(vehicle, target.actor) - GearRules.smaller(target.actor));
        const difficulty = this.shipDifficulty(firing, theirs);
        if (!worst || difficulty > worst.difficulty) worst = { difficulty, theirs, name: target.name };
      }
      const key = targets.length > 1 ? "ShipHardest" : "Ship";
      return {
        difficulty: worst.difficulty,
        lines: [game.i18n.format(`SWFFG.AttackModifiers.${key}`, { target: worst.name, theirs: worst.theirs, own: firing, difficulty: difficultyName(worst.difficulty) })],
        warnings: [],
      };
    } catch (err) {
      CONFIG.logger?.warn?.("Attack modifiers: could not compare silhouettes", err);
      return null;
    }
  }

  /**
   * One notice for the roll dialog out of several (range, the situation): their lines and warnings in
   * order. null when none has anything to say.
   * @param {...?{lines?: string[], warnings?: string[]}} notices
   */
  static mergeNotices(...notices) {
    const present = notices.filter(Boolean);
    if (!present.length) return null;
    return {
      lines: present.flatMap((notice) => notice.lines ?? []),
      warnings: present.flatMap((notice) => notice.warnings ?? []),
    };
  }

  /** The Concealed status's Stealth bonus: one boost per stack on the skills named Stealth. */
  static concealedChanges(skills, type) {
    return Object.keys(skills ?? {})
      .filter((key) => normalize(key) === "stealth")
      .map((key) => ({ key: `system.skills.${key}.boost`, type, value: "1" }));
  }
}
