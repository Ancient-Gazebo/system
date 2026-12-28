import TalentTree from "../helpers/talent-tree.js";
import ItemDamage from "../helpers/item-damage.js";
import { isIdleAttachmentEffect } from "../helpers/working-attachments.js";
import CareerPowers from "../helpers/career-powers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";

function disablePushOnItem(options){
  // don't show push/animation if that's an effect from item
  if(options.parent.parentCollection === "items")
  {
    options.animate = false;
  }
}

/**
 * When an active effect that modifies a characteristic is added, changed (including enabled /
 * disabled), or removed, the actor's characteristics re-derive - and with them every owned weapon's
 * characteristic-based damage (Actor#_applyCharacteristicDamage). The weapon *documents* update in
 * place during the actor's data prep, but an already-open weapon sheet won't re-render on its own,
 * because the weapon document itself was never written to. Refresh any open weapon sheets so their
 * displayed damage badge stays in sync (covers cybernetics, species, talents, characteristic-rank
 * purchases, etc., which all adjust characteristics via active effects).
 *
 * @param {ActiveEffectFFG} effect
 */
function refreshWeaponSheetsForCharacteristicEffect(effect) {
  // Only characteristic- and skill-damage-affecting effects change weapon damage; ignore the rest.
  // (`system.skills.<skill>.damage` is the "Skill Damage" modifier, folded into every weapon rolled
  // with that skill by Actor#_applySkillDamage.)
  const touchesCharacteristic = effect?.changes?.some(
    (c) => typeof c?.key === "string"
      && (c.key.startsWith("system.characteristics")
        || (c.key.startsWith("system.skills") && c.key.endsWith(".damage")))
  );
  if (!touchesCharacteristic) return;

  // Resolve the actor the effect ultimately applies to, whether it lives directly on the actor or
  // on an item embedded on it. Resolve synchronously so a later _onDelete still has the reference.
  const parent = effect.parent;
  const actor = parent instanceof Actor
    ? parent
    : (parent?.parent instanceof Actor ? parent.parent : null);
  if (!actor) return;

  // Defer one microtask so the actor's derived data (and thus weapon damage.adjusted) has finished
  // recomputing before we re-render; the sheets read the live prepared system at render time.
  Promise.resolve().then(() => {
    for (const item of actor.items) {
      if (!["weapon", "shipweapon"].includes(item.type)) continue;
      if (item.sheet?.rendered) item.sheet.render(false);
    }
  });
}

/**
 * Whether an effect belongs to a critical injury / hit that has been switched off from the sheet's
 * crit list (helpers/crit-automation.js, for talents that let a character ignore critical injuries):
 * either a modifier on the crit item itself, or an effect the crit put on an actor, which names its
 * crit in `flags.starwarsffg.critSource` (and, for a vehicle crit held by its crew, the vehicle in
 * `critHolder`).
 *
 * @param {ActiveEffectFFG} effect
 * @returns {boolean}
 */
function isSwitchedOffCrit(effect) {
  const parent = effect.parent;
  if (parent instanceof Item) {
    return ["criticalinjury", "criticaldamage"].includes(parent.type) && !!parent.flags?.starwarsffg?.critSuppressed;
  }
  const flags = effect.flags?.starwarsffg;
  if (!flags?.critSource || !(parent instanceof Actor)) return false;
  let holder = parent;
  if (flags.critHolder) {
    try {
      holder = fromUuidSync(flags.critHolder);
    } catch (err) {
      holder = null;
    }
  }
  return !!holder?.items?.get?.(flags.critSource)?.flags?.starwarsffg?.critSuppressed;
}

/**
 * Whether an effect is one of the modifiers of gear that FFG Star Wars Enhancements flags as ammo
 * ("Can Be Used As Ammo"). Gear turns Roll / Result / Dice Modifiers into effects on every skill, so
 * Accurate on a box of rounds added a boost to every check its carrier made; the ammo's modifiers act
 * on the weapon that fires it instead (integrations/special-ammo.js). The "(inherent)" effect stays, and
 * nothing is suppressed unless the module's Special Ammo setting is on: gear ticked as ammo is ordinary gear then.
 * Kept here, like the checks above, so this file imports nothing heavier; the module's flags are read
 * directly because getFlag throws for a scope that is not active.
 * @param {ActiveEffect} effect
 */
function isSpecialAmmoGearEffect(effect) {
  const item = effect.parent;
  if (!(item instanceof Item) || item.type !== "gear" || effect.name === "(inherent)") return false;
  if (item.flags?.["ffg-star-wars-enhancements"]?.["ammo-data"]?.canBeUsedAsAmmo !== true) return false;
  // only while Special Ammo is running, or the modifiers would reach neither the carrier nor a weapon
  if (!game.modules?.get("ffg-star-wars-enhancements")?.active) return false;
  try {
    return Boolean(game.settings.get("ffg-star-wars-enhancements", "special-ammo-enable"));
  } catch (err) {
    return false;
  }
}

/** Whether the Ion table tool is on (read lazily: settings exist only once init has run). */
function ionRulesOn() {
  try {
    return Boolean(game.settings.get("starwarsffg", "enableIonRules"));
  } catch (err) {
    return false;
  }
}

/** The skill fields that end up in a dice pool. */
const SKILL_DICE = new Set([
  "boost", "setback", "remsetback", "force", "difficulty", "decreaseDifficulty", "upgrades", "downgradeAbility", "upgradeDifficulty", "downgradeDifficulty",
  "success", "failure", "advantage", "threat", "triumph", "despair", "light", "dark",
]);

/**
 * What dice a change's key stands for.
 * @param {string} key
 * @returns {?{kind: "skills"|"characteristics", name: string, field: string}} null when it is not about dice
 */
export function diceChange(key) {
  const [, kind, name, a, b, more] = /^system\./.test(key ?? "") ? String(key).split(".") : [];
  if (more !== undefined) return null;
  const field = kind === "skills" && b === undefined ? a : kind === "characteristics" && a === "dice" ? b : null;
  return SKILL_DICE.has(field) ? { kind, name, field } : null;
}

/**
 * Extend the basic ActiveEffect
 * @extends {ActiveEffect}
 */
export class ActiveEffectFFG extends ActiveEffect {
  /**
   * V14 replaced the ActiveEffect.duration model ({seconds, rounds, turns, combat, ...})
   * with {value, units, expiry, expired}, where `value` must be an integer when `units`
   * is set. Legacy/copied effects arrive with the invalid "units-without-value" shape
   * ({value: null, units: "seconds"}), which V14 tolerates in place but REJECTS on
   * create - so createEmbeddedDocuments throws whenever an effect-bearing item is
   * re-created (item drop, OggDude import, character build, purchase/transfer, ...).
   *
   * migrateData runs on every construction, before validation, for every path, so
   * stripping the malformed core duration here fixes them all centrally: Foundry then
   * applies a valid default. Real integer durations are untouched, and the system never
   * uses core duration for its own lifetimes (it tracks those in flags).
   *
   * Change lists written at the top level are moved to `system.changes` and a numeric `mode` is turned
   * into its `type` here as well: core does both only until V16.
   * @override
   */
  static migrateData(source) {
    if (Array.isArray(source?.changes) && Object.prototype.propertyIsEnumerable.call(source, "changes") && !Object.isFrozen(source)) {
      const system = (source.system ??= {});
      if (!Object.isFrozen(system) && !Array.isArray(system.changes)) system.changes = source.changes;
      if (Object.getOwnPropertyDescriptor(source, "changes").configurable && Array.isArray(system.changes)) delete source.changes;
    }
    for (const change of Array.isArray(source?.system?.changes) ? source.system.changes : []) {
      if (!change || Object.isFrozen(change) || Object.hasOwn(change, "type") || !Object.prototype.propertyIsEnumerable.call(change, "mode")) continue;
      change.type = Object.values(AE_TYPES)[change.mode] ?? "add";
      delete change.mode;
    }
    if (source?.duration && !Number.isInteger(source.duration.value)) {
      // `delete` throws in strict mode when the property is non-configurable, which is the case
      // whenever the source object has been sealed or frozen -- effect data reached from a
      // compendium/template object during a bulk item create (the shop generator does this) comes
      // through that way. A sealed object is still writable, so overwrite in place instead; only a
      // fully frozen source has no route, and there we leave the value be rather than throw out of
      // migrateData (Foundry catches it, but every effect then logs a "Failed data migration").
      const descriptor = Object.getOwnPropertyDescriptor(source, "duration");
      if (descriptor?.configurable !== false) delete source.duration;
      else if (descriptor.writable !== false) source.duration = {};
    }
    return super.migrateData(source);
  }

  /** The change list; core's own accessor of this name goes in V16. */
  get changes() {
    return this.system.changes;
  }

  /**
   * Personal equipment (gear, weapons, armour) stored on a vehicle actor must not modify the
   * vehicle's stats. On characters this is gated by the equip toggle (the AE is disabled while
   * unequipped), but vehicles have no equip UI, so a leftover-enabled AE - e.g. a backpack that
   * was equipped on a character before being dragged into cargo - would otherwise apply its
   * modifiers (such as +4 encumbrance threshold) straight onto the ship. Suppress those effects
   * categorically instead of relying on equip state. Cargo weight is unaffected because the
   * vehicle's encumbrance value is recomputed from the item list in _calculateDerivedValues.
   * Vehicle-scale items (shipweapon, shipattachment, etc.) are intentionally left untouched.
   * @override
   */
  get isSuppressed() {
    const item = this.parent;     // the Item carrying the effect
    const actor = this.target;    // resolves to the parent actor (legacyTransferral = false)
    if (
      item instanceof Item &&
      actor?.type === "vehicle" &&
      ["gear", "weapon", "armour"].includes(item.type)
    ) {
      return true;
    }
    // an attachment carried loose does nothing until it is installed on a weapon or armour
    if (item instanceof Item && item.type === "itemattachment" && item.parent instanceof Actor) return true;
    if (isSwitchedOffCrit(this)) return true;
    // an item shut down by an Ion hit (helpers/ion.js) gives nothing until it is repaired or the encounter ends
    if (item instanceof Item && item.flags?.starwarsffg?.ionDisabled && ionRulesOn()) return true;
    // ammo gear's modifiers are for the weapon that fires it, not the character carrying it
    if (isSpecialAmmoGearEffect(this)) return true;
    // armour or gear damaged past use (helpers/item-damage.js)
    if (item instanceof Item && ItemDamage.suppresses(item)) return true;
    // an attachment on hard points somebody else added (helpers/ingenuity.js)
    if (item instanceof Item && isIdleAttachmentEffect(this)) return true;
    // a specialization's Force Rating 1, beside a career that brings its own
    if (item instanceof Item && CareerPowers.suppresses(this)) return true;
    return super.isSuppressed;
  }

  /**
   * Whether a change is one of the dice of an effect that counts only sometimes (helpers/conditional-effects.js): the
   * roll dialog offers those, nothing else may add them. Whoever reads an effect's dice off its changes has to ask.
   * @param {object} change
   * @returns {boolean}
   */
  isConditionalChange(change) {
    return Boolean(this.flags?.starwarsffg?.conditional) && diceChange(change?.key) !== null;
  }

  /** @override */
  shouldApplyChange(change, options) {
    return !this.isConditionalChange(change) && super.shouldApplyChange(change, options);
  }

  /**
   * Read the stack count assigned to this effect by the "Status Icon Counters" module
   * (module id "statuscounter"). The counter is stored as a flag on the effect, so it can be read
   * synchronously during data preparation without the module needing to expose an API.
   *
   * Returns 1 when no counter is set anywhere, or the value is not a usable positive integer, so
   * behaviour is identical to a stack of one and unchanged when nothing has been stacked.
   *
   * The current module stores the value at flags.statuscounter.value; a legacy nesting
   * (flags.statuscounter.counter.value) is read as a fallback for older installs.
   *
   * The system keeps a count of its own as well, at flags.starwarsffg.stacks, written when a
   * next-check status is granted more than once (Aim twice, a boost passed along from Spend Results
   * - see helpers/status-effects.js). That is what makes stacking work with no module installed.
   * When Status Icon Counters is running its value wins, because its badge on the token is the thing
   * a GM edits by hand; the system mirrors every write of its own into that flag to keep them equal.
   *
   * @returns {number} integer >= 1
   */
  getStackCount() {
    const own = Number(this.flags?.starwarsffg?.stacks);
    const native = Number.isFinite(own) && own >= 1 ? Math.floor(own) : 1;
    // Document#getFlag validates the scope against installed+active packages and
    // THROWS for an absent module - on a module-free world that exploded every
    // actor data-prep with an ADD-mode change (surfaced as "Failed data
    // preparation" on item drop). Gate on the module being active and read the
    // flag data directly off the document, which needs no scope validation.
    if (!game.modules?.get?.("statuscounter")?.active) return native;
    const raw = this.flags?.statuscounter?.value
      ?? this.flags?.statuscounter?.counter?.value;
    const count = Number(raw);
    return Number.isFinite(count) && count >= 1 ? Math.floor(count) : native;
  }

  /**
   * Ranked talents apply their modifiers once per rank: a talent bought to rank 2 that removes a
   * setback removes two. A talent's modifiers live on the talent Item as user-created ("attr*")
   * Active Effects whose stored change values are the per-rank amount, so the rank has to be folded
   * in somewhere.
   *
   * Doing it here rather than rewriting the stored change values means the multiplier is re-derived
   * on every data preparation, straight from `system.ranks.current`. Bumping (or lowering) the rank
   * on the talent sheet therefore takes effect immediately - previously nothing rescaled the AE, so
   * the modifier stayed stuck at one rank's worth and the only way to stack it was to drop a second
   * copy of the talent onto the actor (two Items, two AEs). It also fixes talents that arrive at a
   * rank above 1 in the first place (OggDude character import sets `ranks.current` directly).
   *
   * Only talent Items scale: specialization-tree talents and Force power upgrades carry their AEs on
   * the specialization/forcepower Item and get their stacking from one learned node per rank, so
   * scaling those would double-count.
   *
   * @returns {number} integer >= 1
   */
  getTalentRankMultiplier() {
    const item = this.parent;
    if (!(item instanceof Item) || item.type !== "talent") return 1;
    if (!item.system?.ranks?.ranked) return 1;
    const current = Number(item.system.ranks.current);
    return Number.isFinite(current) && current >= 1 ? Math.floor(current) : 1;
  }

  /**
   * A ranked talent inside a specialization tree takes its rank from the number of LEARNED boxes
   * holding it, and the system applies that by giving each box its own Active Effect (one effect
   * enabled per learned box - see ItemHelpers.syncAEStatus). That only works while every box owns a
   * distinct modifier key: the effect is matched to the box by name, so two boxes sharing a key
   * share a single effect, and the talent then applies exactly one rank's worth no matter how many
   * boxes are learned.
   *
   * Boxes filled by the OggDude importer or by dropping a talent onto the tree do get distinct keys
   * (ImportHelpers.processDieMod / ItemHelpers.uniqueAttrs re-key on every drop), but boxes whose
   * modifiers were written in bulk - a hand-built tree, or the ffg-tree-sync add-on, which copies
   * the source talent's keys verbatim onto every matching box - end up sharing one. That is the
   * reported bug: dragging a ranked talent onto more boxes raised the displayed rank but never the
   * modifier, while editing `ranks.current` on a standalone talent Item (getTalentRankMultiplier,
   * above) did work.
   *
   * Counting the learned boxes that reference this effect's key is correct either way: with one key
   * per box exactly one learned box matches (multiplier 1, unchanged), and with a shared key every
   * learned box matches, restoring one rank each.
   *
   * Unranked talents never scale - an unranked talent learned in several boxes still applies once
   * (the cross-tree rule is handled by ItemHelpers.isDuplicateUnrankedTreeTalent) - so a match on an
   * unranked box short-circuits to 1. Force power / signature ability upgrades are deliberately left
   * alone: multi-column upgrades store hidden placeholder boxes that would inflate the count.
   *
   * @returns {number} integer >= 1
   */
  getTreeTalentRankMultiplier() {
    const item = this.parent;
    if (!(item instanceof Item) || item.type !== "specialization") return 1;
    const talents = item.system?.talents;
    if (!talents || !this.name) return 1;
    let learned = 0;
    for (const talent of Object.values(talents)) {
      const attributes = talent?.attributes;
      if (!attributes || !Object.prototype.hasOwnProperty.call(attributes, this.name)) continue;
      // Tree node flags are not schema-typed, so legacy/imported worlds hold "true"/"false"
      // strings; coerce them the way the rest of the tree code does.
      if (!TalentTree._bool(talent.isRanked)) return 1;
      if (TalentTree._bool(talent.islearned)) learned += 1;
    }
    return learned > 1 ? learned : 1;
  }

  /**
   * Scale a single ADD-mode change's value by this effect's multipliers - the Status Icon Counters
   * stack count and, for a talent Item's effects, the talent's rank - so that N stacks of a "+1"
   * status (e.g. "Boost Next Check") contribute +N, and a rank-N ranked talent applies its modifier
   * N times. Only additive numeric changes are scaled; OVERRIDE / MULTIPLY / UPGRADE / DOWNGRADE and
   * non-numeric values are returned untouched, since multiplying those has no well-defined meaning
   * here.
   *
   * The original change object is never mutated - callers receive the resolved value to use.
   *
   * @param {object} change - an EffectChangeData entry from this.changes
   * @returns {string|boolean} the (possibly scaled) value, as a string for consistency with stored data
   */
  scaleChangeValue(change) {
    // Stack count (statuscounter), a talent Item's rank, and the learned-box count of a ranked
    // tree talent are independent multipliers; each applies to a different kind of parent, so in
    // practice at most one of them is ever above 1.
    const multiplier = this.getStackCount() * this.getTalentRankMultiplier() * this.getTreeTalentRankMultiplier();
    if (multiplier <= 1) return change?.value;
    // Only additive numeric changes scale.
    if (change?.type !== "add") return change?.value;
    // Career Skill / Force Boost modifiers store a boolean; Number(true) is 1, so without this
    // guard a rank-2 talent would turn `careerskill: true` into `2`.
    if (typeof change.value === "boolean") return change.value;
    const numeric = Number(change.value);
    if (!Number.isFinite(numeric)) return change.value;
    // Keep the stored type: values entered through the modifier forms are strings, but changes
    // built in code (CONFIG.statusEffects) can be numbers, and V14 field application is stricter.
    return typeof change.value === "number" ? numeric * multiplier : String(numeric * multiplier);
  }

  /**
   * Multiply additive changes by the Status Icon Counters stack count and the ranked-talent rank at
   * application time. Actor#applyActiveEffects calls this once per change while deriving the actor's
   * data, so scaling here flows straight into the derived skill dice (system.skills.<skill>.boost,
   * .setback, .remsetback, .upgrades, .success, .light, .dark, ...) that the dice pool is built from -
   * 2 stacks of "Boost Next Check" become +2 boost on the next check, and a rank-2 talent that removes
   * a setback removes two, with no per-effect configuration required.
   *
   * The scaling is re-derived on every data preparation from the live counter flag / rank value, so
   * it stays correct as either is raised, lowered, or removed, and the effect's stored changes keep
   * their base per-rank values. Leave the statuscounter module's own "multiply effect" option OFF for
   * these statuses, or the value would be scaled twice.
   *
   * Do not override the instance `apply()` as well: it is a deprecated shim that forwards here, so
   * the multiplier would be squared.
   *
   * The effect that owns the change is attached by the caller as `change.effect`, which is how we
   * get back to the instance (and therefore to the parent talent Item) from a static context.
   *
   * @override
   */
  static applyChange(targetDoc, change, options) {
    const effect = change?.effect;
    if (typeof effect?.scaleChangeValue === "function") {
      const scaled = effect.scaleChangeValue(change);
      // Spread keeps `effect`, `key`, `type`, `priority` and `phase`; the deprecated numeric
      // `mode` shim is non-enumerable, so it is intentionally not carried onto the copy.
      if (scaled !== change.value) change = { ...change, value: scaled };
    }
    return super.applyChange(targetDoc, change, options);
  }

  /** @override */
  async _onCreate(changed, options, userId) {
    disablePushOnItem(options);
    await super._onCreate(changed, options, userId);
    refreshWeaponSheetsForCharacteristicEffect(this);
  }

  /** @override */
  async _onUpdate(changed, options, userId) {
    disablePushOnItem(options);
    await super._onUpdate(changed, options, userId);
    refreshWeaponSheetsForCharacteristicEffect(this);
  }

  /** @override */
  async _onDelete(options, userId) {
    disablePushOnItem(options);
    await super._onDelete(options, userId);
    refreshWeaponSheetsForCharacteristicEffect(this);
  }
}
