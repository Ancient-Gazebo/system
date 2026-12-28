/**
 * FFG Star Wars Enhancements' Special Ammo, as far as the system's attacks go.
 *
 * The module lets a weapon load another item as its ammunition: gear (a magazine, a box of special
 * rounds) or a weapon / vehicle weapon (a missile, a grenade). It spends the rounds and shows the ammo
 * on the roll card. What the ammo DOES is the system's business, because only the system builds the
 * dice pool and the weapon copy that Apply Damage, Apply Crit and Spend Results read:
 *
 *  - The loaded ammo's modifiers act on the weapon that fires it, like a quality installed on the
 *    weapon: Roll / Result / Dice Modifiers go into the pool (DiceHelpers.getModifiers), skill-scoped
 *    ones into the pool of the skill rolled (assemblePool / the crew roll), Weapon Stat damage and
 *    critical, and the qualities themselves, onto the attack. Gear ammo brings its own modifiers and
 *    its qualities.
 *  - Ammo with a weapon profile of its own - a weapon or vehicle weapon (a grenade, a missile), or gear
 *    switched from one (`flags.starwarsffg.weaponProfile`, helpers/item-type-switch.js) - is what the
 *    launcher fires: its damage and Critical rating REPLACE the launcher's base ones (the launcher's own
 *    modifiers and the attack's boosts still apply on top), and each of its qualities replaces the
 *    launcher's quality of the same name instead of adding to it (a Z50's Blast 6 firing a Blast 4
 *    grenade is Blast 4, not 10), in the pool as well (DiceHelpers.getModifiers). The launcher's other
 *    qualities (Cumbersome) stay. Ammo with no Critical rating ("-") leaves the attack with none.
 *    Attachments on the ammo count: a weapon's damage and Critical are read as derived, gear's are
 *    added from its attachments, and both bring their attachments' qualities and dice modifiers.
 *  - The attack's share is worked out when the roll is made and kept on the roll
 *    (`RollFFG#specialAmmo`), laid over the weapon copy the same way Attack Boosts are, so a card read
 *    later, a reroll or a Bond Invocation sees what the ammo was when it was fired.
 *  - Gear flagged as ammo gives its holder nothing (isSpecialAmmoGearEffect in ActiveEffectFFG#isSuppressed,
 *    kept there so that file imports nothing new). Gear turns its
 *    Roll / Result / Dice Modifiers into effects on EVERY skill (ModifierHelpers.explodeMod), which is
 *    right for a gadget and wrong for a magazine: Accurate on special rounds added a boost to Charm.
 *
 * Which ammo a weapon takes (6.0.0): by TYPE, not by name. The weapon's `special-ammo.types` lists the ammo
 * types it accepts and the ammo's `ammo-data.type` says what it is (AMMO_TYPE_KEYS; the Crafting Wizard fills
 * both in). The older name list (`ammoFilter`) still works beside it, and a weapon with neither takes any ammo.
 * `candidates` is the list every picker shows: the roll dialog's, the tag under a weapon on the actor sheets,
 * and the module's own panel on the item sheet. Dropping ammo on a weapon (its sheet or its row) loads it.
 *
 * How many rounds (table ruling): ammo is unlimited while any of it is carried, unless
 *  - it has a Threshold of its own (`ammoMax`, the module's magazine), or
 *  - the ammo has Limited Ammo or, failing that, the weapon a magazine size: each item then holds that many shots, the ones
 *    fired from the current item counted in `ammo-data.spent` (Limited Ammo 1, a grenade: one item a shot), or
 *  - threat or despair made the weapon run dry: `flags.starwarsffg.outOfAmmo` on the WEAPON, `{period, ammo}`,
 *    with the ids of the ammo it ran out of ("own" for its standard rounds), for the rest of the encounter.
 *    Other ammo still fires, and Reload (the tag's button) clears it.
 *
 * Mixed Load (6.0.17, the weapon's `special-ammo.mixed`): the weapon holds several kinds of ammo at once, listed in
 * `special-ammo.loads` as `{id, name, count, set}`: the shots of that ammo in the weapon, and how many were put in
 * (what Reload goes back to). Together they are no more than the weapon's Limited Ammo; a weapon without one holds
 * all that is carried of each kind, and `count` is not used. Loading only sets ammo aside: it is spent as always, when
 * it is fired, so what a stack no longer has is not in the weapon either. Go through `loadout`, never `loads`:
 * it finds stacks again by name and applies both limits. `roundsLeft` is then what is left IN THE WEAPON,
 * `carriedRounds` what the character has; `choices` is what the pickers offer.
 *
 * Rounds with rules of their own (6.0.30; an FC1's flechettes): an Anti-Vehicle round (helpers/anti-vehicle.js) makes the
 * attack Anti-Vehicle (`antiVehicle` on the record), and its setback against small targets counts (ItemRules.extras).
 * When the target calls for the other kind, the roll dialog says so and offers to switch (`mismatch`). It never
 * switches by itself: which round to spend is the player's choice.
 *
 * What a loaded weapon amounts to (6.0.31) is worked out in ONE place, `forRoll` + `applyToItemData`: the card, the rows of the
 * actor sheets (`rowStats`, with the tag's eye button for the stats before ammo) and `fired` all go through them. Code that asks
 * what a weapon in hand can do reads `withAmmo(weapon)` (its qualities) or `fired(weapon)` (its numbers too), never the bare item.
 *
 * Rounds before a reload (6.0.32): a weapon holds `magazineSize` shots: the maximum of Enable Ammo, else the sheet option Magazine Size
 * (`config.magazineSize`), else its Limited Ammo. One item of ammo with no Limited Ammo of its own fills it once (`supply`).
 * `flags.starwarsffg.roundsUsed` on the weapon counts those fired since it was last loaded, whatever it fires and with the module on or
 * off; `rounds` gives what is left, `spendRound` takes one off (the system does, as the roll is made, never the module). A Mixed Load counts
 * in its `loads`, a weapon with Enable Ammo in its own counter, and something used up when it is used (a grenade) in its quantity.
 *
 * By hand (table ruling, 6.0.33): the - uses a round up as a shot does, out of the weapon AND the ammo carried, and the + takes that back
 * (`changeRounds`). What is carried counts the rounds in the weapon, and the counter names ALL of it (`_countText`), so that it goes down with each round;
 * the spare ones are in its tooltip. `openAdjust` (6.0.34; a click on the counter, or on the tag of an ammo item's own row) sets any of the numbers behind
 * it: the rounds in the weapon and how many it holds, the quantity, the rounds in each item (`config.roundsPerItem` on the ammo, before its Limited Ammo
 * and the weapon's magazine size) and the total. A reload, or loading another
 * kind, before the magazine is empty loses what is left in it (`_lost`), after a question; a weapon loaded one round at a time (`loadsByHand`:
 * the sheet option Loading, else by name and by what it fires) and a Mixed Load are only topped up. Ammo nobody counts is never lost.
 *
 * What a reload takes (6.0.33): the Reload buttons go through `_reloadByHand`, which in combat pays with a maneuver of the Character Pilot (not with
 * Shift held). `reload` itself is free, or paid with its `pay`, called once nothing can stop the reload any more: whatever charges for one (Energy
 * Transfer, recharging gear) passes it instead of charging first. `canReload` says whether it would do anything. Each one is a card in chat
 * (flag `reload`), whose Undo puts the rounds and the maneuver back while the weapon is as that reload left it (`flags.starwarsffg.reloadId`).
 *
 * Each extra hit bought from Linked or Auto-fire fires one more round (table ruling, 6.0.32): `extraRound`, off the weapon's count and
 * off the ammo carried, given back by `returnRound` when the spend is undone. `extraRoundProblem` says when there is none left for it.
 *
 * An empty weapon cannot be fired: `problem` says why, `refuse` stops the roll dialog opening when there is no
 * other ammo to pick in it, `refuseRoll` stops the Roll button. A weapon whose types are all ordnance (NO_STANDARD:
 * a grenade launcher, an anti-material rifle) has no standard rounds, so it needs ammo loaded.
 *
 * The module's flags are read off the documents directly (getFlag throws for a scope that is not active), and
 * everything but running dry is a no-op unless the module is active and its Enable Special Ammo setting is on.
 */
import { shownStat } from "../helpers/shown-stat.js";
import ModifierHelpers from "../helpers/modifiers.js";
import AttackBoosts from "../helpers/attack-boosts.js";
import WeaponQualities, { bareQualityName } from "../helpers/weapon-qualities.js";
import ItemRules from "../helpers/item-rules.js";
import { skillKeyIn, systemSkillKey } from "../helpers/skill-keys.js";
import { preparedSystemCopy } from "../datamodels/sheet-data.js";
import { workingAttachments } from "../helpers/working-attachments.js";
import { isAntiVehicle, isAntiVehicleRound } from "../helpers/anti-vehicle.js";
import WeaponAmmo from "../helpers/weapon-ammo.js";
import TalentUses from "../helpers/talent-uses.js";
import { applyToTargetActor } from "../helpers/gm-bridge.js";
import { activeCombat } from "../helpers/combat-turns.js";
import { rollSpeaker } from "../helpers/roll-speaker.js";
import { escapeHTML } from "../helpers/html.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";

export const MODULE_ID = "ffg-star-wars-enhancements";

const WEAPON_TYPES = ["weapon", "shipweapon"];
const AMMO_TYPES = ["gear", "weapon", "shipweapon"];

/** What ammo can be, and what a weapon can accept. Labels: SWFFG.SpecialAmmo.Types.<key>. */
export const AMMO_TYPE_KEYS = ["simple", "solid", "smart", "am", "microRocket", "flechette", "grenade", "mortar", "missile", "torpedo"];

/** Types with no standard rounds to assume: a weapon that takes nothing else fires only what is loaded in it. */
const NO_STANDARD = new Set(["am", "microRocket", "flechette", "grenade", "mortar", "missile", "torpedo"]);

/** The key a weapon's standard rounds run dry under. */
const OWN = "own";

/** What is used up by using it, by name, unless the name says it fires something: its Limited Ammo is its quantity, not a magazine. */
const USED_UP = /\b(grenade|detonator|explosive|mine|charge|bomb|bola|javelin)s?\b/i;
const FIRES = /\b(launcher|tube|rack|gun|rifle|pistol|mounting|mortar)s?\b/i;

/** What goes in a weapon one at a time, whatever the weapon: an anti-material rifle has a magazine. */
const SINGLES = new Set(["simple", "microRocket", "flechette", "grenade", "mortar", "missile", "torpedo"]);

/** Weapons loaded one round at a time, by name. */
const HAND_LOADED = /\b(revolvers?|(pump|lever|bolt|break)[- ]?action|pump|(shot|scatter)guns?|double[- ]barrel(ed|led)?|muskets?|derringers?)\b/i;

/** Marker on a weapon copy once the ammo is on it (see AttackBoosts.applyToItemData). */
const MARK = "specialAmmoApplied";

/** The same for its range, which Attack Boosts know nothing about. */
const RANGE_MARK = "specialAmmoRange";

/** The Limited Ammo quality, by name as OggDude imports it ("Limited Ammo"). */
const isLimitedAmmo = (quality) => String(quality?.name ?? "").trim().toLowerCase() === "limited ammo";

const int = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
};

const moduleFlags = (doc) => doc?.flags?.[MODULE_ID];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.SpecialAmmo.${key}`, data) : game.i18n.localize(`SWFFG.SpecialAmmo.${key}`));

/** A name as the accepted names compare it: a comma separates two names there, so it cannot be part of one. */
const nameKey = (name) => String(name ?? "").replace(/,/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

export default class SpecialAmmo {
  /**
   * Gear ticked as ammo gives its carrier nothing while Special Ammo is on (ActiveEffectFFG#isSuppressed)
   * and is ordinary gear while it is off. The module's setting does not reload the page, so the
   * characters carrying such gear are prepared again when it changes, on every client.
   */
  static register() {
    Hooks.on("updateSetting", (setting) => {
      if (setting?.key !== `${MODULE_ID}.special-ammo-enable`) return;
      const actors = new Set(game.actors ?? []);
      for (const token of canvas?.tokens?.placeables ?? []) if (token.actor) actors.add(token.actor);
      for (const actor of actors) {
        if (!actor.items?.some((item) => item.type === "gear" && this.isAmmo(item))) continue;
        actor.reset();
        if (actor.sheet?.rendered) actor.sheet.render();
      }
    });
  }

  /** @returns {boolean} whether the module is running with Special Ammo switched on */
  static get enabled() {
    if (!game.modules?.get(MODULE_ID)?.active) return false;
    try {
      return Boolean(game.settings.get(MODULE_ID, "special-ammo-enable"));
    } catch (err) {
      return false;
    }
  }

  /** @returns {boolean} whether an item is flagged "Can Be Used As Ammo" by the module */
  static isAmmo(item) {
    return moduleFlags(item)?.["ammo-data"]?.canBeUsedAsAmmo === true;
  }

  /* -------------------------------------------- */
  /*  Which ammo                                  */
  /* -------------------------------------------- */

  /** @returns {{key: string, label: string}[]} the ammo types, for the module's item sheet panels */
  static get types() {
    return AMMO_TYPE_KEYS.map((key) => ({ key, label: t(`Types.${key}`) }));
  }

  /** @returns {boolean} whether a weapon fires special ammo at all (the module's box on its sheet) */
  static uses(weapon) {
    return WEAPON_TYPES.includes(weapon?.type) && this.enabled && moduleFlags(weapon)?.["special-ammo"]?.hasSpecialAmmo === true;
  }

  /** What a weapon accepts: ammo types, and names (compare with nameKey). */
  static accepted(weapon) {
    const setup = moduleFlags(weapon)?.["special-ammo"] ?? {};
    return {
      types: (Array.isArray(setup.types) ? setup.types : []).filter((type) => AMMO_TYPE_KEYS.includes(type)),
      names: String(setup.ammoFilter ?? "").split(",").map(nameKey).filter(Boolean),
    };
  }

  /** @returns {boolean} whether a weapon takes this ammo; one that lists no types and no names takes any */
  static accepts(weapon, ammo) {
    const { types, names } = this.accepted(weapon);
    if (!types.length && !names.length) return true;
    return types.includes(moduleFlags(ammo)?.["ammo-data"]?.type) || names.includes(nameKey(ammo?.name));
  }

  /** @returns {boolean} whether a weapon has no standard rounds, and fires only what is loaded in it */
  static needsAmmo(weapon) {
    if (!this.uses(weapon)) return false;
    const { types } = this.accepted(weapon);
    return types.length > 0 && types.every((type) => NO_STANDARD.has(type));
  }

  static _actor(weapon) {
    return weapon?.actor ?? (weapon?.parent instanceof Actor ? weapon.parent : null);
  }

  /** The ammo its holder carries that a weapon takes, by name. */
  static candidates(weapon) {
    return (this._actor(weapon)?.items?.filter(
      (item) => item.id !== weapon.id && AMMO_TYPES.includes(item.type) && this.isAmmo(item) && this.accepts(weapon, item)
    ) ?? []).sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
  }

  /** The ammo that can be picked to fire: what a weapon takes, or what is in it with a Mixed Load. */
  static choices(weapon) {
    return this.isMixed(weapon) ? this.loadout(weapon).map((entry) => entry.item) : this.candidates(weapon);
  }

  /**
   * The stack ammo is taken from: the one picked, another of the same name once it is gone or used up, or the
   * used up one when there is no other. Null when it is gone.
   */
  static _stack(weapon, id, name) {
    const items = this._actor(weapon)?.items;
    if (!items) return null;
    const valid = (item) => item && item.id !== weapon.id && AMMO_TYPES.includes(item.type) && this.isAmmo(item);
    const picked = items.get(id);
    if (valid(picked) && this.carriedRounds(picked, weapon) > 0) return picked;
    const key = nameKey(picked?.name ?? name);
    const spare = key ? items.find((item) => valid(item) && nameKey(item.name) === key && this.carriedRounds(item, weapon) > 0) : null;
    return spare ?? (valid(picked) ? picked : null);
  }

  /**
   * What a weapon has loaded. When the ammo picked for it is gone or used up, another stack of the same name
   * takes its place, never a different kind; and a weapon that needs ammo, with none picked, takes the only
   * kind its holder has for it. With a Mixed Load that is the only kind left in the weapon.
   * @param {Item|object} weapon
   * @returns {{item: ?Item, missing: ?string}} the ammo, or the name of the picked ammo that is gone
   */
  static selection(weapon) {
    const none = { item: null, missing: null };
    if (!this.uses(weapon)) return none;
    const setup = moduleFlags(weapon)["special-ammo"];
    const items = this._actor(weapon)?.items;
    if (!items) return none;
    const only = () => {
      if (!this.needsAmmo(weapon)) return null;
      const ready = this.choices(weapon).filter((item) => this.hasRound(item, weapon));
      return ready.length && ready.every((item) => nameKey(item.name) === nameKey(ready[0].name)) ? ready[0] : null;
    };
    if (!setup.selectedAmmo) return { item: only(), missing: null };
    const item = this._stack(weapon, setup.selectedAmmo, setup.selectedName);
    if (this.isMixed(weapon) && !(item && this.hasRound(item, weapon))) {
      const last = only();
      if (last) return { item: last, missing: null };
    }
    if (item) return { item, missing: null };
    return { item: null, missing: items.get(setup.selectedAmmo)?.name ?? setup.selectedName ?? t("UnknownAmmo") };
  }

  /* -------------------------------------------- */
  /*  Mixed Load                                  */
  /* -------------------------------------------- */

  /** @returns {boolean} whether a weapon holds several kinds of ammo at once */
  static isMixed(weapon) {
    return this.uses(weapon) && moduleFlags(weapon)["special-ammo"].mixed === true;
  }

  /** @returns {number} the shots a weapon holds, Infinity when it counts none */
  static capacity(weapon) {
    return this.magazineSize(weapon) || Infinity;
  }

  /**
   * What is in a weapon with a Mixed Load, within its Limited Ammo and what is still carried (see the header).
   * @returns {{item: Item, count: number, set: number}[]} a used up kind stays, with a count of 0
   */
  static loadout(weapon) {
    if (!this.isMixed(weapon)) return [];
    const stored = moduleFlags(weapon)["special-ammo"].loads;
    const capacity = this.capacity(weapon);
    let room = capacity;
    const list = [];
    for (const entry of Array.isArray(stored) ? stored : []) {
      const item = this._stack(weapon, entry?.id, entry?.name);
      if (!item) continue;
      const carried = this.carriedRounds(item, weapon);
      const known = list.find((other) => other.item === item);
      const row = known ?? { item, count: 0, set: 0 };
      if (!known) list.push(row);
      if (capacity === Infinity) {
        row.count = row.set = carried;
        continue;
      }
      const count = Math.max(0, Math.min(int(entry.count), carried - row.count, room));
      room -= count;
      row.count += count;
      row.set = Math.max(row.count, row.set + int(entry.set));
    }
    return list;
  }

  /** @returns {?{count: number, capacity: number}} how full a Mixed Load is; null where nothing is counted */
  static loadState(weapon) {
    const capacity = this.capacity(weapon);
    if (capacity === Infinity || !this.isMixed(weapon)) return null;
    return { count: this.loadout(weapon).reduce((sum, entry) => sum + entry.count, 0), capacity };
  }

  /** The shots of some ammo that can go in a weapon: what is carried, without what other Mixed Loads hold. */
  static available(ammo, weapon) {
    let rounds = this.carriedRounds(ammo, weapon);
    for (const other of this._actor(weapon)?.items ?? []) {
      if (other.id === weapon.id || !this.isMixed(other) || this.capacity(other) === Infinity) continue;
      rounds -= this.loadout(other).find((entry) => entry.item === ammo)?.count ?? 0;
    }
    return Math.max(0, rounds);
  }

  /**
   * Put a mix in a weapon. Everything over the weapon's Limited Ammo or what is available is left out.
   * @param {Item} weapon
   * @param {{item: Item, count: number, set?: number}[]} rows  `set` when it is not the count: the mix Reload goes back to
   * @param {object} [options]  the update's
   */
  static async setLoadout(weapon, rows, options = {}) {
    let room = this.capacity(weapon);
    const loads = [];
    for (const { item, count, set } of rows) {
      const taken = room === Infinity ? (count > 0 ? 1 : 0) : Math.max(0, Math.min(int(count), this.available(item, weapon), room));
      if (room !== Infinity) room -= taken;
      if (taken > 0 || int(set) > 0) loads.push({ id: item.id, name: item.name, count: taken, set: Math.max(taken, int(set)) });
    }
    const change = { mixed: true, loads };
    // what was picked to fire is not in it any more: take the first kind that is, or the standard rounds
    const setup = moduleFlags(weapon)?.["special-ammo"] ?? {};
    const ready = loads.filter((entry) => entry.count > 0);
    if (setup.selectedAmmo ? !ready.some((entry) => entry.id === setup.selectedAmmo) : this.needsAmmo(weapon)) {
      const next = this.needsAmmo(weapon) ? ready[0] : null;
      Object.assign(change, { selectedAmmo: next?.id ?? "", selectedName: next?.name ?? "" });
    }
    await weapon.update({
      [`flags.${MODULE_ID}.special-ammo`]: change,
      // loading is a reload: it ends having run dry
      ...(weapon.flags?.starwarsffg?.outOfAmmo ? { "flags.starwarsffg.outOfAmmo": { period: "", ammo: [] } } : {}),
    }, options);
  }

  /** The mix as it was put in, as far as there is ammo for it: what Reload does. */
  static _refilled(weapon) {
    let room = this.capacity(weapon);
    return this.loadout(weapon).map(({ item, set }) => {
      const count = Math.max(0, Math.min(set, this.available(item, weapon), room));
      room -= count;
      return { item, count, set };
    });
  }

  /** @returns {boolean} whether a weapon holds less than it could (a Mixed Load: than was put in), with ammo there to fill it up */
  static needsRefill(weapon) {
    if (!this.loadState(weapon)) {
      const state = this.rounds(weapon);
      return Boolean(state) && state.count < state.max;
    }
    const now = this.loadout(weapon);
    return this._refilled(weapon).some((entry, index) => entry.count > now[index].count);
  }

  /** @returns {boolean} whether a reload would put anything in a weapon, or end its having run dry */
  static canReload(weapon) {
    const { item, missing } = this.selection(weapon);
    if (!this.isDry(weapon, item)) return this.needsRefill(weapon);
    const state = this.rounds(weapon);
    if (state) return state.max > 0;
    return item ? this.hasRound(item, weapon) : !missing && !this.needsAmmo(weapon);
  }

  /** The personal weapons of some actors that something else than their Reload button could reload, the empty ones first. */
  static reloadable(actors) {
    const weapons = actors.flatMap((actor) => actor.items.filter((item) => item.type === "weapon" && item.isOwner && this.canReload(item)));
    return weapons.sort((a, b) => Number(Boolean(this.problem(b))) - Number(Boolean(this.problem(a))));
  }

  /** "Revolver (5/8)", for a list to pick from. */
  static nameWithRounds(weapon) {
    const state = this.rounds(weapon);
    return state ? `${weapon.name} (${state.count}/${state.capacity})` : weapon.name;
  }

  /** The Mixed Load box of a weapon's sheet. Switched on for the first time, what was loaded goes in, as much as fits. */
  static async setMixed(weapon, mixed, options = {}) {
    const loaded = mixed ? this.selection(weapon).item : null;
    const first = mixed && !moduleFlags(weapon)?.["special-ammo"]?.loads?.length;
    await weapon.update({ [`flags.${MODULE_ID}.special-ammo.mixed`]: Boolean(mixed) }, options);
    if (first && loaded) await this.setLoadout(weapon, [{ item: loaded, count: Math.min(this.capacity(weapon), this.available(loaded, weapon)) }], options);
  }

  /**
   * One shot out of a Mixed Load. The module calls this when it spends the round of a card, before it takes
   * the round off the ammo itself.
   */
  static async spendLoaded(weapon, ammo) {
    if (!this.loadState(weapon)) return;
    const loads = this.loadout(weapon).map(({ item, count, set }) => ({ id: item.id, name: item.name, count: item.id === ammo.id ? Math.max(0, count - 1) : count, set }));
    await weapon.update({ [`flags.${MODULE_ID}.special-ammo.loads`]: loads });
  }

  /* -------------------------------------------- */
  /*  Rounds before a reload                      */
  /* -------------------------------------------- */

  /** @returns {number} the shots a weapon holds before a reload (see the header); 0 when it counts none */
  static magazineSize(weapon) {
    if (!WEAPON_TYPES.includes(weapon?.type)) return 0;
    const counter = WeaponAmmo.tracks(weapon) ? int(WeaponAmmo.of(weapon).max) : 0;
    return Math.max(0, counter) || Math.max(0, int(weapon.flags?.starwarsffg?.config?.magazineSize)) || this.limitedAmmo(weapon);
  }

  /** @returns {boolean} whether a weapon counts in Enable Ammo's counter; a Mixed Load counts in its own list */
  static _tracks(weapon) {
    return WeaponAmmo.tracks(weapon) && !this.isMixed(weapon);
  }

  /** @returns {boolean} whether a weapon counts the shots of its magazine itself (see the header) */
  static hasMagazine(weapon) {
    if (!WEAPON_TYPES.includes(weapon?.type) || WeaponAmmo.tracks(weapon) || this.isMixed(weapon)) return false;
    const size = this.magazineSize(weapon);
    if (size <= 0 || this.isAmmo(weapon)) return false;
    return size > 1 || this.uses(weapon) || FIRES.test(weapon.name) || !USED_UP.test(weapon.name);
  }

  /**
   * Whether a weapon is loaded one round at a time, so that reloading it early loses nothing.
   * @param {Item} weapon
   * @param {?Item} [ammo]  what is in it
   */
  static loadsByHand(weapon, ammo = null) {
    const choice = int(weapon?.flags?.starwarsffg?.config?.loading);
    if (choice) return choice === 2;
    if (HAND_LOADED.test(weapon?.name ?? "")) return true;
    // an arrow, a grenade, a missile, a canister: put in one by one, or an item each
    return Boolean(ammo) && (SINGLES.has(moduleFlags(ammo)?.["ammo-data"]?.type) || this.ownSize(ammo) === 1);
  }

  /** The shots in a weapon that counts them, run dry or not, before what is carried is looked at. */
  static _held(weapon) {
    if (this._tracks(weapon)) return Math.max(0, WeaponAmmo.of(weapon).value);
    return this.hasMagazine(weapon) ? Math.max(0, this.magazineSize(weapon) - Math.max(0, int(weapon.flags?.starwarsffg?.roundsUsed))) : 0;
  }

  /** The rounds in a weapon's magazine that a reload, or other ammo, would lose. A magazine nothing was fired from is kept. */
  static _lost(weapon) {
    if (this.isMixed(weapon)) return 0;
    const { item } = this.selection(weapon);
    if (!this._isCounted(item, weapon) || this.loadsByHand(weapon, item)) return 0;
    const held = this._held(weapon);
    return held < this.magazineSize(weapon) || this.isDry(weapon, item) ? Math.min(held, this.carriedRounds(item, weapon)) : 0;
  }

  /** The rounds of some ammo that the other weapons of its holder have in them. */
  static _elsewhere(ammo, weapon) {
    let count = 0;
    for (const other of this._actor(weapon)?.items ?? []) {
      if (other.id === weapon.id || !this.uses(other)) continue;
      if (this.loadState(other)) count += this.loadout(other).find((entry) => entry.item === ammo)?.count ?? 0;
      else if (this.countsShots(other) && this.selection(other).item === ammo) count += this._held(other);
    }
    return count;
  }

  /**
   * The shots left in a weapon before it has to be reloaded.
   * @param {Item} weapon
   * @returns {?{count: number, capacity: number, max: number}} `max`: what a reload fills it to, with what is carried;
   *   null for a weapon that counts nothing
   */
  static rounds(weapon) {
    const mix = this.loadState(weapon);
    if (mix) return { ...mix, max: this._refilled(weapon).reduce((sum, entry) => sum + entry.count, 0) };
    const capacity = this.magazineSize(weapon);
    if (capacity <= 0 || !this.countsShots(weapon)) return null;
    const { item, missing } = this.selection(weapon);
    const carried = item ? this.carriedRounds(item, weapon) : missing || this.needsAmmo(weapon) ? 0 : Infinity;
    const left = this.isDry(weapon, item) ? 0 : this._held(weapon);
    const count = Math.min(left, carried);
    // what is in another weapon does not go in this one
    const free = carried === Infinity ? carried : Math.max(count - this._lost(weapon), carried - this._lost(weapon) - this._elsewhere(item, weapon));
    return { count, capacity, max: Math.min(capacity, free) };
  }

  /** @returns {boolean} whether a weapon has fired all it holds, with more there to reload it with */
  static isSpent(weapon) {
    const state = this.countsShots(weapon) ? this.rounds(weapon) : null;
    return Boolean(state) && state.count <= 0 && state.max > 0;
  }

  /** Changes to the rounds in a weapon wait for each other: each counts from what the one before it left. */
  static _counting = Promise.resolve();

  static _queue(change) {
    const result = this._counting.then(change);
    this._counting = result.catch(() => {});
    return result;
  }

  /** @returns {boolean} whether the - was used, or a shot fired, since a weapon was loaded: what the + takes back */
  static canReturn(weapon) {
    const { item, missing } = this.selection(weapon);
    if (missing || (!item && this.needsAmmo(weapon)) || this.isDry(weapon, item)) return false;
    const mix = this.loadState(weapon);
    if (mix) return mix.count < mix.capacity && this.loadout(weapon).some((entry) => entry.item === item && entry.count < entry.set);
    return this.countsShots(weapon) && this._held(weapon) < this.magazineSize(weapon);
  }

  /**
   * The - and + of a weapon's row: rounds used up without an attack, or that taken back.
   * @param {Item} weapon
   * @param {number} delta
   * @returns {Promise<void>}
   */
  static changeRounds(weapon, delta) {
    return this._queue(async () => {
      for (let step = Math.abs(int(delta)); step > 0; step -= 1) {
        const ammo = this.selection(weapon).item;
        if (delta < 0) {
          // of a Mixed Load, the kind picked to fire
          const left = this.loadState(weapon) ? (ammo ? this.roundsLeft(ammo, weapon) : 0) : this.rounds(weapon)?.count ?? 0;
          if (left <= 0) return;
          await this._take(weapon, ammo);
        } else {
          if (!this.canReturn(weapon)) return;
          await this._giveBack(weapon, ammo, { inWeapon: true, carried: this._isCounted(ammo, weapon) });
        }
      }
    });
  }

  /** @returns {boolean} whether a shot takes a round off the weapon itself (a Mixed Load's is the module's to take) */
  static countsShots(weapon) {
    return this._tracks(weapon) || this.hasMagazine(weapon);
  }

  /**
   * A shot was fired: one round less in the weapon (-1: one put back). Counted from the shots fired and not from what is shown,
   * which is cut to the ammo carried: the module takes the same shot off that, before this or after it.
   */
  static spendRound(weapon, shots = 1) {
    return this._queue(() => this._spend(weapon, shots));
  }

  static async _spend(weapon, shots = 1) {
    if (this._tracks(weapon)) {
      const { value } = WeaponAmmo.of(weapon);
      // one put back does not go over its size: it was reloaded since
      return void (await WeaponAmmo.set(weapon, shots < 0 ? Math.max(value, Math.min(value - shots, this.magazineSize(weapon) || Infinity)) : value - shots));
    }
    if (!this.hasMagazine(weapon)) return;
    const used = Math.max(0, int(weapon.flags?.starwarsffg?.roundsUsed));
    await weapon.update({ "flags.starwarsffg.roundsUsed": Math.max(0, Math.min(used + shots, this.magazineSize(weapon))) });
  }

  /**
   * One round used up: out of the weapon, and off the ammo carried.
   * @returns {Promise<{inWeapon: boolean, carried: boolean}>} what there was to take
   */
  static async _take(weapon, ammo) {
    const mixed = Boolean(ammo) && this.loadState(weapon) !== null;
    const inWeapon = mixed ? this.roundsLeft(ammo, weapon) > 0 : this.countsShots(weapon) && this._inWeapon(weapon) > 0;
    const carried = this._isCounted(ammo, weapon) && this.carriedRounds(ammo, weapon) > 0;
    // a Mixed Load first: its count is cut to what is carried
    if (inWeapon && mixed) await this.spendLoaded(weapon, ammo);
    else if (inWeapon) await this._spend(weapon);
    if (carried) await this._changeCarried(ammo, weapon, -1);
    return { inWeapon, carried };
  }

  /** Give back what _take took. */
  static async _giveBack(weapon, ammo, { inWeapon, carried }) {
    if (carried && ammo) await this._changeCarried(ammo, weapon, 1);
    if (!inWeapon) return;
    if (this.isMixed(weapon)) {
      if (ammo && this.loadState(weapon)) await this.setLoadout(weapon, this.loadout(weapon).map((entry) => ({ ...entry, count: entry.count + (entry.item === ammo ? 1 : 0) })));
    } else await this._spend(weapon, -1);
  }

  /* -------------------------------------------- */
  /*  Extra hits: Linked and Auto-fire            */
  /* -------------------------------------------- */

  /**
   * The live weapon and ammo behind an attack's card.
   * @param {RollFFG} roll
   * @param {"primary"|"second"} [which]  of a two-weapon attack
   * @returns {?{weapon: Item, ammo: ?Item, gone: boolean}} `gone`: it fired ammo that is not there any more
   */
  static _shotOf(roll, which = "primary") {
    const pair = which === "second" ? roll?.twoWeapon : null;
    const flags = roll?.data?.flags?.starwarsffg;
    const uuid = which === "second" ? pair?.uuid : flags?.uuid ?? flags?.ffgUuid;
    let weapon = null;
    try {
      weapon = uuid ? fromUuidSync(uuid) : null;
    } catch (err) {
      weapon = null;
    }
    if (!(weapon instanceof Item) || !WEAPON_TYPES.includes(weapon.type) || !this._actor(weapon)) return null;
    const ammoId = (which === "second" ? pair : roll)?.specialAmmo?.ammoId ?? null;
    const ammo = ammoId ? this._actor(weapon).items.get(ammoId) ?? null : null;
    return { weapon, ammo, gone: Boolean(ammoId) && !ammo };
  }

  /** @returns {boolean} whether some ammo, fired from a weapon, is counted at all */
  static _isCounted(ammo, weapon) {
    return Boolean(ammo) && this.supply(ammo, weapon).kind !== "unlimited";
  }

  /** Why an attack has no round for one more hit of its weapon, or null. A weapon that ran dry after the shot has had its despair. */
  static extraRoundProblem(roll, which = "primary") {
    const shot = this._shotOf(roll, which);
    if (!shot) return null;
    const { weapon, ammo, gone } = shot;
    const empty = this.isDry(weapon, ammo) ? false : this.countsShots(weapon) ? this._inWeapon(weapon) < 1 : this.isMixed(weapon) && ammo ? this.roundsLeft(ammo, weapon) < 1 : false;
    if (!empty && !gone && !(this._isCounted(ammo, weapon) && this.carriedRounds(ammo, weapon) < 1)) return null;
    return t("Rounds.NoExtra", { weapon: weapon.name });
  }

  /** The rounds a weapon that counts its own shots has in it. */
  static _inWeapon(weapon) {
    return this.rounds(weapon)?.count ?? (this._tracks(weapon) ? WeaponAmmo.of(weapon).value : 0);
  }

  /**
   * One more round, for an extra hit.
   * @param {RollFFG} roll
   * @param {"primary"|"second"} [which]
   * @returns {Promise<?{weaponUuid: string, ammoId: ?string, inWeapon: boolean, carried: boolean, name: string}>} what was taken,
   *   for returnRound; null when nothing is counted
   */
  static async extraRound(roll, which = "primary") {
    const shot = this._shotOf(roll, which);
    if (!shot?.weapon.isOwner) return null;
    const { weapon, ammo } = shot;
    const { inWeapon, carried } = await this._queue(() => this._take(weapon, ammo));
    if (!inWeapon && !carried) return null;
    return { weaponUuid: weapon.uuid, ammoId: ammo?.id ?? null, inWeapon, carried, name: weapon.name };
  }

  /** Give back what extraRound took. */
  static async returnRound(taken) {
    const weapon = taken?.weaponUuid ? await fromUuid(taken.weaponUuid).catch(() => null) : null;
    if (!weapon?.isOwner) return;
    const ammo = taken.ammoId ? this._actor(weapon)?.items.get(taken.ammoId) ?? null : null;
    await this._queue(() => this._giveBack(weapon, ammo, taken));
  }

  /** Add to or take from the rounds of some ammo that are carried, however it counts them. */
  static async _changeCarried(ammo, weapon, delta) {
    const { kind, per } = this.supply(ammo, weapon);
    if (kind === "unlimited") return;
    const path = `flags.${MODULE_ID}.ammo-data`;
    const total = Math.max(0, this.carriedRounds(ammo, weapon) + delta);
    // a magazine that is not refilled from the quantity is only itself
    if (kind === "magazine" && !this._autoDeplete) return void (await ammo.update({ [`${path}.ammoCurrent`]: Math.min(per, total) }));
    const quantity = Math.ceil(total / per);
    const missing = quantity * per - total;
    await ammo.update({
      ...(quantity !== this.quantity(ammo) ? { "system.quantity.value": quantity } : {}),
      ...(kind === "magazine" ? { [`${path}.ammoCurrent`]: quantity ? per - missing : 0 } : { [`${path}.spent`]: missing }),
    });
  }

  /** The module's Automatically Deplete: an empty magazine is refilled from the quantity. */
  static get _autoDeplete() {
    try {
      return Boolean(game.settings.get(MODULE_ID, "special-ammo-auto-deplete"));
    } catch (err) {
      return false;
    }
  }

  /** The round of an attack that was made, taken by the GM off a weapon the user does not own. */
  static async takeRound(weapon) {
    if (!(weapon instanceof Item) || !this.countsShots(weapon)) return;
    // an NPC's weapon fired by a player it was sent to, or a ship the gunner does not own
    if (weapon.isOwner) await this.spendRound(weapon);
    else if (weapon.parent instanceof Actor) await applyToTargetActor(weapon.parent, { type: "roll-costs", ammoItemId: weapon.id });
  }

  /** The weapons whose loading window is open on this client. */
  static _loading = new Set();

  /**
   * The window that loads a mix: how many shots of each kind go in the weapon.
   * @param {Item} weapon
   * @param {object} [options]
   * @param {?Item} [options.add]  ammo dropped on the weapon, which starts with one more
   * @returns {Promise<boolean>} whether something was loaded
   */
  static async openLoader(weapon, { add = null } = {}) {
    if (!weapon?.isOwner || !this.isMixed(weapon) || this._loading.has(weapon.uuid)) return false;
    const now = this.loadout(weapon);
    const kinds = [...now.map((entry) => entry.item), ...this.candidates(weapon).filter((item) => !now.some((entry) => entry.item === item))]
      .filter((item) => this.available(item, weapon) > 0)
      .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    if (!kinds.length) {
      ui.notifications.warn(t("Mix.None", { weapon: weapon.name }));
      return false;
    }
    const capacity = this.capacity(weapon);
    const counted = capacity !== Infinity;
    const refill = this._refilled(weapon);
    const rows = kinds.map((item) => {
      const available = this.available(item, weapon);
      return { item, available, count: Math.min(now.find((entry) => entry.item === item)?.count ?? 0, available), refill: refill.find((entry) => entry.item === item)?.count ?? 0 };
    });
    const added = rows.find((row) => row.item === add);
    if (added && !counted) added.count = 1;
    else if (added && added.count < added.available && rows.reduce((sum, row) => sum + row.count, 0) < capacity) added.count += 1;

    // an element, which DialogV2 does not sanitize; it copies the HTML out of it, so it is wired up once drawn
    const content = document.createElement("div");
    content.innerHTML = `<div class="ffg-ammo-loader">
      <p class="hint">${escapeHTML(counted ? t("Mix.Hint", { count: capacity }) : t("Mix.HintFree"))}</p>
      ${rows.map(({ item, available, count }, index) => `
        <div class="ffg-ammo-loader-row" data-row="${index}">
          <img src="${escapeHTML(item.img)}" alt="" />
          <label for="ffg-ammo-load-${weapon.id}-${index}"><span>${escapeHTML(item.name)}</span>
            <small>${escapeHTML(t("Mix.Carried", { count: available === Infinity ? "\u221e" : available }))}</small></label>
          ${counted ? `<button type="button" data-step="-1" aria-label="${escapeHTML(t("Mix.Less"))}"><i class="fa-solid fa-minus"></i></button>
          <input id="ffg-ammo-load-${weapon.id}-${index}" type="number" min="0" step="1" value="${count}" />
          <button type="button" data-step="1" aria-label="${escapeHTML(t("Mix.More"))}"><i class="fa-solid fa-plus"></i></button>`
          : `<input id="ffg-ammo-load-${weapon.id}-${index}" type="checkbox" ${count > 0 ? "checked" : ""} ${available > 0 ? "" : "disabled"} />`}
        </div>`).join("")}
      ${counted ? `<div class="ffg-ammo-loader-total"></div>` : ""}</div>`;
    let root = null;
    let inputs = [];
    const paint = () => {
      if (!counted) return;
      const counts = inputs.map((input) => Math.max(0, int(input.value)));
      const total = counts.reduce((sum, count) => sum + count, 0);
      root.querySelector(".ffg-ammo-loader-total").textContent = t("Mix.Total", { count: total, capacity });
      for (const [index, row] of [...root.querySelectorAll("[data-row]")].entries()) {
        row.querySelector('[data-step="-1"]').disabled = counts[index] <= 0;
        row.querySelector('[data-step="1"]').disabled = total >= capacity || counts[index] >= rows[index].available;
      }
    };
    // a number typed in is cut to what is available and what still fits
    const fit = (input) => {
      const others = inputs.reduce((sum, other) => (other === input ? sum : sum + Math.max(0, int(other.value))), 0);
      input.value = Math.max(0, Math.min(int(input.value), rows[inputs.indexOf(input)].available, capacity - others));
      paint();
    };
    const wire = (dialog) => {
      root = dialog.element.querySelector(".ffg-ammo-loader");
      inputs = [...root.querySelectorAll("input")];
      if (!counted) return;
      root.addEventListener("click", (event) => {
        const button = event.target.closest("[data-step]");
        if (!button) return;
        const input = button.parentElement.querySelector("input");
        input.value = int(input.value) + Number(button.dataset.step);
        fit(input);
      });
      for (const input of inputs) input.addEventListener("input", () => fit(input));
      paint();
    };

    this._loading.add(weapon.uuid);
    try {
      const answer = await DialogV2.wait({
        window: { title: t("Mix.Title", { weapon: weapon.name }), icon: "fa-solid fa-layer-group" },
        classes: ["dialog", "starwarsffg", "ffg-ammo-loader-dialog"],
        position: { width: 420 },
        content,
        render: (_event, dialog) => wire(dialog),
        buttons: [
          {
            action: "load",
            icon: "fa-solid fa-check",
            label: t("Mix.Load"),
            default: true,
            callback: () => ({ counts: inputs.map((input) => (counted ? int(input.value) : Number(input.checked))) }),
          },
          ...(counted && rows.some((row) => row.refill > row.count) ? [{
            action: "refill",
            icon: "fa-solid fa-rotate",
            label: t("Mix.Same"),
            type: "button", // a submit button's event knows no Shift
            callback: (event) => ({ refill: true, shiftKey: event?.shiftKey }),
          }] : []),
          { action: "cancel", icon: "fa-solid fa-xmark", label: game.i18n.localize("SWFFG.Cancel") },
        ],
        rejectClose: false,
      });
      if (!answer || typeof answer !== "object") return false;
      if (answer.refill) return await this._reloadByHand(weapon, answer);
      await this.setLoadout(weapon, rows.map(({ item }, index) => ({ item, count: answer.counts[index] })));
      return true;
    } finally {
      this._loading.delete(weapon.uuid);
    }
  }

  /* -------------------------------------------- */
  /*  Rounds                                      */
  /* -------------------------------------------- */

  /** The Limited Ammo an item has, its attachments' included; 0 without. */
  static limitedAmmo(item) {
    return item?.system ? WeaponQualities.qualities(item).limitedammo?.rank ?? 0 : 0;
  }

  /** The rounds one item of some ammo holds whatever fires it: what was set for it, else its Limited Ammo; 0 when the weapon decides. */
  static ownSize(ammo) {
    return Math.max(0, int(ammo?.flags?.starwarsffg?.config?.roundsPerItem)) || this.limitedAmmo(ammo);
  }

  /**
   * How ammo is counted when a weapon fires it (see the header).
   * @param {Item} ammo
   * @param {?Item} [weapon]
   * @returns {{kind: "unlimited"|"magazine"|"limited", per: number}} `per`: the shots one item holds
   */
  static supply(ammo, weapon = null) {
    const data = moduleFlags(ammo)?.["ammo-data"] ?? {};
    if (data.unlimited === true) return { kind: "unlimited", per: Infinity };
    const max = Number(data.ammoMax) || 0;
    if (max > 0) return { kind: "magazine", per: max };
    const rank = this.ownSize(ammo) || this.magazineSize(weapon);
    return rank > 0 ? { kind: "limited", per: rank } : { kind: "unlimited", per: Infinity };
  }

  /** How many of an ammo item are carried; an empty box is one, as on a new item. */
  static quantity(ammo) {
    const stored = ammo?.system?.quantity?.value ?? ammo?.system?.quantity;
    if (stored === null || stored === undefined || typeof stored === "object") return 1;
    return Math.max(0, Number(stored) || 0);
  }

  /** The rounds of some ammo a weapon can fire: all that is carried, or what is in the weapon with a Mixed Load. */
  static roundsLeft(ammo, weapon = null) {
    if (!weapon || !this.isMixed(weapon)) return this.carriedRounds(ammo, weapon);
    return this.loadout(weapon).find((entry) => entry.item.id === ammo.id)?.count ?? 0;
  }

  /**
   * The rounds ammo has left. A magazine (Threshold above 0) goes by the module's own rules: its current
   * rounds, and with Automatically Deplete on, a full magazine for each further unit of quantity (an empty
   * magazine with quantity behind it is refilled first).
   * @param {Item} ammo
   * @param {?Item} [weapon] the weapon firing it, whose Limited Ammo counts when the ammo has none
   * @returns {number}
   */
  static carriedRounds(ammo, weapon = null) {
    const data = moduleFlags(ammo)?.["ammo-data"] ?? {};
    if (data.unlimited === true) return Infinity;
    const quantity = this.quantity(ammo);
    const { kind, per } = this.supply(ammo, weapon);
    if (kind === "magazine") {
      const current = Math.max(0, Number(data.ammoCurrent) || 0);
      if (!this._autoDeplete || quantity <= 0) return current;
      return (current > 0 ? current : per) + (quantity - 1) * per;
    }
    if (quantity <= 0) return 0;
    if (kind === "unlimited") return Infinity;
    // the shots fired from the item in use; counted against a weapon that holds fewer, it still has one left
    const spent = Math.min(per - 1, Math.max(0, int(data.spent)));
    return quantity * per - spent;
  }

  /** @returns {boolean} whether ammo has a round to fire */
  static hasRound(ammo, weapon = null) {
    return this.roundsLeft(ammo, weapon) > 0;
  }

  /**
   * Take one shot off ammo counted by Limited Ammo. The module calls this when it spends the round of a card;
   * it keeps its magazines itself.
   * @returns {Promise<number>} the rounds left
   */
  static async spendLimited(ammo, weapon) {
    const { kind, per } = this.supply(ammo, weapon);
    if (kind !== "limited" || !(this.carriedRounds(ammo, weapon) > 0)) return this.roundsLeft(ammo, weapon);
    const spent = Math.min(per - 1, Math.max(0, int(moduleFlags(ammo)?.["ammo-data"]?.spent))) + 1;
    const used = spent >= per;
    await ammo.update({
      ...(used ? { "system.quantity.value": this.quantity(ammo) - 1 } : {}),
      [`flags.${MODULE_ID}.ammo-data.spent`]: used ? 0 : spent,
    });
    return this.roundsLeft(ammo, weapon);
  }

  /**
   * The ammo loaded in a weapon, with a round left, or null.
   * @param {Item|object} weapon the weapon being fired (an Item, or a plain copy carrying `_id` / `uuid`)
   * @returns {?Item}
   */
  static loaded(weapon) {
    const { item } = this.selection(weapon);
    return item && this.hasRound(item, weapon) ? item : null;
  }

  /* -------------------------------------------- */
  /*  Running dry, and firing an empty weapon     */
  /* -------------------------------------------- */

  /** @returns {boolean} whether a weapon ran out of this ammo (null: its standard rounds) this encounter */
  static isDry(weapon, ammo = null) {
    const record = weapon?.flags?.starwarsffg?.outOfAmmo;
    if (!Array.isArray(record?.ammo) || !record.ammo.includes(ammo?.id ?? OWN)) return false;
    return record.period === TalentUses.period("encounter");
  }

  /**
   * Threat or despair: the weapon runs out of what it fires. One that counts its own rounds (Enable Ammo) is
   * emptied; any other cannot fire that ammo (with a Mixed Load: anything in it) again this encounter, until it is
   * reloaded.
   * @param {Item} weapon
   * @param {?string} [firedId]  the ammo the attack fired (null: standard rounds), which may not be what is loaded
   *   by the time the despair is spent; left out, what is loaded now
   * @returns {Promise<boolean>} false when there is nothing to run out of (not a ranged weapon, not the user's)
   */
  static async runDry(weapon, firedId = undefined) {
    if (!(weapon instanceof Item) || !WEAPON_TYPES.includes(weapon.type) || !weapon.isOwner) return false;
    if (this._tracks(weapon)) {
      const { item } = this.selection(weapon);
      const held = Math.min(this._held(weapon), item ? this.carriedRounds(item, weapon) : 0);
      await WeaponAmmo.set(weapon, 0);
      // the counter does not tell a magazine that ran out from one that was fired: the rest of it goes now
      const rest = held > 0 && this._isCounted(item, weapon) && !this.loadsByHand(weapon, item) && (firedId === undefined || firedId === item.id);
      if (rest) await this._changeCarried(item, weapon, -held);
      return true;
    }
    if (String(weapon.system?.range?.value ?? "").toLowerCase() === "engaged") return false;
    const period = TalentUses.period("encounter");
    const record = weapon.flags?.starwarsffg?.outOfAmmo;
    const ammo = record?.period === period && Array.isArray(record.ammo) ? record.ammo : [];
    const fired = firedId === undefined ? this.selection(weapon).item?.id : firedId;
    // the kinds of a Mixed Load are in the weapon together: they run out together
    const inside = this.loadout(weapon).map((entry) => entry.item.id);
    await weapon.update({ "flags.starwarsffg.outOfAmmo": { period, ammo: [...new Set([...ammo, fired ?? OWN, ...inside])] } });
    return true;
  }

  /**
   * Reload a weapon that ran dry or fired its rounds, or fill a Mixed Load up again.
   * What is left in a magazine is lost with it (see the header), once the user says so.
   * @param {Item} weapon
   * @param {object} [options]
   * @param {?function(): Promise<*>} [options.pay]  charges for it, once the reload is sure to happen; nothing truthy calls it off
   * @param {boolean} [options.announce]  post its card (left out by whatever posts a card of its own)
   * @returns {Promise<boolean>} whether it was reloaded
   */
  static async reload(weapon, { pay = null, announce = true } = {}) {
    // a second click while the first one is still being paid for
    if (!weapon?.isOwner || this._reloading.has(weapon.uuid)) return false;
    this._reloading.add(weapon.uuid);
    try {
      if (!this.canReload(weapon)) {
        const state = this.rounds(weapon);
        const short = this.isDry(weapon, this.selection(weapon).item) || (state && state.count < state.capacity);
        ui.notifications.warn(t(short ? "Rounds.NoSpare" : "Rounds.Full", { weapon: weapon.name }));
        return false;
      }
      if (!(await this._mayLose(weapon, "Reload"))) return false;
      const paid = pay ? await pay() : null;
      if (pay && !paid) return false;
      const id = foundry.utils.randomID();
      const ammo = this.selection(weapon).item;
      const before = this._loadRecord(weapon);
      let lost = 0;
      if (this.loadState(weapon)) {
        await this.setLoadout(weapon, this._refilled(weapon));
        await weapon.update({ "flags.starwarsffg.reloadId": id });
      } else lost = await this._dropMagazine(weapon, { "flags.starwarsffg.outOfAmmo": { period: "", ammo: [] }, "flags.starwarsffg.reloadId": id });
      if (announce) await this._announceReload(weapon, { id, before, after: this._loadRecord(weapon), ammoId: ammo?.id ?? null, ammo: this.isMixed(weapon) ? null : ammo?.name ?? null, lost, paid: paid === true ? null : paid });
      return true;
    } finally {
      this._reloading.delete(weapon.uuid);
    }
  }

  /** The weapons being reloaded, or having that undone, on this client. */
  static _reloading = new Set();

  /** A Reload button: in combat it takes a maneuver, unless Shift is held. */
  static async _reloadByHand(weapon, event = null) {
    return this.reload(weapon, { pay: event?.shiftKey ? null : await this._maneuver(weapon) });
  }

  /** What pays for a reload in combat; null where nobody counts maneuvers (the Pilot off, a vehicle, someone who is not in the fight). */
  static async _maneuver(weapon) {
    const actor = this._actor(weapon);
    if (!actor || actor.type === "vehicle" || !activeCombat()?.combatants.some((entry) => entry.actor?.uuid === actor.uuid)) return null;
    const { default: CharacterPilot } = await import("../apps/character-pilot.js");
    return CharacterPilot.enabled && CharacterPilot.canPilot(actor) ? () => CharacterPilot.payManeuver(actor) : null;
  }

  /** Everything on a weapon that a reload changes, as pairs: a flag's keys may not hold dots. */
  static _loadRecord(weapon) {
    const setup = `flags.${MODULE_ID}.special-ammo`;
    const paths = this.isMixed(weapon)
      ? [[`${setup}.loads`, []], [`${setup}.selectedAmmo`, ""], [`${setup}.selectedName`, ""]]
      : [this._tracks(weapon) ? [WeaponAmmo.path(weapon), 0] : ["flags.starwarsffg.roundsUsed", 0]];
    return [...paths, ["flags.starwarsffg.outOfAmmo", { period: "", ammo: [] }]].map(([path, empty]) => ({ path, value: foundry.utils.deepClone(foundry.utils.getProperty(weapon, path) ?? empty) }));
  }

  /** The card of a reload, with its Undo. The reload of a hidden token is the GM's to see. */
  static async _announceReload(weapon, record) {
    const actor = this._actor(weapon);
    const speaker = rollSpeaker(actor);
    const token = game.scenes?.get(speaker.scene)?.tokens.get(speaker.token);
    const { strain = 0, wounds = 0 } = record.paid ?? {};
    const lines = [t(record.ammo ? "Card.DoneWith" : "Card.Done", { name: speaker.alias ?? actor?.name ?? "", weapon: weapon.name, ammo: record.ammo })];
    if (record.lost > 0) lines.push(t("Card.Lost", { count: record.lost, ammo: record.ammo }));
    if (record.paid) lines.push(t(strain ? "Card.PaidStrain" : wounds ? "Card.PaidWounds" : "Card.Paid", { count: strain || wounds }));
    await ChatMessage.create({
      speaker,
      ...(token?.hidden ? { whisper: ChatMessage.getWhisperRecipients("GM").map((user) => user.id) } : {}),
      content: this._reloadCard(lines),
      flags: { starwarsffg: { reload: { ...record, weaponUuid: weapon.uuid, lines } } },
    });
  }

  static _reloadCard(lines, undone = false) {
    const row = (line, icon = "fa-rotate") => `<div class="ffg-spend-card-auto"><i class="fa-solid ${icon}"></i> ${line}</div>`;
    return `<div class="ffg-spend-card">${lines.map((line) => row(undone ? `<s>${escapeHTML(line)}</s>` : escapeHTML(line))).join("")}${undone
      ? row(escapeHTML(t("Card.Undone")), "fa-rotate-left")
      : `<button type="button" class="ffg-reload-undo"><i class="fa-solid fa-rotate-left"></i> ${escapeHTML(t("Card.Undo"))}</button>`}</div>`;
  }

  /** The Undo of a reload's card is for whoever may use it. */
  static bindChatMessage(message, html) {
    const record = message?.flags?.starwarsffg?.reload;
    const button = record ? (html?.[0] ?? html)?.querySelector?.(".ffg-reload-undo") : null;
    if (button) button.hidden = !message.isOwner || !this._reloaded(record)?.isOwner;
  }

  /** The weapon of a reload's card. */
  static _reloaded(record) {
    try {
      return fromUuidSync(record.weaponUuid);
    } catch (err) {
      return null;
    }
  }

  /** Undo a reload: the rounds as they were, those of the lost magazine carried again, and the maneuver back. */
  static async undoReload(message) {
    const record = message?.flags?.starwarsffg?.reload;
    const weapon = record ? this._reloaded(record) : null;
    if (!record || record.undone || !message.isOwner || this._reloading.has(record.weaponUuid)) return;
    if (!weapon?.isOwner) return void ui.notifications.warn(t("Card.TooLate"));
    this._reloading.add(weapon.uuid);
    try {
      const undone = await this._queue(async () => {
        const ammo = record.lost > 0 ? this._actor(weapon)?.items.get(record.ammoId) : null;
        const same = weapon.flags?.starwarsffg?.reloadId === record.id && foundry.utils.equals(this._loadRecord(weapon), record.after);
        if (!same || (record.lost > 0 && !ammo)) return false;
        await weapon.update({ ...Object.fromEntries(record.before.map(({ path, value }) => [path, value])), "flags.starwarsffg.reloadId": "" });
        if (ammo) await this._changeCarried(ammo, weapon, record.lost);
        return true;
      });
      if (!undone) return void ui.notifications.warn(t("Card.TooLate"));
      if (record.paid) {
        const { default: CharacterPilot } = await import("../apps/character-pilot.js");
        await CharacterPilot.refundManeuver(this._actor(weapon), record.paid);
      }
      await message.update({ content: this._reloadCard(record.lines, true), "flags.starwarsffg.reload.undone": true });
    } finally {
      this._reloading.delete(record.weaponUuid);
    }
  }

  /** Ask before the rounds left in a magazine are lost. Nothing is asked when none are, or it ran dry. */
  static async _mayLose(weapon, action) {
    const { item } = this.selection(weapon);
    const count = this._lost(weapon);
    if (count <= 0 || this.isDry(weapon, item)) return true;
    if (this._loading.has(weapon.uuid)) return false;
    this._loading.add(weapon.uuid);
    try {
      const answer = await DialogV2.confirm({
        window: { title: weapon.name, icon: "fa-solid fa-rotate" },
        content: `<p>${escapeHTML(t("Rounds.Lose", { weapon: weapon.name, ammo: item.name, count }))}</p>`,
        classes: ["dialog", "starwarsffg"],
        yes: { label: t(action), icon: "fa-solid fa-rotate" },
        no: { label: game.i18n.localize("SWFFG.Cancel") },
        rejectClose: false,
      });
      return answer === true;
    } finally {
      this._loading.delete(weapon.uuid);
    }
  }

  /**
   * A full weapon, with what was left in its magazine gone. `changes`: the rest of the weapon's update. Other ammo ends the last reload's Undo.
   * @returns {Promise<number>} the rounds lost
   */
  static _dropMagazine(weapon, changes, options = {}) {
    return this._queue(async () => {
      const { item } = this.selection(weapon);
      const lost = this._lost(weapon);
      await weapon.update({ ...(weapon.flags?.starwarsffg?.reloadId ? { "flags.starwarsffg.reloadId": "" } : {}), ...changes, ...this._filled(weapon) }, options);
      // counted from the weapon: the ammo can be out of it by now
      if (lost > 0) await this._changeCarried(item, weapon, -lost);
      return lost;
    });
  }

  /** The part of an update that fills a weapon up again. */
  static _filled(weapon) {
    if (this._tracks(weapon)) return { [WeaponAmmo.path(weapon)]: Math.max(this.magazineSize(weapon), WeaponAmmo.of(weapon).value) };
    return int(weapon.flags?.starwarsffg?.roundsUsed) ? { "flags.starwarsffg.roundsUsed": 0 } : {};
  }

  /**
   * Why a weapon cannot be fired as it is loaded now, or null when it can.
   * @param {?Item|object} weapon
   * @param {object} [options]
   * @param {?string} [options.sharedWith]  as in forRoll: ammo another weapon of the same attack fires
   * @returns {?string}
   */
  static problem(weapon, { sharedWith = null } = {}) {
    if (!WEAPON_TYPES.includes(weapon?.type)) return null;
    if (this._isStuck(weapon)) return game.i18n.localize("SWFFG.Pilot.Errors.NoAmmo");
    const { item, missing } = this.selection(weapon);
    if (missing) return t("Problem.Missing", { weapon: weapon.name, ammo: missing });
    if (!item && this.needsAmmo(weapon)) {
      const pick = this.isMixed(weapon) && this.choices(weapon).some((ammo) => this.hasRound(ammo, weapon));
      return t(pick ? "Problem.Pick" : "Problem.Unloaded", { weapon: weapon.name });
    }
    if (item && !this.hasRound(item, weapon)) return t(this.isMixed(weapon) ? "Problem.NotLoaded" : "Problem.Empty", { weapon: weapon.name, ammo: item.name });
    if (item && sharedWith === item.id && this.carriedRounds(item, weapon) < 2) return t("Problem.Shared", { weapon: weapon.name, ammo: item.name });
    if (this.isDry(weapon, item)) {
      return this.uses(weapon) ? t("Problem.Dry", { weapon: weapon.name, ammo: item?.name ?? t("Standard") }) : t("Problem.DryPlain", { weapon: weapon.name });
    }
    if (this.isSpent(weapon)) return t("Problem.Spent", { weapon: weapon.name, count: this.magazineSize(weapon) });
    // all there is of it is in another weapon
    if (item && this.countsShots(weapon) && this.rounds(weapon)?.count <= 0) return t("Problem.Empty", { weapon: weapon.name, ammo: item.name });
    return null;
  }

  /** @returns {boolean} whether an empty weapon counts its rounds with no maximum to reload it to */
  static _isStuck(weapon) {
    return this._tracks(weapon) && WeaponAmmo.isEmpty(weapon) && this.magazineSize(weapon) <= 0;
  }

  /** @returns {boolean} whether a weapon can fire something: what is loaded, or other ammo the user can pick */
  static usable(weapon) {
    if (!this.problem(weapon)) return true;
    if (this._isStuck(weapon) || !this.uses(weapon) || !weapon.isOwner) return false;
    // other ammo goes in as a full load; what is in a weapon that fired all it holds has to be reloaded first
    const { item, missing } = this.selection(weapon);
    const spent = this.countsShots(weapon) && this.rounds(weapon)?.count <= 0;
    if (!this.needsAmmo(weapon) && !this.isDry(weapon) && (item || missing || !spent)) return true;
    return this.choices(weapon).some((ammo) => this.hasRound(ammo, weapon) && !this.isDry(weapon, ammo) && !(spent && ammo === item));
  }

  /**
   * Before a roll dialog opens: refuse a weapon that has nothing to fire, saying why. An empty Mixed Load opens
   * its loading window, and a weapon that fired all it holds asks whether to reload it.
   * @returns {boolean} true when the roll must not go on
   */
  static refuse(weapon) {
    if (this.usable(weapon)) return false;
    if (weapon.isOwner && this.isSpent(weapon) && !this.isDry(weapon, this.selection(weapon).item)) {
      this._offerReload(weapon);
      return true;
    }
    ui.notifications.warn(this.problem(weapon));
    if (this.isMixed(weapon) && this.candidates(weapon).some((ammo) => this.available(ammo, weapon) > 0)) this.openLoader(weapon);
    return true;
  }

  /** Ask whether to reload a weapon that fired all it holds. The attack is made again by whoever wanted it. */
  static async _offerReload(weapon) {
    if (this._loading.has(weapon.uuid)) return;
    this._loading.add(weapon.uuid);
    try {
      const answer = await DialogV2.confirm({
        window: { title: t("Reload"), icon: "fa-solid fa-rotate" },
        content: `<p>${escapeHTML(this.problem(weapon) ?? "")}</p><p>${escapeHTML(t("Rounds.Ask"))}</p>`,
        classes: ["dialog", "starwarsffg"],
        yes: { label: t("Reload"), icon: "fa-solid fa-rotate", type: "button", callback: (event) => ({ shiftKey: event?.shiftKey }) }, // a submit button's event knows no Shift
        no: { label: game.i18n.localize("SWFFG.Cancel") },
        rejectClose: false,
      });
      if (answer && typeof answer === "object") await this._reloadByHand(weapon, answer);
    } finally {
      this._loading.delete(weapon.uuid);
    }
  }

  /**
   * The roll dialog's Roll button: refuse while the weapon, or the second one, is empty as it is loaded.
   * @param {RollBuilderFFG} app
   * @returns {boolean} true when the roll must not go on
   */
  static refuseRoll(app) {
    const [primary, second] = this._weapons(app);
    let text = this.problem(primary);
    if (!text && second) text = this.problem(second, { sharedWith: this.loaded(primary)?.id ?? null });
    if (!text) return false;
    ui.notifications.warn(text);
    return true;
  }

  /* -------------------------------------------- */
  /*  Loading                                     */
  /* -------------------------------------------- */

  /**
   * Load ammo in a weapon ("" or null: its standard rounds). The name is kept to find another stack by. Another kind
   * than what was in it is a full load, and loses a magazine that was begun, as a reload does.
   * @returns {Promise<boolean>} false when the user would rather keep that
   */
  static async load(weapon, ammoId, options = {}) {
    const ammo = ammoId ? this._actor(weapon)?.items?.get(ammoId) : null;
    const change = { [`flags.${MODULE_ID}.special-ammo`]: { hasSpecialAmmo: true, selectedAmmo: ammo?.id ?? "", selectedName: ammo?.name ?? "" } };
    if (this.isMixed(weapon) || !this._isOther(weapon, ammo)) await weapon.update(change, options);
    else {
      if (!(await this._mayLose(weapon, "Swap"))) {
        // the module's dropdown on the item sheet shows the other ammo by now
        if (weapon.sheet?.rendered) weapon.sheet.render();
        return false;
      }
      await this._dropMagazine(weapon, change, options);
    }
    return true;
  }

  /** @returns {boolean} whether some ammo (null: standard rounds) is not what a weapon holds now */
  static _isOther(weapon, ammo) {
    const { item, missing } = this.selection(weapon);
    return Boolean(missing) || (item?.id ?? null) !== (ammo?.id ?? null);
  }

  /**
   * An item dropped on a weapon: load it as ammo, switching Special Ammo on for the weapon and adding the ammo's
   * type (its name, for ammo with no type) to what the weapon accepts where that is needed.
   * @param {Item} weapon
   * @param {Item} source
   * @returns {Promise<boolean>} whether the ammo was loaded, or added to what a weapon nobody holds accepts
   */
  static async dropOn(weapon, source) {
    if (!this.enabled || !weapon?.isOwner || !WEAPON_TYPES.includes(weapon.type) || !AMMO_TYPES.includes(source?.type) || source.uuid === weapon.uuid) return false;
    const actor = this._actor(weapon);
    if (actor && source.parent !== actor) {
      ui.notifications.warn(t("Drop.NotCarried", { ammo: source.name, actor: actor.name }));
      return false;
    }
    if (!this.isAmmo(source)) {
      if (!source.isOwner) return false;
      const confirmed = await DialogV2.confirm({
        window: { title: t("Drop.Title") },
        content: `<p>${escapeHTML(t("Drop.Confirm", { ammo: source.name, weapon: weapon.name }))}</p>`,
        classes: ["dialog", "starwarsffg"],
        rejectClose: false,
      });
      if (confirmed !== true) return false;
      await source.update({ [`flags.${MODULE_ID}.ammo-data.canBeUsedAsAmmo`]: true });
    }
    const setup = moduleFlags(weapon)?.["special-ammo"] ?? {};
    const change = { hasSpecialAmmo: true };
    // a weapon just switched on takes this kind of ammo; one that was on keeps its list, and gains what it lacks
    const { types, names } = this.accepted(weapon);
    const fresh = !setup.hasSpecialAmmo && !types.length && !names.length;
    if (fresh || !this.accepts(weapon, source)) {
      const type = moduleFlags(source)?.["ammo-data"]?.type;
      if (AMMO_TYPE_KEYS.includes(type)) change.types = [...types, type];
      else change.ammoFilter = [setup.ammoFilter, source.name.replace(/,/g, " ").replace(/\s+/g, " ")].map((part) => String(part ?? "").trim()).filter(Boolean).join(", ");
    }
    // a Mixed Load asks how many go in
    const mixed = Boolean(actor) && setup.mixed === true;
    if (actor && !mixed) Object.assign(change, { selectedAmmo: source.id, selectedName: source.name });
    const update = { [`flags.${MODULE_ID}.special-ammo`]: change };
    if (change.selectedAmmo && this._isOther(weapon, source)) {
      if (!(await this._mayLose(weapon, "Swap"))) return false;
      await this._dropMagazine(weapon, update);
    } else await weapon.update(update);
    if (mixed) return this.openLoader(weapon, { add: source });
    ui.notifications.info(t(actor ? "Drop.Loaded" : "Drop.Accepts", { ammo: source.name, weapon: weapon.name }));
    return true;
  }

  /**
   * The weapon an inventory row was dropped on, when that loads it. Only ammo of the same actor counts:
   * dragging one weapon onto another sorts the list, unless it is ammo that weapon takes.
   * @returns {?Item}
   */
  static rowWeapon(event, source, actor) {
    if (!this.enabled || !source || source.parent !== actor || !this.isAmmo(source)) return null;
    const row = event?.target?.closest?.("li.item[data-item-id]");
    const weapon = actor.items.get(row?.dataset?.itemId);
    if (!weapon || weapon.id === source.id || !WEAPON_TYPES.includes(weapon.type)) return null;
    return source.type === "gear" || (this.uses(weapon) && this.accepts(weapon, source)) ? weapon : null;
  }

  /* -------------------------------------------- */
  /*  The picker                                  */
  /* -------------------------------------------- */

  /** "AP Slugs (12)", "AP Slugs (∞)" */
  static label(ammo, weapon) {
    const left = this.roundsLeft(ammo, weapon);
    return `${ammo.name} (${left === Infinity ? "∞" : left})`;
  }

  /** @returns {?number} the rounds carried of what is in a weapon that are not in it; null when either is not counted */
  static _spare(weapon) {
    const { item } = this.selection(weapon);
    if (!this.countsShots(weapon) || !this._isCounted(item, weapon)) return null;
    return Math.max(0, this.carriedRounds(item, weapon) - this._held(weapon) - this._elsewhere(item, weapon));
  }

  /** "6/8 · 18 total", for a weapon's counter: the total goes down with each round, fired or taken off by hand. */
  static _countText(weapon, rounds) {
    const total = this._spare(weapon) === null ? "" : t("Rounds.Total", { count: this.carriedRounds(this.selection(weapon).item, weapon) });
    return `${rounds.count}/${rounds.capacity}${total && ` \u00b7 ${escapeHTML(total)}`}`;
  }

  /** What the counter's numbers are made of. */
  static _countHint(weapon, rounds) {
    const spare = this._spare(weapon);
    if (spare === null) return t("Rounds.Hint");
    const { item } = this.selection(weapon);
    const elsewhere = this._elsewhere(item, weapon);
    const data = { ammo: item.name, count: rounds.count, spare, elsewhere, total: this.carriedRounds(item, weapon), quantity: this.quantity(item), per: this.supply(item, weapon).per };
    return t(elsewhere ? "Rounds.DetailShared" : "Rounds.Detail", data);
  }

  /** The <option>s of a weapon's ammo dropdown. Empty ammo can be seen but not picked. */
  static _options(weapon) {
    const { item, missing } = this.selection(weapon);
    const list = this.choices(weapon);
    if (item && !list.includes(item)) list.unshift(item);
    const nothing = this.isMixed(weapon) && list.some((ammo) => this.hasRound(ammo, weapon)) ? "Pick" : "Nothing";
    const option = (value, label, { selected = false, disabled = false } = {}) =>
      `<option value="${escapeHTML(value)}" ${selected ? "selected" : ""} ${disabled ? "disabled" : ""}>${escapeHTML(label)}</option>`;
    const dry = (ammo) => (this.isDry(weapon, ammo) ? ` - ${t("Out")}` : "");
    return [
      missing ? option("?", t("Gone", { ammo: missing }), { selected: true, disabled: true }) : "",
      option("", this.needsAmmo(weapon) ? t(nothing) : `${t("Standard")}${dry(null)}`, { selected: !item && !missing }),
      ...list.map((ammo) => option(ammo.id, `${ammo === item && this._spare(weapon) !== null ? ammo.name : this.label(ammo, weapon)}${dry(ammo)}`, {
        selected: ammo === item,
        disabled: ammo !== item && (!this.hasRound(ammo, weapon) || this.isDry(weapon, ammo)),
      })),
    ].join("");
  }

  /** The weapons of a roll dialog that are fired: the one it was opened with, and the second one picked in it. */
  static _weapons(app) {
    const primary = app?.roll?.item instanceof Item && WEAPON_TYPES.includes(app.roll.item.type) ? app.roll.item : null;
    const second = primary && app._twoWeapon?.id ? this._actor(primary)?.items?.get(app._twoWeapon.id) ?? null : null;
    return [primary, second];
  }

  /** Whether the dialog can build its pool again (a pool sent by the GM cannot: its dice are final). */
  static _canPick(app, weapon) {
    return weapon.isOwner && Boolean(app.profile?.rebuild || app.ammoRebuild);
  }

  /**
   * The roll dialog's Ammo dropdown, one for each weapon fired that uses special ammo.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-ammo-panel") || !this._weapons(app)[0]) return;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-ammo-panel";
    anchor.before(panel);
    panel.addEventListener("change", (event) => {
      if (event.target.matches("select[data-ammo-weapon]")) this._pick(app, event.target.dataset.ammoWeapon, event.target.value);
    });
    panel.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-ammo-reload], [data-ammo-load], [data-ammo-swap]");
      if (!button) return;
      event.preventDefault();
      if (button.dataset.ammoSwap) return void (await this._pick(app, button.dataset.ammoSwap, button.dataset.ammoId));
      const { ammoReload, ammoLoad } = button.dataset;
      const weapon = this._weapons(app).find((entry) => entry?.id === (ammoReload ?? ammoLoad));
      if (!weapon) return;
      const before = this.loaded(weapon)?.id ?? null;
      if (ammoLoad) await this.openLoader(weapon);
      else await this._reloadByHand(weapon, event);
      if (!app.element?.isConnected) return;
      // what is fired can have changed with what is in the weapon, and its dice with it
      if ((this.loaded(weapon)?.id ?? null) !== before) await this._rebuild(app, weapon);
      this.paint(app);
    });
    this._draw(app, panel);
  }

  static _draw(app, panel) {
    const [primary, second] = this._weapons(app);
    const rows = [];
    for (const weapon of [primary, second]) {
      if (!weapon) continue;
      const problem = this.problem(weapon, weapon === second ? { sharedWith: this.loaded(primary)?.id ?? null } : {});
      if (this.uses(weapon)) {
        const { item } = this.selection(weapon);
        const label = second ? t("LabelFor", { weapon: weapon.name }) : t("Label");
        const choice = this._canPick(app, weapon)
          ? `<select data-ammo-weapon="${escapeHTML(weapon.id)}">${this._options(weapon)}</select>`
          : `<span>${escapeHTML(item ? this.label(item, weapon) : t(this.needsAmmo(weapon) ? "Nothing" : "Standard"))}</span>`;
        const state = this.loadState(weapon);
        const load = this.isMixed(weapon) && this._canPick(app, weapon)
          ? `<button type="button" class="ffg-ammo-reload" data-ammo-load="${escapeHTML(weapon.id)}" data-tooltip="${escapeHTML(t("Mix.ButtonHint"))}"><i class="fa-solid fa-layer-group"></i>${state ? ` ${state.count}/${state.capacity}` : ""}</button>`
          : "";
        const rounds = this.isMixed(weapon) ? null : this.rounds(weapon);
        const count = rounds ? `<span class="ffg-ammo-rounds" data-tooltip="${escapeHTML(this._countHint(weapon, rounds))}"><i class="fa-solid fa-layer-group"></i> ${this._countText(weapon, rounds)}</span>` : "";
        rows.push(`<div class="ffg-ammo-choice"><label class="ffg-two-weapon-choice"><i class="fa-solid fa-box-open"></i> ${escapeHTML(label)} ${choice}</label>${load}${count}</div>`);
        const wrong = problem ? null : this.mismatch(weapon);
        if (wrong) {
          const swap = this._canPick(app, weapon)
            ? ` <button type="button" class="ffg-ammo-reload" data-ammo-swap="${escapeHTML(weapon.id)}" data-ammo-id="${escapeHTML(wrong.better.id)}"><i class="fa-solid fa-right-left"></i> ${escapeHTML(wrong.better.name)}</button>`
            : "";
          rows.push(`<div class="ffg-quality-line ffg-ammo-mismatch"><i class="fa-solid fa-circle-info"></i><span>${escapeHTML(wrong.text)}</span>${swap}</div>`);
        }
      }
      if (problem) {
        const reload = weapon.isOwner && (this.isDry(weapon, this.selection(weapon).item) || ((this._canPick(app, weapon) || !this.isMixed(weapon)) && this.needsRefill(weapon)))
          ? ` <button type="button" class="ffg-ammo-reload" data-ammo-reload="${escapeHTML(weapon.id)}" data-tooltip="${escapeHTML(t("Rounds.ReloadHint"))}"><i class="fa-solid fa-rotate"></i> ${escapeHTML(t("Reload"))}</button>`
          : "";
        rows.push(`<div class="ffg-quality-line ffg-ammo-problem"><i class="fa-solid fa-triangle-exclamation"></i><span>${escapeHTML(problem)}</span>${reload}</div>`);
      }
    }
    panel.innerHTML = rows.join("");
    panel.hidden = !rows.length;
  }

  /**
   * The round loaded in a personal weapon against the user's target, when the weapon can fire one that suits it better:
   * an Anti-Vehicle round for a vehicle, or one without the setback against small targets for someone small.
   * @param {Item} weapon
   * @returns {?{text: string, better: Item}}
   */
  static mismatch(weapon) {
    const fired = weapon?.type === "weapon" ? this.loaded(weapon) : null;
    const target = fired ? ItemRules._target(null) : null;
    if (!target || target.actor === this._actor(weapon)) return null;
    const others = this.choices(weapon).filter((ammo) => ammo !== fired && this.hasRound(ammo, weapon) && !this.isDry(weapon, ammo));
    if (target.actor.type === "vehicle") {
      if (isAntiVehicle(weapon) || isAntiVehicleRound(fired)) return null;
      const better = others.find(isAntiVehicleRound);
      return better ? { text: t("Mismatch.Vehicle", { ammo: fired.name, target: target.name }), better } : null;
    }
    const count = ItemRules.smallTargetSetback(fired);
    if (!count || !ItemRules.isSmall(target)) return null;
    const better = others.find((ammo) => ItemRules.smallTargetSetback(ammo) < count);
    return better ? { text: t("Mismatch.Small", { ammo: fired.name, target: target.name, count }), better } : null;
  }

  /** Repaint the dropdowns: ammo picked, or a second weapon picked or dropped (TwoWeapon._paint). */
  static paint(app) {
    const panel = app?.element?.querySelector?.(".ffg-ammo-panel");
    if (panel) this._draw(app, panel);
  }

  /** Ammo picked in the roll dialog: load it, and build the pool again with its dice. */
  static async _pick(app, weaponId, ammoId) {
    const [primary, second] = this._weapons(app);
    const weapon = [primary, second].find((entry) => entry?.id === weaponId);
    if (!weapon) return;
    if (await this.load(weapon, ammoId)) await this._rebuild(app, weapon);
    this.paint(app);
  }

  /** Build the dialog's pool again after a weapon's ammo changed. The second weapon's adds no dice to the check. */
  static async _rebuild(app, weapon) {
    // what the weapon's qualities offer (Auto-fire, Prepare...) follows what is loaded
    if (weapon !== this._weapons(app)[0]) return void app.redrawWeaponPanels();
    // Auto-fire the last round brought cannot be declared any more
    if (app._autoFire && !WeaponQualities.qualities(this.withAmmo(weapon)).autofire) app._autoFire = false;
    if (app.profile?.rebuild) $(app.element).find(".roll-profile-skill").trigger("change");
    else if (app.ammoRebuild) await app.rebuildForAmmo();
    // what the new round's rules add is listed there
    ItemRules.decorateRollBuilder(app, $(app.element));
    app.redrawWeaponPanels();
  }

  /** A row opens its details on a click, and the sheet submits on a change: neither is meant for a tag in it. */
  static _keepInside(tag) {
    for (const type of ["click", "mousedown", "change", "contextmenu"]) tag.addEventListener(type, (event) => event.stopPropagation());
  }

  /** A click on an element, or Enter or Space. */
  static _press(element, run) {
    element?.addEventListener("click", run);
    element?.addEventListener("keydown", (event) => {
      if (!["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      run();
    });
  }

  /** A count that opens the window to change it (openAdjust); plain text for who may not. */
  static _adjustButton(text, hint, editable) {
    if (!editable) return `<span data-tooltip="${escapeHTML(hint)}"><i class="fa-solid fa-layer-group"></i> ${text}</span>`;
    const label = `${hint} ${t("Adjust.Click")}`;
    return `<a class="ffg-ammo-adjust" role="button" tabindex="0" aria-label="${escapeHTML(label)}" data-tooltip="${escapeHTML(label)}"><i class="fa-solid fa-layer-group"></i> ${text} <i class="fa-solid fa-pen"></i></a>`;
  }

  /** The weapon some ammo is counted for: one it is loaded in, else one that takes it, when those all hold as many. */
  static _stockWeapon(ammo) {
    const weapons = (this._actor(ammo)?.items ?? []).filter((item) => item.id !== ammo.id && this.uses(item) && this.magazineSize(item) > 0);
    const inside = weapons.find((weapon) => (this.isMixed(weapon) ? this.loadout(weapon).some((entry) => entry.item === ammo) : this.selection(weapon).item === ammo));
    if (inside) return { weapon: inside, sizes: [] };
    const taking = weapons.filter((weapon) => this.accepts(weapon, ammo));
    const sizes = [...new Set(taking.map((weapon) => this.magazineSize(weapon)))].sort((a, b) => a - b);
    return { weapon: sizes.length === 1 ? taking[0] : null, sizes };
  }

  /** The tag on the row of an ammo item: its rounds, where an item is more than one. @returns {boolean} whether there is one */
  static _decorateStock(app, place, ammo) {
    if (!this.enabled || !AMMO_TYPES.includes(ammo.type) || !this.isAmmo(ammo) || this.uses(ammo)) return false;
    const { weapon, sizes } = this._stockWeapon(ammo);
    const { kind, per } = this.supply(ammo, weapon);
    const total = this.carriedRounds(ammo, weapon);
    if (per === 1 || moduleFlags(ammo)["ammo-data"].unlimited === true || (kind === "unlimited" && !sizes.length)) return false;
    const text = kind === "unlimited" ? t("Adjust.Varies", { min: sizes[0], max: sizes.at(-1) }) : t("Adjust.Row", { count: total, per });
    const tag = document.createElement("div");
    tag.className = "ffg-ammo-tag";
    tag.innerHTML = `<span class="ffg-ammo-rounds">${this._adjustButton(escapeHTML(text), t(kind === "unlimited" ? "Adjust.VariesHint" : "Adjust.RowHint"), ammo.isOwner && app.isEditable !== false)}</span>`;
    this._keepInside(tag);
    this._press(tag.querySelector(".ffg-ammo-adjust"), () => this.openAdjust(weapon, ammo));
    place.append(tag);
    place.classList.add("ffg-has-ammo-tag");
    return true;
  }

  /**
   * The window behind a counter: every number of a weapon's rounds and of the ammo in it, set by hand. Nothing is spent or lost by it.
   * @param {?Item} weapon
   * @param {?Item} [ammo]  opened from this ammo's row: only its own numbers, counted as `weapon` counts them
   */
  static async openAdjust(weapon, ammo = null) {
    const subject = ammo ?? weapon;
    if (!subject?.isOwner || this._loading.has(subject.uuid)) return;
    const own = ammo ? null : weapon;
    const stock = ammo ?? this.selection(weapon).item;
    const data = moduleFlags(stock)?.["ammo-data"] ?? {};
    const counted = Boolean(stock) && data.unlimited !== true && !this.isMixed(own);
    // a magazine of the module's (Threshold) has its size there, and without Automatically Deplete only its own rounds count
    const threshold = Math.max(0, int(data.ammoMax));
    const linked = !threshold || this._autoDeplete;
    // a launcher with nothing in it has no rounds to set
    const bare = Boolean(own) && !stock && this.needsAmmo(own);
    const start = {
      held: own ? this.rounds(own)?.count ?? 0 : 0,
      size: own ? this.magazineSize(own) : this.magazineSize(weapon),
      items: counted ? this.quantity(stock) : 0,
      total: counted ? this.carriedRounds(stock, weapon) : 0,
    };
    const typedSize = own ? (this._tracks(own) ? int(WeaponAmmo.of(own).max) : int(own.flags?.starwarsffg?.config?.magazineSize)) : 0;
    const typedPer = threshold || int(stock?.flags?.starwarsffg?.config?.roundsPerItem);
    const sizeOf = (value) => Math.max(0, int(value)) || (own ? this.limitedAmmo(own) : start.size);
    const perOf = (value, size) => threshold || Math.max(0, int(value)) || this.limitedAmmo(stock) || size;
    const row = (name, value, { hint = "", placeholder = "", disabled = false } = {}) => `<div class="form-group"><label for="ffg-ammo-adjust-${name}">${escapeHTML(t(`Adjust.${name}`))}</label>
      <div class="form-fields"><input id="ffg-ammo-adjust-${name}" name="${name}" type="number" min="0" step="1" value="${value}" placeholder="${placeholder}" ${disabled ? "disabled" : ""} /></div>${hint ? `<p class="hint">${escapeHTML(t(`Adjust.${hint}`))}</p>` : ""}</div>`;
    const finite = (value) => (Number.isFinite(value) ? value : "");
    const content = `<div class="ffg-ammo-adjust-window">
      ${own ? `<fieldset><legend>${escapeHTML(own.name)}</legend>${row("held", start.held, { disabled: bare })}${row("size", typedSize || "", { hint: "sizeHint", placeholder: this.limitedAmmo(own) || "" })}</fieldset>` : ""}
      ${counted ? `<fieldset><legend>${escapeHTML(stock.name)}</legend>${row("items", start.items)}${row("per", typedPer || "", { hint: threshold ? "" : "perHint", placeholder: finite(perOf("", start.size)) || "", disabled: Boolean(threshold) })}${row("total", finite(start.total), { hint: "totalHint" })}</fieldset>` : ""}</div>`;
    const wire = (dialog) => {
      const input = (name) => dialog.element.querySelector(`input[name="${name}"]`);
      let size = start.size;
      const per = () => perOf(input("per")?.value, size);
      const fill = () => {
        if (counted && linked) input("total").value = per() ? Math.max(0, int(input("items").value)) * per() : "";
        lock();
      };
      // without a size there is no total to work out
      const lock = () => {
        if (counted) input("total").disabled = linked && !per();
      };
      lock();
      input("size")?.addEventListener("input", () => {
        const before = { size, per: counted ? per() : 0 };
        const full = int(input("held").value) >= size;
        size = sizeOf(input("size").value);
        // a full weapon stays full
        input("held").value = full ? size : Math.min(int(input("held").value), size);
        if (!counted) return;
        input("per").placeholder = perOf("", size) || "";
        if (per() !== before.per) fill();
      });
      for (const name of ["items", "per"]) input(name)?.addEventListener("input", fill);
      input("total")?.addEventListener("input", () => {
        if (linked && per() && input("total").value !== "") input("items").value = Math.ceil(Math.max(0, int(input("total").value)) / per());
      });
    };

    this._loading.add(subject.uuid);
    try {
      const answer = await DialogV2.wait({
        window: { title: t("Adjust.Title", { name: subject.name }), icon: "fa-solid fa-layer-group" },
        classes: ["dialog", "starwarsffg"],
        position: { width: 440 },
        content,
        render: (_event, dialog) => wire(dialog),
        buttons: [
          { action: "save", icon: "fa-solid fa-check", label: t("Adjust.Save"), default: true, callback: (_event, button) => Object.fromEntries([...button.form.querySelectorAll("input")].map((input) => [input.name, input.value])) },
          { action: "cancel", icon: "fa-solid fa-xmark", label: game.i18n.localize("SWFFG.Cancel") },
        ],
        rejectClose: false,
      });
      if (!answer || typeof answer !== "object") return;
      const size = own ? sizeOf(answer.size) : start.size;
      await this._queue(async () => {
        let total = Infinity;
        if (counted) {
          const per = perOf(answer.per, size);
          const items = Math.max(0, int(answer.items));
          total = answer.total === "" ? items * per : Math.max(0, int(answer.total));
          if (threshold && !linked) total = Math.min(total, per);
          const quantity = per && linked ? Math.ceil(total / per) : items;
          const missing = quantity * per - total;
          await stock.update({
            "system.quantity.value": quantity,
            ...(threshold
              ? { [`flags.${MODULE_ID}.ammo-data.ammoCurrent`]: linked ? (quantity ? per - missing : 0) : total }
              : { ...(per ? { [`flags.${MODULE_ID}.ammo-data.spent`]: missing } : {}), "flags.starwarsffg.config.roundsPerItem": Math.max(0, int(answer.per)) ? String(int(answer.per)) : "" }),
          });
          if (!per) total = Infinity;
        }
        if (!own) return;
        // what is in another weapon does not go in this one
        const free = Math.max(total - (counted ? this._elsewhere(stock, own) : 0), Math.min(start.held, total));
        const held = bare ? null : Math.min(Math.max(0, int(answer.held)), size, free);
        await this._setRounds(own, { size: Math.max(0, int(answer.size)), held, before: start.held });
      });
    } finally {
      this._loading.delete(subject.uuid);
    }
  }

  /** Set what a weapon holds (0: its Limited Ammo) and what is in it (null: left alone). A reload from before cannot be undone after it. */
  static async _setRounds(weapon, { size, held, before }) {
    const tracks = this._tracks(weapon);
    const sizePath = tracks ? WeaponAmmo.path(weapon).replace(/value$/, "max") : "flags.starwarsffg.config.magazineSize";
    await weapon.update({
      [sizePath]: tracks ? size : size ? String(size) : "",
      ...(held === null ? {} : tracks ? { [WeaponAmmo.path(weapon)]: held } : { "flags.starwarsffg.roundsUsed": Math.max(0, (size || this.limitedAmmo(weapon)) - held) }),
      // rounds put in a weapon that ran dry
      ...(held > before && weapon.flags?.starwarsffg?.outOfAmmo ? { "flags.starwarsffg.outOfAmmo": { period: "", ammo: [] } } : {}),
      ...(weapon.flags?.starwarsffg?.reloadId ? { "flags.starwarsffg.reloadId": "" } : {}),
    });
  }

  /**
   * The tag under a weapon on an actor's sheet: what is loaded, as a dropdown that changes it, the rounds left before
   * a reload with a - and a + to correct them, and a Reload button on a weapon that is not full or ran dry. Drawn here for every sheet, so the row templates need not know about it.
   * @param {ActorSheetFFG} app
   * @param {HTMLElement} root
   */
  static decorateActorSheet(app, root) {
    const actor = app?.actor;
    if (!actor || !root?.querySelectorAll) return;
    for (const row of root.querySelectorAll("li.item[data-item-id]")) {
      const weapon = actor.items.get(row.dataset.itemId);
      const place = weapon ? row.querySelector(":scope > .item-name") : null;
      if (!place || place.querySelector(".ffg-ammo-tag") || this._decorateStock(app, place, weapon) || !WEAPON_TYPES.includes(weapon.type)) continue;
      const uses = this.uses(weapon);
      const { item } = this.selection(weapon);
      const dry = this.isDry(weapon, item);
      const mixed = this.isMixed(weapon);
      const rounds = this.rounds(weapon);
      if (!uses && !dry && !rounds) continue;
      const problem = this.problem(weapon);
      const editable = weapon.isOwner && app.isEditable !== false;
      const empty = mixed ? !item || this.roundsLeft(item, weapon) <= 0 : rounds?.count <= 0;
      const reload = dry || this.needsRefill(weapon);
      const loaded = this.loaded(weapon);
      const before = loaded && !this.showsAmmo(weapon);
      const stats = loaded ? t(before ? "Stats.Before" : "Stats.With", { weapon: weapon.name, ammo: loaded.name }) : "";
      const tag = document.createElement("div");
      tag.className = `ffg-ammo-tag${problem ? " ffg-ammo-empty" : ""}`;
      if (problem || uses) tag.dataset.tooltip = problem ?? t("TagHint");
      const text = item ? this.label(item, weapon) : t(this.needsAmmo(weapon) ? "Nothing" : "Standard");
      const step = (delta, icon, label, off) => (editable ? `<a class="ffg-ammo-step" data-step="${delta}" role="button" tabindex="0" aria-disabled="${off}" aria-label="${escapeHTML(t(label))}" data-tooltip="${escapeHTML(t(label))}"><i class="fa-solid ${icon}"></i></a>` : "");
      // a weapon that takes no special ammo has nothing to name here, only its count
      const name = uses || dry ? `<span>${escapeHTML(dry ? `${text} - ${t("Out")}` : text)}</span>` : "";
      tag.innerHTML = `<i class="fa-solid ${problem ? "fa-triangle-exclamation" : "fa-box-open"}"></i>
        ${uses && editable ? `<select aria-label="${escapeHTML(t("Label"))}">${this._options(weapon)}</select>` : name}
        ${rounds || mixed ? `<span class="ffg-ammo-rounds">${rounds ? step(-1, "fa-minus", "Rounds.Less", empty) : ""}${mixed
          ? `<a class="ffg-ammo-load" ${editable ? `data-tooltip="${escapeHTML(t("Mix.ButtonHint"))}"` : ""}><i class="fa-solid fa-layer-group"></i>${rounds ? ` ${rounds.count}/${rounds.capacity}` : ""}</a>`
          : this._adjustButton(this._countText(weapon, rounds), this._countHint(weapon, rounds), editable)}${rounds ? step(1, "fa-plus", "Rounds.More", !this.canReturn(weapon)) : ""}</span>` : ""}
        ${reload && editable ? `<a class="ffg-ammo-reload" data-tooltip="${escapeHTML(t(dry ? "ReloadHint" : mixed ? "Mix.ReloadHint" : this._lost(weapon) > 0 ? "Rounds.EarlyHint" : "Rounds.ReloadHint"))}"><i class="fa-solid fa-rotate"></i></a>` : ""}
        ${loaded ? `<a class="ffg-ammo-stats${before ? " ffg-ammo-stats-before" : ""}" role="button" tabindex="0" aria-pressed="${before}" aria-label="${escapeHTML(stats)}" data-tooltip="${escapeHTML(stats)}"><i class="fa-solid ${before ? "fa-eye-slash" : "fa-eye"}"></i></a>` : ""}`;
      this._keepInside(tag);
      tag.querySelector("select")?.addEventListener("change", async (event) => {
        const select = event.currentTarget;
        if (!(await this.load(weapon, select.value))) select.value = this.selection(weapon).item?.id ?? "";
      });
      tag.querySelector(".ffg-ammo-reload")?.addEventListener("click", (event) => this._reloadByHand(weapon, event));
      if (editable) tag.querySelector(".ffg-ammo-load")?.addEventListener("click", () => this.openLoader(weapon));
      const press = this._press;
      press(tag.querySelector(".ffg-ammo-adjust"), () => this.openAdjust(weapon));
      for (const button of tag.querySelectorAll(".ffg-ammo-step")) press(button, () => this.changeRounds(weapon, Number(button.dataset.step)));
      press(tag.querySelector(".ffg-ammo-stats"), () => {
        if (!this._beforeAmmo.delete(weapon.uuid)) this._beforeAmmo.add(weapon.uuid);
        app.render();
      });
      place.append(tag);
      place.classList.add("ffg-has-ammo-tag");
    }
  }

  /**
   * What carries the ammo's modifiers: gear's own modifiers and its qualities, a weapon's qualities.
   * A quality applies unless it is explicitly switched off, as on a weapon.
   *
   * Limited Ammo is left out. It counts the shots of the weapon that has it, and the module counts
   * the ammo's rounds itself; a dart or a missile used as ammo has Limited Ammo 1 only because it is
   * a single shot when used as a weapon, and that 1 was added to the launcher's (4 became 5).
   * @param {Item} ammo
   * @returns {object[]}
   */
  static sources(ammo) {
    const qualities = (ammo.system?.itemmodifier ?? []).filter(
      (m) => m?.system && m.system.active !== false && !isLimitedAmmo(m)
    );
    // Attachments act as they do on a weapon that is fired (DiceHelpers.getModifiers): each one, then
    // its active modifications. A weapon's own Roll / Result / Dice Modifiers are item-scoped (no effect
    // carries them), so a grenade's join the launcher's attack as they join its own when thrown.
    const attachments = [];
    for (const attachment of workingAttachments(ammo)) {
      if (!attachment?.system) continue;
      attachments.push(attachment);
      for (const mod of attachment.system.itemmodifier ?? []) {
        if (mod?.system?.active && !isLimitedAmmo(mod)) attachments.push(mod);
      }
    }
    return [ammo, ...attachments, ...qualities];
  }

  /**
   * The qualities ammo brings to the attack: its own and its attachments' active ones, Limited Ammo and
   * hidden ones left out.
   * @param {Item} ammo
   * @returns {object[]}
   */
  static qualityList(ammo) {
    const listed = (m) => m?.system && m.system.showInQualities !== false && !isLimitedAmmo(m);
    const own = (ammo.system?.itemmodifier ?? []).filter((m) => listed(m) && m.system.active !== false);
    const attached = workingAttachments(ammo).flatMap((attachment) =>
      (attachment?.system?.itemmodifier ?? []).filter((m) => listed(m) && m.system.active)
    );
    return [...own, ...attached];
  }

  /**
   * The bare names of the qualities that loaded ammo with a weapon profile replaces on the launcher
   * (see the header), for DiceHelpers.getModifiers to leave the launcher's out of the pool.
   * @param {Item} weapon
   * @returns {Set<string>}
   */
  static replacedQualityNames(weapon) {
    const ammo = this.loaded(weapon);
    if (!ammo || !this.profile(ammo)) return new Set();
    return new Set(this.qualityList(ammo).map((m) => bareQualityName(m.name)).filter(Boolean));
  }

  /**
   * The ammo's Roll / Result / Dice Modifiers, added to a weapon's pool.
   * @param {DicePoolFFG} dicePool
   * @param {Item} weapon
   */
  static async applyToPool(dicePool, weapon) {
    const ammo = this.loaded(weapon);
    if (!ammo) return dicePool;
    for (const source of this.sources(ammo)) {
      dicePool = await ModifierHelpers.getDicePoolModifiers(dicePool, source, []);
    }
    return dicePool;
  }

  /**
   * The names of the ammo's effects that already reach whoever carries it: an equipped weapon's. Its modifiers of
   * those names count through the character, and must not be added to the attack again. Gear ammo's are suppressed,
   * and nothing on a vehicle reaches its gunner.
   * @param {Item} ammo
   * @returns {Set<string>}
   */
  static _carriedModifiers(ammo) {
    if (ammo.type === "gear" || this._actor(ammo)?.type === "vehicle") return new Set();
    return new Set((ammo.effects ?? []).filter((effect) => !effect.disabled && !effect.isSuppressed).map((effect) => effect.name));
  }

  /** The ammo's modifier rows that act on the weapon firing it, a quality's times its rank. */
  static _modifierRows(ammo) {
    const carried = this._carriedModifiers(ammo);
    return this.sources(ammo).flatMap((source) => {
      const rank = source === ammo ? 1 : Math.max(1, int(source.system?.rank));
      return Object.entries(source.system?.attributes ?? {})
        .filter(([key, row]) => row?.modtype && !carried.has(key))
        .map(([, row]) => ({ ...row, value: int(row.value) * rank }));
    });
  }

  /**
   * The ammo's skill-scoped modifiers (Skill Boost: Ranged (Heavy), ...) for the skill being rolled. On gear they
   * would have reached the skill as effects, which are suppressed on ammo; a missile that is only carried has them
   * switched off. Those of an equipped weapon do reach the character, and are left out here.
   * @param {DicePoolFFG} dicePool
   * @param {string} skill the skill key or name rolled
   * @param {Item} weapon
   * @param {Function} applySkillModifiers DiceHelpers.applySkillModifiers
   */
  static applySkills(dicePool, skill, weapon, applySkillModifiers) {
    const ammo = this.loaded(weapon);
    if (!ammo || !skill) return dicePool;
    // a bare carrier, so the helper reads these rows and nothing installed on the ammo twice
    return applySkillModifiers(dicePool, skill, { system: { attributes: Object.assign({}, this._modifierRows(ammo)) } });
  }

  /** The ammo's Skill Damage for the skill its weapon is fired with. */
  static _skillDamage(ammo, weapon) {
    const skills = this._actor(weapon)?.system?.skills;
    const key = (name) => (skills ? skillKeyIn(skills, name) : systemSkillKey(name) ?? name);
    const skill = key(weapon.system?.skill?.value);
    if (!skill) return 0;
    return this._modifierRows(ammo).filter((row) => row.modtype === "Skill Damage" && key(row.mod) === skill).reduce((sum, row) => sum + row.value, 0);
  }

  /** The Weapon Stat changes some modifiers make: damage, Critical rating and range bands. */
  static _statChanges(modifiers) {
    const total = (stat) => modifiers.reduce((sum, mod) => sum + int(ModifierHelpers.getCalculatedValueFromCurrentAndArray(mod, [], stat, "Weapon Stat")), 0);
    return { damage: total("damage"), crit: total("critical"), range: total("range") };
  }

  /** What the qualities the ammo replaces had changed on the launcher, which goes with them. */
  static _replacedChanges(weapon, ammo) {
    const names = new Set(this.qualityList(ammo).map((mod) => bareQualityName(mod.name)).filter(Boolean));
    const replaced = (mod) => names.has(bareQualityName(mod?.name));
    return this._statChanges([
      ...(weapon.system?.itemmodifier ?? []).filter(replaced),
      ...workingAttachments(weapon).flatMap((attachment) => (attachment?.system?.itemmodifier ?? []).filter((mod) => mod?.system?.active && replaced(mod))),
    ]);
  }

  /** What a weapon's own modifiers and talents do to its Critical rating, before it is held at 1. */
  static _critChange(weapon) {
    const crit = weapon.system?.crit;
    const base = int(crit?.value);
    const shown = shownStat(crit);
    const sum = (crit?.sources ?? []).reduce((total, source) => total + int(source.value), 0);
    return Math.max(base + sum, base > 0 ? 1 : 0) === shown ? sum : shown - base;
  }

  /**
   * The ammo's share of one attack, to keep on the roll: its damage and Critical changes and its
   * qualities, in the shape Attack Boosts use, plus which ammo it was.
   * @param {Item} weapon
   * @param {object} [options]
   * @param {?string} [options.sharedWith]  the id of ammo another weapon of the same attack fires (a
   *   Two-Weapon attack's primary weapon): when it is this ammo, it needs a round for each weapon
   * @returns {?{ammoId: string, name: string, img: string, damage: number, crit: number, qualities: object[], note: string}}
   */
  static forRoll(weapon, { sharedWith = null } = {}) {
    const ammo = this.loaded(weapon);
    if (!ammo) return null;
    if (sharedWith && sharedWith === ammo.id && this.carriedRounds(ammo, weapon) < 2) return null;
    const profile = this.profile(ammo, weapon);
    const brought = this._statChanges(this.sources(ammo));
    const replaced = profile ? this._replacedChanges(weapon, ammo) : { damage: 0, crit: 0, range: 0 };
    const base = { damage: int(weapon.system?.damage?.value), crit: int(weapon.system?.crit?.value) };
    const shownCrit = shownStat(weapon.system?.crit);
    // a weapon's derived damage and Critical already hold its qualities' and attachments' Weapon Stat changes
    const own = profile?.derived ? { damage: 0, crit: 0 } : brought;
    // Ammo with a profile replaces the launcher's BASE damage and Critical: the difference rides as a change,
    // so the launcher's own modifiers and the attack's boosts still apply on top. Ammo with no Critical
    // rating ("-") takes the attack's away (applyToItemData).
    const damage = own.damage + this._skillDamage(ammo, weapon) - replaced.damage + (profile ? profile.damage - base.damage : 0);
    const rating = profile ? profile.crit : base.crit;
    const crit = rating > 0 ? Math.max(1, rating + own.crit + this._critChange(weapon) - replaced.crit) : 0;
    const qualities = this.qualityList(ammo)
      .map((quality) => ({
        name: String(quality.name ?? ""),
        rank: Math.max(0, int(quality.system?.rank)),
        description: String(quality.system?.description ?? ""),
        img: quality.img ?? null,
      }))
      .filter((quality) => quality.name);
    // the ammo's own rules for the attack: its Critical roll modifier and spend costs (helpers/item-rules.js)
    const result = { ammoId: ammo.id, name: ammo.name, img: ammo.img, damage, crit: crit && shownCrit ? crit - shownCrit : 0, qualities, note: ammo.name, ...ItemRules.ammoRecord(ammo) };
    if (profile) result.profile = { damage: profile.damage, crit };
    const range = brought.range - replaced.range;
    if (range) result.rangeSteps = range;
    if (isAntiVehicleRound(ammo)) result.antiVehicle = true;
    return result;
  }

  /**
   * The weapon profile ammo fires with, or null for plain ammo (a magazine adds to the weapon's profile).
   * A weapon's is its own, as derived (attachments and qualities included); gear switched from a weapon
   * keeps the weapon's in `flags.starwarsffg.weaponProfile`, and its own modifiers are added by forRoll.
   *
   * What the wielder adds to the ammo's damage as a weapon in hand is not the ammo's: Skill Damage is for the weapon
   * that is fired, which has its own, and so is the characteristic where that weapon adds one.
   * @param {Item} ammo
   * @param {?Item} [weapon] the weapon firing it
   * @returns {?{damage: number, crit: number, derived: boolean}}
   */
  static profile(ammo, weapon = null) {
    if (WEAPON_TYPES.includes(ammo?.type)) {
      const { skill = 0, characteristic = 0 } = ammo.system?.damage?.wielder ?? {};
      const damage = shownStat(ammo.system?.damage) - skill - (weapon?.system?.damage?.wielder?.characteristic ? characteristic : 0);
      return { damage, crit: shownStat(ammo.system?.crit), derived: true };
    }
    const stored = ammo?.type === "gear" ? ammo.flags?.starwarsffg?.weaponProfile : null;
    if (stored && typeof stored === "object") {
      return { damage: int(stored.damage?.value), crit: int(stored.crit?.value), derived: false };
    }
    return null;
  }

  /**
   * Take the launcher's own qualities that the ammo has as well off a weapon copy, so the ammo's replace
   * them. Ranks added by the attack's boosts (flagged `attackBoost`) are kept. Works on a plain copy.
   * @param {object} data
   * @param {object[]} qualities the ammo's, as forRoll lists them
   * @returns {object}
   */
  static _dropReplacedQualities(data, qualities) {
    const names = new Set((qualities ?? []).map((quality) => bareQualityName(quality?.name)).filter(Boolean));
    const system = data?.system;
    if (!names.size || !system) return data;
    const replaced = (mod) => names.has(bareQualityName(mod?.name));
    const boosted = (mod) => Boolean(mod?.flags?.starwarsffg?.attackBoost);
    if (Array.isArray(system.itemmodifier)) {
      system.itemmodifier = system.itemmodifier.filter((mod) => boosted(mod) || !replaced(mod));
    }
    if (Array.isArray(system.itemattachment)) {
      system.itemattachment = foundry.utils.deepClone(system.itemattachment);
      for (const attachment of system.itemattachment) {
        for (const mod of attachment?.system?.itemmodifier ?? []) {
          if (mod?.system?.active && replaced(mod)) mod.system.active = false;
        }
      }
    }
    // the summarized list the card and Apply Damage / Crit read: only the boosts' ranks are left
    const summarized = system.doNotSubmit?.qualities;
    if (Array.isArray(summarized)) {
      const boostRanks = {};
      for (const mod of system.itemmodifier ?? []) {
        if (!boosted(mod) || !replaced(mod)) continue;
        const bare = bareQualityName(mod.name);
        boostRanks[bare] = (boostRanks[bare] ?? 0) + int(mod.system?.rank);
      }
      system.doNotSubmit.qualities = summarized.filter((entry) => {
        const bare = bareQualityName(entry?.name);
        if (!names.has(bare)) return true;
        if (!(bare in boostRanks)) return false;
        entry.totalRanks = boostRanks[bare] || null;
        return true;
      });
    }
    return data;
  }

  /**
   * Lay the ammo over a roll's weapon copy (RollFFG#render and fromData), as Attack Boosts are.
   * @param {object|Item} data
   * @param {?object} ammo a forRoll() result
   * @returns {object|Item}
   */
  static applyToItemData(data, ammo) {
    if (!ammo) return data;
    // ammo with a weapon profile: its qualities replace the launcher's of the same name (see the header)
    const fresh = Boolean(ammo.profile && data && AttackBoosts.appliesTo(data) && !data.flags?.starwarsffg?.[MARK]);
    if (fresh) {
      if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
      data = this._dropReplacedQualities(data, ammo.qualities);
    }
    data = AttackBoosts.applyToItemData(data, ammo, { mark: MARK, flag: "specialAmmo" });
    if (fresh && data?.system) {
      // Attack Boosts leave a weapon's Critical rating there or not as it was: ammo with no rating ("-")
      // takes the attack's away, and a launcher with none takes the ammo's.
      if (!(ammo.profile.crit > 0)) {
        data.system.crit = { ...(data.system.crit ?? {}), value: 0, adjusted: 0 };
      } else if (shownStat(data.system.crit) === 0) {
        data.system.crit = { ...(data.system.crit ?? {}), value: ammo.profile.crit, adjusted: ammo.profile.crit };
      }
      // AttackBoosts marks only a copy it changed; mark this one too, so nothing above runs twice
      data.flags ??= {};
      data.flags.starwarsffg ??= {};
      data.flags.starwarsffg[MARK] = true;
    }
    if (ammo.rangeSteps && data && AttackBoosts.appliesTo(data) && !data.flags?.starwarsffg?.[RANGE_MARK]) {
      if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
      ((data.flags ??= {}).starwarsffg ??= {})[RANGE_MARK] = true;
      data.system.range = this._movedRange(data, ammo.rangeSteps);
    }
    // An Anti-Vehicle round makes the attack so. One that is not takes nothing away: a Missile Tube stays Anti-Vehicle.
    if (ammo.antiVehicle && data?.type === "weapon") {
      if (data instanceof foundry.abstract.DataModel) data = data.toObject(false);
      const flags = ((data.flags ??= {}).starwarsffg ??= {});
      flags.config = { ...(flags.config ?? {}), antiVehicle: true };
    }
    return data;
  }

  /** A weapon's range some bands further off or nearer, within the ladder of its kind. A round never brings a ranged weapon under Short. */
  static _movedRange(data, steps) {
    const range = data.system?.range ?? {};
    const ship = data.type === "shipweapon";
    const bands = Object.values(ship ? CONFIG.FFG.vehicle_ranges : CONFIG.FFG.ranges).map((band) => band.value);
    const index = bands.indexOf(range.adjusted || range.value);
    if (index < 0) return range;
    const band = bands[Math.min(Math.max(index + steps, ship ? 0 : Math.min(index, 1)), bands.length - 1)];
    return { ...range, adjusted: band, label: `SWFFG.${ship ? "VehicleRange" : "WeaponRange"}${band.charAt(0).toUpperCase()}${band.slice(1)}` };
  }

  /* -------------------------------------------- */
  /*  The weapon as it is loaded                  */
  /* -------------------------------------------- */

  /**
   * A weapon with the qualities it fires with: its own and the loaded ammo's, the replaced ones left out. For code that
   * asks what qualities a weapon in hand has (Auto-fire, Cumbersome, Prepare...); the entries keep their modifiers.
   * @param {Item|object} weapon
   * @returns {Item|object} the weapon itself when no special ammo is loaded in it
   */
  static withAmmo(weapon) {
    const ammo = weapon instanceof Item ? this.loaded(weapon) : null;
    if (!ammo) return weapon;
    const names = this.replacedQualityNames(weapon);
    const kept = (mod) => !names.has(bareQualityName(mod?.name));
    return {
      id: weapon.id,
      uuid: weapon.uuid,
      name: weapon.name,
      type: weapon.type,
      actor: weapon.actor,
      flags: weapon.flags,
      system: {
        ...weapon.system,
        itemmodifier: [...(weapon.system?.itemmodifier ?? []).filter(kept), ...this.qualityList(ammo)],
        itemattachment: workingAttachments(weapon).map((attachment) => ({
          ...attachment,
          system: { ...attachment.system, itemmodifier: (attachment.system?.itemmodifier ?? []).filter((mod) => !mod?.system?.active || kept(mod)) },
        })),
      },
    };
  }

  /**
   * A weapon as an attack made now would have it: damage, Critical, range and summed qualities (`system.doNotSubmit`)
   * with the loaded ammo laid over, exactly as on the card.
   * @param {Item|object} weapon
   * @param {?object} [record] the ammo of a shot already made (`RollFFG#specialAmmo`), whose round may be spent
   * @returns {Item|object} a plain copy, or the weapon itself when no special ammo is loaded in it
   */
  static fired(weapon, record = weapon instanceof Item ? this.forRoll(weapon) : null) {
    if (!record) return weapon;
    const system = preparedSystemCopy(weapon);
    system.doNotSubmit = weapon.sheet._getSummarizedQualities({ data: { itemmodifier: system.itemmodifier ?? [], itemattachment: system.itemattachment ?? [] } }).data.doNotSubmit;
    if (system.itemattachment) system.itemattachment = workingAttachments(weapon, system.itemattachment);
    return this.applyToItemData({ _id: weapon.id, name: weapon.name, type: weapon.type, img: weapon.img, flags: foundry.utils.deepClone(weapon.flags), system }, record);
  }

  /** The weapons (uuid) whose stats before ammo are shown on this client. Not kept: a reload shows what is loaded again. */
  static _beforeAmmo = new Set();

  /** @returns {boolean} whether the sheets show a weapon with its ammo: there is some, and the eye button was not pressed */
  static showsAmmo(weapon) {
    return Boolean(this.loaded(weapon)) && !this._beforeAmmo.has(weapon.uuid);
  }

  /**
   * The damage, range and Critical cells of a weapon's row (templates/parts/actor/ffg-weapon-stats.html), with what makes
   * them up.
   * @param {Item} weapon
   * @returns {{damage: object, range: object, crit: object}}
   */
  static rowStats(weapon) {
    const { damage = {}, crit = {}, range = {} } = weapon?.system ?? {};
    const cell = (value, adjusted, sources, show = value !== adjusted) => ({ value, adjusted, show, sources });
    const bare = {
      damage: cell(damage.value, damage.adjusted, damage.sources),
      range: { label: range.label, sources: range.sources },
      crit: cell(crit.value, crit.adjusted, crit.sources, crit.value !== crit.adjusted && crit.adjusted > 0),
    };
    const record = weapon instanceof Item && this.showsAmmo(weapon) ? this.forRoll(weapon) : null;
    if (!record) return bare;
    const ammo = this.loaded(weapon);
    const profile = this.profile(ammo, weapon);
    const replaced = profile ? this._replacedChanges(weapon, ammo) : null;
    // the ammo's own figures; gear switched from a weapon has its modifiers beside its profile
    const own = profile && {
      damage: record.damage + int(damage.value) + replaced.damage,
      crit: profile.crit + (profile.derived ? 0 : this._statChanges(this.sources(ammo)).crit),
    };
    const shot = this.applyToItemData({ type: weapon.type, flags: {}, system: { damage: { ...damage, sources: [] }, crit: { ...crit, sources: [] }, range: { ...range } } }, record).system;
    const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
    const cells = (stat, { value, sources: made }) => {
      const total = shownStat(shot[stat]);
      // no Critical rating: nothing makes it up
      if (stat === "crit" && !total) return cell(0, 0, []);
      const sources = [...(made ?? [])];
      if (own) sources.unshift({ name: record.name, value: `${own[stat]}` });
      else if (record[stat]) sources.push({ name: record.name, value: signed(record[stat]) });
      if (replaced?.[stat]) sources.push({ name: t("Stats.Replaced"), value: signed(-replaced[stat]) });
      return cell(own ? own[stat] : value, total, sources);
    };
    return {
      damage: cells("damage", damage),
      range: { label: shot.range.label, sources: record.rangeSteps ? [...(range.sources ?? []), { name: record.name, value: signed(record.rangeSteps) }] : range.sources },
      crit: cells("crit", crit),
    };
  }
}
