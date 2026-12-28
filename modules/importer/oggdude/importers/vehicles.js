import ImportHelpers from "../../import-helpers.js";
import { systemSkillKey } from "../../../helpers/skill-keys.js";

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

/**
 * A data set's consumables ("One month", "48 hours.") as the sheet's amount and duration. Wording that is not one amount
 * goes in the duration whole; a vehicle that states none gets an empty box, not the model's one month.
 * @param {*} text
 * @returns {{value: ?number, duration: string}}
 */
function parseConsumables(text) {
  const wording = typeof text === "string" ? text.trim().replace(/\.$/, "") : "";
  if (!wording || /^none$/i.test(wording)) return { value: null, duration: "" };
  const [, amount, unit] = wording.match(/^(\w+)\s+((?:hour|day|week|month|year)s?)$/i) ?? [];
  const value = /^\d+$/.test(amount) ? Number(amount) : NUMBER_WORDS.indexOf(amount?.toLowerCase());
  if (!unit || value < 0) return { value: null, duration: wording };
  return { value, duration: `${unit.toLowerCase().replace(/s$/, "")}${value === 1 ? "" : "s"}` };
}

/** A hyperdrive's class: 0.8 and 1.5 are real ones, and none (or 0) is an empty box. */
function hyperdriveClass(value) {
  const rating = parseFloat(value);
  return rating > 0 ? rating : null;
}

const asList = (entry) => (Array.isArray(entry) ? entry : entry ? [entry] : []);
const FIRING_ARCS = ["Fore", "Aft", "Port", "Starboard", "Dorsal", "Ventral"];

/**
 * Finish a weapon mounted on a vehicle: how many there are, where they point, and the qualities the vehicle's entry
 * gives it. Those are the finished figures, so one the weapon has already (Limited Ammo 3) is replaced, not doubled.
 */
async function mountWeapon(weaponData, { count, arcs, qualities }) {
  const system = weaponData.system;
  const number = parseInt(count, 10);
  system.quantity = { ...system.quantity, value: number > 0 ? number : 1 };
  if (weaponData.type === "shipweapon") {
    system.firingarc ??= {};
    for (const location of FIRING_ARCS) system.firingarc[location.toLowerCase()] = arcs?.[location] === "true";
  } else {
    // Personal scale (a repeating blaster on a speeder): kept a personal weapon, so its damage is not read as a
    // vehicle's. It is listed with the cargo, and being part of the vehicle takes up none of the hold.
    weaponData.name = `${weaponData.name} (${game.i18n.localize("SWFFG.VehicleMounted")})`;
    system.encumbrance = { ...system.encumbrance, value: 0, adjusted: 0 };
  }
  if (!Array.isArray(system.itemmodifier)) system.itemmodifier = [];
  const own = (await ImportHelpers.processMods({ Qualities: qualities }, weaponData.type)).qualities?.itemmodifier ?? [];
  const named = new Set(own.map((quality) => quality.name));
  system.itemmodifier = system.itemmodifier.filter((quality) => !named.has(quality.name)).concat(own);
  return weaponData;
}

/**
 * What the sheet has no box for: the crew, the maximum altitude, the built-in attachments and the vehicle's special
 * rules. The attachments are named only: the vehicle's figures are finished ones, so a working copy could count twice.
 */
async function extraDescription(item) {
  const line = (key, text) =>
    typeof text === "string" && text.trim() ? `<p><strong>${game.i18n.localize(key)}:</strong> ${foundry.utils.escapeHTML(text.trim())}</p>` : "";
  const rules = asList(item.BaseMods?.Mod)
    .filter((mod) => typeof mod.MiscDesc === "string" && mod.MiscDesc.trim())
    .map((mod) => `<p>${ImportHelpers.cleanDescription(mod.MiscDesc)}</p>`);
  const attachments = [];
  for (const key of asList(item.BuiltInAttachments?.Key)) {
    const entry = await ImportHelpers.findCompendiumEntityByImportId("Item", key);
    if (entry) attachments.push(entry.name);
    else CONFIG.logger.warn(`Unable to find attachment : ${key} for ${item.Name}`);
  }
  return line("SWFFG.VehicleTabShipCrew", item.Crew) + line("SWFFG.VehicleMaxAltitude", item.MaxAltitude) + line("SWFFG.VehicleBuiltIn", attachments.join(", ")) + rules.join("");
}

export default class Vehicles {
  static getMetaData() {
    return {
      displayName: 'Vehicles',
      className: "Vehicle",
      itemName: "vehicle",
      localizationName: "SWFFG.ItemsVehicles",
      fileNames: ["/Vehicles/"],
      filesAreDir: true,
      phase: 7,
    };
  }

  static async Import(zip) {
    try {
      const files = await ImportHelpers.onePerKey(zip, Object.values(zip.files).filter((file) => {
        return !file.dir && file.name.split(".").pop() === "xml" && file.name.includes("/Vehicles/");
      }));
      let totalCount = files.length;
      let currentCount = 0;

      if (files.length) {
        CONFIG.logger.debug(`Starting Oggdude Vehicles Import`);
        $(".import-progress.vehicle").toggleClass("import-hidden");

        await ImportHelpers.asyncForEach(files, async (file) => {
          try {
            const zipData = await zip.file(file.name).async("text");
            const xmlData = ImportHelpers.stringToXml(zipData);
            const vehicleData = JXON.xmlToJs(xmlData);
            const item = vehicleData.Vehicle;

            const isSpaceVehicle = ["Starship", "Non-Fighter Starship", "Capital Ship", "Station", "Medium Transport"].some((element) => item?.Categories?.Category?.includes(element)) || ["Space-dwelling Creature", "Hyperdrive Sled", "Hyperdrive Docking Ring"].includes(item.Type);

            const pack = isSpaceVehicle ? await ImportHelpers.getCompendiumPack("Actor", `oggdude.Vehicles.Space`) : await ImportHelpers.getCompendiumPack("Actor", `oggdude.Vehicles.Planetary`);

            item.Description = `${ImportHelpers.cleanDescription(item.Description) ?? ""}${await extraDescription(item)}`;

            let data = ImportHelpers.prepareBaseObject(item, "vehicle");
            data.items = [];
            data.system = {
              biography: item.Description,
              stats: {
                silhouette: {
                  value: item.Silhouette ? parseInt(item.Silhouette, 10) : 0,
                },
                speed: {
                  max: item.Speed ? parseInt(item.Speed, 10) : 0,
                },
                handling: {
                  value: item.Handling ? parseInt(item.Handling, 10) : 0,
                },
                hullTrauma: {
                  max: item.HullTrauma ? parseInt(item.HullTrauma, 10) : 0,
                },
                systemStrain: {
                  max: item.SystemStrain ? parseInt(item.SystemStrain, 10) : 0,
                },
                shields: {
                  fore: item.DefFore ? parseInt(item.DefFore, 10) : 0,
                  port: item.DefPort ? parseInt(item.DefPort, 10) : 0,
                  starboard: item.DefStarboard ? parseInt(item.DefStarboard, 10) : 0,
                  aft: item.DefAft ? parseInt(item.DefAft, 10) : 0,
                },
                armour: {
                  value: item.Armor ? parseInt(item.Armor, 10) : 0,
                },
                sensorRange: {
                  value: item.SensorRangeValue?.includes("sr") ? item.SensorRangeValue.replace("sr", "") : "None",
                },
                crew: {},
                passengerCapacity: {
                  value: item.Passengers ? parseInt(item.Passengers, 10) : 0,
                },
                encumbrance: {
                  max: item.EncumbranceCapacity ? parseInt(item.EncumbranceCapacity, 10) : 0,
                },
                cost: {
                  value: item.Price ? parseInt(item.Price, 10) : 0,
                },
                rarity: {
                  value: item.Rarity ? parseInt(item.Rarity, 10) : 0,
                  isrestricted: item.Restricted === "true",
                },
                customizationHardPoints: {
                  value: item.HP ? parseInt(item.HP, 10) : 0,
                },
                hyperdrive: {
                  value: hyperdriveClass(item.HyperdrivePrimary),
                },
                consumables: parseConsumables(item.Consumables),
                navicomputer: {
                  value: item.NaviComputer === "true",
                }
              },
              itemmodifier: [],
              itemattachment: [],
              metadata: {
                tags: [
                  "vehicle",
                ],
                sources: ImportHelpers.getSourcesAsArray(item?.Sources ?? item?.Source),
              },
              spaceShip: isSpaceVehicle,
              silhouetteImage: "systems/starwarsffg/images/shipdefence.png",
            };

            // the actor model has no field for the backup drive, so the sheet keeps it in this flag
            data.flags.starwarsffg.hyperdriveBackup = hyperdriveClass(item.HyperdriveBackup);
            // Massive: attacks against it count their Critical rating as that much higher (ItemRules.massive). The Death
            // Star's is only in the text of its modifiers. A sheet option, so it is stored where those are.
            const mods = item.BaseMods?.Mod ?? item.BuiltInMods?.Mod ?? [];
            const texts = (Array.isArray(mods) ? mods : [mods]).map((mod) => (typeof mod?.MiscDesc === "string" ? mod.MiscDesc : ""));
            const massive = parseInt(item.Massive ?? texts.join("\n").match(/\[B\]\s*Massive\s*:?\s*(\d{1,2})\b/i)?.[1], 10);
            data.flags.starwarsffg.config = { massive: massive > 0 ? String(massive) : "" };

            //data.system.biography += ImportHelpers.getSources(item?.Sources ?? item?.Source);

            for (const weapon of asList(item.VehicleWeapons?.VehicleWeapon)) {
              const weaponEntity = await ImportHelpers.findCompendiumEntityByImportId("Item", weapon.Key, undefined, "shipweapon")
                ?? await ImportHelpers.findCompendiumEntityByImportId("Item", weapon.Key, undefined, "weapon");
              if (!weaponEntity) {
                CONFIG.logger.warn(`Unable to find weapon : ${weapon.Key} for ${item.Name}`);
                continue;
              }
              const weaponData = JSON.parse(JSON.stringify(weaponEntity));
              delete weaponData._id;
              data.items.push(await mountWeapon(weaponData, { count: weapon.Count, arcs: weapon.FiringArcs, qualities: weapon.Qualities }));
            }

            // Weapons the vehicle's own entry describes instead of naming one from the weapon list
            for (const weapon of asList(item.WeaponModifiers?.WeaponModifier)) {
              if (typeof weapon.UnarmedName !== "string") continue;
              const skill = CONFIG.temporary.skills?.[weapon.SkillKey];
              const weaponData = {
                name: weapon.UnarmedName,
                type: weapon.Scale === "wsPersonal" ? "weapon" : "shipweapon",
                img: "systems/starwarsffg/images/defaults/items/weapon.png",
                system: {
                  damage: { value: parseInt(weapon.Damage, 10) || 0 },
                  crit: { value: parseInt(weapon.Crit, 10) || 0 },
                  range: { value: weapon.Range ?? weapon.RangeValue?.replace("wr", "") ?? "" },
                  skill: { value: systemSkillKey(skill) ?? skill ?? "Gunnery", useBrawn: false },
                },
              };
              data.items.push(await mountWeapon(weaponData, {
                count: weapon.VehicleWeaponCount,
                arcs: weapon.VehicleWeaponProperties?.FiringArcs,
                qualities: weapon.Qualities,
              }));
            }

            // populate tags
            try {
              if (Array.isArray(item.Categories.Category)) {
                for (const tag of item.Categories.Category) {
                  data.system.metadata.tags.push(tag.toLowerCase());
                }
              } else {
                data.system.metadata.tags.push(item.Categories.Category.toLowerCase());
              }
            } catch (err) {
              CONFIG.logger.debug(`No categories found for item ${item.Key}`);
            }
            if (item?.Type) {
              // the "type" can be useful as a tag as well
              data.system.metadata.tags.push(item.Type.toLowerCase());
            }

            let imgPath = await ImportHelpers.getImageFilename(zip, "Vehicle", "", data.flags.starwarsffg.ffgimportid);
            if (imgPath) {
              data.img = await ImportHelpers.importImage(imgPath.name, zip, pack);
            }

            let silhouettePath = await ImportHelpers.getImageFilename(zip, "Vehicle", "", data.flags.starwarsffg.ffgimportid, "Silhouettes");
            if (silhouettePath) {
              data.system.silhouetteImage = await ImportHelpers.importSilhouetteImage(silhouettePath.name, zip, pack);
            }

            await ImportHelpers.addImportItemToCompendium("Actor", data, pack);

            currentCount += 1;

            $(".vehicle .import-progress-bar")
              .width(`${Math.trunc((currentCount / totalCount) * 100)}%`)
              .html(`<span>${Math.trunc((currentCount / totalCount) * 100)}%</span>`);
          } catch (err) {
            CONFIG.logger.error(`Error importing record : `, err);
          }
        });
      }
    } catch (err) {
      CONFIG.logger.error(`Error importing record : `, err);
    }
  }
}
