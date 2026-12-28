import ImportHelpers from "../../import-helpers.js";
import { systemSkillKey } from "../../../helpers/skill-keys.js";

const asList = (entry) => (Array.isArray(entry) ? entry : entry ? [entry] : []);
const number = (value) => parseInt(value, 10) || 0;
/** The active skill list's key for a data set's skill: a modifier on "Knowledge: Science" reaches no skill. */
const skillKey = (key) => {
  const name = CONFIG.temporary.skills?.[key];
  return systemSkillKey(name) ?? name;
};
const SKILL_TYPES = { stGeneral: "General", stCombat: "Combat", stKnowledge: "Knowledge", stSocial: "Social" };

/** The free skill ranks an option leaves open: `{count, kind: "career"|"noncareer"|"type", type}`. */
function skillTraining(option) {
  return asList(option.StartingSkillTraining?.SkillTraining)
    // a further specialization skill (droids) is one more of the career's own picks: the table's to give
    .filter((train) => train.Requirement?.Career === "true" || train.Requirement?.NonCareer === "true" || train.Requirement?.FromSkillType === "true")
    .map((train) => ({
      count: number(train.SkillCount) || 1,
      kind: train.Requirement.Career === "true" ? "career" : train.Requirement.NonCareer === "true" ? "noncareer" : "type",
      type: SKILL_TYPES[train.Requirement.SkillType] ?? null,
    }));
}

/** What an option, or a subspecies, gives. */
async function readOption(option, dice = false) {
  const mods = asList(option.SkillModifiers?.SkillModifier).filter((mod) => skillKey(mod.Key));
  const talents = [];
  for (const { Key } of asList(option.TalentModifiers?.TalentModifier)) {
    const talent = await ImportHelpers.findCompendiumEntityByImportId("Item", Key, "world.oggdudetalents", "talent", true);
    if (talent) talents.push({ name: talent.name, source: talent.uuid });
  }
  return {
    name: String(option.Name ?? ""),
    ranks: mods.map((mod) => ({ skill: skillKey(mod.Key), rank: number(mod.RankStart ?? mod.RankAdd) })).filter((mod) => mod.rank > 0),
    career: mods.filter((mod) => mod.isCareer === "true").map((mod) => skillKey(mod.Key)),
    talents,
    train: skillTraining(option),
    attributes: dice && option.DieModifiers ? (await ImportHelpers.processDieMod(option.DieModifiers)).attributes : {},
  };
}

/**
 * The subspecies (Red Nikto, Ualaq Aqualish, a droid's model) as one more choice: what each has beyond the species'
 * own. Null when none of them has anything a sheet can hold.
 */
async function subspeciesChoice(item) {
  const options = [];
  for (const kind of asList(item.SubSpeciesList?.SubSpecies)) {
    const own = await readOption(kind, true);
    own.abilities = [];
    for (const option of asList(kind.OptionChoices?.OptionChoice).flatMap((choice) => asList(choice.Options?.Option))) {
      const read = await readOption(option, true);
      for (const field of ["ranks", "career", "talents", "train"]) own[field].push(...read[field]);
      Object.assign(own.attributes, read.attributes);
      own.abilities.push({ name: read.name, description: ImportHelpers.cleanDescription(option.Description) });
    }
    own.weapons = await speciesWeapons(kind);
    // the species' own figure counts for all of them
    if (!number(item.CyberneticsAdjust) && number(kind.CyberneticsAdjust)) own.cybernetics = number(kind.CyberneticsAdjust);
    options.push(own);
  }
  const gives = (option) => option.cybernetics || ["ranks", "career", "talents", "train", "abilities", "weapons"].some((field) => option[field].length) || Object.keys(option.attributes).length > 0;
  return options.some(gives) ? { key: "subspecies", name: "Subspecies", options } : null;
}

/**
 * An option choice with what each option gives. `open`: a character's player has to settle it (helpers/species-choices.js),
 * as it has two options or more, or one that leaves skills to be picked.
 */
async function speciesChoice(choice) {
  const options = asList(choice.Options?.Option);
  const read = [];
  // one option's dice are the species' own; of several, only those of the one taken count
  for (const option of options) read.push(await readOption(option, options.length > 1));
  return { open: read.length > 1 || read.some((option) => option.train.length > 0), choice: { key: String(choice.Key ?? foundry.utils.randomID()), name: String(choice.Name ?? ""), options: read } };
}

/**
 * A species' natural weapons as weapon data: claws are an unarmed attack (Brawn, Critical 5, Disorient 1, Knockdown)
 * with the entry's figures laid over it, a named one (Bellow, Tail) is the entry's own.
 */
async function speciesWeapons(item) {
  const text = [item.Description, ...asList(item.OptionChoices?.OptionChoice).flatMap((choice) => asList(choice.Options?.Option)).flatMap((option) => [option.Name, option.Description])].join(" ");
  const sources = [item, ...asList(item.OptionChoices?.OptionChoice).flatMap((choice) => asList(choice.Options?.Option))];
  const out = [];
  for (const weapon of sources.flatMap((source) => asList(source.WeaponModifiers?.WeaponModifier))) {
    const unarmed = typeof weapon.UnarmedName !== "string";
    // qualities for every weapon of a skill (Gamorrean: Vicious on Brawl and Melee) are no weapon of their own
    if (unarmed && weapon.AllSkillKey && [weapon.Damage, weapon.DamageAdd, weapon.Crit].every((value) => value === undefined)) continue;
    const skill = skillKey(weapon.SkillKey ?? weapon.AllSkillKey) ?? "Brawl";
    const own = asList(weapon.Qualities?.Quality);
    const base = unarmed ? [{ Key: "DISORIENT", Count: "1" }, { Key: "KNOCKDOWN", Count: "1" }].filter((quality) => !own.some((other) => other.Key === quality.Key)) : [];
    const mods = await ImportHelpers.processMods({ Qualities: { Quality: [...base, ...own] } }, "weapon");
    const brawn = weapon.Damage === undefined;
    out.push({
      name: unarmed ? (/\btusks?\b/i.test(text) ? "Tusks" : /\bclaws?\b/i.test(text) ? "Claws" : "Natural Weapon") : weapon.UnarmedName,
      type: "weapon",
      img: "systems/starwarsffg/images/defaults/items/weapon.png",
      system: {
        damage: { value: number(weapon.Damage ?? weapon.DamageAdd) },
        crit: { value: weapon.Crit === undefined ? (unarmed ? 5 : 0) : number(weapon.Crit) },
        range: { value: String(weapon.RangeValue ?? weapon.Range ?? "Engaged").replace(/^wr/, "") },
        skill: { value: skill, useBrawn: brawn },
        characteristic: { value: brawn ? "Brawn" : "" },
        encumbrance: { value: 0 },
        equippable: { equipped: true },
        itemmodifier: mods.qualities?.itemmodifier ?? [],
      },
    });
  }
  return out;
}

export default class Species {
  static getMetaData() {
    return {
      displayName: 'Species',
      className: "Species",
      itemName: "species",
      localizationName: "TYPES.Item.species",
      fileNames: ["/Species/"],
      filesAreDir: true,
      phase: 4,
    };
  }

  static async Import(zip) {
    try {
      const files = await ImportHelpers.onePerKey(zip, Object.values(zip.files).filter((file) => {
        return !file.dir && file.name.split(".").pop() === "xml" && file.name.includes("/Species/");
      }));
      let totalCount = files.length;
      let currentCount = 0;

      if (files.length) {
        let pack = await ImportHelpers.getCompendiumPack("Item", `oggdude.Species`);
        CONFIG.logger.debug(`Starting Oggdude Species Import`);
        $(".import-progress.species").toggleClass("import-hidden");

        await ImportHelpers.asyncForEach(files, async (file) => {
          try {
            const zipData = await zip.file(file.name).async("text");
            const xmlData = ImportHelpers.stringToXml(zipData);
            const speciesData = JXON.xmlToJs(xmlData);
            const item = speciesData.Species;

            item.Description = ImportHelpers.cleanDescription(item.Description);

            let data = ImportHelpers.prepareBaseObject(item, "species");

            data.data = {
              attributes: {},
              description: item.Description,
              talents: {},
              abilities: {},
              startingXP: item.StartingAttrs.Experience ? parseInt(item.StartingAttrs.Experience, 10) : 0,
              metadata: {
                tags: [
                  "species",
                ],
                sources: ImportHelpers.getSourcesAsArray(item?.Sources ?? item?.Source),
              },
            };

            // populate starting characteristics
            Object.keys(item.StartingChars).forEach((char) => {
              data.data.attributes[char] = {
                mod: char,
                modtype: "Characteristic",
                value: parseInt(item.StartingChars[char], 10),
                exclude: true,
              };
            });

            // populate starting stats
            Object.keys(item.StartingAttrs).forEach((attr) => {
              let mod;
              switch (attr) {
                case "WoundThreshold":
                case "StrainThreshold": {
                  mod = attr.replace("Threshold", "");
                  break;
                }
              }
              if (mod === "Wound") mod = "Wounds";

              if (mod) {
                data.data.attributes[mod] = {
                  mod,
                  modtype: "Stat",
                  value: item?.StartingAttrs?.[attr] ? parseInt(item.StartingAttrs[attr], 10) : 0,
                  exclude: true,
                };
              }
            });

            // a species that carries more (Cosian), as a modifier of its own: the (inherent) effect sets the threshold to Brawn
            // outright. And one with room for more cybernetics or none (ActorFFG#_prepareCyberneticsData)
            const carries = number(item.StartingAttrs?.EncumbranceBonus);
            if (carries) data.data.attributes[ImportHelpers.attrKey()] = { mod: "EncumbranceMax", modtype: "Stat", value: carries, exclude: false };
            const cybernetics = number(item.CyberneticsAdjust);
            if (cybernetics) data.flags.starwarsffg.cyberneticsCap = cybernetics;

            // populate species bonus skills
            if (item?.SkillModifiers?.SkillModifier) {
              if (!Array.isArray(item?.SkillModifiers?.SkillModifier)) {
                item.SkillModifiers.SkillModifier = [item.SkillModifiers.SkillModifier];
              }

              item.SkillModifiers.SkillModifier.forEach((skillMod) => {
                const skill = skillKey(skillMod.Key);
                if (skill) {
                  data.data.attributes[skill] = {
                    mod: skill,
                    modtype: "Skill Rank",
                    value: number(skillMod.RankStart ?? skillMod.RankAdd),
                    exclude: false,
                  };
                }
              });
            }

            // populate talents
            if (item?.TalentModifiers?.TalentModifier) {
              // One talent parses as an object, several as an array; Object.values() of the wrapper
              // handed the whole array over as one talent, so a species with two or more got none.
              for (const talentData of [item.TalentModifiers.TalentModifier].flat()) {
                const talentKey = talentData.Key;
                let talent = await ImportHelpers.findCompendiumEntityByImportId("Item", talentKey, "world.oggdudetalents", "talent", true);
                if (!talent) {
                  continue;
                }
                data.data.talents[talent._id] = {
                  name: talent.name,
                  source: talent.uuid,
                  id: talent._id,
                }
              }
            }

            if (item?.OptionChoices?.OptionChoice) {
              if (!Array.isArray(item.OptionChoices.OptionChoice)) {
                item.OptionChoices.OptionChoice = [item.OptionChoices.OptionChoice];
              }

              const choices = [];
              for (const choice of item.OptionChoices.OptionChoice) {
                const { open, choice: read } = await speciesChoice(choice);
                if (open) {
                  choices.push(read);
                  continue;
                }
                // a single option with ranks or a career skill belongs to every character (Squib: Mechanics)
                for (const option of read.options) {
                  for (const { skill, rank } of option.ranks) data.data.attributes[skill] = { mod: skill, modtype: "Skill Rank", value: rank, exclude: false };
                  for (const skill of option.career) data.data.attributes[`${skill}Career`] = { mod: skill, modtype: "Career Skill", value: true, exclude: false };
                  for (const talent of option.talents) {
                    const id = talent.source.split(".").pop();
                    data.data.talents[id] = { name: talent.name, source: talent.source, id };
                  }
                }
              }
              data.flags.starwarsffg.speciesChoices = choices;

             // data.data.description += "<h4>Abilities</h4>";

              // populate abilities
              await ImportHelpers.asyncForEach(item.OptionChoices.OptionChoice, async (o) => {
                let option = o.Options.Option;
                if (!Array.isArray(o.Options.Option)) {
                  option = [o.Options.Option];
                }

                for (const curOption of option) {
                  data.data.abilities[foundry.utils.randomID()] = {
                    name: curOption.Name,
                    type: "ability",
                    system: {
                      description: curOption.Description,
                    },
                  };
                }

                // one option's dice belong to every character; of several, only the one its player takes counts
                if (option.length === 1 && option[0].DieModifiers) {
                  const dieModifiers = await ImportHelpers.processDieMod(option[0].DieModifiers);
                  data.data.attributes = foundry.utils.mergeObject(data.data.attributes, dieModifiers.attributes);
                }

                //data.data.description += `<p>${option[0].Name} : ${option[0].Description}</p>`;
              });
            }

            const kinds = await subspeciesChoice(item);
            if (kinds) data.flags.starwarsffg.speciesChoices = [...(data.flags.starwarsffg.speciesChoices ?? []), kinds];
            data.flags.starwarsffg.speciesWeapons = await speciesWeapons(item);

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
              data.data.metadata.tags.push(item.Type.toLowerCase());
            }

            let imgPath = await ImportHelpers.getImageFilename(zip, "Species", "", data.flags.starwarsffg.ffgimportid);
            if (imgPath) {
              data.img = await ImportHelpers.importImage(imgPath.name, zip, pack);
            }

            //data.data.description += ImportHelpers.getSources(item.Sources ?? item.Source);

            await ImportHelpers.addImportItemToCompendium("Item", data, pack);
            currentCount += 1;

            $(".species .import-progress-bar")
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
