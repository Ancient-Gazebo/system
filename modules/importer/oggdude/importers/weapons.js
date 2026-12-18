import ImportHelpers from "../../import-helpers.js";
import { systemSkillKey } from "../../../helpers/skill-keys.js";

/** A weapon with a damage of its own (blasters, explosives), as opposed to one that adds to Brawn. */
function hasFixedDamage(item) {
  return item?.Damage !== undefined && item.Damage !== null && item.Damage !== "" && item.Damage !== "0";
}

export default class Weapons {
  static getMetaData() {
    return {
      displayName: 'Weapons',
      className: "Weapon",
      itemName: "weapon",
      localizationName: "SWFFG.ItemsWeapons",
      fileNames: ["/Weapons.xml"],
      filesAreDir: false,
      phase: 3,
    };
  }

  static async Import(xml, zip) {
    try {
      const base = JXON.xmlToJs(xml);
      let items = base?.Weapons?.Weapon;
      if (items?.length) {
        let totalCount = items.length;
        let currentCount = 0;
        let packs = {
          weapon: await ImportHelpers.getCompendiumPack("Item", `oggdude.Weapons`),
          shipweapon: await ImportHelpers.getCompendiumPack("Item", `oggdude.VehicleWeapons`),
        };
        CONFIG.logger.debug(`Starting Oggdude Weapons Import`);
        $(".import-progress.weapon").toggleClass("import-hidden");

        await ImportHelpers.asyncForEach(items, async (item) => {
          try {
            const itemType = item.Type === "Vehicle" ? "shipweapon" : "weapon";
            let pack = packs[itemType];

            item.Description = ImportHelpers.cleanDescription(item.Description);

            let data = ImportHelpers.prepareBaseObject(item, itemType);
            data.data = {
              attributes: {},
              description: item.Description,
              encumbrance: {
                value: item.Encumbrance ? parseInt(item.Encumbrance, 10) : 0,
                adjusted: item.Encumbrance ? parseInt(item.Encumbrance, 10) : 0,
              },
              price: {
                value: item.Price ? parseInt(item.Price, 10) : 0,
              },
              rarity: {
                value: item.Rarity ? parseInt(item.Rarity, 10) : 0,
                isrestricted: item.Restricted === "true" ? true : false,
              },
              damage: {
                // a fixed Damage, or else the DamageAdd that is added to Brawn ("+5"); counted once, here
                value: parseInt(hasFixedDamage(item) ? item.Damage : (item.DamageAdd ?? item.Damage ?? 0), 10) || 0,
              },
              crit: {
                value: item.Crit ? parseInt(item.Crit, 10) : 0,
              },
              skill: {
                // the active skill list's key for the data set's name ("Ranged: Light" -> "Ranged-Light"
                // on a list keyed so), or the name itself when the list has no such skill
                value: systemSkillKey(CONFIG.temporary.skills[item.SkillKey]) ?? CONFIG.temporary.skills[item.SkillKey],
              },
              range: {
                value: item?.RangeValue ? item.RangeValue.replace("wr", "") : "",
              },
              hardpoints: {
                value: item.HP ? parseInt(item.HP, 10) : 0,
              },
              itemmodifier: [],
              itemattachment: [],
              metadata: {
                tags: [
                  itemType,
                ],
                sources: ImportHelpers.getSourcesAsArray(item?.Sources ?? item?.Source),
              },
            };
            //data.data.description += ImportHelpers.getSources(item?.Sources ?? item?.Source);

            // DamageAdd always means "Brawn +N", whatever the skill: thrown weapons (Ranged: Light) and
            // the Survival knives carry it too, and used to get no Brawn at all.
            data.data.skill.useBrawn = !hasFixedDamage(item)
              && (item?.DamageAdd !== undefined || ["Melee", "Brawl", "Lightsaber"].some((element) => String(data.data.skill.value ?? "").includes(element)));

            //New setting to be able to use a characteristic as base damage for any weapon.
            if (data.data.skill.useBrawn) {
              data.data.characteristic = foundry.utils.mergeObject(data.data.characteristic ? data.data.characteristic : {}, { value: "Brawn"});
            } else {
              data.data.characteristic = foundry.utils.mergeObject(data.data.characteristic ? data.data.characteristic : {}, { value: ""});
            }

            const mods = await ImportHelpers.processMods(item, itemType);
            if (mods) {
              if (mods.baseMods) {
                data.data.attributes = mods.baseMods.attributes;
                data.data.itemmodifier = data.data.itemmodifier.concat(mods.baseMods.itemmodifier);
                data.data.itemattachment = mods.baseMods.itemattachment;
              }
              if (mods.qualities) {
                data.data.itemmodifier = data.data.itemmodifier.concat(mods.qualities.itemmodifier);
              }
              ImportHelpers.offsetQualityStats(data.data, mods.baseMods, mods.qualities);
              // rules the system shows rather than models ("Cannot deal Strain damage." for NOSTUN)
              const special = [mods.baseMods?.special, mods.qualities?.special].filter(Boolean).join(" ");
              if (special) data.data.special = { value: special };
            }

            // DamageAdd is NOT also written as a +damage modifier any more. It used to be, on top of the
            // base damage above, so a Brawn weapon hit for Brawn + 2x its bonus (the Arg'garok's +5 came
            // out as Brawn + 10), and an explosive's per-extra-charge bonus (Detonite Charge: 15, +10 per
            // extra charge) was added to every single charge. Review Updates removes the modifier from
            // copies that still hold it.

            // populate tags
            try {
              if (Array.isArray(item.Categories.Category)) {
                for (const tag of item.Categories.Category) {
                  data.data.metadata.tags.push(tag.toLowerCase());
                }
              } else {
                data.data.metadata.tags.push(item.Categories.Category.toLowerCase());
              }
            } catch (err) {
              CONFIG.logger.debug(`No categories found for item ${item.Key}`);
            }
            if (item?.Type) {
              // the "type" can be useful as a tag as well
              try {
                data.data.metadata.tags.push(item.Type.toLowerCase());
              } catch (err) {
                CONFIG.logger.warn(`Failed to parse type: ${item.Type}`);
              }
            }

            let imgPath = await ImportHelpers.getImageFilename(zip, "Equipment", "Weapon", data.flags.starwarsffg.ffgimportid);
            if (imgPath) {
              data.img = await ImportHelpers.importImage(imgPath.name, zip, pack);
            } else {
              data.img = "systems/starwarsffg/images/defaults/items/weapon.png";
            }
            await ImportHelpers.addImportItemToCompendium("Item", data, pack);

            currentCount += 1;

            $(".weapon .import-progress-bar")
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
