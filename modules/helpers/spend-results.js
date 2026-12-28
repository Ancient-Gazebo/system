/**
 * Spend Results.
 *
 * Every roll card that came up with advantage, threat, triumph or despair gets a strip showing what
 * is still unspent and a Spend button. The dialog behind it lists what those results can buy -
 * the standard combat table while a fight is running, a shorter narrative table otherwise, the
 * active qualities of the weapon when the roll was an attack, and any options the GM has added -
 * and spending one records it on the roll, announces it in chat, and applies the effect where the
 * effect is mechanical:
 *
 *   - strain recovered or suffered by the roller;
 *   - a boost / setback / upgrade on someone's next check (the system's own "Next Check" statuses,
 *     stacked - see helpers/status-effects.js);
 *   - a status on the roller or the target (Prone, and the weapon-quality conditions);
 *   - an extra hit, which Apply Damage then defaults to.
 *
 * What is spent lives in the roll message's flags (`flags.starwarsffg.spend`), so it is shared,
 * survives a reload, and can never exceed what was rolled.
 *
 * Who does the writing: effects routinely land on actors the spender does not own (the target of an
 * attack, an ally), and a player cannot update another player's roll message. So a spend is always
 * carried out by one client that can do all of it - the active GM when there is one, otherwise the
 * spender, limited to what they own. Requests travel over the system socket.
 *
 * Two ways to spend, by each user's own setting (`spendLayout`): in the roll card itself, where several
 * options are picked and applied together (helpers/spend-panel.js), or in a window, one at a time. Both send
 * the same request: `process` carries the picks out in order, checking each against what the one before left.
 *
 * What was bought is one report card (`flags.starwarsffg.spendReport`), with an Undo on each line that can be
 * taken back: `_automate` returns `undo`, the record `_revert` works from. A spend without one (a Critical, a
 * talent, anything that rewrites the roll) cannot be undone. A grant already used by a check cannot either.
 */
import PopoutEditor from "../popout-editor.js";
import WeaponQualities, { CRIT_ACTIVATION_MAX } from "./weapon-qualities.js";
import TwoWeapon, { SECOND_CRIT_OPTION } from "./two-weapon.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { NEXT_CHECK, STATUS, applyNextCheckLocal, findStatusEffect, nextCheckCount, removeNextCheckLocal, removeStatusLocal, statusLabel, strainTrack } from "./status-effects.js";
import { activeCombat, combatantDisposition, isActorsTurn, slotClaimant, usesSlots } from "./combat-turns.js";
import { escapeHTML, loc } from "./html.js";
import ImprovisedWeapons from "./improvised-weapons.js";
import TalentOptions from "./talent-options.js";
import TalentCombat from "./talent-combat.js";
import TalentActions from "./talent-actions.js";
import TalentAttacks from "./talent-attacks.js";
import SharedMemories from "./shared-memories.js";
import PassedDice, { NEXT_CHARACTER } from "./passed-dice.js";
import { FFGFormApplication } from "../apps/ffg-form-application.js";
import TalentReactions from "./talent-reactions.js";
import TalentMystic from "./talent-mystic.js";
import TalentSpy from "./talent-spy.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentMisc from "./talent-misc.js";
import TalentVeterans from "./talent-veterans.js";
import TalentUpgrades from "./talent-upgrades.js";
import TextTalents from "./text-talents.js";
import ForceTalents from "./force-talents.js";
import PcAbilities from "./pc-abilities.js";
import ItemRules from "./item-rules.js";
import GearRules from "./gear-rules.js";
import Collisions from "./collisions.js";
import CrewActions from "./crew-actions.js";
import ItemDamage from "./item-damage.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import Sunder from "./sunder.js";
import CharacterPilot from "../apps/character-pilot.js";
import SpendPanel from "./spend-panel.js";

const { ApplicationV2 } = foundry.applications.api;

const SOCKET = "system.starwarsffg";
const REQUEST_EVENT = "ffgSpendRequest";
const FEEDBACK_EVENT = "ffgSpendFeedback";
const HAND_OVER_EVENT = "ffgSpendHandOver";
const UNDO_EVENT = "ffgSpendUndo";
const FLAG = "spend";
const REPORT_FLAG = "spendReport";
/** Each user's way to spend: "card" or "window". */
const LAYOUT_SETTING = "spendLayout";
/** The most options one request may buy. */
const MAX_PICKS = 30;
const PENDING_FLAG = "pendingNextCheck";
const CUSTOM_SETTING = "spendCustomOptions";
/** The attack option that triggers the weapon's Critical rating (resolved by Apply Crit). */
const CRIT_OPTION = "criticalInjury";

export const SYMBOLS = ["advantage", "triumph", "threat", "despair"];
const SYMBOL_CODE = { advantage: "[AD]", triumph: "[TR]", threat: "[TH]", despair: "[DE]" };
/** Players spend what they rolled in their favour; what went against them is the GM's to spend. */
export const PLAYER_SYMBOLS = ["advantage", "triumph"];

/**
 * The built-in options. `costs` lists every way an option can be paid for; `target` says who an
 * automated effect lands on:
 *   "self"     the character who rolled
 *   "target"   the token the check was made against
 *   "ally"     a friendly token, chosen in the dialog (the roller included)
 *   "nextAlly" whoever takes the next allied initiative slot
 * Out of combat "nextAlly", and "ally" by choice, mean the next character on the roller's side to roll a
 * check (helpers/passed-dice.js). `optionalTarget`: with nobody to land on the option is narrative. `limit` names a cap shared by several options ({@link LIMITS}).
 * Titles and descriptions are localized from SWFFG.Spend.Options.<id>.
 */
const POSITIVE = { advantage: 1, triumph: 1 };
const NEGATIVE = { threat: 1, despair: 1 };
const OPTIONS = {
  recoverStrain: { costs: POSITIVE, target: "self", automation: { type: "strain", delta: -1 } },
  boostNextAlly: { costs: POSITIVE, target: "nextAlly", limit: "passedBoost", automation: { type: "nextCheck", kind: "boost" } },
  noticeDetail: { costs: POSITIVE },
  freeManeuver: { costs: { advantage: 2, triumph: 1 }, automation: { type: "maneuver" } },
  setbackTarget: { costs: { advantage: 2, triumph: 1 }, target: "target", automation: { type: "nextCheck", kind: "setback" } },
  boostAnyAlly: { costs: { advantage: 2, triumph: 1 }, target: "ally", limit: "passedBoost", automation: { type: "nextCheck", kind: "boost" } },
  negateDefense: { costs: { advantage: 3, triumph: 1 } },
  ignoreEnvironment: { costs: { advantage: 3, triumph: 1 } },
  disableTarget: { costs: { advantage: 3, triumph: 1 } },
  gainDefense: { costs: { advantage: 3, triumph: 1 } },
  dropWeapon: { costs: { advantage: 3, triumph: 1 } },
  upgradeTargetDifficulty: { costs: { triumph: 1 }, target: "target", automation: { type: "nextCheck", kind: "upgradeDifficulty" } },
  upgradeAllyAbility: { costs: { triumph: 1 }, target: "ally", automation: { type: "nextCheck", kind: "upgradeAbility" } },
  doSomethingVital: { costs: { triumph: 1 } },
  destroyEquipment: { costs: { triumph: 2 } },

  sufferStrain: { costs: NEGATIVE, target: "self", automation: { type: "strain", delta: 1 } },
  loseManeuverBenefit: { costs: NEGATIVE },
  opponentFreeManeuver: { costs: { threat: 2, despair: 1 }, target: "target", optionalTarget: true, automation: { type: "maneuver" } },
  boostTarget: { costs: { threat: 2, despair: 1 }, target: "target", automation: { type: "nextCheck", kind: "boost" } },
  setbackAlly: { costs: { threat: 2, despair: 1 }, target: "ally", automation: { type: "nextCheck", kind: "setback" } },
  fallProne: { costs: { threat: 3, despair: 1 }, target: "self", automation: { type: "status", status: "prone" } },
  enemyAdvantage: { costs: { threat: 3, despair: 1 } },
  outOfAmmo: { costs: { despair: 1 }, automation: { type: "ammo" } },
  upgradeAllyDifficulty: { costs: { despair: 1 }, target: "ally", automation: { type: "nextCheck", kind: "upgradeDifficulty" } },
  weaponDamaged: { costs: { despair: 1 }, automation: { type: "itemDamage", which: "own" } },

  // narrative-only entries used by the general (non-combat) table
  extraInsight: { costs: { advantage: 2, triumph: 1 } },
  sideBenefit: { costs: { advantage: 3, triumph: 1 } },
  remarkableOutcome: { costs: { triumph: 1 } },
  minorSetback: { costs: { threat: 2, despair: 1 } },
  complication: { costs: { threat: 3, despair: 1 } },
  disaster: { costs: { despair: 1 } },
};

/** Caps shared by every option carrying the limit, per roll: at most two boosts passed on per check (table rule). */
const LIMITS = { passedBoost: 2 };

const TABLES = {
  combat: [
    "recoverStrain", "boostNextAlly", "noticeDetail",
    "freeManeuver", "setbackTarget", "boostAnyAlly",
    "negateDefense", "ignoreEnvironment", "disableTarget", "gainDefense", "dropWeapon",
    "upgradeTargetDifficulty", "upgradeAllyAbility", "doSomethingVital", "destroyEquipment",
    "sufferStrain", "loseManeuverBenefit",
    "opponentFreeManeuver", "boostTarget", "setbackAlly",
    "fallProne", "enemyAdvantage",
    "outOfAmmo", "upgradeAllyDifficulty", "weaponDamaged",
  ],
  general: [
    "recoverStrain", "boostAnyAlly", "noticeDetail",
    "extraInsight", "setbackTarget",
    "sideBenefit",
    "upgradeAllyAbility", "upgradeTargetDifficulty", "remarkableOutcome",
    "sufferStrain",
    "minorSetback", "boostTarget", "setbackAlly",
    "complication",
    "upgradeAllyDifficulty", "disaster",
  ],
};

/** Dice-symbol markup for a symbol name, as the rest of the system renders it. */
export function symbolIcon(symbol) {
  return PopoutEditor.replaceDiceSymbols(SYMBOL_CODE[symbol]);
}

/** Escape free text, then render any dice codes ([BO], [SE], ...) the string carries. */
export function richText(text) {
  return PopoutEditor.replaceDiceSymbols(escapeHTML(text));
}

export default class SpendResults {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableSpendResults");
  }

  /** Message ids with a spend in flight on this client, so a double click cannot spend twice. */
  static _locks = new Set();

  /* -------------------------------------------- */
  /*  State                                       */
  /* -------------------------------------------- */

  /** @returns {?RollFFG} the FFG roll carried by a message */
  static roll(message) {
    return message?.rolls?.find?.((roll) => roll?.ffg && typeof roll.ffg === "object") ?? null;
  }

  /** @returns {{advantage: number, triumph: number, threat: number, despair: number}} as rolled */
  static rolled(message) {
    const ffg = this.roll(message)?.ffg ?? {};
    const out = {};
    for (const symbol of SYMBOLS) out[symbol] = Math.max(0, Math.trunc(Number(ffg[symbol]) || 0));
    return out;
  }

  /** The spend record on a message, normalized and never exceeding what was rolled. */
  static state(message) {
    const flag = message?.flags?.starwarsffg?.[FLAG] ?? {};
    const rolled = this.rolled(message);
    const spent = {};
    for (const symbol of SYMBOLS) spent[symbol] = Math.clamp(Math.trunc(Number(flag.spent?.[symbol]) || 0), 0, rolled[symbol]);
    return {
      spent,
      history: Array.isArray(flag.history) ? flag.history.slice(-50) : [],
      extraHits: Math.max(0, Math.trunc(Number(flag.extraHits) || 0)),
      // hits of a two-weapon attack's second weapon (helpers/two-weapon.js): its own hit, then Linked
      secondHits: Math.max(0, Math.trunc(Number(flag.secondHits) || 0)),
      // damage taken off each hit by item spends (Weak Core; helpers/item-rules.js)
      damageDown: Math.max(0, Math.trunc(Number(flag.damageDown) || 0)),
    };
  }

  /** @returns {{advantage: number, triumph: number, threat: number, despair: number}} still unspent */
  static remaining(message) {
    const rolled = this.rolled(message);
    const { spent } = this.state(message);
    const out = {};
    for (const symbol of SYMBOLS) out[symbol] = rolled[symbol] - spent[symbol];
    return out;
  }

  /**
   * How many times the weapon's Critical rating has been triggered from this roll.
   * @param {ChatMessage} message
   * @param {"primary"|"second"} [weapon="primary"]  the second weapon of a two-weapon attack has its own
   */
  static critActivations(message, weapon = "primary") {
    const id = weapon === "second" ? SECOND_CRIT_OPTION : CRIT_OPTION;
    return this.state(message).history.filter((entry) => entry.option === id).length;
  }

  /**
   * How much of an option's shared cap ({@link LIMITS}) this roll has used.
   * @returns {?{used: number, max: number}} null for an option without one
   */
  static limitUse(message, option) {
    const max = LIMITS[option?.limit];
    if (!max) return null;
    const ids = new Set(Object.entries(OPTIONS).filter(([, definition]) => definition.limit === option.limit).map(([id]) => id));
    return { used: this.state(message).history.filter((entry) => ids.has(entry.option)).length, max };
  }

  /**
   * Whether an option's effect goes to "the next character to roll" (out of combat only).
   * @param {object} option
   * @param {?string} targetUuid  what the dialog's target picker says
   */
  static passesToNextCharacter(option, targetUuid) {
    if (activeCombat() || option?.automation?.type !== "nextCheck") return false;
    return option.target === "nextAlly" || (option.target === "ally" && targetUuid === NEXT_CHARACTER);
  }

  static _isInitiative(message) {
    return Boolean(message?.flags?.core?.initiativeRoll);
  }

  /** Whether a user may spend from this roll at all. */
  static canSpend(user, message) {
    if (!user || !message || this._isInitiative(message)) return false;
    // A Destiny Reroll replaced this roll (helpers/destiny-reroll.js); its results are the new roll's.
    if (message.flags?.starwarsffg?.destinyRerolledAs) return false;
    if (user.isGM) return true;
    const authorId = message.author?.id ?? message.user?.id ?? message.user;
    if (authorId === user.id) return true;
    const actor = this.rollerActor(message);
    return Boolean(actor?.testUserPermission?.(user, "OWNER"));
  }

  /** The result symbols a user is allowed to spend. */
  static symbolsFor(user) {
    return user?.isGM ? SYMBOLS : PLAYER_SYMBOLS;
  }

  /* -------------------------------------------- */
  /*  Who rolled, and against whom                */
  /* -------------------------------------------- */

  static _scene(message) {
    return game.scenes.get(message?.speaker?.scene) ?? canvas?.scene ?? null;
  }

  /** @returns {?TokenDocument} the token that made the roll */
  static rollerToken(message) {
    const tokenId = message?.speaker?.token;
    if (tokenId) return this._scene(message)?.tokens?.get(tokenId) ?? null;
    // A roll made from a linked actor's sheet names the actor but no token. Its token on the scene
    // in view still says which side the roller is on, which is what "ally" is decided by.
    const actor = game.actors.get(message?.speaker?.actor);
    return actor?.getActiveTokens?.(false, true)?.[0] ?? null;
  }

  /** @returns {?Actor} the actor that made the roll (the token's own actor for an unlinked token) */
  static rollerActor(message) {
    return this.rollerToken(message)?.actor ?? game.actors.get(message?.speaker?.actor) ?? null;
  }

  static _choice(tokenDocument) {
    return tokenDocument?.actor ? { uuid: tokenDocument.uuid, name: tokenDocument.name || tokenDocument.actor.name, actor: tokenDocument.actor } : null;
  }

  /**
   * Who an option with a target can be aimed at.
   * @param {ChatMessage} message
   * @param {"self"|"target"|"ally"} mode
   * @param {User} user  the spender (their live targets are the last fallback for "target")
   * @returns {{uuid: string, name: string, actor: Actor}[]}
   */
  static targetChoices(message, mode, user = game.user) {
    if (mode === "self") {
      const actor = this.rollerActor(message);
      return actor ? [{ uuid: actor.uuid, name: this.rollerToken(message)?.name || actor.name, actor }] : [];
    }

    if (mode === "target") {
      // What was targeted when the dice were rolled, as recorded on the message. Rolls made before
      // that was recorded (or made with nothing targeted) fall back to whatever the roller, and
      // then the spender, has targeted now.
      const recorded = (message.flags?.starwarsffg?.attack?.targets ?? [])
        .map((uuid) => { try { return fromUuidSync(uuid); } catch (err) { return null; } })
        .map((doc) => this._choice(doc))
        .filter(Boolean);
      if (recorded.length) return recorded;
      const author = message.author ?? game.users.get(message.user);
      for (const source of [author, user]) {
        const live = Array.from(source?.targets ?? []).map((token) => this._choice(token.document)).filter(Boolean);
        if (live.length) return live;
      }
      return [];
    }

    // "ally": everyone on the roller's side of the scene, the roller included.
    const scene = this._scene(message);
    const rollerToken = this.rollerToken(message);
    const side = rollerToken ? rollerToken.disposition : CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    const choices = [];
    for (const tokenDocument of scene?.tokens ?? []) {
      if (tokenDocument.disposition !== side) continue;
      if (tokenDocument.hidden && !user.isGM) continue;
      const choice = this._choice(tokenDocument);
      if (choice) choices.push(choice);
    }
    choices.sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    // the roller first: "an ally or yourself" is most often yourself
    if (rollerToken) {
      const own = choices.findIndex((choice) => choice.uuid === rollerToken.uuid);
      if (own > 0) choices.unshift(...choices.splice(own, 1));
    }
    if (!choices.length) return this.targetChoices(message, "self", user);
    return choices;
  }

  /**
   * The roller's side, as a token disposition. A sheet opened from the Actors directory names no token; its actor's
   * own disposition then counts, since the turn may already be the other side's.
   */
  static _rollerSide(message, combat) {
    const token = this.rollerToken(message);
    if (token) return token.disposition;
    const actor = this.rollerActor(message);
    if (actor) {
      const combatant = combat.combatants.find((candidate) => candidate.actor?.uuid === actor.uuid);
      return combatantDisposition(combatant) ?? actor.prototypeToken?.disposition ?? null;
    }
    return combatantDisposition(combat.combatants.get(combat.turns[combat.turn]?.id));
  }

  /**
   * The next initiative slot on the roller's side. That is the current one when the slot of that side before it was the
   * roller's: the results are then being spent after the turn was already passed on.
   * @returns {?{combat: Combat, turn: Combatant, index: number, round: number, side: number, claimant: ?Combatant}}
   */
  static nextAlliedSlot(message) {
    const combat = activeCombat();
    if (!combat?.turns?.length) return null;
    const side = this._rollerSide(message, combat);
    if (side === null || side === undefined) return null;
    const count = combat.turns.length;
    const at = (offset) => {
      const position = combat.turn + offset;
      const index = ((position % count) + count) % count;
      const turn = combat.turns[index];
      const round = combat.round + Math.floor(position / count);
      return { combat, turn, index, round, side, own: this._slotSide(combat, turn) === side, claimant: slotClaimant(combat, turn, round) };
    };
    const rollerUuid = this.rollerActor(message)?.uuid;
    const isRoller = (slot) => !!rollerUuid && slot.claimant?.actor?.uuid === rollerUuid;
    const current = at(0);
    if (current.own && !isRoller(current) && !current.claimant?.isDefeated) {
      for (let offset = -1; offset > -count; offset--) {
        const earlier = at(offset);
        if (!earlier.own) continue;
        if (earlier.round > 0 && isRoller(earlier)) return current;
        break;
      }
    }
    for (let offset = 1; offset <= count; offset++) {
      const slot = at(offset);
      // a slot whose unit has gone down since it was claimed never comes to a check
      if (slot.own && !slot.claimant?.isDefeated) return slot;
    }
    return null;
  }

  static _slotSide(combat, turn) {
    return combatantDisposition(combat.combatants.get(turn.id) ?? turn);
  }

  /* -------------------------------------------- */
  /*  Options                                     */
  /* -------------------------------------------- */

  /** "combat" while an encounter is running on the scene, "general" otherwise. */
  static defaultContext() {
    const combat = activeCombat();
    if (!combat) return "general";
    const sceneId = combat.scene?.id ?? combat.scene ?? null;
    if (sceneId && canvas?.scene?.id && sceneId !== canvas.scene.id) return "general";
    return "combat";
  }

  /** GM-defined options from the world setting. */
  static customOptions() {
    const stored = game.settings.get("starwarsffg", CUSTOM_SETTING);
    if (!Array.isArray(stored)) return [];
    const options = [];
    for (const entry of stored) {
      const symbol = SYMBOLS.includes(entry?.symbol) ? entry.symbol : null;
      const cost = Math.trunc(Number(entry?.cost));
      const title = String(entry?.title ?? "").trim();
      if (!symbol || !Number.isFinite(cost) || cost < 1 || !title) continue;
      // A triumph can always stand in for an advantage option, and a despair for a threat one.
      const costs = { [symbol]: cost };
      if (symbol === "advantage") costs.triumph = 1;
      if (symbol === "threat") costs.despair = 1;
      options.push({ id: `custom-${entry.id}`, group: "custom", title, description: String(entry.description ?? "").trim(), costs });
    }
    return options;
  }

  /**
   * Everything that can be bought from a roll, in display order.
   * @param {ChatMessage} message
   * @param {"combat"|"general"} context
   * @returns {object[]} `{id, group, title, description, costs, max?, target?, automation?}`
   */
  static options(message, context = this.defaultContext()) {
    const options = [];
    const attack = WeaponQualities.attackContext(message);

    if (attack) {
      const targetActor = this.targetChoices(message, "target")[0]?.actor ?? null;
      options.push(...WeaponQualities.spendOptions(message, targetActor));
      // a vehicle's ram (helpers/ramming.js) has no Critical rating: only a triumph triggers one (table ruling)
      const ram = Boolean(attack.item?.flags?.starwarsffg?.ram);
      if (attack.hit && (attack.crit > 0 || ram)) {
        options.push({
          id: CRIT_OPTION,
          group: "weapon",
          // a two-weapon attack says whose Critical rating it is
          title: game.i18n.localize("SWFFG.Spend.Options.criticalInjury.Title") + (attack.pair ? ` (${attack.name})` : ""),
          description: game.i18n.format("SWFFG.Spend.Options.criticalInjury.Description", {
            vicious: attack.qualities.vicious ? game.i18n.format("SWFFG.Spend.Options.criticalInjury.Vicious", { bonus: attack.qualities.vicious.rank * 10 }) : "",
          }).trim(),
          // Tenacious: a Critical costs the target's ranks more advantage (helpers/talent-attacks.js)
          // Cybernetic Frailty on the target lowers the Critical rating, Massive raises it (helpers/item-rules.js)
          costs: ram ? { triumph: 1 } : { advantage: ItemRules.critRatingAgainst(attack.crit, targetActor, { options: message.flags?.starwarsffg?.talentOptions, item: attack.item }) + (TalentCombat.enabled ? TalentAttacks.critCost(targetActor) : 0), triumph: 1 },
          max: CRIT_ACTIVATION_MAX,
        });
      }
      // breaking an improvised weapon with threat (helpers/improvised-weapons.js)
      options.push(...ImprovisedWeapons.spendOptions(message));
      // the second weapon's hit, Critical and qualities, and Guns Blazing (Improved)
      if (attack.pair) options.push(...TwoWeapon.spendOptions(message, attack, { targetActor, roller: this.rollerActor(message) }));
      // Assassinate: more of a minion group, once a Critical is bought (helpers/talent-combat.js)
      options.push(...TalentCombat.spendOptions(message, { critBought: this.critActivations(message) > 0, targetActor, roller: this.rollerActor(message), hit: attack.hit }));
    }

    const rollerIsVehicle = this.rollerActor(message)?.type === "vehicle";
    // an attack's weapon, ammo and target may change what a table spend costs (helpers/item-rules.js: Disarm)
    const tableTarget = attack ? this.targetChoices(message, "target")[0]?.actor ?? null : null;
    for (const id of TABLES[context] ?? TABLES.general) {
      const definition = OPTIONS[id];
      // Running out of ammunition only means something for an attack.
      if (id === "outOfAmmo" && !attack) continue;
      // Spare Clip (helpers/talent-veterans.js)
      if (id === "outOfAmmo" && TalentVeterans.keepsAmmo(this.rollerActor(message))) continue;
      // A vehicle cannot fall prone.
      if (id === "fallProne" && rollerIsVehicle) continue;
      options.push({
        id,
        group: "table",
        title: game.i18n.localize(`SWFFG.Spend.Options.${id}.Title`),
        description: game.i18n.localize(`SWFFG.Spend.Options.${id}.Description`),
        costs: attack ? ItemRules.adjustCosts(definition.costs, ItemRules.costDelta(attack.item, attack.ammo, tableTarget, id)) : definition.costs,
        target: definition.target ?? null,
        optionalTarget: !!definition.optionalTarget,
        limit: definition.limit ?? null,
        automation: definition.automation ?? null,
      });
    }

    // a despair on a Piloting check: a collision (helpers/collisions.js)
    options.push(...Collisions.spendOptions(message, { roller: this.rollerActor(message) }));
    // the ship's own table and what its crew does (helpers/crew-actions.js)
    options.push(...CrewActions.spendOptions(message, { attack, roller: this.rollerActor(message), targetActor: this.targetChoices(message, "target")[0]?.actor ?? null }));
    // Willbreaker on melee attacks and Coercion checks, Master of Arms' spends (helpers/talent-actions.js)
    options.push(
      ...TalentActions.spendOptions(message, {
        roller: this.rollerActor(message),
        targetActor: this.targetChoices(message, "target")[0]?.actor ?? null,
        history: this.state(message).history.map((entry) => entry.option),
        attack,
      })
    );
    // Exceed Specifications: the GM's threat on the item it pushed (helpers/talent-options.js)
    options.push(...TalentOptions.spendOptions(message));
    // Shared Memories: a Despair ends it on the weapon that rolled (helpers/shared-memories.js)
    options.push(...SharedMemories.spendOptions(message));
    // tier B: Feint, Suppressing Fire, Nowhere is Safe, Most Impressive, ... (helpers/talent-attacks.js)
    if (TalentCombat.enabled) {
      options.push(
        ...TalentAttacks.spendOptions(message, {
          attack,
          roller: this.rollerActor(message),
          rollerToken: this.rollerToken(message),
          targetActor: this.targetChoices(message, "target")[0]?.actor ?? null,
          history: this.state(message).history.map((entry) => entry.option),
        })
      );
      // tier D: the defenders' spends of the roll's threat and despair (helpers/talent-reactions.js)
      options.push(
        ...TalentReactions.spendOptions(message, {
          attack,
          roller: this.rollerActor(message),
          rollerToken: this.rollerToken(message),
          targetActor: this.targetChoices(message, "target")[0]?.actor ?? null,
          history: this.state(message).history.map((entry) => entry.option),
        }),
        // Sphere of Influence (Improved), Overwhelming Visions (helpers/talent-mystic.js)
        ...TalentMystic.spendOptions(message, {
          attack,
          roller: this.rollerActor(message),
          rollerToken: this.rollerToken(message),
          targetActor: this.targetChoices(message, "target")[0]?.actor ?? null,
          history: this.state(message).history.map((entry) => entry.option),
        }),
        // Under The Gun (Improved), Compromised, False Trail (helpers/talent-spy.js)
        ...TalentSpy.spendOptions(message, { roller: this.rollerActor(message), targetActor: this.targetChoices(message, "target")[0]?.actor ?? null }),
        // Bladeslinger (helpers/talent-swashbuckler.js)
        ...TalentSwashbuckler.spendOptions(message, { attack, roller: this.rollerActor(message) }),
        // No Escape, Nexus Search, No Witnesses (helpers/talent-misc.js)
        ...TalentMisc.spendOptions(message, { roller: this.rollerActor(message), rollerToken: this.rollerToken(message) }),
        // Debilitating Shot, Overwhelm Defenses, the Improved repairs (helpers/talent-veterans.js)
        ...TalentVeterans.spendOptions(message, { attack, roller: this.rollerActor(message), targetActor: this.targetChoices(message, "target")[0]?.actor ?? null, history: this.state(message).history.map((entry) => entry.option) }),
        // Assassinate and Confidence (Improved), Machine Mender, Nobody's Fool (helpers/talent-upgrades.js)
        ...TalentUpgrades.spendOptions(message, { attack, roller: this.rollerActor(message), targetActor: this.targetChoices(message, "target")[0]?.actor ?? null, critBought: this.critActivations(message) > 0 }),
        // "spend [AD][AD] or [TR] to ..." of talents nothing else automates (helpers/text-talents.js)
        ...TextTalents.spendOptions(message, { attack, roller: this.rollerActor(message), targetActor: this.targetChoices(message, "target")[0]?.actor ?? null }),
        // Force Assault, Unity Assault (helpers/force-talents.js)
        ...ForceTalents.spendOptions(message, { attack, roller: this.rollerActor(message) })
      );
    }
    // the player characters' unique abilities and flaws (helpers/pc-abilities.js)
    options.push(...PcAbilities.spendOptions(message, { attack, roller: this.rollerActor(message), history: this.state(message).history.map((entry) => entry.option) }));
    // the GM's spends that crafted items and droids bring (helpers/item-rules.js)
    options.push(...ItemRules.spendOptions(message, { roller: this.rollerActor(message), attack }));
    options.push(...this.customOptions());
    return options;
  }

  /**
   * Why an option cannot do anything for this roll right now, or null when it can. Checked before a
   * spend is charged, and shown in the dialog in place of the pay buttons: strain cannot be
   * recovered by something with no strain track (a minion or rival takes strain as wounds, and has
   * none to give back), nor by a character who has not suffered any.
   * @param {ChatMessage} message
   * @param {object} option
   * @returns {?string}
   */
  static unavailableReason(message, option) {
    const automation = option?.automation;
    // once per encounter (helpers/two-weapon.js)
    if (automation?.type === "gunsBlazingImproved") return TwoWeapon.gunsBlazingImprovedBlocked(this.rollerActor(message));
    // a vehicle the attack does not damage cannot be Sundered (helpers/sunder.js). With several targets the option
    // stays open while any of them can be; Sunder.strike refuses the one that cannot, uncharged
    if (automation?.type === "quality" && automation.quality === "sunder") {
      const context = WeaponQualities.attackContext(message, automation.weapon);
      const reasons = this.targetChoices(message, "target").map((choice) => Sunder.blocked(message, choice.actor, context));
      return reasons.length && reasons.every(Boolean) ? reasons[0] : null;
    }
    // the roller's own free maneuver keeps to the limit of two a turn
    if (automation?.type === "maneuver" && !option.target) {
      const actor = this._maneuverActor(this.rollerActor(message));
      return actor && isActorsTurn(actor) && CharacterPilot.atManeuverLimit(actor) ? game.i18n.format("SWFFG.Spend.Errors.ManeuverLimit", { actor: actor.name }) : null;
    }
    if (automation?.type !== "strain") return null;
    const roller = this.targetChoices(message, "self")[0];
    if (!roller) return game.i18n.localize("SWFFG.Spend.Errors.NoRoller");
    const suffering = automation.delta > 0;
    const track = strainTrack(roller.actor, suffering);
    if (!track) return game.i18n.format(suffering ? "SWFFG.Spend.Errors.NoTrack" : "SWFFG.Spend.Summary.NoStrainTrack", { actor: roller.name });
    if (!suffering && !(Number(roller.actor.system?.stats?.[track]?.value) > 0)) {
      return game.i18n.format("SWFFG.Spend.Summary.NoStrainTrack", { actor: roller.name });
    }
    return null;
  }

  /**
   * Who an option lands on, as a control for the list: a name, or a picker (`[data-target]`) where there is a choice.
   * @param {object} option
   * @param {ChatMessage} message
   * @param {?string} [selected]  what the picker says already
   * @returns {string} markup
   */
  static targetControl(option, message, selected = null) {
    if (!option.target || !option.automation) return "";
    let mode = option.target;
    if (mode === "nextAlly") {
      if (activeCombat()) {
        const slot = this.nextAlliedSlot(message);
        if (!slot) return `<div class="ffg-spend-target missing">${loc("SWFFG.Spend.Errors.NoAllySlot")}</div>`;
        const who = slot.claimant?.name ?? game.i18n.localize("SWFFG.Spend.Target.NextSlot");
        return `<div class="ffg-spend-target"><i class="fa-solid fa-hourglass-half"></i> ${escapeHTML(who)}</div>`;
      }
      // out of combat: the next character on the roller's side to roll (helpers/passed-dice.js)
      if (option.automation.type === "nextCheck") {
        return `<div class="ffg-spend-target"><i class="fa-solid fa-hourglass-half"></i> ${loc("SWFFG.Spend.Target.NextCharacter")}</div>`;
      }
      mode = "ally";
    }
    if (mode === "self") return "";
    const choices = this.targetChoices(message, mode, game.user);
    const pick = (uuid, name) => `<option value="${escapeHTML(uuid)}"${uuid === selected ? " selected" : ""}>${name}</option>`;
    // Out of combat the scene often holds nobody but the roller: the next character to roll comes first.
    if (mode === "ally" && !activeCombat() && option.automation.type === "nextCheck") {
      const options = [pick(NEXT_CHARACTER, loc("SWFFG.Spend.Target.NextCharacter"))]
        .concat(choices.map((choice) => pick(choice.uuid, escapeHTML(choice.name))))
        .join("");
      return `<div class="ffg-spend-target"><i class="fa-solid fa-crosshairs"></i> <select data-target>${options}</select></div>`;
    }
    if (!choices.length) {
      if (option.optionalTarget) return "";
      return `<div class="ffg-spend-target missing">${loc(mode === "target" ? "SWFFG.Spend.Target.NoneTargeted" : "SWFFG.Spend.Target.NoAllies")}</div>`;
    }
    if (choices.length === 1) {
      return `<div class="ffg-spend-target"><i class="fa-solid fa-crosshairs"></i> ${escapeHTML(choices[0].name)}<input type="hidden" data-target value="${escapeHTML(choices[0].uuid)}" /></div>`;
    }
    const options = choices.map((choice) => pick(choice.uuid, escapeHTML(choice.name))).join("");
    return `<div class="ffg-spend-target"><i class="fa-solid fa-crosshairs"></i> <select data-target>${options}</select></div>`;
  }

  /** Whether an option's automated effect has somewhere to land. */
  static targetAvailable(option, message) {
    if (!option.target || !option.automation || option.optionalTarget) return true;
    if (option.target === "nextAlly" && activeCombat()) return !!this.nextAlliedSlot(message);
    // out of combat the next character to roll is always somewhere to land
    if (!activeCombat() && option.automation.type === "nextCheck" && ["nextAlly", "ally"].includes(option.target)) return true;
    const mode = option.target === "nextAlly" ? "ally" : option.target;
    return this.targetChoices(message, mode, game.user).length > 0;
  }

  /* -------------------------------------------- */
  /*  Chat card strip                             */
  /* -------------------------------------------- */

  /**
   * Add the "unspent results" strip and the Spend button to a roll card. Called from the system's
   * chat render hook, after it has finished rewriting the card's content.
   * @param {ChatMessage} message
   * @param {jQuery} html
   */
  static bindChatMessage(message, html) {
    if (!this.enabled || this._isInitiative(message)) return;
    if (message.isContentVisible === false) return;
    if (this._bindReport(message, html)) return;
    const rolled = this.rolled(message);
    if (!SYMBOLS.some((symbol) => rolled[symbol] > 0)) return;

    const content = html.find(".message-content")[0];
    if (!content || content.querySelector(".ffg-spend-strip")) return;

    const remaining = this.remaining(message);
    const badges = SYMBOLS.filter((symbol) => rolled[symbol] > 0)
      .map((symbol) => `<span class="ffg-spend-badge${remaining[symbol] ? "" : " spent"}" data-tooltip="${loc(`SWFFG.Spend.Symbols.${symbol}`)}">${symbolIcon(symbol)}<b>${remaining[symbol]}</b></span>`)
      .join("");

    const allowed = this.symbolsFor(game.user);
    const canSpend = this.canSpend(game.user, message) && allowed.some((symbol) => remaining[symbol] > 0);

    const strip = document.createElement("div");
    strip.className = "ffg-spend-strip";
    strip.innerHTML = `
      <span class="ffg-spend-label">${loc("SWFFG.Spend.Unspent")}</span>
      <span class="ffg-spend-badges">${badges}</span>
      ${canSpend ? `<button type="button" class="ffg-spend-open"><i class="fa-solid fa-coins"></i> ${loc("SWFFG.Spend.Button")}</button>` : ""}`;
    content.append(strip);
    // the Spend button is caught page-wide (helpers/spend-panel.js); an open list is drawn again with the card
    if (canSpend) SpendPanel.draw(strip, message);
  }

  /** Whether this user spends in the card itself rather than in a window. */
  static get inCard() {
    return game.settings.get("starwarsffg", LAYOUT_SETTING) !== "window";
  }

  /* -------------------------------------------- */
  /*  Spending                                    */
  /* -------------------------------------------- */

  /**
   * Ask for one spend or several. Runs them here when this client can do all of it, otherwise hands them to the GM.
   * @param {object} payload `{messageId, context, picks: [{optionId, symbol, targetUuid}]}`
   * @returns {Promise<boolean>} false when the request could not even be sent
   */
  static async request(payload) {
    const message = game.messages.get(payload.messageId);
    const options = message ? this.options(message, payload.context) : [];
    const picks = [];
    for (const pick of payload.picks ?? []) {
      // what the spender has to fill in is asked here, not on the GM's screen
      const automation = options.find((entry) => entry.id === pick.optionId)?.automation;
      if (automation?.type === "tt-spend" && automation.place) {
        const placed = await TextTalents.askSpend(automation);
        if (!placed) continue;
        picks.push({ ...pick, placed });
      } else picks.push(pick);
    }
    if (!picks.length) {
      this._settle(payload.messageId, false);
      return false;
    }
    const request = { messageId: payload.messageId, context: payload.context, picks, userId: game.user.id };
    if (game.user.isGM || !game.users.activeGM) {
      await this.process(request);
      return true;
    }
    game.socket.emit(SOCKET, { event: REQUEST_EVENT, request });
    return true;
  }

  /**
   * Report back to whoever asked, on whichever client they are.
   * @param {string} userId
   * @param {?string} text   nothing to say when everything went through
   * @param {string} [level]
   * @param {object} [about]
   * @param {string} [about.messageId]
   * @param {boolean} [about.done]  the request was carried out, as far as it could be
   */
  static _feedback(userId, text, level = "warn", { messageId = null, done = false } = {}) {
    if (userId === game.user.id) this._onFeedback({ text, level, messageId, done });
    else game.socket.emit(SOCKET, { event: FEEDBACK_EVENT, userId, text, level, messageId, done });
  }

  static _onFeedback({ text, level, messageId, done }) {
    if (text) ui.notifications[level]?.(text);
    this._settle(messageId, done);
  }

  /** An answer came back: the buttons may be used again. */
  static _settle(messageId, done) {
    SpendResultsDialog.settle();
    SpendPanel.settle(messageId, done);
  }

  /**
   * Carry out a request. Validates everything again here - it came over a socket and the roll may have been spent from
   * since the list was drawn. The picks go one after the other, each against what the one before left; one that cannot
   * be carried out is not charged for, and does not hold up the rest.
   * @param {object} request `{messageId, context, picks: [{optionId, symbol, targetUuid, placed}], userId}`
   */
  static async process(request) {
    const user = game.users.get(request.userId);
    const message = game.messages.get(request.messageId);
    if (!user || !message) return;
    const fail = (key) => this._feedback(user.id, game.i18n.localize(key), "warn", { messageId: message.id });

    if (!this.enabled) return fail("SWFFG.Spend.Errors.Disabled");
    if (!this.canSpend(user, message)) return fail("SWFFG.Spend.Errors.NoPermission");
    const picks = (Array.isArray(request.picks) ? request.picks : []).slice(0, MAX_PICKS);
    if (!picks.length) return;

    if (this._locks.has(message.id)) return fail("SWFFG.Spend.Errors.Busy");
    this._locks.add(message.id);
    const lines = [];
    const problems = new Set();
    let level = "warn";
    try {
      for (const pick of picks) {
        const result = await this._spendOne(message, user, pick, request.context);
        if (result.line) lines.push(result.line);
        else {
          if (result.level) level = result.level;
          problems.add(picks.length > 1 && result.title ? `${result.title}: ${result.error}` : result.error);
        }
      }
    } catch (err) {
      console.error("Star Wars FFG | Spend Results failed", err);
      level = "error";
      problems.add(game.i18n.localize("SWFFG.Spend.Errors.Failed"));
    }
    // whatever went before a failure is paid for: it is announced, and can be undone
    try {
      if (lines.length) await this._announce(message, user, lines);
    } catch (err) {
      console.error("Star Wars FFG | Spend Results could not post its card", err);
    } finally {
      this._locks.delete(message.id);
    }
    this._feedback(user.id, [...problems].join(" "), level, { messageId: message.id, done: true });
  }

  /**
   * One pick of a request.
   * @returns {Promise<{line?: object, error?: string, title?: string, level?: string}>}
   */
  static async _spendOne(message, user, pick, context) {
    const option = this.options(message, context).find((entry) => entry.id === pick?.optionId);
    const fail = (key, data) => ({ title: option?.title, error: data ? game.i18n.format(key, data) : game.i18n.localize(key) });
    const symbol = pick?.symbol;
    const cost = option?.costs?.[symbol];
    if (!option || !cost) return fail("SWFFG.Spend.Errors.OptionMissing");
    if (!this.symbolsFor(user).includes(symbol)) return fail("SWFFG.Spend.Errors.GMOnly");
    const blocked = this.unavailableReason(message, option);
    if (blocked) return { title: option.title, error: blocked };

    const before = this.state(message);
    const available = this.rolled(message)[symbol] - before.spent[symbol];
    if (available < cost) {
      return fail("SWFFG.Spend.Errors.NotEnough", { symbol: game.i18n.localize(`SWFFG.Spend.Symbols.${symbol}`), cost, available });
    }
    if (option.max && before.history.filter((entry) => entry.option === option.id).length >= option.max) {
      return fail("SWFFG.Spend.Errors.MaxReached", { max: option.max });
    }
    const limit = this.limitUse(message, option);
    if (limit && limit.used >= limit.max) return fail("SWFFG.Spend.Errors.BoostCap", { max: limit.max });

    // Resolve who the effect lands on, from the same list the dialog offered.
    let target = null;
    const mode = this.passesToNextCharacter(option, pick.targetUuid)
      ? "nextCharacter"
      : option.target === "nextAlly" && !activeCombat() ? "ally" : option.target;
    if (mode && mode !== "nextAlly" && mode !== "nextCharacter") {
      const choices = this.targetChoices(message, mode, user);
      target = choices.find((choice) => choice.uuid === pick.targetUuid) ?? (choices.length === 1 ? choices[0] : null);
      if (!target && option.automation && !option.optionalTarget) {
        return fail({ target: "SWFFG.Spend.Errors.NoTarget", self: "SWFFG.Spend.Errors.NoRoller" }[mode] ?? "SWFFG.Spend.Errors.TargetRequired");
      }
    }

    // The effect first, the bookkeeping second: a spend that could not be carried out must not
    // be charged for.
    let result;
    try {
      result = await this._automate(message, option, target, mode, pick.placed);
    } catch (err) {
      CONFIG.logger?.warn?.("Spend Results: automation failed", err);
      return { title: option.title, error: err?.message || game.i18n.localize("SWFFG.Spend.Errors.Failed"), level: "error" };
    }

    // read again: some effects write to the roll or its record themselves
    const state = this.state(message);
    const id = foundry.utils.randomID();
    state.spent[symbol] += cost;
    state.extraHits += result?.extraHits ?? 0;
    state.secondHits += result?.secondHits ?? 0;
    state.damageDown += result?.damageDown ?? 0;
    state.history.push({ id, option: option.id, title: option.title, symbol, cost, user: user.id, target: target?.name ?? null, time: Date.now() });
    await message.update({ [`flags.starwarsffg.${FLAG}`]: state });
    return { line: { id, title: option.title, description: option.description || "", symbol, cost, summary: result?.summary ?? null, undo: this._undoOf(option, result) } };
  }

  /** How a spend is taken back, or null when it cannot be. */
  static _undoOf(option, result) {
    if (result?.undo) return result.undo;
    if (option.id === CRIT_OPTION || option.id === SECOND_CRIT_OPTION) return null;
    // the story's to tell: nothing was written but the price
    if (!option.automation) return { type: "none" };
    if (option.automation.type === "quality") {
      if (["autofire", "linked"].includes(option.automation.quality)) return { type: "none", extraHits: result?.extraHits ?? 0, secondHits: result?.secondHits ?? 0 };
      return null;
    }
    // these come back empty-handed when there was nothing to automate
    if (!result && ["maneuver", "itemDamage", "ammo"].includes(option.automation.type)) return { type: "none" };
    return null;
  }

  /* -------------------------------------------- */
  /*  Undo                                        */
  /* -------------------------------------------- */

  /** Whether a user may take back a line of a report card. */
  static canUndo(user, card, line) {
    const report = card?.flags?.starwarsffg?.[REPORT_FLAG];
    return Boolean(report && line?.undo && !line.undone && this.enabled && (user.isGM || report.user === user.id));
  }

  /** Ask for a line to be taken back. */
  static async requestUndo(cardId, lineId) {
    const request = { cardId, lineId, userId: game.user.id };
    if (game.user.isGM || !game.users.activeGM) return this.undo(request);
    game.socket.emit(SOCKET, { event: UNDO_EVENT, request });
  }

  /**
   * Take back one line: what it did, then its price.
   * @param {object} request `{cardId, lineId, userId}`
   */
  static async undo({ cardId, lineId, userId }) {
    const user = game.users.get(userId);
    const card = game.messages.get(cardId);
    const report = foundry.utils.deepClone(card?.flags?.starwarsffg?.[REPORT_FLAG] ?? null);
    const line = report?.lines?.find((entry) => entry.id === lineId);
    if (!user || !line || line.undone) return;
    const fail = (key) => this._feedback(user.id, game.i18n.localize(key));
    if (!this.canUndo(user, card, line)) return fail("SWFFG.Spend.Errors.NoPermission");
    const message = game.messages.get(report.source);
    if (!message) return fail("SWFFG.Spend.Errors.MessageGone");
    if (this._locks.has(message.id)) return fail("SWFFG.Spend.Errors.Busy");
    this._locks.add(message.id);
    try {
      if (!this.state(message).history.some((entry) => entry.id === line.id)) return fail("SWFFG.Spend.Undo.Gone");
      if (!(await this._revert(line.undo))) return fail("SWFFG.Spend.Undo.Gone");
      const state = this.state(message);
      state.spent[line.symbol] = Math.max(0, state.spent[line.symbol] - line.cost);
      state.extraHits = Math.max(0, state.extraHits - (line.undo.extraHits ?? 0));
      state.secondHits = Math.max(0, state.secondHits - (line.undo.secondHits ?? 0));
      state.history = state.history.filter((entry) => entry.id !== line.id);
      await message.update({ [`flags.starwarsffg.${FLAG}`]: state });
      line.undone = true;
      await card.update({ content: this._reportHTML(report), [`flags.starwarsffg.${REPORT_FLAG}`]: report });
    } catch (err) {
      console.error("Star Wars FFG | Undoing a spend failed", err);
      this._feedback(user.id, game.i18n.localize("SWFFG.Spend.Errors.Failed"), "error");
    } finally {
      this._locks.delete(message.id);
    }
  }

  /** Reverse what a spend did. @returns {Promise<boolean>} false when it has been used up or changed since */
  static async _revert(undo) {
    if (undo.type === "none") return true;
    if (undo.type === "passed") return (await PassedDice.takeBack(undo.id)) > 0;
    if (undo.type === "pending") {
      const combat = game.combats.get(undo.combatId);
      const pending = combat?.getFlag("starwarsffg", PENDING_FLAG) ?? [];
      if (!pending.some((entry) => entry.id === undo.id)) return false;
      await combat.setFlag("starwarsffg", PENDING_FLAG, pending.filter((entry) => entry.id !== undo.id));
      return true;
    }
    const actor = await fromUuid(undo.actorUuid).catch(() => null);
    if (!actor?.isOwner) return false;
    if (undo.type === "strain") return Boolean(await applyToTargetActor(actor, { type: "damage", path: undo.path, delta: -undo.delta, floor: true }));
    if (undo.type === "nextCheck") return removeNextCheckLocal(actor, undo.kind);
    if (undo.type === "status") return removeStatusLocal(actor, undo.statusId);
    if (undo.type === "maneuver") return CharacterPilot.ungrantManeuver(actor, undo);
    return false;
  }

  /**
   * Apply an option's mechanical effect.
   * @returns {Promise<?{summary: ?string, extraHits?: number, secondHits?: number, undo?: object}>} `undo`: see {@link _revert}
   */
  static async _automate(message, option, target, mode, placed = null) {
    const automation = option.automation;
    if (!automation) return null;
    const noGM = () => new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));

    if (automation.type === "quality") return WeaponQualities.applyQuality(message, automation, target);
    if (automation.type === "twoWeaponHit" || automation.type === "gunsBlazingImproved") return TwoWeapon.automate(message, automation, this.rollerActor(message));
    if (automation.type === "collision") return Collisions.automate(automation, this.rollerActor(message));
    if (String(automation.type).startsWith("cw-")) return CrewActions.automate(message, automation, target);
    if (automation.type === "improvisedBreak") return ImprovisedWeapons.breakFromSpend(message);
    if (automation.type === "exceedSpecs") return TalentOptions.automate(message, automation);
    if (automation.type === "sharedMemories") return SharedMemories.automate(automation);
    if (automation.type === "assassinate") return TalentCombat.automate(message, automation, target);
    if (String(automation.type).startsWith("ir-")) return ItemRules.automate(message, automation, target, this.rollerActor(message), this.rollerToken(message));
    if (automation.type === "gr-spend") return GearRules.automate(message, automation, target, this.rollerActor(message), this.rollerToken(message));
    if (String(automation.type).startsWith("ua-")) return PcAbilities.automate(message, automation, target, this.rollerActor(message));
    if (String(automation.type).startsWith("tm-")) return TalentMystic.automate(message, automation, target, this.rollerActor(message));
    if (String(automation.type).startsWith("ts-")) return TalentSpy.automate(message, automation, target, this.rollerActor(message));
    if (String(automation.type).startsWith("sb-")) return TalentSwashbuckler.automate(message, automation, this.rollerActor(message), this.rollerToken(message));
    if (String(automation.type).startsWith("tx-")) return TalentMisc.automate(message, automation, target, this.rollerActor(message));
    if (automation.type === "tt-spend") return TextTalents.automate(message, automation, placed);
    if (String(automation.type).startsWith("tv-")) return TalentVeterans.automate(message, automation, target);
    if (TalentUpgrades.handles(automation.type)) return TalentUpgrades.automate(message, automation, target, this.rollerActor(message));
    if (String(automation.type).startsWith("tr-")) return TalentReactions.automate(message, automation, target, this.rollerActor(message));
    if (String(automation.type).startsWith("tb-")) return TalentAttacks.automate(message, automation, target, this.rollerActor(message), this.rollerToken(message));
    if (["willbreaker", "willbreakerImproved", "masterOfArmsAction", "masterOfArmsMalfunction"].includes(automation.type)) return TalentActions.automate(message, automation, target, this.rollerActor(message));

    if (automation.type === "strain") {
      const actor = target?.actor;
      if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoRoller"));
      const stats = actor.system?.stats ?? {};
      // Strain, a vehicle's system strain, or wounds for the adversaries that take strain that way.
      const track = strainTrack(actor, automation.delta > 0);
      const before = Number(stats[track]?.value) || 0;
      // Normally caught by unavailableReason() before anything is charged; this is the backstop.
      if (!track || (automation.delta < 0 && before <= 0)) throw new Error(this.unavailableReason(message, option) ?? game.i18n.localize("SWFFG.Spend.Errors.Failed"));
      const after = Math.max(0, before + automation.delta);
      const applied = await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: automation.delta, floor: true });
      if (!applied) throw noGM();
      const key = automation.delta < 0 ? "StrainRecovered" : track === "wounds" ? "StrainAsWounds" : "StrainSuffered";
      return {
        summary: game.i18n.format(`SWFFG.Spend.Summary.${key}`, { actor: target.name, before, after }),
        undo: { type: "strain", actorUuid: actor.uuid, path: `system.stats.${track}.value`, delta: after - before },
      };
    }

    if (automation.type === "maneuver") {
      const actor = this._maneuverActor(option.target ? target?.actor : this.rollerActor(message));
      if (!actor) return null;
      const undo = { type: "maneuver", actorUuid: actor.uuid, ...CharacterPilot.grantRecord(actor, { withinLimit: !option.target }) };
      const applied = await applyToTargetActor(actor, { type: "grant-maneuver", withinLimit: !option.target });
      if (!applied) throw noGM();
      return { undo, summary: game.i18n.format("SWFFG.Spend.Summary.ManeuverGranted", { actor: target?.name ?? this.rollerToken(message)?.name ?? actor.name }) };
    }

    if (automation.type === "nextCheck") {
      const effect = statusLabel(NEXT_CHECK[automation.kind]);
      if (mode === "nextAlly") return this._grantNextAlly(message, automation.kind, effect);
      if (mode === "nextCharacter") {
        const roller = this.rollerActor(message);
        const author = message.author ?? game.users.get(message.user);
        const name = this.rollerToken(message)?.name || roller?.name || author?.name || "";
        const id = await PassedDice.queue(roller, automation.kind, { name, author });
        return { undo: { type: "passed", id }, summary: game.i18n.format("SWFFG.Spend.Summary.NextCharacterQueued", { effect, actor: name }) };
      }
      const actor = target?.actor;
      if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.TargetRequired"));
      const before = nextCheckCount(actor, automation.kind);
      const applied = await applyToTargetActor(actor, { type: "next-check", kind: automation.kind, amount: 1 });
      if (!applied) throw noGM();
      // A vehicle makes no checks of its own - its crew does, with their own skills - so on a vehicle
      // the status can only be a marker. Say so, rather than implying the dice have been handled.
      const key = actor.type === "vehicle" ? "SWFFG.Spend.Summary.NextCheckVehicle" : "SWFFG.Spend.Summary.NextCheck";
      return { undo: { type: "nextCheck", actorUuid: actor.uuid, kind: automation.kind }, summary: game.i18n.format(key, { effect, actor: target.name, count: before + 1 }) };
    }

    if (automation.type === "status") {
      const actor = target?.actor;
      if (!actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoRoller"));
      const statusId = STATUS[automation.status];
      const already = !!findStatusEffect(actor, statusId);
      const applied = await applyToTargetActor(actor, { type: "status", status: { statusId } });
      if (!applied) throw noGM();
      return { undo: already ? { type: "none" } : { type: "status", actorUuid: actor.uuid, statusId }, summary: game.i18n.format("SWFFG.Spend.Summary.Status", { actor: target.name, status: statusLabel(statusId) }) };
    }

    if (automation.type === "itemDamage") {
      // the attack's weapon (helpers/item-damage.js); a check with no weapon leaves it narrative
      const data = this.roll(message)?.data;
      const uuid = data?.flags?.starwarsffg?.uuid ?? data?.flags?.starwarsffg?.ffgUuid;
      const weapon = uuid ? await fromUuid(uuid) : null;
      if (automation.which === "own" && !weapon) return null;
      return ItemDamage.fromSpend(message, automation.which, target, weapon);
    }

    if (automation.type === "ammo") {
      // the weapon cannot be fired until it is reloaded (integrations/special-ammo.js); melee stays narrative
      const roll = this.roll(message);
      const uuid = roll?.data?.flags?.starwarsffg?.uuid ?? roll?.data?.flags?.starwarsffg?.ffgUuid;
      const weapon = uuid ? await fromUuid(uuid) : null;
      if (!weapon || !(await SpecialAmmo.runDry(weapon, roll.specialAmmo?.ammoId ?? null))) return null;
      return { summary: game.i18n.format("SWFFG.Spend.Summary.OutOfAmmo", { weapon: weapon.name }) };
    }

    return null;
  }

  /** The actor whose maneuvers the Character Pilot counts, or null when a free maneuver is only announced. */
  static _maneuverActor(actor) {
    return actor && actor.type !== "vehicle" && activeCombat() && CharacterPilot.enabled ? actor : null;
  }

  /**
   * "Add a boost to the next allied character's check". With slots, nobody knows who that is until
   * the slot is claimed, so the grant waits on the combat until then ({@link _resolvePending}).
   */
  static async _grantNextAlly(message, kind, effect) {
    const slot = this.nextAlliedSlot(message);
    if (!slot) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoAllySlot"));

    // Already known: a claimed slot, or a combat without slots at all.
    if (slot.claimant?.actor) {
      const applied = await applyToTargetActor(slot.claimant.actor, { type: "next-check", kind, amount: 1 });
      if (!applied) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
      return { undo: { type: "nextCheck", actorUuid: slot.claimant.actor.uuid, kind }, summary: game.i18n.format("SWFFG.Spend.Summary.NextCheck", { effect, actor: slot.claimant.name, count: nextCheckCount(slot.claimant.actor, kind) || 1 }) };
    }

    if (!game.user.isGM) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    const pending = foundry.utils.deepClone(slot.combat.getFlag("starwarsffg", PENDING_FLAG) ?? []);
    const id = foundry.utils.randomID();
    pending.push({ id, kind, slotId: slot.turn.id, round: slot.round, index: slot.index, side: slot.side, by: this.rollerActor(message)?.uuid ?? null });
    await slot.combat.setFlag("starwarsffg", PENDING_FLAG, pending);
    return { undo: { type: "pending", combatId: slot.combat.id, id }, summary: game.i18n.format("SWFFG.Spend.Summary.NextAllyQueued", { effect }) };
  }

  /**
   * Who takes a queued grant: whoever claimed its slot, else the first of that side to have claimed a later slot. Its
   * own slot may never be claimed: its unit went down, or the GM ran the NPC without claiming.
   * @returns {?Combatant}
   */
  static _pendingClaimant(combat, entry) {
    const claimantOf = (round, slotId) => {
      const claimant = combat.combatants.get(combat.getSlotClaims(round, slotId));
      return claimant?.actor && !claimant.isDefeated ? claimant : null;
    };
    const exact = claimantOf(entry.round, entry.slotId);
    if (exact || !Number.isFinite(entry.index)) return exact;
    for (let round = entry.round; round <= combat.round; round++) {
      const last = round === combat.round ? combat.turn : combat.turns.length - 1;
      for (let index = round === entry.round ? entry.index : 0; index <= last; index++) {
        const turn = combat.turns[index];
        if (!turn || this._slotSide(combat, turn) !== entry.side) continue;
        const claimant = claimantOf(round, turn.id);
        if (claimant) return claimant;
      }
    }
    return null;
  }

  static async _givePending(entry, actor, name) {
    const { count } = await applyNextCheckLocal(actor, entry.kind, 1);
    await ChatMessage.create({
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${loc("SWFFG.Spend.Summary.NextCheck", { effect: statusLabel(NEXT_CHECK[entry.kind]), actor: name, count })}</div></div>`,
      speaker: { alias: name },
    });
  }

  /**
   * A character is about to roll while its side's slot is up and nobody has claimed it: it is the "next ally" all the
   * same. Called as a roll dialog opens; the dialog shows the dice once the status lands (RollBuilderFFG#_watchRoller).
   * @param {?Actor} actor
   */
  static async handOver(actor) {
    const combat = activeCombat();
    if (!actor || !this._handOverEntries(combat, actor).length) return;
    if (game.users.activeGM?.isSelf) await this._handOver(combat, actor);
    else game.socket.emit(SOCKET, { event: HAND_OVER_EVENT, actorUuid: actor.uuid, combatId: combat.id, userId: game.user.id });
  }

  static _handOverEntries(combat, actor) {
    if (!combat || !usesSlots(combat)) return [];
    const slot = combat.turns?.[combat.turn];
    const combatant = combat.combatants.find((candidate) => candidate.actor?.uuid === actor.uuid);
    if (!slot || !combatant || combatant.isDefeated || slotClaimant(combat, slot)) return [];
    const side = combatantDisposition(combatant);
    if (this._slotSide(combat, slot) !== side) return [];
    return (combat.getFlag("starwarsffg", PENDING_FLAG) ?? []).filter((entry) => {
      // an ally's check: not another one of whoever passed it on
      if (entry.side !== side || !Number.isFinite(entry.index) || entry.by === actor.uuid) return false;
      return combat.round > entry.round || (combat.round === entry.round && combat.turn >= entry.index);
    });
  }

  static async _handOver(combat, actor) {
    if (this._locks.has(combat.id)) return;
    this._locks.add(combat.id);
    try {
      const entries = this._handOverEntries(combat, actor);
      if (!entries.length) return;
      const taken = new Set(entries.map((entry) => entry.id));
      const pending = combat.getFlag("starwarsffg", PENDING_FLAG) ?? [];
      await combat.setFlag("starwarsffg", PENDING_FLAG, pending.filter((entry) => !taken.has(entry.id)));
      for (const entry of entries) await this._givePending(entry, actor, actor.token?.name ?? actor.name);
    } catch (err) {
      CONFIG.logger?.warn?.("Spend Results: failed to hand over a queued next-check grant", err);
    } finally {
      this._locks.delete(combat.id);
    }
  }

  /** Hand out queued "next ally" grants as slots are claimed. Active GM only. */
  static async _resolvePending(combat) {
    if (!game.users.activeGM?.isSelf || !usesSlots(combat)) return;
    const pending = combat.getFlag("starwarsffg", PENDING_FLAG);
    if (!Array.isArray(pending) || !pending.length) return;
    if (this._locks.has(combat.id)) return;
    this._locks.add(combat.id);
    try {
      const keep = [];
      for (const entry of pending) {
        // it waits, over the end of the round too, until someone of that side acts
        const claimant = this._pendingClaimant(combat, entry);
        if (claimant) await this._givePending(entry, claimant.actor, claimant.name);
        else keep.push(entry);
      }
      if (keep.length !== pending.length) await combat.setFlag("starwarsffg", PENDING_FLAG, keep);
    } catch (err) {
      CONFIG.logger?.warn?.("Spend Results: failed to resolve a queued next-check grant", err);
    } finally {
      this._locks.delete(combat.id);
    }
  }

  /**
   * Post the card that says what was bought, with the same visibility as the roll it came from.
   * @param {ChatMessage} message
   * @param {User} user
   * @param {object[]} lines  as {@link _spendOne} returns them
   */
  static async _announce(message, user, lines) {
    const report = { source: message.id, user: user.id, name: user.name, lines };
    const data = { content: this._reportHTML(report), speaker: message.speaker, flags: { starwarsffg: { [REPORT_FLAG]: report } } };
    const whisper = (message.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = whisper;
    if (message.blind) data.blind = true;
    await ChatMessage.create(data);
  }

  static _reportHTML(report) {
    const lines = report.lines.map((line) => `
        <div class="ffg-spend-line${line.undone ? " undone" : ""}" data-line="${escapeHTML(line.id)}">
          <div class="ffg-spend-card-title"><span class="ffg-spend-badge">${symbolIcon(line.symbol)}<b>${line.cost}</b></span> <strong>${escapeHTML(line.title)}</strong></div>
          ${line.undone ? `<div class="ffg-spend-card-desc">${loc("SWFFG.Spend.Undo.Done")}</div>` : `
          ${line.description ? `<div class="ffg-spend-card-desc">${richText(line.description)}</div>` : ""}
          ${line.summary ? `<div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(line.summary)}</div>` : ""}`}
        </div>`);
    return `
      <div class="ffg-spend-card">${lines.join("")}
        <div class="ffg-spend-card-by">${loc("SWFFG.Spend.SpentBy", { user: report.name })}</div>
      </div>`;
  }

  /** The Undo buttons of a report card, for whoever may press them. */
  static _bindReport(message, html) {
    const report = message.flags?.starwarsffg?.[REPORT_FLAG];
    if (!report) return false;
    for (const element of html.find(".ffg-spend-line[data-line]")) {
      const line = report.lines?.find((entry) => entry.id === element.dataset.line);
      if (!this.canUndo(game.user, message, line) || element.querySelector(".ffg-spend-undo")) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ffg-spend-undo";
      button.dataset.tooltip = game.i18n.localize("SWFFG.Spend.Undo.Tooltip");
      button.innerHTML = `<i class="fa-solid fa-rotate-left" inert></i> ${loc("SWFFG.Spend.Undo.Button")}`;
      element.querySelector(".ffg-spend-card-title")?.append(button);
    }
    return true;
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  static registerSettings() {
    // the boosts and upgrades waiting for the next character to roll, and the query that claims them
    PassedDice.registerSettings();
    game.settings.registerMenu("starwarsffg", CUSTOM_SETTING, {
      name: game.i18n.localize("SWFFG.Spend.Settings.Name"),
      label: game.i18n.localize("SWFFG.Spend.Settings.Label"),
      hint: game.i18n.localize("SWFFG.Spend.Settings.Hint"),
      icon: "fa-solid fa-coins",
      type: SpendOptionsSettings,
      restricted: true,
    });
    game.settings.register("starwarsffg", LAYOUT_SETTING, {
      name: "SWFFG.Spend.Layout.Name",
      hint: "SWFFG.Spend.Layout.Hint",
      scope: "client",
      config: this.enabled,
      default: "card",
      type: String,
      choices: { card: "SWFFG.Spend.Layout.Card", window: "SWFFG.Spend.Layout.Window" },
      onChange: () => SpendPanel.redraw(),
    });
    game.settings.register("starwarsffg", CUSTOM_SETTING, {
      name: CUSTOM_SETTING,
      scope: "world",
      default: [],
      config: false,
      type: Object,
    });
  }

  /** Socket and document hooks. Call once, at ready. */
  static register() {
    game.socket.on(SOCKET, async (data) => {
      if (data?.event === REQUEST_EVENT) {
        // one executor: the active GM
        if (game.users.activeGM?.isSelf) await this.process(data.request);
      } else if (data?.event === UNDO_EVENT) {
        if (game.users.activeGM?.isSelf) await this.undo(data.request);
      } else if (data?.event === HAND_OVER_EVENT) {
        if (!game.users.activeGM?.isSelf) return;
        const actor = await fromUuid(data.actorUuid);
        const user = game.users.get(data.userId);
        const combat = game.combats.get(data.combatId);
        if (actor && user && combat && actor.testUserPermission(user, "OWNER")) await this._handOver(combat, actor);
      } else if (data?.event === FEEDBACK_EVENT && data.userId === game.user.id) {
        this._onFeedback(data);
      }
    });

    Hooks.on("updateChatMessage", (message) => SpendResultsDialog.refresh(message.id));
    Hooks.on("deleteChatMessage", (message) => SpendResultsDialog.instances.get(message.id)?.close());
    SpendPanel.register();
    Hooks.on("targetToken", () => SpendResultsDialog.refresh());
    Hooks.on("updateCombat", (combat) => {
      this._resolvePending(combat);
      SpendResultsDialog.refresh();
    });
  }
}

/* -------------------------------------------- */
/*  Dialog                                      */
/* -------------------------------------------- */

/**
 * The spend dialog for one roll. It stays open across spends and redraws from the message, so what
 * it offers is always what is actually left.
 */
export class SpendResultsDialog extends ApplicationV2 {
  constructor(options = {}) {
    super(options);
    this.messageId = options.messageId;
    this.context = SpendResults.defaultContext();
    /** True between sending a spend and hearing how it went; the pay buttons are held meanwhile. */
    this.pending = false;
  }

  /** message id -> open dialog */
  static instances = new Map();

  static DEFAULT_OPTIONS = {
    classes: ["starwarsffg", "ffg-spend-dialog"],
    tag: "div",
    window: {
      title: "SWFFG.Spend.Dialog.Title",
      icon: "fa-solid fa-coins",
      resizable: true,
    },
    position: {
      width: 560,
      height: 620,
    },
  };

  static open(messageId) {
    let dialog = this.instances.get(messageId);
    if (!dialog) {
      dialog = new this({ id: `ffg-spend-${messageId}`, messageId });
      this.instances.set(messageId, dialog);
    }
    dialog.render({ force: true });
    return dialog;
  }

  /** Redraw one dialog, or all of them. */
  static refresh(messageId = null) {
    for (const [id, dialog] of this.instances) {
      if (messageId && id !== messageId) continue;
      if (messageId) dialog.pending = false;
      if (dialog.rendered) dialog.render();
    }
  }

  /** A spend this client asked for has been answered (either way): release the buttons. */
  static settle() {
    for (const dialog of this.instances.values()) {
      if (!dialog.pending) continue;
      dialog.pending = false;
      if (dialog.rendered) dialog.render();
    }
  }

  get message() {
    return game.messages.get(this.messageId) ?? null;
  }

  /** @override */
  async close(options) {
    SpendResultsDialog.instances.delete(this.messageId);
    return super.close(options);
  }

  /** @override */
  async _renderHTML(_context, _options) {
    const root = document.createElement("div");
    root.className = "ffg-spend-body";
    const message = this.message;
    if (!message) {
      root.innerHTML = `<p class="notes">${loc("SWFFG.Spend.Errors.MessageGone")}</p>`;
      return root;
    }

    const rolled = SpendResults.rolled(message);
    const remaining = SpendResults.remaining(message);
    const state = SpendResults.state(message);
    const allowed = SpendResults.symbolsFor(game.user);
    const options = SpendResults.options(message, this.context);

    const header = SYMBOLS.filter((symbol) => rolled[symbol] > 0)
      .map((symbol) => `<span class="ffg-spend-badge${remaining[symbol] ? "" : " spent"}">${symbolIcon(symbol)}<b>${remaining[symbol]}</b><small>/ ${rolled[symbol]}</small></span>`)
      .join("");

    const tabs = ["combat", "general"]
      .map((context) => `<button type="button" class="ffg-spend-tab${context === this.context ? " active" : ""}" data-context="${context}">${loc(`SWFFG.Spend.Context.${context}`)}</button>`)
      .join("");

    const row = (option) => {
      const used = state.history.filter((entry) => entry.option === option.id).length;
      const limit = SpendResults.limitUse(message, option);
      const exhausted = (!!option.max && used >= option.max) || (!!limit && limit.used >= limit.max);
      const blocked = SpendResults.unavailableReason(message, option);
      const targetOk = !blocked && SpendResults.targetAvailable(option, message);
      const buttons = Object.entries(option.costs)
        .filter(([symbol]) => allowed.includes(symbol))
        .map(([symbol, cost]) => {
          const disabled = this.pending || exhausted || !targetOk || remaining[symbol] < cost;
          return `<button type="button" class="ffg-spend-pay" data-option="${escapeHTML(option.id)}" data-symbol="${symbol}" ${disabled ? "disabled" : ""}>${symbolIcon(symbol)}<b>${cost}</b></button>`;
        })
        .join("");
      if (!buttons) return "";
      const count = option.max
        ? ` <span class="ffg-spend-count">${used}/${option.max}</span>`
        : limit
          ? ` <span class="ffg-spend-count" data-tooltip="${loc("SWFFG.Spend.BoostCapTooltip", { max: limit.max })}">${limit.used}/${limit.max}</span>`
          : used ? ` <span class="ffg-spend-count">×${used}</span>` : "";
      return `
        <div class="ffg-spend-option${exhausted ? " exhausted" : ""}">
          <div class="ffg-spend-option-text">
            <div class="ffg-spend-option-title">${escapeHTML(option.title)}${count}</div>
            ${option.description ? `<div class="ffg-spend-option-desc">${richText(option.description)}</div>` : ""}
            ${blocked ? `<div class="ffg-spend-target missing">${escapeHTML(blocked)}</div>` : SpendResults.targetControl(option, message)}
          </div>
          <div class="ffg-spend-option-pay">${buttons}</div>
        </div>`;
    };

    const section = (group, positive) => {
      const rows = options
        .filter((option) => option.group === group)
        .filter((option) => positive === null || positive === PLAYER_SYMBOLS.some((symbol) => symbol in option.costs))
        .map(row)
        .join("");
      return rows;
    };

    const blocks = [];
    const weapon = section("weapon", null);
    if (weapon) blocks.push(`<h3>${loc("SWFFG.Spend.Groups.Weapon")}</h3>${weapon}`);
    const positive = section("table", true);
    if (positive) blocks.push(`<h3>${loc("SWFFG.Spend.Groups.Positive")}</h3>${positive}`);
    const negative = section("table", false);
    if (negative) blocks.push(`<h3>${loc("SWFFG.Spend.Groups.Negative")}</h3>${negative}`);
    const talent = section("talent", null);
    if (talent) blocks.push(`<h3>${loc("SWFFG.Spend.Groups.Talent")}</h3>${talent}`);
    const itemRules = section("item", null);
    if (itemRules) blocks.push(`<h3>${loc("SWFFG.Spend.Groups.Item")}</h3>${itemRules}`);
    const custom = section("custom", null);
    if (custom) blocks.push(`<h3>${loc("SWFFG.Spend.Groups.Custom")}</h3>${custom}`);

    root.innerHTML = `
      <header class="ffg-spend-header">
        <div class="ffg-spend-badges">${header}</div>
        <div class="ffg-spend-tabs">${tabs}</div>
      </header>
      ${game.user.isGM ? "" : `<p class="notes">${loc("SWFFG.Spend.Dialog.PlayerNote")}</p>`}
      <div class="ffg-spend-options">${blocks.join("") || `<p class="notes">${loc("SWFFG.Spend.Dialog.Nothing")}</p>`}</div>`;
    return root;
  }

  /** @override */
  _replaceHTML(result, content, _options) {
    const scroll = content.querySelector(".ffg-spend-options")?.scrollTop ?? 0;
    content.replaceChildren(result);
    const list = content.querySelector(".ffg-spend-options");
    if (list) list.scrollTop = scroll;
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    for (const tab of root.querySelectorAll(".ffg-spend-tab")) {
      tab.addEventListener("click", () => {
        this.context = tab.dataset.context;
        this.render();
      });
    }
    for (const button of root.querySelectorAll(".ffg-spend-pay")) {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        if (this.pending) return;
        const rowElement = button.closest(".ffg-spend-option");
        this.pending = true;
        for (const other of root.querySelectorAll(".ffg-spend-pay")) other.disabled = true;
        // If the answer never comes (the GM dropped mid-request), do not hold the dialog forever.
        setTimeout(() => {
          if (!this.pending) return;
          this.pending = false;
          if (this.rendered) this.render();
        }, 5000);
        await SpendResults.request({
          messageId: this.messageId,
          context: this.context,
          picks: [{
            optionId: button.dataset.option,
            symbol: button.dataset.symbol,
            targetUuid: rowElement?.querySelector("[data-target]")?.value ?? null,
          }],
        });
      });
    }
  }
}

/* -------------------------------------------- */
/*  Custom options                              */
/* -------------------------------------------- */

/** Settings window for the GM's own spend options. */
export class SpendOptionsSettings extends FFGFormApplication {
  static DEFAULT_OPTIONS = {
    id: "ffg-spend-options",
    classes: ["starwarsffg", "ffg-spend-options"],
    window: {
      title: "SWFFG.Spend.Settings.Title",
      resizable: true,
    },
    position: {
      width: 640,
      height: 520,
    },
    form: {
      closeOnSubmit: true,
    },
  };

  static PARTS = {
    content: {
      root: true,
      template: "systems/starwarsffg/templates/dialogs/ffg-spend-options.html",
    },
  };

  async _prepareContext(_options) {
    const stored = game.settings.get("starwarsffg", CUSTOM_SETTING);
    return {
      options: (Array.isArray(stored) ? stored : []).map((option) => ({ ...option, symbols: this._symbolChoices(option.symbol) })),
      blank: { id: "", title: "", description: "", cost: 1, symbols: this._symbolChoices("advantage") },
    };
  }

  _symbolChoices(selected) {
    return SYMBOLS.map((symbol) => ({ value: symbol, label: game.i18n.localize(`SWFFG.Spend.Symbols.${symbol}`), selected: symbol === selected }));
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    const list = root.querySelector("[data-option-list]");
    const template = root.querySelector("template[data-option-template]");
    root.querySelector("[data-add-option]")?.addEventListener("click", (event) => {
      event.preventDefault();
      list.append(template.content.cloneNode(true));
      list.lastElementChild?.querySelector("input[name='title']")?.focus();
    });
    root.addEventListener("click", (event) => {
      const remove = event.target.closest?.("[data-remove-option]");
      if (!remove) return;
      event.preventDefault();
      remove.closest("[data-option-row]")?.remove();
    });
    root.querySelector("button[name='reset']")?.addEventListener("click", (event) => {
      event.preventDefault();
      list.replaceChildren();
    });
  }

  /** @override */
  async _updateObject(_event, formData) {
    // The marker field is always present; without it the form data never reached us, and writing
    // would wipe every custom option (see LanguageSettings for the failure this guards against).
    if (formData["spend-options-form"] === undefined) {
      CONFIG.logger?.warn?.("SpendOptionsSettings: submit contained no form marker; ignoring.");
      return;
    }
    // Repeated field names arrive as a string for one row and an array for several.
    const list = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
    const titles = list(formData.title);
    const ids = list(formData.id);
    const symbols = list(formData.symbol);
    const costs = list(formData.cost);
    const descriptions = list(formData.description);

    const options = [];
    titles.forEach((rawTitle, index) => {
      const title = String(rawTitle ?? "").trim();
      if (!title) return;
      options.push({
        id: ids[index] || foundry.utils.randomID(),
        title,
        symbol: SYMBOLS.includes(symbols[index]) ? symbols[index] : "advantage",
        cost: Math.clamp(Math.trunc(Number(costs[index])) || 1, 1, 20),
        description: String(descriptions[index] ?? "").trim(),
      });
    });
    await game.settings.set("starwarsffg", CUSTOM_SETTING, options);
  }
}
