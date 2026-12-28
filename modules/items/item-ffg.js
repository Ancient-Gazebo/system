import ItemBaseFFG from "./itembase-ffg.js";
import PopoutEditor from "../popout-editor.js";
import ModifierHelpers from "../helpers/modifiers.js";
import ItemHelpers from "../helpers/item-helpers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { preparedSystemCopy } from "../datamodels/sheet-data.js";
import { careerSkillChanges } from "../helpers/skill-keys.js";
import { normalizeOggDudeBreaks } from "../helpers/oggdude-markup.js";
import WeaponAmmo from "../helpers/weapon-ammo.js";
import { workingAttachments } from "../helpers/working-attachments.js";
import Holsters from "../helpers/holsters.js";

/**
 * Extend the basic Item with some very simple modifications.
 * @extends {Item}
 */
export class ItemFFG extends ItemBaseFFG {
  /** @override **/
  async _preCreate(data, operation, user) {
    const defaultImages = {
      armour: "systems/starwarsffg/images/defaults/items/armor.png",
      itemattachment: "systems/starwarsffg/images/defaults/items/attachment.png",
      gear: "systems/starwarsffg/images/defaults/items/gear.png",
      itemmodifier: "systems/starwarsffg/images/defaults/items/itemmodifier.png",
      weapon: "systems/starwarsffg/images/defaults/items/weapon.png",
    }
    if (game.user.id === user.id && (!data?.img || data?.img === "icons/svg/mystery-man.svg")) {
      if (Object.keys(defaultImages).includes(data.type)) {
        this.updateSource({img: defaultImages[data.type]});
      } else {
        // fall back to the old default
        this.updateSource({img: "icons/svg/item-bag.svg"});
      }
    }
    return {data, operation, user};
  }

  /** @override */
  async _onCreate(data, options, user) {
    if (user !== game.user.id) {
      // only run onCreate for the user actually performing the update
      return;
    }
    let force = false;
    // Ensure we're dealing with an embedded item
    if (this.isEmbedded && this.actor) {
      // If this is a weapon or armour item we must ensure its modifier-adjusted values are saved to the database
      if (["weapon", "shipweapon", "armour"].includes(this.type)) {
        let that = this.toObject(true);
        delete that._id;
        await this.update(that);
        force = true;
      }
    }

    // on create, run the first-time setup for deep data
    if (this.type === 'forcepower') {
      await this.update(
          this._prepareForcePowers()
      );
    } else if (this.type === 'signatureability') {
      await this.update(
          this._prepareSignatureAbilities()
      );
    } else if (this.type === 'specialization') {
      await this.update(
          await this._prepareSpecializations()
      );
    }

    await super._onCreate(data, options, user);

    await this._onCreateAEs(options, force);

    // Imported armour, careers and specializations frequently carry an (inherent) effect that never
    // received their stats (see ItemHelpers.syncInherentStatEffect), and every copy - dropped on an
    // actor, dragged into the sidebar - inherits it. Heal the copy as it lands.
    await ItemHelpers.syncInherentStatEffect(this);

    // A modifier only reaches the actor through an Active Effect NAMED after its attribute key, and
    // that pairing is created by an item-sheet save - never by a copy. An item whose effects have
    // drifted from its attribute keys therefore hands every copy the same broken pairing: the copy
    // carries inert effects answering to keys it no longer has, and its real modifiers apply only
    // once someone happens to edit and save that copy. Dropping a ranked talent a second time then
    // raised the rank while contributing no modifier. Rebuild the missing pairings here so a dropped
    // copy behaves exactly like a saved one; it is a no-op on a healthy item.
    // Not inside a compendium: the OggDude importer builds its effects itself, in bulk, right after
    // the create, and reconciling underneath it would only duplicate that work. Copies dropped out
    // of a compendium are reconciled when they land on the actor, which is what matters.
    if (!this.pack) await ModifierHelpers.reconcileAttributeEffects(this);

    // Tree boxes carry their own modifiers, and reconcile can only guess their suspension from the
    // learned flags. syncAEStatus owns the real rule (learned state plus the cross-tree "an unranked
    // talent applies once" check), so let it have the last word on a tree that just landed.
    if (this.isEmbedded && this.actor && ["specialization", "forcepower", "signatureability"].includes(this.type)) {
      await ItemHelpers.syncAEStatus(this, this.getEmbeddedCollection("ActiveEffect"));
    }

    // An imported weapon or armour carries its qualities but not the effects that apply them, so a shield
    // dragged out of a compendium gave no Defensive or Deflection. Add the missing ones as it lands.
    if (!this.pack && ["armour", "weapon", "shipweapon"].includes(this.type)) {
      await ItemHelpers.createMissingModifierEffects(this);
    }

    // On drop/create onto an actor, equippable items default to unequipped, but their Active Effects
    // can arrive enabled - the inherent soak/defence/encumbrance AE is created enabled, and a copy
    // dragged from another item/actor keeps whatever disabled state it had at the source. That made a
    // freshly dropped, still-unequipped item apply its modifiers immediately (armour soak/defence,
    // weapon/gear modifiers), only correcting itself after a manual unequip + re-equip. Sync every
    // equip-gated AE to the item's actual equipped state here, mirroring the equip-toggle branch of
    // _onUpdate, so nothing applies until the item is equipped.
    if (this.isEmbedded && this.actor && ["armour", "weapon", "gear"].includes(this.type)) {
      await this._syncEquipEffects();
    }

    // Abilities have no equip slot; their modifiers are gated by the ability's own on/off toggle
    // instead. A copy arrives carrying whatever enabled state its source had (and effects rebuilt by
    // reconcileAttributeEffects above are created enabled), so a switched-off ability dropped onto a
    // character would apply its modifiers until the toggle was flipped twice. Sync to the real state
    // here, for the same reason the equippable block above does.
    if (this.type === "ability" && this.isEmbedded && this.actor) {
      await ItemHelpers.syncAEStatus(this, this.getEmbeddedCollection("ActiveEffect"));
    }

    // A species dragged onto an actor copies the source item's (inherent) AE verbatim. If that source
    // AE predates threshold baking (WT = Wounds + Brawn, ST = Strain + Willpower), the
    // copy lands on the actor short by the species' own characteristic (the off-by-one). Recompute the
    // threshold changes from the species' raw attributes here so the actor is correct on drop regardless
    // of the source item's state. Idempotent - computed from the raw attribute, never incrementally - so
    // an already-correct AE is left untouched. Mirrors the species branch of applyActiveEffectOnUpdate.
    if (this.type === "species" && this.isEmbedded && this.actor) {
      const inherent = this.effects.find(e => e.name === "(inherent)");
      const attrs = this.system.attributes ?? {};
      const keys = (inherent?.changes ?? []).map((c) => c.key);
      if (inherent && new Set(keys).size !== keys.length && Object.keys(attrs).some((k) => !k.startsWith("attr"))) {
        // A source built by the old create or import path carries the same threshold key more than
        // once, and correcting each copy below would apply the threshold twice. Rebuild the whole
        // list from the species' own stats instead.
        await inherent.update({ changes: ModifierHelpers.buildSpeciesInherentChanges(attrs) });
      } else if (inherent) {
        const speciesBrawn = parseInt(attrs.Brawn?.value, 10) || 0;
        const speciesWillpower = parseInt(attrs.Willpower?.value, 10) || 0;
        const rawWounds = parseInt(attrs.Wounds?.value, 10);
        const rawStrain = parseInt(attrs.Strain?.value, 10);
        const newChanges = foundry.utils.deepClone(inherent.changes);
        let dirty = false;
        for (const change of newChanges) {
          let want;
          if (change.key === "system.stats.wounds.max" && Number.isFinite(rawWounds)) {
            want = rawWounds + speciesBrawn;
          } else if (change.key === "system.stats.strain.max" && Number.isFinite(rawStrain)) {
            want = rawStrain + speciesWillpower;
          } else if (change.key === "system.stats.encumbrance.max") {
            // The species contributes only its own Brawn here. The flat +5 baseline is derived on
            // the actor (ActorFFG#_seedEncumbranceThreshold); adding it again would double it.
            want = speciesBrawn;
          } else {
            continue;
          }
          if ((parseInt(change.value, 10) || 0) !== want) {
            change.value = want;
            dirty = true;
          }
        }
        if (dirty) await inherent.update({ changes: newChanges });
      }
    }
  }

  async _onCreateAEs(options, force=false) {
    if (["species", "gear", "weapon", "armour", "shipattachment", "career", "specialization"].includes(this.type) && (!options.parent || force)) {
      const existingEffects = this.getEmbeddedCollection("ActiveEffect");
      // items are "created" when they are pulled from Compendiums, so don't duplicate Active Effects
      const inherentEffect = existingEffects.find(i => i.name === `(inherent)`);
      if (!inherentEffect) {
        CONFIG.logger.debug(`Creating inherent Active Effect for item ${this.name}`);
        const effects = {
          name: `(inherent)`,
          img: this.img,
          changes: [],
        };
        if (this.type === "species") {
          // One change per key with the thresholds already derived (WT = Wounds + Brawn, ST = Strain +
          // Willpower). This used to push one change per source and then add the characteristic onto
          // each, so a species created with its stats filled in carried wounds 4 AND 12 for Wounds 10 /
          // Brawn 2 - and a character it was dropped on got 24.
          effects.changes = ModifierHelpers.buildSpeciesInherentChanges(this.system.attributes);
        } else if (["gear", "weapon"].includes(this.type)) {
          const explodedMods = ModifierHelpers.explodeMod(
            "Stat",
            "Encumbrance"
          );
          for (const cur_mod of explodedMods) {
            const path = ModifierHelpers.getModKeyPath(
              cur_mod['modType'],
              cur_mod['mod']
            );
            effects.changes.push({
              key: path,
              type: AE_TYPES.ADD,
              value: 0,
            });
          }
        } else if (this.type === "armour") {
          for (const key of ["Encumbrance", "Defence", "Soak"]) {
            const explodedMods = ModifierHelpers.explodeMod(
              "Stat",
              key
            );
            for (const cur_mod of explodedMods) {
              const path = ModifierHelpers.getModKeyPath(
                cur_mod['modType'],
                cur_mod['mod']
              );
              effects.changes.push({
                key: path,
                type: AE_TYPES.ADD,
                value: 0,
              });
            }
          }
        } else if (this.type === "shipattachment") {
          const explodedMods = ModifierHelpers.explodeMod(
            "Vehicle Stat",
            "Vehicle.Hardpoints"
          );
          for (const cur_mod of explodedMods) {
            const path = ModifierHelpers.getModKeyPath(
              cur_mod['modType'],
              cur_mod['mod']
            );
            effects.changes.push({
              key: path,
              type: AE_TYPES.ADD,
              value: 0,
            });
          }
        } else if (["career", "specialization"].includes(this.type)) {
          // one change per career skill slot, in the shape every later writer builds
          effects.changes = careerSkillChanges(this.system.careerSkills);
        }

        if (["armour", "weapon", "gear"].includes(this.type) && effects.name !== "(inherent)") {
          CONFIG.logger.debug("Detected equippable item creation, suspending Active Effects");
          effects.disabled = true;
        }

        CONFIG.logger.debug(`Creating Active Effect for ${this.name}/${this.type} on item creation`);
        CONFIG.logger.debug(effects);
        await this.createEmbeddedDocuments("ActiveEffect", [effects]);
      }
    }
  }

  /** @override */
  async _onUpdate(changed, options, userId) {
    CONFIG.logger.debug("Performing _onUpdate of item");
    await super._onUpdate(changed, options, userId);
    if (userId !== game.user.id) {
      // only run onCreate for the user actually performing the update
      return;
    }
    // An import that updates a compendium item rebuilds the item's effects itself once the update
    // is in (ImportHelpers.resyncImportedEffects); syncing them here as well raced that rebuild.
    if (options.ffgImport) return;
    // the NPC refit (helpers/npc-refit.js) writes an item's effects along with it
    if (options.ffgNpcRefit) return;

    const existingEffects = this.getEmbeddedCollection("ActiveEffect");
    CONFIG.logger.debug(`On item ${this.name} update, found the following active effects:`);
    CONFIG.logger.debug(existingEffects);
    // update active effects from the item itself (e.g., stat boosts on species)
    const itemEffect = existingEffects.find(i => i.name === `(inherent)`);
    if (itemEffect) {
      CONFIG.logger.debug(`And located the following effects directly from this item: ${JSON.stringify(itemEffect)}`);
    } else {
      CONFIG.logger.debug("Unable to locate any inherent effect. This may be expected.");
    }
    // The import review (helpers/copy-sync.js) replaces whole modifier lists and rebuilds their effects
    // itself once the update is in; the per-key effect edits below would race that rebuild.
    const copySync = Boolean(options.ffgCopySync);
    if (!copySync && itemEffect && Object.keys(changed).includes("system") && Object.keys(changed.system).includes("attributes")) {
      const newChanges = foundry.utils.deepClone(itemEffect.changes);
      for (const updateKey of Object.keys(changed.system.attributes)) {
        const existingChange = newChanges.find(c => c.key.startsWith(`system.attributes.${updateKey}`));
        if (existingChange) {
          existingChange.value = parseInt(changed.system.attributes[updateKey].value);
        }
      }
      await ModifierHelpers.updateEffectChanges(itemEffect, newChanges);
    }

    // iterate over the changed data to look for any changes to attributes
    if (!copySync && changed?.system?.attributes) {
      for (const attrKey of Object.keys(changed.system.attributes)) {
        const existingEffect = existingEffects.find(i => i.name === attrKey);
        const attr = this.system.attributes[attrKey];
        // Defensive: only explode mods if modtype and mod are defined
        let explodedMods = [];
        if (attr && typeof attr.modtype !== 'undefined' && typeof attr.mod !== 'undefined') {
          explodedMods = ModifierHelpers.explodeMod(attr.modtype, attr.mod, this.type);
        }

        const changes = [];
        for (const curMod of explodedMods) {
          changes.push({
            key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
            type: AE_TYPES.ADD,
            value: attr?.value,
          });
        }

        if (existingEffect) {
          // existing entry
          CONFIG.logger.debug(`> Staged AE changes for update: ${JSON.stringify(changes)}`);
          await ModifierHelpers.updateEffectChanges(existingEffect, changes);
        }
      }
    }

    // Stat edits made outside the item sheet (macros, modules, the API) must reach the effect too;
    // the sheet path writes the same values itself, so this is a no-op after a sheet save.
    const statsChanged = this.type === "armour"
      ? (changed?.system?.soak !== undefined || changed?.system?.defence !== undefined)
      : changed?.system?.careerSkills !== undefined;
    if (statsChanged) await ItemHelpers.syncInherentStatEffect(this);

    // handle an ability being switched on / off - the equip toggle's equivalent for abilities
    if (this.type === "ability" && foundry.utils.hasProperty(changed, "system.active")) {
      CONFIG.logger.debug("caught ability activate / deactivate, syncing Active Effect state");
      await ItemHelpers.syncAEStatus(this, this.getEmbeddedCollection("ActiveEffect"));
    }

    // handle equip / unequip / set down by suspending / unsuspending AEs
    const updatedExistingEffects = this.getEmbeddedCollection("ActiveEffect");
    if (changed?.system?.equippable && updatedExistingEffects) {
      // Resolve the state from the item itself, NOT from `changed.system.equippable.equipped`.
      // This branch fires for any write inside `equippable`, and a carry-only write leaves
      // `equipped` undefined in the payload - reading it there would disable every effect on the
      // item and reset armour's encumbrance AE to its un-worn weight. `this` is already updated by
      // the time _onUpdate runs, and isEffectivelyEquipped folds in the carried axis besides.
      CONFIG.logger.debug("caught equip / unequip, checking if Active Effect state should be synced");
      await this._syncEquipEffects();
    }
  }

  /**
   * Suspend or restore every equip-gated Active Effect to match the item's CURRENT equipped state.
   *
   * Syncs for one item run one at a time. The create hook and every equip write each start one,
   * and each checks an effect's state before writing it across several awaits - so two running
   * side by side (an item created and equipped in one go, as macros and modules do) interleaved:
   * one skipped an effect it saw as already enabled while the other's stale disable was still in
   * flight, leaving an equipped item that applied nothing. Queued, each sync reads the live state
   * when it runs, and the last one queued always has the final word.
   * @returns {Promise<void>}
   */
  _syncEquipEffects() {
    const run = async () => {
      const effects = this.getEmbeddedCollection("ActiveEffect");
      await ItemHelpers.syncAEStatus(this, effects);
      const equipped = ItemHelpers.isEffectivelyEquipped(this);
      for (const effect of effects) {
        // An effect of a modification that is not installed is switched OFF, not left as it is: one
        // that arrived switched on (copied with its attachment, or a modification with no installed
        // state at all) used to keep applying whatever the item's equip state, so unworn armour
        // added soak to its owner.
        const installed = await ItemHelpers.shouldUpdateAEStatus(this, effect);
        if (installed) await ItemHelpers.updateEncumbranceOnEquip(this, effect, equipped);
        const disabled = !(equipped && installed);
        // Skip the write when the suspension state already matches: this fires on every write inside
        // `equippable`, and the carried-state migration walks every gear item on every actor, where
        // the state is already correct.
        if (effect.disabled !== disabled) await effect.update({ disabled });
      }
    };
    // a failed sync must not stall the ones queued behind it
    this._equipSyncChain = (this._equipSyncChain ?? Promise.resolve()).then(run, run);
    return this._equipSyncChain;
  }

  /**
   * Augment the basic Item data model with additional dynamic data.
   */
  prepareData() {
    // Foundry calls prepareData synchronously and ignores the returned promise, so any work after an
    // `await` lands on a later microtask - after the sheet has already rendered. The derived-stat math
    // below must therefore run synchronously, or stats are stale until a manual refresh (e.g. right
    // after dragging an attachment on). super.prepareData() is synchronous in core; do not await it,
    // and do not await anything here (updateSource below is synchronous too - awaiting it deferred
    // the whole stat block for any item created without starwarsffg flags).
    super.prepareData();

    // Get the Item's data
    const item = this;
    const actor = this.actor ? this.actor : {};
    const data = item.system;

    if (!item.flags.starwarsffg) {
      item.updateSource({
        flags: {
          starwarsffg: {
            isCompendium: !!this.compendium,
            ffgUuid: this.parent?.system ? this.uuid : null,
            ffgIsOwned: this.isEmbedded,
            loaded: false
          }
        }
      });
    } else {
      if (this.compendium) {
        item.flags.starwarsffg.isCompendium = true;
        // Temporary check on this.parent.data to avoid initialisation failing in Foundry VTT 0.8.6
        if (this.uuid) item.flags.starwarsffg.ffgUuid = this.uuid;
      } else {
        item.flags.starwarsffg.isCompendium = false;
        item.flags.starwarsffg.ffgIsOwned = false;
        if (this.isEmbedded) {
          item.flags.starwarsffg.ffgIsOwned = true;
          // Temporary check on this.parent.data to avoid initialisation failing in Foundry VTT 0.8.6
          if (this.parent) item.flags.starwarsffg.ffgUuid = this.uuid;
        } else if (item._id) {
          item.flags.starwarsffg.ffgTempId = item._id;
        }
      }
    }

    // Rendered on first read, not here. Only the bio tabs of an actor sheet display it (the item
    // sheet renders its own), yet building it eagerly ran ~30 regex passes over every description
    // on every prepare - close to half of a world's whole data-preparation time. The value is
    // cached until the next prepare redefines it, and stays enumerable so preparedSystemCopy()
    // still picks it up. The async enrichHTML pass (entity links) is skipped; roll tags and dice
    // symbols are still rendered.
    let renderedDesc;
    Object.defineProperty(data, "renderedDesc", {
      configurable: true,
      enumerable: true,
      get: () => (renderedDesc ??= PopoutEditor.renderDiceImagesSync(data.description, actor)),
      set: (value) => { renderedDesc = value; },
    });

    // Remember what changed each displayed equipment stat, for the sources popup on the actor
    // sheet's weapon and armour lists. `record` notes a contribution and hands the value back
    // unchanged; `apply` also adds it, with exactly the arithmetic the stat always used.
    const record = (stat, name, value) => {
      const amount = Number(value);
      if (Number.isFinite(amount) && amount !== 0) {
        stat.sources?.push({ name, value: amount > 0 ? `+${amount}` : `${amount}` });
      }
      return value;
    };
    const apply = (stat, name, value) => {
      stat.adjusted += value;
      record(stat, name, value);
    };

    // Defence granted as the wearer's own Melee / Ranged Defence (Deflective Plating, a shield quality).
    // Armour shows one figure, so the larger of the two counts, once. Display only: the character gets
    // each through its Active Effect.
    const statDefence = (source, mods = []) => {
      const [melee, ranged] = ["Defence-Melee", "Defence-Ranged"]
        .map((key) => Number(ModifierHelpers.getCalculatedValueFromCurrentAndArray(source, mods, key, "Stat")) || 0);
      return Math.max(melee, ranged);
    };

    // A box left empty is stored as null (or ""): it counts as 0, or it would turn the whole stat into NaN.
    const whole = (value) => parseInt(value, 10) || 0;

    // perform localisation of dynamic values
    switch (this.type) {
      case "weapon":
      case "shipweapon":
        // Apply item attachments / modifiers
        data.damage.value = whole(data.damage.value);
        data.crit.value = whole(data.crit.value);
        data.encumbrance.value = whole(data.encumbrance.value);
        data.price.value = whole(data.price.value);
        data.rarity.value = whole(data.rarity.value);
        data.hardpoints.value = whole(data.hardpoints.value);

        data.range.adjusted = data.range.value;
        data.damage.adjusted = whole(data.damage.value);
        data.crit.adjusted = whole(data.crit.value);
        data.encumbrance.adjusted = whole(data.encumbrance.value);
        data.price.adjusted = whole(data.price.value);
        data.rarity.adjusted = whole(data.rarity.value);
        data.hardpoints.adjusted = whole(data.hardpoints.value);

        data.adjusteditemmodifier = [];
        data.damage.sources = [];
        data.damage.wielder = {};
        data.crit.sources = [];
        data.range.sources = [];
        data.hardpoints.sources = [];

        const rangeSetting = (this.type === "shipweapon") ? CONFIG.FFG.vehicle_ranges : CONFIG.FFG.ranges;

        // Range is a rung on a ladder, not a number, so every source's steps are summed here and the
        // band is walked once, after the loops. Each source used to restart from the base band, so
        // only the last one counted, and a range modifier set on the weapon itself was ignored.
        let rangeSteps = record(data.range, this.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(this, [], "range", "Weapon Stat"));

        // a Critical modifier set directly on the weapon (its damage one is added further down)
        apply(data.crit, this.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(this, [], "critical", "Weapon Stat"));

        if (data?.itemmodifier) {
          data.itemmodifier.forEach((modifier) => {
            if (modifier?.system) {
              modifier.system.rank_current = modifier.system.rank;
            }
            data.adjusteditemmodifier.push({ ...modifier });
            apply(data.damage, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "damage", "Weapon Stat"));
            apply(data.crit, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "critical", "Weapon Stat"));
            data.encumbrance.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "encumbrance", "Weapon Stat");
            data.price.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "price", "Weapon Stat");
            data.rarity.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "rarity", "Weapon Stat");
            apply(data.hardpoints, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "hardpoints", "Weapon Stat"));
            rangeSteps += record(data.range, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "range", "Weapon Stat"));
          });
        }

        if (data?.itemattachment) {
          // without those on another's extra hard points (helpers/working-attachments.js)
          workingAttachments(this).forEach((attachment) => {
            const activeModifiers = attachment.system?.itemmodifier?.filter((i) => i?.system?.active) || [];
            apply(data.damage, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "damage", "Weapon Stat"));
            apply(data.crit, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "critical", "Weapon Stat"));
            data.encumbrance.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "encumbrance", "Weapon Stat");
            data.price.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "price", "Weapon Stat");
            data.rarity.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "rarity", "Weapon Stat");
            apply(data.hardpoints, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "hardpoints", "Weapon Stat"));
            rangeSteps += record(data.range, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "range", "Weapon Stat"));

            if (attachment?.system?.itemmodifier) {
              const activeMods = attachment.system.itemmodifier.filter((i) => i?.system?.active);

              activeMods.forEach((am) => {
                const foundItem = data.adjusteditemmodifier.find((i) => i.name === am.name);

                if (foundItem) {
                  if (foundItem.system?.rank) {
                    // each source brings all of its own ranks, not a single one
                    foundItem.system.rank_current = parseInt(foundItem.system.rank_current, 10) + (parseInt(am.system?.rank, 10) || 1);
                  }
                } else {
                  if (am.system?.rank) {
                    am.system.rank_current = parseInt(am.system.rank, 10) || 1;
                  } else {
                    am.system.rank_current = null;
                  }
                  data.adjusteditemmodifier.push({...am, adjusted: true});
                }
              });
            }
          });
        }

        // A Critical rating can never be reduced below 1, but a weapon with no rating (0, shown as "—")
        // must not be handed one. This used to run inside the attachment loop, so any attachment at all
        // turned a crit-0 weapon into crit 1, and a mid-loop clamp made stacked attachments order-dependent.
        data.crit.adjusted = Math.max(data.crit.adjusted, data.crit.value > 0 ? 1 : 0);

        // Walk the band once, and only when something actually moves it: an unrecognised base range
        // used to be snapped to the first band by any modifier or attachment, even one with no range.
        const rangeBands = Object.values(rangeSetting);
        const currentRangeIndex = rangeBands.findIndex((r) => r.value === data.range.value);
        if (rangeSteps && currentRangeIndex > -1) {
          const newRange = Math.min(Math.max(currentRangeIndex + rangeSteps, 0), rangeBands.length - 1);
          data.range.adjusted = rangeBands[newRange].value;
        }

        // A damage modifier set directly on the weapon also shows on an unowned weapon's own sheet
        // (sidebar, compendium), not only once an actor holds it. Vehicles are still left out.
        if (!this.isEmbedded || (this.actor && this.actor.type !== "vehicle")) {
          let damageAdd = 0;
          for (let attr in data.attributes) {
            if (data.attributes[attr]?.mod === "damage" && data.attributes[attr]?.modtype === "Weapon Stat") {
              damageAdd += whole(data.attributes[attr].value);
            }
          }
          data.damage.value = whole(data.damage.value);
          apply(data.damage, this.name, damageAdd);
          // The characteristic contribution to damage is intentionally NOT added here. Item
          // prepareData() runs during the actor's prepareEmbeddedDocuments(), which is *before*
          // applyActiveEffects(); at this point actor.system.characteristics still holds the
          // pre-effect value (e.g. before a dragged-on species' characteristic boost). The
          // governing characteristic is added later, in the actor's prepareDerivedData() pass
          // (Actor#_applyCharacteristicDamage), once effects have resolved.
        }

        const rangeLabel = (this.type === "weapon" ? `SWFFG.WeaponRange` : `SWFFG.VehicleRange`) + this._capitalize(data.range.adjusted);
        data.range.label = rangeLabel;

        break;
      case "armour":
        data.soak.value = whole(data.soak.value);
        data.defence.value = whole(data.defence.value);
        data.encumbrance.value = whole(data.encumbrance.value);
        data.price.value = whole(data.price.value);
        data.rarity.value = whole(data.rarity.value);
        data.hardpoints.value = whole(data.hardpoints.value);

        data.soak.adjusted = whole(data.soak.value);
        data.defence.adjusted = whole(data.defence.value);
        data.encumbrance.adjusted = whole(data.encumbrance.value);
        data.price.adjusted = whole(data.price.value);
        data.rarity.adjusted = whole(data.rarity.value);
        data.hardpoints.adjusted = whole(data.hardpoints.value);

        data.adjusteditemmodifier = [];
        data.soak.sources = [];
        data.defence.sources = [];
        data.hardpoints.sources = [];

        if (data?.itemmodifier) {
          data.itemmodifier.forEach((modifier) => {
            if (modifier?.system) {
              modifier.system.rank_current = modifier.system.rank;
            }
            data.adjusteditemmodifier.push({ ...modifier });
            apply(data.soak, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "soak", "Armor Stat"));
            // a quality raises soak as a character stat - the same key an attachment's qualities use,
            // which are already counted below - so the armour's own sheet shows what the wearer gets
            apply(data.soak, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "Soak", "Stat"));
            apply(data.defence, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "defence", "Armor Stat"));
            apply(data.defence, modifier.name, statDefence(modifier));
            data.encumbrance.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "encumbrance", "Armor Stat");
            data.price.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "price", "Armor Stat");
            data.rarity.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "rarity", "Armor Stat");
            apply(data.hardpoints, modifier.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(modifier, [], "hardpoints", "Armor Stat"));
          });
        }

        if (data?.itemattachment) {
          // without those on another's extra hard points (helpers/working-attachments.js)
          workingAttachments(this).forEach((attachment) => {
            const activeModifiers = attachment.system?.itemmodifier?.filter((i) => i?.system?.active) || [];
            apply(data.soak, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "soak", "Armor Stat"));
            apply(data.soak, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "Soak", "Stat"));
            apply(data.defence, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "defence", "Armor Stat"));
            apply(data.defence, attachment.name, statDefence(attachment, activeModifiers));
            data.encumbrance.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "encumbrance", "Armor Stat");
            data.price.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "price", "Armor Stat");
            data.rarity.adjusted += ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "rarity", "Armor Stat");
            apply(data.hardpoints, attachment.name, ModifierHelpers.getCalculatedValueFromCurrentAndArray(attachment, activeModifiers, "hardpoints", "Armor Stat"));

            if (attachment?.system?.itemmodifier) {
              const activeMods = attachment.system.itemmodifier.filter((i) => i?.system?.active);

              activeMods.forEach((am) => {
                const foundItem = data.adjusteditemmodifier.find((i) => i.name === am.name);

                if (foundItem) {
                  if (foundItem.system?.rank) {
                    // each source brings all of its own ranks, not a single one
                    foundItem.system.rank_current = parseInt(foundItem.system.rank_current, 10) + (parseInt(am.system?.rank, 10) || 1);
                  }
                } else {
                  if (am.system?.rank) {
                    am.system.rank_current = parseInt(am.system.rank, 10) || 1;
                  } else {
                    am.system.rank_current = null;
                  }
                  data.adjusteditemmodifier.push({...am, adjusted: true});
                }
              });
            }
          });
        }

        // Integrated Holsters add to the armour's bulk (helpers/holsters.js)
        data.encumbrance.adjusted += Holsters.of(this).weight;

        // Modifiers set directly on the armour also show on an unowned armour's own sheet (sidebar,
        // compendium), not only once an actor holds it. Vehicles are still left out.
        if (!this.isEmbedded || (this.actor?.system && this.actor.type !== "vehicle")) {
          let soakAdd = 0, defenceAdd = 0, encumbranceAdd = 0;
          for (let attr in data.attributes) {
            let modtype = data.attributes[attr]?.modtype;
            if (modtype === "Armor Stat" || modtype === "Stat" || modtype === "Stat All") {
              switch (String(data.attributes[attr].mod ?? "").toLocaleLowerCase()) {
                case "soak":
                  soakAdd += whole(data.attributes[attr].value);
                  break;
                case "defence":
                  defenceAdd += whole(data.attributes[attr].value);
                  break;
                case "encumbrance":
                  encumbranceAdd += whole(data.attributes[attr].value);
                  break;
                default:
                  break;
              }
            }
          }
          data.soak.value = whole(data.soak.value);
          apply(data.soak, this.name, soakAdd);
          data.defence.value = whole(data.defence.value);
          apply(data.defence, this.name, defenceAdd);
          apply(data.defence, this.name, statDefence(this));
          data.encumbrance.value = whole(data.encumbrance.value);
          data.encumbrance.adjusted += encumbranceAdd;
        }
        break;
      case "talent":
        const cleanedActivationName = data.activation.value.replace(/[\W_]+/g, "");
        const activationId = `SWFFG.TalentActivations${this._capitalize(cleanedActivationName)}`;
        data.activation.label = activationId;
        break;

      case "gear":
        data.encumbrance.value = whole(data.encumbrance.value);
        break;

      default:
    }

    if (["weapon", "armour", "shipweapon"].includes(this.type)) {
      // get all item attachments
      let totalHPUsed = 0;

      if (data?.itemattachment?.length) {
        data.itemattachment.forEach((attachment) => {
          const used = attachment.system?.hardpoints?.value || 0;
          totalHPUsed += used;
          // an attachment spends hardpoints rather than granting them
          record(data.hardpoints, attachment.name, -used);
        });
      }

      // from the adjusted total, so mods and attachments that grant hardpoints leave more free
      data.hardpoints.current = data.hardpoints.adjusted - totalHPUsed;
    }

    if (this.type === "forcepower") {
      this._prepareForcePowers();
    }

    if (this.type === "specialization") {
      this._prepareSpecializations();
    }

    if (this.type === "signatureability") {
      this._prepareSignatureAbilities();
    }
  }
  /**
   * Capitalize string
   * @param  {String} s   String value to capitalize
   */
  _capitalize(s) {
    if (typeof s !== "string") return "";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  _prepareTalentTrees(collection, itemType, listProperty, hasGlobalList) {
    const item = this;
    const talents = item.system[collection];
    let rowcount = 0;
    const controls = Object.keys(talents).filter((item) => {
      return item.includes(itemType);
    });

    let itemList = [];

    for (let upgrade of controls) {
      if (upgrade.includes(itemType)) {
        if (talents[upgrade].islearned) {
          const item = JSON.parse(JSON.stringify(talents[upgrade]));

          if (item.isRanked || listProperty === "powerUpgrades") {
            item.rank = 1;
          } else {
            item.rank = "N/A";
          }

          let index = itemList.findIndex((obj) => {
            return obj.name === item.name;
          });

          if (index < 0 || (!item.isRanked && listProperty !== "powerUpgrades")) {
            itemList.push(item);
          } else {
            itemList[index].rank += 1;
          }
        }

        if (itemType === "talent") {
          const id = parseInt(upgrade.replace("talent", ""), 10);
          talents[upgrade].cost = (Math.trunc(id / 4) + 1) * 5;
        } else if (this.type === "signatureability") {
          // Fixed by the row too (the sheet shows calculateSignatureAbilityCost). The importer stores
          // no upgrade costs, so until the ability had been saved from its sheet every upgrade read as
          // blank and was bought for nothing.
          const id = parseInt(upgrade.replace("upgrade", ""), 10);
          talents[upgrade].cost = (Math.trunc(id / 4) + 2) * 5;
        }

        if (typeof talents[upgrade].visible === "undefined") {
          talents[upgrade].visible = true;
        }

        if (talents[upgrade].visible) {
          if (!talents[upgrade].size || talents[upgrade].size === "single") {
            talents[upgrade].size = "single";
            talents[upgrade].canSplit = false;
            rowcount += 1;
          } else if (talents[upgrade].size === "double") {
            rowcount += 2;
            talents[upgrade].canSplit = true;
          } else if (talents[upgrade].size === "triple") {
            rowcount += 3;
            talents[upgrade].canSplit = true;
          } else {
            rowcount += 4;
            talents[upgrade].canSplit = true;
          }
        }

        talents[upgrade].canCombine = false;
        talents[upgrade].canLinkTop = true;
        talents[upgrade].canLinkRight = true;

        if (rowcount === 4) {
          talents[upgrade].canLinkRight = false;
        }


        if (rowcount < 4) {
          talents[upgrade].canCombine = true;
        } else {
          rowcount = 0;
        }
      }
    }

    itemList.sort((a, b) => {
      return String(a.name ?? "").localeCompare(String(b.name ?? ""));
    });

    item[listProperty] = itemList;
    return {system: {collection: talents}};
  }

  async _prepareSpecializations() {
    return this._prepareTalentTrees("talents", "talent", "talentList");
  }

  /**
   * Prepare Force Power Item Data
   */
  _prepareForcePowers() {
    return this._prepareTalentTrees("upgrades", "upgrade", "powerUpgrades");
  }

  _prepareSignatureAbilities() {
    return this._prepareTalentTrees("upgrades", "upgrade", "powerUpgrades");
  }

  _updateSpecializationTalentReference(specializationTalentItem, talentItem) {
    CONFIG.logger.debug(`Updating Specializations Talent ${specializationTalentItem.name} with ${talentItem.name}`);
    specializationTalentItem.name = talentItem.name;
    specializationTalentItem.description = talentItem.system.description;
    specializationTalentItem.activation = talentItem.system.activation.value;
    specializationTalentItem.activationLabel = talentItem.system.activation.label;
    specializationTalentItem.isRanked = talentItem.system.ranks.ranked;
    specializationTalentItem.isForceTalent = talentItem.system.isForceTalent;
    specializationTalentItem.isConflictTalent = talentItem.system.isConflictTalent;
    specializationTalentItem.attributes = talentItem.system.attributes;
  }

  /**
   * Prepare and return details of the item for display in inventory or chat.
   * @param {object} [options]
   * @param {boolean} [options.ammo]  with the special ammo loaded in a weapon (integrations/special-ammo.js). Never for a
   *   roll's copy: the roll keeps its ammo beside it and lays it over by itself
   */
  async getItemDetails({ ammo = false } = {}) {
    // Must copy the LIVE prepared system, not foundry.utils.duplicate(this.system).
    // `duplicate` is JSON.parse(JSON.stringify(...)), and DataModel#toJSON() returns toObject(true)
    // -- the _source -- so every value prepareData() derives is replaced by whatever was last
    // written to the database: damage/crit/encumbrance/... `.adjusted` fall back to their stored
    // (usually base) numbers and range.label reverts to the schema default. That silently dropped
    // the governing characteristic and the "Skill Damage" modifier from the chat card, and only
    // looked correct for weapons whose sheet had been saved (the sheet binds
    // data.damage.adjusted, which persists the derived value into _source as a side effect).
    // preparedSystemCopy gives the same mutable plain copy the sheets already render from.
    const data = preparedSystemCopy(this);

    // Item type specific properties
    const props = [];
    const purchasedUpgrades = [];
    const specializations = [];
    const signatureAbilities = [];

    data.prettyDesc = await PopoutEditor.renderDiceImages(data.description, this.actor ?? this);

    if (["weapon", "armor", "armour", "shipweapon"].includes(this.type)) {
      // Only the qualities summary is wanted here, and it depends on nothing but these two lists.
      // This used to build the item sheet's entire render context (getData) for it - on every render
      // of every weapon chat card - which also rewrote the sheet's position as a side effect and
      // made the card fail to render whenever that sheet could not build its context.
      const lists = {};
      if (data.itemmodifier) lists.itemmodifier = data.itemmodifier;
      if (data.itemattachment) lists.itemattachment = data.itemattachment;
      data.doNotSubmit = this.sheet._getSummarizedQualities({ data: lists }).data.doNotSubmit;
      // the copy a roll keeps has no owner to ask, so attachments that do nothing for this one are left out of it
      if (data.itemattachment) data.itemattachment = workingAttachments(this, data.itemattachment);
      const record = ammo ? game.ffg?.SpecialAmmo?.forRoll(this) : null;
      if (record) {
        game.ffg.SpecialAmmo.applyToItemData({ type: this.type, flags: {}, system: data }, record);
        props.push(`${game.i18n.localize("SWFFG.SpecialAmmo.Label")}: ${foundry.utils.escapeHTML(record.name)}`);
      }
    }

    if (["talent"].includes(this.type) && data.longDesc) {
      data.description = data.longDesc;
    }

    // Replace the {ranks} placeholder in talent descriptions with the talent's rank count, so it
    // renders as a number (e.g. "suffer up to 2 Strain") instead of the literal "{ranks}". This
    // primarily covers standalone/owned talents (those not granted through a specialization tree).
    // Prefer the actor's aggregated rank for this talent - matching the number shown in the talent
    // list and covering a talent learned from more than one source - and fall back to the item's
    // own current rank. `prettyDesc` is already-rendered HTML, but {ranks} is a plain literal that
    // survives dice rendering untouched, so substituting there too keeps every consumer in sync.
    //
    // Also handles the suffixed form {ranks|word} (e.g. "{ranks|times}"), which renders the rank
    // number followed by the word after the pipe -> "4 times". The suffix is whatever text follows
    // the pipe, trimmed (so {ranks|times}, {ranks | times}, etc. all work).
    if (this.type === "talent") {
      const listEntry = this.actor?.talentList?.find((t) => (this.id && t.itemId === this.id) || t.name === this.name);
      const rankCount = Number.isFinite(Number(listEntry?.rank)) ? Number(listEntry.rank) : Number(this.system?.ranks?.current);
      if (Number.isFinite(rankCount)) {
        const ranksPattern = /\{\s*ranks\s*(?:\|([^}]*))?\}/gi;
        const substitute = (text) => String(text ?? "").replace(ranksPattern, (match, suffix) => {
          const word = (suffix ?? "").trim();
          return word ? `${rankCount} ${word}` : `${rankCount}`;
        });
        data.description = substitute(data.description);
        if (typeof data.prettyDesc === "string") {
          data.prettyDesc = substitute(data.prettyDesc);
        }
      }
    }

    if (WeaponAmmo.tracks(this)) {
      const ammo = WeaponAmmo.of(this);
      props.push(`${game.i18n.localize("SWFFG.Ammo")}: ${ammo.value}/${ammo.max}`);
    }

    if (this.type === "forcepower" || this.type === "signatureability") {
      //Display upgrades

      // Get learned upgrades
      const upgrades = Object.values(data.upgrades).filter((up) => up.islearned);

      const upgradeDescriptions = [];

      for (const up of upgrades) {
        let index = upgradeDescriptions.findIndex((obj) => {
          return obj.name === up.name;
        });

        if (index >= 0) {
          upgradeDescriptions[index].rank += 1;
        } else {
          upgradeDescriptions.push({
            name: up.name,
            description: await foundry.applications.ux.TextEditor.enrichHTML(normalizeOggDudeBreaks(up.description)),
            rank: 1,
          });
        }
      }

      for (const upd of upgradeDescriptions) {
        props.push(`<div class="ffg-sendtochat hover" onclick="">${upd.name} ${upd.rank}
          <div class="tooltip2">
            ${upd.description}
          </div>
        </div>`);
        purchasedUpgrades.push({
          name: upd.name,
          rank: upd.rank,
          description: upd.description,
        })
      }
    }
    // General equipment properties
    else if (this.type !== "talent") {
      if (data.hasOwnProperty("doNotSubmit")) {
        const modifiers = data.doNotSubmit.qualities;
        const qualities = [];
        for (const modifier of modifiers) {
          qualities.push(`
          <div class='item-pill-hover hover-tooltip' data-item-type="itemmodifier" data-item-embed-name="${ modifier.name }" data-item-embed-img="${ modifier.img }" data-desc="${ (await foundry.applications.ux.TextEditor.enrichHTML(modifier.description)).replaceAll('"', "'") }" data-item-ranks="${ modifier.totalRanks }" data-tooltip="Loading...">
            ${modifier.name} ${modifier.totalRanks === null || modifier.totalRanks === 0 ? "" : modifier.totalRanks}
          </div>
          `);
        }

        props.push(`<div>${game.i18n.localize("SWFFG.ItemDescriptors")}: <ul>${qualities.join("")}</ul></div>`);
      }

      // Weapons, armour and ship weapons derive `adjusted` in prepareData, so an attachment that takes
      // a stat down to 0 is a real 0 - it used to be read as "not set" and the card showed the base
      // value instead. Other types keep the old fallback: their `adjusted` is just whatever was stored.
      const derivesAdjusted = ["weapon", "armour", "shipweapon"].includes(this.type);
      const shown = (stat) => ((derivesAdjusted && Number.isFinite(stat?.adjusted)) || stat?.adjusted) ? stat.adjusted : stat?.value;
      if (data.hasOwnProperty("encumbrance")) {
        props.push(`${game.i18n.localize("SWFFG.Encumbrance")}: ${shown(data.encumbrance)}`);
      }
      if (data.hasOwnProperty("price")) {
        props.push(`${game.i18n.localize("SWFFG.ItemsPrice")}: ${shown(data.price)}`);
      }
      if (data.hasOwnProperty("rarity")) {
        props.push(`${game.i18n.localize("SWFFG.ItemsRarity")}: ${shown(data.rarity)} ${data.rarity.isrestricted ? "<span class='restricted'>" + game.i18n.localize("SWFFG.IsRestricted") + "</span>" : ""}`);
      }
      if (data.hasOwnProperty("talents")) {
        for (const talentKey of Object.keys(data.talents)) {
          const talent = data.talents[talentKey];
          if (talent?.islearned) {
            purchasedUpgrades.push({
              name: talent.name,
              rank: 0,
              description: talent.enrichedDescription,
            });
          }
        }
      }
      if (data.hasOwnProperty("specializations")) {
        for (const specializationKey of Object.keys(data.specializations)) {
          const specialization = data.specializations[specializationKey];
          const fullSpecialization = fromUuidSync(specialization.source);
          specializations.push({
            name: specialization.name,
            uuid: specialization.uuid,
            description: fullSpecialization?.system?.description,
            img: fullSpecialization?.img,
          });
        }
      }
      if (data.hasOwnProperty("signatureabilities")) {
        for (const SAKey of Object.keys(data.signatureabilities)) {
          const signatureAbility = data.signatureabilities[SAKey];
          const fullSignatureAbility = fromUuidSync(signatureAbility.source);
          signatureAbilities.push({
            name: signatureAbility.name,
            uuid: signatureAbility.uuid,
            description: fullSignatureAbility?.system?.description,
            img: fullSignatureAbility?.img,
          });
        }
      }
    }

    // Weapon properties
    if (this.type === "weapon") {
      if (data.hasOwnProperty("skill")) {
        const cleanedSkillName = data.skill.value.replace(/[\W_]+/g, "");
        const skillLabel = "SWFFG.SkillsName" + cleanedSkillName;
        // a skill of the world's own list has no string of its own
        const skillName = game.i18n.has(skillLabel) ? game.i18n.localize(skillLabel) : data.skill.value;
        props.push(`${game.i18n.localize("SWFFG.ItemWeaponSkill")}: ${skillName}`);
      }
    }

    // Talent properties
    if (data.hasOwnProperty("isForceTalent")) {
      if (data.isForceTalent) props.push(game.i18n.localize("SWFFG.ForceTalent"));
    }
    if (data.hasOwnProperty("ranks")) {
      if (data.ranks.ranked) props.push(game.i18n.localize("SWFFG.Ranked"));
    }

    // Filter properties and return
    data.properties = props.filter((p) => !!p);
    data.textProperties = purchasedUpgrades;
    data.specializations = specializations;
    data.signatureAbilities = signatureAbilities;
    return data;
  }
}
