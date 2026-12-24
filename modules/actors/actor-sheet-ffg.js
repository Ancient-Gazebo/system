/**
 * Extend the basic ActorSheet with some very simple modifications
 * @extends {ActorSheet}
 */
import { DEATH_TRACKER_SIZE, deathMarks } from "../helpers/death-tracker.js";
import PopoutEditor from "../popout-editor.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import { preparedSystemCopy } from "../datamodels/sheet-data.js";
import ActorOptions from "./actor-ffg-options.js";
import ImportHelpers from "../importer/import-helpers.js";
import ModifierHelpers from "../helpers/modifiers.js";
import ActorHelpers, {logDate, purchaseCost, xpLogEarn, xpLogSpend} from "../helpers/actor-helpers.js";
import TalentTree from "../helpers/talent-tree.js";
import ItemHelpers from "../helpers/item-helpers.js";
import StackHelpers from "../helpers/stack-helpers.js";
import SendCurrency from "../helpers/send-currency.js";
import EmbeddedItemHelpers from "../helpers/embeddeditem-helpers.js";
import EffectHelpers from "../helpers/effects.js";
import TalentOrganization from "../helpers/talent-organization.js";
import PcForms from "../helpers/pc-forms.js";
import GearOrganization from "../helpers/gear-organization.js";
import WeaponOrganization from "../helpers/weapon-organization.js";
import AbilityOrganization from "../helpers/ability-organization.js";
import ArmorOrganization from "../helpers/armor-organization.js";
import RollProfiles from "../helpers/roll-profiles.js";
import StrainRecovery from "../helpers/strain-recovery.js";
import Medicine from "../helpers/medicine.js";
import AttackModifiers from "../helpers/attack-modifiers.js";
import TalentCombat from "../helpers/talent-combat.js";
import {
  change_role,
  deregister_crew,
  build_crew_roll,
  updateRoles,
  handlePilotCheck,
  buildPilotRoll
} from "../helpers/crew.js";
import {DicePoolFFG} from "../dice/pool.js";
import {get_dice_pool} from "../helpers/dice-helpers.js";
import {
  getDestroyShipGroupUpdate,
  getDestroyShipUpdate,
  getKillMinionGroupUpdate,
  getKillMinionUpdate,
  isVehicleGroup,
} from "../helpers/minions.js";
import { FFGActorSheet } from "../apps/ffg-actor-sheet.js";
import ImprovisedDetonation, { talentTier } from "../apps/improvised-detonation.js";
import {itemPillHover} from "../swffg-main.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";

import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import { toggleSuppressed } from "../helpers/crit-automation.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import { rollSpeaker } from "../helpers/roll-speaker.js";
import AttackMinimum from "../helpers/attack-minimum.js";
import CreatureSize from "../helpers/creature-size.js";
import { skillKeyIn } from "../helpers/skill-keys.js";
import CareerPowers from "../helpers/career-powers.js";
import ForcePowers from "../helpers/force-powers.js";
import TalentCards from "../helpers/talent-cards.js";
import SignatureAbilities from "../helpers/signature-abilities.js";

export class ActorSheetFFG extends FFGActorSheet {
  constructor(...args) {
    super(...args);
    /**
     * Track the set of filters which are applied
     * @type {Set}
     */
    this._filters = {
      skills: new Set(),
    };
    // Clear an edit mode left behind by an earlier session. The Active Effect suspension it relies on
    // lives only in memory, so a flag that outlived a reload would show the edit inputs over
    // effect-applied values. This used to write both flags unconditionally from every client that
    // built the sheet: two document writes per actor per session, a permission error for a player
    // who can only observe the actor, and it switched off another user's edit session in progress.
    const config = this.object.flags?.starwarsffg?.config;
    const editor = config?.editModeActor;
    const stale = config?.enableEditMode && (!editor || editor === game.user.id || !game.users.get(editor)?.active);
    if (stale && this.object.isOwner && !this.object.pack) {
      this.object.update({
        "flags.starwarsffg.config.enableEditMode": false,
        "flags.starwarsffg.config.editModeActor": "",
      });
    }
  }

  pools = new Map();

  /** XP-log refund kinds for a purchased base item: the root of a tree, refunded as a whole. */
  static BASE_REFUND_KINDS = {
    forcepower: "forcepower-base",
    signatureability: "signatureability-base",
    specialization: "specialization-base",
  };

  static DEFAULT_OPTIONS = {
    // `v2` is required, not cosmetic: the stylesheets key actor-sheet layout
    // off `.starwarsffg.sheet.actor.v2`. The V2-styled variant was the
    // makeDefault sheet pre-migration, so the collapsed sheet keeps the class.
    // Submit flags / dragDrop / secrets / resizable are inherited from
    // FFGActorSheet; the per-type template comes from get template().
    classes: ["starwarsffg", "sheet", "actor", "v2"],
    position: { width: 710, height: 650 },
    tabs: [{ navSelector: ".sheet-tabs", contentSelector: ".sheet-body", initial: "characteristics" }],
    // `.sheet-body` belongs here alongside `.tab`: on character/minion sheets the CSS
    // makes the active `.tab` the scroller, but on vehicle/homestead sheets it is
    // `.sheet-body` instead. Both must be tracked so the scroll survives a re-render
    // (equipping an item, installing an attachment).
    scrollY: [".tableWithHeader", ".tab", ".sheet-body", ".skillsGrid", ".skillsTablesGrid"],
  };

  /** @override */
  get template() {
    const path = "systems/starwarsffg/templates/actors";
    return `${path}/ffg-${this.actor.type}-sheet.html`;
  }

  /** @override */
  setPosition(position = {}) {
    const result = super.setPosition(position);
    // Remember user-driven resizes so subsequent re-renders (drag-reorder, new tab, etc.)
    // don't resnap the sheet back to its default size. getData restores from these values.
    // Positive sizes only: a sheet positioned while the window has no size (a hidden or minimised
    // tab reports 0x0) is clamped to 0, and restoring that later is a TypeError (see ItemSheetFFG).
    if (this.rendered && this.position?.width > 0 && this.position?.height > 0) {
      this.sheetWidth = this.position.width;
      this.sheetHeight = this.position.height;
    }
    return result;
  }

  /**
   * Rules for items landing on an actor: one species and one career per character, no species or
   * career on minions, critical damage only on vehicles, critical injuries only on characters and
   * adversaries, no character-only item types on vehicles.
   *
   * Registered once per client at load (see the bottom of this file). It used to be registered from
   * the first editable actor sheet's activateListeners, and only if NO package had a preCreateItem
   * listener yet - so in a world where any module hooks preCreateItem first these rules never
   * applied at all, and before anyone opened a sheet they did not apply either. Two companion
   * preUpdateItem / preDeleteItem hooks registered the same way did nothing but copy that first
   * sheet's size, which setPosition now remembers by itself; they are gone.
   * @returns {boolean|void} false to block the create
   */
  static enforceActorItemRules(item, _createData, _options, _userId) {
    if (!item.isEmbedded || item.parent?.documentName !== "Actor") return;
    const actor = item.actor;
    // we only allow one species and one career, find any other species and remove them.
    if (item.type === "species" || item.type === "career") {
      if (["character", "nemesis", "rival"].includes(actor.type)) {
        const itemToDelete = actor.items.filter((i) => (i.type === item.type) && (i.id !== item.id));
        itemToDelete.forEach((i) => {
          actor.items.get(i.id).delete();
        });
      } else if (actor.type === "minion") {
        ui.notifications.warn(`Item type '${item.type}' cannot be added to 'minion' actor types.`);
        return false;
      }
    }

    // Critical Damage can only be added to "vehicle" actors and Critical Injury can only be added to "character" actors.
    if (item.type === "criticaldamage" && actor.type !== "vehicle") {
      ui.notifications.warn("Critical Damage can only be added to 'vehicle' actor types.");
      return false;
    }
    if (item.type === "criticalinjury" && !["character", "nemesis", "rival"].includes(actor.type)) {
      ui.notifications.warn("Critical Injuries can only be added to 'character' actor types.");
      return false;
    }

    // Prevent adding of character data type items to vehicles
    if (["career", "forcepower", "talent", "signatureability", "specialization", "species", "ability"].includes(item.type.toString()) && actor.type === "vehicle") {
      ui.notifications.warn(`Item type '${item.type}' cannot be added to 'vehicle' actor types.`);
      return false;
    }

    // Vehicle weapons and attachments belong on vehicles. A drop from the Items directory or a
    // compendium used to land them on a character anyway, where the sheet has no list to show them
    // in (so they could not be found to delete) while encumbrance still counted their weight. Only
    // the cross-actor transfer drag checked this. The Adversary Sheet does list them, so an actor
    // on that sheet keeps them.
    if (["shipweapon", "shipattachment"].includes(item.type) && !ActorSheetFFG.acceptsVehicleItems(actor)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.DragDrop.ShipWeaponVehicleOnly"));
      return false;
    }
  }

  /**
   * Whether vehicle weapons / attachments may sit on this actor: a vehicle, or an actor shown on a
   * sheet that lists them (`static listsVehicleItems`, the Adversary Sheet). Reads the sheet CLASS,
   * so no sheet is built for an actor nobody has opened.
   * @param {Actor} actor
   * @returns {boolean}
   */
  static acceptsVehicleItems(actor) {
    if (actor?.type === "vehicle") return true;
    const sheetClass = actor?._getSheetClass?.() ?? actor?._sheet?.constructor;
    return sheetClass?.listsVehicleItems === true;
  }

  /** @override */
  async _onDropItem(event, data) {
    if(!this.actor.verifyEditModeIsNotEnabled()) return false;

    if (data?.type === "Item") {
      // this is the stock implementation, except that we do not pass "true" to item.toObject
      if ( !this.actor.isOwner ) return false;
      const item = await Item.implementation.fromDropData(data);
      // do not Draw values from the underlying data source rather than transformed values - we want to use adjusted values
      const itemData = item.toObject(false);

      // Handle item sorting within the same Actor
      if ( this.actor.uuid === item.parent?.uuid ) return this._onSortItem(event, itemData);

      if (["character", "minion", "rival"].includes(this.actor.type) && itemData.type === "itemmodifier") {
        // an attachment may be carried loose: it does nothing until it is installed (ActiveEffectFFG#isSuppressed)
        ui.notifications.warn("You cannot add Item Modifiers directly to actors.");
        return false;
      }

      if (this.actor.type === "character" && itemData.type === "species") {
        // add starting XP from species
        const startingXP = parseInt(itemData.system?.startingXP);
        // Effective (sheet-visible) values, used for the XP-log entry.
        const effectiveAvailable = parseInt(this.actor.system?.experience?.available);
        const effectiveTotal = parseInt(this.actor.system?.experience?.total);
        // Grant against the BASE values (before the purchase active effects) so those deductions
        // are not double-counted (see the purchase flow below).
        const { available: baseAvailable, total: baseTotal } = ActorHelpers.baseExperience(this.actor);
        await this.actor.update(
          {
            system: {
              experience: {
                available: baseAvailable + startingXP,
                total: baseTotal + startingXP,
              }
            }
          }
        );
        await xpLogEarn(this.actor, startingXP, effectiveAvailable + startingXP, effectiveTotal + startingXP, game.i18n.format("SWFFG.GrantXPSpecies", {species: itemData.name}) );
      }

      if (this.actor.type === "character" && ["talent", "specialization", "signatureability", "forcepower"].includes(itemData.type)) {
        const cost = await this.calcPurchasePrice(itemData);
        // One of the character's career powers costs 5 XP less, in place of the Mentor discount.
        const careerPrice = itemData.type === "forcepower" ? CareerPowers.price(this.actor, itemData) : null;
        let freePick = null;
        // Nothing is added unless the purchase went through or Grant was pressed.
        let proceed = false;
        // Always ask the player to Purchase or Grant whenever the item has a cost. Previously this
        // was gated on `cost < availableXP`, which silently granted the item for free whenever the
        // character could not currently afford it (e.g. before a species had added starting XP).
        if (cost > 0) {
          // Shared purchase routine so the standard and mentor-discounted buttons don't duplicate
          // the XP-deduction/logging logic. `effectiveCost` is what actually gets charged.
          const performPurchase = async (effectiveCost, noteSuffix = "") => {
            if (!this.actor.verifyEditModeIsNotEnabled()) return;
            if (effectiveCost <= 0) return;
            // The value shown on the sheet is the EFFECTIVE available XP: the stored base minus the
            // "purchased-*" active effects created by skill/characteristic purchases. Use it for the
            // affordability check and the XP-log entry.
            const effectiveAvailableXP = this.actor.system.experience.available;
            if (effectiveCost > effectiveAvailableXP) {
              // Can't afford it: warn and leave XP untouched rather than going negative.
              ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
              return;
            }
            const totalXP = this.actor.system.experience.total;
            // Subtract the cost from the stored BASE available - NOT from the effective value read
            // above - otherwise the purchase effects' deductions are applied a second time on top of
            // a base already lowered by them, driving available XP hundreds below where it should be.
            const baseAvailableXP = ActorHelpers.baseExperience(this.actor).available;
            await this.object.update({
              system: {
                experience: {
                  available: baseAvailableXP - effectiveCost,
                }
              }
            });
            // For a base Force power or signature ability, record refund metadata so it can be
            // refunded from the XP log. The item id is not known yet (it is created after this
            // dialog), so match by name later.
            let refundMeta;
            if (itemData.type === "forcepower") {
              refundMeta = {kind: "forcepower-base", name: itemData.name};
            } else if (itemData.type === "signatureability") {
              refundMeta = {kind: "signatureability-base", name: itemData.name};
            } else if (itemData.type === "specialization") {
              refundMeta = {kind: "specialization-base", name: itemData.name};
            } else {
              refundMeta = undefined;
            }
            await xpLogSpend(
                this.actor, `${game.i18n.localize("SWFFG.DragDrop.XPLog")} ${itemData.type} ${itemData.name}${noteSuffix}`,
                effectiveCost,
                // Log the effective available after the purchase (base read above is suspended-effects).
                effectiveAvailableXP - effectiveCost,
                totalXP,
                undefined,
                refundMeta
            );
            proceed = true;
          };

          const buttons = [
            {
              action: "purchase",
              icon: "fas fa-hourglass",
              label: careerPrice?.discounted
                ? game.i18n.format("SWFFG.CareerPowers.PurchaseDiscounted", { cost: careerPrice.cost })
                : game.i18n.localize("SWFFG.DragDrop.PurchaseItem"),
              default: true,
              callback: async () => careerPrice?.discounted
                ? await performPurchase(careerPrice.cost, ` (${game.i18n.localize("SWFFG.CareerPowers.DiscountLog")})`)
                : await performPurchase(cost),
            },
          ];

          // An open Career Powers pick covers this power: take it with that.
          const pickSource = itemData.type === "forcepower" ? CareerPowers.openPickFor(this.actor, itemData.name) : null;
          if (pickSource) {
            buttons.push({
              action: "careerPick",
              icon: "fa-solid fa-gift",
              label: game.i18n.format("SWFFG.CareerPowers.TakeFree", { source: pickSource.name }),
              callback: () => { freePick = pickSource; proceed = true; },
            });
          }

          // Force and Destiny mentor rule: the basic form of a Force power can be learned for a
          // 5 XP discount (to a minimum cost of 5 XP) when the character has a mentor. Offer it as
          // an explicit choice; it only applies to the base power purchased here, not upgrades.
          if (itemData.type === "forcepower" && !careerPrice?.discounted) {
            const mentorCost = Math.max(cost - 5, 5);
            if (mentorCost < cost) {
              buttons.push({
                action: "mentor",
                icon: "fas fa-user-graduate",
                label: game.i18n.format("SWFFG.DragDrop.PurchaseItemMentor", { cost: mentorCost }),
                callback: async () => await performPurchase(mentorCost, ` (${game.i18n.localize("SWFFG.DragDrop.MentorDiscountLog")})`),
              });
            }
          }

          buttons.push({
            action: "grant",
            icon: "fas fa-recycle",
            label: game.i18n.localize("SWFFG.DragDrop.GrantItem"),
            callback: () => { proceed = true; },
          });

          // Awaited so the XP spend resolves before the item is created below
          // (V1 rendered without awaiting and relied on the callback landing later).
          // An item the character could not afford, or a dialog closed with its X, used to be added
          // for free: the outcome was never looked at.
          await DialogV2.wait({
            window: { title: game.i18n.localize("SWFFG.DragDrop.Title") },
            classes: ["dialog", "starwarsffg"],
            content: "",
            buttons,
            rejectClose: false,
          });

          if (!proceed) return false;
          if (freePick) {
            const created = await this._onDropItemCreate(itemData);
            if (created?.[0]) await CareerPowers.recordBasic(freePick, created[0]);
            return created;
          }
        }
      }

      if (Object.keys(itemData).includes("effects") && ["armour", "weapon"].includes(itemData.type)) {
        // make sure all non-inherent AEs are disabled on the item before the drag-and-drop
        for (const effect of itemData.effects) {
          if (effect.name !== "(inherent)") {
            effect.disabled = true;
          }
        }
      }

      // Create the owned item
      return this._onDropItemCreate(itemData);
    } else {
      return super._onDropItem(event, data);
    }
  }

  async calcPurchasePrice(itemData) {
    let cost = 0;
    if (itemData.type === "specialization") {
      // check if the specialization is in career
      const career = this.actor.items.find(i => i.type === "career");
      if (career) {
        const inCareerSpecializations = Object.values(career?.system?.specializations) || [];
        let inCareer = false;
        for (const careerSpecialization of inCareerSpecializations) {
          if (careerSpecialization.name === itemData.name) {
            inCareer = true;
            break;
          }
        }
        const specializationCount = (this.actor.items.filter(i => i.type === "specialization") || []).length;
        cost = (specializationCount + 1) * 10;
        return cost;
      } else {
        return -1;
      }
    } else if (itemData.type === "talent" && game.settings.get("starwarsffg", "dicetheme") === "genesys") {
      return itemData.system.tier * 5;
    } else if (itemData.type === "signatureability") {
      return itemData.system.base_cost;
    } else if (itemData.type === "forcepower") {
      return itemData.system.base_cost;
    }
    return -1;
  }

  /* -------------------------------------------- */

  /** @override */
  _activateCoreListeners(html) {
    // With the Active Effects tab hidden, forget it as the remembered tab before
    // Tabs binds. Otherwise a sheet left on it (e.g. the option was ticked while
    // viewing it) reopens onto a tab with no button, and _restoreInjectedTab
    // would re-select it even after a fallback.
    if (this.actor?.type === "character" && this.actor.flags?.starwarsffg?.config?.hideEffectsTab) {
      const cacheKey = this._activeTabCacheKey;
      if (cacheKey && this.constructor._activeTabCache.get(cacheKey) === "effects") {
        this.constructor._activeTabCache.delete(cacheKey);
      }
      if (this._sheetTab === "effects") this._sheetTab = null;
    }
    return super._activateCoreListeners(html);
  }

  async getData(options) {
    const data = await super.getData();
    // The sheet templates branch on `contains classType "V2"` to render the V2
    // layout (icon tab strip, refined panels, shown-by-default tabs). After the
    // V2-full collapse the real classes are `ActorSheetFFG`/`AdversarySheetFFG`
    // (no "V2" suffix), so carry the V2 marker explicitly - these ARE the V2
    // sheets. Without it the templates fall back to the retired V1 layout.
    data.classType = this.constructor.name.includes("V2") ? this.constructor.name : `${this.constructor.name}V2`;

    // Compatibility for Foundry 0.8.x with backwards compatibility (hopefully) for 0.7.x
    const actorData = this.actor.toObject(false);
    data.actor = actorData;
    // `toObject` only serializes schema fields, dropping derived data (skilltypes,
    // *OverThreshold, merged/localized skills, ...) once a DataModel is registered.
    // Source the mutable display copy from the live prepared system instead.
    data.data = preparedSystemCopy(this.actor);

    // Force Presence balance-point scale. Dark points fill from the left edge, light points from
    // the right edge, and the remainder stay neutral. Reads are guarded so actors created before
    // this field existed (no system.forcePresence) still render a full neutral scale.
    const fp = data.data.forcePresence || {};
    const fpMax = Number(fp.max) || 10;
    let fpDark = Math.max(0, Math.min(Number(fp.dark) || 0, fpMax));
    let fpLight = Math.max(0, Math.min(Number(fp.light) || 0, fpMax));
    if (fpDark + fpLight > fpMax) {
      fpLight = fpMax - fpDark;
    }
    data.forcePresence = {
      dark: fpDark,
      light: fpLight,
      max: fpMax,
      points: Array.from({ length: fpMax }, (_, i) => {
        if (i < fpDark) return "dark";
        if (i >= fpMax - fpLight) return "light";
        return "neutral";
      }),
    };

    // Gate the Force Presence scale, Tranquility, and Conflict boxes on the character having a
    // Maximum Force Rating of at least 1. We read forcePool.max (and the active-effect-adjusted
    // value) rather than the available pool, so the boxes persist even when every Force die is
    // committed (committing changes forcePool.value, not forcePool.max).
    const forcePool = data.data?.stats?.forcePool || {};
    const maxForceRating = Math.max(Number(forcePool.max) || 0, Number(forcePool.adjusted) || 0);
    data.hasForceRating = maxForceRating >= 1;
    data.talentList = this.actor.talentList;
    data.rollData = this.actor.getRollData.bind(this.actor);

    data.token = this.token;
    // Present items in their persisted "sort" order (falling back to name) so that
    // user-defined drag-and-drop ordering of the inventory is honored on the sheet.
    data.items = this.actor.items.contents
      .slice()
      .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));

    if (options?.action === "update" && this.object.compendium) {
      data.item = foundry.utils.mergeObject(data.actor, options.data);
    }

    data.dtypes = ["String", "Number", "Boolean"];
    for (let attr of Object.values(data.data.attributes)) {
      attr.isCheckbox = attr.dtype === "Boolean";
    }
    data.FFG = CONFIG.FFG;

    let autoSoakCalculation = true;

    if (typeof this.actor.flags?.starwarsffg?.config?.enableAutoSoakCalculation === "undefined") {
      autoSoakCalculation = game.settings.get("starwarsffg", "enableSoakCalc");
    } else {
      autoSoakCalculation = this.actor.flags?.starwarsffg?.config?.enableAutoSoakCalculation;
    }

    data.settings = {
      enableSoakCalculation: autoSoakCalculation,
      enableCriticalInjuries: this.actor.flags?.starwarsffg?.config?.enableCriticalInjuries,
    };

    // Establish sheet width and height using either saved persistent values or default values defined in swffg-config.js
    this.position.width = this.sheetWidth || CONFIG.FFG.sheets.defaultWidth[this.actor.type];
    this.position.height = this.sheetHeight || CONFIG.FFG.sheets.defaultHeight[this.actor.type];

    switch (this.actor.type) {
      case "character":
      case "nemesis":
      case "rival":
        if (data.limited) {
          this.position.height = 165;
        }
        // The talent list is built by Actor#_prepareCharacterData during prepareDerivedData, so it
        // is already current here and `data.talentList` (assigned above) points at those very
        // objects. The old "initial load" rebuild that used to run at this point re-added every
        // specialization's ranks on top of a list that already contained them AND mutated the
        // shared entries in place, so a ranked talent held both in a tree and as a dropped/species
        // talent item reported rank tree+item+tree (Surgeon 2+1+2 = 5) to the actor's talentList -
        // visible on the next render and to anything else reading actor.talentList (chat cards,
        // talent tooltips). Nothing else it did was unique, so it is gone.

        // Build display data for every configured currency denomination. Values over 999 get
        // grouping separators (matching the legacy credits box); the strip-back-to-integer happens
        // in ActorHelpers.updateActor on save. `name` maps data.* -> system.* via migrateDataToSystem.
        const currencyConfig = CONFIG.FFG?.currencies || {};
        data.currencies = Object.entries(currencyConfig).map(([key, cfg]) => {
          let value = Number(foundry.utils.getProperty(data.data, `currency.${key}`)) || 0;
          let display = value;
          if (value > 999) {
            display = value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
          }
          const labelKey = cfg.label || key;
          return {
            key,
            name: `data.currency.${key}`,
            label: game.i18n.has(labelKey) ? game.i18n.localize(labelKey) : labelKey,
            value: display,
            // the coin button (helpers/send-currency.js)
            send: this.actor.isOwner && !this.actor.pack,
          };
        });
        data.data.enrichedBio = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.biography, {secrets: !data.limited});
        data.data.general.enrichedNotes = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.general?.notes) || "";
        data.data.general.enrichedFeatures = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.general?.features) || "";
        data.deathTracker = ActorSheetFFG.deathTrackerMarks(this.actor).map((filled, index) => ({ index, number: index + 1, filled }));
        data.maxAttribute = game.settings.get("starwarsffg", "maxAttribute");
        data.obligationItems = {
          obligations: data.items.filter(i => i.system?.type === "obligation"),
          duties: data.items.filter(i => i.system?.type === "duty"),
          moralities: data.items.filter(i => i.system?.type === "morality"),
        };
        break;
      case "homestead":
        data.data.enrichedBio = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.biography, {secrets: !data.limited});
        break;
      case "vehicle":
        data.data.enrichedBio = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.biography);
        // add the crew to the items of the vehicle
        data.crew = [];
        // look up the flag data
        const crew = this.actor.getFlag('starwarsffg', 'crew');
        if (crew) {
          for (let i = 0; i < crew.length; i++) {
            try {
              // iterate over the crew members in the flag data
              const actor = game.actors.get(crew[i].actor_id);
              // pull the image from the actor to display it
              const img = actor?.img || 'icons/svg/mystery-man.svg';

              // add them to the items, so we can render them on the sheet
              let roll;
              if (actor) {
                if (crew[i].role !== "Pilot") {
                  roll = build_crew_roll(this.actor, crew[i].actor_id, crew[i].role);
                } else {
                  roll = (await buildPilotRoll(this.actor, crew[i].actor_id, 0)).renderPreview().innerHTML;
                }
              } else {
                deregister_crew(this.actor, crew[i].actor_id, crew[i].role);
              }
              if (!roll) {
                roll = 'N/A';
              }
              data.crew.push({
                'type': 'shipcrew',
                'id': crew[i].actor_id,
                'name': crew[i].actor_name,
                'role': crew[i].role,
                'img': img,
                'roll': roll,
                'link': crew[i]?.link,
              });
            } catch (e) {
              data.crew.push({
                'type': 'shipcrew',
                'id': crew[i].actor_id,
                'name': crew[i].actor_name,
                'role': crew[i].role,
                'img': '',
                'roll': '(broken role)',
                'link': '',
              });
            }
          }
        }
      default:
    }

    if (this.actor.type !== "vehicle" && this.actor.type !== "homestead") {
      // Filter out skills that are not custom (manually added) or part of the current system skill list
      Object.keys(data.data.skills)
      .filter(s => !data.data.skills[s].custom && !CONFIG.FFG.skills[s])
      .forEach(s => delete data.data.skills[s]);

      data.data.skilllist = this._createSkillColumns(data);
    }

    if (this.actor.flags?.starwarsffg?.xpLog) {
      data.xpLog = this.object.getFlag("starwarsffg", "xpLog") || [];
      // Base Force powers, signature abilities and specializations bought with the sheet's purchase
      // buttons (and drag-and-drop specializations) were logged without refund data, so their
      // entries showed no refund button. Recognise them by description while the item is still
      // owned; the display copy is changed, never the stored log.
      const dragDrop = game.i18n.localize("SWFFG.DragDrop.XPLog").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const basePurchase = new RegExp(`^(?:new|${dragDrop}) (forcepower|signatureability|specialization) (.+)$`);
      data.xpLog = data.xpLog.map((entry) => {
        if (entry?.action !== "purchased" || entry.refunded || entry.refund || entry.id !== undefined) return entry;
        const match = basePurchase.exec(entry.description ?? "");
        if (!match || !this.actor.items.some((i) => i.type === match[1] && i.name === match[2])) return entry;
        return { ...entry, refund: { kind: ActorSheetFFG.BASE_REFUND_KINDS[match[1]], name: match[2] } };
      });
    }

    data.careerPowerPicks = this.actor.isOwner ? CareerPowers.openPicks(this.actor) : [];

    data.actor.items = ActorSheetFFG.sortForActorSheet(data.actor.items);
    const editModeEnabled = this.object.getFlag("starwarsffg", "config.enableEditMode");
    const editModeActor = this.object.getFlag("starwarsffg", "config.editModeActor");
    data.disabled = !(editModeEnabled && editModeActor === game.user.id);

    data.modTypeSelected = "all"; // TODO: should this be something else?
    data.modifierTypes = CONFIG.FFG.allowableModifierTypes;
    data.modifierChoices = CONFIG.FFG.allowableModifierChoices;

    // Include active effects. `effects` is derived data attached in _prepareSharedData,
    // so it lives on the prepared system copy (data.data), not the toObject serialization.
    data.effects = (data.data.effects || []).map(EffectHelpers.transformEffects);

    // Build the (optional) manual talent organization into collapsible tabs
    data.talentOrg = TalentOrganization.buildGroups(this.actor, data.talentList);

    // Build the (optional) manual gear organization into collapsible tabs
    data.gearOrg = GearOrganization.buildGroups(this.actor, data.items.filter((i) => i.type === "gear"));

    // Attachments carried loose, listed under the gear (their effects are off until installed)
    data.looseAttachments = data.items.filter((i) => i.type === "itemattachment");

    // Same for the Combat tab's weapons list
    data.weaponOrg = WeaponOrganization.buildGroups(this.actor, data.items.filter((i) => i.type === "weapon"));

    // ...and its armour list
    data.armorOrg = ArmorOrganization.buildGroups(this.actor, data.items.filter((i) => i.type === "armour"));

    // Same for the Abilities list (Talents tab)
    data.abilityOrg = AbilityOrganization.buildGroups(this.actor, data.items.filter((i) => i.type === "ability"));

    // Languages known by the actor (chosen from the GM-configured master list). Stored as a flag.
    data.languages = this.actor.getFlag("starwarsffg", "languages") || [];

    // Only surface the weapon Quantity column when at least one weapon is actually a stack -
    // either explicitly flagged stackable (grenades, charges, etc.) or simply holding more than
    // one. This keeps the common single-weapon loadout uncluttered.
    data.showWeaponQuantity = data.items.some(
      (i) =>
        i.type === "weapon" &&
        (i.flags?.starwarsffg?.config?.enableQuantity === true || Number(i.system?.quantity?.value) > 1)
    );

    // The handshake ("give") control on inventory rows, switchable per actor from Sheet Options.
    // On unless explicitly turned off, so existing actors are unchanged. The same hand-over stays
    // reachable from the row's right-click menu either way.
    data.showTradeIcon = this.actor.flags?.starwarsffg?.config?.showTradeIcon !== false;

    // Same treatment for vehicle weapons (missiles, torpedoes, and other limited-count mounts).
    data.showShipWeaponQuantity = data.items.some(
      (i) =>
        i.type === "shipweapon" &&
        (i.flags?.starwarsffg?.config?.enableQuantity === true || Number(i.system?.quantity?.value) > 1)
    );

    // Damage tracks for the wounds/strain header blocks (ffg-vital-block.html;
    // hull trauma / system strain on vehicles): fill percentage plus a colour
    // that escalates green -> amber -> red as current approaches the threshold.
    data.vitalTracks = {};
    for (const stat of ["wounds", "strain", "hullTrauma", "systemStrain"]) {
      const s = data.data?.stats?.[stat];
      if (!s || s.max === undefined) continue;
      data.vitalTracks[stat] = ActorSheetFFG.computeVitalTrack(s.value, s.max);
    }
    // The wounds block's Medicine button (helpers/medicine.js), for a character who has the skill.
    data.showMedicine = Medicine.enabled && Medicine.canHeal(this.actor);

    // Force pool visibility for the Skills-tab Force chip — same unset-means-on
    // semantics as the header's force power pill row.
    const forcePoolFlag = this.actor.flags?.starwarsffg?.config?.enableForcePool;
    data.forcePoolEnabled = forcePoolFlag === undefined || forcePoolFlag === true;
    // the Force tab, drawn with a Force Rating of 1 or more (helpers/force-powers.js)
    data.forceTab = ForcePowers.sheetData(this, data.forcePoolEnabled);
    data.signatures = SignatureAbilities.sheetData(this);

    // Silhouette, and a ridden creature's speed and handling (helpers/creature-size.js)
    data.creature = CreatureSize.sheetData(this.actor);

    // Per-actor collapsed state of the identity header (species/career/spec/force pills).
    data.headerCollapsed = !!this.actor.getFlag("starwarsffg", "sheetHeaderCollapsed");

    return data;
  }

  /**
   * Sorts actor items by name so that they are presented in a constant order
   * @param items
   * @returns {*}
   */
  static sortForActorSheet(items) {
    return items.sort(function(a, b) {
       return a.name.localeCompare(b.name);
    });
  }

  /* -------------------------------------------- */

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);
    // convert jquery element to HTMLElement for usage with Foundry calls
    const htmlElement = html.get(0);
    // the ammo loaded in each weapon, under its name (integrations/special-ammo.js)
    SpecialAmmo.decorateActorSheet(this, htmlElement);
    ForcePowers.activateSheet(this, htmlElement);
    SignatureAbilities.activateSheet(this, htmlElement);

    // Tabs are bound by FFGDocumentSheet._activateCoreListeners using the
    // DEFAULT_OPTIONS.tabs config and the per-document _activeTabCache. Do not
    // re-bind here - a second Tabs controller on the same nav would race and
    // immediately activate the default tab, defeating the cache.

    // Wounds / strain / hull trauma / system strain: repaint the damage track
    // immediately and skip the full re-render.
    //
    // These are the most frequently edited fields on the sheet, and a full
    // render rebuilds everything getData produces (talent lists, dice pools,
    // inventory organisation, ...), which is heavy enough to feel laggy on every
    // keystroke-commit. The only thing on screen that derives from these values
    // is the track itself, so paint it here and submit with render:false.
    //
    // Minions are the exception: their alive count and every group-skill rank
    // are derived from wounds in prepareDerivedData, so they still need the
    // render to stay correct. Vehicle minion groups likewise derive their
    // destroyed / disabled / active ship counts from hull trauma and strain.
    html.find('input[name^="data.stats."]').on("change", async (event) => {
      const input = event.currentTarget;
      const name = input.getAttribute("name") || "";
      if (!/\.(value|max)$/.test(name)) return;
      event.stopPropagation();
      this._paintVitalTrack(input);
      await this._onSubmit(event, { render: this.actor?.type === "minion" || isVehicleGroup(this.actor) });
    });

    // Skill/characteristic edits drive values that are only rebuilt during
    // render: a minion's group-skill rank is derived in prepareDerivedData from
    // the group's quantity, and every skill and characteristic feeds the dice
    // pools shown on the sheet. These bind directly on the inputs and
    // stopPropagation so the form-level change handler does not submit a second
    // time for the same edit. `change` fires on commit (blur / click), so the
    // value is stored before the re-render.
    html.find("input.careerskill-toggle").on("change", async (event) => {
      event.stopPropagation();
      await this._onSubmit(event, { render: true });
    });

    html.find("input.careerskill-rank").on("change", async (event) => {
      event.stopPropagation();
      await this._onSubmit(event, { render: true });
    });

    html.find('input[name^="data.characteristics."][name$=".value"]').on("change", async (event) => {
      event.stopPropagation();
      await this._onSubmit(event, { render: true });
    });

    html.find(".alt-tab").click((ev) => {
      const item = $(ev.currentTarget);
      this._tabs[0].activate(item.data("tab"));
    });

    html.find(".popout-editor").on("mouseover", (event) => {
      $(event.currentTarget).find(".popout-editor-button").show();
    });
    html.find(".popout-editor").on("mouseout", (event) => {
      $(event.currentTarget).find(".popout-editor-button").hide();
    });
    html.find(".popout-editor .popout-editor-button").on("click", this._onPopoutEditor.bind(this));

    // Force Presence scale: left emblem adds a Dark Side Balance Point, right emblem adds a Light
    // Side Balance Point. Right-click removes one from the corresponding side. Bound via delegation
    // on the sheet root so the controls work reliably regardless of tab/render timing.
    //
    // These are the only handlers in the system bound to the sheet ROOT rather than to descendants
    // found under it. That distinction matters under ApplicationV2: the root <form> is reused across
    // re-renders (only its innerHTML is swapped), so descendant handlers die with the old nodes but
    // root-delegated ones ACCUMULATE -- one extra copy per render. A single click then ran this
    // handler once per accumulated render, and because the copies all resolve concurrently they each
    // saw "no alignment effect exists yet" and created one, stacking the threshold bonus; removing
    // it then fired N deletes of the same id, N-1 of which threw "ActiveEffect does not exist".
    // Namespacing lets us drop precisely our own previous bindings without disturbing handlers
    // attached to the same root by core or by modules.
    html.off(".ffgForcePresence");
    html.on("click.ffgForcePresence", ".force-presence-dark", this._onForcePresenceAdjust.bind(this, "dark", 1));
    html.on("click.ffgForcePresence", ".force-presence-light", this._onForcePresenceAdjust.bind(this, "light", 1));
    html.on("contextmenu.ffgForcePresence", ".force-presence-dark", this._onForcePresenceAdjust.bind(this, "dark", -1));
    html.on("contextmenu.ffgForcePresence", ".force-presence-light", this._onForcePresenceAdjust.bind(this, "light", -1));

    // Dice pool preview on every skill row. addSkillDicePool reads only the prepared skills and
    // characteristics, so hand it the actor's own prepared system. This used to call the sheet's full
    // getData() once PER ROW - some 35 complete context builds (enriched biography, talent and gear
    // organisation, crew rolls, ...) on every render of every actor sheet.
    const skillPoolData = { data: this.actor.system };
    html.find(".skill").each((_, elem) => {
      DiceHelpers.addSkillDicePool(skillPoolData, elem);
    });

    // Collapsible identity header (species/career/spec/force pills). Flip the
    // class live and swap the button label/icon for instant feedback, then
    // persist the per-actor flag WITHOUT a re-render (the class already
    // reflects the new state, so a re-render would only cause a flash).
    // Registered above the editable gate so viewers get a session-local toggle;
    // their flag write fails silently.
    html.find(".ffg2-hcollapse-btn").click(async (ev) => {
      ev.preventDefault();
      const form = $(ev.currentTarget).closest("form.character");
      if (!form.length) return;
      const collapsed = form.toggleClass("ffg2-hdr-collapsed").hasClass("ffg2-hdr-collapsed");
      const btn = $(ev.currentTarget);
      const label = game.i18n.localize(collapsed ? "SWFFG.HeaderExpand" : "SWFFG.HeaderCollapse");
      btn.attr("title", label);
      btn.find(".ffg2-hcollapse-label").text(label);
      btn.find("i").attr("class", collapsed ? "fas fa-caret-down" : "fas fa-caret-up");
      try {
        await this.actor.update({ "flags.starwarsffg.sheetHeaderCollapsed": collapsed }, { render: false });
      } catch (e) { /* non-owners keep the local toggle only */ }
    });

    // Everything below here is only needed if the sheet is editable
    if (!this.isEditable) return;

    let contextMenuOptions = [
      {
        label: game.i18n.localize("SWFFG.SkillChangeCharacteristicContextItem"),
        icon: '<i class="fas fa-wrench"></i>',
        onClick: (_event, li) => {
          this._onChangeSkillCharacteristic(li);
        },
      },
      {
        label: game.i18n.localize("SWFFG.SkillAddAsInitiative"),
        icon: '<i class="fas fa-cog"></i>',
        onClick: (_event, li) => {
          this._onInitiativeSkill(li);
        },
      },
      {
        label: game.i18n.localize("SWFFG.SkillRemoveContextItem"),
        icon: '<i class="fas fa-times"></i>',
        onClick: async (_event, li) => {
          await this._onRemoveSkill(li);
        },
      },
    ];

    if (this.actor.type === "character") {
      contextMenuOptions.push(
        {
          label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SkillRank.ContextMenuText"),
          icon: '<i class="fa-regular fa-circle-up"></i>',
          onClick: (_event, li) => {
            if(!this.actor.verifyEditModeIsNotEnabled()) return false;
            this._buySkillRank(li);
          },
        },
      );
    }

    const skillContextMenu = this._bindContextMenuOnce(
        htmlElement,
        ".skillsGrid .skill",
        contextMenuOptions,
      // fixed:true positions the menu relative to the viewport instead of injecting it
      // into the .skill target, so it is not clipped by the scrollable `.tab`/`.sheet-body`
      // (overflow:auto) container when a skill near the bottom of the sheet is right-clicked.
      // Because fixed menus are attached outside the sheet's DOM, neither the UI module's
      // styling nor the sheet's theme-light override reaches them and they fall back to the
      // bare (light) default. We tag this one menu with a marker class so the system
      // stylesheet can re-theme it. The tag is applied on the next animation frame because
      // onOpen can fire before the fixed menu element is injected into the DOM.
      {
        jQuery: false,
        fixed: true,
        onOpen: () => {
          requestAnimationFrame(() => {
            (skillContextMenu.element ?? document.getElementById("context-menu"))
              ?.classList.add("ffg-skill-context-menu");
          });
        },
      },
    );

    html.find(".skill-purchase").click(async (ev) => {
      const target = $(ev.currentTarget).parents().filter("[data-ability]");
      await this._buySkillRank(target);
    });

    html.find(".xp-adjustment").click(async (ev) => {
      await this._xpAdjustment(ev);
    });

    html.find(".xp-export").click(async (ev) => {
      await this._xpExport(ev);
    });

    html.find(".xp-import").click(async (ev) => {
      await this._xpImport(ev);
    });

    html.find(".minion-control").click(async (ev) => {
      await this._handleKillMinion(ev);
    });

    html.find(".vehicle-group-control").click(async (ev) => {
      await this._handleDestroyShip(ev);
    });

    this._bindContextMenuOnce(htmlElement, "div.skillsHeader", [
      {
        label: game.i18n.localize("SWFFG.SkillAddContextItem"),
        icon: '<i class="fas fa-plus-circle"></i>',
        onClick: (_event, li) => {
          this._onCreateSkill(li);
        },
      },
    ], {jQuery: false});

    html.find(".ffg-purchase").click(async (ev) => {
      await this._buyCore(ev)
    });

    html.find(".career-power-claim").click((ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      CareerPowers.claim(this.actor.items.get(ev.currentTarget.dataset.sourceId));
    });

    // Refund from the XP log. Bind the refund link itself (not the whole row) so clicking a
    // talent/Force-power entry that has no refund link can never fire with an undefined id.
    html.find("a.xp.refund").click(async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const el = $(ev.currentTarget);
      const aeId = el.data("id");
      const kind = el.data("refund-kind");
      if (aeId !== undefined && aeId !== null && aeId !== "") {
        // Active-effect-backed purchase (skills, characteristics).
        await this._refundPurchase(aeId, "purchase");
      } else if (kind === "tree") {
        await this._refundTreeFromLog(el.data("refund-item"), String(el.data("refund-node")), el.data("refund-type"));
      } else if (kind === "forcepower-base") {
        const name = el.data("refund-name");
        const item = this.actor.items.find((i) => i.type === "forcepower" && i.name === name);
        if (item) {
          await this._refundForcePower(item.id);
        } else {
          ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Refund.NoOwner"));
        }
      } else if (kind === "signatureability-base") {
        const name = el.data("refund-name");
        const item = this.actor.items.find((i) => i.type === "signatureability" && i.name === name);
        if (item) {
          await this._refundSignatureAbility(item.id);
        } else {
          ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Refund.NoOwner"));
        }
      } else if (kind === "specialization-base") {
        const name = el.data("refund-name");
        const item = this.actor.items.find((i) => i.type === "specialization" && i.name === name);
        if (item) {
          await this._refundSpecialization(item.id);
        } else {
          ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Refund.NoOwner"));
        }
      }
    });

    // Send Item Details to chat.

    const sendToChatContextItem = {
      label: game.i18n.localize("SWFFG.SendToChat"),
      icon: '<i class="far fa-comment"></i>',
      onClick: (_event, el) => {
        let itemId = el.getAttribute("data-item-id");
        this._itemDetailsToChat(itemId, el.getAttribute("data-item-name"), el.classList.contains("specialization-talent-item"));
      },
    };

    const rollForceToChatContextItem = {
      label: game.i18n.localize("SWFFG.SendForceRollToChat"),
      icon: '<i class="fas fa-dice-d20"></i>',
      onClick: async (_event, el) => {
        let itemId = el.getAttribute("data-item-id");
        let item = this.actor.items.get(itemId);
        if (!item) {
          item = game.items.get(itemId);
        }
        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
        const forcedice = this.actor.system.stats.forcePool.max - this.actor.system.stats.forcePool.value;
        if (forcedice > 0) {
          let sheet = await this.getData();
          const dicePool = new DicePoolFFG({
            force: forcedice,
          });
          DiceHelpers.displayRollDialog(sheet, dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${item.name}`, item.name, item);
        } else {
          ui.notifications.info(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
        }
      },
    };

    // Duplicate an inventory item (weapons, armour, gear only).
    const duplicateItemContextItem = {
      label: game.i18n.localize("SWFFG.DuplicateItem"),
      icon: '<i class="far fa-copy"></i>',
      visible: (el) => {
        const item = this.actor.items.get(el.getAttribute("data-item-id"));
        return !!item && ["weapon", "armour", "gear", "itemattachment"].includes(item.type) && this.actor.isOwner;
      },
      onClick: async (_event, el) => {
        if (!this.actor.verifyEditModeIsNotEnabled()) return;
        const item = this.actor.items.get(el.getAttribute("data-item-id"));
        if (!item) return;
        const itemData = item.toObject();
        delete itemData._id;
        itemData.name = game.i18n.format("DOCUMENT.CopyOf", { name: item.name });
        await this.actor.createEmbeddedDocuments("Item", [itemData]);
      },
    };

    // Give an item to another character. The same hand-over as the row's handshake button
    // (StackHelpers.promptTrade); it is offered here as well because the right-click menu is where
    // players look for "what can I do with this item".
    const giveItemContextItem = {
      label: game.i18n.localize("SWFFG.Stacks.GiveTo"),
      icon: '<i class="fas fa-handshake"></i>',
      visible: (el) => {
        const item = this.actor.items.get(el.getAttribute("data-item-id"));
        return !!item && StackHelpers.TRADEABLE_TYPES.includes(item.type) && this.actor.isOwner;
      },
      onClick: (_event, el) => StackHelpers.promptTrade(this.actor, el.getAttribute("data-item-id")),
    };

    // Open the explosive builder from any of the Improvised Detonation talents' rows.
    const improvisedDetonationContextItem = {
      label: game.i18n.localize("SWFFG.ImprovisedDetonation.MenuEntry"),
      icon: '<i class="fa-solid fa-bomb"></i>',
      visible: (el) => ImprovisedDetonation.enabled && this.actor.isOwner && !!talentTier(el.getAttribute("data-item-name")),
      onClick: () => ImprovisedDetonation.open(this.actor),
    };

    this._bindContextMenuOnce(htmlElement, "li.item", [sendToChatContextItem, TalentCards.contextItem(this.actor), improvisedDetonationContextItem, giveItemContextItem, duplicateItemContextItem], {jQuery: false});
    // drawn over the page: inside a power's card the menu would be cut off or covered by the next row
    this._bindContextMenuOnce(htmlElement, ".ffg-force-tab .ffg-force-head", [sendToChatContextItem, rollForceToChatContextItem], {jQuery: false, fixed: true});
    this._bindContextMenuOnce(htmlElement, ".ffg-signatures .ffg-force-head", [sendToChatContextItem, ...SignatureAbilities.contextItems(this.actor)], {jQuery: false, fixed: true});
    this._bindContextMenuOnce(htmlElement, ".ffg-force-upgrade", [{
      label: game.i18n.localize("SWFFG.SendToChat"),
      icon: '<i class="far fa-comment"></i>',
      onClick: (_event, el) => ForcePowers.sendToChat(this.actor, this.actor.items.get(el.dataset.itemId), el.dataset.upgradeKey),
    }], {jQuery: false, fixed: true});
    this._bindContextMenuOnce(htmlElement, "div.item", [sendToChatContextItem], {jQuery: false});

    if (["nemesis", "rival"].includes(this.actor.type)) {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: game.i18n.localize("SWFFG.EnableSoakCalc"),
        hint: game.i18n.localize("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableForcePool", {
        name: game.i18n.localize("SWFFG.EnableForcePool"),
        hint: game.i18n.localize("SWFFG.EnableForcePoolHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableStimpacks", {
        name: game.i18n.localize("SWFFG.EnableStimpacks"),
        hint: game.i18n.localize("SWFFG.EnableStimpacksHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableRepairPatches", {
        name: game.i18n.localize("SWFFG.EnableRepairPatches"),
        hint: game.i18n.localize("SWFFG.EnableRepairPatchesHint"),
        type: "Boolean",
        default: false,
      });
    }
    if (this.actor.type === "character") {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: game.i18n.localize("SWFFG.EnableSoakCalc"),
        hint: game.i18n.localize("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("medicalItemName", {
        name: game.i18n.localize("SWFFG.MedicalItemName"),
        hint: game.i18n.localize("SWFFG.MedicalItemNameHint"),
        type: "String",
        default: game.settings.get("starwarsffg", "medItemName"),
      });
      this.sheetoptions.register("enableStimpacks", {
        name: game.i18n.localize("SWFFG.EnableStimpacks"),
        hint: game.i18n.localize("SWFFG.EnableStimpacksHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableRepairPatches", {
        name: game.i18n.localize("SWFFG.EnableRepairPatches"),
        hint: game.i18n.localize("SWFFG.EnableRepairPatchesHint"),
        type: "Boolean",
        default: false,
      });
      this.sheetoptions.register("enableForcePool", {
        name: game.i18n.localize("SWFFG.EnableForcePool"),
        hint: game.i18n.localize("SWFFG.EnableForcePoolHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableStrainThreshold", {
        name: game.i18n.localize("SWFFG.EnableStrainThreshold"),
        hint: game.i18n.localize("SWFFG.EnableStrainThresholdHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("talentSorting", {
        name: game.i18n.localize("SWFFG.EnableSortTalentsByActivation"),
        hint: game.i18n.localize("SWFFG.EnableSortTalentsByActivationHint"),
        type: "Array",
        default: 0,
        options: [game.i18n.localize("SWFFG.UseGlobalSetting"), game.i18n.localize("SWFFG.OptionValueYes"), game.i18n.localize("SWFFG.OptionValueNo")],
      });
      // Only hides the tab button; the effects (and XP purchases, which are
      // Active Effects) are untouched.
      this.sheetoptions.register("hideEffectsTab", {
        name: game.i18n.localize("SWFFG.HideEffectsTab"),
        hint: game.i18n.localize("SWFFG.HideEffectsTabHint"),
        type: "Boolean",
        default: false,
      });
    }

    if (this.actor.type === "minion") {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: game.i18n.localize("SWFFG.EnableSoakCalc"),
        hint: game.i18n.localize("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableCriticalInjuries", {
        name: game.i18n.localize("SWFFG.EnableCriticalInjuries"),
        hint: game.i18n.localize("SWFFG.EnableCriticalInjuriesHint"),
        type: "Boolean",
        default: false,
      });
      this.sheetoptions.register("talentSorting", {
        name: game.i18n.localize("SWFFG.EnableSortTalentsByActivation"),
        hint: game.i18n.localize("SWFFG.EnableSortTalentsByActivationHint"),
        type: "Array",
        default: 0,
        options: [game.i18n.localize("SWFFG.UseGlobalSetting"), game.i18n.localize("SWFFG.OptionValueYes"), game.i18n.localize("SWFFG.OptionValueNo")],
      });
    }

    if (this.actor.type === "vehicle") {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableHyperdrive", {
        name: game.i18n.localize("SWFFG.EnableHyperdrive"),
        hint: game.i18n.localize("SWFFG.EnableHyperdriveHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableSensors", {
        name: game.i18n.localize("SWFFG.EnableSensors"),
        hint: game.i18n.localize("SWFFG.EnableSensorsHint"),
        type: "Boolean",
        default: true,
      });
    }

    // Every sheet whose inventory rows carry the give control.
    if (["character", "nemesis", "rival", "minion"].includes(this.actor.type)) {
      this.sheetoptions.register("showTradeIcon", {
        name: game.i18n.localize("SWFFG.ShowTradeIcon"),
        hint: game.i18n.localize("SWFFG.ShowTradeIconHint"),
        type: "Boolean",
        default: true,
      });
    }

    if (["character", "nemesis", "rival", "minion"].includes(this.actor.type)) {
      this.sheetoptions.register("enableMount", {
        name: game.i18n.localize("SWFFG.EnableMount"),
        hint: game.i18n.localize("SWFFG.EnableMountHint"),
        type: "Boolean",
        default: false,
      });
    }

    // Ion house rules (helpers/ion.js): program storage hardened for 5,000 glass, so Ion checks are
    // made with Computers (Sysops). Only flagged here; paying for it is up to the table.
    if (["character", "nemesis", "rival", "minion"].includes(this.actor.type) && game.settings.get("starwarsffg", "enableIonRules")) {
      this.sheetoptions.register("ionHardened", {
        name: game.i18n.localize("SWFFG.Ion.Options.Hardened.Name"),
        hint: game.i18n.localize("SWFFG.Ion.Options.Hardened.Hint"),
        type: "Boolean",
        default: false,
      });
    }

    if (this.actor.type !== "homestead") {
      this.sheetoptions.register("enableEditMode", {
        name: game.i18n.localize("SWFFG.EnableEditMode"),
        hint: game.i18n.localize("SWFFG.EnableEditModeHint"),
        type: "Boolean",
        default: false,
      });
    }

    // activate source and tag controls for actors
    html.find(".source-control").click(async (ev) => {
      await this._handleSourceControl(ev);
    });
    html.find(".tag-control").click(async (ev) => {
      await this._handleTagControl(ev);
    });

    // Stimpack / emergency-repair-patch box. Plus applies a use and heals (stimpacks decay
    // 5/4/3/2/1 -> 0; patches are a flat 3, no decay) and posts to chat. Minus only decrements
    // the counter -- it does not restore wounds or post to chat. The two counters
    // (system.stats.medical.uses vs .patchUses) are tracked independently so using one never
    // affects the other's escalation. The clicked box's kind is read from the
    // data-medical-kind attribute set in ffg-healingitem.html.
    html.find(".medical").click(async (ev) => {
      const kind = $(ev.currentTarget).closest("[data-medical-kind]").data("medicalKind") || "stim";
      const isPatch = kind === "patch";
      const usesPath = isPatch ? "system.stats.medical.patchUses" : "system.stats.medical.uses";
      const prevUses = foundry.utils.getProperty(this.object, usesPath) ?? 0;
      const currentWounds = this.object.system?.stats?.wounds?.value ?? 0;
      const stimName = this.object?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
      const label = isPatch ? game.i18n.localize("SWFFG.DefaultPatchItemName") : stimName;
      const isPlus = ev.currentTarget.className.includes("fa-plus-circle");

      let updateData = {};
      let msg_content;

      if (isPlus) {
        // Uses cap at 5. The fifth use still heals (stim 1, patch 3); the sixth and beyond
        // do nothing and heal nothing.
        if (prevUses >= 5) {
          return;
        }
        // Apply a use: heal escalating (stim) or flat 3 (patch).
        const newUses = prevUses + 1;
        const heal = isPatch ? 3 : Math.max(5 - prevUses, 0);
        const newWounds = Math.max(currentWounds - heal, 0);
        foundry.utils.setProperty(updateData, usesPath, newUses);
        foundry.utils.setProperty(updateData, "system.stats.wounds.value", newWounds);
        msg_content = `<i>${game.i18n.localize("SWFFG.MedicalItemUse")} ${label} #${newUses} (${heal})</i>`;
      } else {
        // Minus only decrements the counter: it does not restore wounds or post to chat.
        if (prevUses <= 0) {
          return;
        }
        foundry.utils.setProperty(updateData, usesPath, prevUses - 1);
        await this.object.update(updateData);
        return;
      }

      ChatMessage.create({
        speaker: { alias: this.object.name },
        content: msg_content,
      });

      await this.object.update(updateData);
      // Just To Take The Edge Off... (helpers/pc-forms.js)
      if (!isPatch) await PcForms.tookDrug(this.object);
    });

    html.find(".resetMedical").click(async (ev) => {
      const kind = $(ev.currentTarget).closest("[data-medical-kind]").data("medicalKind") || "stim";
      const usesPath = kind === "patch" ? "system.stats.medical.patchUses" : "system.stats.medical.uses";
      const stimName = this.object?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
      const label = kind === "patch" ? game.i18n.localize("SWFFG.DefaultPatchItemName") : stimName;

      // Rest: a full recover resets BOTH healing counters, clears strain, and heals wounds. How many
      // wounds is asked each time: 1, as the rules have it, or 1d4 + ranks in Resilience (house rule).
      const doRest = async () => {
        const actor = this.object;
        const resilienceKey = Object.keys(actor.system?.skills ?? {}).find((key) => key.toLowerCase().replace(/[^a-z]/g, "") === "resilience");
        const ranks = Math.max(0, Number(actor.system?.skills?.[resilienceKey]?.rank) || 0);
        const choice = await DialogV2.wait({
          window: { title: game.i18n.localize("SWFFG.RestWounds.Title"), icon: "fas fa-bed" },
          classes: ["dialog", "starwarsffg"],
          content: `<p>${game.i18n.format("SWFFG.RestWounds.Prompt", { name: foundry.utils.escapeHTML(actor.name) })}</p>`,
          buttons: [
            { action: "one", icon: "fas fa-bed", label: game.i18n.localize("SWFFG.RestWounds.One"), callback: () => "one" },
            { action: "roll", icon: "fas fa-dice-d20", label: game.i18n.format("SWFFG.RestWounds.Roll", { ranks }), default: true, callback: () => "roll" },
            { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel"), callback: () => null },
          ],
          rejectClose: false,
        });
        if (choice !== "one" && choice !== "roll") return;

        let healed = 1;
        let detail = game.i18n.localize("SWFFG.RestWounds.DetailOne");
        if (choice === "roll") {
          // rolled in the open, so the table sees the d4
          const roll = await new Roll(`1d4 + ${ranks}`).evaluate();
          healed = Math.max(0, Number(roll.total) || 0);
          detail = game.i18n.format("SWFFG.RestWounds.DetailRoll", { ranks });
          await roll.toMessage({ speaker: rollSpeaker(actor, this.token), flavor: game.i18n.format("SWFFG.RestWounds.Flavor", { ranks }) });
        }
        const before = Math.max(0, Number(actor.system.stats.wounds?.value) || 0);
        const after = Math.max(0, before - healed);
        let updateData = {};
        foundry.utils.setProperty(updateData, `system.stats.medical.uses`, 0);
        foundry.utils.setProperty(updateData, `system.stats.medical.patchUses`, 0);
        if (actor.system.stats.strain) foundry.utils.setProperty(updateData, `system.stats.strain.value`, 0);
        foundry.utils.setProperty(updateData, `system.stats.wounds.value`, after);
        await actor.update(updateData);
        ChatMessage.create({
          speaker: { alias: actor.name },
          content: `<i>${game.i18n.format("SWFFG.RestWounds.Result", { rests: game.i18n.localize("SWFFG.MedicalItemRest"), amount: before - after, from: before, to: after, detail })}</i>`,
        });
      };

      // Reset: clear only this box's counter (leaves wounds/strain untouched).
      const doReset = () => {
        let updateData = {};
        foundry.utils.setProperty(updateData, usesPath, 0);
        this.object.update(updateData);
        ChatMessage.create({
          speaker: { alias: this.object.name },
          content: `<i>${game.i18n.localize("SWFFG.MedicalItemResetStart")} ${label} ${game.i18n.localize("SWFFG.MedicalItemResetEnd")}</i>`,
        });
      };

      const action = game.settings.get("starwarsffg", "HealingItemAction");
      if (action === '0') {
          // prompt: ask the user whether to rest or reset
          DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.MedicalItemNameUseTitle") },
        classes: ["dialog", "starwarsffg"],
        buttons: [
          {
            action: "done",
            icon: "fas fa-hourglass",
            label: game.i18n.localize("SWFFG.MedicalItemNameUseRest"),
            default: true,
            // not awaited: this dialog closes, then Rest asks how many wounds to recover
            callback: () => { doRest(); return "rest"; },
          },
          {
            action: "cancel",
            icon: "fas fa-recycle",
            label: game.i18n.localize("SWFFG.MedicalItemNameUseReset"),
            callback: (event, button, dialog) => { return doReset(); },
          },
        ],
        rejectClose: false,
      });
      } else if (action === '1') {
        doRest();
      } else if (action === '2') {
        doReset();
      }
    });

    // Recover Strain (the strain block's header button): the end-of-encounter Cool / Discipline check.
    html.find(".ffg2-recover-strain").click((ev) => {
      ev.preventDefault();
      StrainRecovery.open(this.actor);
    });

    // Medicine (the wounds block's other header button): this character treats someone's wounds or
    // a Critical Injury.
    html.find(".ffg-send-currency-button").click((ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      SendCurrency.prompt(this.actor, ev.currentTarget.dataset.currency);
    });
    html.find(".ffg2-medicine").click((ev) => {
      ev.preventDefault();
      Medicine.open(this.actor);
    });

    // Wounds / strain steppers (the -/+ buttons on the header vital blocks).
    // Floored at 0 but NOT capped at the threshold — current wounds/strain may
    // exceed the threshold (that's the incapacitated state), so the only bound
    // is the lower one.
    html.find(".ffg2-step").click(async (ev) => {
      ev.preventDefault();
      const stat = ev.currentTarget.dataset.stat;
      const dir = Number(ev.currentTarget.dataset.dir) || 0;
      const s = this.actor?.system?.stats?.[stat];
      if (!s) return;
      const val = Math.max(0, (Number(s.value) || 0) + dir);
      // Mirror the typed-edit fast path: write the new value into the input and
      // repaint the track locally, then suppress the automatic re-render for
      // everything except minions (whose alive count and group-skill ranks are
      // derived from wounds). Without this every click rebuilt the whole sheet.
      const input = ev.currentTarget
        .closest(".ffg2-vital-body")
        ?.querySelector(`[name="data.stats.${stat}.value"]`);
      const needsRender = this.actor?.type === "minion" || isVehicleGroup(this.actor);
      if (input && !needsRender) {
        input.value = String(val);
        this._paintVitalTrack(input);
      }
      await this.actor.update({ [`system.stats.${stat}.value`]: val }, { render: needsRender });
    });

    // Death Tracker dots (Bio tab on characters, General tab on nemeses). Each dot is independent:
    // a click fills an empty one and clears a filled one. The dot is painted straight away and the
    // update re-renders as usual, so any other open copy of the sheet follows.
    html.find(".ffg2-death-dot").on("click keydown", async (ev) => {
      if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      const marks = ActorSheetFFG.deathTrackerMarks(this.actor);
      const index = Number(ev.currentTarget.dataset.index);
      if (!(index >= 0 && index < marks.length)) return;
      marks[index] = !marks[index];
      ev.currentTarget.classList.toggle("filled", marks[index]);
      ev.currentTarget.setAttribute("aria-pressed", String(marks[index]));
      await this.actor.setFlag("starwarsffg", "deathTracker", marks);
    });

    // Force chip steppers: adjust the committed Force dice (forcePool.value),
    // clamped to [0, forcePool.max]. data-path/data-max keep the handler generic.
    html.find(".ffg2-ratio-step").click(async (ev) => {
      ev.preventDefault();
      const dir = Number(ev.currentTarget.dataset.dir) || 0;
      const path = ev.currentTarget.dataset.path;
      if (!path) return;
      const max = Number(ev.currentTarget.dataset.max);
      const cur = Number(foundry.utils.getProperty(this.actor, path)) || 0;
      let val = Math.max(0, cur + dir);
      if (Number.isFinite(max)) val = Math.min(max, val);
      if (val === cur) return;
      await this.actor.update({ [path]: val });
    });

    // Clicking the Force chip label rolls the actor's available (uncommitted)
    // Force dice — the same pool a Force power roll uses, with nothing else in it.
    html.find(".ffg2-force-roll").click(async (ev) => {
      ev.preventDefault();
      const pool = this.actor.system?.stats?.forcePool || {};
      const forcedice = (Number(pool.max) || 0) - (Number(pool.value) || 0);
      if (forcedice > 0) {
        const sheet = await this.getData();
        const dicePool = new DicePoolFFG({ force: forcedice });
        const label = game.i18n.localize("SWFFG.Force");
        await DiceHelpers.displayRollDialog(sheet, dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${label}`, label);
      } else {
        ui.notifications.info(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
      }
    });

    // Toggle item equipped (worn / in hand). Equipping implies carrying, so both keys are written
    // in ONE update: the invariant "equipped => carried" must never be observable as half-applied,
    // or _onUpdate resolves the effect state against a combination that cannot exist.
    html.find(".items .item a.toggle-equipped").click((ev) => {
      // the row itself opens the item's details on click; this control has its own job
      ev.stopPropagation();
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget);
      const item = this.actor.items.get(li.data("itemId"));
      if (item) {
        const equipped = !item.system.equippable.equipped;
        const update = { "system.equippable.equipped": equipped };
        // Picking something up off the floor and putting it on is one action at the table; make it
        // one click here too rather than rejecting the equip of an item flagged as left behind.
        if (equipped) update["system.equippable.carried"] = true;
        item.update(update);
      }
    });

    // Toggle whether the item is carried at all. This is the "did you actually bring it" axis,
    // separate from equipped: gear left at home, in a speeder, or stashed on a ship stops counting
    // toward encumbrance without having to be deleted off the sheet. Setting an item down also
    // unequips it (see the invariant above), which suspends its Active Effects through the normal
    // equip path in ItemFFG._onUpdate.
    html.find(".items .item a.toggle-carried").click((ev) => {
      ev.stopPropagation();
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget);
      const item = this.actor.items.get(li.data("itemId"));
      if (item) {
        const carried = item.system.equippable.carried === false;
        const update = { "system.equippable.carried": carried };
        if (!carried) update["system.equippable.equipped"] = false;
        item.update(update);
      }
    });

    // Toggle an ability on / off. Abilities have no equip slot, so this is their equivalent of
    // equipping: switching one off suspends its Active Effects (see ItemHelpers.syncAEStatus), so
    // its modifiers stop applying without the ability having to be deleted and re-added.
    html.find("a.toggle-ability-active").click(async (ev) => {
      ev.preventDefault();
      // the row itself opens the ability's details on click; this control has its own job
      ev.stopPropagation();
      if (!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const item = this.actor.items.get($(ev.currentTarget).data("itemId"));
      if (item) {
        await item.update({ "system.active": !item.system?.active });
      }
    });

    // Toggle item details
    html.find(".items .item, .header-description-block .item, .injuries .item").click(async (ev) => {
      // A click on one of the row's control icons (roll, edit, refund, delete, split, give, ...)
      // must not ALSO toggle/open the row -- each control has its own handler. The class tests
      // below only ever matched the <i> glyph itself, so a click that landed on the padding of the
      // surrounding <a class="item-control"> fell straight through to this handler as well: rolling
      // a force power opened the roll dialog AND rendered the power's tree. Every .item-control in
      // the templates owns a handler, so skip the whole subtree rather than sniffing the target.
      if ($(ev.target).closest(".item-control").length) return;
      // a power card (signature abilities sit in this tab's list) folds open; its pencil opens the item
      if ($(ev.target).closest(".ffg-force-power").length) return;
      if (!$(ev.target).hasClass("fa-trash") && !$(ev.target).hasClass("fas") && !$(ev.target).hasClass("rollable")) {
        const li = $(ev.currentTarget);
        if (ev?.originalEvent?.target && !$(ev?.originalEvent?.target).hasClass("item-pill")) {
          let itemId = li.data("itemId");
          let item = this.actor.items.get(itemId);

          if (!item && li.hasClass("specialization-talent-item")) {
            // A talent granted by a specialization: show the tree box this row was built from, not
            // whatever its itemId happens to resolve to (see _resolveTalentRow).
            const talentRow = this._resolveTalentRow(itemId, li.attr("data-item-name"));
            if (talentRow.talentData) {
              return this._talentDisplayDetails(talentRow.talentData, ev);
            }
            item = talentRow.item;
          }
          if (!item) {
            item = game.items.get(itemId);
          }
          if (!item) {
            // Talents granted by a specialization have no standalone Item document on the actor or
            // in the world, so resolve them from the actor's already-prepared talentList and render
            // the details inline. This avoids the findCompendiumEntityById/ByName scan below - which
            // loads a document from every item pack - and previously made expanding (and re-
            // collapsing) such a talent take seconds each on installs with many compendiums.
            const talentData = this.actor?.talentList?.find((t) => t.itemId === itemId);
            if (talentData) {
              return this._talentDisplayDetails(talentData, ev);
            }
          }
          if (!item) {
            item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
            if (!item) {
              const talentItemData = this.actor?.talentList?.find(talent => talent.itemId === itemId);
              if (talentItemData) {
                item = await ImportHelpers.findCompendiumEntityByName("Item", talentItemData.name);
              }
            }
          }
          if (item?.sheet) {
            if (item?.type == "species" || item?.type == "career" || item?.type == "specialization" || item?.type == "forcepower" || item?.type == "signatureability") item.sheet.render(true);
            else this._itemDisplayDetails(item, ev);
          }
        }
        if (ev?.originalEvent?.target && $(ev?.originalEvent?.target).hasClass("item-pill")) {
          ev.preventDefault();
          ev.stopPropagation();
          const li = $(ev.originalEvent.target);
          const itemType = li.attr("data-item-embed-type");
          let itemData = {};
          const newEmbed = li.attr("data-item-embed");

          if (newEmbed === "true" && itemType === "itemmodifier") {
            itemData = {
              img: li.attr('data-item-embed-img'),
              name: li.attr('data-item-embed-name'),
              type: li.attr('data-item-embed-type'),
              system: {
                description: unescape(li.attr('data-item-embed-description')),
                attributes: JSON.parse(li.attr('data-item-embed-modifiers')),
                rank: li.attr('data-item-embed-rank'),
                rank_current: li.attr('data-item-embed-rank'),
              },
              ownership: {
                default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
              }
            };
            const tempItem = await new Item(itemData, { temporary: true });
            tempItem.sheet.render(true);
          } else {
            CONFIG.logger.debug(`Unknown item type: ${itemType}, or lacking new embed system`);
            let itemId = li[0].dataset.itemId;
            let modifierType = li[0].dataset.modifierType;
            let modifierId = li[0].dataset.modifierId;

            await EmbeddedItemHelpers.displayOwnedItemItemModifiersAsJournal(itemId, modifierType, modifierId, this.actor.id, this.actor.compendium);
          }
        };
      }
    });

    // Add Inventory Item
    html.find(".item-add").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      // The type is the second class on the control ("item-add weapon"), and it is also the type
      // the blank document is created as. The label used to come from a switch that listed four
      // types and fell through to "Gear" for everything else, so a new homestead upgrade arrived
      // named "Gear"; TYPES.Item.<type> is defined for every item type, so read it directly and
      // only fall back when a control carries a type the system does not know.
      const itemType = ev.currentTarget.classList[1];
      if (!itemType) return;
      const label = game.i18n.localize(`TYPES.Item.${itemType}`);

      let itemdata = {
        name: label === `TYPES.Item.${itemType}` ? game.i18n.localize("TYPES.Item.gear") : label,
        type: itemType
      };

      await this.actor.createEmbeddedDocuments("Item", [itemdata]);
    });

    // Delete Inventory Item
    html.find(".item-delete").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget).parents(".item");
      const item = this.actor.items.get(li.data("itemId"));
      if (!item) return;

      // Optional confirmation so an accidental click doesn't instantly destroy an inventory item.
      if (game.settings.get("starwarsffg", "confirmItemDelete")) {
        const confirmed = await DialogV2.confirm({
          window: { title: game.i18n.localize("SWFFG.DeleteItem.Title") },
          content: `<p>${game.i18n.format("SWFFG.DeleteItem.Content", { name: Handlebars.escapeExpression(item.name) })}</p>`,
          no: { default: true },
          classes: ["dialog", "starwarsffg"],
      rejectClose: false,
    });
        if (!confirmed) return;
      }

      await item.delete();
      li.slideUp(200, () => this.render(false));
    });

    // Switch a critical injury's penalties off or back on, for the talents and powers that let a
    // character ignore critical injuries for a while (helpers/crit-automation.js).
    html.find(".crit-suppress").click(async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      const item = this.actor.items.get(li.data("itemId"));
      if (item) await toggleSuppressed(item);
    });

    // Edit Inventory Item
    html.find(".item-edit").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);

        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
      }
      if (item?.sheet) {
        item.sheet.render(true);
      }
    });

    // Roll Force Power
    html.find(".item-fp").click(async (ev) => {
      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);
      }
      if (!item) {
        item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
      }
      const forcedice = this.actor.system.stats.forcePool.max - this.actor.system.stats.forcePool.value;
      if (forcedice > 0) {
        let sheet = await this.getData();
        const dicePool = new DicePoolFFG({
          force: forcedice,
        });
        DiceHelpers.displayRollDialog(sheet, dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${item.name}`, item.name, item);
      } else {
        ui.notifications.info(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
      }
    });

    // Refund a base Force power (the power item itself), refunding the XP paid and removing it.
    html.find(".item-refund-fp").click(async (ev) => {
      if (!this.actor.verifyEditModeIsNotEnabled()) return;
      const li = $(ev.currentTarget).parents(".item");
      await this._refundForcePower(li.data("itemId"));
    });

    // Refund a base signature ability (the item itself), refunding the XP paid and removing it.
    html.find(".item-refund-sa").click(async (ev) => {
      if (!this.actor.verifyEditModeIsNotEnabled()) return;
      const li = $(ev.currentTarget).parents(".item");
      await this._refundSignatureAbility(li.data("itemId"));
    });

    // Delete Crew
    html.find(".crew-delete").click(async (ev) => {
      const crew_member_id = $(ev.currentTarget).parents(".item").data("actor-id");
      const crew_role = $(ev.currentTarget).parents(".item").data("role-name");
      const actor = this.actor;

      deregister_crew(actor, crew_member_id, crew_role);
    });

    // Edit Crew
    html.find(".crew-edit").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }
      const crew_member_id = $(ev.currentTarget).parents(".item").data("actor-id");
      const crew_member = game.actors.get(crew_member_id);
      const registeredRoles = game.settings.get('starwarsffg', 'arrayCrewRoles');
      const actor = this.actor;
      const vehicleRoles = actor.getFlag('starwarsffg', 'crew');

      const crewMemberRoles = vehicleRoles.filter(role => role.actor_id === crew_member_id);
      const rolesInUse = crewMemberRoles.map(role => role.role);

      const content = await foundry.applications.handlebars.renderTemplate(
        "systems/starwarsffg/templates/dialogs/ffg-crew-change.html",
        {
          actor: crew_member,
          roles: registeredRoles,
          rolesInUse: rolesInUse,
        }
      );

      DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Crew.Title") },
        content: content,
        buttons: [
          {
            action: "confirm",
            label: game.i18n.localize("SWFFG.Crew.Role.Update"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const html = $(dialog.element);
                if(!this.actor.verifyEditModeIsNotEnabled()) {
                  return;
                }
                const newRoles = html.find('[name="select-many-things"]').val();
                await updateRoles(actor, crew_member_id, newRoles);
              },
          },
        ],
        rejectClose: false,
      });
    });

    // === Talent organization: manual sort + custom collapsible tabs ===
    html.find(".talent-org-toggle").on("click", async (ev) => {
      ev.preventDefault();
      await TalentOrganization.setEnabled(this.actor, !TalentOrganization.isEnabled(this.actor));
    });

    html.find(".talent-org-add-tab").on("click", async (ev) => {
      ev.preventDefault();
      await TalentOrganization.addTab(this.actor);
    });

    html.find(".talent-tab-collapse").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const tabId = $(ev.currentTarget).closest(".talent-tab-header").data("tabId");
      if (!tabId) return;
      await TalentOrganization.toggleCollapse(this.actor, tabId);
    });

    html.find(".talent-tab-delete").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const tabId = $(ev.currentTarget).data("tabId");
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("SWFFG.TalentOrganization.DeleteTabConfirmTitle") },
        content: `<p>${game.i18n.localize("SWFFG.TalentOrganization.DeleteTabConfirm")}</p>`,
        no: { default: true },
      rejectClose: false,
    });
      if (!confirmed) return;
      await TalentOrganization.deleteTab(this.actor, tabId);
    });

    html.find(".talent-tab-name-input")
      .on("click", (ev) => ev.stopPropagation())
      .on("change", async (ev) => {
        const tabId = $(ev.currentTarget).data("tabId");
        await TalentOrganization.renameTab(this.actor, tabId, ev.currentTarget.value);
      });

    html.find(".talent-org-item").on("dragstart", (ev) => {
      ev.originalEvent.dataTransfer.effectAllowed = "move";
      ev.originalEvent.dataTransfer.setData("text/plain", JSON.stringify({ ffgTalentOrg: true, talentKey: ev.currentTarget.dataset.talentKey }));
      $(ev.currentTarget).addClass("dragging");
    });
    html.find(".talent-org-item").on("dragend", (ev) => $(ev.currentTarget).removeClass("dragging"));

    // dragging a tab (by its handle) reorders tabs
    html.find(".talent-tab-drag-handle").on("dragstart", (ev) => {
      ev.stopPropagation();
      ev.originalEvent.dataTransfer.effectAllowed = "move";
      ev.originalEvent.dataTransfer.setData("text/plain", JSON.stringify({ ffgTabOrg: true, tabId: ev.currentTarget.dataset.tabId }));
    });

    const talentDropTargets = ".talent-org-list, .talent-org-item, .talent-tab-header, .talent-org-dropzone";
    html.find(talentDropTargets).on("dragover", (ev) => {
      ev.preventDefault();
      ev.originalEvent.dataTransfer.dropEffect = "move";
    });
    html.find(talentDropTargets).on("drop", async (ev) => {
      let data;
      try {
        data = JSON.parse(ev.originalEvent.dataTransfer.getData("text/plain"));
      } catch (err) {
        return;
      }

      // Only intercept our own internal reorder drags (a talent row moved between tabs, or a tab
      // header reordered). Any other drop - e.g. a talent dragged onto the sheet from a compendium
      // or the items sidebar - must fall through to the sheet's native item-drop handler so the
      // item actually gets added. We therefore must NOT preventDefault/stopPropagation for foreign
      // drops; doing so unconditionally previously swallowed the event and blocked adding talents
      // whenever the talent list was in tabs mode.
      if (!data?.ffgTalentOrg && !data?.ffgTabOrg) return;

      ev.preventDefault();
      ev.stopPropagation();

      const targetEl = ev.currentTarget;
      const targetTabId = targetEl.dataset.tabId;
      if (!targetTabId) return;

      // reordering a tab: only meaningful when dropped onto a tab header
      if (data?.ffgTabOrg && data.tabId) {
        if (!targetEl.classList.contains("talent-tab-header")) return;
        if (data.tabId === targetTabId) return;
        await TalentOrganization.moveTab(this.actor, data.tabId, targetTabId);
        return;
      }

      if (!data?.ffgTalentOrg || !data.talentKey) return;

      // when dropped on a row, place before/after based on vertical position
      let beforeKey = null;
      if (targetEl.classList.contains("talent-org-item")) {
        const rect = targetEl.getBoundingClientRect();
        const after = (ev.originalEvent.clientY - rect.top) > (rect.height / 2);
        if (!after) {
          beforeKey = targetEl.dataset.talentKey;
        } else {
          const next = targetEl.nextElementSibling;
          if (next && next.classList.contains("talent-org-item")) beforeKey = next.dataset.talentKey;
        }
      }
      await TalentOrganization.moveTalent(this.actor, this.actor.talentList, data.talentKey, targetTabId, beforeKey);
    });

    // === Gear/Weapon/Armour/Ability organization: manual sort + custom collapsible tabs ===
    // The Gear list (Gear tab), the Weapons and Armour lists (Combat tab) and the Abilities list
    // share one set of listeners and DOM classes (.gear-org-* / .gear-tab-*); each element carries
    // data-org-type ("gear" default, "weapon", "armour" or "ability") which resolves the helper
    // class and item list to operate on.
    const ORG_TYPES = {
      gear: { Org: GearOrganization, itemType: "gear" },
      weapon: { Org: WeaponOrganization, itemType: "weapon" },
      armour: { Org: ArmorOrganization, itemType: "armour" },
      ability: { Org: AbilityOrganization, itemType: "ability" },
    };
    // Current item list, ordered the same way getData() presents items, used when re-sorting.
    const getOrgList = (itemType) => this.actor.items.contents
      .filter((i) => i.type === itemType)
      .slice()
      .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
    // Resolve the org config from an element (falling back to the nearest tagged ancestor).
    const orgOf = (el) => ORG_TYPES[el.dataset.orgType || el.closest("[data-org-type]")?.dataset.orgType || "gear"];

    html.find(".gear-org-toggle").on("click", async (ev) => {
      ev.preventDefault();
      const { Org } = orgOf(ev.currentTarget);
      await Org.setEnabled(this.actor, !Org.isEnabled(this.actor));
    });

    html.find(".gear-org-add-tab").on("click", async (ev) => {
      ev.preventDefault();
      await orgOf(ev.currentTarget).Org.addTab(this.actor);
    });

    html.find(".gear-tab-collapse").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const header = $(ev.currentTarget).closest(".gear-tab-header");
      const tabId = header.data("tabId");
      if (!tabId) return;
      await orgOf(header[0]).Org.toggleCollapse(this.actor, tabId);
    });

    html.find(".gear-tab-delete").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const tabId = $(ev.currentTarget).data("tabId");
      const { Org } = orgOf(ev.currentTarget);
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize(`${Org.LOC}.DeleteTabConfirmTitle`) },
        content: `<p>${game.i18n.localize(`${Org.LOC}.DeleteTabConfirm`)}</p>`,
        no: { default: true },
      rejectClose: false,
    });
      if (!confirmed) return;
      await Org.deleteTab(this.actor, tabId);
    });

    html.find(".gear-tab-name-input")
      .on("click", (ev) => ev.stopPropagation())
      .on("change", async (ev) => {
        const tabId = $(ev.currentTarget).data("tabId");
        await orgOf(ev.currentTarget).Org.renameTab(this.actor, tabId, ev.currentTarget.value);
      });

    html.find(".gear-org-item").on("dragstart", (ev) => {
      ev.stopPropagation();
      // "all", not "move": a drop target that asks for "copy" never gets the drop of a move-only drag.
      ev.originalEvent.dataTransfer.effectAllowed = "all";
      // Tabs-mode rows live in .gear-org-list, so the sheet's DragDrop handler
      // (dragSelector ".items-list .item") never fires for them. Carry the same item
      // drag data as the flat list alongside the reorder fields, so a tabs mode drag
      // works on every other drop target too. The internal gear-org drop handler keys
      // off ffgGearOrg and ignores the extra fields.
      const item = this.actor.items.get(ev.currentTarget.dataset.itemId);
      const dragData = {
        ffgGearOrg: true,
        gearKey: ev.currentTarget.dataset.gearKey,
        orgType: ev.currentTarget.dataset.orgType || "gear",
      };
      if (item) Object.assign(dragData, this._transferDragData(item));
      ev.originalEvent.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      $(ev.currentTarget).addClass("dragging");
    });
    html.find(".gear-org-item").on("dragend", (ev) => $(ev.currentTarget).removeClass("dragging"));

    // dragging a tab (by its handle) reorders tabs
    html.find(".gear-tab-drag-handle").on("dragstart", (ev) => {
      ev.stopPropagation();
      ev.originalEvent.dataTransfer.effectAllowed = "move";
      const header = ev.currentTarget.closest(".gear-tab-header");
      ev.originalEvent.dataTransfer.setData("text/plain", JSON.stringify({
        ffgGearTabOrg: true,
        tabId: ev.currentTarget.dataset.tabId,
        orgType: header?.dataset.orgType || "gear",
      }));
    });

    const gearDropTargets = ".gear-org-list, .gear-org-item, .gear-tab-header, .gear-org-dropzone";
    html.find(gearDropTargets).on("dragover", (ev) => {
      ev.preventDefault();
      ev.originalEvent.dataTransfer.dropEffect = "move";
    });
    html.find(gearDropTargets).on("drop", async (ev) => {
      let data;
      try {
        data = JSON.parse(ev.originalEvent.dataTransfer.getData("text/plain"));
      } catch (err) {
        return;
      }

      // Same rule as the talent list above: only intercept our own internal reorder drags. An item
      // dragged onto the sheet from a compendium/sidebar must fall through to the native
      // item-drop handler, so don't preventDefault/stopPropagation for foreign drops.
      if (!data?.ffgGearOrg && !data?.ffgGearTabOrg) return;

      // A gear-org row dragged from ANOTHER actor's tabs-mode list carries ffgGearOrg too (plus a
      // Transfer envelope). Reordering only makes sense within the originating actor, so let
      // cross-actor drops bubble up to _onTransferItemDrop and transfer the item instead.
      if (data?.actorId && data.actorId !== this.actor.id) return;

      // Weapon rows only reorder within weapon tabs and gear within gear tabs — a
      // mismatched drop (e.g. weapon dragged over the Gear list) is not ours to handle.
      const targetEl = ev.currentTarget;
      const targetOrgType = targetEl.dataset.orgType || "gear";
      if ((data.orgType || "gear") !== targetOrgType) return;

      ev.preventDefault();
      ev.stopPropagation();

      const targetTabId = targetEl.dataset.tabId;
      if (!targetTabId) return;

      const { Org, itemType } = ORG_TYPES[targetOrgType];

      // reordering a tab: only meaningful when dropped onto a tab header
      if (data?.ffgGearTabOrg && data.tabId) {
        if (!targetEl.classList.contains("gear-tab-header")) return;
        if (data.tabId === targetTabId) return;
        await Org.moveTab(this.actor, data.tabId, targetTabId);
        return;
      }

      if (!data?.ffgGearOrg || !data.gearKey) return;

      // a grenade dropped on the launcher that takes it is loaded in it, not moved in the list
      const ammo = this.actor.items.get(data.gearKey);
      const launcher = SpecialAmmo.rowWeapon(ev, ammo, this.actor);
      if (launcher) {
        await SpecialAmmo.dropOn(launcher, ammo);
        return;
      }

      // when dropped on a row, place before/after based on vertical position
      let beforeKey = null;
      if (targetEl.classList.contains("gear-org-item")) {
        const rect = targetEl.getBoundingClientRect();
        const after = (ev.originalEvent.clientY - rect.top) > (rect.height / 2);
        if (!after) {
          beforeKey = targetEl.dataset.gearKey;
        } else {
          const next = targetEl.nextElementSibling;
          if (next && next.classList.contains("gear-org-item")) beforeKey = next.dataset.gearKey;
        }
      }
      await Org.moveGear(this.actor, getOrgList(itemType), data.gearKey, targetTabId, beforeKey);
    });

    html.find(".item-info").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      const itemId = li.data("itemId");
      const itemName = li.attr("data-item-name");

      const item = this._talentRowData(itemId, itemName);
      if (!item) return;

      const title = `${game.i18n.localize("SWFFG.TalentSource")} ${item.name}`;
      // V1 Dialog accepted a `template` option and rendered `content` through it;
      // DialogV2 takes an HTML string, so pre-render the same template here.
      const talentSourceContent = await foundry.applications.handlebars.renderTemplate(
        "systems/starwarsffg/templates/actors/dialogs/ffg-talent-selector.html",
        { title, content: { source: item.source } }
      );

      DialogV2.wait({
        window: { title: title },
        classes: ["dialog", "starwarsffg"],
        content: talentSourceContent,
        buttons: [
          {
            action: "done",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.ButtonAccept"),
            default: true,
            callback: (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const html = $(dialog.element);
                if(!this.actor.verifyEditModeIsNotEnabled()) {
                  return;
                }
                const talentsToRemove = $(html).find("input[type='checkbox']:checked");
                CONFIG.logger.debug(`Removing ${talentsToRemove.length} talents`);

                for (let i = 0; i < talentsToRemove.length; i += 1) {
                  const id = $(talentsToRemove[i]).val();
                  this.actor.items.get(id)?.delete();
                }
              },
          },
          {
            action: "cancel",
            icon: "fas fa-times",
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        ],
        rejectClose: false,
      });
    });

    // Edit Gear Quantities

    html.find(".item-quantity .quantity.increase").click(async (ev) => {
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);

        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
      }
      item.update({ ["system.quantity.value"]: item.system.quantity.value + 1 });
    });

    html.find(".item-quantity .quantity.decrease").click(async (ev) => {
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);

        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
      }
      let count = item.system.quantity.value - 1 > 0 ? item.system.quantity.value - 1 : 0;
      item.update({ ["system.quantity.value"]: count });
    });

    // Split a stack into a second sibling stack on this same actor (e.g. 7 -> 4 + 3).
    html.find(".item-split").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const itemId = $(ev.currentTarget).parents(".item").data("itemId");
      await StackHelpers.promptSplit(this.actor, itemId);
    });

    // Give an item to another character (player-to-player trade, no GM action required).
    html.find(".item-give").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const itemId = $(ev.currentTarget).parents(".item").data("itemId");
      await StackHelpers.promptTrade(this.actor, itemId);
    });

    // Take a (partial) amount out of ship/homestead cargo into one of your characters.
    html.find(".item-withdraw").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const itemId = $(ev.currentTarget).parents(".item").data("itemId");
      await StackHelpers.promptWithdraw(this.actor, itemId);
    });

    // Cybernetics cap manual adjustment (+/-). The cap defaults to Brawn; this stores a signed
    // offset so the GM can account for species, implants, talents, etc. without per-source modifiers.
    html.find(".cybernetics-cap.increase").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const current = parseInt(this.actor.getFlag("starwarsffg", "config.cyberneticsCapAdjustment"), 10);
      const adjustment = Number.isFinite(current) ? current : 0;
      await this.actor.setFlag("starwarsffg", "config.cyberneticsCapAdjustment", adjustment + 1);
    });

    html.find(".cybernetics-cap.decrease").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      // don't let the effective cap drop below zero
      if ((this.actor.system?.stats?.cybernetics?.max ?? 0) <= 0) return;
      const current = parseInt(this.actor.getFlag("starwarsffg", "config.cyberneticsCapAdjustment"), 10);
      const adjustment = Number.isFinite(current) ? current : 0;
      await this.actor.setFlag("starwarsffg", "config.cyberneticsCapAdjustment", adjustment - 1);
    });

    // Languages (Basic Information tab): click the title to post all known languages to chat.
    html.find(".languages-roll-all").on("click", async (ev) => {
      ev.preventDefault();
      const languages = this.actor.getFlag("starwarsffg", "languages") || [];
      const body = languages.length
        ? `<ul>${languages.map((l) => `<li>${Handlebars.escapeExpression(l)}</li>`).join("")}</ul>`
        : `<p>${game.i18n.localize("SWFFG.Languages.ChatNone")}</p>`;
      const content = `<div class="starwarsffg language-chat"><h3>${game.i18n.localize("SWFFG.Languages.Title")}</h3>${body}</div>`;
      await ChatMessage.create({
        user: game.user.id,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
        content,
        speaker: {
          actor: this.actor.id,
          token: this.actor.token,
          alias: this.actor.name,
        },
      });
    });

    html.find(".language-add").on("click", async (ev) => {
      ev.preventDefault();
      const all = game.settings.get("starwarsffg", "arrayLanguages") || [];
      const known = this.actor.getFlag("starwarsffg", "languages") || [];
      const available = (Array.isArray(all) ? all : []).filter((l) => !known.includes(l));

      const OTHER = "__other__";
      const otherLabel = game.i18n.localize("SWFFG.Languages.Other");
      const listOptions = available.map((l) => `<option value="${l}">${l}</option>`).join("");
      const options = `${listOptions}<option value="${OTHER}">${otherLabel}</option>`;
      const content = `<form>
        <div class="form-group">
          <label>${game.i18n.localize("SWFFG.Languages.Title")}</label>
          <select name="language" style="width: 100%;">${options}</select>
        </div>
        <div class="form-group language-custom-group" style="display: none;">
          <label>${game.i18n.localize("SWFFG.Languages.Custom")}</label>
          <input type="text" name="custom" style="width: 100%;" />
        </div>
      </form>`;
      DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Languages.Add") },
        content,
        buttons: [
          {
            action: "add",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.Languages.Add"),
            default: true,
            callback: async (event, button, dialog) => {
              // V1 passed the dialog's jQuery content as this parameter; rebind it.
              const dlg = $(dialog.element);
              const selected = dlg.find('select[name="language"]').val();
              let value = selected;
              if (selected === OTHER) {
                value = (dlg.find('input[name="custom"]').val() || "").trim();
              }
              if (!value) return;
              const current = this.actor.getFlag("starwarsffg", "languages") || [];
              // case-insensitive dedupe so a custom entry can't duplicate a known language
              if (current.some((l) => l.toLocaleLowerCase() === value.toLocaleLowerCase())) return;
              const updated = [...current, value].sort((a, b) => a.localeCompare(b));
              await this.actor.setFlag("starwarsffg", "languages", updated);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-times",
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        ],
        // V2 render receives (event, dialog); V1 received the jQuery content.
        render: (event, dialog) => {
          const dlg = $(dialog.element);
          const select = dlg.find('select[name="language"]');
          const customGroup = dlg.find(".language-custom-group");
          const toggle = () => {
            if (select.val() === OTHER) {
              customGroup.show();
              customGroup.find("input").trigger("focus");
            } else {
              customGroup.hide();
            }
          };
          select.on("change", toggle);
          // with no list languages left, "Other…" is the only option, so start on the custom field
          if (select.find("option").length === 1) select.val(OTHER);
          toggle();
        },
        rejectClose: false,
      });
    });

    html.find(".language-remove").on("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const language = $(ev.currentTarget).data("language");
      const current = this.actor.getFlag("starwarsffg", "languages") || [];
      await this.actor.setFlag("starwarsffg", "languages", current.filter((l) => l !== language));
    });

    // Roll Skill
    html
      .find(".roll-button")
      .on("click", async (event) => {
        event.stopPropagation();
        // Vehicle weapon rows nest the crew-aware `.roll-button-weapon` icon inside a plain
        // `.roll-button` wrapper, and the wrapper is matched by this binding too. Clicking the
        // wrapper rather than the icon must not fall through to the generic roller, or the same
        // row rolls the gunner's pool or the vehicle's own depending on which pixel was hit.
        const crewWeapon = event.currentTarget?.querySelector?.(".roll-button-weapon");
        if (crewWeapon && crewWeapon !== event.currentTarget) return crewWeapon.click();
        let upgradeType = null;
        if (event.ctrlKey && !event.shiftKey) {
          upgradeType = "ability";
        } else if (!event.ctrlKey && event.shiftKey) {
          upgradeType = "difficulty";
        }
        await DiceHelpers.rollSkill(this, event, upgradeType);
      });

    // Right-click a weapon's roll button to substitute the skill or characteristic its checks use
    // (see helpers/roll-profiles.js). Left-click rolls, and ctrl/shift-click already mean "upgrade",
    // so the context menu is the gesture left for this.
    html.find(".roll-button").on("contextmenu", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = $(event.currentTarget).parents(".item").data("itemId");
      if (!itemId) return;
      const item = this.actor.items.get(itemId);
      if (!item || !["weapon", "shipweapon"].includes(item.type)) return;
      await RollProfiles.prompt(this.actor, item);
    });

    this._paintRollOverrides(html);

    // Use medical/repair item
    html
      .find(".item-medical")
      .on("click", async (event) => {
        event.stopPropagation();

        // Get current item's quantity
        const li = $(event.currentTarget).parents(".item");
        const itemId = li.data("itemId");
        const item = this.actor.items.get(itemId);
        const medicalType = item?.flags?.starwarsffg?.config?.medicalType;
        const isPatch = medicalType == 2;
        // Respect the per-actor box toggles (Sheet Options): if the matching healing box
        // is disabled, the item can't be used from the inventory list either. Stimpacks
        // default enabled (only an explicit `false` blocks them); repair patches default
        // disabled (they require an explicit `true`).
        const stimEnabled = this.actor.flags?.starwarsffg?.config?.enableStimpacks !== false;
        const patchEnabled = this.actor.flags?.starwarsffg?.config?.enableRepairPatches === true;
        if ((medicalType == 1 && !stimEnabled) || (isPatch && !patchEnabled)) {
          const stimName = this.actor?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
          const disabledLabel = isPatch ? game.i18n.localize("SWFFG.DefaultPatchItemName") : stimName;
          ui.notifications.warn(game.i18n.format("SWFFG.MedicalItemDisabled", { name: disabledLabel }));
          return;
        }
        // Medical items are always consumed on use, so there must be at least one to use.
        if (item && item.system.quantity.value > 0) {
          // Stimpacks and emergency repair patches track their uses independently, so
          // using a patch must not advance (decay) the stimpack counter, and vice versa.
          const usesPath = isPatch ? "system.stats.medical.patchUses" : "system.stats.medical.uses";
          const prevUses = foundry.utils.getProperty(this.actor, usesPath) ?? 0;

          // Uses cap at 5; the sixth and beyond don't heal and aren't consumed.
          if (prevUses >= 5) {
            const stimName = this.actor?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
            const maxedLabel = isPatch ? game.i18n.localize("SWFFG.DefaultPatchItemName") : stimName;
            ui.notifications.info(game.i18n.format("SWFFG.MedicalItemMaxed", { name: maxedLabel }));
            return;
          }

          // Always consume one; delete the item when the last is used.
          const count = item.system.quantity.value - 1;
          if (count <= 0) {
            await item.delete();
          } else {
            await item.update({["system.quantity.value"]: count});
          }
          const newUses = prevUses + 1;
          const currentWounds = this.actor.system?.stats?.wounds?.value ?? 0;
          let woundsHealing = 0;
          if (medicalType == 1) { // stimpack: heal decays 5/4/3/2/1 by prior uses
            woundsHealing = Math.max(5 - prevUses, 0);
          }
          else if (isPatch) { // emergency repair patch: flat 3, no decay
            woundsHealing = 3;
          }
          const newWounds = Math.max(currentWounds - woundsHealing, 0);
          await this.actor.update({
            [usesPath]: newUses,
            ["system.stats.wounds.value"]: newWounds,
          });
          const stimName = this.actor?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
          const itemName = isPatch ? game.i18n.localize("SWFFG.DefaultPatchItemName") : stimName;
          ChatMessage.create({
            speaker: { alias: this.actor.name },
            content: `<i>${game.i18n.localize("SWFFG.MedicalItemUse")} ${itemName} #${newUses} (${woundsHealing})</i>`,
          });
          if (medicalType == 1) await PcForms.tookDrug(this.actor);
        }
      });

    // Roll crew
    html.find(".roll-button-crew").children().on("click", async (event) => {
      const roles = $(event.currentTarget).parents(".item").data("itemId").split('-');
      const crew_id = roles[1];
      const crew_role = roles[2];
      const ship = this.actor;

      if (crew_role === 'Pilot') {
        await handlePilotCheck(ship, crew_id);
        return;
      }

      // look up the sheet for passing to the roller
      const crew_member = game.actors.get(crew_id);
      if (crew_member === undefined) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Crew.Actor.Removed"));
        deregister_crew(ship, crew_id, crew_role);
        return;
      }
      const crewSheet = game.actors.get(crew_id)?.sheet;
      const starting_pool = {'difficulty': 2};

      const registeredRoles = await game.settings.get('starwarsffg', 'arrayCrewRoles');
      // look up the defined metadata for the assigned role
      const role_info = registeredRoles.filter(i => i.role_name === crew_role);
      // validate the role still exists in our settings
      if (role_info.length === 0) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Crew.Role.Removed"));
        return;
      }
      // validate that it's a valid role
      if (role_info[0].role_skill === undefined) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Crew.Role.Invalid"));
        return;
      }
      // check if the pool uses handling
      if (role_info[0].use_handling) {
        const handling = ship?.system?.stats?.handling?.value;
        // add modifiers from the vehicle handling
        if (handling > 0) {
          starting_pool['boost'] = handling;
        } else if (handling < 0) {
          starting_pool['setback'] = handling * -1;
        }
      }
      // create chat card data
      const card_data = {
        "crew": {
          "name": ship.name,
          "img": ship.img,
          "crew_card": true,
          "role": role_info[0].role_name,
        }
      };
      // create the starting pool
      let pool = new DicePoolFFG(starting_pool);
      if (role_info[0].use_weapons) {
        // build the dialog to select which weapon to use
        const weapons = {};
        const raw_weapons = this.actor.items.filter(i => i.type === 'shipweapon');

        for (let i = 0; i < raw_weapons.length; i++) {
          weapons['weapon ' + i] = {
            icon: `<img src="${raw_weapons[i].img}" style="max-width: 24px; max-height: 24px">`,
            label: raw_weapons[i].name,
            callback: async (html) => {
              // the same roll as the weapon's own button: its ammo, damage, modifiers and the target count here too
              const weapon = raw_weapons[i];
              await this.vehicleCrewGunneryRoll(weapon, weapon.system.skill?.value || "Gunnery", { actor_id: crew_id, role: role_info[0].role_name });
            }
          }
        }

        // actually show the dialog
        await DialogV2.wait({
          window: { title: game.i18n.localize("SWFFG.Crew.Roles.Gunner.Title") },
          classes: ["dialog"],
          content: `<p>${game.i18n.localize("SWFFG.Crew.Roles.Gunner.Description")}</p>`,
          // Map the keyed `weapons` object to the native button array. The `<img>`
          // thumbnail icon is dropped: DialogV2's `icon` is a CSS class, not markup.
          // Callbacks pass through unchanged - none of them read the (former jQuery)
          // first parameter, so the V2 (event, button, dialog) signature is harmless.
          buttons: Object.entries(weapons).map(([action, button]) => ({
            action: action.replace(/\s+/g, "-"),
            label: button.label,
            callback: button.callback,
          })),
          rejectClose: false,
        });
      } else {
        // update the pool with actor information
        pool = get_dice_pool(crew_id, role_info[0].role_skill, pool, null, ship);
        // open the roll dialog (skill name is already localized)
        await DiceHelpers.displayRollDialog(
          crewSheet,
          pool,
          `${game.i18n.localize("SWFFG.Rolling")} ${role_info[0].role_skill}`,
          `${role_info[0].role_skill}`,
          card_data
        );
      }
    });

    // roll vehicle weapon by crew member
    html.find(".roll-button-weapon").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const ship = this.actor;
      const weaponId = $(event.currentTarget).data("item-id");
      const weapon = ship.items.get(weaponId);
      // validate the weapon still exists
      if (!weapon) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Crew.Weapon.Removed"));
        return;
      }
      // shipweapon items carry no skill field; default vehicle weapon rolls to Gunnery
      // (the FFG-standard vehicle weapon skill) so a gunner's roll resolves to a real skill.
      const weaponSkill = weapon.system.skill?.value || "Gunnery";
      const crew = await ship.getFlag("starwarsffg", "crew");
      const skillRoles = game.settings.get("starwarsffg", "arrayCrewRoles").filter(role => role.role_skill === weaponSkill);
      // validate the vehicle has a crew and there is a role that matches the weapon skill
      if (!crew || crew.length === 0) {
        CONFIG.logger.warn("Could not find crew for vehicle or could not find relevant skill; presenting default roller");
        return await DiceHelpers.rollSkill(this, event, null);
      }
      const crewGunners = crew.filter(member => skillRoles.some(role => role.role_name === member.role));
      if (crewGunners.length === 0) {
        CONFIG.logger.warn("Could not find crew for this skill type; presenting default roller");
        return await DiceHelpers.rollSkill(this, event, null);
      } else if (crewGunners.length > 1) {
        // create a dialog to ask the user which crew member should use the weapon
        // build the dialog to select which gunner to use
        const crewMembers = {};
        for (let i = 0; i < crewGunners.length; i++) {
          const actor = game.actors.get(crewGunners[i].actor_id);
          const img = actor?.img ? actor.img : "icons/svg/mystery-man.svg";
          crewMembers['crew ' + i] = {
            icon: `<img src="${img}" style="max-width: 24px; max-height: 24px">`,
            label: crewGunners[i].actor_name,
            callback: async (html) => {
              await this.vehicleCrewGunneryRoll(weapon, weaponSkill, crewGunners[i]);
            }
          }
        }
        // actually show the dialog
        await DialogV2.wait({
          window: { title: game.i18n.localize("SWFFG.Crew.Roles.Weapon.Title") },
          classes: ["dialog"],
          content: `<p>${game.i18n.localize("SWFFG.Crew.Roles.Weapon.Description")}</p>`,
          // See the gunner dialog above: map the keyed `crewMembers` object to the
          // native button array and drop the non-functional `<img>` icon.
          buttons: Object.entries(crewMembers).map(([action, button]) => ({
            action: action.replace(/\s+/g, "-"),
            label: button.label,
            callback: button.callback,
          })),
          rejectClose: false,
        });
      } else {
        await this.vehicleCrewGunneryRoll(weapon, weaponSkill, crewGunners[0]);
      }
    });

    // Roll from [ROLL][/ROLL] tag.
    html.find(".rollSkillDirect").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      let data = event.currentTarget.dataset;
      if (data) {
        let sheet = await this.getData();
        let skill = sheet.data.skills[data["skill"]];
        let characteristic = sheet.data.characteristics[skill.characteristic];
        let difficulty = data["difficulty"];
        await DiceHelpers.rollSkillDirect(skill, characteristic, difficulty, sheet);
      }
    });

    // Typing a Current encumbrance stores the difference from the carried item total as a manual
    // offset. ActorFFG#_convertEncumbranceEditToOffset does that conversion for ANY write to the
    // field (macros, modules), but the edit is handled here as a direct actor.update() rather than
    // being left to the form submit, because the submit pipeline does not refresh the sheet for
    // this change: the offset landed in the database while the rendered sheet kept showing the
    // pre-edit state - no "(+6)" in the label, and skill rows still previewing their old dice pool -
    // until the sheet was closed and reopened. A direct update is the pattern every other derived
    // control on this sheet already uses (the cybernetics cap +/- buttons, the right-click clear
    // below), and all of them refresh correctly.
    //
    // stopPropagation keeps this input's change out of the form-wide submit. If the world has the
    // encumbrance derivation switched off there is no carried total to measure against, so the
    // event is left to the normal pipeline and the typed value is stored verbatim, as before.
    html.find('input[name="data.stats.encumbrance.value"]').on("change", async (event) => {
      const carried = this.actor.system?.stats?.encumbranceCarried;
      const total = parseInt(event.currentTarget.value, 10);
      if (!Number.isFinite(carried) || !Number.isFinite(total)) return;
      event.stopPropagation();

      const offset = total - carried;
      const currentOffset = this.actor.system?.stats?.encumbranceAdjustment ?? 0;
      if (offset === currentOffset) return;
      await this.actor.update({ "flags.starwarsffg.config.encumbranceAdjustment": offset });
      // Render explicitly, AFTER the update has resolved. The automatic render that
      // document.update() schedules builds its context before the actor has re-prepared against
      // the new flag, so the sheet paints the PREVIOUS offset: type a total that lands you 3 over
      // and the label still reads "(+6)" from the edit before it, with one setback die in the
      // skill rows instead of three. Awaiting the update first means this pass reads the settled
      // derived data.
      await this.render(false);
    });

    // Clear a manual encumbrance offset. The label reports an offset as "Current (+8)";
    // right-clicking the field drops it back to what the items alone weigh, which is otherwise a
    // number the player would have to work out and re-type.
    html.find('input[name="data.stats.encumbrance.value"]').on("contextmenu", async (event) => {
      event.preventDefault();
      if (!this.actor.system?.stats?.encumbranceAdjustment) return;
      await this.actor.update({ "flags.starwarsffg.config.encumbranceAdjustment": 0 });
      await this.render(false); // same ordering requirement as the change handler above
      ui.notifications.info(game.i18n.localize("SWFFG.EncumbranceAdjustmentCleared"));
    });

    // Add or Remove Attribute
    html.find(".attributes").on("click", ".attribute-control", ModifierHelpers.onClickAttributeControl.bind(this));

    // transfer items between owned actor objects
    const dragDrop = new foundry.applications.ux.DragDrop({
      dragSelector: ".items-list .item",
      dropSelector: ".sheet-body",
      permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
      callbacks: { dragstart: this._onTransferItemDragStart.bind(this), drop: this._onTransferItemDrop.bind(this) },
    });

    dragDrop.bind(html[0]);

    const dragDrop1 = new foundry.applications.ux.DragDrop({
      dragSelector: ".skill",
      dropSelector: ".macro",
      permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
      callbacks: { dragstart: this._onSkillDragStart.bind(this) },
    });

    dragDrop1.bind(html[0]);

    html.find("input[type='text'][data-dtype='Number'][min][max]").on("change", (event) => {
      const a = event.currentTarget;
      const min = parseInt($(a).attr("min"), 10);
      const max = parseInt($(a).attr("max"), 10);
      const value = parseInt($(a).val(), 10) || min;

      if (value > max) {
        $(a).val(max);
      }
    });

    html.find("input[type='text'][data-dtype='Number'][pattern]").on("change", (event) => {
      const a = event.currentTarget;
      const value = $(a).val() || "2";
      const pattern = new RegExp($(a).attr("pattern"));

      if (!value.match(pattern)) {
        $(a).val("2");
      }
    });

    html.find(".edit-item").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const itemId = a.dataset["id"];
      let item = this.actor.items.get(itemId);
      if (!item) {
        return ui.notifications.warn("Unable to locate item on actor!");
      }
      if (item?.sheet) {
        item.sheet.render(true);
      }
    });

    html.find(".add-obligation").on("click", async (event) => {
      event.preventDefault();
      const itemData = {
        name: "new Obligation",
        type: "obligation",
        system: {
          type: "obligation",
          description: "Newly-created obligation",
          magnitude: 0,
        },
      };
      await this.actor.createEmbeddedDocuments("Item", [itemData]);
    });

    html.find(".add-motivation").on("click", async (event) => {
      event.preventDefault();
      const itemData = {
        name: "new Motivation",
        type: "motivation",
        system: {
          type: "Ambition",
          description: "Newly-created motivation",
        },
      };
      await this.actor.createEmbeddedDocuments("Item", [itemData]);
    });

    html.find(".add-background").on("click", async (event) => {
      event.preventDefault();
      const itemData = {
        name: "new Background",
        type: "background",
        system: {
          type: "hook",
          description: "Newly-created background",
        },
      };
      await this.actor.createEmbeddedDocuments("Item", [itemData]);
    });

    html.find(".remove-item").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const id = a.dataset["id"];
      const item = this.object.items.find(i => i.id === id);
      if (!item) {
        return ui.notifications.warn("Unable to remove item: cannot find it!");
      }
      await this.object.deleteEmbeddedDocuments("Item", [id]);
    });

    html.find(".add-duty").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const form = this.form;

      const nk = foundry.utils.randomID();
      let newKey = document.createElement("div");
      newKey.innerHTML = `<input type="text" name="data.dutylist.${nk}.type" value="" style="display:none;"/><input class="attribute-value" type="text" name="data.dutylist.${nk}.magnitude" value="0" data-dtype="Number" placeholder="0"/>`;
      form.appendChild(newKey);
      await this._onSubmit(event, { render: true });
    });

    html.find(".remove-duty").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const id = a.dataset["id"];
      this.object.update({ "system.dutylist": { ["-=" + id]: null } });
    });

    html.find(".force-conflict .enable-dice-pool").on("click", async (event) => {
      event.preventDefault();
      await this.actor.setFlag('starwarsffg', 'config', {enableForcePool: true});
    });

    html.find(".force-conflict .remove-force-powers").on("click", async (event) => {
      event.preventDefault();
      const itemsToDelete = this.actor.items.filter((i) => (i.type === "forcepower"));
      itemsToDelete.forEach((i) => {
          this.actor.items.get(i.id).delete();
      });
    });

    html.find(".effect-row").on("click", async (event) => {
      event.preventDefault();
      let effectRow = html.find(`#${event.currentTarget.id}`);
      effectRow.toggleClass("expanded");
      if (effectRow.hasClass("expanded")) {
        html.find(`#${event.currentTarget.id} .expand-icon`).text("-");
      } else {
        html.find(`#${event.currentTarget.id} .expand-icon`).text("+");
      }
      html.find(`.change-row.${event.currentTarget.id}`).toggleClass("hidden");
    });
  }

  /**
   * Display the roll dialog for a crew member rolling a ship weapon
   * @param weapon - weapon item
   * @param weaponSkill - skill used by the weapon
   * @param selectedGunner - the crew member rolling the weapon (from the crew, not the actual actor)
   * @returns {Promise<void>}
   */
  async vehicleCrewGunneryRoll(weapon, weaponSkill, selectedGunner) {
    // Weapon damage condition (status): a too-damaged weapon (Major) blocks the roll, while
    // Minor/Moderate add Setback/Difficulty. Mirrors the personal-weapon path in
    // DiceHelpers.rollSkill/rollItem; the gunner's pool is assembled separately below, so the
    // status dice have to be applied here rather than inheriting from that shared path.
    const weaponStatus = DiceHelpers.getWeaponStatus(weapon);
    if (!weaponStatus) return; // too damaged to use; notification already shown
    if (SpecialAmmo.refuse(weapon)) return;
    const ship = this.actor;
    // the silhouettes set the difficulty when a target is set (helpers/attack-modifiers.js); else Average
    const silhouettes = AttackModifiers.ship(ship);
    const starting_pool = {'difficulty': silhouettes?.difficulty ?? 2};
    const crewSheet = game.actors.get(selectedGunner.actor_id)?.sheet;
    // create chat card data
    const card_data = {
      "crew": {
        "name": ship.name,
        "img": ship.img,
        "crew_card": true,
        "role": selectedGunner.role,
      }
    }
    // signature abilities on the gunner, the ships and the targets (helpers/signature-rules.js)
    const extras = TalentCombat.gunnery(game.actors.get(selectedGunner.actor_id), weapon, weaponSkill);
    // built again when other ammo is picked in the roll dialog (integrations/special-ammo.js)
    const buildPool = async () => {
      // create the starting pool
      let pool = new DicePoolFFG({ ...starting_pool, minDifficulty: AttackMinimum.forAttack(DiceHelpers.attackKind({ value: weaponSkill }, weapon), ship) });
      // update the pool with actor data
      // the weapon is passed so a stored skill/characteristic override on it is honoured
      pool = get_dice_pool(selectedGunner.actor_id, weaponSkill, pool, weapon, ship);
      // generic dice/roll/result modifiers carried by the weapon and its attachments
      pool = await DiceHelpers.getModifiers(pool, weapon);
      // skill-targeted modifiers on the weapon and its attachments (e.g. a targeting array installed on
      // the weapon granting "Skill Add Upgrade: Gunnery"). getModifiers only handles the generic Dice/Roll
      // /Result modtypes, so these skill-scoped ones are gathered separately.
      const gunnerSkills = game.actors.get(selectedGunner.actor_id)?.system?.skills;
      const gunneryCharacteristic = gunnerSkills?.[skillKeyIn(gunnerSkills, weaponSkill)]?.characteristic ?? null;
      pool = DiceHelpers.applySkillModifiers(pool, weaponSkill, weapon, gunneryCharacteristic);
      // ...and those of the special ammo loaded in it (integrations/special-ammo.js)
      pool = SpecialAmmo.applySkills(pool, weaponSkill, weapon, (p, s, c) => DiceHelpers.applySkillModifiers(p, s, c, gunneryCharacteristic));
      // vehicle-wide ship attachments (e.g. a targeting array installed on the hull rather than on the
      // weapon) also benefit the gunner. The gunner is a separate actor, so the vehicle's attachment
      // modifiers never reach them via the actor's own skills - gather them here. Only attachments
      // flagged as installed/equipped apply, so spare/uninstalled attachments kept on the vehicle don't
      // contribute (toggle installed via the ship-attachment list on the vehicle sheet).
      for (const shipAttachment of ship.items.filter((i) => i.type === "shipattachment")) {
        if (!shipAttachment.system?.equippable?.equipped) continue;
        // generic modifiers: base mods on the attachment plus its active optional modifications
        pool = await ModifierHelpers.getDicePoolModifiers(pool, shipAttachment, []);
        for (const modifier of (shipAttachment.system?.itemmodifier ?? []).filter((m) => m?.system?.active)) {
          pool = await ModifierHelpers.getDicePoolModifiers(pool, modifier, []);
        }
        // skill-targeted modifiers (recurses into the attachment's own mods/sub-attachments)
        pool = DiceHelpers.applySkillModifiers(pool, weaponSkill, shipAttachment, gunneryCharacteristic);
      }
      // apply the weapon's damage-condition dice (Minor -> +1 Setback, Moderate -> +1 Difficulty)
      pool.setback += weaponStatus.setback;
      pool.difficulty += weaponStatus.difficulty;
      // Target defence. The personal-weapon path picks this up inside DiceHelpers.rollSkill/rollItem,
      // but this pool is assembled by hand (same reason the status dice are applied here), so the
      // targeted actor's ranged defence never reached a gunnery roll. getDefenseDice reads the skill
      // name off `.value`, and weaponSkill here is the bare name.
      pool.setback += Math.max(0, DiceHelpers.getDefenseDice({ value: weaponSkill }, weapon) - (extras?.defence ?? 0));
      // the target's attack-upgrade statuses (a pilot's evasive flying, Dodge), last, as in assemblePool
      pool.upgradeDifficulty(DiceHelpers.getDefenseUpgrades({ value: weaponSkill }, weapon));
      // Stay on Target (the firing vessel's or the target's), see DiceHelpers.vehicleManeuvers
      pool.upgrade(DiceHelpers.getAbilityUpgrades({ value: weaponSkill }, weapon));
      TalentCombat.applyExtras(pool, extras);
      return pool;
    };
    const pool = await buildPool();
    // display the roll dialog
    await DiceHelpers.displayRollDialog(
      crewSheet,
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${weaponSkill}`,
      weaponSkill,
      foundry.utils.mergeObject(weapon, card_data),
      undefined,
      undefined,
      { rangeNotice: AttackModifiers.mergeNotices(silhouettes, TalentCombat.notice(extras)), talentCombat: extras, ammoRebuild: buildPool }
    );
  }

  /**
   * Display details of an item.
   * @private
   */
  async _itemDisplayDetails(item, event) {
    event.preventDefault();
    let li = $(event.currentTarget);
    const itemDetails = await item.getItemDetails();

    // Toggle summary
    if (li.hasClass("expanded")) {
      let details = li.children(".item-details");
      details.slideUp(200, () => details.remove());
    } else {
      let div = $(`<div class="item-details">${await PopoutEditor.renderDiceImages(itemDetails.description, this.actor)}</div>`);
      let props = $(`<div class="item-properties"></div>`);
      itemDetails.properties.forEach((p) => props.append(`<span class="tag">${p}</span>`));
      div.append(props);
      li.append(div.hide());
      div.slideDown(200);
      // item card tooltips
      li.find(".hover-tooltip").on("mouseover", (event) => {
        itemPillHover(event);
      });
    }
    li.toggleClass("expanded");
  }

  /**
   * Display the inline details (description + property tags) of a talent granted by a
   * specialization. These talents have no standalone Item document, so the data comes from the
   * actor's prepared talentList rather than a compendium lookup. Mirrors the expand/collapse
   * behaviour of _itemDisplayDetails, but resolves instantly (no pack scan on expand or collapse).
   * @private
   */
  async _talentDisplayDetails(talentData, event) {
    event.preventDefault();
    const li = $(event.currentTarget);

    // Toggle summary
    if (li.hasClass("expanded")) {
      const details = li.children(".item-details");
      details.slideUp(200, () => details.remove());
    } else {
      const description = this._substituteTalentRanks(talentData?.description, talentData?.rank);
      const div = $(`<div class="item-details">${await PopoutEditor.renderDiceImages(description, this.actor)}</div>`);
      const props = $(`<div class="item-properties"></div>`);
      if (talentData?.isForceTalent) props.append(`<span class="tag">${game.i18n.localize("SWFFG.ForceTalent")}</span>`);
      if (talentData?.isRanked) props.append(`<span class="tag">${game.i18n.localize("SWFFG.Ranked")}</span>`);
      div.append(props);
      li.append(div.hide());
      div.slideDown(200);
    }
    li.toggleClass("expanded");
  }

  /**
   * The talentList entry a talent row was rendered from. Rows are matched on the name they show
   * before their itemId: a tree box's itemId can name another talent than the one the box now holds
   * (see _resolveTalentRow), so two rows - Block and Unyielding - may carry the same id.
   * @private
   */
  _talentRowData(itemId, itemName) {
    const list = this.actor?.talentList ?? [];
    const name = String(itemName ?? "");
    if (name) {
      const named = list.find((t) => t.name === name && (t.itemId ?? "") === (itemId ?? "")) ?? list.find((t) => t.name === name);
      if (named) return named;
    }
    return itemId ? list.find((t) => t.itemId === itemId) : undefined;
  }

  /**
   * Resolve a talent row with no Item on this actor, i.e. one granted by a specialization. Its text
   * is the tree box's: what the row and the tree show, and what FFG Tree Sync rewrites. The box's
   * itemId only names the talent the box was built from, and Tree Sync keeps it when it rewrites a
   * box, so once a tree's layout has changed between versions it can name another talent outright -
   * a synced Block box still carrying Unyielding's id expanded to Unyielding's text, and refunding
   * and rebuying it changed nothing. A world Item found by that id therefore only stands in for a
   * box with no text of its own, and only when it is that same talent.
   * @returns {{item?: Item, talentData?: object}}
   * @private
   */
  _resolveTalentRow(itemId, itemName) {
    const talentData = this._talentRowData(itemId, itemName);
    const worldItem = itemId ? game.items.get(itemId) : undefined;
    if (worldItem && (!talentData || (!String(talentData.description ?? "").trim() && worldItem.name === talentData.name))) {
      return { item: worldItem };
    }
    return { talentData };
  }

  /**
   * Match getItemDetails()'s {ranks} / {ranks|word} substitution for a talent that has no Item
   * document, so rank-scaled talents read as a number instead of the literal placeholder.
   * @private
   */
  _substituteTalentRanks(text, rank) {
    const rankCount = Number(rank);
    if (!Number.isFinite(rankCount)) return String(text ?? "");
    return String(text ?? "").replace(/\{\s*ranks\s*(?:\|([^}]*))?\}/gi, (match, suffix) => {
      const word = (suffix ?? "").trim();
      return word ? `${rankCount} ${word}` : `${rankCount}`;
    });
  }

  /**
   * Send details of an item to chat.
   * @private
   */
  async _itemDetailsToChat(itemId, itemName, isTalentRow = false) {
    let item = this.actor.items.get(itemId);
    let talentData;

    // Talents granted by a specialization have no standalone Item document: their text lives in the
    // tree box, which is what the sheet shows (_talentDisplayDetails) and what FFG Tree Sync rewrites.
    // The box's itemId only points back at the talent the tree was built from - for imported trees a
    // compendium entry - so building the card from that document posted the pack's text, stale as soon
    // as the tree's wording changed, or another talent's altogether. Read the actor's talentList
    // instead, as the sheet does (_resolveTalentRow).
    if (!item && isTalentRow) {
      ({ item, talentData } = this._resolveTalentRow(itemId, itemName));
    }
    if (!item && !talentData) {
      item = game.items.get(itemId);
      // A box filled in by hand has no itemId, so those are matched by name.
      talentData = item ? undefined : this.actor?.talentList?.find((t) => (itemId ? t.itemId === itemId : !!itemName && t.name === itemName));
    }

    let itemDetails;
    if (talentData) {
      // The box stores no image. Take the source talent's from the pack indexes, which hold `img`
      // without loading a document from every pack. A stale itemId names another talent: look for
      // this one by name in the same pack instead.
      const sourcePack = itemId ? game.packs.find((p) => p.documentName === "Item" && p.index.has(itemId)) : undefined;
      let indexed = sourcePack?.index.get(itemId);
      if (indexed?.name && indexed.name !== talentData.name) {
        indexed = sourcePack.index.find((e) => e.name === talentData.name && (!e.type || e.type === "talent"));
      }
      itemDetails = {
        description: this._substituteTalentRanks(talentData.description, talentData.rank),
      };
      item = {
        name: talentData.name,
        img: indexed?.img || "icons/svg/mystery-man.svg",
        type: "talent",
        system: {
          activation: {
            value: talentData.activation,
          },
          ranks: {
            ranked: talentData.isRanked,
            current: talentData.rank,
          },
          isForceTalent: talentData.isForceTalent,
          isConflictTalent: talentData.isConflictTalent,
        }
      };
    } else {
      if (!item && itemId) item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
      itemDetails = await item?.getItemDetails();
    }
    if (!item || !itemDetails) return;

    if (item.type === "talent" && itemDetails.description) {
      // getItemDetails() resolves itemDetails.description to the long description when one
      // has been entered and falls back to the short description otherwise; a specialization
      // talent carries its box's description. Render it through renderDiceImages so dice
      // symbols display, matching what the sheet shows.
      itemDetails.prettyDesc = await PopoutEditor.renderDiceImages(itemDetails.description, this.actor);
    }

    const template = "systems/starwarsffg/templates/chat/item-card.html";
    const html = await foundry.applications.handlebars.renderTemplate(template, { itemDetails, item });

    const messageData = {
      user: game.user.id,
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      content: html,
      speaker: {
        actor: this.actor.id,
        token: this.actor.token?.id ?? null,
        alias: this.actor.name,
      },
      // a talent or ability the system can run gets a Use button on its card (helpers/talent-cards.js)
      flags: TalentCards.flags(this.actor, item),
    };
    ChatMessage.create(messageData);
  }

  /**
   * Construct a ContextMenu once per rendered root element, rather than once per render.
   *
   * ApplicationV2 keeps the same root element across re-renders, and ContextMenu binds its listener
   * to that root inside its constructor with no public way to unbind it again. Building them
   * unconditionally in activateListeners therefore stacked one more live instance per render, all
   * bound to the same node. Right-clicking a row then ran every stale copy, and a copy that had
   * never rendered a menu of its own threw out of `_animate` when asked to close - "Cannot read
   * properties of undefined (reading 'getBoundingClientRect')", once per accumulated render.
   *
   * Rebinding is keyed off the root element, so a genuinely new root (the old one is detached, and
   * its listeners go with it) still gets its menus.
   *
   * @param {HTMLElement} root     the element the menu listens on
   * @param {string} selector      the row selector that activates it
   * @param {Array} menuItems      the menu entries
   * @param {object} [options]     ContextMenu options
   * @returns {?foundry.applications.ux.ContextMenu} the menu, or null if this root already has one
   */
  _bindContextMenuOnce(root, selector, menuItems, options = {}) {
    if (this._ffgContextMenuRoot !== root) {
      this._ffgContextMenuRoot = root;
      this._ffgContextMenuSelectors = new Set();
    }
    if (this._ffgContextMenuSelectors.has(selector)) return null;
    this._ffgContextMenuSelectors.add(selector);
    return new foundry.applications.ux.ContextMenu(root, selector, menuItems, options);
  }

  /**
   * Mark every item row whose checks are currently rolled with a substituted skill or
   * characteristic, so an encounter-long swap is visible at a glance rather than only inside the
   * roll dialog. Clicking the badge reopens the editor.
   *
   * Painted in JS rather than added to each row template: the same weapon row exists in five
   * template variants (flat lists, the gear/weapon organization tabs, vehicle attachments), and one
   * insertion point here cannot drift from the others.
   *
   * @param {jQuery} html
   */
  _paintRollOverrides(html) {
    const actorData = this.actor.system;
    html.find("li.item[data-item-id]").each((index, row) => {
      const item = this.actor.items.get(row.dataset.itemId);
      const label = item ? RollProfiles.badgeLabel(actorData, item) : "";
      const existing = row.querySelector(".roll-override-badge");
      if (!label) {
        existing?.remove();
        return;
      }
      const target = row.querySelector(".item-name .hover") ?? row.querySelector(".item-name");
      if (!target) return;
      const badge = existing ?? document.createElement("span");
      badge.className = "roll-override-badge";
      badge.title = game.i18n.format("SWFFG.RollProfile.BadgeTooltip", { profile: label });
      badge.textContent = label;
      if (!existing) {
        // Bound to the badge itself rather than delegated from the sheet root: the root survives
        // re-renders, so a delegated handler would gain a duplicate copy on every one of them and
        // open one editor per render (see _bindContextMenuOnce for the same trap).
        badge.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();
          await RollProfiles.prompt(this.actor, item);
        });
        target.append(badge);
      }
    });
  }

  /**
   * Change skill characteristic
   * @param  {object} a - Event object
   */
  async _onChangeSkillCharacteristic(a) {
    //const a = event.currentTarget;
    const characteristic = $(a).data("characteristic");
    const ability = $(a).data("ability");
    let label = ability;
    if (CONFIG.FFG.skills[ability]?.label) {
      label = CONFIG.FFG.skills[ability].label;
    }

    // V1 Dialog accepted a `template` option and rendered `content` through it;
    // DialogV2 takes an HTML string, so pre-render the same template here.
    const skillCharTitle = `${game.i18n.localize("SWFFG.SkillCharacteristicDialogTitle")} ${game.i18n.localize(label)}`;
    const skillCharContent = await foundry.applications.handlebars.renderTemplate(
      "systems/starwarsffg/templates/actors/dialogs/ffg-skill-characteristic-selector.html",
      { title: skillCharTitle, content: { options: CONFIG.FFG.characteristics, char: characteristic } }
    );

    DialogV2.wait({
        window: { title: skillCharTitle },
        classes: ["dialog", "starwarsffg"],
        content: skillCharContent,
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.ButtonAccept"),
            default: true,
            callback: (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const html = $(dialog.element);
              let newCharacteristic = $(html).find("input[type='radio']:checked").val();

              CONFIG.logger.debug(`Updating ${ability} Characteristic from ${characteristic} to ${newCharacteristic}`);

              let updateData = {};
              foundry.utils.setProperty(updateData, `system.skills.${ability}.characteristic`, newCharacteristic);

              this.object.update(updateData);
            },
          },
          {
            action: "two",
            icon: "fas fa-times",
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Create new one-off skill for this actor
   * @param  {object} a - Event object
   */
  async _onCreateSkill(a) {
    const group = $(a).parent().data("type");

    // V1 Dialog accepted a `template` option and rendered `content` through it;
    // DialogV2 takes an HTML string, so pre-render the same template here.
    const newSkillTitle = `${game.i18n.localize("SWFFG.SkillAddDialogTitle")}`;
    const newSkillContent = await foundry.applications.handlebars.renderTemplate(
      "systems/starwarsffg/templates/actors/dialogs/ffg-skill-new.html",
      { title: newSkillTitle, content: { options: CONFIG.FFG.characteristics } }
    );

    DialogV2.wait({
        window: { title: newSkillTitle },
        classes: ["dialog", "starwarsffg"],
        content: newSkillContent,
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.ButtonAccept"),
            default: true,
            callback: (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const html = $(dialog.element);
              const name = $(html).find("input[name='name']").val();
              const characteristic = $(html).find("select[name='characteristic']").val();

              let newSkill = {
                value: name,
                careerskill: false,
                characteristic,
                groupskill: false,
                label: name,
                max: game.settings.get("starwarsffg", "maxSkill"),
                rank: 0,
                type: group,
                custom: true,
                nontheme: true,
              };

              if (name.trim().length > 0) {
                CONFIG.logger.debug(`Creating new skill ${name} (${characteristic})`);
                let updateData = {};
                foundry.utils.setProperty(updateData, `system.skills.${name}`, newSkill);

                this.object.update(updateData);
              }
            },
          },
          {
            action: "two",
            icon: "fas fa-times",
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Handle the right click -> buy skill rank event
   * @param a - Event object
   * @returns {Promise<void>}
   * @private
   */
  async _buySkillRank(a) {
    const skill = $(a).data("ability");
    const curRank = this.object.system.skills[skill].rank;
    const availableXP = this.object.system.experience.available;
    const totalXP = this.object.system.experience.total;
    const careerSkill = this.object.system.skills[skill].careerskill;
    const cost = careerSkill ? (curRank + 1) * 5 : (curRank + 1) * 5 + 5;

    if (cost > availableXP) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
      return;
    }
    const dialog = DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SkillRank.ConfirmTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Purchase.SkillRank.Text", {cost: cost, skill: skill, old: curRank, new: curRank + 1})}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-regular fa-circle-up",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);
              if(!this.actor.verifyEditModeIsNotEnabled()) return;

              const id = await this._spendXp(`system.skills.${skill}.rank`, 1, cost);
              await xpLogSpend(game.actors.get(this.object.id), `skill rank ${skill} ${curRank} --> ${curRank + 1}`, cost, availableXP - cost, totalXP, id);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CancelPurchase"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Creates an Active Effect for a purchased upgrade (e.g., a skill rank)
   * Using this function allows the XP log to undo purchased upgrades
   * @param boughtPath - the path to the attribute being modified by the purchase
   * @param boughtValue - the amount to change the attribute by
   * @param spentXP - the amount of XP this purchase costs
   * @returns {Promise<string>} - the ID of the Active Effect created for this purchase
   */
  async _spendXp(boughtPath, boughtValue, spentXP) {
    const spentId = foundry.utils.randomID();
    const effects = {
      name: `purchased-${spentId}`,
      changes: [
        {
          key: boughtPath,
          mode: AE_MODES.ADD,
          value: boughtValue,
        },
        {
          key: "system.experience.available",
          mode: AE_MODES.ADD,
          value: spentXP * -1,
        }
      ],
    };

    // Brawn increases Soak, Wound Threshold, and Encumbrance Threshold.
    // (This path builds AE changes by hand instead of going through explodeMod.)
    if (boughtPath === "system.characteristics.Brawn.value") {
      effects.changes.push({
        key: "system.stats.soak.value",
        mode: AE_MODES.ADD,
        value: boughtValue,
      });
      effects.changes.push({
        key: "system.stats.wounds.max",
        mode: AE_MODES.ADD,
        value: boughtValue,
      });
      effects.changes.push({
        key: "system.stats.encumbrance.max",
        mode: AE_MODES.ADD,
        value: boughtValue,
      });
    }

    // Willpower increases Strain Threshold.
    if (boughtPath === "system.characteristics.Willpower.value") {
      effects.changes.push({
        key: "system.stats.strain.max",
        mode: AE_MODES.ADD,
        value: boughtValue,
      });
    }
    await this.object.createEmbeddedDocuments("ActiveEffect", [effects]);
    return spentId;
  }

  /**
   * Locates and deletes the Active Effect for a purchased upgrade (e.g., a skill rank)
   * Using this function deletes the AE and generates a lot event for the refund. It does not notify the GM
   * @param purchaseId - ID of the Active Effect created for the purchase. Tracked in the log, if you need to find it
   * @param mode - the mode of operation: a purchase or an adjustment
   * @returns {Promise<void>}
   */
  async _refundPurchase(purchaseId, mode) {
    if (purchaseId === undefined || purchaseId === null || purchaseId === "") {
      // Nothing to do (e.g. an entry without an associated Active Effect). Refund routing for
      // talents and Force powers is handled separately via their refund metadata.
      return;
    }
    CONFIG.logger.debug(`refunding ${mode} for ${purchaseId}`);
    const purchasedEffect = this.object.getEmbeddedCollection("ActiveEffect").find(ae => ae.name.includes(purchaseId));
    if (purchasedEffect) {
      const dialog = DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.localize("SWFFG.Actors.Sheets.Refund.Text")}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-solid fa-check",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);
                if(!this.actor.verifyEditModeIsNotEnabled()) return;

                // Read the effective (sheet-visible) XP BEFORE the purchase's Active
                // Effect is deleted. Reading it afterwards returned the actor's base
                // value rather than the AE-adjusted one - the effect had been removed
                // but the derived data the sheet shows had not settled - so the log
                // recorded a number that did not match the XP box.
                let logEntries = this.object.getFlag("starwarsffg", "xpLog") || [];
                let cost = 0;
                let description = 'unknown';
                for (const entry of logEntries) {
                  if (entry.id === purchaseId) {
                    cost = entry.xp.cost;
                    description = entry.description;
                    entry.id = undefined;  // denotes that there is no an AE for the purchase
                  }
                }
                // Effective (sheet-visible) XP before the refund. The stored
                // experience.available is the BASE value whenever purchases are
                // represented by Active Effects, so it does not match the XP box.
                // The newest log entry always records the effective available after
                // its own operation, making it the reliable current value; the
                // stored field is only a fallback for an empty/malformed log.
                const newestEntry = logEntries?.[0]?.xp;
                const availableBefore = Number.isFinite(Number(newestEntry?.available))
                  ? Number(newestEntry.available)
                  : Number(this.object.system.experience.available) || 0;
                const totalBefore = Number.isFinite(Number(newestEntry?.total))
                  ? Number(newestEntry.total)
                  : Number(this.object.system.experience.total) || 0;

                await this.object.deleteEmbeddedDocuments("ActiveEffect", [purchasedEffect.id]);
                CONFIG.logger.debug("deleted AE, updating log");

                const date = logDate();
                logEntries.unshift({
                  action: 'refunded',
                  id: undefined,
                  xp: {
                    // Refunding returns the spent XP, so the post-refund figures are
                    // derived arithmetically. This always matches what the sheet shows
                    // once the deletion has re-derived, unlike re-reading mid-update.
                    cost: cost,
                    available: availableBefore + (Number(cost) || 0),
                    total: totalBefore,
                  },
                  date: date,
                  description: description,
                });
                await this.object.setFlag("starwarsffg", "xpLog", logEntries);
                CONFIG.logger.debug(`completed refund for ${purchaseId}!`);
              },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Cancel"),
          },
        ],
        rejectClose: false,
      });
    } else {
      CONFIG.logger.warn(`Could not locate purchase with ID ${purchaseId}`);
    }
  }

  /**
   * Refund a learned specialization talent or Force power upgrade from the XP log. Mirrors the
   * tree-node refund available on the item sheet, including the connectivity guard: the refund is
   * blocked if it would orphan any other learned node from the tree's entry.
   *
   * @param {string} itemId  The id of the specialization / Force power item on this actor.
   * @param {string} nodeId  The talent/upgrade key (e.g. "talent7" / "upgrade5").
   * @param {string} type    "specialization" or "forcepower".
   */
  async _refundTreeFromLog(itemId, nodeId, type) {
    const item = this.actor.items.get(itemId);
    if (!item) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Refund.NoOwner"));
      return;
    }
    const collection = type === "specialization" ? "talents" : "upgrades";
    const nodes = item.system?.[collection] || {};
    const node = nodes[nodeId];
    if (!node || !(node.islearned === true || node.islearned === "true")) {
      // Already refunded / not currently learned.
      return;
    }

    // Connectivity guard: do not allow a refund that would orphan another learned node.
    const impact = TalentTree.refundImpact(nodes, nodeId, type);
    if (impact.orphaned) {
      const orphanNames = impact.orphans.map((k) => nodes[k]?.name).filter((n) => n);
      ui.notifications.warn(
        game.i18n.format("SWFFG.Actors.Sheets.Refund.WouldOrphan", { talents: orphanNames.join(", ") })
      );
      return;
    }

    // Locate the originating XP-log entry so we refund exactly what was paid (0 if it was free).
    const log = this.actor.getFlag("starwarsffg", "xpLog") || [];
    const match = log.find((e) =>
      e.action === "purchased" && !e.refunded && e.refund && e.refund.kind === "tree" &&
      e.refund.itemId === itemId && String(e.refund.nodeId) === String(nodeId)
    );
    const refundAmount = match ? (parseInt(match.xp.cost, 10) || 0) : 0;

    DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Refund.ConfirmText", { talent: node.name, cost: refundAmount })}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-solid fa-check",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
              if (!this.actor.verifyEditModeIsNotEnabled()) return;

              // Effective (sheet-visible) XP before the refund.
              //
              // Do NOT read system.experience.available here. When a node carries a
              // modifier its purchase is represented by an Active Effect, so the
              // stored field holds the BASE value while the XP box shows the
              // AE-applied one - reading it logged numbers hundreds of XP off, and
              // only for modifier-bearing nodes, which is exactly what testing
              // showed. Reading it after edit mode does not help either, since edit
              // mode suspends those very effects.
              //
              // Every log entry already records the effective available AFTER its
              // operation (purchases capture it before edit mode, in
              // ItemSheetFFG._buyHandleClick), so the newest entry IS the current
              // effective value. Fall back to the stored field only for an empty or
              // malformed log.
              const newestEntry = log?.[0]?.xp;
              const effectiveAvailableBefore = Number.isFinite(Number(newestEntry?.available))
                ? Number(newestEntry.available)
                : Number(this.actor.system.experience.available) || 0;
              const effectiveTotal = Number.isFinite(Number(newestEntry?.total))
                ? Number(newestEntry.total)
                : Number(this.actor.system.experience.total) || 0;

              await item.update({ system: { [collection]: { [nodeId]: { islearned: false } } } });
              if (refundAmount > 0) {
                // Add to the stored BASE available (before the purchase effects) so the
                // refund is not offset by them.
                const newAvailable = ActorHelpers.baseExperience(this.actor).available + refundAmount;
                await this.actor.update({ system: { experience: { available: newAvailable } } });
              }
              // Close the purchase even when it paid nothing: left open, a purchase logged for 0 XP
              // kept its refund button after the node was unlearned.
              if (match) {
                match.refunded = true;
                // The log records the EFFECTIVE available (what the XP box shows), not the base.
                log.unshift({
                  action: "refunded",
                  id: undefined,
                  xp: {
                    cost: refundAmount,
                    available: effectiveAvailableBefore + refundAmount,
                    total: effectiveTotal,
                  },
                  date: logDate(),
                  description: match ? match.description : node.name,
                });
                await this.actor.setFlag("starwarsffg", "xpLog", log);
              }
              // Re-sync the modifier AEs to the node's now-unlearned state, so a stat-granting
              // talent/upgrade (e.g. Toughened, Grit) stops applying once the node is unlearned. This
              // mirrors the learn path, which syncs AE status on submit.
              await ItemHelpers.syncAEStatus(item, item.getEmbeddedCollection("ActiveEffect"));
              // If a copy of an unranked talent in another tree was suspended as a duplicate of the
              // node just refunded, re-syncing every tree lets that copy take over as the modifier
              // source (and re-checks duplicates generally).
              if (item.type === "specialization") {
                await ItemHelpers.syncActorTreeAEs(this.actor);
              }
              this.render(false);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Cancel"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Refund a base Force power (the power item itself). Refunds the XP that was paid for the base
   * power (handling the mentor discount and free grants), records it in the XP log, and removes the
   * power. The refund is blocked while any of the power's upgrades are still learned, since every
   * upgrade is reliant on being connected to the basic power.
   *
   * @param {string} itemId  The id of the forcepower item on this actor.
   */
  async _refundForcePower(itemId) {
    const item = this.actor.items.get(itemId);
    if (!item || item.type !== "forcepower") return;

    const isLearned = (v) => v === true || v === "true";

    // Connectivity guard: all upgrades hang off the basic power, so refunding it while any upgrade
    // is still learned would orphan those upgrades. Require they be refunded first.
    const upgrades = item.system?.upgrades || {};
    const learnedUpgradeNames = Object.values(upgrades)
      .filter((u) => u && isLearned(u.islearned) && u.visible !== false && u.visible !== "false" && u.name)
      .map((u) => u.name);
    if (learnedUpgradeNames.length > 0) {
      ui.notifications.warn(
        game.i18n.format("SWFFG.Actors.Sheets.Refund.WouldOrphan", { talents: learnedUpgradeNames.join(", ") })
      );
      return;
    }

    // Find the XP-log entry that paid for this base power (drag-and-drop purchase). The description
    // is `<localized drag-and-drop> forcepower <name>` with an optional mentor-discount suffix.
    const log = this.actor.getFlag("starwarsffg", "xpLog") || [];
    const match = log.find((e) =>
      e.action === "purchased" &&
      !e.refunded &&
      typeof e.description === "string" &&
      e.description.includes(`forcepower ${item.name}`)
    );
    const refundAmount = match ? (parseInt(match.xp.cost, 10) || 0) : 0;

    DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Refund.ConfirmText", { talent: item.name, cost: refundAmount })}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-solid fa-check",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
              if (!this.actor.verifyEditModeIsNotEnabled()) return;

              // Effective (sheet-visible) XP before the refund.
              //
              // Do NOT read system.experience.available here. When a node carries a
              // modifier its purchase is represented by an Active Effect, so the
              // stored field holds the BASE value while the XP box shows the
              // AE-applied one - reading it logged numbers hundreds of XP off, and
              // only for modifier-bearing nodes, which is exactly what testing
              // showed. Reading it after edit mode does not help either, since edit
              // mode suspends those very effects.
              //
              // Every log entry already records the effective available AFTER its
              // operation (purchases capture it before edit mode, in
              // ItemSheetFFG._buyHandleClick), so the newest entry IS the current
              // effective value. Fall back to the stored field only for an empty or
              // malformed log.
              const newestEntry = log?.[0]?.xp;
              const effectiveAvailableBefore = Number.isFinite(Number(newestEntry?.available))
                ? Number(newestEntry.available)
                : Number(this.actor.system.experience.available) || 0;
              const effectiveTotal = Number.isFinite(Number(newestEntry?.total))
                ? Number(newestEntry.total)
                : Number(this.actor.system.experience.total) || 0;

              if (refundAmount > 0) {
                // Add to the stored BASE available (before the purchase effects) so the
                // refund is not offset by them.
                const newAvailable = ActorHelpers.baseExperience(this.actor).available + refundAmount;
                await this.actor.update({ system: { experience: { available: newAvailable } } });
              }
              // Close the purchase even when it paid nothing (see _refundTreeFromLog).
              if (match) {
                match.refunded = true;
                // The log records the EFFECTIVE available (what the XP box shows), not the base.
                log.unshift({
                  action: "refunded",
                  id: undefined,
                  xp: {
                    cost: refundAmount,
                    available: effectiveAvailableBefore + refundAmount,
                    total: effectiveTotal,
                  },
                  date: logDate(),
                  description: match ? match.description : `forcepower ${item.name}`,
                });
                await this.actor.setFlag("starwarsffg", "xpLog", log);
              }
              // Removing the base power removes the power entirely (it is the root of the tree).
              await this.actor.deleteEmbeddedDocuments("Item", [itemId]);
              this.render(false);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Cancel"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Refund a base signature ability (the ability item itself). Refunds the XP that was paid for the
   * base ability (handling free grants), records it in the XP log, and removes the ability. The
   * refund is blocked while any of the ability's upgrades are still learned, since every upgrade is
   * reliant on being connected (directly or transitively) to the base ability.
   *
   * @param {string} itemId  The id of the signatureability item on this actor.
   */
  async _refundSignatureAbility(itemId) {
    const item = this.actor.items.get(itemId);
    if (!item || item.type !== "signatureability") return;

    const isLearned = (v) => v === true || v === "true";

    // Connectivity guard: every upgrade hangs off the base ability, so refunding it while any
    // upgrade is still learned would orphan those upgrades. Require they be refunded first.
    const upgrades = item.system?.upgrades || {};
    const learnedUpgradeNames = Object.values(upgrades)
      .filter((u) => u && isLearned(u.islearned) && u.visible !== false && u.visible !== "false" && u.name)
      .map((u) => u.name);
    if (learnedUpgradeNames.length > 0) {
      ui.notifications.warn(
        game.i18n.format("SWFFG.Actors.Sheets.Refund.WouldOrphan", { talents: learnedUpgradeNames.join(", ") })
      );
      return;
    }

    // Find the XP-log entry that paid for this base ability (drag-and-drop purchase). The
    // description is `<localized drag-and-drop> signatureability <name>`.
    const log = this.actor.getFlag("starwarsffg", "xpLog") || [];
    const match = log.find((e) =>
      e.action === "purchased" &&
      !e.refunded &&
      typeof e.description === "string" &&
      e.description.includes(`signatureability ${item.name}`)
    );
    const refundAmount = match ? (parseInt(match.xp.cost, 10) || 0) : 0;

    DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Refund.ConfirmText", { talent: item.name, cost: refundAmount })}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-solid fa-check",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
              if (!this.actor.verifyEditModeIsNotEnabled()) return;

              // Effective (sheet-visible) XP before the refund.
              //
              // Do NOT read system.experience.available here. When a node carries a
              // modifier its purchase is represented by an Active Effect, so the
              // stored field holds the BASE value while the XP box shows the
              // AE-applied one - reading it logged numbers hundreds of XP off, and
              // only for modifier-bearing nodes, which is exactly what testing
              // showed. Reading it after edit mode does not help either, since edit
              // mode suspends those very effects.
              //
              // Every log entry already records the effective available AFTER its
              // operation (purchases capture it before edit mode, in
              // ItemSheetFFG._buyHandleClick), so the newest entry IS the current
              // effective value. Fall back to the stored field only for an empty or
              // malformed log.
              const newestEntry = log?.[0]?.xp;
              const effectiveAvailableBefore = Number.isFinite(Number(newestEntry?.available))
                ? Number(newestEntry.available)
                : Number(this.actor.system.experience.available) || 0;
              const effectiveTotal = Number.isFinite(Number(newestEntry?.total))
                ? Number(newestEntry.total)
                : Number(this.actor.system.experience.total) || 0;

              if (refundAmount > 0) {
                const newAvailable = ActorHelpers.baseExperience(this.actor).available + refundAmount;
                await this.actor.update({ system: { experience: { available: newAvailable } } });
              }
              // Close the purchase even when it paid nothing (see _refundTreeFromLog).
              if (match) {
                match.refunded = true;
                log.unshift({
                  action: "refunded",
                  id: undefined,
                  xp: {
                    cost: refundAmount,
                    available: effectiveAvailableBefore + refundAmount,
                    total: effectiveTotal,
                  },
                  date: logDate(),
                  description: match ? match.description : `signatureability ${item.name}`,
                });
                await this.actor.setFlag("starwarsffg", "xpLog", log);
              }
              // Removing the base ability removes the ability entirely (it is the root of the tree).
              await this.actor.deleteEmbeddedDocuments("Item", [itemId]);
              this.render(false);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Cancel"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Refund a purchased specialization: return the XP its purchase entry recorded, log the refund
   * and remove the specialization. Blocked while any talent in its tree is still learned, as the
   * base power and ability refunds are: those talents were bought through this tree and are refunded
   * from the log first.
   *
   * @param {string} itemId  The id of the specialization item on this actor.
   */
  async _refundSpecialization(itemId) {
    const item = this.actor.items.get(itemId);
    if (!item || item.type !== "specialization") return;

    const isLearned = (v) => v === true || v === "true";
    const learnedTalentNames = Object.values(item.system?.talents || {})
      .filter((t) => t && isLearned(t.islearned) && t.name)
      .map((t) => t.name);
    if (learnedTalentNames.length > 0) {
      ui.notifications.warn(
        game.i18n.format("SWFFG.Actors.Sheets.Refund.WouldOrphan", { talents: learnedTalentNames.join(", ") })
      );
      return;
    }

    // What its Career Powers pick gave free goes back first, or a refund would leave it behind.
    const freePowers = CareerPowers.heldChoices(item);
    if (freePowers.length) {
      ui.notifications.warn(game.i18n.format("SWFFG.CareerPowers.RefundFirst", { source: item.name, powers: freePowers.join(", ") }));
      return;
    }

    // The purchase entry ends with the name (`new specialization <name>` or `<drag-and-drop>
    // specialization <name>`). Match the END: a talent bought in this tree is logged as
    // `specialization <name> upgrade <talent>`, which a plain substring test would also hit.
    const log = this.actor.getFlag("starwarsffg", "xpLog") || [];
    const match = log.find((e) =>
      e.action === "purchased" &&
      !e.refunded &&
      typeof e.description === "string" &&
      e.description.endsWith(`specialization ${item.name}`)
    );
    const refundAmount = match ? (parseInt(match.xp.cost, 10) || 0) : 0;

    DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Refund.ConfirmText", { talent: item.name, cost: refundAmount })}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-solid fa-check",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
              if (!this.actor.verifyEditModeIsNotEnabled()) return;

              // The newest log entry holds the effective (sheet-visible) available XP - see
              // _refundForcePower for why the stored field cannot be used.
              const newestEntry = log?.[0]?.xp;
              const effectiveAvailableBefore = Number.isFinite(Number(newestEntry?.available))
                ? Number(newestEntry.available)
                : Number(this.actor.system.experience.available) || 0;
              const effectiveTotal = Number.isFinite(Number(newestEntry?.total))
                ? Number(newestEntry.total)
                : Number(this.actor.system.experience.total) || 0;

              if (refundAmount > 0) {
                const newAvailable = ActorHelpers.baseExperience(this.actor).available + refundAmount;
                await this.actor.update({ system: { experience: { available: newAvailable } } });
              }
              // Close the purchase even when it paid nothing (see _refundTreeFromLog).
              if (match) {
                match.refunded = true;
                log.unshift({
                  action: "refunded",
                  id: undefined,
                  xp: {
                    cost: refundAmount,
                    available: effectiveAvailableBefore + refundAmount,
                    total: effectiveTotal,
                  },
                  date: logDate(),
                  description: match ? match.description : `specialization ${item.name}`,
                });
                await this.actor.setFlag("starwarsffg", "xpLog", log);
              }
              await this.actor.deleteEmbeddedDocuments("Item", [itemId]);
              this.render(false);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Cancel"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Remove skill from skill list
   * @param  {object} a - Event object
   */
  async _onRemoveSkill(a) {
    const ability = $(a).data("ability");
    const isCustom = $(a).data("custom");
    if (!isCustom) {
      ui.notifications.info("You can only remove custom skills");
      return;
    }
    await this.object.update({ [`system.skills.-=${ability}`]: null });
  }

  /**
   * Set skill as a skill available in the initiative dialog
   * @param  {object} a - Event object
   */
  _onInitiativeSkill(a) {
    const skill = $(a).data("ability");
    let updateData = {};

    let useSkillForInitiative = false;
    if (!this.object.system.skills[skill]?.useForInitiative) {
      useSkillForInitiative = true;
    }

    foundry.utils.setProperty(updateData, `system.skills.${skill}.useForInitiative`, useSkillForInitiative);
    this.object.update(updateData);
  }

  /**
   * Listen for click events on a filter control to modify the selected filter option.
   * @param {MouseEvent} event    The originating left click event
   * @private
   */
  async _onClickFilterControl(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const filters = this._filters.skills;
    var filter = a.id;
    $(a).prop("checked", true);
    filters.filter = filter;
    await this._onSubmit(event, { render: true });
  }
  /* -------------------------------------------- */

  /** @override */
  async _updateObject(event, formData, { render = false } = {}) {
    const actorUpdate = ActorHelpers.updateActor.bind(this);
    // Save persistent sheet height and width for future use.
    this.sheetWidth = this.position.width;
    this.sheetHeight = this.position.height;

    // A save sends every field of the sheet. A money box nobody typed in is left out: money that arrived since the
    // sheet was drawn (another character's payment, a shop) would be overwritten with the old balance.
    for (const input of this.form?.querySelectorAll('input[name^="data.currency."]') ?? []) {
      if (input.value === input.defaultValue) delete formData[input.name];
    }

    await actorUpdate(event, formData, { render });
  }

  /**
   * Drag Event function for creating Hotbar macros for skill rolls
   * @param  {} event
   */
  _onSkillDragStart(event) {
    const li = event.currentTarget;

    $(event.currentTarget).attr("data-item-actorid", this.actor.id);
    const skill = li.dataset.ability;
    const characteristic = li.dataset.characteristic;

    if (skill && characteristic) {
      const dragData = {
        type: "CreateMacro",
        actorId: this.actor.id,
        data: {
          skill,
          characteristic,
          type: "skill",
        },
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      return true;
    }
    return false;
  }

  /**
   * The drag data of an inventory row: core's own ({type: "Item", uuid}), so every drop target that takes
   * an item takes it (module windows, journals, the sidebar), plus a marker our own sheets read to copy or
   * sort the item instead. Do not add a `data` field: core's Item.fromDropData would build a loose item
   * from it and ignore the uuid.
   * @param {Item} item
   * @returns {object}
   */
  _transferDragData(item) {
    const dragData = { ...item.toDragData(), ffgTransfer: true, actorId: this.actor.id };
    if (this.actor.isToken) dragData.tokenId = this.actor.token.id;
    return dragData;
  }

  /**
   * Drag Event function for transferring items between owned actors
   * @param  {Object} event
   */
  _onTransferItemDragStart(event) {
    const li = event.currentTarget;

    $(event.currentTarget).attr("data-item-actorid", this.actor.id);

    const item = this.actor.items.get(li.dataset.itemId);

    // The transfer drag selector (".items-list .item") also matches rows that are not owned
    // items on this actor - e.g. talents granted by a specialization or composite crew rows.
    // Those have nothing to transfer or sort, so bail out instead of dereferencing undefined.
    if (!item) return false;

    // limit transfer on personal weapons/armour/gear, plus ship weapons and attachments (copied between vehicles)
    if (["weapon", "armour", "gear", "shipweapon", "shipattachment", "itemattachment"].includes(item.type)) {
      event.dataTransfer.setData("text/plain", JSON.stringify(this._transferDragData(item)));

      // Build a clean drag image: a clone of the row without the (absolutely-positioned,
      // hover-visible) restricted/info tooltips, which otherwise bloat the default drag ghost
      // so it appears to contain many rows.
      try {
        const ghost = li.cloneNode(true);
        ghost.querySelectorAll(".tooltip2, .tooltip").forEach((t) => t.remove());
        ghost.style.position = "absolute";
        ghost.style.top = "-2000px";
        ghost.style.left = "0";
        ghost.style.width = `${li.offsetWidth}px`;
        ghost.style.pointerEvents = "none";
        document.body.appendChild(ghost);
        event.dataTransfer.setDragImage(ghost, 10, 10);
        setTimeout(() => ghost.remove(), 0);
      } catch (err) {
        // non-fatal: fall back to the browser default drag image
      }
    } else {
      return false;
    }
  }

  _canDragStart(selector) {
    return this.options.editable && this.actor.isOwner;
  }

  _canDragDrop(selector) {
    return true;
  }

  /**
   * Drop Event function for copying items between actors.
   *
   * Dragging a row onto another sheet COPIES the item: the original stays on the source
   * actor. Moving an item from one character to another is the job of the give/trade flow
   * (`StackHelpers.promptTrade`), which asks the recipient to accept and only then removes
   * the source item.
   *
   * @param  {Object} event
   */
  async _onTransferItemDrop(event) {
    // Try to extract the data
    let data;
    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (!data.ffgTransfer) return;
    } catch (err) {
      return false;
    }

    // Two DragDrop controllers can see the same drop: the trading one bound to
    // `.sheet-body` in activateListeners, and the sheet-root one whose `_onDrop` routes
    // `ffgTransfer` payloads back here. Core's DragDrop#_handleDrop only calls
    // preventDefault(), so the drop still bubbles from `.sheet-body` to the root form and
    // this ran TWICE for any drop inside the body -- creating the item twice on the target.
    // Claim the event for whichever handler sees it first.
    if (event._ffgTransferHandled) return;
    event._ffgTransferHandled = true;
    event.stopPropagation();

    const item = await fromUuid(data.uuid);
    if (!item) return false;

    // Ship weapons are copied from one vehicle to another only (or onto an Adversary Sheet, which
    // lists them). enforceActorItemRules would refuse the create too; checking here first skips the
    // copy attempt and its logged error.
    if (["shipweapon", "shipattachment"].includes(item.type) && !ActorSheetFFG.acceptsVehicleItems(this.actor)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.DragDrop.ShipWeaponVehicleOnly"));
      return false;
    }

    // Dropped back onto the same actor: reorder the inventory item rather than no-op.
    if (data.actorId === this.actor.id) {
      // ammo dropped on a weapon's row is loaded in it (integrations/special-ammo.js)
      const weapon = SpecialAmmo.rowWeapon(event, item, this.actor);
      if (weapon) return SpecialAmmo.dropOn(weapon, item);
      return this._onSortInventoryItem(event, item);
    }

    try {
      // Copy only -- the source actor keeps its item. See the note above about trading.
      await this.actor.createEmbeddedDocuments("Item", [item.toObject()]);
    } catch (err) {
      CONFIG.logger.error(`Error copying item between actors.`, err);
    }
  }

  /**
   * Reorder an inventory item within the same actor based on where it was dropped.
   * Reordering is constrained to items of the same type (weapons, armour, and gear are
   * rendered as separate lists), and persisted via the document "sort" field which the
   * sheet now renders in order.
   * @param {DragEvent} event - the drop event
   * @param {Object} itemData - the dragged item's data (must include _id)
   * @returns {Promise<Document[]>|undefined}
   * @private
   */
  async _onSortInventoryItem(event, itemData) {
    if (!this.actor.verifyEditModeIsNotEnabled()) return;

    const source = this.actor.items.get(itemData?._id);
    if (!source) return;

    // Resolve the row the item was dropped onto
    const dropTarget = event?.target?.closest?.("li.item[data-item-id]");
    const targetId = dropTarget?.dataset?.itemId;
    const target = targetId ? this.actor.items.get(targetId) : null;

    // Nothing to do if dropped on itself, on empty space, or onto a different item type
    if (!target || target.id === source.id || target.type !== source.type) return;

    // Decide whether to drop before or after the target based on where in the row the
    // pointer landed: top half inserts before, bottom half inserts after. This keeps
    // dragging up and down symmetric and makes the last slot reachable (falls back to
    // "insert before" if the pointer position can't be determined).
    let insertAfter = false;
    const rect = dropTarget.getBoundingClientRect?.();
    if (rect && typeof event?.clientY === "number") {
      insertAfter = (event.clientY - rect.top) > (rect.height / 2);
    }

    // Current display order for this item type (matches getData ordering)
    const ordered = this.actor.items
      .filter((i) => i.type === source.type)
      .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));

    // Remove the source and re-insert it relative to the drop target
    const reordered = ordered.filter((i) => i.id !== source.id);
    const targetIndex = reordered.findIndex((i) => i.id === target.id);
    reordered.splice(targetIndex + (insertAfter ? 1 : 0), 0, source);

    // Re-number sort values with spacing so subsequent inserts have room
    const density = CONST.SORT_INTEGER_DENSITY ?? 100000;
    const updates = reordered.map((item, index) => ({ _id: item.id, sort: (index + 1) * density }));
    return this.actor.updateEmbeddedDocuments("Item", updates);
  }

  /**
   * Open dialog for popout editor
   * @param  {Object} event
   */
  _onPopoutEditor(event) {
    event.preventDefault();
    const a = event.currentTarget.parentElement;
    const label = a.dataset.label;
    const key = a.dataset.target;

    const parent = $(a.parentElement);
    const parentPosition = $(parent).offset();

    const windowHeight = parseInt($(parent).height(), 10) + 100 < 200 ? 200 : parseInt($(parent).height(), 10) + 100;
    const windowWidth = parseInt($(parent).width(), 10) < 320 ? 320 : parseInt($(parent).width(), 10);
    const windowLeft = parseInt(parentPosition.left, 10);
    const windowTop = parseInt(parentPosition.top, 10);

    const title = a.dataset.label ? `Editor for ${this.object.name}: ${label}` : `Editor for ${this.object.name}`;

    new PopoutEditor(this.object, {
      name: key,
      title: title,
      height: windowHeight,
      width: windowWidth,
      left: windowLeft,
      top: windowTop,
    }).render(true);
  }

  /**
   * Adjust the Force Presence balance-point scale. Dark points are tracked from the left edge and
   * light points from the right. Clicking a button adds a point on that side: it converts a neutral
   * point if one exists, otherwise (when the scale is full) it converts one point from the opposite
   * side, shifting the balance. Right-click removes a point from that side, returning it to neutral.
   * All paths keep dark + light within the configured maximum.
   * @param {"dark"|"light"} side - which end of the scale the pressed button represents
   * @param {number} delta - +1 for a left-click (add), -1 for a right-click (remove)
   * @param {Event} event - the originating click/contextmenu event
   */
  async _onForcePresenceAdjust(side, delta, event) {
    event.preventDefault();
    const fp = this.actor.system.forcePresence || {};
    const max = Number(fp.max) || 10;
    let dark = Math.max(0, Math.min(Number(fp.dark) || 0, max));
    let light = Math.max(0, Math.min(Number(fp.light) || 0, max));
    if (dark + light > max) {
      light = max - dark;
    }
    const neutral = max - dark - light;

    if (delta > 0) {
      // Add a point on the pressed side. Prefer flipping a neutral point; if none remain, flip one
      // point from the opposite side instead. If the whole scale already belongs to this side, the
      // click is a no-op.
      if (side === "dark") {
        if (neutral > 0) {
          dark += 1;
        } else if (light > 0) {
          light -= 1;
          dark += 1;
        } else {
          return;
        }
      } else {
        if (neutral > 0) {
          light += 1;
        } else if (dark > 0) {
          dark -= 1;
          light += 1;
        } else {
          return;
        }
      }
    } else {
      // Right-click: return a point on the pressed side to neutral.
      if (side === "dark" && dark > 0) {
        dark -= 1;
      } else if (side === "light" && light > 0) {
        light -= 1;
      } else {
        return;
      }
    }

    await this.actor.update({
      system: { forcePresence: { dark, light, max } },
    });

    await this._reconcileMysticAlignmentEffects(dark, light);
  }

  /**
   * Create or remove the Mystic Alignment threshold Active Effects to match the current balance
   * point counts. At 7+ Dark Side points the character gains a "Dark Side Alignment" effect
   * (strain threshold -2, wound threshold +2); at 7+ Light Side points a "Light Side Alignment"
   * effect (strain threshold +2). Effects are identified by a flag, so renaming them won't break
   * reconciliation, and they're toggleable/visible on the actor's Effects tab like any other AE.
   * @param {number} dark - current dark side balance point count
   * @param {number} light - current light side balance point count
   */
  async _reconcileMysticAlignmentEffects(dark, light) {
    const want = { dark: dark >= 7, light: light >= 7 };

    // Collect ALL effects per side, not just the last one seen. A single slot per tag made
    // duplicates invisible to reconciliation, so an actor that had accumulated several (see the
    // binding note in activateListeners) could never be cleaned up: each pass deleted one and the
    // rest kept inflating the threshold. Keeping the full list lets this converge in one pass.
    const have = {};
    for (const effect of this.actor.effects) {
      const tag = effect.getFlag("starwarsffg", "mysticAlignment");
      if (tag) {
        (have[tag] ??= []).push(effect);
      }
    }

    // Only target thresholds this actor actually has. Rivals, for example, have a wound threshold
    // but no strain threshold, so the strain change is omitted for them (and a Light Side effect
    // that would end up with no changes is skipped entirely).
    const hasStrain = !!this.actor.system?.stats?.strain;
    const hasWounds = !!this.actor.system?.stats?.wounds;
    const ADD = AE_MODES.ADD;

    const darkChanges = [];
    if (hasStrain) darkChanges.push({ key: "system.stats.strain.max", mode: ADD, value: -2 });
    if (hasWounds) darkChanges.push({ key: "system.stats.wounds.max", mode: ADD, value: 2 });

    const lightChanges = [];
    if (hasStrain) lightChanges.push({ key: "system.stats.strain.max", mode: ADD, value: 2 });

    const definitions = {
      dark: {
        name: game.i18n.localize("SWFFG.MysticAlignmentDarkEffect"),
        img: "systems/starwarsffg/images/dice/starwars/darkside.png",
        changes: darkChanges,
        flags: { starwarsffg: { mysticAlignment: "dark" } },
      },
      light: {
        name: game.i18n.localize("SWFFG.MysticAlignmentLightEffect"),
        img: "systems/starwarsffg/images/dice/starwars/lightside.png",
        changes: lightChanges,
        flags: { starwarsffg: { mysticAlignment: "light" } },
      },
    };

    const toCreate = [];
    const toDelete = [];
    for (const side of ["dark", "light"]) {
      // Only want an effect if the threshold is reached AND it would actually modify something.
      const wanted = want[side] && definitions[side].changes.length > 0;
      const existing = have[side] ?? [];
      if (wanted && existing.length === 0) {
        toCreate.push(definitions[side]);
      } else if (wanted && existing.length > 1) {
        // Keep one, discard the surplus.
        toDelete.push(...existing.slice(1).map((e) => e.id));
      } else if (!wanted) {
        toDelete.push(...existing.map((e) => e.id));
      }
    }

    // Drop ids the collection no longer holds. Deleting an already-deleted embedded document
    // rejects, and an unhandled rejection here would abort the create pass below.
    const deleteIds = [...new Set(toDelete)].filter((id) => this.actor.effects.has(id));
    if (deleteIds.length) {
      await this.actor.deleteEmbeddedDocuments("ActiveEffect", deleteIds);
    }
    if (toCreate.length) {
      await this.actor.createEmbeddedDocuments("ActiveEffect", toCreate);
    }
  }

  /**
   * Creates two even columns of skills for display while also sorting them.
   * @param  {Object} data
   */
  _createSkillColumns(data) {
    const numberSkills = Object.values(data.data.skills).length;
    const totalRows = numberSkills + Object.values(data.data.skilltypes).length;

    let colRowCount = Math.ceil(totalRows / 2.0);

    const cols = [[], []];

    let currentColumn = 0;
    let rowsLeft = colRowCount;

    data.data.skilltypes.forEach((type) => {
      // filter and sort skills for current skill category
      let sortFunction = (a, b) => {
        if (a.toLowerCase() > b.toLowerCase()) return 1;
        if (a.toLowerCase() < b.toLowerCase()) return -1;
        return 0;
      };
      if (game.settings.get("starwarsffg", "skillSorting")) {
        sortFunction = (a, b) => {
          return data.data.skills[a].label.localeCompare(data.data.skills[b].label, game.i18n.lang);
        };
      }

      const skills = Object.keys(data.data.skills)
        .filter((s) => data.data.skills[s].type === type.type)
        .sort(sortFunction);

      // if the skill list is larger that the column row count then take into account the added header row.
      if (skills.length >= colRowCount) {
        if (skills.length - colRowCount > 2) {
          colRowCount = Math.ceil((totalRows + 1) / 2.0);
          rowsLeft = colRowCount;
        } else {
          colRowCount = skills.length + 1;
          rowsLeft = colRowCount;
        }
      }

      cols[currentColumn].push({ id: "header", ...type });
      rowsLeft -= 1;
      skills.forEach((s, index) => {
        cols[currentColumn].push({ name: s, ...data.data.skills[s] });
        rowsLeft -= 1;
        if (rowsLeft <= 0 && currentColumn === 0) {
          currentColumn += 1;
          rowsLeft = colRowCount;

          if (index + 1 < skills.length) {
            cols[currentColumn].push({ id: "header", ...type });
            rowsLeft -= 1;
          }
        }
      });
    });

    return cols;
  }

  async _buyCore(event) {
    if(!this.actor.verifyEditModeIsNotEnabled()) return;

    const action = $(event.target).data("buy-action");
    const template = "systems/starwarsffg/templates/dialogs/ffg-confirm-purchase.html";
    let content;
    const availableXP = this.object.system.experience.available;
    const totalXP = this.object.system.experience.total;
    let itemType;
    const groups = [];
    if (action === "specialization") {
      const inCareer = this.object.items.find(i => i.type === "career")?.system?.specializations;
      if (!inCareer) {
        ui.notifications.warn("Could not locate any specializations in your career! Please define them first");
        return;
      }
      const inCareerNames = Object.values(inCareer).map(i => i.name);
      // An Items directory copy of the same name is sold in place of the compendium entry, as Force
      // powers already were: a tree edited there reaches later buyers too (ItemHelpers.worldCopies).
      const copies = ItemHelpers.worldCopies("specialization");
      const unclear = new Set();
      const copyOf = (name) => {
        const copy = copies.get(name);
        if (copy === null) unclear.add(name);
        return copy ?? null;
      };
      const inCareerOffers = Object.fromEntries(Object.entries(inCareer).map(([key, entry]) => {
        const copy = copyOf(entry?.name);
        return [key, copy ? { ...entry, id: copy.id, source: copy.uuid } : entry];
      }));
      const sources = game.settings.get("starwarsffg", "specializationCompendiums").split(",");
      let outCareer = [];
      let universal = [];
      const listedCopies = new Set();
      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        const items = await pack.getDocuments();
        for (const packItem of items) {
          if (inCareerNames.includes(packItem.name)) continue;
          const copy = copyOf(packItem.name);
          // Two specialization compendiums holding one name would list the same copy twice.
          if (copy && listedCopies.has(copy.id)) continue;
          if (copy) listedCopies.add(copy.id);
          const item = copy ?? packItem;
          (item.system.universal ? universal : outCareer).push({
            name: item.name,
            id: item.id,
            source: item.uuid,
          });
        }
      }
      ItemHelpers.warnUnclearCopies(unclear);
      outCareer = sortDataBy(outCareer, "name");
      universal = sortDataBy(universal, "name");
      const baseCost = (this.object.items.filter(i => i.type === "specialization").length + 1) * 10;
      if (baseCost > availableXP) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
        return;
      }
      itemType =  game.i18n.localize("TYPES.Item.specialization");
      groups.push("Universal");
      groups.push("In Career");
      groups.push("Out of Career");
      content = await foundry.applications.handlebars.renderTemplate(template, { inCareer: inCareerOffers, outCareer, universal, baseCost, increasedCost: baseCost, itemType: itemType, itemCategory: "specialization", groups: groups });
    } else if (action === "signatureability") {
      const sources = game.settings.get("starwarsffg", "signatureAbilityCompendiums").split(",");
      // Checked before the career is read: the check further down came too late, and a character
      // with no career threw here instead of being told it needs one.
      const career = this.object.items.find(i => i.type === "career");
      if (!career) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CareerNotSet"));
        return;
      }
      const rawSelectableItems = career.system.signatureabilities;
      const sigAbilityNames = Object.values(rawSelectableItems).map(i => i.name);
      let selectableItems = [];
      // pull items out of the world: the Items directory copy of the same name (ItemHelpers.worldCopies),
      // else one that kept the career link's id. Only the id was tried before, which a copy made
      // without keeping the compendium id never matched.
      const copies = ItemHelpers.worldCopies("signatureability");
      const unclear = new Set();
      for (const itemId of Object.keys(rawSelectableItems)) {
        const item = rawSelectableItems[itemId];
        const copy = copies.get(item.name);
        let retrievedItem = copy ?? game.items.get(item.id);
        if (copy === null && !retrievedItem) unclear.add(item.name);
        if (retrievedItem) {
          selectableItems.push({
            name: retrievedItem.name,
            id: retrievedItem.id,
            source: retrievedItem.uuid,
            cost: parseInt(retrievedItem.system.base_cost),
          });
        }
      }
      // pull items out of compendiums
      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        const items = await pack.getDocuments();
        for (const item of items) {
          // a world copy (possibly customised) takes precedence; listing both showed every ability twice
          if (sigAbilityNames.includes(item.name) && !selectableItems.some((s) => s.name === item.name)) {
            selectableItems.push({
              name: item.name,
              id: item.id,
              source: item.uuid,
              cost: parseInt(item.system.base_cost),
            });
          }
        }
      }
      ItemHelpers.warnUnclearCopies(unclear);
      if (selectableItems.length === 0) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SA.NotSet"));
        return;
      }
      // filter purchasable signature abilities to those where the required specialization upgrades have been purchased
      // filter specializations to those within the career
      const permittedSpecializations = Object.values(career.system.specializations).map(i => i.name);
      const matchingSpecializations = this.object.items.filter(i => i.type === "specialization" && permittedSpecializations.includes(i.name));
      if (!matchingSpecializations.length) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Career.Specializations.NotSet"));
        return;
      }
      // loop through signature abilities and build a map of required upgrades
      let newSelectableItems = [];
      for (const selectableItem of selectableItems) {
        const fullItem = fromUuidSync(selectableItem.source);
        // check if any specializations match the required upgrades, discarding them if they do not
        let match;
        for (const specialization of matchingSpecializations) {
          match = true;
          for (let i = 0; i < 4; i++) {
            // if the upgrade is required, and we don't have it learned, this is not a match
            // Tree flags can be "true"/"false" strings in imported data; a raw test treats "false" as learned.
            if (fullItem.system.uplink_nodes[`uplink${i}`] && !TalentTree._bool(specialization.system.talents[`talent${i + 16}`]?.islearned)) {
              match = false;
              break;
            }
          }
          if (match) {
            // if any specialization matches the required upgrades, do not check further specializations
            newSelectableItems.push(selectableItem);
            break;
          }
        }
      }
      if (newSelectableItems.length === 0) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SA.NoMatch"));
        return;
      }

      // update the list with the filtered list
      selectableItems = newSelectableItems;

      selectableItems = sortDataBy(selectableItems, "name");
      itemType = game.i18n.localize("TYPES.Item.signatureability");
      content = await foundry.applications.handlebars.renderTemplate(template, { selectableItems, itemType: itemType, itemCategory: "signatureability" });
    } else if (action === "forcepower") {
      const sources = game.settings.get("starwarsffg", "forcePowerCompendiums").split(",");
      let selectableItems = [];
      const worldItems = game.items.filter(i => i.type === "forcepower");
      for (const worldItem of worldItems) {
        selectableItems.push({
          name: worldItem.name,
          id: worldItem.id,
          source: worldItem.uuid,
          cost: CareerPowers.price(this.actor, worldItem).cost,
          careerPower: CareerPowers.isCareerPower(this.actor, worldItem.name),
          requiredForceRating: parseInt(worldItem.system.required_force_rating),
        });
        addIfNotExist(groups, parseInt(worldItem.system.required_force_rating));
      }
      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        const items = await pack.getDocuments();
        for (const item of items) {
          // a world copy (possibly customised) takes precedence; listing both showed every power twice
          if (selectableItems.some((s) => s.name === item.name)) continue;
          selectableItems.push({
            name: item.name,
            id: item.id,
            source: item.uuid,
            cost: CareerPowers.price(this.actor, item).cost,
            careerPower: CareerPowers.isCareerPower(this.actor, item.name),
            requiredForceRating: parseInt(item.system.required_force_rating),
          });
          addIfNotExist(groups, parseInt(item.system.required_force_rating));
        }
      }
      selectableItems = sortDataBy(selectableItems, "name");
      itemType = game.i18n.localize("TYPES.Item.forcepower");
      groups.sort();
      content = await foundry.applications.handlebars.renderTemplate(template, { selectableItems, itemType: itemType, itemCategory: "forcepower", groups: groups });
    } else if (action === "talent") {
      const purchasedItems = this.object.talentList;
      const sources = game.settings.get("starwarsffg", "talentCompendiums").split(",");
      let selectableItems = [];
      const worldItems = game.items.filter(i => i.type === "talent");
      let worldItemsPack = [];
      for (const worldItem of worldItems) {
        const purchasedItem = purchasedItems.find((pItem) => pItem.name === worldItem.name)
        if(!purchasedItem || purchasedItem.isRanked) {
          worldItemsPack.push({
            name: worldItem.name,
            id: worldItem.id,
            source: worldItem.uuid,
            cost: purchasedItem?.isRanked ? worldItem.system.tier * 5 + 5 * purchasedItem.rank: worldItem.system.tier * 5,
          });
        }
      }
      worldItemsPack = sortDataBy(worldItemsPack, "name");
      selectableItems.push({pack: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Talent.WorldItemsGroup"), items: worldItemsPack});

      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        let packItems = [];
        const items = await pack.getDocuments();
        for (const item of items) {
          const purchasedItem = purchasedItems.find((pItem) => pItem.name === item.name)
          if(!purchasedItem || purchasedItem.isRanked) {
            packItems.push({
              name: item.name,
              id: item.id,
              source: item.uuid,
              cost: purchasedItem?.isRanked ? item.system.tier * 5 + 5 * purchasedItem.rank: item.system.tier * 5,
            });
          }
        }
        packItems = sortDataBy(packItems, "name");
        selectableItems.push({pack: pack.metadata.label, items: packItems});
      }
      itemType = game.i18n.localize("TYPES.Item.talent");
      content = await foundry.applications.handlebars.renderTemplate(template, { selectableItems, itemType: itemType, itemCategory: "talent" });
    } else if (action === "characteristic") {
      const characteristic = $(event.target).data("buy-characteristic");
      await this._buyCharacteristicRank(characteristic);
      return;
    } else if (action === "skill") {
      await this._buySkillRank(event.target.parentElement.parentElement.parentElement);
      return;
    } else {
      CONFIG.logger.debug(`Refusing purchase action ${action} since it is not registered`);
      return;
    }

    const dialog = DialogV2.wait({
        window: { title: game.i18n.format("SWFFG.Actors.Sheets.Purchase.DialogTitle", {itemType: itemType}) },
        classes: ["dialog", "starwarsffg"],
        content: content,
        buttons: [
          {
            action: "done",
            icon: "fa-regular fa-circle-up",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);
              if(!this.actor.verifyEditModeIsNotEnabled()) return;

              const cost = $("#ffgPurchase option:selected", that).data("cost");
              const selected_id = $("#ffgPurchase option:selected", that).data("id");
              const selected_source = $("#ffgPurchase option:selected", that).data("source");
              // The placeholder option names nothing to buy (confirming it threw on the missing item).
              if (!selected_source) return;
              // An item with no base cost listed as "( XP)" and was bought for nothing, or as NaN,
              // which the XP field stores as 0.
              if (purchaseCost(cost) === null) {
                ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NoCost"));
                return;
              }
              if (cost > availableXP) {
                ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
                return;
              }
              let purchasedItem = game.items.get(selected_id);
              if (!purchasedItem) {
                purchasedItem = await fromUuid(selected_source);
              }
              if (purchasedItem.type === "forcepower") {
                const currentForceRating = parseInt(this.actor.system.stats.forcePool.max);
                const requiredForceRating = parseInt(purchasedItem.system.required_force_rating);
                if (currentForceRating < requiredForceRating) {
                  ui.notifications.warn(game.i18n.format("SWFFG.Actors.Sheets.Purchase.FP.FRTooLow", {forceRating: currentForceRating, requiredForceRating: requiredForceRating}));
                  return;
                }
              }
              await this.object.createEmbeddedDocuments("Item", [purchasedItem]);
              const updatedAvailableXP = ActorHelpers.baseExperience(this.actor).available;
              // this does not use _spendXp as it's granting items, which AEs cannot reasonably do
              await this.object.update({
                system: {
                  experience: {
                    available: updatedAvailableXP - cost,
                  },
                },
              });
              // Carry the same refund data drag-and-drop purchases do, so the XP log offers a refund
              // for a base power, ability or specialization bought here too.
              const refundKind = ActorSheetFFG.BASE_REFUND_KINDS[purchasedItem.type];
              const discounted = purchasedItem.type === "forcepower" && CareerPowers.price(this.actor, purchasedItem).discounted;
              const note = discounted ? ` (${game.i18n.localize("SWFFG.CareerPowers.DiscountLog")})` : "";
              await xpLogSpend(game.actors.get(this.object.id), `new ${action} ${purchasedItem.name}${note}`, cost, availableXP - cost, totalXP, undefined,
                refundKind ? { kind: refundKind, name: purchasedItem.name } : undefined);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CancelPurchase"),
          },
        ],
        rejectClose: false,
      });
  }

  async _buyCharacteristicRank(characteristic) {
    // this is the current value of the characteristic (including Active Effects)
    const characteristicValue = this.actor.system.characteristics[characteristic].value;
    // this is the value without items that modify it
    const characteristicWithoutAEs =  this.object.toObject().system.characteristics[characteristic].value;

    if (characteristicValue >= game.settings.get("starwarsffg", "maxAttribute")) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Characteristic.Max"));
      return;
    }
    const availableXP = this.actor.system.experience.available;
    const totalXP = this.actor.system.experience.total;
    const cost = (characteristicValue + 1) * 10;
    if (cost > availableXP) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
      return;
    }
    const dialog = DialogV2.wait({
        window: { title: game.i18n.format("SWFFG.Actors.Sheets.Purchase.Characteristic.ConfirmTitle", {characteristic: characteristic}) },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Purchase.Characteristic.ConfirmText", {cost: cost, level: characteristicValue + 1, characteristic: characteristic})}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-regular fa-circle-up",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);
              if(!this.actor.verifyEditModeIsNotEnabled()) return;

              const statusId = await this._spendXp(`system.characteristics.${characteristic}.value`, 1, cost);
              await xpLogSpend(game.actors.get(this.object.id), `characteristic ${characteristic} level ${characteristicValue} --> ${characteristicValue + 1}`, cost, availableXP - cost, totalXP, statusId);
              await this.render(true);
            },
          },
          {
            action: "cancel",
            icon: "fas fa-cancel",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CancelPurchase"),
          },
        ],
        rejectClose: false,
      });
  }

  /**
   * Handle clicking the kill minion button
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _handleKillMinion(event) {
    event.stopPropagation();
    const target = $(event.currentTarget);
    if (target.hasClass("kill-minion")) {
      const update = getKillMinionUpdate(this.actor);
      if (update) await this.actor.update(update);
    } else if (target.hasClass("kill-group")) {
      await this.actor.update(getKillMinionGroupUpdate(this.actor));
    }
  }

  /**
   * Destroy one ship, or the whole formation, of a vehicle minion group by pushing its shared hull
   * trauma past the next ship's share (or past the group threshold).
   */
  async _handleDestroyShip(event) {
    event.stopPropagation();
    const target = $(event.currentTarget);
    let update = null;
    if (target.hasClass("destroy-ship")) {
      update = getDestroyShipUpdate(this.actor);
    } else if (target.hasClass("destroy-group")) {
      update = getDestroyShipGroupUpdate(this.actor);
    }
    if (update) await this.actor.update(update);
  }

  async _xpAdjustment(event) {
    event.preventDefault();
    event.stopPropagation();

    const content = `
    <label for="adjustAmount">${game.i18n.localize("SWFFG.XP.Adjust.Window.Amount")}</label>
    <input type="number" id="adjustAmount" name="adjustAmount" value="0" />
    <label for="adjustReason">${game.i18n.localize("SWFFG.XP.Adjust.Window.Reason")}</label>
    <input type="text" id="adjustReason" name="adjustReason" value="${game.i18n.localize("SWFFG.XP.Adjust.Window.Default")}" />
    <label for="adjustTarget">${game.i18n.localize("SWFFG.XP.Adjust.Window.Target")}</label>
    <select id="adjustTarget" name="adjustTarget">
      <option value="both" selected>${game.i18n.localize("SWFFG.XP.Adjust.Window.TargetBoth")}</option>
      <option value="available">${game.i18n.localize("SWFFG.XP.Adjust.Window.TargetAvailable")}</option>
      <option value="total">${game.i18n.localize("SWFFG.XP.Adjust.Window.TargetTotal")}</option>
    </select>
    `;

    let d = new DialogV2({
        window: { title: game.i18n.localize("SWFFG.XP.Adjust.Window.Title") },
        content: content,
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.XP.Adjust.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
            const availableXPToLog = foundry.utils.deepClone(parseInt(this.actor.system.experience.available));
            const adjustAmount = parseInt($("#adjustAmount").val());
            const adjustReason = foundry.utils.deepClone($("#adjustReason").val());
            // Which value(s) to change: "both" (default), "available" only, or "total" only.
            // Adjusting one independently lets a GM rectify a desynced available/total pair.
            const adjustTarget = $("#adjustTarget").val() || "both";
            const { available: startingAvailableXP, total: totalXP } = ActorHelpers.baseExperience(this.actor);
            const updatedAvailableXP = adjustTarget === "total" ? startingAvailableXP : startingAvailableXP + adjustAmount;
            const updatedTotalXP = adjustTarget === "available" ? totalXP : totalXP + adjustAmount;
            await this.actor.update({ 'system.experience.available': updatedAvailableXP, 'system.experience.total': updatedTotalXP });
            // Log the EFFECTIVE available (what the bar shows, after purchase active effects), not the
            // stored base read above (before the purchase effects). Only add the delta when available is targeted.
            const availableDelta = adjustTarget === "total" ? 0 : adjustAmount;
            await xpLogEarn(
              this.object,
              adjustAmount,
              availableXPToLog + availableDelta,
              updatedTotalXP,
              adjustReason,
              "Self"
            );
          },
          },
          {
            action: "two",
            icon: "fas fa-times",
            label: "Cancel",
          },
        ],
        rejectClose: false,
      });
    d.render(true);
  }

  async _xpExport(event) {
    event.preventDefault();
    event.stopPropagation();
    const existingLog = this.actor.getFlag("starwarsffg", "xpLog") ?? [];
    // Strip the ids from COPIES. getFlag hands back the live flag data, and deleting `id` there
    // removed the link from each skill/characteristic purchase to its Active Effect for the rest of
    // the session - no refund button - and for good the next time anything wrote the log back.
    const downloadLog = existingLog.map(({ id, ...entry }) => entry);
    const blob = new Blob([JSON.stringify(downloadLog)], {type: "text/plain"});
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `${this.actor.name}-xpLog.txt`;
    link.click();
    URL.revokeObjectURL(blobUrl);
  }

  async _xpImport(event) {
    event.preventDefault();
    event.stopPropagation();

    const content = `
    <label for="adjustAmount">${game.i18n.localize("SWFFG.XP.Import.Title")}</label>
    <div>
      <input type="file" name="xpLogFile" id="xpLogFile" accept=".txt" />
    </div>
    `;

    let d = new DialogV2({
        window: { title: game.i18n.localize("SWFFG.XP.Import.Title") },
        content: content,
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.XP.Import.Title"),
            default: true,
            callback: async (event, button, dialog) => {
            const fileElement = $("#xpLogFile");
            const file = fileElement[0].files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.readAsText(file, 'UTF-8');
            reader.onload = async ({ target }) => {
              let parsedLog;
              try {
                parsedLog = JSON.parse(target.result);
              } catch (err) {
                ui.notifications.error("Failed to load file contents");
                return;
              }
              if (!Array.isArray(parsedLog)) {
                ui.notifications.error("Failed to load file contents");
                return;
              }
              CONFIG.logger.debug(`Loading processed XP log: ${JSON.stringify(parsedLog)}`);
              await this.actor.setFlag("starwarsffg", "xpLog", parsedLog);
            }
            reader.onerror = function() {
              ui.notifications.error("Failed to load file contents");
            }
          },
          },
          {
            action: "two",
            icon: "fas fa-times",
            label: "Cancel",
          },
        ],
        rejectClose: false,
      });
    d.render(true);
  }

  /**
   * Performs the render that every render() call queued since the last one has been folded into.
   * Runs 100ms after the most recent call (foundry.utils.debounce takes no options object; the
   * lodash-style `{leading, maxWait}` this used to pass were silently ignored, so it was always
   * trailing-only).
   */
  debounceRender = foundry.utils.debounce(async () => {
    const pending = this._pendingRender;
    this._pendingRender = null;
    if (!pending) return;
    try {
      // A close() that lands after a render was queued must win. A trailing render scheduled by
      // a field edit -- minion sheets force render:true on wounds/quantity edits -- fires after
      // close() finished and reset its transient `_closing` flag, and would re-attach the sheet
      // the user just closed (the "minion close button does nothing" bug). `_sheetClosed` is
      // latched in close() and only cleared by a genuine (non-closing) render(), so a stray
      // trailing render bails here.
      if (!this._sheetClosed) await super.render(pending.options);
      for (const {resolve} of pending.callers) resolve(this);
    } catch (err) {
      for (const {reject} of pending.callers) reject(err);
    }
  }, 100);

  /**
   * Debounced, but still honouring ApplicationV2's render contract.
   *
   * Every call made while a render is pending is folded into that one render instead of only the
   * last call's arguments surviving: `force` is kept if ANY caller asked for it, so an
   * update-driven `render(false)` landing within 100ms can no longer swallow the `render(true)`
   * that was opening the sheet, and a partial render only stays partial if every caller asked
   * for parts. Each caller gets a promise resolving to this sheet once it has actually rendered;
   * this used to return undefined, so `await actor.sheet.render(true)` resumed before the sheet
   * existed (Monk's Combat Details stored that undefined as its combatant sheet and never
   * closed the previous one).
   * @override
   */
  render(options = {}, _options = {}) {
    // A real (re)open clears the closed latch. Auto-renders fired *during*
    // close (document.update in submit-on-close) run while `_closing` is true
    // and must NOT clear it, or they would reschedule a reopen.
    if (!this._closing) this._sheetClosed = false;
    if (typeof options === "boolean") options = {..._options, force: options};
    const pending = this._pendingRender ??= {options: {}, callers: [], allParts: false};
    const merged = pending.options;
    const force = Boolean(merged.force || options?.force);
    const priorParts = merged.parts ?? [];
    Object.assign(merged, options, {force});
    if (pending.allParts || !Array.isArray(options?.parts)) {
      pending.allParts = true;
      delete merged.parts;
    } else {
      merged.parts = [...new Set([...priorParts, ...options.parts])];
    }
    const promise = new Promise((resolve, reject) => pending.callers.push({resolve, reject}));
    this.debounceRender();
    return promise;
  }

  /** @override **/
  async close(options = {}) {
    // Latch closed so any debounced render still in flight (or one scheduled by
    // a close-time auto-render) cannot reopen the sheet. Cleared by the next
    // genuine render() above.
    this._sheetClosed = true;
    return super.close(options);
  }

  /** @override **/
  async _onSubmit(event, options = {}) {
    const formValid = event?.target?.form?.reportValidity();
    if (formValid === false) {
      return;
    }
    return await super._onSubmit(event, options);
  }

  /** Number of dots on the Death Tracker. */
  static DEATH_TRACKER_SIZE = DEATH_TRACKER_SIZE;

  /**
   * The Death Tracker's marks, one boolean per dot, read from flags.starwarsffg.deathTracker. A flag
   * rather than system data because the DataModels are generated: an undeclared system path would be
   * pruned on the next save. Anything missing or malformed reads as an empty dot.
   * @param {Actor} actor
   * @returns {boolean[]}
   */
  static deathTrackerMarks(actor) {
    return deathMarks(actor);
  }

  /**
   * Fill percentage and colour for a wounds/strain style damage track.
   * Shared by getData (initial render) and _paintVitalTrack (live updates) so
   * the two can never drift apart.
   * @param {number|string} value current
   * @param {number|string} max threshold
   * @returns {{pct: number, color: string}}
   */
  static computeVitalTrack(value, max) {
    const ratio = (Number(max) || 0) > 0 ? (Number(value) || 0) / Number(max) : 0;
    return {
      pct: Math.max(0, Math.min(100, Math.round(ratio * 100))),
      color: ratio >= 0.8 ? "#a51f17" : ratio >= 0.5 ? "#c8902e" : "#3f7d3a",
    };
  }

  /**
   * Repaint the damage track that belongs to a given stat input, reading the
   * live current/threshold values straight out of the DOM. Lets an edit show up
   * instantly without paying for a full sheet re-render.
   * @param {HTMLElement} input the changed current/threshold input
   */
  _paintVitalTrack(input) {
    const body = input?.closest?.(".ffg2-vital-body");
    const fill = body?.querySelector(".ffg2-track-fill");
    if (!fill) return;
    const name = input.getAttribute("name") || "";
    const base = name.replace(/\.(value|max)$/, "");
    const read = (suffix) => body.querySelector(`[name="${base}.${suffix}"]`)?.value;
    const { pct, color } = ActorSheetFFG.computeVitalTrack(read("value"), read("max"));
    fill.style.width = `${pct}%`;
    fill.style.background = color;
  }

  /**
   * Re-read every wounds/strain style input from the document and repaint its track.
   *
   * These fields are saved with `{ render: false }` so that a stepper click or a typed edit does
   * not rebuild the whole sheet (see the handlers in activateListeners). That option travels with
   * the update, though: it suppresses the re-render on EVERY connected client, while only the
   * client that made the edit compensates by repainting its own track. Any other copy of the sheet
   * that happened to be open was therefore left displaying the pre-edit number - and because actor
   * sheets submit on close, closing that stale sheet wrote the old value straight back over the
   * change that had just landed, snapping the token bar back with it. Called from the `updateActor`
   * hook for updates that came from another client with the re-render suppressed.
   */
  syncVitalInputs() {
    const form = this.form;
    if (!form) return;
    for (const input of form.querySelectorAll('input[name^="data.stats."]')) {
      const name = input.getAttribute("name") || "";
      if (!/\.(value|max)$/.test(name)) continue;
      // Never overwrite the field the user currently has the caret in: they are part-way through
      // typing a value that has not been committed yet.
      if (input === document.activeElement) continue;
      // Sheet inputs are still named with the pre-v10 `data.` prefix; the submit pipeline maps
      // that to `system.` (migrateDataToSystem), so do the same to read the value back.
      const current = foundry.utils.getProperty(this.actor, name.replace(/^data\./, "system."));
      if (current === undefined || current === null) continue;
      if (String(input.value) !== String(current)) input.value = String(current);
      this._paintVitalTrack(input);
    }
  }

  /**
   * An update that only moves wounds / strain / hull trauma / system strain is shown by re-syncing those inputs
   * and their damage tracks instead of rebuilding the sheet. The sheet's own steppers already save with
   * `render: false`, but damage from anywhere else (Apply Damage on a chat card, the token HUD's bars, crit
   * automation, a macro) re-rendered every open copy of the sheet: all ten tabs, ~2,500 elements, ~190 ms on a fast
   * PC in both Firefox and Chromium, on every client that had it open. Nothing else on the sheet shows these values
   * (the *OverThreshold derived stats appear in no template). Minions and vehicle groups still render, for the same
   * reason as in activateListeners: their counts and group skills derive from these values.
   * @inheritDoc
   */
  _canRender(options) {
    if (super._canRender(options) === false) return false;
    if (this.rendered && options?.renderContext === "updateActor" && ActorSheetFFG.isVitalOnlyChange(options.renderData)
      && this.actor?.type !== "minion" && !isVehicleGroup(this.actor)) {
      this.syncVitalInputs();
      return false;
    }
  }

  /**
   * Whether an actor update diff changes nothing but vital stat values/thresholds (bookkeeping keys aside).
   * @param {object} changed  the update diff core passes as renderData
   * @returns {boolean}
   */
  static isVitalOnlyChange(changed) {
    if (!changed || (typeof changed !== "object")) return false;
    const keys = Object.keys(foundry.utils.flattenObject(changed)).filter((k) => (k !== "_id") && !k.startsWith("_stats."));
    return (keys.length > 0) && keys.every((k) => /^system\.stats\.(wounds|strain|hullTrauma|systemStrain)\.(value|max)$/.test(k));
  }

  // _handleSourceControl / _handleTagControl: the V1 Dialog overrides that used
  // to live here were deleted in the V2 conversion; the FFGDocumentSheet base
  // provides DialogV2 versions (same lang keys, same update shape) with a
  // single-instance guard, shared by item and actor sheets.
}

/**
 * Sort an array of dicts by a key. Totally not AI generated. But it works :)
 * @param data
 * @param byKey
 * @returns {*}
 */
export function sortDataBy(data, byKey) {
 return data.sort((a, b) => {
    if (a[byKey] < b[byKey]) {
      return -1;
    }
    if (a[byKey] > b[byKey]) {
      return 1;
    }
    return 0;
 });
}

/**
 * Add an element to an array only if it isn't already present in that array
 * @param array
 * @param element
 * @returns {*}
 */
export function addIfNotExist(array, element) {
  let index = array.indexOf(element);
  // Check if the object with the specified property value exists in the array
  if (index === -1) {
    // If not found, push a new object with the desired properties
    array.push(element);
  }
  return array;
}

// Registered once per client, at load - see ActorSheetFFG.enforceActorItemRules.
Hooks.on("preCreateItem", (...args) => ActorSheetFFG.enforceActorItemRules(...args));
