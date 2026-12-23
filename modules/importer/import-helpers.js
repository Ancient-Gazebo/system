import Helpers from "../helpers/common.js";
import {migrateDataToSystem} from "../helpers/migration.js";
import {ItemFFG} from "../items/item-ffg.js";
import ModifierHelpers from "../helpers/modifiers.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { loadImporterLibs } from "../helpers/lazy-libs.js";
import { markRemovedKeys } from "../helpers/update-operators.js";
import { ImportRun, ADDED_FLAG, recordImportHistory, isUniqueQuality } from "../helpers/copy-sync.js";
import { careerSkillChanges, systemSkillKey } from "../helpers/skill-keys.js";
import { OGGDUDE_DESCRIPTORS } from "./oggdude/item-descriptors-data.js";

export default class ImportHelpers {
  /**
   * Verifies server path exists, and if it doesn't creates it.
   *
   * @param  {string} startingSource - Source
   * @param  {string} path - Server path to verify
   * @returns {boolean} - true if verfied, false if unable to create/verify
   */
  static async verifyPath(startingSource, path) {
    try {
      const paths = path.split("/");
      let currentSource = paths[0];

      for (let i = 0; i < paths.length; i += 1) {
        try {
          if (currentSource !== paths[i]) {
            currentSource = `${currentSource}/${paths[i]}`;
          }
          await foundry.applications.apps.FilePicker.createDirectory(startingSource, `${currentSource}`, { bucket: null });
        } catch (err) {
          CONFIG.logger.debug(`Error verifying path ${startingSource}, ${path}`, err);
        }
      }
    } catch (err) {
      return false;
    }

    return true;
  }

  /**
   * Imports binary file, by extracting from zip file and uploading to path.
   *
   * @param  {string} path - Path to image within zip file
   * @param  {object} zip - Zip file
   * @param  {object} pack - Compendium Pack
   * @returns {string} - Path to file within VTT
   */
  static async importImage(path, zip, pack) {
    if (path) {
      const serverPath = `worlds/${game.world.id}/images/packs/${pack.metadata.name}`;
      const filename = path.replace(/^.*[\\\/]/, "");
      if (!CONFIG.temporary.images) {
        CONFIG.temporary.images = [];
      }
      try {
        if (!CONFIG.temporary.images.includes(`${serverPath}/${filename}`)) {
          CONFIG.temporary.images.push(`${serverPath}/${filename}`);
          await ImportHelpers.verifyPath("data", serverPath);
          const img = await zip.file(path).async("uint8array");
          var arr = img.subarray(0, 4);
          var header = "";
          for (var a = 0; a < arr.length; a++) {
            header += arr[a].toString(16);
          }
          const type = Helpers.getMimeType(header);

          const i = new File([img], filename, { type });
          await Helpers.UploadFile("data", `${serverPath}`, i, { bucket: null });
        }

        return `${serverPath}/${filename}`;
      } catch (err) {
        CONFIG.logger.error(`Error Uploading File: ${path} to ${serverPath}`);
      }
    }
  }

  /**
   * Imports binary file, by extracting from zip file and uploading to path.
   * Uploads to a different directory than the standard importer
   *
   * @param  {string} path - Path to image within zip file
   * @param  {object} zip - Zip file
   * @param  {object} pack - Compendium Pack
   * @returns {string} - Path to file within VTT
   */
  static async importSilhouetteImage(path, zip, pack) {
    if (path) {
      const serverPath = `worlds/${game.world.id}/images/packs/${pack.metadata.name}Silhouettes`;
      const filename = path.replace(/^.*[\\\/]/, "");
      if (!CONFIG.temporary.images) {
        CONFIG.temporary.images = [];
      }
      try {
        if (!CONFIG.temporary.images.includes(`${serverPath}/${filename}`)) {
          CONFIG.temporary.images.push(`${serverPath}/${filename}`);
          await ImportHelpers.verifyPath("data", serverPath);
          const img = await zip.file(path).async("uint8array");
          var arr = img.subarray(0, 4);
          var header = "";
          for (var a = 0; a < arr.length; a++) {
            header += arr[a].toString(16);
          }
          const type = Helpers.getMimeType(header);

          const i = new File([img], filename, { type });
          await Helpers.UploadFile("data", `${serverPath}`, i, { bucket: null });
        }

        return `${serverPath}/${filename}`;
      } catch (err) {
        CONFIG.logger.error(`Error Uploading File: ${path} to ${serverPath}`);
      }
    }
  }

  /**
   * Returns the name of a file within the zip file based on a built string.
   *
   * @param  {object} zip - Zip file
   * @param  {string} type - Object Type
   * @param  {string} itemtype - Item Type
   * @param  {string} key - Item Key
   * @param {string} secondStageFilename - optional string to append to the object type; defaults to 'Images'
   * @returns {string} - Path to file within Zip File
   */
  static async getImageFilename(zip, type, itemtype, key, secondStageFilename='Images') {
    const imgFileName = `${type}${secondStageFilename}/${itemtype}${key}`;

    return Object.values(zip.files).find((file) => {
      if (file.name.includes(imgFileName)) {
        return file.name;
      }
      return undefined;
    });
  }

  /**
   * Converts and object into an update object for entity update function
   * @param  {object} newItem - Object data
   * @returns {object} - Entity Update Object
   */
  static buildUpdateData = (newItem) => {
    CONFIG.logger.debug(`Starting BuildUpdateData for item - ${newItem.name}`);
    let updateData = {};
    if (newItem.img) {
      updateData.img = newItem.img;
    }

    for (let key in newItem.data) {
      const recursiveObject = (itemkey, obj) => {
        for (let objkey in obj) {
          if (typeof obj[objkey] === "object") {
            recursiveObject(`${itemkey}.${objkey}`, obj[objkey]);
          } else {
            if (typeof obj[objkey] !== undefined) {
              const datakey = `data.${itemkey}.${objkey}`;
              updateData[datakey] = obj[objkey];
            }
          }
        }
      };

      if (typeof newItem.data[key] === "object") {
        recursiveObject(key, newItem.data[key]);
      } else {
        const datakey = `data.${key}`;
        updateData[datakey] = newItem.data[key];
      }
    }
    CONFIG.logger.debug(`Completed BuildUpdateData for item - ${newItem.name}`);
    return updateData;
  };

  /** Compendiums being read into the import cache: `{packId: Promise}` (findCompendiumEntityByImportId). */
  static _caching = {};

  /**
   * Find an entity by the import key.
   * @param  {string} type - Entity type to search for
   * @param  {string} id - Entity Id
   * @returns {object} - Entity Object Data
   */
  static findEntityByImportId(type, id) {
    return game.data[type].find((item) => {
      return item.flags.starwarsffg.ffgimportid === id;
    });
  }

  /**
   * Find a compendium entity by type an id
   * @param  {string} type - Entity type to search for
   * @param  {string} id - Entity Id
   * @returns {object} - Entity Object Data
   */
  static async findCompendiumEntityById(type, id) {
    let packs = Array.from(await game.packs.keys());
    for (let i = 0; i < packs.length; i += 1) {
      let packId = packs[i];
      const pack = await game.packs.get(packId);
      if (pack.documentName === type) {
        const entity = await pack.getDocument(id);
        if (entity) {
          return entity;
        }
      }
    }
  }

  /**
   * Find a compendium entity by type and name
   * we can encounter the ID changing seemingly during Foundry version transitions, even within minor version changes
   * @param  {string} type - Entity type to search for
   * @param {string} name - Name of the item (optional)
   * @returns {object} - Entity Object Data
   */
  static async findCompendiumEntityByName(type, name) {
    let packs = Array.from(await game.packs.keys());
    for (let i = 0; i < packs.length; i += 1) {
      let packId = packs[i];
      const pack = await game.packs.get(packId);
      if (pack.documentName === type) {
        const entity = pack.index.find(t => t.name === name);
        if (entity) {
          return await pack.getDocument(entity._id);
        }
      }
    }
  }

  static clearCache() {
    CONFIG.temporary = {};
  }


  /**
   * Find an entity by the import key.
   * @param  {string} type - Entity type to search for
   * @param  {string} id - Entity Id
   * @returns {object} - Entity Object Data
   */
  static async findCompendiumEntityByImportId(type, id, packId, itemType, skipCache) {
    if (skipCache) {
      const pack = game.packs.get(packId);
      const contents = await pack.getDocuments();
      return contents.find((item) => {
        return item.flags.starwarsffg.ffgimportid === id;
      });
    }
    const cachePack = async (packid) => {
      // Only a compendium of the type asked for. The cache is shared, and a run that imports Skills fills it
      // with their journal entries: a "+1 Vigilance" modifier (key VIGIL) then found the skill's journal entry
      // instead of being read as a skill, and the item came out with a line of text and no modifier.
      const pack = game.packs.get(packid);
      if (pack?.documentName !== type) return undefined;
      if (!CONFIG.temporary[packid] && !pack.locked) {
        // Importers of one phase run side by side, so everyone who asks while the compendium is being read waits for
        // the same read. The cache used to be put up empty and filled afterwards: whoever looked in between found
        // nothing, and imported an entry the compendium already had a second time.
        ImportHelpers._caching[packid] ??= (async () => {
          try {
            CONFIG.logger.debug(`Caching pack content ${packid}`);
            const cache = {};
            for (const doc of await pack.getDocuments()) cache[doc.flags?.starwarsffg?.ffgimportid] = foundry.utils.deepClone(doc);
            CONFIG.temporary[packid] = cache;
          } finally {
            delete ImportHelpers._caching[packid];
          }
        })();
        await ImportHelpers._caching[packid];
      }

      if (CONFIG.temporary?.[packid]?.[id]) {
        if (!itemType || CONFIG.temporary?.[packid]?.[id]?.type === itemType) {
          return packid;
        }
      }
      return undefined;
    };

    let packname;
    if (!packId) {
      let packs = Array.from(await game.packs.keys());

      await this.asyncForEach(packs, async (packid) => {
        const temppackname = await cachePack(packid);
        if (temppackname) {
          packname = temppackname;
        }
      });
    } else {
      packname = await cachePack(packId);
    }

    if (packname) {
      return CONFIG.temporary[packname][id];
    }

    return undefined;
  }

  static getAttributeObject(attributes) {
    const attrs = JXON.xmlToJs(attributes);

    let itemAttributes = {};
    if (attrs.SoakValue) {
      itemAttributes.Soak = { mod: "Soak", modtype: "Stat", value: attrs.SoakValue };
    }
    if (attrs.ForceRating) {
      itemAttributes.ForcePool = { mod: "ForcePool", modtype: "Stat", value: attrs.ForceRating };
    }
    if (attrs.StrainThreshold) {
      itemAttributes.Strain = { mod: "Strain", modtype: "Stat", value: attrs.StrainThreshold };
    }
    if (attrs.DefenseRanged) {
      itemAttributes["Defence-Ranged"] = { mod: "Defence-Ranged", modtype: "Stat", value: attrs.DefenseRanged };
    }
    if (attrs.DefenseMelee) {
      itemAttributes["Defence-Melee"] = { mod: "Defence-Melee", modtype: "Stat", value: attrs.DefenseMelee };
    }
    if (attrs.WoundThreshold) {
      itemAttributes.Wounds = { mod: "Wounds", modtype: "Stat", value: attrs.WoundThreshold };
    }

    return itemAttributes;
  }

  static getBaseModAttributeObject(mod) {
    let type;
    let modtype;
    let value = mod?.Count ? parseInt(mod.Count, 10) : 0;

    if (["BR", "AG", "INT", "CUN", "WIL", "PR"].includes(mod.Key)) {
      modtype = "Characteristic";
      type = ImportHelpers.convertOGCharacteristic(mod.Key);
    }

    if (Object.keys(CONFIG.temporary.skills).includes(mod.Key)) {
      if (mod.SkillIsCareer) {
        modtype = "Career Skill";
      } else if (mod.BoostCount || mod.SetbackCount || mod.AddSetbackCount || mod.ForceCount || mod.AdvantageCount || mod.ThreatCount || mod.SuccessCount || mod.FailureCount) {
        modtype = "Skill Boost";

        if (mod.AddSetbackCount) {
          modtype = "Skill Setback";
          value = parseInt(mod.AddSetbackCount, 10);
        }
        if (mod.SetbackCount) {
          modtype = "Skill Remove Setback";
          value = parseInt(mod.SetbackCount, 10);
        }
        if (mod.ForceCount) {
          modtype = "Force Boost"
          value = true;
        }
        if (mod.BoostCount) {
          value = parseInt(mod.BoostCount, 10);
        }
        if (mod.AdvantageCount) {
          modtype = "Skill Add Advantage";
          value = parseInt(mod.AdvantageCount, 10);
        }
        if (mod.ThreatCount) {
          modtype = "Skill Add Threat";
          value = parseInt(mod.ThreatCount, 10);
        }
        if (mod.SuccessCount) {
          modtype = "Skill Add Success";
          value = parseInt(mod.SuccessCount, 10);
        }
        if (mod.FailureCount) {
          modtype = "Skill Add Failure";
          value = parseInt(mod.FailureCount, 10);
        }
        if (mod.TriumphCount) {
          modtype = "Skill Add Triumph";
          value = parseInt(mod.TriumphCount, 10);
        }
        if (mod.DespairCount) {
          modtype = "Skill Add Despair";
          value = parseInt(mod.DespairCount, 10);
        }
      } else {
        modtype = "Skill Rank";
      }

      let skill = CONFIG.temporary.skills[mod.Key];

      if (skill.includes(":") && !skill.includes(": ")) {
        skill = skill.replace(":", ": ");
      }

      if (Object.keys(CONFIG.FFG.skills).includes(skill)) {
        type = skill;
      }
    }

    if (mod.Key === "ENCTADD") {
      modtype = "Stat";
      type = "Encumbrance";
      value = value;
    }

    if (type) {
      return { type, value: { mod: type, modtype, value } };
    }
  }

  /**
   * @param  {object} basemods
   */
  static getBaseModObject(basemods) {
    const attrs = JXON.xmlToJs(basemods);
    let itemAttributes = {};

    if (Array.isArray(attrs.Mod)) {
      attrs.Mod.forEach((mod) => {
        if (mod.Key) {
          const attr = this.getBaseModAttributeObject(mod);
          if (attr) {
            itemAttributes[attr.type] = attr.value;
          }
        } else if (mod.DieModifiers?.DieModifier) {
          if (Array.isArray(mod.DieModifiers.DieModifier)) {
            mod.DieModifiers.DieModifier.forEach((diemod) => {
              const attr = this.getBaseModAttributeObject({
                Key: diemod.SkillKey,
                ...diemod,
              });
              if (attr) {
                itemAttributes[attr.type] = attr.value;
              }
            });
          } else {
            const attr = this.getBaseModAttributeObject({
              Key: mod.DieModifiers.DieModifier.SkillKey,
              ...mod.DieModifiers.DieModifier,
            });
            if (attr) {
              itemAttributes[attr.type] = attr.value;
            }
          }
        }
      });
    }

    if (attrs?.Mod?.Key) {
      const attr = this.getBaseModAttributeObject(attrs.Mod);
      if (attr) {
        itemAttributes[attr.type] = attr.value;
      }
    } else if (attrs?.Mod?.DieModifiers?.DieModifier) {
      if (!Array.isArray(attrs.Mod.DieModifiers.DieModifier)) {
        attrs.Mod.DieModifiers.DieModifier = [attrs.Mod.DieModifiers.DieModifier];
      }
      attrs.Mod.DieModifiers.DieModifier.forEach((mod) => {
        const attr = this.getBaseModAttributeObject({
          Key: mod.SkillKey,
          ...mod,
        });
        if (attr) {
          itemAttributes[attr.type] = attr.value;
        }
      });
    }

    return itemAttributes;
  }

  static async getQualities(qualityList) {
    let qualities = [];
    let attributes = {};

    if (qualityList && !Array.isArray(qualityList)) {
      qualityList = [qualityList];
    }

    if (qualityList && qualityList.length > 0) {
      await this.asyncForEach(qualityList, async (quality) => {
        let descriptor = await ImportHelpers.findCompendiumEntityByImportId("JournalEntry", quality.Key);

        if (descriptor?.compendium?.metadata) {
          qualities.push(`<a class="entity-link" draggable="true" data-pack="${descriptor.compendium.metadata.package}.${descriptor.compendium.metadata.name}" data-id="${descriptor.id}"> ${quality.Key}  ${quality.Count ? quality.Count : ""}</a>`);
        } else {
          qualities.push(`${quality.Key} ${quality.Count ? quality.Count : ""}`);
        }

        if (quality.Key === "DEFENSIVE") {
          const nk = foundry.utils.randomID();
          const count = quality.Count ? parseInt(quality.Count) : 0;

          attributes[`attr${nk}`] = {
            isCheckbox: false,
            mod: "Defence-Melee",
            modtype: "Stat",
            value: count,
          };
        }
      });

      return { qualities, attributes };
    }
  }

  static asyncForEach = async (array, callback) => {
    for (let index = 0; index < array.length; index += 1) {
      await callback(array[index], index, array);
    }
  };

  static characteristicKeyToName(key) {}

  static minionTemplate = {
    name: "no name",
    type: "minion",
    data: {
      biography: "",
      stats: {
        forcePool: {
          max: 0
        },
        credits: {
          value: 0,
        }
      },
      characteristics: {
        Brawn: {
          value: 0,
        },
        Agility: {
          value: 0,
        },
        Intellect: {
          value: 0,
        },
        Cunning: {
          value: 0,
        },
        Willpower: {
          value: 0,
        },
        Presence: {
          value: 0,
        }
      },
      skills: {
          "Astrogation": {
            "rank": 0,
            "groupskill": false,
            "Key": "ASTRO",
          },
          "Athletics": {
            "rank": 0,
            "groupskill": false,
            "Key": "ATHL",
          },
          "Brawl": {
            "rank": 0,
            "groupskill": false,
            "Key": "BRAWL",
          },
          "Charm": {
            "rank": 0,
            "groupskill": false,
            "Key": "CHARM",
          },
          "Coercion": {
            "rank": 0,
            "groupskill": false,
            "Key": "COERC",
          },
          "Computers": {
            "rank": 0,
            "groupskill": false,
            "Key": "COMP",
          },
          "Cool": {
            "rank": 0,
            "groupskill": false,
            "Key": "COOL",
          },
          "Coordination": {
            "rank": 0,
            "groupskill": false,
            "Key": "COORD",
          },
          "Deception": {
            "rank": 0,
            "groupskill": false,
            "Key": "DECEP",
          },
          "Discipline": {
            "rank": 0,
            "groupskill": false,
            "Key": "DISC",
          },
          "Gunnery": {
            "rank": 0,
            "groupskill": false,
            "Key": "GUNN",
          },
          "Leadership": {
            "rank": 0,
            "groupskill": false,
            "Key": "LEAD",
          },
          "Lightsaber": {
            "rank": 0,
            "groupskill": false,
            "Key": "LTSABER",
          },
          "Mechanics": {
            "rank": 0,
            "groupskill": false,
            "Key": "MECH",
          },
          "Medicine": {
            "rank": 0,
            "groupskill": false,
            "Key": "MED",
          },
          "Melee": {
            "rank": 0,
            "groupskill": false,
            "Key": "MELEE",
          },
          "Negotiation": {
            "rank": 0,
            "groupskill": false,
            "Key": "NEG",
          },
          "Perception": {
            "rank": 0,
            "groupskill": false,
            "Key": "PERC",
          },
          "Piloting: Planetary": {
            "rank": 0,
            "groupskill": false,
            "Key": "PILOTPL",
          },
          "Piloting: Space": {
            "rank": 0,
            "groupskill": false,
            "Key": "PILOTSP",
          },
          "Ranged: Heavy": {
            "rank": 0,
            "groupskill": false,
            "Key": "RANGHVY",
          },
          "Ranged: Light": {
            "rank": 0,
            "groupskill": false,
            "Key": "RANGLT",
          },
          "Resilience": {
            "rank": 0,
            "groupskill": false,
            "Key": "RESIL",
          },
          "Skulduggery": {
            "rank": 0,
            "groupskill": false,
            "Key": "SKUL",
          },
          "Stealth": {
            "rank": 0,
            "groupskill": false,
            "Key": "STEAL",
          },
          "Streetwise": {
            "rank": 0,
            "groupskill": false,
            "Key": "SW",
          },
          "Survival": {
            "rank": 0,
            "groupskill": false,
            "Key": "SURV",
          },
          "Vigilance": {
            "rank": 0,
            "groupskill": false,
            "Key": "VIGIL",
          },
          "Knowledge: Core Worlds": {
            "rank": 0,
            "groupskill": false,
            "Key": "CORE",
          },
          "Knowledge: Education": {
            "rank": 0,
            "groupskill": false,
            "Key": "EDU",
          },
          "Knowledge: Lore": {
            "rank": 0,
            "groupskill": false,
            "Key": "LORE",
          },
          "Knowledge: Outer Rim": {
            "rank": 0,
            "groupskill": false,
            "Key": "OUT",
          },
          "Knowledge: Underworld": {
            "rank": 0,
            "groupskill": false,
            "Key": "UND",
          },
          "Knowledge: Warfare": {
            "rank": 0,
            "groupskill": false,
            "Key": "WARF",
          },
          "Knowledge: Xenology": {
            "rank": 0,
            "groupskill": false,
            "Key": "XEN",
          },
          "Cybernetics": {
            "rank": 0,
            "groupskill": false,
            "Key": "CYBERNETICS",
            "custom": true,
            "type": "General",
            "characteristic": "Intellect",
            "label": "Cybernetics",
          },
      },
      attributes: {},
      quantity: {
        value: 1,
        max: 1,
      },
    },
    flags: {
    },
    items: [],
  };
  static characterTemplate = {
    name: "No Name",
    type: "character",
    flags: {
    },
    data: {
      attributes: {},
      characteristics: {
        "Brawn": {
          "value": 0,
        },
        "Agility": {
          "value": 0,
        },
        "Intellect": {
          "value": 0,
        },
        "Cunning": {
          "value": 0,
        },
        "Willpower": {
          "value": 0,
        },
        "Presence": {
          "value": 0,
        },
      },
      skills: {
        "Astrogation": {
          "rank": 0,
          "careerskill": false,
          "Key": "ASTRO",
        },
        "Athletics": {
          "rank": 0,
          "careerskill": false,
          "Key": "ATHL",
        },
        "Brawl": {
          "rank": 0,
          "careerskill": false,
          "Key": "BRAWL",
        },
        "Charm": {
          "rank": 0,
          "careerskill": false,
          "Key": "CHARM",
        },
        "Coercion": {
          "rank": 0,
          "careerskill": false,
          "Key": "COERC",
        },
        "Computers": {
          "rank": 0,
          "careerskill": false,
          "Key": "COMP",
        },
        "Cool": {
          "rank": 0,
          "careerskill": false,
          "Key": "COOL",
        },
        "Coordination": {
          "rank": 0,
          "careerskill": false,
          "Key": "COORD",
        },
        "Deception": {
          "rank": 0,
          "careerskill": false,
          "Key": "DECEP",
        },
        "Discipline": {
          "rank": 0,
          "careerskill": false,
          "Key": "DISC",
        },
        "Gunnery": {
          "rank": 0,
          "careerskill": false,
          "Key": "GUNN",
        },
        "Leadership": {
          "rank": 0,
          "careerskill": false,
          "Key": "LEAD",
        },
        "Lightsaber": {
          "rank": 0,
          "careerskill": false,
          "Key": "LTSABER",
        },
        "Mechanics": {
          "rank": 0,
          "careerskill": false,
          "Key": "MECH",
        },
        "Medicine": {
          "rank": 0,
          "careerskill": false,
          "Key": "MED",
        },
        "Melee": {
          "rank": 0,
          "careerskill": false,
          "Key": "MELEE",
        },
        "Negotiation": {
          "rank": 0,
          "careerskill": false,
          "Key": "NEG",
        },
        "Perception": {
          "rank": 0,
          "careerskill": false,
          "Key": "PERC",
        },
        "Piloting: Planetary": {
          "rank": 0,
          "careerskill": false,
          "Key": "PILOTPL",
        },
        "Piloting: Space": {
          "rank": 0,
          "careerskill": false,
          "Key": "PILOTSP",
        },
        "Ranged: Heavy": {
          "rank": 0,
          "careerskill": false,
          "Key": "RANGHVY",
        },
        "Ranged: Light": {
          "rank": 0,
          "careerskill": false,
          "Key": "RANGLT",
        },
        "Resilience": {
          "rank": 0,
          "careerskill": false,
          "Key": "RESIL",
        },
        "Skulduggery": {
          "rank": 0,
          "careerskill": false,
          "Key": "SKUL",
        },
        "Stealth": {
          "rank": 0,
          "careerskill": false,
          "Key": "STEAL",
        },
        "Streetwise": {
          "rank": 0,
          "careerskill": false,
          "Key": "SW",
        },
        "Survival": {
          "rank": 0,
          "careerskill": false,
          "Key": "SURV",
        },
        "Vigilance": {
          "rank": 0,
          "careerskill": false,
          "Key": "VIGIL",
        },
        "Knowledge: Core Worlds": {
          "rank": 0,
          "careerskill": false,
          "Key": "CORE",
        },
        "Knowledge: Education": {
          "rank": 0,
          "careerskill": false,
          "Key": "EDU",
        },
        "Knowledge: Lore": {
          "rank": 0,
          "careerskill": false,
          "Key": "LORE",
        },
        "Knowledge: Outer Rim": {
          "rank": 0,
          "careerskill": false,
          "Key": "OUT",
        },
        "Knowledge: Underworld": {
          "rank": 0,
          "careerskill": false,
          "Key": "UND",
        },
        "Knowledge: Warfare": {
          "rank": 0,
          "careerskill": false,
          "Key": "WARF",
        },
        "Knowledge: Xenology": {
          "rank": 0,
          "careerskill": false,
          "Key": "XEN",
        },
        "Cybernetics": {
          "rank": 0,
          "careerskill": false,
          "Key": "CYBERNETICS",
          "custom": true,
          "type": "General",
          "characteristic": "Intellect",
          "label": "Cybernetics",
        },
      },
      stats: {
        forcePool: {
          max: 0,
        },
        credits: {
          value: 0,
        },
      },
      experience: {
      },
      obligationlist: {},
      dutylist: {},
      morality: {},
      biography: "",
      general: {},
    },
    items: [],
  };

  static async extractAdversaryCharacteristic(adversaryData, adversary)
  {
    adversaryData.Characteristics.CharCharacteristic.forEach((char) =>{
      const name = ImportHelpers.convertOGCharacteristic(char.Key);
      if (!adversary.data.attributes?.[name]) {
        adversary.data.attributes[name] = {
          key: name,
          mod: name,
          modtype: "Characteristic",
          value: 0,
        };
      }
      if (char.Rank?.PurchasedRanks) {
        let val = parseInt(char.Rank.PurchasedRanks, 10) + parseInt(char.Rank.StartingRanks, 10);
        adversary.data.characteristics[name].value = val;
        adversary.data.attributes[name].value = val;
      } else {
        let val = parseInt(char.Rank.StartingRanks, 10);
        adversary.data.characteristics[name].value = val;
        adversary.data.attributes[name].value = val;
      }
    });

    return adversary;
  }

  static async extractAdversaryAbilities(adversaryData, adversary)
  {
    // hacky way to get magic adversary abilities out of OggDude's and into VTT
    if(adversaryData.Abilities?.AdvAbility) {
      if (!Array.isArray(adversaryData.Abilities.AdvAbility)) {
        adversaryData.Abilities.AdvAbility = [adversaryData.Abilities.AdvAbility];
      }

      adversary.data.biography += "<p>&nbsp;</p>"
      adversary.data.biography += "<h3>Abilities</h3>"
      adversaryData.Abilities.AdvAbility.forEach((ability) => {
        adversary.data.biography += "<h4>"+ability.Name+"</h4>";
        adversary.data.biography += "<p>"+ability.Description+"</p>";
      });
    }
    return adversary;
  }

  static async extractAdversaryAttrs(adversaryData, adversary)
  {
    const attrs = adversaryData.Attributes;

    if (attrs.DefenseMelee) {
      var meledef = parseInt(attrs.DefenceMelee, 10);
      adversary.data.attributes["Defence-Melee"] = {value: meledef};
    }

    if (attrs.DefenseRanged) {
      var rangeddef = parseInt(attrs.DefenseRanged, 10);
      adversary.data.attributes["Ranged-Melee"] = {value: rangeddef};
    }

    if (attrs.ForceRating) {
      var forcerating = parseInt(attrs.ForceRating, 10);
      adversary.data.attributes["ForcePool"] = {value: forcerating};
    }

    var soak = 0;
    // can ignore, based on BRAWN
    // if(attrs.SoakValue?.CharRanks) {
    //   soak = parseInt(attrs.SoakValue.CharRanks, 10);
    // }
    if(attrs.SoakValue?.ItemRanks) {
      soak += parseInt(attrs.SoakValue.ItemRanks, 10);
    }
    if(attrs.SoakValue?.PurchasedRanks) {
      soak += parseInt(attrs.SoakValue.PurchasedRanks, 10);
    }
    adversary.data.attributes.Soak = {value: soak};

    // Minions don't have strain so can skip in this case
    if(adversaryData.Type !== "Minion")
    {
      var strain = 0;
      if(attrs.StrainThreshold?.StartingRanks) {
        strain += parseInt(attrs.StrainThreshold.StartingRanks, 10);
      }
      if(attrs.StrainThreshold?.ItemRanks) {
        strain += parseInt(attrs.StrainThreshold.ItemRanks, 10);
      }
      if(attrs.StrainThreshold?.PurchasedRanks) {
        strain += parseInt(attrs.StrainThreshold.PurchasedRanks, 10);
      }
      if(attrs.StrainThreshold?.CharRanks) {
        strain += parseInt(attrs.StrainThreshold.CharRanks, 10);
      }
      adversary.data.attributes.Strain = {value: strain};
    }

    var wounds = 0;
    if(attrs.WoundThreshold?.StartingRanks) {
      wounds += parseInt(attrs.WoundThreshold.StartingRanks, 10);
    }
    if(attrs.WoundThreshold?.ItemRanks) {
      wounds += parseInt(attrs.WoundThreshold.ItemRanks, 10);
    }
    if(attrs.WoundThreshold?.PurchasedRanks) {
      wounds += parseInt(attrs.WoundThreshold.PurchasedRanks, 10);
    }
    if(attrs.WoundThreshold?.CharRanks) {
      wounds += parseInt(attrs.WoundThreshold.CharRanks, 10);
    }
    adversary.data.unit_wounds = {value: wounds};
    adversary.data.attributes.Wounds = {value: wounds};

    return adversary;
  }

  static async extractAdversaryWeapons(adversaryData, adversary)
  {
    if (adversaryData.Weapons?.CharWeapon) {
      if (!Array.isArray(adversaryData.Weapons.CharWeapon)) {
        adversaryData.Weapons.CharWeapon = [adversaryData.Weapons.CharWeapon];
      }
      await this.asyncForEach(adversaryData.Weapons.CharWeapon, async (w) => {
        try {
          const weapon = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", w.ItemKey, undefined, "weapon")));
          delete weapon._id;

          const weaponItems = adversary.items.filter((s) => s.flags.starwarsffg.ffgimportid === weapon.flags.starwarsffg.ffgimportid);

          if (weaponItems.length > 0) {
            for (let i = 0; i < adversary.items.length; i += 1) {
              if (adversary.items[i].type === "weapon" && adversary.items[i].flags.starwarsffg.ffgimportid === weapon.flags.starwarsffg.ffgimportid) {
                adversary.items[i] = foundry.utils.mergeObject(weapon, adversary.items[i]);
              }
            }
          } else {
            if (w?.Count) {
              w.Count = parseInt(w.Count, 10);
            } else {
              w.Count = 1;
            }

            await this.asyncForEach(new Array(parseInt(w.Count, 10)), () => {
              adversary.items.push(weapon);
            });
          }
        } catch (err) {
          if (w.ItemKey?.length) {
            CONFIG.logger.error(`Unable to add weapon (${w.ItemKey}) to adversary.`, err);
          }
        }
      });
    }

    return adversary;
  }

  static async extractAdversaryTalents(adversaryData, adversary)
  {
    // cheese my way around getting the talents on the Adv sheet into the VTT sheet by following much the same formula
    // that we do for weapons/gear.
    if(adversaryData.Talents?.CharTalent)
    {
      if (!Array.isArray(adversaryData.Talents.CharTalent)) {
        adversaryData.Talents.CharTalent = [adversaryData.Talents.CharTalent];
      }

      await this.asyncForEach(adversaryData.Talents.CharTalent, async (t) => {
        try{
          const compTalent = await this.findCompendiumEntityByImportId("Item", t.Key, undefined, "talent");
          if(!compTalent){
            return;
          }
          const talent = JSON.parse(JSON.stringify(compTalent));
          delete talent._id;
          const talentItems = adversary.items.filter((s) => s.flags.starwarsffg.ffgimportid === talent.flags.starwarsffg.ffgimportid);
          if (talentItems.length > 0) {
            for (let i = 0; i < adversary.items.length; i += 1) {
              if (adversary.items[i].type === "talent" && adversary.items[i].flags.starwarsffg.ffgimportid === talent.flags.starwarsffg.ffgimportid) {
                adversary.items[i] = foundry.utils.mergeObject(talent, adversary.items[i]);
              }
            }
          } else {
            if(t.Ranks) {
              if(talent.data?.ranks)
              {
                let ranks = parseInt(t.Ranks, 10);
                talent.data.ranks.current = ranks;
              }
            }
            adversary.items.push(talent);
          }
        } catch (err) {
          CONFIG.logger.error(`Unable to add talent (${t.ItemKey}) to adversary.`, err);
        }
      });
    }
    return adversary;
  }

  static async extractAdversaryArmor(adversaryData, adversary)
  {
    if (adversaryData.Armor?.CharArmor) {
      if (!Array.isArray(adversaryData.Armor.CharArmor)) {
        adversaryData.Armor.CharArmor = [adversaryData.Armor.CharArmor];
      }

      await this.asyncForEach(adversaryData.Armor.CharArmor, async (w) => {
        try {
          const compArmor = await this.findCompendiumEntityByImportId("Item", w.ItemKey, undefined, "armour");
          if(compArmor) {
            const armor = JSON.parse(JSON.stringify(compArmor));
            delete armor._id;
            const armorItems = adversary.items.filter((s) => s.flags.starwarsffg.ffgimportid === armor.flags.starwarsffg.ffgimportid);

            if (armorItems.length > 0) {
              for (let i = 0; i < adversary.items.length; i += 1) {
                if (adversary.items[i].type === "armor" && adversary.items[i].flags.starwarsffg.ffgimportid === armor.flags.starwarsffg.ffgimportid) {
                  adversary.items[i] = foundry.utils.mergeObject(armor, adversary.items[i]);
                }
              }
            } else {
              if (w?.Count) {
                w.Count = parseInt(w.Count, 10);
              } else {
                w.Count = 1;
              }

              await this.asyncForEach(new Array(parseInt(w.Count, 10)), () => {
                adversary.items.push(armor);
              });
            }
          }
        } catch (err) {
          CONFIG.logger.error(`Unable to add armor (${w.ItemKey}) to adversary.`, err);
        }
      });
    }
    return adversary;
  }

  static async extractAdversaryGear(adversaryData, adversary)
  {
    if (adversaryData.Gear?.CharGear) {
      if (!Array.isArray(adversaryData.Gear.CharGear)) {
        adversaryData.Gear.CharGear = [adversaryData.Gear.CharGear];
      }
      await this.asyncForEach(adversaryData.Gear.CharGear, async (w) => {
        try {
          const compGear = await this.findCompendiumEntityByImportId("Item", w.ItemKey, undefined, "gear");
          if(compGear){
            const gear = JSON.parse(JSON.stringify(compGear));
            delete gear._id;

            let gearItem = adversary.items.find((s) => s.flags.starwarsffg.ffgimportid === gear.flags.starwarsffg.ffgimportid);

            let gearCount = 1;
            if (w?.Count) {
              gearCount = parseInt(w.Count, 10);
              gear.data.quantity = {
                value: gearCount,
              };
            }

            if (gearItem) {
              gearItem = foundry.utils.mergeObject(gear, gearItem);
              gear.data.quantity.value = gearCount;
            } else {
              adversary.items.push(gear);
            }
          }
        } catch (err) {
          CONFIG.logger.error(`Unable to add gear (${w.ItemKey}) to adversary.`, err);
        }
      });
    }
    return adversary
  }

  static async extractAdversaryPowers(adversaryData, adversary)
  {
    let forcepowers = [];
    if (adversaryData.ForceAbilities?.CharForceAbility) {
      if (Array.isArray(adversaryData.ForceAbilities.CharForceAbility)) {
        forcepowers = adversaryData.ForceAbilities.CharForceAbility;
      } else {
        forcepowers.push(adversaryData.ForceAbilities.CharForceAbility);
      }
    }

    let basicPowers = forcepowers.filter((power) => power.Key.endsWith("BASIC"));

    await this.asyncForEach(basicPowers, async (power) => {
      try{
      let powerKey = power.Key.slice(0, -5);

      const comForceAbility = await this.findCompendiumEntityByImportId("Item", powerKey, undefined, "forcepower");
      if(comForceAbility)
      {
        let force = JSON.parse(JSON.stringify(comForceAbility));
        // Just add all upgrades since there's no good way of mapping the NPC upgrades to their Character-sheet Counterparts
        // todo : find a solution to this known issue.
        Object.keys(force.data.upgrades).forEach((key) => {
          force.data.upgrades[key].islearned = true;
        });

        let forceItem = adversary.items.find((s) => s.flags.starwarsffg.ffgimportid === force.flags.starwarsffg.ffgimportid);
        if (forceItem) {
          forceItem = foundry.utils.mergeObject(force, forceItem);
        } else {
          adversary.items.push(force);
        }
      }
      } catch (err)
      {
        CONFIG.logger.error(`Unable to add force power ${power.Key} to adversary.`, err);
      }
    });
    return adversary;
  }

  static async appendKnownIssuesAndNotesToDesc(adversary)
  {
    adversary.data.biography += `<p>&nbsp;</p>
    <h1>Importer Notes</h1>
    <p>This Adversary sheet was imported from OggDude's GMTools with DrMattsuu's NPC importer for SWFVTT, there are currently a number of known issues with this process.&nbsp;</p>
    <ul>
    <li>This sheet may be missing alot of data if you skipped the Importing Data step of StarWarsFFG's <a href="https://github.com/StarWarsFoundryVTT/StarWarsFFG/wiki/Getting-started#importing-data" target="_blank" rel="noopener">Getting Started Guide</a>. It is strongly recommended that you follow that guide before attempting to import NPCs/PCs into your game</li>
    <li>Adversaries do not currently have any of the items created on the Custom Weapons, Custom Armor, or Custom Items tabs of GMTools, this is because those items do not exist in the compendium of imported items.</li>
    <li>In order for Adversary's Soak values to be displayed properly it is strongly recommended that you disable "Enable Soak Auto Calculation" in the Sheet Options.</li>
    <li>Adversaries with Force Powers are automatically granted every upgrade in the power-tree they are granted. This is because there's no good way to map the OggDude's exported Adversary force-power upgrades to the SWFVTT character ones.</li>
    <li>Adversaries Misc. abilities are currently written in the Biography section of the character sheet. This is because the Abilities are not provided in a format that can be easily mapped to Character Abilities.</li>
    <li>Talents that allow the character to exchange the characteristic used for a skill check (Lightsaber Mastery, for example) are not currently reflected on the character sheet and will need to be manually applied.</li>
    </ul>
    <p>&nbsp;</p>`;

    return adversary;
  }

  static async nemesisImport(adversaryData, updateDialog)
  {
    const npcName = adversaryData.Name;
    const npcKey = adversaryData.Key;
    const exists = game.data.actors.find((actor) => actor.flags.starwarsffg?.ffgimportid == npcKey);

    // copy template character json
    let adversary = JSON.parse(JSON.stringify(ImportHelpers.characterTemplate));
    adversary.name = npcName;
    if(adversaryData.Description)
      adversary.data.biography = adversaryData.Description;
    adversary.flags = {
      starwarsffg: {
        ffgimportid: npcKey
      }
    }

    adversary = await ImportHelpers.extractAdversaryCharacteristic(adversaryData, adversary)

    if(exists?.items)
    {
      adversary.items = exists.items;
    }

    if(adversaryData.Skills?.CharSkill)
    {
      const skills = adversaryData.Skills.CharSkill;
      skills.forEach((skill) => {
        let charSkill = Object.keys(adversary.data.skills).find((s) => adversary.data.skills[s].Key === skill.Key);

        if (!adversary.data.attributes?.[charSkill]) {
          adversary.data.attributes[charSkill] = {
            key: charSkill,
            mod: charSkill,
            modtype: "Skill Rank",
            value: 0,
          };
        }

        // Characteristic override
        if(skill.CharKeyOverride) {
          const characteristicName = ImportHelpers.convertOGCharacteristic(skill.CharKeyOverride);
          adversary.data.skills[charSkill].characteristic = characteristicName;
        }

        // add ranked skills
        if(skill.Rank) {
          adversary.data.skills[charSkill].rank = parseInt(skill.Rank.PurchasedRanks, 10);
          adversary.data.attributes[charSkill].value = parseInt(skill.Rank.PurchasedRanks, 10);
        }
        // don't need to bother with class skills, or specs/careers as adv don't have them.
      });
    }
    updateDialog(10);

    adversary = await ImportHelpers.extractAdversaryAbilities(adversaryData, adversary);

    updateDialog(20);

    adversary = await ImportHelpers.extractAdversaryAttrs(adversaryData, adversary);

    updateDialog(30);

    adversary = await ImportHelpers.extractAdversaryPowers(adversaryData, adversary);

    updateDialog(40);

    adversary = await ImportHelpers.extractAdversaryWeapons(adversaryData, adversary);

    updateDialog(50);

    adversary = await ImportHelpers.extractAdversaryTalents(adversaryData, adversary);

    updateDialog(60);

    adversary = await ImportHelpers.extractAdversaryArmor(adversaryData, adversary);

    updateDialog(70);

    adversary = await ImportHelpers.extractAdversaryGear(adversaryData, adversary);

    updateDialog(90);

    adversary = await ImportHelpers.appendKnownIssuesAndNotesToDesc(adversary);

    adversary = prep_for_v10(adversary);

    if (exists) {
      // v10 no longer allows you to clobber existing actors with mismatched items, so we rename the actor and make a new one
      adversary.name += " " + String(new Date().toLocaleString());
    }

    await Actor.create(adversary);

    updateDialog(100);
  }

  static async minionImport(adversaryData, updateDialog, subType)
  {
    const npcName = adversaryData.Name;
    const npcKey = adversaryData.Key;
    const exists = game.data.actors.find((actor) => actor.flags.starwarsffg?.ffgimportid == npcKey);

    // minion sheet data obtained from an export and reformed for importing here.
    // Deep copy our template so we don't have to have a bunch of json sat here
    let adversary = JSON.parse(JSON.stringify(ImportHelpers.minionTemplate));
    //adversary.type = subType;
    adversary.name = npcName;
    if(adversaryData.Description)
      adversary.data.biography = adversaryData.Description;
    adversary.flags = {
      starwarsffg: {
        ffgimportid: npcKey
      }
    }

    adversary = await ImportHelpers.extractAdversaryCharacteristic(adversaryData, adversary)

    if(adversaryData.Skills?.CharSkill)
    {
      const skills = adversaryData.Skills.CharSkill;
      skills.forEach((skill) => {
        let charSkill = Object.keys(adversary.data.skills).find((s) => adversary.data.skills[s].Key === skill.Key);

        if (!adversary.data.attributes?.[charSkill]) {
          adversary.data.attributes[charSkill] = {
            key: charSkill,
            mod: charSkill,
            modtype: "Skill Rank",
            value: 0,
          };
        }

        // Characteristic override
        if(skill.CharKeyOverride) {
          const characteristicName = ImportHelpers.convertOGCharacteristic(skill.CharKeyOverride);
          adversary.data.skills[charSkill].characteristic = characteristicName;
        }

        // check for purchased ranks, a sure sign of a rival class
        if(skill.Rank) {
          adversary.data.skills[charSkill].rank = parseInt(skill.Rank.PurchasedRanks, 10);
          adversary.data.attributes[charSkill].value = parseInt(skill.Rank.PurchasedRanks, 10);
          adversary.data.skills[charSkill].careerskill = true;
        }
        else {
          // minion types don't expose data unless they are group skills
          adversary.data.skills[charSkill].groupskill = true;
        }
      });
    }

    updateDialog(10);

    adversary = await ImportHelpers.extractAdversaryAbilities(adversaryData, adversary);

    updateDialog(20);

    adversary = await ImportHelpers.extractAdversaryAttrs(adversaryData, adversary);

    updateDialog(30);

    adversary = await ImportHelpers.extractAdversaryPowers(adversaryData, adversary);

    updateDialog(40);

    adversary = await ImportHelpers.extractAdversaryWeapons(adversaryData, adversary);

    updateDialog(50);

    adversary = await ImportHelpers.extractAdversaryTalents(adversaryData, adversary);

    updateDialog(60);

    adversary = await ImportHelpers.extractAdversaryArmor(adversaryData, adversary);

    updateDialog(70);

    adversary = await ImportHelpers.extractAdversaryGear(adversaryData, adversary);

    updateDialog(90);

    adversary = await ImportHelpers.appendKnownIssuesAndNotesToDesc(adversary);

    adversary = prep_for_v10(adversary);

    if (exists) {
      // v10 no longer allows you to clobber existing actors with mismatched items, so we rename the actor and make a new one
      adversary.name += " " + String(new Date().toLocaleString());
    }

    await Actor.create(adversary);

    updateDialog(100);
  }

  static async npcImport(data)
  {
    // Standalone entry point: it reaches JXON without passing through DataImporter._readFile.
    await loadImporterLibs();

    try{
      $(".import-progress.current").toggleClass("import-hidden");

      const updateDialog = (value, total = 100) => {
        $(".current .import-progress-bar")
          .width(`${Math.trunc((value / total) * 100)}%`)
          .html(`<span>${Math.trunc((value / total) * 100)}%</span>`);
      };

      const domparser = new DOMParser();
      const xmlDoc = domparser.parseFromString(data, "text/xml");
      const npcData = JXON.xmlToJs(xmlDoc);

      const adversaryData = npcData.Adversary;
      if(adversaryData === undefined){
        throw "This is not an Adversary ogd exported XML file.";
      }

      const type = adversaryData.Type;
      if(type === "Minion") {
        console.log("minion type detected");
        await ImportHelpers.minionImport(adversaryData, updateDialog, "minion");
      } else if(type === "Rival") {
        console.log("Rival type detected");
        await ImportHelpers.minionImport(adversaryData, updateDialog, "rival");
      } else if(type === "Nemesis") {
        console.log("Nemesis type detected");
        await ImportHelpers.nemesisImport(adversaryData, updateDialog);
      }

    } catch (err) {
      CONFIG.logger.error(`Error while importing NPC`, err);
      ui.notifications.error("An error occured while importing NPC!");
    }
  }

  static async characterImport(data) {
    // Standalone entry point: it reaches JXON without passing through DataImporter._readFile.
    await loadImporterLibs();

    try {
      $(".import-progress.current").toggleClass("import-hidden");

      const updateDialog = (value, total = 100) => {
        $(".current .import-progress-bar")
          .width(`${Math.trunc((value / total) * 100)}%`)
          .html(`<span>${Math.trunc((value / total) * 100)}%</span>`);
      };

      const domparser = new DOMParser();
      const xmlDoc = domparser.parseFromString(data, "text/xml");
      const characterData = JXON.xmlToJs(xmlDoc);

      if (!CONFIG.temporary) {
        CONFIG.temporary = {};
      }

      const characterName = characterData.Character.Description.CharName;

      const exists = game.data.actors.find((actor) => actor.flags?.starwarsffg?.ffgimportid === characterData.Character.Key);

      console.log(`character exists: ${exists}`)

      // copy template character json
      let character = JSON.parse(JSON.stringify(ImportHelpers.characterTemplate));

      if(characterName) {
        character.name = characterName;
      }

      character.flags = {
        starwarsffg: {
          ffgimportid: characterData.Character.Key
        }
      }

      character.data.currency = { [CONFIG.FFG?.defaultCurrency ?? "glass"]: parseInt(characterData.Character.Credits, 10) || 0 };
      character.data.experience = {
        total: parseInt(characterData.Character.Experience.ExperienceRanks.StartingRanks ?? 0, 10) + parseInt(characterData.Character.Experience.ExperienceRanks.SpeciesRanks ?? 0, 10) + parseInt(characterData.Character.Experience.ExperienceRanks.PurchasedRanks ?? 0, 10),
        available: parseInt(characterData.Character.Experience.ExperienceRanks.StartingRanks ?? 0, 10) + parseInt(characterData.Character.Experience.ExperienceRanks.SpeciesRanks ?? 0, 10) + parseInt(characterData.Character.Experience.ExperienceRanks.PurchasedRanks ?? 0, 10) - parseInt(characterData.Character.Experience.UsedExperience ?? 0, 10),
      };
      character.data.morality = {
        label: "Morality",
        strength: characterData.Character.Morality?.MoralityPairs?.MoralityPair?.StrengthKey,
        type: "Number",
        value: parseInt(characterData.Character.Morality.MoralityValue ?? 0, 10),
        weakness: characterData.Character.Morality?.MoralityPairs?.MoralityPair?.WeaknessKey,
      };
      character.data.general = {
        age: characterData.Character.Description.Age,
        build: characterData.Character.Description.Build,
        eyes: characterData.Character.Description.Eyes,
        hair: characterData.Character.Description.Hair,
        features: characterData.Character.Description.OtherFeatures,
        height: characterData.Character.Description.Height,
        gender: characterData.Character.Description.Gender,
      }

      character.data.biography = characterData.Character.Story;

      if(exists?.items)
      {
        character.items = exists.items;
      }

      characterData.Character.Characteristics.CharCharacteristic.forEach((char) => {
        const name = ImportHelpers.convertOGCharacteristic(char.Key);

        if (!character.data.attributes?.[name]) {
          character.data.attributes[name] = {
            key: name,
            mod: name,
            modtype: "Characteristic",
            value: 0,
          };
        }
        if (char.Rank?.PurchasedRanks) {
          character.data.characteristics[name].value = parseInt(char.Rank.PurchasedRanks, 10);
          character.data.attributes[name].value = parseInt(char.Rank.PurchasedRanks, 10);
        }
      });

      const skills = characterData.Character.Skills.CharSkill;

      let speciesSkills = [];

      skills.forEach((skill) => {
        let charSkill = Object.keys(character.data.skills).find((s) => character.data.skills[s].Key === skill.Key);

        if (skill.isCareer) {
          character.data.skills[charSkill].careerskill = true;
        }

        if (!character.data.attributes?.[charSkill]) {
          character.data.attributes[charSkill] = {
            key: charSkill,
            mod: charSkill,
            modtype: "Skill Rank",
            value: 0,
          };
        }

        if (skill.Rank?.PurchasedRanks) {
          character.data.skills[charSkill].rank = parseInt(skill.Rank.PurchasedRanks, 10);
          character.data.attributes[charSkill].value = parseInt(skill.Rank.PurchasedRanks, 10);
        } else if (skill.Rank?.SpeciesRanks) {
          const speciesSkill = {
            key: charSkill,
            mod: charSkill,
            modtype: "Skill Rank",
            value: parseInt(skill.Rank.SpeciesRanks, 10),
          };
          speciesSkills.push(speciesSkill);
        } else {
          character.data.skills[charSkill].rank = 0;
          character.data.attributes[charSkill].value = 0;
        }
      });

      let forcepowers = [];
      if (characterData?.Character?.ForcePowers?.CharForcePower) {
        if (Array.isArray(characterData.Character.ForcePowers.CharForcePower)) {
          forcepowers = characterData.Character.ForcePowers.CharForcePower.filter((power) => {
            if (power.ForceAbilities.CharForceAbility.find((fa) => fa.Purchased === "true")) {
              return true;
            }
            return false;
          });
        } else {
          forcepowers.push(characterData.Character.ForcePowers.CharForcePower);
        }
      }

      updateDialog(10);

      try {
        const speciesDBItem = await this.findCompendiumEntityByImportId("Item", characterData.Character.Species.SpeciesKey, undefined, "species");

        if (speciesDBItem) {
          let species = JSON.parse(JSON.stringify(speciesDBItem));

          for (let i = 0; i < speciesSkills.length; i += 1) {
            // first determine if the modifier exists, oggdudes doesn't differentiate between chosen skills (ie human) vs static skill (ie Nautolan)

            const found = Object.values(species.system.attributes).filter((attr) => attr.mod === speciesSkills[i].mod && attr.modtype === speciesSkills[i].modtype && attr.value === speciesSkills[i].value);

            if (!found?.length) {
              let attrId = Object.keys(species.system.attributes).length + 1;
              species.system.attributes[attrId] = speciesSkills[i];
            }
          }

          // does the character data already include the species
          let speciesItem = character.items.find((s) => s.flags.starwarsffg.ffgimportid === species.flags.starwarsffg.ffgimportid);

          if (speciesItem) {
            species = foundry.utils.mergeObject(species, speciesItem);
          } else {
            character.items.push(species);
          }
        }
      } catch (err) {
        CONFIG.logger.error(`Unable to add species ${characterData.Character.Species.SpeciesKey} to character.`, err);
      }

      let obligationlist = [];
      if (characterData.Character.Obligations.CharObligation) {
        let obligation = 0;
        if (Array.isArray(characterData.Character.Obligations.CharObligation)) {
          characterData.Character.Obligations.CharObligation.forEach((CharObligation) => {
            const nk = foundry.utils.randomID();
            const charobligation = {
              key: nk,
              type: CharObligation.Name,
              magnitude: CharObligation.Size,
              description: CharObligation.Notes,
            };
            character.data.obligationlist[charobligation.key] = charobligation;
            if (parseInt(CharObligation.Size, 10)) {
              obligation += parseInt(CharObligation.Size, 10);
            }
          });
        } else {
          const nk = foundry.utils.randomID();
          const charobligation = {
            key: nk,
            type: characterData.Character.Obligations.CharObligation.Name,
            magnitude: characterData.Character.Obligations.CharObligation.Size,
            description: characterData.Character.Obligations.CharObligation.Notes,
          };
          character.data.obligationlist[charobligation.key] = charobligation;
          if (parseInt(characterData.Character.Obligations.CharObligation.Size, 10)) {
            obligation += parseInt(characterData.Character.Obligations.CharObligation.Size, 10);
          }
        }
      }

      let dutylist = [];
      if (characterData.Character.Duties.CharDuty) {
        let duty = 0;
        if (Array.isArray(characterData.Character.Duties.CharDuty)) {
          characterData.Character.Duties.CharDuty.forEach((CharDuty) => {
            const nk = foundry.utils.randomID();
            const charduty = {
              key: nk,
              type: CharDuty.Name,
              magnitude: CharDuty.Size,
            };
            character.data.dutylist[charduty.key] = charduty;
            if (parseInt(CharDuty.Size, 10)) {
              duty += parseInt(CharDuty.Size, 10);
            }
          });
        } else {
          const nk = foundry.utils.randomID();
          const charduty = {
            key: nk,
            type: characterData.Character.Duties.CharDuty.Name,
            magnitude: characterData.Character.Duties.CharDuty.Size,
          };
          character.data.dutylist[charduty.key] = charduty;
          if (parseInt(characterData.Character.Duties.CharDuty.Size, 10)) {
            duty += parseInt(characterData.Character.Duties.CharDuty.Size, 10);
          }
        }
      }

      updateDialog(20);

      try {
        const career = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", characterData.Character.Career.CareerKey, undefined, "career")));
        if (career) {
          if (characterData.Character.Career.CareerSkills?.Key) {
            characterData.Character.Career.CareerSkills.Key.forEach((key) => {
              let charSkill = Object.keys(character.data.skills).find((s) => character.data.skills[s].Key === key);
              let attrId = Object.keys(career.system.attributes).find((attr) => career.system.attributes[attr].modtype === "Skill Rank" && career.system.attributes[attr].mod === charSkill);

              if (career.system.attributes?.[attrId]?.value) {
                const careerValue = parseInt(career.system.attributes[attrId].value, 10);
                career.system.attributes[attrId].value = careerValue + 1;
                if (!career.system.attributes[attrId].key) {
                  career.system.attributes[attrId].key = charSkill;
                }
              } else {
                career.system.attributes[attrId] = {
                  key: charSkill,
                  mod: charSkill,
                  modtype: "Skill Rank",
                  value: 1,
                };
              }
            });
          }

          let careerItem = character.items.find((s) => s.flags.starwarsffg.ffgimportid === career.flags.starwarsffg.ffgimportid);

          if (careerItem) {
            careerItem = foundry.utils.mergeObject(career, careerItem);
          } else {
            character.items.push(career);
          }
        }
      } catch (err) {
        CONFIG.logger.error(`Unable to add career ${characterData.Character.Career.CareerKey} to character.`, err);
      }

      updateDialog(30);

      try {
        let specialization = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", characterData.Character.Career.StartingSpecKey, undefined, "specialization")));
        if (specialization) {
          if (characterData.Character.Career.CareerSpecSkills?.Key) {
            characterData.Character.Career.CareerSpecSkills.Key.forEach((key) => {
              let charSkill = Object.keys(character.data.skills).find((s) => character.data.skills[s].Key === key);
              let attrId = Object.keys(specialization.system.attributes).find((attr) => specialization.system.attributes[attr].modtype === "Skill Rank" && specialization.system.attributes[attr].mod === charSkill);

              if (specialization.system.attributes?.[attrId]?.value) {
                const specializationValue = parseInt(specialization.system.attributes[attrId].value, 10);
                specialization.system.attributes[attrId].value = specializationValue + 1;
                if (!specialization.system.attributes[attrId].key) {
                  specialization.system.attributes[attrId].key = charSkill;
                }
              } else {
                specialization.system.attributes[attrId] = {
                  key: charSkill,
                  mod: charSkill,
                  modtype: "Skill Rank",
                  value: 1,
                };
              }
            });
          }

          const funcGetTalent = async (characterSpecTalent, itemId) => {
            if (characterSpecTalent.Purchased) {
              let output = {
                isRanked: false,
                rank: 0,
                activation: "Passive",
                islearned: false,
              };

              try {
                const talent = await this.findCompendiumEntityById("Item", itemId);
                if (talent) {
                  output.isRanked = talent.system.ranks.ranked;
                  output.rank = talent.system.ranks.current;
                  output.activation = talent.system.activation.value;
                }
                output.islearned = true;
              } catch (err) {
                CONFIG.logger.error(`Unable to add specialization ${characterSpecTalent.Key} to character.`, err);
              }
              return output;
            }
            return undefined;
          };
          let specTotal = 1;
          let specCount = 0;

          const updateDialogSpecialization = (count, total) => {
            let miniValue = Math.trunc((count / total) * 10);
            updateDialog(30 + miniValue);
          };

          if (!Array.isArray(characterData.Character.Specializations.CharSpecialization)) {
            characterData.Character.Specializations.CharSpecialization = [characterData.Character.Specializations.CharSpecialization];
          }

          if (characterData?.Character?.Specializations?.CharSpecialization?.length) {
            specTotal = characterData.Character.Specializations.CharSpecialization.length;
            updateDialogSpecialization(specCount, specTotal);
            await this.asyncForEach(characterData.Character.Specializations.CharSpecialization, async (spec) => {
              if (spec.isStartingSpec && spec.isStartingSpec === "true") {
                specTotal += spec.Talents.CharTalent.length;
                for (let i = 0; i < spec.Talents.CharTalent.length; i += 1) {
                  const talent = await funcGetTalent(spec.Talents.CharTalent[i], specialization.system.talents[`talent${i}`].itemId);
                  if (talent) {
                    specialization.system.talents[`talent${i}`] = { ...specialization.system.talents[`talent${i}`], ...talent };

                    if (spec.Talents.CharTalent[i]?.BonusChars?.BonusChar) {
                      if (Array.isArray(spec.Talents.CharTalent[i]?.BonusChars?.BonusChar)) {
                        await this.asyncForEach(spec.Talents.CharTalent[i].BonusChars.BonusChar, async (char) => {
                          let attrId = Object.keys(specialization.system.talents[`talent${i}`].attributes).length + 1;

                          specialization.system.talents[`talent${i}`].attributes[`attr${attrId}`] = {
                            isCheckbox: false,
                            mod: this.convertOGCharacteristic(char.CharKey),
                            modtype: "Characteristic",
                            value: char.Bonus,
                          };
                        });
                      } else {
                        let attrId = Object.keys(specialization.system.talents[`talent${i}`].attributes).length + 1;

                        specialization.system.talents[`talent${i}`].attributes[`attr${attrId}`] = {
                          isCheckbox: false,
                          mod: this.convertOGCharacteristic(spec.Talents.CharTalent[i].BonusChars.BonusChar.CharKey),
                          modtype: "Characteristic",
                          value: spec.Talents.CharTalent[i].BonusChars.BonusChar.Bonus,
                        };
                      }
                    }
                  }
                  specCount += 1;
                  updateDialogSpecialization(specCount, specTotal);
                }

                specCount += 1;
                updateDialogSpecialization(specCount, specTotal);

                let specializationItem = character.items.find((s) => s.flags.starwarsffg.ffgimportid === specialization.flags.starwarsffg.ffgimportid);

                if (specializationItem) {
                  specializationItem = foundry.utils.mergeObject(specialization, specializationItem);
                } else {
                  character.items.push(specialization);
                }
              } else {
                try {
                  let newspec = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", spec.Key, undefined, "specialization")));
                  specTotal += spec.Talents.CharTalent.length;
                  updateDialogSpecialization(specCount, specTotal);
                  for (let i = 0; i < spec.Talents.CharTalent.length; i += 1) {
                    const talent = await funcGetTalent(spec.Talents.CharTalent[i], newspec.system.talents[`talent${i}`].itemId);
                    if (talent) {
                      newspec.system.talents[`talent${i}`] = { ...newspec.system.talents[`talent${i}`], ...talent };

                      if (spec.Talents.CharTalent[i]?.BonusChars?.BonusChar) {
                        if (Array.isArray(spec.Talents.CharTalent[i]?.BonusChars?.BonusChar)) {
                          await this.asyncForEach(spec.Talents.CharTalent[i].BonusChars.BonusChar, async (char) => {
                            let attrId = Object.keys(newspec.system.talents[`talent${i}`].attributes).length + 1;

                            newspec.system.talents[`talent${i}`].attributes[`attr${attrId}`] = {
                              isCheckbox: false,
                              mod: this.convertOGCharacteristic(char.CharKey),
                              modtype: "Characteristic",
                              value: char.Bonus,
                            };
                          });
                        } else {
                          let attrId = Object.keys(newspec.system.talents[`talent${i}`].attributes).length + 1;

                          newspec.system.talents[`talent${i}`].attributes[`attr${attrId}`] = {
                            isCheckbox: false,
                            mod: this.convertOGCharacteristic(spec.Talents.CharTalent[i].BonusChars.BonusChar.CharKey),
                            modtype: "Characteristic",
                            value: spec.Talents.CharTalent[i].BonusChars.BonusChar.Bonus,
                          };
                        }
                      }
                    }
                    specCount += 1;
                    updateDialogSpecialization(specCount, specTotal);
                  }

                  let specializationItem = character.items.find((s) => s.flags.starwarsffg.ffgimportid === newspec.flags.starwarsffg.ffgimportid);

                  if (specializationItem) {
                    specializationItem = foundry.utils.mergeObject(newspec, specializationItem);
                  } else {
                    character.items.push(newspec);
                  }
                } catch (err) {
                  CONFIG.logger.error(`Unable to add specialization ${spec.Key} to character.`);
                }
                specCount += 1;
                updateDialogSpecialization(specCount, specTotal);
              }
            });
          }
        }
      } catch (err) {
        CONFIG.logger.error(`Unable to add specializations to character.`, err);
      }

      updateDialog(40);

      await this.asyncForEach(forcepowers, async (power) => {
        try {
          let force = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", power.Key, undefined, "forcepower")));
          for (let i = 4; i < power.ForceAbilities.CharForceAbility.length; i += 1) {
            if (power.ForceAbilities.CharForceAbility[i].Purchased) {
              force.system.upgrades[`upgrade${i - 4}`].islearned = true;
            }
          }

          let forceItem = character.items.find((s) => s.flags.starwarsffg.ffgimportid === force.flags.starwarsffg.ffgimportid);

          if (forceItem) {
            forceItem = foundry.utils.mergeObject(force, forceItem);
          } else {
            character.items.push(force);
          }
        } catch (err) {
          CONFIG.logger.error(`Unable to add force power ${forcepowers.Key} to character.`, err);
        }
      });

      updateDialog(50);

      if (characterData.Character?.Weapons?.CharWeapon) {
        if (!Array.isArray(characterData.Character.Weapons.CharWeapon)) {
          characterData.Character.Weapons.CharWeapon = [characterData.Character.Weapons.CharWeapon];
        }
        await this.asyncForEach(characterData.Character.Weapons.CharWeapon, async (w) => {
          try {
            const weapon = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", w.ItemKey, undefined, "weapon")));
            delete weapon._id;

            const weaponItems = character.items.filter((s) => s.flags.starwarsffg.ffgimportid === weapon.flags.starwarsffg.ffgimportid);

            if (weaponItems.length > 0) {
              for (let i = 0; i < character.items.length; i += 1) {
                if (character.items[i].type === "weapon" && character.items[i].flags.starwarsffg.ffgimportid === weapon.flags.starwarsffg.ffgimportid) {
                  character.items[i] = foundry.utils.mergeObject(weapon, character.items[i]);
                }
              }
            } else {
              if (w?.Count) {
                w.Count = parseInt(w.Count, 10);
              } else {
                w.Count = 1;
              }

              await this.asyncForEach(new Array(parseInt(w.Count, 10)), () => {
                character.items.push(weapon);
              });
            }
          } catch (err) {
            if (w.ItemKey?.length) {
              CONFIG.logger.error(`Unable to add weapon (${w.ItemKey}) to character.`, err);
            }
          }
        });
      }

      updateDialog(60);

      if (characterData.Character?.Armor?.CharArmor) {
        if (!Array.isArray(characterData.Character.Armor.CharArmor)) {
          characterData.Character.Armor.CharArmor = [characterData.Character.Armor.CharArmor];
        }

        await this.asyncForEach(characterData.Character.Armor.CharArmor, async (w) => {
          try {
            const armor = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", w.ItemKey, undefined, "armour")));
            delete armor._id;
            const armorItems = character.items.filter((s) => s.flags.starwarsffg.ffgimportid === armor.flags.starwarsffg.ffgimportid);

            if (armorItems.length > 0) {
              for (let i = 0; i < character.items.length; i += 1) {
                if (character.items[i].type === "armor" && character.items[i].flags.starwarsffg.ffgimportid === armor.flags.starwarsffg.ffgimportid) {
                  character.items[i] = foundry.utils.mergeObject(armor, character.items[i]);
                }
              }
            } else {
              if (w?.Count) {
                w.Count = parseInt(w.Count, 10);
              } else {
                w.Count = 1;
              }

              await this.asyncForEach(new Array(parseInt(w.Count, 10)), () => {
                character.items.push(armor);
              });
            }
          } catch (err) {
            CONFIG.logger.error(`Unable to add armor (${w.ItemKey}) to character.`, err);
          }
        });
      }

      updateDialog(70);

      if (characterData.Character?.Gear?.CharGear) {
        if (!Array.isArray(characterData.Character.Gear.CharGear)) {
          characterData.Character.Gear.CharGear = [characterData.Character.Gear.CharGear];
        }
        await this.asyncForEach(characterData.Character.Gear.CharGear, async (w) => {
          try {
            const gear = JSON.parse(JSON.stringify(await this.findCompendiumEntityByImportId("Item", w.ItemKey, undefined, "gear")));
            delete gear._id;

            let gearItem = character.items.find((s) => s.flags.starwarsffg.ffgimportid === gear.flags.starwarsffg.ffgimportid);

            let gearCount = 1;
            if (w?.Count) {
              gearCount = parseInt(w.Count, 10);
              gear.system.quantity = {
                value: gearCount,
              };
            }

            if (gearItem) {
              gearItem = foundry.utils.mergeObject(gear, gearItem);
              gear.system.quantity.value = gearCount;
            } else {
              character.items.push(gear);
            }
          } catch (err) {
            CONFIG.logger.error(`Unable to add gear (${w.ItemKey}) to character.`, err);
          }
        });
      }

      updateDialog(80);

      try {
        const serverPath = `worlds/${game.world.id}/images/characters`;
        await ImportHelpers.verifyPath("data", serverPath);

        const imge = characterData.Character.Portrait;
        if (imge) {
          const img = this.b64toBlob(imge);
          const i = new File([img], `${characterData.Character.Key}.png`, { type: "image/png" });
          await Helpers.UploadFile("data", serverPath, i, { bucket: null });
          character.img = `${serverPath}/${characterData.Character.Key}.png`;
        }
      } catch (err) {
        CONFIG.logger.error(`Failed to upload character portrait.`, err);
      }

      updateDialog(90);

      character = prep_for_v10(character);

      if (exists) {
        // v10 no longer allows you to clobber existing actors with mismatched items, so we rename the actor and make a new one
        character.name += " " + String(new Date().toLocaleString());
      }

      await Actor.create(character);

      updateDialog(100);
    } catch (err) {
      CONFIG.logger.error(`Error while importing character`, err);
      ui.notifications.error("An error occured while import character!");
    }

    CONFIG.temporary = {};
  }

  static b64toBlob = (b64Data, contentType, sliceSize) => {
    contentType = contentType || "";
    sliceSize = sliceSize || 512;

    var byteCharacters = atob(b64Data);
    var byteArrays = [];

    for (var offset = 0; offset < byteCharacters.length; offset += sliceSize) {
      var slice = byteCharacters.slice(offset, offset + sliceSize);

      var byteNumbers = new Array(slice.length);
      for (var i = 0; i < slice.length; i++) {
        byteNumbers[i] = slice.charCodeAt(i);
      }

      var byteArray = new Uint8Array(byteNumbers);

      byteArrays.push(byteArray);
    }

    var blob = new Blob(byteArrays, { type: contentType });
    return blob;
  };

  static stringToXml = (s) => {
    let data = s.replace(/^\uFEFF/, "");
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(data, "text/xml");

    return xmlDoc;
  };

  /**
   * Read data from a user provided File object
   * @param {File} file           A File object
   * @return {Promise.<String>}   A Promise which resolves to the loaded text data
   */
  static readBlobFromFile(file) {
    const reader = new FileReader();
    return new Promise((resolve, reject) => {
      reader.onload = (ev) => {
        resolve(reader.result);
      };
      reader.onerror = (ev) => {
        reader.abort();
        reject();
      };
      reader.readAsBinaryString(file);
    });
  }

  static convertOGCharacteristic(value) {
    let type;

    switch (value) {
      case "BR":
        type = "Brawn";
        break;
      case "AG":
        type = "Agility";
        break;
      case "INT":
        type = "Intellect";
        break;
      case "CUN":
        type = "Cunning";
        break;
      case "WIL":
        type = "Willpower";
        break;
      case "PR":
        type = "Presence";
        break;
    }

    return type;
  }

  /**
   * Converts sources to an array (instead of HTML) for rendering in a dedicated location
   * @param sources
   * @returns {*[]}
   */
  static getSourcesAsArray(sources) {
    const parsedSources = [];

    // if there are no sources, don't bother trying to parse
    if (!sources) {
      return parsedSources;
    }

    // normalise the shapes the XML can take into one array of source entries. The old version only
    // understood <Sources><Source/></Sources> and a single <Source Page="x">, and silently dropped
    // a bare <Source>User Data</Source> (a string) along with sibling <Source/> elements
    let arr;
    if (Array.isArray(sources)) {
      // multiple <Source> siblings without a <Sources> wrapper
      arr = sources;
    } else if (typeof sources === "string") {
      // <Source>User Data</Source> (no attributes)
      arr = [{ _: sources }];
    } else if (sources.Source !== undefined) {
      // <Sources><Source/>...</Sources> wrapper
      arr = Array.isArray(sources.Source) ? sources.Source : [sources.Source];
    } else {
      // single <Source Page="x">text</Source>
      arr = [sources];
    }

    for (const source of arr) {
      if (source == null) {
        continue;
      }
      if (typeof source === "string") {
        parsedSources.push(source);
      } else if (source.$Page != null) {
        parsedSources.push(`${source._} pg.${source.$Page}`);
      } else if (source._ != null) {
        parsedSources.push(source._);
      }
    }
    return parsedSources;
  }

  /**
   * Converts sources to text
   * @param  {} sources
   */
  static getSources(sources) {
    if (!sources) return "";

    let sourceArray = [];

    if (!sources?.Source) {
      sourceArray = [sources];
    } else {
      if (!Array.isArray(sources.Source)) {
        sourceArray = [sources.Source];
      } else {
        sourceArray = sources.Source;
      }
    }

    const text = sourceArray.map((s) => {
      if (s?.$Page) {
        return `Page ${s.$Page} - ${s._}<br>`;
      } else {
        return `${s}<br>`;
      }
    });

    const sourceText = `<p><h3>Sources:</h3>${text.join("")}</p>`;

    return sourceText;
  }

  /**
   * Cleans an OggDude description for storage by dropping the leading header line that only repeats
   * the item's name (`[H3]Name[h3]` on equipment and vehicles, `[H4]Name[h4]` on most other
   * records) and joining the remaining lines with <br>. A description that does not open with a
   * header is returned untouched, so hand-wrapped text keeps flowing as it always has. OggDude
   * markup ([B], [H3], [BR], dice codes...) is left in place for the renderer to convert.
   *
   * Replaces per-importer copies of `split('\n').slice(1)`: some dropped the first line whether or
   * not it was a header (a one-line weapon description vanished entirely), and careers ran it twice,
   * which emptied every career description with a later [H4] section.
   * @param {string} description - Raw description text from the dataset.
   * @returns {string}
   */
  static cleanDescription(description) {
    const text = (description || "").replace(/\r\n?/g, "\n").trim();
    const lines = text.split("\n");
    if (!/^\[H[1-4]\]/i.test(lines[0].trim())) {
      return text;
    }
    lines.shift();
    return lines.join("<br>").replace(/^(<br>)+/, "");
  }

  static prepareBaseObject(obj, type) {
    return {
      name: obj.Name,
      type,
      flags: {
        starwarsffg: {
          ffgimportid: obj.Key
        }
      },
      data: {},
    };
  }

  static async addImportItemToCompendium(type, data, pack, removeFirst) {
    let entry = await ImportHelpers.findCompendiumEntityByImportId(type, data.flags.starwarsffg.ffgimportid, pack.collection);
    let objClass;
    let dataType;
    switch (type) {
      case "Item": {
        objClass = Item;
        dataType = data.type;
        break;
      }
      case "JournalEntry": {
        objClass = JournalEntry;
        if (!data.img) {
          data.img = `icons/sundries/scrolls/scroll-rolled-white.webp`;
        }
        dataType = type;
        break;
      }
      case "Actor": {
        objClass = Actor;
        dataType = data.type;
        break;
      }
    }

    if (!entry) {
      // An entry the GM deleted from this compendium stays out (the deletion ledger, helpers/copy-sync.js).
      if (ImportRun.shouldSkip(pack.collection, data.flags?.starwarsffg?.ffgimportid)) {
        CONFIG.logger.debug(`Skipping ${type} ${dataType} ${data.name}: it was deleted from ${pack.collection}`);
        ImportRun.counts.skipped += 1;
        return null;
      }
      // Marked with the run, so the import review can list what this import added.
      if (ImportRun.active) {
        data.flags ??= {};
        data.flags.starwarsffg ??= {};
        data.flags.starwarsffg[ADDED_FLAG] = ImportRun.id;
        ImportRun.counts.created += 1;
      }
      let compendiumItem;
      CONFIG.logger.debug(`Importing ${type} ${dataType} ${data.name}`);
      data._id = foundry.utils.randomID();
      data.id = foundry.utils.randomID();
      data = migrateDataToSystem(data);
      switch (type) {
        case "Item":
          compendiumItem = await new CONFIG.Item.documentClass(data, { temporary: true });
          break;
        case "Actor":
          compendiumItem = await new CONFIG.Actor.documentClass(data, { temporary: true });
          break;
        case "JournalEntry":
          compendiumItem = await new CONFIG.JournalEntry.documentClass(data, { temporary: true });
          break;
        default:
          CONFIG.logger.error(`Unable to import item type ${type}, unhandled type.`);
      }
      CONFIG.logger.debug(`New ${type} ${dataType} ${data.name} : ${JSON.stringify(compendiumItem)}`);
      const crt = await pack.importDocument(compendiumItem);
      if (type === "Item") {
        // Wait for _onCreate to build the (inherent) effect before copying stats into it. A fixed
        // 50ms sleep lost this race for most items, and applyActiveEffectOnUpdate then silently
        // skipped the inherent effect: imported armour gave no soak/defence and careers and
        // specializations no career skills. Poll for it instead (bounded, for types that get one).
        const inherentTypes = ["species", "gear", "weapon", "armour", "shipattachment", "career", "specialization"];
        if (inherentTypes.includes(crt?.type)) {
          for (let waited = 0; waited < 3000 && !crt.effects.find(e => e.name === "(inherent)"); waited += 25) {
            await new Promise(r => setTimeout(r, 25));
          }
        }
        await ImportHelpers.applyActiveEffectOnUpdate(crt, data);
        await ImportHelpers.applyTalentActiveEffects(crt);
      }
      CONFIG.temporary[pack.collection][data.flags.starwarsffg.ffgimportid] = foundry.utils.deepClone(crt);
      return crt;
    } else {
      CONFIG.logger.debug(`Found existing ${type} ${dataType} ${data.name}`);
      let upd;
      if (removeFirst) {
        await pack.delete(entry._id);
        let compendiumItem;
        CONFIG.logger.debug(`Importing ${type} ${dataType} ${data.name}`);
        switch (type) {
          case "Item":
            compendiumItem = await new CONFIG.Item.documentClass(data, { temporary: true });
            break;
          case "Actor":
            compendiumItem = await new CONFIG.Actor.documentClass(data, { temporary: true });
            break;
          case "JournalEntry":
            compendiumItem = await new CONFIG.JournalEntry.documentClass(data, { temporary: true });
            break;
          default:
            CONFIG.logger.error(`Unable to import item type ${type}, unhandled type.`);
        }

        compendiumItem = migrateDataToSystem(compendiumItem);
        CONFIG.logger.debug(`New ${type} ${dataType} ${data.name} : ${JSON.stringify(compendiumItem)}`);
        upd = await pack.importDocument(compendiumItem);
      } else {
        CONFIG.logger.debug(`Updating ${type} ${dataType} ${data.name}`);

        let updateData = data;
        updateData["_id"] = entry._id;

        // Replace these maps rather than merging into them. An update merges into what is stored, so
        // anything the new data lacked survived. Whole entries were removed for four of them, but
        // never anything inside an entry, signature ability and Force power trees (`upgrades`) not
        // at all, and specializations - which build their data under `system`, where this never
        // looked - not at all either: a box kept every connector line the new tree no longer draws,
        // and a specialization's boxes piled up their modifiers, which get new keys on every import.
        // A career's signature abilities are left out: that importer writes them separately.
        const stored = entry._source?.system ?? entry.system ?? {};
        for (const field of ["attributes", "specializations", "talents", "abilities", "upgrades"]) {
          const incoming = updateData.system?.[field] ?? updateData.data?.[field];
          if (incoming && stored[field]) markRemovedKeys(stored[field], incoming);
        }

        // An entry's own image survives the update; only a default icon is replaced. The data set's
        // value is a default icon for most entries, which wiped every image set in the compendium.
        const live = pack.get(entry._id);
        const storedImg = live?._source?.img ?? entry.img;
        if (updateData.img !== undefined && updateData.img !== storedImg && ImportRun.keepImage(storedImg)) {
          delete updateData.img;
          ImportRun.counts.imagesKept += 1;
        }
        // Named qualities (Blast, Pierce...) are looked up in the Item Descriptors compendiums; without
        // them every quality key goes unresolved and the update would drop the entry's qualities. Keep
        // the stored named ones then, and take the data set's text-only "Unique Mod" entries as they come.
        const incomingMods = updateData.system?.itemmodifier ?? updateData.data?.itemmodifier;
        const storedMods = live?._source?.system?.itemmodifier ?? entry.system?.itemmodifier;
        if (type === "Item" && Array.isArray(incomingMods) && !ImportRun.hasDescriptors()) {
          const named = (storedMods ?? []).filter((mod) => !isUniqueQuality(mod));
          if (named.length) {
            const merged = [...foundry.utils.deepClone(named), ...incomingMods.filter(isUniqueQuality)];
            if (updateData.system?.itemmodifier) updateData.system.itemmodifier = merged;
            if (updateData.data?.itemmodifier) updateData.data.itemmodifier = merged;
            ImportRun.counts.qualitiesKept += 1;
          }
        }
        // What the entry held before, so copies still holding it can be told apart from customized ones.
        const before = type === "Item" ? (live?.toObject?.() ?? foundry.utils.deepClone(entry)) : null;

        upd = foundry.utils.duplicate(entry);
        updateData = migrateDataToSystem(updateData);
        CONFIG.logger.debug(`Updating ${type} ${dataType} ${data.name} : ${JSON.stringify(updateData)}`);
        try {
          if (dataType === "vehicle") {
            // don't re-import items for existing vehicles, in order to avoid duplicating them
            updateData.items = [];
          }
          await pack.get(updateData._id).update(updateData, { ffgImport: true });
          // update here does not return the UUID, so retrieve the item from the pack to get it.
          // Return (and cache) the updated record too: the copy taken before the update still had
          // the old name and data, so a career linked a renamed specialization under its old name,
          // and a specialization imported in the same run was built from its talents' old text.
          const updatedItem = await pack.get(updateData._id);
          if (type === "Item") {
            await ImportHelpers.resyncImportedEffects(updatedItem);
            if (await recordImportHistory(updatedItem, before)) ImportRun.counts.changed += 1;
          }
          upd = foundry.utils.duplicate(updatedItem);
          upd.uuid = updatedItem.uuid;
        } catch (e) {
          CONFIG.logger.error(`Failed to update ${type} ${dataType} ${data.name} : ${e.toString()}`);
        }
        if (upd.data) {
          upd.data = foundry.utils.mergeObject(upd.data, data.data);
        }
      }
      upd = migrateDataToSystem(upd);
      CONFIG.temporary[pack.collection][data.flags.starwarsffg.ffgimportid] = upd;
      return upd;
    }
  }

  /**
   * After an import updated an item in place, rebuild its Active Effects the way creating it does.
   * Every import gives the item's modifiers new keys, and its effects are named after those keys:
   * the update emptied the old effects and gave the new keys none, so a compendium talent such as
   * Grit applied nothing until a copy of it was reconciled on a character, and an old effect that
   * still held changes doubled the modifier there.
   * @param {Item} item - the compendium item just updated
   */
  static async resyncImportedEffects(item) {
    const system = item.toObject().system;
    const keys = new Set(Object.keys(system.attributes ?? {}));
    if (item.type === "specialization") {
      for (const box of Object.values(system.talents ?? {})) {
        for (const key of Object.keys(box?.attributes ?? {})) keys.add(key);
      }
    }
    const stale = item.effects.filter((effect) => effect.name?.startsWith("attr") && !keys.has(effect.name)).map((effect) => effect.id);
    if (stale.length) await item.deleteEmbeddedDocuments("ActiveEffect", stale, { noHook: true });
    await ImportHelpers.applyActiveEffectOnUpdate(item, { system });
    await ImportHelpers.applyTalentActiveEffects(item);
  }

  static async getCompendiumPack(type, name) {
    CONFIG.logger.debug(`Checking for existing compendium pack ${name}`);
    const searchName = "world." + name.toString().replaceAll(".", "").toLowerCase();
    const pack = game.packs.get(searchName);
    if (!pack) {
      const compendiumLabel = name.split(".")[name.split(".").length - 1];
      let createdCompendium;
      try {
        createdCompendium = await foundry.documents.collections.CompendiumCollection.createCompendium({
          label: compendiumLabel,
          name: name.replaceAll(".", "").toLowerCase(),
          type: type,
        });
      } catch (e) {
        // A concurrent import phase may have created this pack between our check and now.
        // Reuse the existing pack instead of aborting the import.
        const existing = game.packs.get(searchName);
        if (existing) {
          await existing.configure({ locked: false });
          return existing;
        }
        throw e;
      }
      // get the folder for the compendium, creating it if needed
      const compendiumFolder = await this.lookupOrCreateFolder(compendiumLabel);
      // move the compendium into the proper folder
      await createdCompendium.configure({
        folder: compendiumFolder.id,
      });
      return game.packs.get(searchName);
    } else {
      await pack.configure({locked: false});
    }

    return pack;
  }

  /**
   * Creates the folder structure for an oggdude import (based on what's being imported).
   * Yes, it's ugly. It can probably be refactored to be more simple. But it works, and I want to get the other
   * changes out.
   * @param packName
   * @returns {Promise<*>}
   */
  static async lookupOrCreateFolder(packName) {
    const parentFolderName = "OggDude Import";
    let parentFolder = game.folders.find((f) => f.name === parentFolderName);
    if (!parentFolder) {
      await Folder.create({
        name: parentFolderName,
        type: "Compendium",
      });
      parentFolder = game.folders.find((f) => f.name === parentFolderName);
    }

    const actorItemFolder = "Actor Items";
    const equipmentItemFolder = "Equipment";
    const vehicleItemFolder = "Vehicles";
    const characterCreatorFolderName = "Character Creator";

    if (["Careers", "ForcePowers", "SignatureAbilities", "Specializations", "Species", "Talents"].includes(packName)) {
      // create the actor item folder
      let actorFolder = game.folders.find((f) => f.name === actorItemFolder);
      if (!actorFolder) {
        await Folder.create({
          name: actorItemFolder,
          type: "Compendium",
        });
        actorFolder = game.folders.find((f) => f.name === actorItemFolder);
        await actorFolder.update({
          folder: parentFolder.id,
        });
      }
      return actorFolder;
    } else if (["ArmorAttachments", "GenericAttachments", "WeaponAttachments", "ArmorMods", "GenericMods", "WeaponMods", "Armor", "Gear", "Weapons"].includes(packName)) {
      // create or locate the top-level equipment folder
      let equipmentFolder = game.folders.find((f) => f.name === equipmentItemFolder);
      if (!equipmentFolder) {
        await Folder.create({
          name: equipmentItemFolder,
          type: "Compendium",
        });
        equipmentFolder = game.folders.find((f) => f.name === equipmentItemFolder);
        await equipmentFolder.update({
          folder: parentFolder.id,
        });
      }
      if (["ArmorAttachments", "GenericAttachments", "WeaponAttachments"].includes(packName)) {
        // create and move sub-folder
        let attachmentFolder = game.folders.find((f) => f.name === "Attachments");
        if (!attachmentFolder) {
          await Folder.create({
            name: "Attachments",
            type: "Compendium",
          });
          attachmentFolder = game.folders.find((f) => f.name === "Attachments");
          await attachmentFolder.update({
            folder: equipmentFolder.id,
          });
        }
        // we want to return the attachment folder
        equipmentFolder = attachmentFolder;
      } else if (["ArmorMods", "GenericMods", "WeaponMods"].includes(packName)) {
        // create and move sub-folder
        // create and move sub-folder
        let modFolder = game.folders.find((f) => f.name === "Mods");
        if (!modFolder) {
          await Folder.create({
            name: "Mods",
            type: "Compendium",
          });
          modFolder = game.folders.find((f) => f.name === "Mods");
          await modFolder.update({
            folder: equipmentFolder.id,
          });
        }
        // we want to return the mod folder
        equipmentFolder = modFolder;
      }
      return equipmentFolder;
    } else if (["Backgrounds", "Obligations", "Motivations"].includes(packName)) {
      // create or locate the top-level equipment folder
      let characterCreatorFolder = game.folders.find((f) => f.name === characterCreatorFolderName);
      if (!characterCreatorFolder) {
        await Folder.create({
          name: characterCreatorFolderName,
          type: "Compendium",
        });
        characterCreatorFolder = game.folders.find((f) => f.name === characterCreatorFolderName);
        await characterCreatorFolder.update({
          folder: parentFolder.id,
        });
      }
      return characterCreatorFolder;
    } else if (["VehicleWeapons", "VehicleAttachments", "VehicleMods", "Planetary", "Space"].includes(packName)) {
        // create the actor item folder
        let actorFolder = game.folders.find((f) => f.name === vehicleItemFolder);
        if (!actorFolder) {
          await Folder.create({
            name: vehicleItemFolder,
            type: "Compendium",
          });
          actorFolder = game.folders.find((f) => f.name === vehicleItemFolder);
          await actorFolder.update({
            folder: parentFolder.id,
          });
        }
        return actorFolder;
      }
    return parentFolder;
  }

  /**
   * A new modifier key. Modifiers work through the Active Effects named after their "attr*" key, and keys
   * made from the clock in one millisecond collided: two modifiers of one item overwrote each other.
   */
  static attrKey() {
    ImportHelpers._lastAttrKey = Math.max(Date.now(), (ImportHelpers._lastAttrKey ?? 0) + 1);
    return `attr${ImportHelpers._lastAttrKey}`;
  }

  /** The OggDude dice fields a skill modifier can carry, read by {@link processSkillMod}. */
  static DIE_COUNT_FIELDS = [
    "BoostCount", "SetbackCount", "AddSetbackCount", "ForceCount", "AdvantageCount", "ThreatCount", "SuccessCount",
    "FailureCount", "DecreaseDifficultyCount", "UpgradeAbilityCount", "TriumphCount", "DespairCount",
  ];

  static processCharacteristicMod(mod) {
    const modtype = "Characteristic";
    const type = ImportHelpers.convertOGCharacteristic(mod.Key);

    return {
      type: ImportHelpers.attrKey(),
      value: {
        mod: type,
        modtype,
        value: mod?.Count ? parseInt(mod.Count, 10) : 0,
      },
    };
  }

  static processSkillMod(mod, isDescriptor) {
    let type;
    let modtype;
    let value = mod?.Count ? parseInt(mod.Count, 10) : 0;

    if (isDescriptor) {
      // handle description modifiers ** Experimental **
      Object.keys(mod).forEach((m) => {
        value = parseInt(mod[m], 10);
        switch (m) {
          case "BoostCount": {
            modtype = "Roll Modifiers";
            type = "Add Boost";
          }
        }
      });
    } else {
      if (mod.SkillIsCareer) {
        modtype = "Career Skill";
        // read as "is it set": the count the data set gives a career skill (none: 0) made it do nothing
        value = true;
      } else if (ImportHelpers.DIE_COUNT_FIELDS.some((field) => mod[field])) {
        modtype = "Skill Boost";

        if (mod.AddSetbackCount) {
          modtype = "Skill Setback";
          value = parseInt(mod.AddSetbackCount, 10);
        }
        if (mod.SetbackCount) {
          modtype = "Skill Remove Setback";
          value = parseInt(mod.SetbackCount, 10);
        }
        if (mod.ForceCount) {
          modtype = "Force Boost"
          value = true;
        }
        if (mod.BoostCount) {
          value = parseInt(mod.BoostCount, 10);
        }
        if (mod.AdvantageCount) {
          modtype = "Skill Add Advantage";
          value = parseInt(mod.AdvantageCount, 10);
        }
        if (mod.ThreatCount) {
          modtype = "Skill Add Threat";
          value = parseInt(mod.ThreatCount, 10);
        }
        if (mod.SuccessCount) {
          modtype = "Skill Add Success";
          value = parseInt(mod.SuccessCount, 10);
        }
        if (mod.FailureCount) {
          modtype = "Skill Add Failure";
          value = parseInt(mod.FailureCount, 10);
        }
        // OggDude's "reduce the difficulty" field; one count per DieModifier entry
        if (mod.DecreaseDifficultyCount) {
          modtype = "Skill Decrease Difficulty";
          value = parseInt(mod.DecreaseDifficultyCount, 10);
        }
        // "upgrade the ability of Stealth checks" (Mimetic Suit, Cascader): it fell through to a "+0 skill rank"
        if (mod.UpgradeAbilityCount) {
          modtype = "Skill Add Upgrade";
          value = parseInt(mod.UpgradeAbilityCount, 10);
        }
        if (mod.TriumphCount) {
          modtype = "Skill Add Triumph";
          value = parseInt(mod.TriumphCount, 10);
        }
        if (mod.DespairCount) {
          modtype = "Skill Add Despair";
          value = parseInt(mod.DespairCount, 10);
        }
      } else {
        modtype = "Skill Rank";
      }
      if (mod.Key) {
        // The OggDude name, matched to the skill list's key: compared as-is it dropped every
        // modifier on a skill whose key is punctuated differently (Ranged-Light, Knowledge-Lore).
        type = systemSkillKey(CONFIG.temporary.skills[mod.Key]);
      } else if (mod?.Skill) {
        type = mod.Skill;
      }
    }
    if (type) {
      return { type, value: { mod: type, modtype, value } };
    }
  }

  /**
   * OggDude dice modifiers ("add a boost to Survival", "a setback to every Brawn and Agility skill") as
   * skill modifiers: one per skill and per dice field. A characteristic's or skill type's skills used to
   * share one key, so they collapsed into the first skill with the counts added up (a Biogel Suit's one
   * setback per Brawn / Agility skill became 4 on Athletics and 7 on Coordination), and an entry with two
   * fields (Physician's Kit: a boost and an advantage) kept only the last. A field the system has no
   * modifier for (UpgradeDifficultyCount) makes none, rather than a "+0 skill rank".
   */
  static async processDieMod(mod) {
    if (!Array.isArray(mod.DieModifier)) {
      mod.DieModifier = [mod.DieModifier];
    }

    let output = {
      attributes: {},
    };

    const themeSkills = async () => {
      const skillTheme = await game.settings.get("starwarsffg", "skilltheme");
      const allSkillsLists = await game.settings.get("starwarsffg", "arraySkillList");
      return allSkillsLists.find((i) => i.id === skillTheme)?.skills ?? {};
    };

    await ImportHelpers.asyncForEach(mod.DieModifier, async (dieMod) => {
      if (!dieMod) return;
      const fields = ImportHelpers.DIE_COUNT_FIELDS.filter((field) => dieMod[field]);
      let targets;
      if (dieMod.SkillKey) {
        targets = [{ Key: dieMod.SkillKey }];
      } else if (dieMod.SkillChar) {
        const skills = await themeSkills();
        const characteristic = ImportHelpers.convertOGCharacteristic(dieMod.SkillChar);
        targets = Object.keys(skills).filter((s) => skills[s].characteristic === characteristic).map((Skill) => ({ Skill }));
      } else if (dieMod.SkillType) {
        const skills = await themeSkills();
        targets = Object.keys(skills).filter((s) => String(skills[s].type ?? "").toLowerCase() === dieMod.SkillType.toLowerCase()).map((Skill) => ({ Skill }));
      } else {
        // no skill named: an "all checks" modifier (only boosts are read)
        const skillModifier = ImportHelpers.processSkillMod({ Key: dieMod.SkillKey, ...dieMod }, true);
        if (skillModifier) output.attributes[ImportHelpers.attrKey()] = skillModifier.value;
        return;
      }
      for (const target of targets) {
        for (const field of fields) {
          const skillModifier = ImportHelpers.processSkillMod({ ...target, [field]: dieMod[field] });
          // processSkillMod returns undefined for mods that don't map to a known skill; skip those
          if (skillModifier) output.attributes[ImportHelpers.attrKey()] = skillModifier.value;
        }
      }
    });

    return output;
  }

  /**
   * OggDude's descriptor for a mod key. The keys that take a quality away ("REMQUALSUNDER") or lower it
   * ("SUBQUALINACCURATE") are not in its list, so they are worded from the quality they name.
   * @param {string} key
   * @returns {?{n: string, q: number, t: string}}  name, whether it is a quality, text ({0} = the count)
   */
  static descriptor(key) {
    if (OGGDUDE_DESCRIPTORS[key]) return OGGDUDE_DESCRIPTORS[key];
    const [, change, qualityKey] = /^(REM|SUB)QUAL(\w+)$/.exec(key) ?? [];
    const quality = OGGDUDE_DESCRIPTORS[qualityKey];
    if (!quality?.q) return null;
    if (change === "SUB" && quality.t?.includes("{0}")) return { n: `Reduce ${quality.n} by 1`, q: 0, t: `Reduces ${quality.n} by {0}` };
    return { n: `Remove ${quality.n}`, q: 0, t: `Removes ${quality.n}` };
  }

  /**
   * What an OggDude modifier key that is neither a skill, a characteristic nor a quality does to an item.
   * Stats the system models become modifiers (an encumbrance threshold, soak, the Force pool); the rest
   * become a line of text, so the rule is not lost.
   * @param {string} key  the OggDude key ("ENCTADD")
   * @param {number} count  its count
   * @param {?string} itemType  "weapon", "armour", "gear", "shipweapon"
   * @returns {{attributes: object[], special: ?string, text: ?string}|null} null for a key it does not know
   */
  static extraModKey(key, count, itemType = null) {
    const stat = (mod, value, modtype = "Stat") => ({ mod, modtype, value });
    const weapon = ["weapon", "shipweapon"].includes(itemType);
    const MAP = {
      ENCTADD: () => [stat("EncumbranceMax", count)],
      ENCTADD3: () => [stat("EncumbranceMax", 3 * count)],
      // a gear implant adds to the character's soak; on armour it is the armour's own
      SOAKADD: () => [itemType === "armour" ? stat("soak", count, "Armor Stat") : stat("Soak", count)],
      FORCEADD: () => [stat("ForcePool", count)],
      // the Toughened talent: +2 wound threshold per rank
      TOUGH: () => [stat("Wounds", 2 * count)],
      BOOSTADD: () => (weapon ? [{ mod: "Add Boost", modtype: "Roll Modifiers", value: count }] : null),
      SETBACKADD: () => (weapon ? [{ mod: "Add Setback", modtype: "Roll Modifiers", value: count }] : null),
    };
    const attributes = MAP[key]?.() ?? [];
    if (key === "NOSTUN") return { attributes, special: "Cannot deal Strain damage.", text: null };
    const desc = ImportHelpers.descriptor(key);
    const text = desc?.t ? desc.t.replace("{0}", count) : null;
    if (!attributes.length && !text) return null;
    return { attributes, special: null, text };
  }

  /**
   * A named quality (Pierce, Stun Setting...) for a key no compendium holds. OggDude keeps its quality
   * definitions (ItemDescriptors.xml) inside the program and never exports them, so most worlds have no
   * Item Modifier compendium, and every quality key went unresolved: imported weapons lost them all.
   * The world's own quality item of that name is used first (the Items directory's "Qualities"), so the
   * entry matches the copies already made from it; then OggDude's built-in list, bundled with the system.
   * @param {string} key  the OggDude key ("PIERCE")
   * @param {number} count  its rank
   * @param {?string} itemType  the kind of item it is for ("weapon", "armour", ...), to pick between
   *   same-named qualities such as "Cortosis (Weapons)" and "Cortosis (Armor)"
   * @returns {?object} the quality's data, or null when the key is not a quality
   */
  static builtInQuality(key, count, itemType = null) {
    const desc = OGGDUDE_DESCRIPTORS[key];
    if (!desc?.q) return null;
    // only the kind a world quality is for ("Cortosis (Weapons)") is ignored; "(Droid Only)" names another quality
    const bare = (name) => String(name ?? "").replace(/\((weapons?|armou?r[^)]*)\)/gi, "").toLowerCase().replace(/[^a-z]/g, "");
    const wanted = bare(desc.n);
    const kinds = itemType === "armour" ? ["armour"] : ["weapon", "shipweapon"].includes(itemType) ? ["weapon", "shipweapon"] : [];
    const named = (game.items?.contents ?? []).filter((item) => item.type === "itemmodifier" && bare(item.name) === wanted);
    const world = named.find((item) => kinds.includes(item.system?.type)) ?? named.find((item) => item.system?.type === "all") ?? (kinds.length ? null : named[0]);
    let quality;
    if (world) {
      quality = world.toObject();
      for (const field of ["_id", "folder", "sort", "ownership", "_stats"]) delete quality[field];
      // a modifier of 0 does nothing (the world's Auto-Fire holds a "+0 damage"), and would only add an effect
      for (const [attrKey, attr] of Object.entries(quality.system?.attributes ?? {})) {
        if (attr && typeof attr === "object" && ["Weapon Stat", "Armor Stat"].includes(attr.modtype) && !Number(attr.value)) delete quality.system.attributes[attrKey];
      }
    } else {
      // OggDude's own text for a variant ("Vicious (Droid Only) {0}") is only its name: borrow the rules of the
      // world's quality it varies ("Vicious"), as earlier imports did
      const plainName = (name) => String(name ?? "").replace(/\([^)]*\)/g, "").toLowerCase().replace(/[^a-z]/g, "");
      const textIsName = !desc.t || plainName(desc.t.replace("{0}", "")) === plainName(desc.n);
      const base = textIsName && plainName(desc.n) !== wanted
        ? (game.items?.contents ?? []).filter((item) => item.type === "itemmodifier" && plainName(item.name) === plainName(desc.n))
          .sort((a, b) => Number(kinds.includes(b.system?.type)) - Number(kinds.includes(a.system?.type)))[0]
        : null;
      quality = {
        name: desc.n,
        type: "itemmodifier",
        system: {
          description: base?.system?.description || (desc.t ? desc.t.replace("{0}", count) : desc.n),
          attributes: {},
          type: kinds[0] ?? "all",
        },
      };
    }
    quality.id = foundry.utils.randomID();
    quality.system.rank = count;
    quality.system.showInQualities = true;
    quality.flags = foundry.utils.mergeObject(quality.flags ?? {}, { starwarsffg: { ffgimportid: key } });
    return quality;
  }

  static async processModsData(modifiersData, itemType = null) {
    let output = {
      attributes: {},
      description: "",
      itemattachment: [],
      itemmodifier: [],
    };

    if (modifiersData?.Mod || modifiersData?.Quality) {
      let mods;
      if (modifiersData?.Mod) {
        if (!Array.isArray(modifiersData.Mod)) {
          mods = [modifiersData.Mod];
        } else {
          mods = modifiersData.Mod;
        }
      } else {
        if (!Array.isArray(modifiersData.Quality)) {
          mods = [modifiersData.Quality];
        } else {
          mods = modifiersData.Quality;
        }
      }
      let unique_mods = 0;
      await this.asyncForEach(mods, async (modifier) => {
        // a blank <Key> is read as an empty object: such a mod is only its text
        if (modifier.Key && typeof modifier.Key !== "object") {
          // this is a characteristic or stat or skill or quality modifier.
          if (["BR", "AG", "INT", "CUN", "WIL", "PR"].includes(modifier.Key)) {
            // this is a characteristic modifier
            const attribute = ImportHelpers.processCharacteristicMod(modifier);

            output.attributes[attribute.type] = attribute.value;
          } else {
            let compendiumEntry = await ImportHelpers.findCompendiumEntityByImportId("Item", modifier.Key);
            if (compendiumEntry && !["itemmodifier", "talent"].includes(compendiumEntry.type)) {
              // Something else with the modifier's key: a Meditation Focus' modifier is MEDFOCUS too, so importing over
              // an earlier import found the item itself and printed its name in place of the rule.
              const talent = await ImportHelpers.findCompendiumEntityByImportId("Item", modifier.Key, undefined, "talent");
              compendiumEntry = talent ?? (ImportHelpers.descriptor(modifier.Key) ? undefined : compendiumEntry);
            }
            const extra = compendiumEntry ? null : ImportHelpers.extraModKey(modifier.Key, modifier?.Count ? parseInt(modifier.Count, 10) : 1, itemType);
            if (compendiumEntry) {
              if (compendiumEntry?.type !== "itemmodifier") {
                // a talent the item grants (TOUGH: Toughened): its name, and the modifier the system has for it
                const count = modifier?.Count ? parseInt(modifier.Count, 10) : 1;
                for (const value of ImportHelpers.extraModKey(modifier.Key, count, itemType)?.attributes ?? []) output.attributes[ImportHelpers.attrKey()] = value;
                output.description += `<div class="ffg-mod-line">${compendiumEntry.name}${count > 1 ? ` ${count}` : ""}</div>`;
              }
              if (compendiumEntry?.type === "itemmodifier") {
                const descriptor = foundry.utils.duplicate(compendiumEntry);
                descriptor.id = foundry.utils.randomID();
                descriptor.system.rank = modifier?.Count ? parseInt(modifier.Count, 10) : 1;
                output.itemmodifier.push(descriptor);
                let rank = "";
                if (descriptor.system.rank > 1) {
                  rank = `${game.i18n.localize("SWFFG.Count")} ${descriptor.system.rank}`;
                }
                output.description += `<div class="ffg-mod-line">${descriptor.name} - ${descriptor.system.description}${rank ? ` ${rank}` : ""}</div>`;
              }
            } else if (ImportHelpers.builtInQuality(modifier.Key, 1, itemType)) {
              // a named quality no compendium holds: the world's quality item, or OggDude's built-in list
              const descriptor = ImportHelpers.builtInQuality(modifier.Key, modifier?.Count ? parseInt(modifier.Count, 10) : 1, itemType);
              output.itemmodifier.push(descriptor);
              // a world quality may change the item's stats (Inferior: -1 damage). The data set's stats are the book's
              // finished figures, so the importer takes that change back out of the base (ImportHelpers.offsetQualityStats)
              for (const attr of Object.values(descriptor.system.attributes ?? {})) {
                if (!attr || !["Weapon Stat", "Armor Stat"].includes(attr.modtype) || !Number(attr.value)) continue;
                output.statOffsets ??= {};
                output.statOffsets[attr.mod] = (output.statOffsets[attr.mod] ?? 0) + Number(attr.value) * (Number(descriptor.system.rank) || 1);
              }
              const rank = descriptor.system.rank > 1 ? `${game.i18n.localize("SWFFG.Count")} ${descriptor.system.rank}` : "";
              output.description += `<div class="ffg-mod-line">${descriptor.name} - ${descriptor.system.description}${rank ? ` ${rank}` : ""}</div>`;
            } else if (Object.keys(CONFIG.temporary.skills).includes(modifier.Key)) {
              // this is a skill upgrade
              const skillModifier = ImportHelpers.processSkillMod(modifier);
              if (skillModifier) {
                // an "attr*" key: one named after the skill made no Active Effect, so the rank did nothing
                output.attributes[ImportHelpers.attrKey()] = skillModifier.value;
              }
            } else if (extra) {
              for (const value of extra.attributes) output.attributes[ImportHelpers.attrKey()] = value;
              if (extra.special) output.special = [output.special, extra.special].filter(Boolean).join(" ");
              if (extra.text) output.description += `<div class="ffg-mod-line">${extra.text}</div>`;
            } else {
              CONFIG.logger.warn(`${modifier.Key} not found`);
            }
          }
        } else if (modifier.DieModifiers) {
          // this is a die modifier
          const dieModifiers = await ImportHelpers.processDieMod(modifier.DieModifiers);
          output.attributes = foundry.utils.mergeObject(output.attributes, dieModifiers.attributes);
          // its rule in words, as a text modifier's ("upgrade all Charm, Deception and Leadership checks once")
          if (modifier.MiscDesc) output.description += `<div class="ffg-mod-line">${modifier.MiscDesc}</div>`;
        } else {
          unique_mods++;
          // this is just a text modifier
          const unique = {
            name: `Unique Mod ${unique_mods}`,
            type: "itemmodifier",
            system: {
              description: modifier.MiscDesc,
              attributes: {},
              type: "all",
              rank: modifier?.Count ? parseInt(modifier.Count, 10) : null,
            },
          };
          const descriptor = await new Item(unique, { temporary: true });
          let rank = "";
          if (unique.system.rank > 1) {
            rank = `${game.i18n.localize("SWFFG.Count")} ${unique.system.rank}`;
          }

          output.description += `<div class="ffg-mod-line">${unique.system.description}${rank ? ` ${rank}` : ""}</div>`;
          output.itemmodifier.push(descriptor);
        }
      });
    }
    return output;
  }

  /**
   * Take the stat changes of the world quality items an import borrowed (processModsData's `statOffsets`) back
   * out of the item's base stats, so that its finished figures are the data set's. Without that an Inferior
   * pistol printed at 5 damage came out at 4, and a Superior one a point above its book value.
   * @param {object} system - the item's system data being built
   * @param {...object} parts - processMods results (baseMods, qualities...) that may carry `statOffsets`
   */
  static offsetQualityStats(system, ...parts) {
    const paths = { damage: "damage", critical: "crit", encumbrance: "encumbrance", price: "price", rarity: "rarity", hardpoints: "hardpoints", soak: "soak", defence: "defence" };
    for (const part of parts) {
      for (const [mod, total] of Object.entries(part?.statOffsets ?? {})) {
        const stat = system?.[paths[mod]];
        if (!stat || typeof stat !== "object") continue;
        stat.value = (Number(stat.value) || 0) - total;
      }
    }
  }

  /**
   * @param {object} obj  the OggDude entry
   * @param {?string} itemType  the kind of item being imported ("weapon", "armour", "gear", "shipweapon"):
   *   picks between same-named qualities when no compendium holds them ({@link builtInQuality})
   */
  static async processMods(obj, itemType = null) {
    let output = {};

    if (obj?.BaseMods?.Mod) {
      output.baseMods = await ImportHelpers.processModsData(obj.BaseMods, itemType);
    }

    if (obj?.AddedMods?.Mod) {
      output.addedMods = await ImportHelpers.processModsData(obj.AddedMods, itemType);
    }

    if (obj?.Qualities?.Quality) {
      output.qualities = await ImportHelpers.processModsData(obj.Qualities, itemType);
    }

    return output;
  }

  static async processDiceMods(obj) {
    const nk = new Date().getTime();
    if (obj.Key === "BOOSTADD" || obj.Key === "ACCURATE") {
      return {
        [`attr${nk}`]: {
          modtype: "Roll Modifiers",
          mod: "Add Boost",
          value: '1',
        }
      };
    } else if (obj.Key === "INACCURATE" || obj.Key === "SETBACKADD") {
      return {
        [`attr${nk}`]: {
          modtype: "Roll Modifiers",
          mod: "Add Setback",
          value: '1',
        }
      };
    } else if (obj.Key === "SUCCADD") {
      return {
        [`attr${nk}`]: {
          modtype: "Result Modifiers",
          mod: "Add Success",
          value: '1',
        }
      };
    } else if (obj.Key === "THRADD") {
      return {
        [`attr${nk}`]: {
          modtype: "Result Modifiers",
          mod: "Add Threat",
          value: '1',
        }
      };
    } else if (obj.Key === "UPGRADEDIFF") {
      return {
        [`attr${nk}`]: {
          modtype: "Dice Modifiers",
          mod: "Upgrade Difficulty",
          value: '1',
        }
      };
    }
    return false;
  }

  static async processStatMod(mod) {
    let attributes = {};
    if (mod) {
      for (const m of Object.keys(mod)) {
        const value = parseInt(mod[m], 10);
        const modtype = "Stat";
        let type;
        switch (m) {
          case "SoakValue": {
            type = "Soak";
            break;
          }
          case "ForceRating": {
            type = "ForcePool";
            break;
          }
          case "StrainThreshold": {
            type = "Strain";
            break;
          }
          case "DefenseRanged": {
            type = "Defence-Ranged";
            break;
          }
          case "DefenseMelee": {
            type = "Defence-Melee";
            break;
          }
          case "WoundThreshold": {
            type = "Wounds";
            break;
          }
        }

        const key = `attr${new Date().getTime()}`;
        if (type) {
          attributes[key] = { mod: type, modtype, value };
        }
        // ensure further keys have a new entry
        await new Promise(r => setTimeout(r, 1));
      }
    }

    return attributes;
  }

  static async processCareerSkills(skills, includeRank) {
    let attributes = {};
    if (skills?.Key) {
      if (!Array.isArray(skills.Key)) {
        skills.Key = [skills.Key];
      }

      for (const skill of skills.Key) {
        // The OggDude name, matched to the skill list's key: compared as-is it missed every skill
        // whose key is punctuated differently (Ranged-Light, Knowledge-Lore, Piloting-Space).
        const mod = systemSkillKey(CONFIG.temporary.skills[skill]);
        if (mod) {
          const key = `attr${new Date().getTime()}`;
          // ensure further keys have a new entry
          await new Promise(r => setTimeout(r, 1));
          attributes[key] = includeRank
            ? { mod, modtype: "Skill Rank", value: 0 }
            : { mod, modtype: "Career Skill", value: true };
        } else {
          CONFIG.logger.warn(`Skill ${skill} was not found in the current skills list.`);
        }
      }
    }

    return attributes;
  }

  static async getTemplate(type) {
    // The registered DataModel is now the single source of truth for a type's data
    // shape (template.json no longer carries field definitions). Build a blank,
    // default-populated system object from the model. This produces the same shape
    // the resolved template.json used to return. Falls back to {} for unknown types.
    const cls = CONFIG.Item?.dataModels?.[type] || CONFIG.Actor?.dataModels?.[type];
    if (cls) {
      try {
        return new cls({}, { strict: false }).toObject();
      } catch (e) {
        CONFIG.logger?.warn?.(`getTemplate: could not build '${type}' from its DataModel`, e);
      }
    }
    return {};
  }

  static async createActiveEffects(item) {
    if (["species", "gear", "weapon", "armour", "shipattachment"].includes(item.type)) {
      const existingEffects = item.getEmbeddedCollection("ActiveEffect");
      // items are "created" when they are pulled from Compendiums, so don't duplicate Active Effects
      const inherentEffect = existingEffects.find(i => i.name === `(inherent)`);
      if (!inherentEffect) {
        CONFIG.logger.debug(`Creating inherent Active Effect for item ${item.name}`);
        const effects = {
          name: `(inherent)`,
          img: item.img,
          changes: [],
        };
        if (item.type === "species") {
          for (const attribute of Object.keys(item.system.attributes)) {
            const explodedMods = ModifierHelpers.explodeMod(
              item.system.attributes[attribute].modtype,
              attribute,
              item.type
            );
            for (const cur_mod of explodedMods) {
              const path = ModifierHelpers.getModKeyPath(
                cur_mod['modType'],
                cur_mod['mod']
              );
              effects.changes.push({
                key: path,
                mode: AE_MODES.ADD,
                value: item.system.attributes[attribute].value,
              });
            }
          }
        } else if (["gear", "weapon"].includes(item.type)) {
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
              mode: AE_MODES.ADD,
              value: 0,
            });
          }
        } else if (item.type === "armour") {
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
                mode: AE_MODES.ADD,
                value: 0,
              });
            }
          }
        } else if (item.type === "shipattachment") {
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
              mode: AE_MODES.ADD,
              value: 0,
            });
          }
        }

        CONFIG.logger.debug(`Creating Active Effect for ${item.name}/${item.type} on item creation`);
        CONFIG.logger.debug(effects);
        await item.createEmbeddedDocuments("ActiveEffect", [effects], { noHook: true });
      }
    }
  }

  /**
   * Given an updateObject event, update active effects on the item being updated
   * This is an importer helper so that it can operate on .system (used during import) instead of .data (used in forms)
   * @type {*|{}}
  */
  // NOTE: ActiveEffect writes below pass { noHook: true }. During import these effects
  // live on actor-less compendium items, so third-party AE-animation modules (e.g.
  // Automated Animations) crash dereferencing a null actor in their create/update/delete
  // hooks. Suppressing the document hooks for import-only writes avoids that; the
  // system's own updateActiveEffect hook is a no-op for these changes-only updates.
  static async applyActiveEffectOnUpdate(item, formData) {
    CONFIG.logger.debug("Updating active effects on item import");
    const existing = item.getEmbeddedCollection("ActiveEffect");
    const toDelete = [];
    const toUpdate = [];
    const toCreate = [];

    // first update anything inherent to the item type (such as "brawn" on "species")
    const inherentEffectName = "(inherent)";
    const inherentEffect = existing.find(e => e.name === inherentEffectName);
    if (inherentEffect && item.type === "species" && Object.keys(formData.system).includes("attributes")) {
      // A species' inherent changes are derived from its stats as a whole. The loop below adds Brawn
      // (or Willpower) onto the FIRST wounds.max (strain.max) change once per attribute that explodes
      // onto it, on top of the create path's own changes: Wounds 9 / Brawn 2 imported as wounds 8 AND
      // 11, and a character the species was dropped on got 22. Rebuild the list outright instead.
      await inherentEffect.update({ changes: ModifierHelpers.buildSpeciesInherentChanges(formData.system.attributes) }, { noHook: true });
    } else if (inherentEffect && Object.keys(formData.system).includes("attributes")) {
      for (let k of Object.keys(formData.system.attributes)) {
        if (k.startsWith("attr")) {
          // inherent effects like "brawn" on "species" only - skip user-created active effects only
          continue;
        }

        const explodedMods = ModifierHelpers.explodeMod(
          formData.system.attributes[k].modtype,
          formData.system.attributes[k].mod,
          item.type
        );

        for (const curMod of explodedMods) {
          let modPath = ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']);
          const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
          if (inherentEffectChangeIndex >= 0) {
            if (modPath === "system.stats.wounds.max" && item.type === "species") {
              inherentEffect.changes[inherentEffectChangeIndex].value = parseInt(inherentEffect.changes[inherentEffectChangeIndex].value) + parseInt(item.system.attributes.Brawn.value);
            } else if (modPath === "system.stats.strain.max" && item.type === "species") {
              inherentEffect.changes[inherentEffectChangeIndex].value = parseInt(inherentEffect.changes[inherentEffectChangeIndex].value) + parseInt(item.system.attributes.Willpower.value);
            } else {
              inherentEffect.changes[inherentEffectChangeIndex].value = formData.system.attributes[k].value;
            }
          }
        }
      }
      await inherentEffect.update({changes: inherentEffect.changes}, { noHook: true });
    }
    // some inherent effects are not in the `attribute` keyspace; make sure to get them as well
    if (inherentEffect && ["gear", "weapon", "armour"].includes(item.type)) {
      const explodedMods = ModifierHelpers.explodeMod(
        "Stat",
        "Encumbrance",
      );

      for (const curMod of explodedMods) {
        let modPath = ModifierHelpers.getModKeyPath(
          curMod['modType'],
          curMod['mod'],
        );
        const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
        if (inherentEffectChangeIndex >= 0) {
          inherentEffect.changes[inherentEffectChangeIndex].value = formData.system.encumbrance.value;
        }
      }

      if (item.type === "armour") {
        // armor has additional stats
        let explodedMods = ModifierHelpers.explodeMod(
          "Stat",
          "Defence",
        );
        for (const curMod of explodedMods) {
          let modPath = ModifierHelpers.getModKeyPath(
            curMod['modType'],
            curMod['mod'],
          );
          const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
          if (inherentEffectChangeIndex >= 0) {
            inherentEffect.changes[inherentEffectChangeIndex].value = formData.system.defence.value;
          }
        }

        explodedMods = ModifierHelpers.explodeMod(
          "Stat",
          "Soak",
        );
        for (const curMod of explodedMods) {
          let modPath = ModifierHelpers.getModKeyPath(
            curMod['modType'],
            curMod['mod'],
          );
          const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
          if (inherentEffectChangeIndex >= 0) {
            inherentEffect.changes[inherentEffectChangeIndex].value = formData.system.soak.value;
          }
        }
      }
      await inherentEffect.update({changes: inherentEffect.changes}, { noHook: true });
    } else if (inherentEffect && item.type === "shipattachment") {
      // the inherent effect is created at 0; without this an imported vehicle attachment cost no
      // hardpoints until someone opened and saved it. Mirrors the item sheet's own write.
      for (const curMod of ModifierHelpers.explodeMod("Vehicle Stat", "Vehicle.Hardpoints")) {
        const modPath = ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']);
        const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
        if (inherentEffectChangeIndex >= 0) {
          // hardpoints are _spent_, not _gained_
          inherentEffect.changes[inherentEffectChangeIndex].value = (parseInt(formData.system?.hardpoints?.value, 10) || 0) * -1;
        }
      }
      await inherentEffect.update({changes: inherentEffect.changes}, { noHook: true });
    }

    // iterate over formdata attributes to add/update them if they were added
    if (formData.system?.attributes) {
      for (let k of Object.keys(formData.system.attributes)) {
        const match = existing.find(i => i.name === k);
        const explodedMods = ModifierHelpers.explodeMod(
          formData.system.attributes[k].modtype,
          formData.system.attributes[k].mod,
          item.type
        );

        const changes = [];
        for (const curMod of explodedMods) {
          changes.push({
            key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
            mode: AE_MODES.ADD,
            value: formData.system.attributes[k].value,
          });
        }

        if (match) {
          // existing entry
          CONFIG.logger.debug(`>>>> Staged AE changes for update: ${JSON.stringify(changes)}`);
          await match.update({
            changes: changes,
          }, { noHook: true });
        } else if (k.startsWith("attr")) {
          // new entry
          const effect = {
            name: k,
            icon: item.img,
            changes: changes,
          };
          CONFIG.logger.debug(`>>>> Staged AE for creation: ${JSON.stringify(effect)}`);
          toCreate.push(effect);
        }
      }
    }

    // careers and specializations are created with the template, then populated with the data passed in
    // check for careerSkills being set and update them
    if (["career", "specialization"].includes(item.type) && inherentEffect) {
      await inherentEffect.update({changes: careerSkillChanges(item.system.careerSkills)}, { noHook: true });
    }

    if (toCreate.length) {
      await item.createEmbeddedDocuments("ActiveEffect", toCreate, { noHook: true });
    }

    if (toDelete.length) {
      await item.deleteEmbeddedDocuments("ActiveEffect", toDelete, { noHook: true });
    }

    CONFIG.logger.debug("applyActiveEffectOnUpdate", toCreate, toUpdate, toDelete);
  }

  /**
   * Create active effects on specializations during import
   * This is required because embedded items like talents normally get their AEs created from the embedded item editor,
   * which is not in use during import.
   * @param specialization - specialization with talents on it to create AEs for
   * @returns {Promise<void>}
   */
  static async applyTalentActiveEffects(specialization) {
    if (specialization.type !== "specialization") {
      return;
    }
    CONFIG.logger.debug(`Transferring Active Effects from talents for specialization ${specialization.name}`);
    const toCreate = [];
    // Never create a second effect for a modifier that already has one. This used to push blindly,
    // so anything that had already built the tree's effects (a re-import over an existing entry, or
    // the reconcile pass on create) ended up with two effects under one name - and since every
    // consumer looks an effect up BY NAME, the duplicate is invisible while it doubles the modifier.
    const existingNames = new Set(specialization.getEmbeddedCollection("ActiveEffect").map(e => e.name));
    // iterate over talents, find attributes on them, and create active effects
    for (const talentId of Object.keys(specialization.system.talents)) {
      const talent = specialization.system.talents[talentId];
      if (Object.keys(talent).includes("attributes")) {
        for (const attributeName of Object.keys(talent.attributes)) {
          const attribute = talent.attributes[attributeName];
          const explodedMods = ModifierHelpers.explodeMod(
            attribute.modtype,
            attribute.mod,
            "talent"
          );

          const changes = [];
          for (const curMod of explodedMods) {
            const changeKey = ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']);
            // only create an active effect if the mod is a type requiring one (e.g., weapon stats don't)
            if (changeKey) {
              changes.push({
                key: changeKey,
                mode: AE_MODES.ADD,
                value: attribute.value,
              });
            }
          }

          if (changes.length && !existingNames.has(attributeName)) {
            existingNames.add(attributeName);
            toCreate.push({
              name: attributeName,
              img: talent.img,
              changes: changes,
              disabled: true,
            });
          }
        }
      }
    }
    CONFIG.logger.debug(toCreate);
    if (toCreate.length) {
      await specialization.createEmbeddedDocuments("ActiveEffect", toCreate, { noHook: true });
    }
  }
}

/*
  Rather than update the functions to reflect v10, simply modify the resulting data structure to reflect the expected
    format
 */
function prep_for_v10(actor) {
  actor.system = actor.data;
  // iterate over items so we can iterate over their modifiers
  actor.items.forEach(function (item) {
    if (item.system.hasOwnProperty('itemmodifier')) {
      item.system?.itemmodifier.forEach(function (modifier) {
        if (modifier) { // handle null modifiers (often from bad input)
          modifier.system = modifier.data;
        }
      });
    }
  });
  return actor;
}
