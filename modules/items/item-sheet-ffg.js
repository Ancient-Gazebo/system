import PopoutEditor from "../popout-editor.js";
import { FFGDocumentSheet } from "../apps/ffg-document-sheet.js";
import Helpers from "../helpers/common.js";
import { preparedSystemCopy } from "../datamodels/sheet-data.js";
import ModifierHelpers from "../helpers/modifiers.js";
import ItemHelpers from "../helpers/item-helpers.js";
import ImportHelpers from "../importer/import-helpers.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import item from "../helpers/embeddeditem-helpers.js";
import EmbeddedItemHelpers from "../helpers/embeddeditem-helpers.js";
import ActorHelpers, {logDate, purchaseCost, xpLogSpend} from "../helpers/actor-helpers.js";
import ItemOptions from "./item-ffg-options.js";
import {forcePowerEditor, itemEditor, talentEditor} from "./item-editor.js";
import TalentTree from "../helpers/talent-tree.js";

import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import { systemSkillKey } from "../helpers/skill-keys.js";
import { normalizeOggDudeBreaks } from "../helpers/oggdude-markup.js";
import ItemTypeSwitch from "../helpers/item-type-switch.js";
import Ingenuity from "../helpers/ingenuity.js";
import { workingAttachments } from "../helpers/working-attachments.js";
import CreatureSize from "../helpers/creature-size.js";
import CareerPowers from "../helpers/career-powers.js";
import SpeciesChoices from "../helpers/species-choices.js";
import { antiVehicleByName } from "../helpers/apply-damage.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import BuiltInWeapons from "../helpers/built-in-weapons.js";
import TreeShowMore from "../helpers/tree-show-more.js";

/**
 * The system's Item sheet - native ApplicationV2 DocumentSheetV2 (via the
 * shared FFGDocumentSheet base). Handles every FFG item type.
 * @extends {FFGDocumentSheet}
 */

export class ItemSheetFFG extends FFGDocumentSheet {
  static DEFAULT_OPTIONS = {
    // `v2` is required, not cosmetic: the stylesheets key item-sheet layout off
    // `.starwarsffg.sheet.item.v2`. The V2-styled variant was the makeDefault
    // sheet pre-migration, so the collapsed sheet keeps the class. The initial
    // tab stays "description" (this fork opens item descriptions by default).
    classes: ["starwarsffg", "sheet", "item", "v2"],
    position: { width: 500 },
    window: { resizable: true },
    // V1-parity submit flags read by the manual submit pipeline in the base.
    submitOnChange: true,
    submitOnClose: true,
    closeOnSubmit: false,
    scrollY: [".sheet-body", ".tab"],
    tabs: [{ navSelector: ".sheet-tabs", contentSelector: ".sheet-body", initial: "description" }],
    secrets: [{ parentSelector: ".editor" }],
    baseApplication: "ItemSheet",
    action: null,
    data: null,
  };

  /**
   * Per-item-type template. The root render part picks this up via the base's
   * `_configureRenderParts` (which reads `this.template`).
   * @override
   */
  get template() {
    const path = "systems/starwarsffg/templates/items";
    return `${path}/ffg-${this.item.type}-sheet.html`;
  }

  /** Window title is just the item name. @override */
  get title() {
    return this.item.name;
  }

  /** Use as Gear / Use as Weapon for a weapon in an inventory (helpers/item-type-switch.js). @override */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    try {
      controls.push(...ItemTypeSwitch.headerControls(this));
    } catch (err) {
      CONFIG.logger?.warn?.("Could not add the Use as Gear / Weapon control", err);
    }
    try {
      // Add Hard Point, for a character with Clerisseau Ingenuity (helpers/ingenuity.js)
      controls.push(...Ingenuity.headerControls(this));
    } catch (err) {
      CONFIG.logger?.warn?.("Could not add the Add Hard Point control", err);
    }
    return controls;
  }

  /** Alias for the underlying document. */
  get item() {
    return this.object;
  }

  /** The owning actor, if this item is embedded. */
  get actor() {
    return this.item.actor;
  }

  /** @override */
  get isEditable() {
    return super.isEditable && !this.item.flags?.readonly;
  }

  /**
   * Per-type CSS hook applied to the inner form (e.g. `item-sheet-weapon`).
   * A handful of types map to a shared/legacy class name rather than the
   * default `item-sheet-<type>`.
   * @override
   */
  _getLegacyRootClasses(context = {}) {
    const classes = super._getLegacyRootClasses(context);
    const sheetClass = {
      armour: "item-sheet-armor",
      shipweapon: "item-sheet-vehicle-weapon",
      shipattachment: "item-sheet-vehicle-attachment",
      itemmodifier: "item-sheet-modifiers",
      ability: "item-sheet-talent",
      criticaldamage: "item-sheet-criticalinjury",
    }[this.item.type] ?? `item-sheet-${this.item.type}`;

    classes.push(sheetClass);
    return classes;
  }

  /**
   * Type-specific interactive-resize floors; tree-grid types (specialization /
   * force power / signature ability) need a larger floor to keep the grid
   * usable. Everything else inherits the base 300x200.
   * @override
   */
  _minDimensions() {
    switch (this.object?.type) {
      case "specialization":
      case "forcepower":
      case "signatureability":
        return { width: 700, height: 600 };
      case "itemmodifier":
        return { width: 300, height: 400 };
      case "weapon":
      case "armour":
      case "gear":
        return { width: 300, height: 700 };
      case "ability":
        return { width: 300, height: 300 };
      case "talent":
        return { width: 385, height: 500 };
      case "itemattachment":
        return { width: 300, height: 400 };
      default:
        return super._minDimensions();
    }
  }

  /** @override */
  setPosition(position = {}) {
    const result = super.setPosition(position);
    TreeShowMore.onResize(this);
    // Remember user-driven resizes so subsequent re-renders (e.g. editing a custom modifier's
    // type/target/value, which re-runs getData) don't snap the sheet back to its hardcoded
    // per-type default size. getData restores from these values. Guarded on `this.rendered` so
    // the initial render's own setPosition call doesn't cache the default before the user has
    // resized anything.
    // Positive sizes only. A sheet positioned while the window has no size - a hidden or minimised
    // tab reports 0x0 - is clamped to 0, and getData would then restore that 0. ApplicationV2's
    // position proxy returns the assigned value from its `set` trap, so assigning 0 is a failed
    // set: "'set' on proxy: trap returned falsish for property 'width'", thrown on every later
    // render of that sheet until a reload (the intermittent "item sheet won't reopen" error).
    if (this.rendered && this.position?.width > 0 && this.position?.height > 0) {
      this.sheetWidth = this.position.width;
      this.sheetHeight = this.position.height;
    }
    return result;
  }

  /* -------------------------------------------- */

  static SIZE_TO_INT = {
    "single": 1,
    "double": 2,
    "triple": 3,
    "full": 4
  }

  /**
   * Ensure every slot of a fixed-size talent/upgrade grid exists.
   *
   * The tree loops below address `${prefix}${i}` across the whole grid and read `.description`
   * and `.size` straight off each node, so a tree missing a slot throws and the sheet never
   * opens. New items get their slots from the DataModel (`treeNodes` in item-models.js); this
   * covers documents stored before that default existed and partially populated imports.
   *
   * An empty slot is the historical shape - `SIZE_TO_INT[undefined]` is `undefined`, which makes
   * the connection loops no-op, and `enrichHTML(undefined)` returns "" - so a restored slot
   * renders as a blank tree cell rather than changing any existing tree's appearance.
   *
   * Mutates the sheet's display copy (`preparedSystemCopy` deep-clones per key), never the
   * document, so nothing here is persisted.
   *
   * @param {object|undefined} tree the grid to normalize
   * @param {string} prefix key prefix, e.g. "talent"
   * @param {number} count number of slots in the grid
   * @returns {object} the same grid, with every slot present
   */
  static ensureTreeNodes(tree, prefix, count) {
    const grid = tree ?? {};
    for (let i = 0; i < count; i++) {
      if (!grid[`${prefix}${i}`]) grid[`${prefix}${i}`] = {};
    }
    return grid;
  }

  /** @override */
  async getData(options) {
    let data = super.getData(options);
    // FFGDocumentSheet.getData returns { document, data, ... }; the item-sheet
    // body below and the templates read `data.item` (V1 ItemSheet used to
    // provide it).
    data.item = data.document;
    // this code was mostly written by Phind
    // removing a key from a dict in Foundry requires submitting it with a new key of `-=key` and a value of null
    // without explicitly replacing values, we end up duplicating entries instead of removing the one
    // so instead, we go and manually remove any mods which have been deleted

    // find any deleted attributes
    const deleted_keys = EmbeddedItemHelpers.findKeysIncludingStringRecursively(
        data,
        '-=attr',
    );
    // remove matching attributes from the existing object
    deleted_keys.forEach(function (cur_key) {
      EmbeddedItemHelpers.removeKeyFromObject(
        data,
        cur_key,
      );
      EmbeddedItemHelpers.removeKeyFromObject(
        data,
        cur_key,
      );
    });
    // this is the end of the de-duplicating -=key stuff

    // `toObject` only serializes schema fields, dropping derived data (renderedDesc,
    // adjusted values, ...) once a DataModel is registered. Source the mutable display
    // copy from the live prepared system instead.
    data.data = preparedSystemCopy(this.object);


    if (options?.action === "update" && this.object.compendium) {
      delete options.data._id;
      data.item = foundry.utils.mergeObject(data.item, options.data);
    } else if (options?.action === "ffgUpdate") {
      delete options?.data?.system?.description;
      if (options?.data?.data) {
        data.data = foundry.utils.mergeObject(data.data, options.data.data);
        // we are going to merge options.data into data.item and can't set data.item.data this way
        delete options.data.data;
      } else {
        data.data = foundry.utils.mergeObject(data.data, options.data);
      }
      data.item = foundry.utils.mergeObject(data.item, options.data); // some fields are read out of item, some are read out of data
    }

    // A tree's edit mode is this sheet's own state (see `_onClickTalentControl`).
    if (["specialization", "forcepower", "signatureability"].includes(this.object.type)) {
      data.data.isEditing = !!this._treeEditing && this.isEditable;
    }

    // The tabs partial branches on `contains cls "V2"` to render the icon tab
    // strip. After the V2-full collapse the real class is `ItemSheetFFG` (no
    // "V2" suffix), so carry the V2 marker explicitly - this IS the V2 sheet.
    // Without it, weapon/armour/gear tabs fall back to the retired text style.
    data.classType = this.constructor.name.includes("V2") ? this.constructor.name : `${this.constructor.name}V2`;
    CONFIG.logger.debug(`Getting Item Data ${this.object.name}`);

    data.dtypes = ["String", "Number", "Boolean"];
    if (data?.data?.attributes) {
      for (let attr of Object.values(data.data.attributes)) {
        if (attr?.dtype) {
          attr.isCheckbox = attr.dtype === "Boolean";
        }
      }
    }

    if (data?.data?.description) {
      data.data.enrichedDescription = await foundry.applications.ux.TextEditor.enrichHTML(normalizeOggDudeBreaks(data.data.description));
    }

    if (data?.data?.longDesc !== undefined) {
      data.data.enrichedLongDesc = await foundry.applications.ux.TextEditor.enrichHTML(normalizeOggDudeBreaks(data.data.longDesc));
      data.data.hasLongDesc = true;
    } else {
      data.data.hasLongDesc = false;
    }

    data.isTemp = false;
    if (this.object.flags?.starwarsffg?.ffgIsOwned || this.object.flags?.starwarsffg?.ffgIsTemp) {
      data.isTemp = true;
    }
    data.isOwned = this.object.flags?.starwarsffg?.ffgIsOwned;
    data.modTypeSelected = "all";

    switch (this.object.type) {
      case "weapon":
        this.position.width = 550;
        this.position.height = 750;
        data.data.enrichedSpecial = await PopoutEditor.renderDiceImages(data?.data?.special?.value, this.actor ? this.actor : {});
        data.modTypeSelected = "weapon";
        break;
      case "shipweapon":
        this.position.width = 550;
        this.position.height = 750;
        data.data.enrichedSpecial = await PopoutEditor.renderDiceImages(data?.data?.special?.value, this.actor ? this.actor : {});
        data.modTypeSelected = "vehicle";
        break;
      case "itemattachment":
        this.position.width = 500;
        this.position.height = 450;
        data.modTypeSelected = this.object.system.type;
        break;
      case "itemmodifier":
        this.position.width = 450;
        this.position.height = 350;
        data.modTypeSelected = this.object.system.type;
        break;
      case "armour":
        this.position.width = 385;
        this.position.height = 750;
        data.modTypeSelected = "armor";
        break;
      case "gear":
        this.position.width = 385;
        this.position.height = 750;
        break;
      case "shipattachment":
        this.position.width = 385;
        this.position.height = 615;
        data.modTypeSelected = "vehicle";
        break;
      case "ability":
      case "homesteadupgrade":
        this.position.width = 385;
        this.position.height = 615;
        break;
      case "talent":
        this.position.width = 405;
        this.position.height = 535;
        break;
      case "criticalinjury":
      case "criticaldamage":
        this.position.width = 320;
        this.position.height = 500;
        break;
      case "forcepower":
        this.position.width = 900;
        this.position.height = 840;
        data.isReadOnly = false;
        if (!this.options.editable) {
          data.isEditing = false;
          data.isReadOnly = true;
        }
        data.data.upgrades = ItemSheetFFG.ensureTreeNodes(data.data.upgrades, "upgrade", 16);
        for (let x = 0; x < 16; x++) {
          data.data.upgrades[`upgrade${x}`].enrichedDescription = await foundry.applications.ux.TextEditor.enrichHTML(normalizeOggDudeBreaks(data.data.upgrades[`upgrade${x}`].description));
          let upgradeSize = ItemSheetFFG.SIZE_TO_INT[data.data.upgrades[`upgrade${x}`].size];
          data.data.upgrades[`upgrade${x}`].sizeInt = upgradeSize;

          // Check if top connections are learned
          if (x - 4 < 0) {
            // Top row, all true because basic power is always learned
            for (let y = 1; y < upgradeSize + 1; y++) {
              data.data.upgrades[`upgrade${x}`][`isTop${y}Learned`] = true;
            }
          } else {
            // Other rows
            for (let y = 1; y < upgradeSize + 1; y++) {
              for (let z = 0; z < x % 4 + y; z++) {
                if (data.data.upgrades[`upgrade${x-5+y-z}`].sizeInt >= z + 1) {
                  data.data.upgrades[`upgrade${x}`][`isTop${y}Learned`] = data.data.upgrades[`upgrade${x-5+y-z}`]?.islearned ?? false;
                }
              }
            }
          }

          // Check if right connection is learned
          if ((x + upgradeSize) % 4 == 0) {
            data.data.upgrades[`upgrade${x}`].isRightLearned = false;
          } else {
            data.data.upgrades[`upgrade${x}`].isRightLearned = data.data.upgrades[`upgrade${x+upgradeSize}`]?.islearned ?? false;
          }
        }
        break;
      case "specialization":
        this.position.width = 1000;
        this.position.height = 1005;
        data.isReadOnly = false;
        if (!this.options.editable) {
          data.isEditing = false;
          data.isReadOnly = true;
        }

        if (!this.item.flags?.starwarsffg?.loaded) {
          CONFIG.logger.debug(`Running Item initial load`);
          if (!Object.keys(this.item.flags).includes('starwarsffg')) {
              // the object is not properly set up yet; bail to let it finish
              return;
          }
          this.item.flags.starwarsffg.loaded = true;
        }
        data.data.talents = ItemSheetFFG.ensureTreeNodes(data.data.talents, "talent", 20);
        for (let x = 0; x < 20; x++) {
          data.data.talents[`talent${x}`].enrichedDescription = await foundry.applications.ux.TextEditor.enrichHTML(normalizeOggDudeBreaks(data.data.talents[`talent${x}`].description));

          if (x - 4 < 0) {
            data.data.talents[`talent${x}`].isTopLearned = false;
          } else {
            data.data.talents[`talent${x}`].isTopLearned = data.data.talents[`talent${x-4}`]?.islearned ?? false;
          }

          if ((x + 1) % 4 == 0) {
            data.data.talents[`talent${x}`].isRightLearned = false;
          } else {
            data.data.talents[`talent${x}`].isRightLearned = data.data.talents[`talent${x+1}`]?.islearned ?? false;
          }
        }
        break;
      case "species":
        this.position.width = 550;
        this.position.height = 650;

        const attributesForCharacteristics = Object.keys(data.data.attributes).filter((key) => {
          return Object.keys(CONFIG.FFG.characteristics).includes(key);
        });

        const speciesCharacteristics = attributesForCharacteristics.map((key) => Object.assign(data.data.attributes[key], { key }));
        data.characteristics = Object.keys(CONFIG.FFG.characteristics).map((key) => {
          let attr = speciesCharacteristics.find((item) => item.mod === key);

          if (!attr) {
            data.data.attributes[`${key}`] = {
              modtype: "Characteristic",
              mod: key,
              value: 0,
              exclude: true,
            };
            attr = {
              key: `${key}`,
              value: 0,
            };
          } else {
            data.data.attributes[`${key}`].exclude = true;
          }

          return {
            id: attr.key,
            key,
            value: attr?.value ? parseInt(attr.value, 10) : 0,
            modtype: "Characteristic",
            mod: key,
            label: game.i18n.localize(CONFIG.FFG.characteristics[key].label),
          };
        });

        if (!data.data.attributes?.Wounds) {
          data.data.attributes.Wounds = {
            modtype: "Stat",
            mod: "Wounds",
            value: 0,
            exclude: true,
          };
        } else {
          data.data.attributes.Wounds.exclude = true;
        }
        if (!data.data.attributes?.Strain) {
          data.data.attributes.Strain = {
            modtype: "Stat",
            mod: "Strain",
            value: 0,
            exclude: true,
          };
        } else {
          data.data.attributes.Strain.exclude = true;
        }

        break;
      case "career":
        this.position.width = 500;
        this.position.height = 600;
        if (Object.keys(this.object.system.specializations).length === 0) {
          // handlebars sucks
          data.data.specializations = false;
        } else {
          for (const specializationId of Object.keys(data.data.specializations)) {
            if (!fromUuidSync(data.data.specializations[specializationId].source)) {
              // this item no longer exists, tag it as broken
              data.data.specializations[specializationId].broken = true;
            }
          }
        }
        if (Object.keys(this.object.system.signatureabilities).length === 0) {
          // handlebars sucks
          data.data.signatureabilities = false;
        } else {
          for (const signatureAbilityId of Object.keys(data.data.signatureabilities)) {
            if (!fromUuidSync(data.data.signatureabilities[signatureAbilityId].source)) {
              // this item no longer exists, tag it as broken
              data.data.signatureabilities[signatureAbilityId].broken = true;
            }
          }
        }
        break;
      case "signatureability": {
        this.position.width = 900;
        this.position.height = 700;
        data.data.isReadOnly = false;
        if (!this.options.editable) {
          data.data.isEditing = false;
          data.data.isReadOnly = true;
        }
        data.data.upgrades = ItemSheetFFG.ensureTreeNodes(data.data.upgrades, "upgrade", 8);
        for (let x = 0; x < 8; x++) {
          data.data.upgrades[`upgrade${x}`].enrichedDescription = await foundry.applications.ux.TextEditor.enrichHTML(normalizeOggDudeBreaks(data.data.upgrades[`upgrade${x}`].description));
          let upgradeSize = ItemSheetFFG.SIZE_TO_INT[data.data.upgrades[`upgrade${x}`].size];
          data.data.upgrades[`upgrade${x}`].sizeInt = upgradeSize;

          // Check if top connections are learned
          if (x - 4 < 0) {
            // Top row, all true because basic power is always learned
            for (let y = 1; y < upgradeSize + 1; y++) {
              data.data.upgrades[`upgrade${x}`][`isTop${y}Learned`] = true;
            }
          } else {
            // Other rows
            for (let y = 1; y < upgradeSize + 1; y++) {
              for (let z = 0; z < x % 4 + y; z++) {
                if (data.data.upgrades[`upgrade${x-5+y-z}`].sizeInt >= z + 1) {
                  data.data.upgrades[`upgrade${x}`][`isTop${y}Learned`] = data.data.upgrades[`upgrade${x-5+y-z}`]?.islearned ?? false;
                }
              }
            }
          }

          // Check if right connection is learned
          if ((x + upgradeSize) % 4 == 0) {
            data.data.upgrades[`upgrade${x}`].isRightLearned = false;
          } else {
            data.data.upgrades[`upgrade${x}`].isRightLearned = data.data.upgrades[`upgrade${x+upgradeSize}`]?.islearned ?? false;
          }
        }
        break;
      }
      case "background": {
        this.position.height = 545;
        data.data.backgroundTypes = CONFIG.FFG.characterCreator.backgroundTypes;
        break;
      }
      case "obligation": {
        this.position.height = 545;
        data.data.obligationTypes = CONFIG.FFG.characterCreator.obligationTypes;
        data.data.subtypes = CONFIG.FFG.characterCreator.obligationSubTypes;
        break;
      }
      case "motivation": {
        this.position.height = 545;
        data.data.motivationTypes = CONFIG.FFG.characterCreator.motivationTypes;
        break;
      }
      break;
      default:
    }

    // The switch above sets a per-type default size. If the user has manually resized this sheet,
    // honor that instead so modifier/attribute edits (which trigger a re-render) don't snap the
    // window back to the default. This runs before the render's own setPosition, so the restored
    // value is what actually gets applied (and re-cached).
    if (this.sheetWidth > 0) this.position.width = this.sheetWidth;
    if (this.sheetHeight > 0) this.position.height = this.sheetHeight;

    data.FFG = CONFIG.FFG;

    // A weapon's skill dropdown must show the skill the weapon really has. A stored name the skill
    // list does not key ("Ranged: Light", as OggDude imports and the weapon model's default store it,
    // on a list keyed "Ranged-Light") matched no option, so the browser showed the FIRST option
    // (Lore) - and the sheet, which saves on close, then wrote that first option over the weapon's
    // real skill, even when nothing was edited. The stored value must survive a save untouched, so
    // the option of the skill the name stands for carries the name itself as its value (rolls look
    // the name up, see skillKeyIn); a name with no such skill gets an option of its own.
    if (["weapon", "shipweapon"].includes(this.item.type)) {
      const skills = CONFIG.FFG.skills ?? {};
      const stored = data.data?.skill?.value ?? "";
      let options = skills;
      if (stored && !skills[stored]) {
        const key = systemSkillKey(stored);
        options = key
          ? { ...skills, [key]: { ...skills[key], value: stored } }
          : { ...skills, [stored]: { value: stored, label: stored } };
      }
      data.weaponSkill = { value: stored, options };
    }

    data.careerPowers = CareerPowers.sheetContext(this.object);
    data.speciesChoices = SpeciesChoices.sheetContext(this.object);

    // prepare skills for career skill usage
    if (this?.actor?.system?.skills) {
      data.careerSkills = foundry.utils.mergeObject(
        {
          "(none)": {
            value: "(none)",
            label: "SWFFG.CareerSkills.None",
          }
        },
        foundry.utils.deepClone(this.actor.system.skills)
      );
    } else {
      data.careerSkills = foundry.utils.mergeObject(
        {
          "(none)": {
            value: "(none)",
            label: "SWFFG.CareerSkills.None",
          }
        },
        foundry.utils.deepClone(CONFIG.FFG.skills)
      );
    }

    // Career skill slots past the classic count (8 for a career, 5 for a specialization) show only
    // once used, plus one empty slot to add the next, so an ordinary career keeps its usual layout.
    if (["career", "specialization"].includes(this.object.type) && data.data?.careerSkills) {
      const stored = data.data.careerSkills;
      const slots = Object.keys(stored).sort((a, b) => parseInt(a.replace(/\D/g, ""), 10) - parseInt(b.replace(/\D/g, ""), 10));
      const lastUsed = slots.findLastIndex((slot) => stored[slot] && stored[slot] !== "(none)");
      const shown = Math.max(this.object.type === "career" ? 8 : 5, lastUsed + 2);
      data.data.careerSkills = Object.fromEntries(slots.slice(0, shown).map((slot) => [slot, stored[slot]]));
    }

    if (this.object.type === "species") {
      data.silhouette = { typed: this.object.flags?.starwarsffg?.silhouette, auto: CreatureSize.statedBySpecies(this.object) ?? 1 };
    }

    // get summarized data for qualities (e.g. weapons)
    data = this._getSummarizedQualities(data);

    data.modifierTypes = CONFIG.FFG.allowableModifierTypes;
    data.modifierChoices = CONFIG.FFG.allowableModifierChoices;
    // allow modifiers to impact actor-specific custom skills, if present

    if (this?.actor?.system?.skills) {
      const updatedChoices = foundry.utils.deepClone(data.modifierChoices);
      for (const modifierChoice of Object.keys(CONFIG.FFG.allowableModifierChoices).filter(i => i.indexOf("Skill") >= 0)) {
        updatedChoices[modifierChoice] = this?.actor?.system?.skills;
      }
      data.modifierChoices = updatedChoices;
    }

    return data;
  }

  /**
   * Summarizes the qualities of an item (drawing from both the direct qualities and those added by attachments)
   * The goal is to provide a unified view (e.g. "Accurate 3" instead of "Accurate 1" and "Accurate 2 - from attachment")
   * This data is intended for user viewing only; it should not be submitted back or otherwise used to update anything
   * @param data (from getData)
   * @returns {*}
   * @private
   */
  _getSummarizedQualities(data) {
    CONFIG.logger.debug("Summarizing qualities");
    // enrich attachment data
    data.data.doNotSubmit = {
      qualities: [],
    };

    if (Object.keys(data.data).includes("itemmodifier")) {
      for (const mod of data.data.itemmodifier) {
        // respect the per-modification "show in qualities" toggle (absent/true => shown, so existing
        // data is unchanged); lets non-quality modifiers like a raw Damage bonus apply without
        // cluttering the qualities list
        if (mod.system?.showInQualities === false) {
          continue;
        }
        const modName = mod.name;
        // a number: 700-odd imported qualities store their rank as text, and "0" + "4" showed Pierce 04
        const rank = Number(mod.system.rank) || 0;
        const description = mod.system.description;
        const modId = mod._id;
        let modIndex = data.data.doNotSubmit.qualities.findIndex(i => i.name === modName);
        if (modIndex < 0) {
          modIndex = data.data.doNotSubmit.qualities.length;
          data.data.doNotSubmit.qualities.push({
            name: modName,
            img: mod.img,
            description: description,
            itemIndex: modIndex,
            totalRanks: 0,
            modId: modId,
            includeControls: true,
            summarizedRanks: {
              mods: 0,
            }
          });
        }
        data.data.doNotSubmit.qualities[modIndex].totalRanks += rank;
        data.data.doNotSubmit.qualities[modIndex].summarizedRanks.mods += rank;
      }
    }
    CONFIG.logger.debug(data.data.doNotSubmit.qualities);

    CONFIG.logger.debug("Pulling qualities from attachments");
    if (Object.keys(data.data).includes("itemattachment")) {
      for (const attachment of workingAttachments(this.object, data.data.itemattachment)) {
        const source = attachment.name;
        if (Object.keys(attachment.system).includes("itemmodifier")) {
          for (const mod of attachment.system.itemmodifier) {
            if (!mod.system.active) {
              // this modifier isn't active, skip processing
              continue;
            }
            // respect the per-modification "show in qualities" toggle (absent/true => shown)
            if (mod.system?.showInQualities === false) {
              continue;
            }
            const modName = mod.name;
            const rank = Number(mod.system.rank) || 0;
            const description = mod.system.description;
            let modIndex = data.data.doNotSubmit.qualities.findIndex(i => i.name === modName);
            if (modIndex < 0) {
              modIndex = data.data.doNotSubmit.qualities.length;
              data.data.doNotSubmit.qualities.push({
                name: modName,
                description: description,
                itemIndex: modIndex,
                totalRanks: 0,
                includeControls: false,
                summarizedRanks: {
                  [source]: 0,
                }
              });
            }
            // validate this source is present in the data
            if (!Object.keys(data.data.doNotSubmit.qualities[modIndex].summarizedRanks).includes(source)) {
              data.data.doNotSubmit.qualities[modIndex].summarizedRanks[source] = 0;
            }
            // update the ranks
            data.data.doNotSubmit.qualities[modIndex].totalRanks += rank;
            data.data.doNotSubmit.qualities[modIndex].summarizedRanks[source] += rank;
          }
        }
      }
    }
    CONFIG.logger.debug(data.data.doNotSubmit.qualities);
    return data;
  }

  /* -------------------------------------------- */

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);
    if (["specialization", "forcepower", "signatureability"].includes(this.object.type)) {
      TreeShowMore.activate(this, html[0]);
    }
    BuiltInWeapons.decorateHost(this, html[0]);
    BuiltInWeapons.decorateAttachment(this, html[0]);

    html.find(".ffg-purchase").click(async (ev) => {
      if(this.actor && !this.actor?.verifyEditModeIsNotEnabled()) return;
      await this._handleItemBuy(ev)
    });

    html.find(".ffg-refund").click(async (ev) => {
      if(this.actor && !this.actor?.verifyEditModeIsNotEnabled()) return;
      await this._handleItemRefund(ev)
    });

    html.find(".source-control").click(async (ev) => {
      await this._handleSourceControl(ev);
    });

    html.find(".tag-control").click(async (ev) => {
      await this._handleTagControl(ev);
    });

    // register sheet options
    if (["gear", "weapon", "armour", "shipweapon"].includes(this.object.type)) {
      this.sheetoptions = new ItemOptions(this, html);
      // Price, rarity, and the cybernetic toggle only make sense for carried gear/weapons/armour,
      // not for vehicle-mounted weapons.
      if (["gear", "weapon", "armour"].includes(this.object.type)) {
        this.sheetoptions.register("enablePrice", {
          name: game.i18n.localize("SWFFG.SheetOptions2.EnablePrice.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.EnablePrice.Hint"),
          type: "Boolean",
          default: true,
        });
        this.sheetoptions.register("enableRarity", {
          name: game.i18n.localize("SWFFG.SheetOptions2.enableRarity.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.enableRarity.Hint"),
          type: "Boolean",
          default: true,
        });
        this.sheetoptions.register("countsAsCybernetic", {
          name: game.i18n.localize("SWFFG.SheetOptions2.countsAsCybernetic.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.countsAsCybernetic.Hint"),
          type: "Boolean",
          default: false,
        });
        // Ion house rules (helpers/ion.js): the item can still be the one an Ion hit lands on, to no effect
        if (game.settings.get("starwarsffg", "enableIonRules")) {
          this.sheetoptions.register("ionResistant", {
            name: game.i18n.localize("SWFFG.SheetOptions2.ionResistant.Name"),
            hint: game.i18n.localize("SWFFG.SheetOptions2.ionResistant.Hint"),
            type: "Boolean",
            default: false,
          });
        }
      }

      // Personal weapons only. Ship weapons are already vehicle-scale, and gear/armour deal no
      // damage, so neither has anything to opt into.
      if (this.object.type === "weapon") {
        this.sheetoptions.register("countsAsVehicleWeapon", {
          name: game.i18n.localize("SWFFG.SheetOptions2.countsAsVehicleWeapon.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.countsAsVehicleWeapon.Hint"),
          type: "Boolean",
          default: false,
        });
        // house rule (helpers/apply-damage.js): on by itself for any Missile Tube and "Anti-Vehicle" names
        this.sheetoptions.register("antiVehicle", {
          name: game.i18n.localize("SWFFG.SheetOptions2.antiVehicle.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.antiVehicle.Hint"),
          type: "Boolean",
          default: antiVehicleByName(this.object.name),
        });
      }

      if (this.object.type === "gear") {
        this.sheetoptions.register("medicalType", {
          name: game.i18n.localize("SWFFG.SheetOptions2.isMedical.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.isMedical.Hint"),
          type: "Array",
          default: 0,
          options: {
            0: game.i18n.localize("SWFFG.MedicalItemType.No"),
            1: game.i18n.localize("SWFFG.MedicalItemType.Stimpack"),
            2: game.i18n.localize("SWFFG.MedicalItemType.EmergencyRepairPatch"),
          },
        });
      }
      if (this.object.type === "weapon") {
        // how much firing it while engaged adds (helpers/attack-modifiers.js)
        this.sheetoptions.register("engagedPenalty", {
          name: game.i18n.localize("SWFFG.SheetOptions2.engagedPenalty.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.engagedPenalty.Hint"),
          type: "Array",
          default: 0,
          options: {
            0: game.i18n.localize("SWFFG.SheetOptions2.engagedPenalty.Normal"),
            1: game.i18n.localize("SWFFG.SheetOptions2.engagedPenalty.Reduced"),
            2: game.i18n.localize("SWFFG.SheetOptions2.engagedPenalty.None"),
          },
        });
      }
      // Quantity tracking applies to both personal weapons (grenades, charges) and vehicle
      // weapons (missiles, torpedoes).
      if (["weapon", "shipweapon"].includes(this.object.type)) {
        this.sheetoptions.register("enableAmmo", {
          name: game.i18n.localize("SWFFG.SheetOptions2.enableAmmo.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.enableAmmo.Hint"),
          type: "Boolean",
          default: false,
        });
        this.sheetoptions.register("enableQuantity", {
          name: game.i18n.localize("SWFFG.SheetOptions2.enableQuantity.Name"),
          hint: game.i18n.localize("SWFFG.SheetOptions2.enableQuantity.Hint"),
          type: "Boolean",
          default: false,
        });
      }
    }

    // (Legacy manual tab activation removed: FFGDocumentSheet._activateCoreListeners
    // binds Tabs from DEFAULT_OPTIONS.tabs and persists the active tab per document.)

    html.find(".items .item, .header-description-block .item, .injuries .item").click(async (ev) => {
      const li = $(ev.currentTarget);
      let itemId = li.data("itemId");
      const itemType = li.data("itemType");
      let item;
      let itemDetails;
      if (itemType === "ability") {
        item = this.item.system.abilities[itemId];
        itemDetails = {
          name: item.name,
          description: item.system.description,
        };
      } else if (itemType === "talent") {
        item = await fromUuid(this.item.system.talents[itemId].source);
        if (item) {
          itemDetails = {
            name: item.name,
            description: item.system.description,
          };
        }
      }
      if (item) {
        await this._itemDisplayDetails(item, ev, itemDetails);
      }
    });

    // Toggle attachment and mod details (not actually force powers, but we are reusing it!)
      html.find(".expand-desc").click(async (ev) => {
        ev.stopPropagation();
        if (!$(ev.target).hasClass("fa-trash") && !$(ev.target).hasClass("fas") && !$(ev.target).hasClass("rollable")) {
          CONFIG.logger.debug("Caught attachment or mod description click");
          // expand or shrink the description
          const li = $(ev.currentTarget);
          let desc = li.data("desc");
          const rarity = li.data("rarity");
          const price = li.data("price");
          if (price) {
            desc = `<span class="statt" title="Price"><i class="fa-solid fa-dollar-sign"></i>${price}</span>${desc}`
          }
          if (rarity) {
            desc = `<span class="stat stat-right" title="Rarity"><i class="fa-solid fa-magnifying-glass"></i>${rarity}</span>${desc}`
          }

          // if the item has embedded mods, pull the data and add it to the description
          let modNames = li.data("mod-names");
          let modDescs = li.data("mod-descs");
          let modActives = li.data("mod-actives");
          if (modNames) {
            modNames = modNames.split("~");
            modDescs = modDescs.split("~");
            modActives = modActives.split("~");
            CONFIG.logger.debug(modNames);
            CONFIG.logger.debug(modDescs);
            CONFIG.logger.debug(modActives);
            let newDesc = `<hr><b>Mods</b>:<br>`;
            for (let i = 0; i < modNames.length - 1; i++) {
              if (modActives[i] === "true") {
                modNames[i] = `<i class="fa-solid fa-user-check" title="Installed"></i>&nbsp;${modNames[i]}`;
              } else {
                modNames[i] = `<i class="fa-solid fa-user-xmark" title="Not Installed"></i>&nbsp;${modNames[i]}`;
              }
              newDesc += `<u>${modNames[i]}</u>:&nbsp;${modDescs[i]}<br>`;
            }
            desc+= newDesc;
          }

          await this._itemDisplayDesc(desc, ev);
        } else {
          if (!$(ev.target).hasClass("fa-trash")) {
            // edit the item
            CONFIG.logger.debug("Caught mod or attachment edit request");
            // pull the item which the edit is on
            const li = $(ev.currentTarget);
            const clickedId = li.data('item-id');
            const clickedType = li.data('item-type');
            const parentObject = await fromUuid(this.object.uuid);
            // locate the clicked object on the parent
            let clickedObject = parentObject.system[clickedType].find(i => i._id === clickedId);
            if (!clickedObject) {
              // this is most likely a unique mod - we have to look it up by name :|
              clickedObject = parentObject.system[clickedType].find(i => i.name === li.data('upgrade-name'));
            }
            // Embedded mods/attachments live in permissive AnyField arrays, so a prior write round-trip
            // can drop the entry's top-level `type`. Without it the editor resolves the template path to
            // `ffg-embedded-undefined.html` and fails to open. The collection key the entry was found
            // under (`clickedType`) is its authoritative embedded type, so backfill from it.
            if (clickedObject && !clickedObject.type) {
              clickedObject.type = clickedType;
            }
            CONFIG.logger.debug(clickedObject);
            const typeChoices = {};
            for (const key of Object.keys(CONFIG.FFG.itemmodifier_types)) {
              const entry = CONFIG.FFG.itemmodifier_types[key];
              typeChoices[entry.value] = game.i18n.localize(entry.label);
            }
            const data = {
              sourceObject: this.object,
              clickedObject: clickedObject,
              typeChoices: typeChoices,
            }
            new itemEditor(data).render(true);
          }
        }
      });

    html.find(".item-delete").click(async (ev) => {
      const li = $(ev.currentTarget);
      let itemId = li.data("itemId");
      const itemType = li.data("itemType");
      if (itemType === "ability") {
        const item = this.item.system.abilities[itemId];
        await this._deleteAbility(item, ev);
      } else if (itemType === "talent") {
        const item = this.item.system.talents[itemId];
        await this._deleteTalent(item, ev);
      }
    });

    if (this.object.type === "talent") {
      if (!Hooks?.events[`closeAssociatedTalent_${this.object._id}`]?.length && (typeof this._submitting === "undefined" || this._priorState <= 0)) {
        Hooks.once(`closeAssociatedTalent_${this.object._id}`, (item) => {
          item.object.flags.clickfromparent = [];
          Hooks.off(`closeAssociatedTalent_${item.object._id}`);
        });
      }
    }

    // Allow viewing/editing an attachment's optional modifications while it is standalone in
    // the items tab (before it is dragged onto a weapon/armour/vehicle). Reuses the embedded
    // editor. For ship attachments this also works once placed on a vehicle, since those are
    // real owned items edited through this same sheet.
    if (["itemattachment", "shipattachment"].includes(this.object.type)) {
      html.find(".edit-modifications").on("click", (ev) => {
        ev.preventDefault();
        const typeChoices = {};
        for (const key of Object.keys(CONFIG.FFG.itemmodifier_types)) {
          const entry = CONFIG.FFG.itemmodifier_types[key];
          typeChoices[entry.value] = game.i18n.localize(entry.label);
        }
        const data = {
          sourceObject: this.object,
          clickedObject: this.object.toObject(),
          typeChoices: typeChoices,
          standalone: true,
        };
        new itemEditor(data).render(true);
      });
    }

    // Everything below here is only needed if the sheet is editable
    if (this.object.flags.readonly) this.options.editable = false;
    if (!this.options.editable) return;

    CareerPowers.activateSheet(this, html);
    SpeciesChoices.activateSheet(this, html);

    // Add or Remove Attribute
    html.find(".attributes").on("click", ".attribute-control", ModifierHelpers.onClickAttributeControl.bind(this));

    // Swap value input between checkbox and number when modtype changes
    html.find(".attributes").on("change", ".flat_editor.dropdown.modtype", (event) => {
      const new_value = event.currentTarget.value;
      const valueName = event.currentTarget.name.replace(/\.modtype$/, '.value');
      const $valueInput = $(event.currentTarget).parent().find(".modvalue");
      if (new_value === "Career Skill") {
        $valueInput.replaceWith(`<input name="${valueName}" type="checkbox" class="modvalue" data-attr-key="${$valueInput.data('attr-key')}">`);
      } else if ($valueInput.attr('type') === 'checkbox') {
        $valueInput.replaceWith(`<input name="${valueName}" type="number" class="modvalue" value="0" data-attr-key="${$valueInput.data('attr-key')}">`);
      }
    });

    // An upgrade's name is a textarea only so that a long one can wrap: it stays one line of text.
    html.find(".ffg-tree-name textarea").on("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.currentTarget.blur();
    }).on("input", (event) => {
      const field = event.currentTarget;
      if (/[\r\n]/.test(field.value)) field.value = field.value.replace(/\s*[\r\n]+\s*/g, " ");
      field.parentElement.dataset.name = field.value; // the hidden copy that sizes the field
    });

    if (["signatureability"].includes(this.object.type)) {
      html.find(".talent-action").on("click", this._onClickTalentControl.bind(this));
      html.find(".talent-actions .fa-cog").on("click", ModifierHelpers.popoutModiferWindow.bind(this));
      html.find(".talent-modifiers .fa-cog").on("click", this._onClickUpgradeEdit.bind(this));
    }

    if (["forcepower"].includes(this.object.type)) {
      html.find(".talent-action").on("click", this._onClickTalentControl.bind(this));
      html.find(".talent-actions .fa-cog").on("click", ModifierHelpers.popoutModiferWindow.bind(this));
      html.find(".talent-modifiers .fa-cog").on("click", this._onClickUpgradeEdit.bind(this));
    }

    if (this.object.type === "specialization") {
      html.find(".talent-action").on("click", this._onClickTalentControl.bind(this));
      html.find(".talent-actions .fa-cog").on("click", ModifierHelpers.popoutModiferWindow.bind(this));
      html.find(".talent-modifiers .fa-cog").on("click", this._onClickUpgradeEdit.bind(this));
      try {
        const dragDrop = new foundry.applications.ux.DragDrop({
          dragSelector: ".item",
          dropSelector: ".specialization-talent",
          permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
          callbacks: { drop: this._onDropTalentToSpecialization.bind(this) },
        });
        // a Force power dropped on the Career Skills tab joins the specialization's career powers
        const powerDrop = new foundry.applications.ux.DragDrop({
          dropSelector: ".tab[data-tab='skills']",
          permissions: { drop: this._canDragDrop.bind(this) },
          callbacks: { drop: this._onDragItemCareer.bind(this) },
        });

        // Bind to THIS sheet's form. The document-wide selector always found the first open sheet of
        // this type, so with two open, drops onto the second landed on the first (or nowhere).
        // Still only while editable, as the old `form.editable` selector required.
        if (html[0]?.classList.contains("editable")) {
          dragDrop.bind(html[0]);
          powerDrop.bind(html[0]);
        }
      } catch (err) {
        CONFIG.logger.debug(err);
      }
    } else if (this.object.type === "career") {
      try {
        const dragDrop = new foundry.applications.ux.DragDrop({
          dragSelector: ".item",
          dropSelector: ".tab.career",
          permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
          callbacks: { drop: this._onDragItemCareer.bind(this) },
        });

        // Bind to THIS sheet's form. The document-wide selector always found the first open sheet of
        // this type, so with two open, drops onto the second landed on the first (or nowhere).
        // Still only while editable, as the old `form.editable` selector required.
        if (html[0]?.classList.contains("editable")) dragDrop.bind(html[0]);
      } catch (err) {
        CONFIG.logger.debug(err);
      }
      // handle click events for specialization and signature ability on careers
      html.find(".item-delete").on("click", async (event) => {
        event.stopPropagation();
        const itemId = $(event.target).data("specialization-id");
        const itemType = $(event.target).data("item-type");
        if (itemType === "specialization") {
          const updateData = this.object.system.specializations;
          delete updateData[itemId];
          updateData[`-=${itemId}`] = null;
          this.object.update({system: {specializations: updateData}})
        } else if (itemType === "signatureability") {
          const updateData = this.object.system.signatureabilities;
          delete updateData[itemId];
          updateData[`-=${itemId}`] = null;
          this.object.update({system: {signatureabilities: updateData}})
        }
      });
      // handle click events for specialization and signature ability on careers
      html.find(".item-pill2").on("click", async (event) => {
        event.stopPropagation();
        const itemId = $(event.target).data("specialization-id");
        const itemType = $(event.target).data("item-type");
        let item = game.items.get(itemId);
        if (!item) {
          // it was removed or came from a compendium, try that instead
          if (itemType === "specialization") {
            item = await fromUuid(this.object.system.specializations[itemId].source);
          } else if (itemType === "signatureability") {
            item = await fromUuid(this.object.system.signatureabilities[itemId].source);
          }
        }
        // Render the REAL document's sheet. This was `new Item(item).sheet.render(true)`, which
        // opened a throwaway COPY of the item rather than the item: the copy is unregistered and
        // unowned, so edits and upgrade purchases made in that window were written to nothing, and
        // the upgrade tree drew with none of its connecting branches -- a signature ability opened
        // from a career showed as eight unlinked boxes, while the same item opened from the sidebar
        // drew correctly. A pill can also point at a source that no longer exists (the sheet
        // already flags those as broken), so bail out instead of constructing an Item from null.
        if (!item) {
          ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.LinkedItemMissing"));
          return;
        }
        item.sheet.render(true);
      });
    } else if (this.object.type === "species") {
      try {
        const dragDrop = new foundry.applications.ux.DragDrop({
          dragSelector: ".item",
          dropSelector: ".tab.talents",
          permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
          callbacks: { drop: this.onDropItemToSpecies.bind(this) },
        });

        // Bind to THIS sheet's form. The document-wide selector always found the first open sheet of
        // this type, so with two open, drops onto the second landed on the first (or nowhere).
        // Still only while editable, as the old `form.editable` selector required.
        if (html[0]?.classList.contains("editable")) dragDrop.bind(html[0]);

        // handle click events for talents on species
        html.find(".item-delete").on("click", async (event) => {
          event.stopPropagation();
          const itemId = $(event.target).data("talent-id");
          const itemType = $(event.target).data("item-type");
          if (itemType === "talent") {
            const updateData = this.object.system.talents;
            delete updateData[itemId];
            updateData[`-=${itemId}`] = null;
            await this.object.update({system: {talents: updateData}})
          }
        });
         // handle click events for specialization and signature ability on careers
        html.find(".item-pill2").on("click", async (event) => {
          event.stopPropagation();
          const itemId = $(event.target).data("talent-id");
          const itemType = $(event.target).data("item-type");
          // As on the career sheet above: open the real document, not a throwaway copy of it.
          const item = await fromUuid(this.object.system.talents[itemId].source);
          if (!item) {
            ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.LinkedItemMissing"));
            return;
          }
          item.sheet.render(true);
        });
      } catch (err) {
        CONFIG.logger.debug(err);
      }
    }

    // hidden here instead of css to prevent non-editable display of edit button
    html.find(".popout-editor").on("mouseover", (event) => {
      $(event.currentTarget).find(".popout-editor-button").show();
    });
    html.find(".popout-editor").on("mouseout", (event) => {
      $(event.currentTarget).find(".popout-editor-button").hide();
    });
    html.find(".popout-editor .popout-editor-button").on("click", this._onPopoutEditor.bind(this));

    // Roll from [ROLL][/ROLL] tag.
    html.find(".rollSkillDirect").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      let data = event.currentTarget.dataset;
      if (data && this.actor) {
        // `actor.data` is the pre-V10 document shape and no longer exists, so this threw on every
        // click. Use the same sheet data the actor sheet's own [ROLL] handler rolls from.
        let sheet = await this.actor.sheet.getData();
        let skill = sheet.data.skills[data["skill"]];
        if (!skill) return;
        let characteristic = sheet.data.characteristics[skill.characteristic];
        let difficulty = data["difficulty"];
        await DiceHelpers.rollSkillDirect(skill, characteristic, difficulty, sheet);
      }
    });

    if (["weapon", "armour", "itemattachment", "shipweapon"].includes(this.object.type)) {
      const itemToItemAssociation = new foundry.applications.ux.DragDrop({
        dragSelector: ".item",
        dropSelector: null,
        permissions: { dragstart: true, drop: true },
        callbacks: { drop: this._onDropItem.bind(this) },
      });
      itemToItemAssociation.bind(html[0]);

      //commented out the ability to add on-the-fly qualities/attachments
      //html.find(".resource.pills.itemmodifier .block-title, .resource.pills.itemattachment .block-title").append("<i class='far fa-plus-square add-new-item'></i>");

      // html.find(".resource.pills.itemmodifier").on("click", async (event) => {

      //   const tempItem = await EmbeddedItemHelpers.createNewEmbeddedItem("itemmodifier", {attributes: {}, description: "", rank: 1}, {ffgTempId: this.object.id, ffgParentApp: this.appId} );

      //   let data = {};
      //   this.object.data.data[tempItem.type].push(tempItem);
      //   setProperty(data, `data.${tempItem.type}`, this.object.data.data[tempItem.type]);
      //   await this.object.update(data);
      //   tempItem.data.flags.ffgTempItemIndex = this.object.data.data[tempItem.type].findIndex((i) => i._id === tempItem.data._id);
      //   tempItem.sheet.render(true);
      // });

      // html.find(".resource.pills.itemattachment").on("click", async (event) => {
      //   const tempItem = await EmbeddedItemHelpers.createNewEmbeddedItem("itemattachment", {attributes: {}, description: "", itemmodifier: []}, {ffgTempId: this.object.id, ffgUuid: this.item.uuid, ffgParentApp: this.appId,});

      //   let data = {};
      //   this.object.data.data[tempItem.type].push(tempItem);
      //   setProperty(data, `data.${tempItem.type}`, this.object.data.data[tempItem.type]);
      //   await this.object.update(data);

      //   tempItem.data.flags.ffgTempItemIndex = this.object.data.data[tempItem.type].findIndex((i) => i._id === tempItem.data._id);

      //   tempItem.sheet.render(true);
      // });
    }

    html.find(".item-pill .item-delete, .additional .add-modifier .item-delete").on("click", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const li = event.currentTarget;
      const parent = $(li).parent()[0];
      const itemType = parent.dataset.itemName;
      const itemIndex = parent.dataset.itemIndex;

      const items = this.object.system[itemType];
      items.splice(itemIndex, 1);

      let formData = {};
      foundry.utils.setProperty(formData, `data.${itemType}`, items);

      this.object.update(formData);
    });

    html.find(".item-delete").on("click", async (event) => {
      CONFIG.logger.debug("Caught mod or attachment delete request");
      event.preventDefault();
      event.stopPropagation();

      const li = event.currentTarget;
      const parent = $(li).parent().parent()[0];
      const itemType = parent.dataset.itemType;
      let itemIndex = parent.dataset.itemIndex;

      // This handler manages array-backed embedded items (itemmodifier / itemattachment on weapons,
      // armour, and gear), addressed by a numeric data-item-index. The broad `.item-delete` selector
      // also matches species talent/ability pills, which are keyed by data-item-id under
      // system.talents / system.abilities and removed by their own delete handler above. Bail out for
      // anything that isn't an indexed array entry, otherwise `system[itemType][itemIndex]` below
      // dereferences undefined and throws "Cannot read properties of undefined (reading 'undefined')".
      const targetCollection = this.object.system?.[itemType];
      if (itemIndex === undefined || itemIndex === null || !Array.isArray(targetCollection)) {
        return;
      }
      // The qualities list is a SUMMARY (_getSummarizedQualities): modifications hidden from it
      // (showInQualities: false) are left out and same-name entries are merged, so a row's index is
      // not an index into system.itemmodifier. Deleting "Pierce" on an attachment whose list starts
      // with a hidden "Damage +1" removed the Damage +1 instead. Resolve the row by the modifier's
      // own id - or, for imported modifications that carry no id, its name - preferring the visible
      // entry when a hidden one matches too.
      if (itemType === "itemmodifier") {
        const id = parent.dataset.itemId;
        const name = parent.dataset.upgradeName;
        const visible = (m) => m?.system?.showInQualities !== false;
        const matchers = [
          id && ((m) => m?._id === id && visible(m)),
          id && ((m) => m?._id === id),
          name && ((m) => m?.name === name && visible(m)),
          name && ((m) => m?.name === name),
        ].filter(Boolean);
        for (const match of matchers) {
          const resolved = targetCollection.findIndex(match);
          if (resolved >= 0) {
            itemIndex = resolved;
            break;
          }
        }
      }

      // locate all effects from this item
      const existingEffects = this.object.getEmbeddedCollection("ActiveEffect");

      const toDeleteEffects = [];
      const removedItem = this.object.system[itemType][itemIndex];
      CONFIG.logger.debug(`caught removing of ${removedItem.name}`);
      CONFIG.logger.debug("starting effects");
      CONFIG.logger.debug(existingEffects);
      // check for attachment
      if (itemType === "itemattachment") {
        // iterate over embedded modifiers
        CONFIG.logger.debug(`inspecting removed attachment modifiers`);
        if (Object.keys(removedItem.system).includes("itemmodifier")) {
          for (const modifier of removedItem.system.itemmodifier) {
            CONFIG.logger.debug(`now on ${modifier.name}`);
            if (Object.keys(modifier.system).includes("attributes")) {
              for (const modAttrName of Object.keys(modifier.system.attributes)) {
                CONFIG.logger.debug(`located attr ${modAttrName} on ${modifier.name}`);
                const match = existingEffects.find(i => i.name === modAttrName);
                if (match) {
                  CONFIG.logger.debug(`found matching active effect: ${match.id}`);
                  toDeleteEffects.push(match.id);
                }
              }
            }
          }
        }
      }

      // iterate over direct modifiers
      if (Object.keys(removedItem.system).includes("attributes")) {
        for (const modAttrName of Object.keys(removedItem.system.attributes)) {
          CONFIG.logger.debug(`located attr ${modAttrName} on ${removedItem.name}`);
          const match = existingEffects.find(i => i.name === modAttrName);
          if (match) {
            CONFIG.logger.debug(`found matching active effect: ${match.id}`);
            toDeleteEffects.push(match.id);
          }
        }
      }

      CONFIG.logger.debug("final delete list:");
      CONFIG.logger.debug(toDeleteEffects);
      await this.object.deleteEmbeddedDocuments("ActiveEffect", toDeleteEffects);

      const items = this.object.system[itemType];
      items.splice(itemIndex, 1);

      let formData = {};
      foundry.utils.setProperty(formData, `data.${itemType}`, items);

      this.object.update(formData);
    });

    html.find(".item-pill .rank").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const li = $(event.currentTarget).parent()[0];
      const itemType = li.dataset.itemName;
      const itemIndex = li.dataset.itemIndex;

      const item = this.object.system[itemType][parseInt(itemIndex, 10)];
      if (item) {
        const title = `${this.object.name} ${item.name}`;

        // V1 Dialog accepted a `template` option and rendered `content` through it;
        // DialogV2 takes an HTML string, so pre-render the per-type edit template.
        const editContent = await foundry.applications.handlebars.renderTemplate(
          `systems/starwarsffg/templates/items/dialogs/ffg-edit-${itemType}.html`,
          { title, content: { item, type: itemType, parenttype: this.object.type } }
        );

        DialogV2.wait({
        window: { title },
        classes: ["dialog", "starwarsffg"],
        content: editContent,
        buttons: [
          {
            action: "done",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.ButtonAccept"),
            default: true,
            callback: (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const html = $(dialog.element);
                  switch (itemType) {
                    case "itemmodifier": {
                      const formData = {};
                      const items = $(html).find("input");

                      items.each((index) => {
                        const input = $(items[index]);
                        const name = input.attr("name");
                        const id = input[0].dataset.itemId;

                        let arrayItem = this.object.system[itemType].findIndex((i) => i._id === id);

                        if (arrayItem > -1) {
                          foundry.utils.setProperty(this.object.system[itemType][arrayItem], name, parseInt(input.val(), 10));
                        }
                      });

                      foundry.utils.setProperty(formData, `data.${itemType}`, this.object.system[itemType]);
                      this.object.update(formData);

                      break;
                    }
                    case "itemattachment": {
                      break;
                    }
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
      }
    });

    html.find(".item-pill, .additional .add-modifier .fa-edit").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const li = event.currentTarget;
      let itemType = li.dataset.itemName;
      let itemIndex = li.dataset.itemIndex;

      if ($(li).hasClass("adjusted")) {
        // loads modifiers added by other things, e.g. attachments
        return await EmbeddedItemHelpers.loadItemModifierSheet(this.object.id, itemType, itemIndex, this.object?.actor?.id);
      }

      if ($(li).hasClass("fa-edit")) {
        const parent = $(li).parent()[0];
        itemType = parent.dataset.itemName;
        itemIndex = parent.dataset.itemIndex;
      }

      const item = this.object.system[itemType][itemIndex];

      let temp = {
        ...item,
        flags: {
          starwarsffg: {
            ffgTempId: this.object.id,
            ffgTempItemType: itemType,
            ffgTempItemIndex: itemIndex,
            ffgIsTemp: true,
            ffgParent: this.object.flags,
            ffgParentApp: this.appId, // TODO: check if this is needed
          }
        },
        ownership: {
          default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER
        },
      };
      if (this.object.isEmbedded) {
        let ownerObject = await fromUuid(this.object.uuid);

        temp = {
          ...item,
          flags: {
            starwarsffg: {
              ffgTempId: this.object.id,
              ffgTempItemType: itemType,
              ffgTempItemIndex: itemIndex,
              ffgIsTemp: true,
              ffgUuid: this.object.uuid, // TODO: check if this is needed (needed when item on actor)
              ffgIsOwned: this.object.isEmbedded, // TODO: check if this is needed (needed when item on actor)
            }
          },
          ownership: {
            default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
          }
        };
      }

      delete temp.id;
      delete temp._id;
      temp.ownership = {
        default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
      }
      let tempItem = await new Item(temp, { temporary: true });

      tempItem.sheet.render(true);
    });

    html.find(".additional .modifier-active").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const li = event.currentTarget;
      const parent = $(li).parent()[0];
      let itemType = parent.dataset.itemName;
      let itemIndex = parent.dataset.itemIndex;

      // "item" here is the item which the user toggled the modifier for
      const item = this.object.system[itemType][itemIndex];
      item.system.active = !item.system.active;

      if (this.object.flags.starwarsffg.ffgTempId && this.object.flags.starwarsffg.ffgTempId !== this.object._id) {
        // this is a temporary sheet for an embedded item

        item.flags = {
          starwarsffg: {
            ffgTempId: this.object.id,                // here, this represents the ID of the item this is on
            ffgTempItemType: itemType,                // modified item type
            ffgTempItemIndex: itemIndex,              // modified item index
            ffgParent: this.object.flags,             // flags from the parent
            ffgIsTemp: true,                          // this is a temporary item
          }
        };

        await EmbeddedItemHelpers.updateRealObject(item, {system: { active: item.system.active}});

      } else {
        let formData = {};
        foundry.utils.setProperty(formData, `data.${itemType}`, this.object.system[itemType]);
        this.object.update(formData);
      }

      this.object.sheet.render(true);
    });

    html.find(".additional .add-new-item").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const li = event.currentTarget;
      let itemType = li.dataset.acceptableType;
      let parentModType = (["weapon", "armour", "vehicle", "all"]).includes(this.object?.system?.type) ? this.object.system?.type : "all"

      let temp = {
        img: "icons/svg/mystery-man.svg",
        name: "Item Mod",
        type: itemType,
        flags: {
          starwarsffg: {
            ffgTempId: this.object.id,                  // here, this represents the ID of the item this was added to
            ffgTempItemType: itemType,                  // added item type
            ffgTempItemIndex: -1,                       // index of the added item within the parent
            ffgParent: this.object.flags.starwarsffg,   // flags from the parent
            ffgIsTemp: true,                            // this is a temporary item
            ffgUuid: this.object.uuid,                  // UUID for the parent (if available) TODO: check if this is needed
            ffgParentApp: this.appId,                   // not sure what this is x.x
            ffgIsOwned: this.object.isEmbedded,         // if this is within an actor TODO: check if this is needed
          }
        },
        system: {
          attributes: {},
          description: "",
          type: parentModType
        },
      };

      let tempItem = await new Item(temp, { temporary: true });
      CONFIG.logger.debug("Adding mod with the following data", tempItem);

      this.object.system[itemType].push(tempItem.toJSON());
      await this.object.update(
        {
          system: {
            [itemType]: this.object.system[itemType],
          }
        }
      );
      this.object.sheet.render(true);
    });
  }

  async _buyHandleClick(cost, desired_item_type) {
    const owned = this.object.flags?.starwarsffg?.ffgIsOwned;
    const type = this.object.type;
    if (type !== desired_item_type || !owned) {
      // you can't buy talents for any old item!
      // you can only buy talents for owned items!
      CONFIG.logger.warn(`Refused to buy talent for non-${desired_item_type} or unowned item`);
      throw new Error(`Refused to buy talent for non-${desired_item_type} or unowned item`);
    }
    const ownerFlag = this.object.flags?.starwarsffg?.ffgUuid;
    if (!ownerFlag) {
      // bad flag data, move along, citizen
      CONFIG.logger.warn("Refused to buy for item with no owner flag set");
      throw new Error("Refused to buy for item with no owner flag set");
    }
    const ownerId = ownerFlag.split('.')[1];
    if (!ownerId) {
      CONFIG.logger.warn("Refused to buy for item with no owner ID");
      throw new Error("Refused to buy for item with no owner ID");
    }
    // The item's own actor first: an unlinked token's actor is not in game.actors, and the id read
    // out of its uuid ("Scene.<id>.Token...") is the scene's, so purchases on it were refused.
    const owner = this.object.actor ?? game.actors.get(ownerId);
    if (!owner) {
      CONFIG.logger.warn("Refused to buy for item with no found owner actor");
      throw new Error("Refused to buy for item with no found owner actor");
    }
    const availableXPToLog = foundry.utils.deepClone(owner.system.experience.available);
    const totalXP = owner.system.experience.total;
    // A node with no cost set (a hand-built Force power left blank, say) used to be learned for 0 XP.
    if (purchaseCost(cost) === null) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NoCost"));
      throw new Error("No XP cost set");
    }
    if (cost > availableXPToLog) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
      throw new Error("Not enough XP");
    }
    // The purchase is written against the stored BASE available (before the purchase effects);
    // see ActorHelpers.baseExperience for why this no longer suspends every effect to read it.
    const availableXP = ActorHelpers.baseExperience(owner).available;
    return {
      owner: owner,
      cost: cost,
      availableXP: availableXP,
      availableXPToLog: availableXPToLog,
      totalXP: totalXP,
    }
  }

  // _handleSourceControl / _handleTagControl: the V1 Dialog overrides that used
  // to live here were deleted in the V2 conversion; the FFGDocumentSheet base
  // provides DialogV2 versions (same lang keys, same update shape) with a
  // single-instance guard, shared by item and actor sheets.

  async _handleItemBuy(event) {
    event.preventDefault();
    event.stopPropagation();
    const action = $(event.target).data("buy-action");
    if (action === "forcepower-upgrade") {
      await this._buyForcePowerUpgrade(event);
    } else if (action === "signatureability-upgrade") {
      await this._buySignatureAbilityUpgrade(event);
    } else if (action === "specialization-upgrade") {
      await this._buySpecializationUpgrade(event);
    }
  }

  async _handleItemRefund(event) {
    event.preventDefault();
    event.stopPropagation();
    const action = $(event.target).data("refund-action");
    if (action === "specialization-upgrade") {
      await this._refundTreeNode(event, "specialization");
    } else if (action === "forcepower-upgrade") {
      await this._refundTreeNode(event, "forcepower");
    } else if (action === "signatureability-upgrade") {
      await this._refundTreeNode(event, "signatureability");
    }
  }

  /**
   * Resolve the owning actor for this (owned) tree item, mirroring the checks used by purchases.
   * @returns {Actor|null}
   */
  _resolveTreeOwner() {
    if (this.object.actor) return this.object.actor;
    const ownerFlag = this.object.flags?.starwarsffg?.ffgUuid;
    const ownerId = ownerFlag?.split(".")?.[1];
    if (!ownerId) return null;
    return game.actors.get(ownerId) || null;
  }

  /**
   * Locate the most recent un-refunded XP-log entry that paid for this node, so we can refund the
   * exact amount that was spent (handling mentor discounts, and refunding 0 for talents that were
   * granted or auto-purchased for free across trees). Returns the matched entry or null.
   *
   * Trees repeat names (Toughened in two rows of one specialization, two Add Boosts on a signature
   * ability), so matching on the description alone paid one node's refund out of another's purchase:
   * 15 XP back for a 5 XP talent. Entries record the node they bought and match on it; only an entry
   * logged before they did falls back to the description.
   *
   * @param {Actor} owner
   * @param {string} description  what the buy path logged
   * @param {string} nodeId       the talent / upgrade key
   * @param {object[]} [log]      the log to search, so a caller can mark the entry it gets back
   */
  _findPurchaseLogEntry(owner, description, nodeId, log = owner.getFlag("starwarsffg", "xpLog") || []) {
    const open = log.filter((entry) => entry.action === "purchased" && !entry.refunded);
    return open.find((entry) => entry.refund?.kind === "tree" && entry.refund.itemId === this.object.id
        && String(entry.refund.nodeId) === String(nodeId))
      ?? open.find((entry) => !entry.refund && entry.description === description)
      ?? null;
  }

  /**
   * Refund a learned specialization talent, Force power upgrade, or signature ability upgrade. The
   * refund is blocked if it would disconnect any other learned node from the tree's entry (top row
   * / basic power / base ability).
   *
   * @param {Event} event
   * @param {string} type  "specialization", "forcepower", or "signatureability"
   */
  async _refundTreeNode(event, type) {
    const element = $(event.target);
    const nodeId = element.data("upgrade-id");
    const baseName = element.data("base-item-name");
    const nodeName = element.data("upgrade-name");
    const collection = type === "specialization" ? "talents" : "upgrades";
    const node = this.object.system[collection]?.[nodeId];
    if (!node || !(node.islearned === true || node.islearned === "true")) {
      return;
    }

    const owner = this._resolveTreeOwner();
    if (!owner) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Refund.NoOwner"));
      return;
    }

    // Connectivity guard: do not allow a refund that would orphan another learned node.
    const impact = TalentTree.refundImpact(this.object.system[collection], nodeId, type);
    if (impact.orphaned) {
      const orphanNames = impact.orphans
        .map((k) => this.object.system[collection]?.[k]?.name)
        .filter((n) => n);
      ui.notifications.warn(
        game.i18n.format("SWFFG.Actors.Sheets.Refund.WouldOrphan", { talents: orphanNames.join(", ") })
      );
      return;
    }

    // Work out how much to refund from the XP log (0 if it was free / granted / auto-purchased).
    // The description must match exactly what the corresponding buy path logged.
    let logDescription;
    if (type === "specialization") {
      logDescription = `specialization ${baseName} upgrade ${nodeName}`;
    } else if (type === "signatureability") {
      logDescription = `signature ability ${baseName} upgrade ${nodeName}`;
    } else {
      logDescription = `force power ${baseName} upgrade ${nodeName}`;
    }
    const logEntry = this._findPurchaseLogEntry(owner, logDescription, nodeId);
    const refundAmount = logEntry ? parseInt(logEntry.xp.cost, 10) || 0 : 0;

    const dialog = DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Refund.ConfirmText", { talent: nodeName, cost: refundAmount })}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-solid fa-check",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
            default: true,
            callback: async (event, button, dialog) => {
              if (!owner.verifyEditModeIsNotEnabled()) return;

              // Unlearn the node (direct update persists it and re-renders the sheet).
              await this.object.update({ system: { [collection]: { [nodeId]: { islearned: false } } } });

              // Refund the XP that was actually spent (if any).
              if (refundAmount > 0) {
                // Add to the stored BASE available (before the purchase effects).
                const newAvailable = ActorHelpers.baseExperience(owner).available + refundAmount;
                await owner.update({ system: { experience: { available: newAvailable } } });
              }
              // Record it against the purchase, even one that paid nothing: left open, a purchase
              // logged for 0 XP kept its refund button after the node was unlearned.
              if (logEntry) {
                const log = owner.getFlag("starwarsffg", "xpLog") || [];
                // Mark the original purchase as refunded so it can't be refunded twice.
                const match = this._findPurchaseLogEntry(owner, logDescription, nodeId, log);
                if (match) match.refunded = true;
                // Effective (sheet-visible) XP. The stored available is the BASE value,
                // before the purchase effects, so it does not match the XP box. Every log entry
                // records the effective available after its own operation, so the
                // newest one is the current value; a refund returns exactly the
                // recorded cost. (Mirrors the four actor-sheet refund paths.)
                const newestEntry = log?.[0]?.xp;
                const effectiveAvailableBefore = Number.isFinite(Number(newestEntry?.available))
                  ? Number(newestEntry.available)
                  : Number(owner.system.experience.available) || 0;
                const effectiveTotal = Number.isFinite(Number(newestEntry?.total))
                  ? Number(newestEntry.total)
                  : Number(owner.system.experience.total) || 0;
                log.unshift({
                  action: "refunded",
                  id: undefined,
                  xp: {
                    cost: refundAmount,
                    available: effectiveAvailableBefore + refundAmount,
                    total: effectiveTotal,
                  },
                  date: logDate(),
                  description: logDescription,
                });
                await owner.setFlag("starwarsffg", "xpLog", log);
              }
              // Re-sync the modifier AEs to the node's now-unlearned state, so a stat-granting
              // talent/upgrade (e.g. Toughened, Grit) stops applying once the node is unlearned. This
              // mirrors the learn path, which syncs AE status on submit.
              await ItemHelpers.syncAEStatus(this.object, this.object.getEmbeddedCollection("ActiveEffect"));
              // If a copy of an unranked talent in another tree was suspended as a duplicate of the
              // node just refunded, re-syncing every tree lets that copy take over as the modifier
              // source (and re-checks duplicates generally).
              if (this.object.type === "specialization" && owner) {
                await ItemHelpers.syncActorTreeAEs(owner);
              }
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

  async _buyForcePowerUpgrade(event) {
    const element = $(event.target);
    const cost = element.data("cost");
    const baseName = element.data("base-item-name");
    const upgradeName = element.data("upgrade-name");
    const upgradeId = element.data("upgrade-id");
    let owner;
    let availableXP;
    let totalXP;
    let availableXPToLog;
    const dialog = DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.FP.ConfirmTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Purchase.FP.ConfirmText", {cost: cost, upgrade: upgradeName})}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-regular fa-circle-up",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);
              try {
                // this fixes the actual math bugs but the log shows incorrect values. need to fix that.
                const basic_data = await this._buyHandleClick(cost, "forcepower");
                owner = basic_data.owner;
                availableXP = basic_data.availableXP;
                totalXP = basic_data.totalXP;
                availableXPToLog = basic_data.availableXPToLog;
              } catch (e) {
                return;
              }
              // update the form because the fields are read when an update is performed
              const input = $(`[name="data.upgrades.${upgradeId}.islearned"]`, this.element)[0];
              input.checked = true;
              await this._onSubmit(new Event("submit", { cancelable: true }), { render: true });
              await owner.update({system: {experience: {available: availableXP - cost}}});
              await xpLogSpend(owner, `force power ${baseName} upgrade ${upgradeName}`, cost, availableXPToLog - cost, totalXP, undefined, {kind: "tree", type: "forcepower", itemId: this.object.id, nodeId: upgradeId});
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

  async _buySignatureAbilityUpgrade(event) {
    const element = $(event.target);
    const cost = element.data("cost");
    const baseName = element.data("base-item-name");
    const upgradeName = element.data("upgrade-name");
    const upgradeId = element.data("upgrade-id");
    let owner;
    let availableXP;
    let totalXP;
    let availableXPToLog;
    const dialog = DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SA.ConfirmTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Purchase.SA.ConfirmText", {cost: cost, upgrade: upgradeName})}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-regular fa-circle-up",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);

              try {
                // this fixes the actual math bugs but the log shows incorrect values. need to fix that.
                const basic_data = await this._buyHandleClick(cost, "signatureability");
                owner = basic_data.owner;
                availableXP = basic_data.availableXP;
                totalXP = basic_data.totalXP;
                availableXPToLog = basic_data.availableXPToLog;
              } catch (e) {
                return;
              }

              // update the form because the fields are read when an update is performed
              const input = $(`[name="data.upgrades.${upgradeId}.islearned"]`, this.element)[0];
              input.checked = true;
              await this._onSubmit(new Event("submit", { cancelable: true }), { render: true });
              await owner.update({system: {experience: {available: availableXP - cost}}});
              await xpLogSpend(owner, `signature ability ${baseName} upgrade ${upgradeName}`, cost, availableXPToLog - cost, totalXP, undefined, {kind: "tree", type: "signatureability", itemId: this.object.id, nodeId: upgradeId});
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

  async _buySpecializationUpgrade(event) {
    const element = $(event.target);
    const cost = element.data("cost");
    const baseName = element.data("base-item-name");
    const upgradeName = element.data("upgrade-name");
    const upgradeId = element.data("upgrade-id");
    let owner;
    let availableXP;
    let totalXP;
    let availableXPToLog;
    const dialog = DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Specialization.ConfirmTitle") },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${game.i18n.format("SWFFG.Actors.Sheets.Purchase.Specialization.ConfirmText", {cost: cost, upgrade: upgradeName})}</p>`,
        buttons: [
          {
            action: "done",
            icon: "fa-regular fa-circle-up",
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            default: true,
            callback: async (event, button, dialog) => {
            // V1 passed the dialog's jQuery content as this parameter; rebind it.
            const that = $(dialog.element);

              try {
                const basic_data = await this._buyHandleClick(cost, "specialization");
                owner = basic_data.owner;
                availableXP = basic_data.availableXP;
                totalXP = basic_data.totalXP;
                availableXPToLog = basic_data.availableXPToLog;
              } catch (e) {
                return;
              }
              await owner.update({system: {experience: {available: availableXP - cost}}});
              await xpLogSpend(owner, `specialization ${baseName} upgrade ${upgradeName}`, cost, availableXPToLog - cost, totalXP, undefined, {kind: "tree", type: "specialization", itemId: this.object.id, nodeId: upgradeId});
              // update the form because the fields are read when an update is performed
              const input = $(`[name="data.talents.${upgradeId}.islearned"]`, this.element)[0];
              input.checked = true;
              await this._onSubmit(new Event("submit", { cancelable: true }), { render: true });
              // FFG rule: reaching an unranked talent already owned in another tree auto-purchases
              // it (for free) on this tree. Buying this talent may have connected to such a talent.
              try {
                await ActorHelpers.autoPurchaseConnectedTalents(owner);
              } catch (e) {
                CONFIG.logger.warn("Failed to auto-purchase connected cross-tree talents", e);
              }
              // Re-check duplicate suppression across every tree, not just this one - an unranked
              // talent learned in multiple trees must only apply its modifiers once. Running this
              // on every purchase also self-heals characters affected by the historical
              // double-application bug.
              try {
                await ItemHelpers.syncActorTreeAEs(owner);
              } catch (e) {
                CONFIG.logger.warn("Failed to sync specialization Active Effects after purchase", e);
              }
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

  /* -------------------------------------------- */

  /** @override */
  async _updateObject(event, formData, { render = false } = {}) {
    if(this.actor && !this.actor?.verifyEditModeIsNotEnabled()) return;

    const itemUpdate = ItemHelpers.itemUpdate.bind(this);
    // Return the promise so callers that `await sheet.submit()` actually wait for the document
    // write (and re-render) to finish. Without this, submit() resolves before the talent's
    // islearned change is persisted, which made cross-tree auto-purchase read stale data and
    // only "catch up" on the following purchase. The `render` intent comes from the base's
    // manual submit pipeline and flows through to document.update (default: no re-render).
    return itemUpdate(event, formData, { render });
  }

  /**
   * Shows the popout editor for editing an upgrade on a force power, specialization, or signature ability
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _onClickUpgradeEdit(event) {
    if(this.actor && !this.actor?.verifyEditModeIsNotEnabled()) return;

    // pull the item which the edit is on
    const li = $(event.currentTarget);
    const clickedId = li.closest('.talent-block').attr('id');
    const modifierTypes = CONFIG.FFG.allowableModifierTypes;
    const modifierChoices = CONFIG.FFG.allowableModifierChoices;

    if (this.object.type === "forcepower") {
      const clickedType = 'upgrades';
      const parentObject = await fromUuid(this.object.uuid);
      // locate the clicked object on the parent
      let clickedObject = parentObject.system[clickedType][clickedId];
      const data = {
        sourceObject: this.object,
        clickedObject: clickedObject,
        upgradeId: clickedId,
        modifierTypes: modifierTypes,
        modifierChoices: modifierChoices,
      }
      new forcePowerEditor(data).render(true);
    } else if (this.object.type === "specialization") {
      const clickedType = 'talents';
      const parentObject = await fromUuid(this.object.uuid);
      // locate the clicked object on the parent
      let clickedObject = parentObject.system[clickedType][clickedId];
      const data = {
        sourceObject: this.object,
        clickedObject: clickedObject,
        talentId: clickedId,
        modifierTypes: modifierTypes,
        modifierChoices: modifierChoices,
      }
      new talentEditor(data).render(true);
    } else if (this.object.type === "signatureability") {
      const clickedType = 'upgrades';
      const parentObject = await fromUuid(this.object.uuid);
      // locate the clicked object on the parent
      let clickedObject = parentObject.system[clickedType][clickedId];
      const data = {
        sourceObject: this.object,
        clickedObject: clickedObject,
        upgradeId: clickedId,
        modifierTypes: modifierTypes,
        modifierChoices: modifierChoices,
      }
      new forcePowerEditor(data).render(true);
    }
  }

  /**
   * Used to allow connecting, combining, or split upgrades within a force power, specialization, and signature ability
   * @param event
   * @returns {Promise<*>}
   * @private
   */
  async _onClickTalentControl(event) {
    event.preventDefault();
    if(this.actor && !this.actor?.verifyEditModeIsNotEnabled()) return;

    const a = event.currentTarget;
    const action = a.dataset.action;
    const key = a.dataset.key;

    let attrs = this.object.system.upgrades;
    let itemType = "upgrades";

    if ($(a).parents(".specialization-talent").length > 0) {
      attrs = this.object.system.talents;
      itemType = "talents";
    }

    // Every lookup below stays inside this sheet's form. Document-wide selectors read the first open
    // tree's box and wrote the same box on every open tree, and any other tree out of edit mode blocked
    // the links.
    const $form = $(this.form);
    const input = (name) => $form.find(`input[name='${name}']`);
    const editing = !!this._treeEditing && this.isEditable;

    if (action === "edit") {
      // Edit mode is the sheet's own state. It used to be saved as `system.isEditing`, which no DataModel
      // declares, so every save pruned it and the pencil never unlocked the tree.
      this._treeEditing = !this._treeEditing;
      await this._onSubmit(event);
      this.render();
      return;
    }

    if (action === "combine") {
      const nextKey = `upgrade${parseInt(key.replace("upgrade", ""), 10) + 1}`;
      const nextNextKey = `upgrade${parseInt(key.replace("upgrade", ""), 10) + 2}`;
      const nextNextNextKey = `upgrade${parseInt(key.replace("upgrade", ""), 10) + 3}`;

      if (!attrs[key].size || attrs[key].size === "single") {
        if (attrs[nextKey].size === "double") {
          input(`data.upgrades.${key}.size`).val("triple");
        } else if (attrs[nextKey].size === "triple") {
          input(`data.upgrades.${key}.size`).val("full");
        } else {
          input(`data.upgrades.${key}.size`).val("double");
        }

        input(`data.upgrades.${nextKey}.visible`).val("false");
      } else if (attrs[key].size === "double") {
        if (attrs[nextNextKey].size === "double") {
          input(`data.upgrades.${key}.size`).val("full");
        } else {
          input(`data.upgrades.${key}.size`).val("triple");
        }
        input(`data.upgrades.${nextKey}.visible`).val("false");
        input(`data.upgrades.${nextNextKey}.visible`).val("false");
      } else {
        input(`data.upgrades.${key}.size`).val("full");
        input(`data.upgrades.${nextKey}.visible`).val("false");
        input(`data.upgrades.${nextNextKey}.visible`).val("false");
        input(`data.upgrades.${nextNextNextKey}.visible`).val("false");
      }
      await this._onSubmit(event, { render: true });
    }

    if (action === "split") {
      const nextKey = `upgrade${parseInt(key.replace("upgrade", ""), 10) + 1}`;
      const nextNextKey = `upgrade${parseInt(key.replace("upgrade", ""), 10) + 2}`;
      const nextNextNextKey = `upgrade${parseInt(key.replace("upgrade", ""), 10) + 3}`;

      if (attrs[key].size === "double") {
        input(`data.upgrades.${key}.size`).val("single");
        input(`data.upgrades.${nextKey}.visible`).val(true);
        input(`data.upgrades.${nextKey}.size`).val("single");
      } else if (attrs[key].size === "triple") {
        input(`data.upgrades.${key}.size`).val("double");
        input(`data.upgrades.${nextNextKey}.visible`).val(true);
        input(`data.upgrades.${nextNextKey}.size`).val("single");
      } else {
        input(`data.upgrades.${key}.size`).val("double");
        input(`data.upgrades.${nextNextKey}.visible`).val(true);
        input(`data.upgrades.${nextNextKey}.size`).val("double");
      }
      await this._onSubmit(event, { render: true });
    }

    if (action === "link-top") {
      if (editing) {
        const linkid = a.dataset.linknumber;

        const currentValue = input(`data.${itemType}.${key}.links-top-${linkid}`).val() == "true";
        input(`data.${itemType}.${key}.links-top-${linkid}`).val(!currentValue);

        await this._onSubmit(event, { render: true });
      }
    }

    if (action === "link-right") {
      if (editing) {
        const linkid = a.dataset.linknumber;
        const currentValue = input(`data.${itemType}.${key}.links-right`).val() == "true";
        input(`data.${itemType}.${key}.links-right`).val(!currentValue);

        await this._onSubmit(event, { render: true });
      }
    }

    if (action === "img") {
      // `FilePicker.implementation` (not the base class): hosts that swap in their own picker do
      // so through CONFIG.ux.FilePicker, and constructing `FilePicker` directly bypasses it -- on
      // The Forge that means the vanilla local-Data browser instead of the Assets Library, so an
      // upload here landed somewhere the resulting path did not resolve from. Every other picker
      // in the system already goes through .implementation.
      // Position also has to be nested under `position` for ApplicationV2; the old top-level
      // top/left were ignored and the picker opened at the default spot.
      const fp = new foundry.applications.apps.FilePicker.implementation({
        type: "image",
        current: this.object.img,
        callback: async (path) => {
          await this.object.update({img: path});
        },
        position: {
          top: this.position.top + 40,
          left: this.position.left + 10,
        },
      });
      return fp.browse();
    }

    if (action === "uplink") {
      if (editing) {
        const linkid = a.dataset.key;
        const inputElement = input(`data.uplink_nodes.${linkid}`);
        const currentValue = inputElement.val() === "true";
        inputElement.val(!currentValue);
        await this._onSubmit(event, { render: true });
      }
    }
  }

  _onPopoutEditor(event) {
    event.preventDefault();
    const a = event.currentTarget.parentElement;
    const label = a.dataset.label;
    const key = a.dataset.target;

    const parent = $(a.parentElement);
    const parentPosition = $(parent).offset();

    const windowHeight = parseInt($(parent).height(), 10) + 100 < 400 ? 400 : parseInt($(parent).height(), 10) + 100;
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

  _canDragStart(selector) {
    return this.options.editable && this.object.isOwner;
  }

  _canDragDrop(selector) {
    return true;
  }

  importItemFromCollection(collection, entryId) {
    const pack = game.packs.get(collection);
    if (pack.documentName !== "Item") return;
    return pack.getDocument(entryId).then((ent) => {
      CONFIG.logger.debug(`Importing Item ${ent.name} from ${collection}`);
      return ent;
    });
  }

  async _onDropTalentToSpecialization(event) {
    let data;
    const specialization = this.object;
    const li = event.currentTarget;
    const talentId = $(li).attr("id");

    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (data.type !== "Item") return;
    } catch (err) {
      return false;
    }
    // as of v10, "id" is not passed in - instead, "uuid" is. Let's use the Foundry API to get the item Document from the uuid.
    let itemObject = await fromUuid(data.uuid);

    if (!itemObject) return;

    if (itemObject.type === "talent") {
      itemObject = await ItemHelpers.uniqueAttrs(itemObject, specialization);
      // we need to remove if this is the last instance of the talent in the specialization
      const previousItemId = $(li).find(`input[name='data.talents.${talentId}.itemId']`).val();
      const isPreviousItemFromPack = $(li).find(`input[name='data.talents.${talentId}.pack']`).val() === "" ? false : true;
      if (!isPreviousItemFromPack) {
        CONFIG.logger.debug("Non-compendium pack talent update");

        const talentList = [];
        for (let talent in specialization.system.talents) {
          if (talent.itemId === itemObject.id) {
            talentList.push(talent);
          }
        }

        // check if this is the last talent of the specializtion
        if (talentList.length === 1) {
          let tree = itemObject.system.trees;

          const index = tree.findIndex((tal) => {
            return tal === specialization.id;
          });

          // remove the specialization reference from the talent
          tree.splice(index, 1);

          let formData;
          foundry.utils.setProperty(formData, `data.trees`, tree);
          itemObject.update(formData);

          //itemObject.update({ [`data.trees`]: tree });
        }
      }

      $(li).find(`input[name='data.talents.${talentId}.name']`).val(itemObject.name);
      $(li).find(`input[name='data.talents.${talentId}.activation']`).val(itemObject.system.activation.value);
      $(li).find(`input[name='data.talents.${talentId}.activationLabel']`).val(itemObject.system.activation.label);
      $(li).find(`input[name='data.talents.${talentId}.isRanked']`).val(itemObject.system.ranked);
      $(li).find(`input[name='data.talents.${talentId}.isForceTalent']`).val(itemObject.system.isForceTalent);
      $(li).find(`input[name='data.talents.${talentId}.isConflictTalent']`).val(itemObject.system.isConflictTalent);
      $(li).find(`input[name='data.talents.${talentId}.itemId']`).val(itemObject.id);
      $(li).find(`input[name='data.talents.${talentId}.pack']`).val(itemObject.pack);

      const fields = $(li).find(`input[name='data.talents.${talentId}.name']`).parent();
      Object.keys(itemObject.system.attributes).forEach((attr) => {
        const a = itemObject.system.attributes[attr];
        $(fields).append(`<input class="talent-hidden" type="text" name="data.talents.${talentId}.attributes.${attr}.key" value="${attr}" />`);
        $(fields).append(`<input class="talent-hidden" type="text" name="data.talents.${talentId}.attributes.${attr}.value" value="${a.value}" />`);
        $(fields).append(`<input class="talent-hidden" type="text" name="data.talents.${talentId}.attributes.${attr}.modtype" value="${a.modtype}" />`);
        $(fields).append(`<input class="talent-hidden" type="text" name="data.talents.${talentId}.attributes.${attr}.mod" value="${a.mod}" />`);
      });

      // check to see if the talent already has a reference to the specialization
      if (!itemObject.system.trees.includes(specialization.id)) {
        // the talent doesn't already have the reference, add it
        let tree = itemObject.system.trees;
        tree.push(specialization.id);

        if (!data.pack) {
          let formData = {};
          foundry.utils.setProperty(formData, `data.trees`, tree);
          //itemObject.update(formData);
          //itemObject.update({ [`data.trees`]: tree });
        }
      }

      const updateData = {
        system: {
          talents: {
            [talentId]: {
              // these are cloned to avoid local-only clobbers to the dropped object
              description: foundry.utils.deepClone(itemObject.system.description),
              attributes: foundry.utils.deepClone(itemObject.system.attributes),
              isRanked: itemObject.system.ranks.ranked,
              isForceTalent: itemObject.system.isForceTalent,
              isConflictTalent: itemObject.system.isConflictTalent,
            },
          },
        },
      };

      // build a list of existing active effects and attributes so we can delete them
      const existingAttrs = specialization.system.talents[talentId].attributes || {};
      const existingEffects = specialization.getEmbeddedCollection("ActiveEffect");
      const toDelete = [];
      for (const attr of Object.keys(existingAttrs)) {
        updateData.system.talents[talentId].attributes[`-=${attr}`] = null;
        const matchingEffect = existingEffects.find(ae => ae.name === attr);
        if (matchingEffect) {
          toDelete.push(matchingEffect.id);
        }
      }

      await this._onSubmit(event);
      await specialization.update(updateData);
      // actually delete any already-existing AEs on the same talent slot
      await specialization.deleteEmbeddedDocuments("ActiveEffect", toDelete);

      await this._transferActiveEffects(itemObject);

      if (this.rendered) this.render(true);
    }
  }

  _updateSpecializationTalentReference(specializationTalentItem, talentItem) {
    CONFIG.logger.debug(`Updating Specializations Talent during sheet render`);
    specializationTalentItem.name = talentItem.name;
    specializationTalentItem.description = talentItem.system.description;
    specializationTalentItem.activation = talentItem.system.activation.value;
    specializationTalentItem.activationLabel = talentItem.system.activation.label;
    specializationTalentItem.isRanked = talentItem.system.ranks.ranked;
    specializationTalentItem.isForceTalent = talentItem.system.isForceTalent;
    specializationTalentItem.isConflictTalent = talentItem.system.isConflictTalent;
    specializationTalentItem.attributes = talentItem.system.attributes;
  }

  async _onDropItem(event) {
    let data;
    const obj = this.object;
    const li = event.currentTarget;

    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (data.type !== "Item") return;
    } catch (err) {
      return false;
    }

    // as of v10, "id" is not passed in - instead, "uuid" is. Let's use the Foundry API to get the item Document from the uuid.
    const source = await fromUuid(data.uuid);
    if (!source) return;
    // ammo dropped on a weapon is loaded in it (integrations/special-ammo.js)
    if (["weapon", "shipweapon"].includes(obj.type) && ["gear", "weapon", "shipweapon"].includes(source.type)) return SpecialAmmo.dropOn(obj, source);
    let itemObject = foundry.utils.duplicate(source);

    itemObject.id = foundry.utils.randomID(); // why do we do this?!

    // for a rank-only update, we simply update the rank of an existing attr, not transfer AEs
    let rankOnlyUpdate = false;

    if ((itemObject.type === "itemattachment" || itemObject.type === "itemmodifier") && ((obj.type === "shipweapon" && itemObject.system.type === "weapon") || obj.type === itemObject.system.type || itemObject.system.type === "all" || obj.type === "itemattachment")) {
      // Deep-clone the existing collection before mutating it. `obj.system[type]` is backed by the
      // document source (the itemmodifier/itemattachment AnyField arrays aren't cloned on prepare),
      // so bumping an existing entry's rank in place and handing the same array back to update()
      // leaves the payload identical to _source - Foundry's diff finds no change, so the rank bump
      // doesn't re-render the sheet (it only appeared after reopening). The first drop re-renders
      // because it pushes a new element and transfers Active Effects; subsequent rank-only bumps did
      // not. Cloning makes the bump a real diff. Mirrors the modifications editor's _updateObject.
      let items = foundry.utils.deepClone(obj?.system?.[itemObject.type] ?? []);
      if (!Array.isArray(items)) {
        items = Object.values(items ?? {});
      }

      const foundItem = items.find((i) => {
        return i?.name === itemObject.name || (i?.flags?.starwarsffg?.ffgimportid?.length ? i?.flags.starwarsffg.ffgimportid === itemObject.flags.starwarsffg.ffgimportid : false);
      });

      switch (itemObject.type) {
        case "itemmodifier": {
          if (parseInt(itemObject.system.rank, 10) === 0) {
            itemObject.system.rank = 1;
          }

          if (foundItem && this.object.type !== "itemattachment") {
            rankOnlyUpdate = true;
            foundItem.system.rank = (parseInt(foundItem.system.rank) + parseInt(itemObject.system.rank)).toString();
          } else {
            items.push(itemObject);
          }
          break;
        }
        case "itemattachment": {
          // Checked against the hardpoints LEFT (the adjusted total minus what installed attachments
          // already use), not the total: any attachment that fitted an empty item was accepted, so
          // an item could carry far more than it has room for.
          const hardpointsLeft = Number(this.object.system.hardpoints?.current ?? this.object.system.hardpoints?.adjusted) || 0;
          const hardpointsCost = Number(itemObject.system.hardpoints?.value) || 0;
          if (hardpointsLeft - hardpointsCost >= 0) {
            // Preserve each modification's installed (active) state rather than force-enabling
            // them, so optional modifications are not auto-installed when an attachment is added.
            // Base modifiers (system.attributes) still apply; only the optional modifications
            // start uninstalled and can be toggled on via the attachment editor.
            itemObject = await ItemHelpers.uniqueAttrs(itemObject, this.object);
            // one of them goes on, however many were carried
            if (Number(itemObject.system.quantity?.value) > 1) itemObject.system.quantity.value = 1;
            items.push(itemObject);
          } else {
            ui.notifications.warn(`Item does not have enough available hardpoints (${hardpointsLeft} left)`);
            // Rejected: stop here. Carrying on used to transfer the refused attachment's Active
            // Effects onto the item anyway, so its modifiers applied without it being installed.
            return;
          }
          break;
        }
        default: {
          return;
        }
      }

      let formData = {};
      foundry.utils.setProperty(formData, `data.${itemObject.type}`, items);

      await obj.update(formData);
      if (rankOnlyUpdate) {
        await ItemHelpers.syncAEStatus(this.object, this.object.effects);
      } else {
        await this._transferActiveEffects(itemObject);
        // ...and build the effects it should have carried but did not (imported attachments).
        await ItemHelpers.createMissingModifierEffects(this.object, [itemObject]);
        // an attachment the same character carried loose is on the item now, not in the pack as well
        // (checked: an attachment's own sheet takes the drop but has nowhere to keep it)
        const installed = itemObject.type === "itemattachment" && (obj.system.itemattachment ?? []).some((entry) => entry?._id === itemObject._id);
        if (installed && source.parent instanceof Actor && source.isOwner && source.parent.uuid === obj.actor?.uuid) {
          const left = (Number(source.system.quantity?.value) || 1) - 1;
          if (left > 0) await source.update({ "system.quantity.value": left });
          else await source.delete();
        }
      }
    }
  }

  /**
   * Transfer active effects from one item to another when they are dragged-and-dropped
   * For example, putting a quality onto a weapon should transfer the AEs to the weapon
   * @param droppedItem - the fromUuid item dropped onto this object
   * @returns {Promise<void>}
   * @private
   */
  async _transferActiveEffects(droppedItem) {
    const droppedType = droppedItem.type;
    const myType = this.object.type;
    const toCreate = [];

    // note that abilities currently don't have a UI to add activeeffects, but we'll try to transfer them anyway
    // NOTE: talent -> species is intentionally NOT transferred. When a species is added to a character
    // the createItem hook grants each species talent as its own talent item, which already carries the
    // talent's modifier Active Effect. Copying that AE onto the species as well made the modifier apply
    // twice (e.g. Gearhead). Abilities stay - their granted items are built without AEs, so the copy on
    // the species is the only application. Specialization trees manage their talent AEs via syncAEStatus,
    // so that transfer is likewise still needed.
    if (
      (droppedType === "itemattachment" && ["armour", "weapon", "shipweapon"].includes(myType)) ||
      (droppedType === "itemmodifier" && ["armour", "weapon", "shipweapon", "itemattachment"].includes(myType)) ||
      (droppedType === "ability" && myType === "species") ||
      (droppedType === "talent" && myType === "specialization")
    ) {
      CONFIG.logger.debug(`Processing transferring AEs for drag-and-drop of ${droppedType} -> ${myType}`);
      for (const activeEffect of droppedItem.effects) {
        // Build plain creation data instead of handing over the live document. Foundry serializes a
        // created embedded document from its _source, which is why this used to write the renamed
        // name straight into the source of whatever was dropped - a mutation of someone else's
        // document that outlived the drop. Copying first means the only document touched here is
        // the one being created. `name` is read off the instance so a rename applied by
        // ItemHelpers.uniqueAttrs (which lives on the prepared field, not the source) survives.
        const effectData = activeEffect.toObject?.() ?? foundry.utils.deepClone(activeEffect);
        effectData.name = activeEffect.name;
        toCreate.push(effectData);
      }
      CONFIG.logger.debug(toCreate);
      const createdEffects = await this.object.createEmbeddedDocuments("ActiveEffect", toCreate);
      await ItemHelpers.syncAEStatus(this.object, createdEffects);
      // The copies keep the on/off state they had on the dropped item; put them in line with this
      // item's equip state and the modifications' installed state, or an attachment's effects could
      // apply from armour nobody is wearing.
      if (this.object.system?.equippable && typeof this.object._syncEquipEffects === "function") {
        await this.object._syncEquipEffects();
      }
    } else {
      CONFIG.logger.debug(`Rejected transferring AEs for drag-and-drop of ${droppedType} -> ${myType}`);
    }
  }

  /**
   * Handles dragging specializations and signature abilities to the career sheet.
   * This is used for purchasing (in order to determine which specializations are career specializations)
   * @param event
   * @returns {Promise<boolean>}
   * @private
   */
  async _onDragItemCareer(event) {
    let data;

    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (data.type !== "Item") return;
    } catch (err) {
      return false;
    }

    // as of v10, "id" is not passed in - instead, "uuid" is. Let's use the Foundry API to get the item Document from the uuid.
    const itemObject = await fromUuid(data.uuid);

    if (!itemObject) return;

    // a specialization's sheet takes only Force powers here
    if (this.object.type !== "career" && itemObject.type !== "forcepower") return;

    if (itemObject.type === "specialization") {
      await this.object.update({system: {specializations: {[itemObject.id]: {name: itemObject.name, source: itemObject.uuid, id: itemObject.id}}}});
    } else if (itemObject.type === "signatureability") {
      await this.object.update({system: {signatureabilities: {[itemObject.id]: {name: itemObject.name, source: itemObject.uuid, id: itemObject.id}}}});
    } else if (itemObject.type === "forcepower" && CareerPowers.enabled) {
      await CareerPowers.addPower(this.object, itemObject);
    }
  }

  /**
   * Handles dragging talents to the species sheet.
   * @param event
   * @returns {Promise<boolean>}
   */
  async onDropItemToSpecies(event) {
    let data;

    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (data.type !== "Item") return;
    } catch (err) {
      return false;
    }

    // as of v10, "id" is not passed in - instead, "uuid" is. Let's use the Foundry API to get the item Document from the uuid.
    const itemObject = await fromUuid(data.uuid);

    if (!itemObject) return;

    if (itemObject.type === "talent") {
      await this.object.update({system: {talents: {[itemObject.id]: {name: itemObject.name, source: itemObject.uuid, id: itemObject.id}}}});
    } else if (itemObject.type === "ability") {
      await this.object.update({system: {abilities: {[itemObject.id]: {name: itemObject.name, system: {description: itemObject.system.description}}}}});
    }
    await this._transferActiveEffects(itemObject);
  }

  async _onDragItemStart(event) {}

  /**
   * Remove an talent from a species item
   * @param item - the item data for the talent to be removed
   * @param event - the event data from the onclick event
   * @returns {Promise<void>}
   * @private
   */
  async _deleteTalent(item, event) {
    event.preventDefault();
    event.stopPropagation();
    const li = $(event.currentTarget);
    const deleteId = li.data("item-id");
    delete this.item.system.talents[deleteId];
    await this.item.update({
      system: {
        talents: {
          [`-=${deleteId}`]: null
        },
      },
    });
    await this.render();
  }

  /**
   * Remove an ability from a species item
   * @param item - the item data for the ability to be removed
   * @param event - the event data from the onclick event
   * @returns {Promise<void>}
   * @private
   */
  async _deleteAbility(item, event) {
    event.preventDefault();
    event.stopPropagation();
    const li = $(event.currentTarget);
    const deleteId = li.data("item-id");
    delete this.item.system.abilities[deleteId];
    await this.item.update({
      system: {
        abilities: {
          [`-=${deleteId}`]: null
        },
      },
    });
    await this.render();
  }

   /**
   * Display details of an ability embedded in a species.
   * @private
   */
  async _itemDisplayDetails(item, event, itemDetails) {
    event.preventDefault();
    let li = $(event.currentTarget);

    // Toggle summary
    if (li.hasClass("expanded")) {
      let details = li.children(".item-details");
      details.slideUp(200, () => details.remove());
    } else {
      let div = $(`<div class="item-details">${await PopoutEditor.renderDiceImages(itemDetails.description, this.item)}</div>`);
      li.append(div.hide());
      $(div)
        .find(".rollSkillDirect")
        .on("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();

          let data = event.currentTarget.dataset;
          if (data && this.actor) {
            // Skills live on the owning actor; this item sheet's own getData has none, so reading
            // them from it threw. Roll from the actor sheet's data, as the actor sheet itself does.
            let sheet = await this.actor.sheet.getData();
            let skill = sheet.data.skills[data["skill"]];
            if (!skill) return;
            let characteristic = sheet.data.characteristics[skill.characteristic];
            let difficulty = data["difficulty"];
            await DiceHelpers.rollSkillDirect(skill, characteristic, difficulty, sheet);
          }
        });

      div.slideDown(200);
    }
    li.toggleClass("expanded");
  }

  /**
   * Currently copy-pasted from _forcePowerDisplayDetails; used to render an inline description of a clicked item
   * @param desc
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _itemDisplayDesc(desc, event) {
    event.preventDefault();
    let li = $(event.currentTarget);

    // Toggle summary
    if (li.hasClass("expanded")) {
      let details = li.children(".item-details");
      details.slideUp(200, () => details.remove());
    } else {
      let div = $(`<div class="item-details">${await foundry.applications.ux.TextEditor.enrichHTML(desc)}</div>`);
      li.append(div.hide());
      div.slideDown(200);
    }
    li.toggleClass("expanded");
  }
}
