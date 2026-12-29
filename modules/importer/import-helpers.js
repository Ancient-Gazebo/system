import Helpers from "../helpers/common.js";
import {migrateDataToSystem} from "../helpers/migration.js";
import ModifierHelpers from "../helpers/modifiers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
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
            if (obj[objkey] !== undefined) {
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
    return game[type].find((item) => item.flags?.starwarsffg?.ffgimportid === id)?.toObject();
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
      if (pack.documentName === type && pack.index.has(id)) {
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
      const contents = (await game.packs.get(packId)?.getDocuments()) ?? [];
      return contents.find((item) => {
        return item.flags?.starwarsffg?.ffgimportid === id;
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

  static asyncForEach = async (array, callback) => {
    for (let index = 0; index < array.length; index += 1) {
      await callback(array[index], index, array);
    }
  };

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
      morality: {},
      biography: "",
      general: {},
    },
    items: [],
  };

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
    // A character XML does not allow (OggDude writes "&#x1F;" from pasted text) ends the browser's reading of
    // the file there, and every entry after it would be missing.
    const illegal = (code) => (code < 0x20 && ![0x9, 0xa, 0xd].includes(code)) || (code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff || code > 0x10ffff;
    const data = s
      .replace(/^\uFEFF/, "")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, "")
      .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (match, hex, dec) => (illegal(hex ? parseInt(hex, 16) : parseInt(dec, 10)) ? "" : match));
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(data, "text/xml");
    const broken = xmlDoc.querySelector("parsererror");
    if (broken) {
      const root = [...xmlDoc.documentElement.children].find((child) => child !== broken)?.nodeName ?? xmlDoc.documentElement.nodeName;
      CONFIG.logger.warn(`Part of an XML file could not be read (${root}): ${broken.textContent}`);
      ui.notifications.error(game.i18n.format("SWFFG.Notifications.Import.BrokenXml", { entry: root }), { permanent: true });
    }

    return xmlDoc;
  };

  /** <Custom> values, ranked by how much of the record the data set's author wrote. */
  static AUTHORED = { AddedItem: 3, CustomItem: 2, DescOnly: 1 };

  /**
   * One file per OggDude key, for the types kept one record to a file. An export can carry several records with the
   * same key (the stock one and a reworked copy, or earlier versions left behind under their old names), and the
   * compendium keeps one entry per key, so whichever was read last won, and every import wrote one version over the
   * other. Keep one that is not marked "REMOVE ..." (OggDude cannot delete a record, so authors rename it), then
   * the most authored one, then the highest version in the name ("Bind (reSpecialized) 1.22"), then the newest file.
   * @param {object} zip
   * @param {object[]} files
   * @returns {Promise<object[]>}
   */
  static async onePerKey(zip, files) {
    const chosen = new Map();
    for (const file of files) {
      let key = file.name;
      let rank = [0, 0, 0, 0];
      try {
        const record = this.stringToXml(await zip.file(file.name).async("text")).documentElement;
        const child = (name) => [...record.children].find((node) => node.nodeName === name)?.textContent?.trim() ?? "";
        const name = child("Name");
        key = child("Key") || file.name;
        rank = [/^REMOVE\b/.test(name) ? 0 : 1, this.AUTHORED[child("Custom")] ?? 0, Number(name.match(/\s(\d+\.\d+)$/)?.[1] ?? 0), file.date?.getTime?.() ?? 0];
      } catch (err) {
        CONFIG.logger.warn(`Could not read ${file.name}`, err);
      }
      const best = chosen.get(key);
      if (best) {
        const at = rank.findIndex((value, index) => value !== best.rank[index]);
        const replace = at < 0 || rank[at] > best.rank[at];
        CONFIG.logger.debug(`${best.file.name} and ${file.name} share the key ${key}; importing ${replace ? file.name : best.file.name}`);
        if (!replace) continue;
      }
      chosen.set(key, { file, rank });
    }
    return [...chosen.values()].map((entry) => entry.file);
  }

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
   * Cleans an OggDude description for storage by dropping the leading header that only repeats
   * the item's name (`[H3]Name[h3]` on equipment and vehicles, `[H4]Name[h4]` on most other
   * records) and joining the remaining lines with <br>. A description that does not open with a
   * header is returned untouched, so hand-wrapped text keeps flowing as it always has. OggDude
   * markup ([B], [H3], [BR], dice codes...) is left in place for the renderer to convert.
   *
   * Replaces per-importer copies of `split('\n').slice(1)`: some dropped the first line whether or
   * not it was a header (a one-line weapon description vanished entirely), and careers ran it twice,
   * which emptied every career description with a later [H4] section. Text that starts on the header's own
   * line ("[H3]Burst Transmitter[h3]These powerful...") is kept: until 6.0.36 it went with the header.
   * @param {string} description - Raw description text from the dataset.
   * @returns {string}
   */
  static cleanDescription(description) {
    const text = (description || "").replace(/\r\n?/g, "\n").trim();
    const lines = text.split("\n");
    if (!/^\[H[1-4]\]/i.test(lines[0].trim())) {
      return text;
    }
    const [first] = lines.splice(0, 1);
    const closed = first.match(/^\s*\[H[1-4]\].*?\[h[1-4]\](.*)$/i);
    // breaks and formatting tags with nothing to say are the header line's own
    const rest = (closed?.[1] ?? "").replace(/^(?:\s|\[(?:P|BR)\])+/i, "").trimEnd();
    if (rest.replace(/\[(?:P|BR|B|I|U|H[1-4])\]/gi, "").trim()) lines.unshift(rest);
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
    let dataType;
    switch (type) {
      case "Item": {
        dataType = data.type;
        break;
      }
      case "JournalEntry": {
        if (!data.img) {
          data.img = `icons/sundries/scrolls/scroll-rolled-white.webp`;
        }
        dataType = type;
        break;
      }
      case "Actor": {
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
        if (type === "JournalEntry") await ImportHelpers.matchJournalPages(live, updateData);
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
   * Point an imported journal's page at the one the entry already has. A page sent without an id is a new one, so until
   * 6.0.36 every import gave each skill description one page more; the extra ones are deleted here. Pages the GM added
   * under other names stay.
   * @param {JournalEntry} journal - the stored entry
   * @param {object} data - the import's data for it, changed in place
   */
  static async matchJournalPages(journal, data) {
    const [incoming] = data?.pages ?? [];
    if (!journal || !incoming) return;
    // the importer names the page after its entry
    const mine = journal.pages.filter((page) => page.type === incoming.type && [incoming.name, journal.name].includes(page.name))
      .sort((a, b) => a.sort - b.sort);
    if (!mine.length) return;
    incoming._id = mine[0].id;
    const extra = mine.slice(1).map((page) => page.id);
    if (extra.length) await journal.deleteEmbeddedDocuments("JournalEntryPage", extra);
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
    const gone = item.effects.filter((effect) => effect.name?.startsWith("attr") && !keys.has(effect.name));
    // Only Sometimes (helpers/conditional-effects.js) is the table's own: it goes over to the effect that does the same,
    // else to the one that does it by another amount
    const does = (effect, amount = true) => (effect._source.system?.changes ?? []).map((change) => `${change.key}${amount ? `=${change.value}` : ""}`).sort().join("|");
    const conditional = gone.filter((effect) => effect.flags?.starwarsffg?.conditional).map((effect) => ({ does: does(effect), any: does(effect, false), when: effect.flags.starwarsffg.conditionalWhen ?? "" }));
    const stale = gone.map((effect) => effect.id);
    if (stale.length) await item.deleteEmbeddedDocuments("ActiveEffect", stale, { noHook: true });
    await ImportHelpers.applyActiveEffectOnUpdate(item, { system });
    await ImportHelpers.applyTalentActiveEffects(item);
    // the exact ones first, so that a changed one cannot take another's place
    const updates = new Map();
    for (const amount of [true, false]) {
      for (const entry of conditional.filter((other) => !other.found)) {
        const effect = item.effects.find((other) => does(other, amount) === (amount ? entry.does : entry.any) && !other.flags?.starwarsffg?.conditional && !updates.has(other.id));
        if (!effect) continue;
        entry.found = true;
        updates.set(effect.id, { _id: effect.id, "flags.starwarsffg.conditional": true, "flags.starwarsffg.conditionalWhen": entry.when });
      }
    }
    if (updates.size) await item.updateEmbeddedDocuments("ActiveEffect", [...updates.values()], { noHook: true });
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

  /** Which folder a pack goes into, below "OggDude Import". Packs that are not listed go directly into it. */
  static PACK_FOLDERS = [
    { path: ["Actor Items"], packs: ["Careers", "ForcePowers", "SignatureAbilities", "Specializations", "Species", "Talents"] },
    { path: ["Equipment"], packs: ["Armor", "Gear", "Weapons"] },
    { path: ["Equipment", "Attachments"], packs: ["ArmorAttachments", "GenericAttachments", "WeaponAttachments"] },
    { path: ["Equipment", "Mods"], packs: ["ArmorMods", "GenericMods", "WeaponMods"] },
    { path: ["Character Creator"], packs: ["Backgrounds", "Obligations", "Motivations"] },
    { path: ["Vehicles"], packs: ["VehicleWeapons", "VehicleAttachments", "VehicleMods", "Planetary", "Space"] },
  ];

  /** Folders being created: the importers of a phase run side by side and must not each make their own. */
  static _folders = {};

  /**
   * Creates the folder structure for an oggdude import (based on what's being imported).
   * Only compendium folders are looked at: a world's own item folder may well be called "Equipment".
   * @param packName
   * @returns {Promise<*>}
   */
  static async lookupOrCreateFolder(packName) {
    const lookup = async (name, parent) => {
      const existing = game.folders.find((f) => f.type === "Compendium" && f.name === name);
      if (existing) return existing;
      ImportHelpers._folders[name] ??= Folder.create({ name, type: "Compendium", folder: parent?.id ?? null })
        .finally(() => delete ImportHelpers._folders[name]);
      return ImportHelpers._folders[name];
    };

    let folder = await lookup("OggDude Import");
    const path = ImportHelpers.PACK_FOLDERS.find((entry) => entry.packs.includes(packName))?.path ?? [];
    for (const name of path) folder = await lookup(name, folder);
    return folder;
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
                type: AE_TYPES.ADD,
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
              type: AE_TYPES.ADD,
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
                type: AE_TYPES.ADD,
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
              type: AE_TYPES.ADD,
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
            type: AE_TYPES.ADD,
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
                type: AE_TYPES.ADD,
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
