/**
 * The dice behind the NPC Generator's Randomize panel (apps/npc-generator.js): each function rolls one part of
 * an NPC from the tables in config/ffg-npc-roles.js and returns it. Nothing here touches the window or a
 * document; the window decides which parts are rolled (not the locked ones) and shows the result, which stays
 * editable like anything typed in.
 *
 * Items are picked from the browser's own rows, so World Items win over their compendium twins here too.
 */
import {
  ADDONS,
  CALLSIGN_SHAPES,
  COMMON_SKILLS,
  COMMON_TALENTS,
  DROID_SHAPES,
  NAME_SHAPES,
  KIT_MAX_ENCUMBRANCE,
  NEVER,
  NEVER_NAMED,
  OTHER_SKILL,
  POWER,
  POWER_LEVELS,
  RARITY,
  RESTRICTED_FROM,
  ROLES,
} from "../config/ffg-npc-roles.js";
import { systemSkillKey } from "./skill-keys.js";

export const NAMES_SETTING = "npcGeneratorNames";
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const NAME_TRIES = 12;

const norm = (value) => String(value ?? "").trim().toLowerCase();
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const between = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** One entry, in proportion to its weight; null when nothing has any. */
function weighted(entries, weightOf) {
  const weights = entries.map((entry) => Math.max(0, weightOf(entry)));
  let roll = Math.random() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < entries.length; i++) {
    if (!weights[i]) continue;
    roll -= weights[i];
    if (roll < 0) return entries[i];
  }
  return entries[weights.findLastIndex((w) => w > 0)] ?? null;
}

/** A power table's value: its 10th percentile at power 1, 90th at 5, give or take a step. */
function atPower(table, power) {
  const index = Math.round(((power - 1) * (table.length - 1)) / (POWER_LEVELS - 1)) + between(-1, 1);
  return table[clamp(index, 0, table.length - 1)];
}

/** A value spread evenly from its low end at power 1 to its high end at 5. */
const spread = ([low, high], power) => Math.round(low + ((high - low) * (power - 1)) / (POWER_LEVELS - 1));

/** The active list's key for a skill the tables name; "A|B" is the first the list has. */
function skillKey(name) {
  for (const option of String(name).split("|")) {
    const key = systemSkillKey(option);
    if (key) return key;
  }
  return null;
}

/** Skill weights by the active list's keys; a skill the list has no counterpart for is dropped. */
function skillWeights(weights = {}) {
  const out = {};
  for (const [name, weight] of Object.entries(weights)) {
    const key = skillKey(name);
    if (key) out[key] = (out[key] ?? 0) + weight;
  }
  return out;
}

const addWeights = (into, weights = {}) => {
  for (const [key, weight] of Object.entries(weights)) into[key] = (into[key] ?? 0) + weight;
  return into;
};

/**
 * A role with its add-ons laid over it, at a power level.
 * @param {{role: string, power: number, addons: string[]}} choice
 */
export function recipeFor({ role, power, addons = [] }) {
  const base = ROLES[role] ?? Object.values(ROLES)[0];
  const over = addons.map((key) => ADDONS[key]).filter(Boolean);
  const level = clamp(power + over.reduce((sum, a) => sum + (a.power ?? 0), 0), 1, POWER_LEVELS);
  const recipe = {
    role,
    addons,
    power: level,
    force: Boolean(base.force || over.some((a) => a.force)),
    droid: over.some((a) => a.droid),
    callsigns: Boolean(base.callsigns),
    characteristics: addWeights({}, base.characteristics),
    skills: skillWeights(base.skills),
    talents: [...base.talents],
    gear: { ...base.gear },
    odds: {},
    avoid: [...NEVER],
    rarity: spread(RARITY, level) + over.reduce((sum, a) => sum + (a.rarity ?? 0), 0),
    restricted: level >= RESTRICTED_FROM || over.some((a) => a.restricted),
  };
  for (const addon of over) {
    addWeights(recipe.characteristics, addon.characteristics);
    addWeights(recipe.skills, skillWeights(addon.skills));
    recipe.talents.push(...(addon.talents ?? []));
    recipe.avoid.push(...(addon.avoid ?? []));
    Object.assign(recipe.gear, addon.gear);
    for (const [tag, times] of Object.entries(addon.odds ?? {})) recipe.odds[tag] = (recipe.odds[tag] ?? 1) * times;
  }
  return recipe;
}

/* -------------------------------------------- */
/*  Species                                     */
/* -------------------------------------------- */

/** Whether a species row is a droid: named so, or a mechanical being by its abilities. */
export function isDroidSpecies(row) {
  return norm(row.name) === "droid" || row.abilities.some((name) => /^(inorganic|mechanical being)$/i.test(name));
}

/**
 * A species to give the NPC, humans about a third of the time. Left out: droids unless the Droid add-on is
 * on, and species that name no source book when others do (a table's own one-off entries for a single
 * character); all of them can still be chosen by hand.
 */
export function rollSpecies(recipe, rows) {
  const species = rows.filter((row) => row.type === "species");
  if (recipe.droid) {
    const droids = species.filter(isDroidSpecies);
    return droids.find((row) => norm(row.name) === "droid") ?? weighted(droids, () => 1);
  }
  const people = species.filter((row) => !isDroidSpecies(row));
  const published = people.filter((row) => row.sourced);
  const pool = published.length ? published : people;
  return weighted(pool, (row) => (norm(row.name) === "human" ? Math.max(1, pool.length / 2) : 1));
}

/* -------------------------------------------- */
/*  Characteristics, skills, thresholds         */
/* -------------------------------------------- */

/** The power's characteristics, the highest going to what the role and the species are best at. */
export function rollCharacteristics(recipe, type, species) {
  const lean = (key) => (recipe.characteristics[key] ?? 0) + (species?.characteristics ? (species.characteristics[key] - 2) * 2 : 0);
  // squared, so a role's own characteristics lead nearly every time
  const want = (key) => Math.max(0.1, 1 + lean(key)) ** 2;
  const left = [...CHARACTERISTICS];
  const values = {};
  for (const value of atPower(POWER[type].characteristics, recipe.power)) {
    const key = weighted(left, want) ?? left[0];
    values[key] = value;
    left.splice(left.indexOf(key), 1);
  }
  return values;
}

const isCombat = (key) => CONFIG.FFG.skills?.[key]?.type === "Combat";
/** A combat skill whose weapons are carried: Gunnery's are mounted or crew-served. */
const isCarried = (key) => isCombat(key) && key !== skillKey("Gunnery");

/** The combat skill the NPC's own weapon goes by: its best carried one, else the role's. */
export function combatSkill(recipe, ranks) {
  const wanted = (key) => recipe.skills[key] ?? 0;
  const best = (keys, value) => keys.filter(isCarried).sort((a, b) => value(b) - value(a) || wanted(b) - wanted(a))[0];
  return best(Object.keys(ranks), (key) => ranks[key]) ?? best(Object.keys(recipe.skills), wanted) ?? skillKey("Ranged: Light");
}

/**
 * The NPC's skills as `{key: rank}`, the role's best first; a minion group's ranks are all 1, for "a group
 * skill". One of them is always the skill of the weapon the role carries.
 */
export function rollSkills(recipe, type) {
  const table = POWER[type];
  const common = skillWeights(COMMON_SKILLS);
  const lightsaber = skillKey("Lightsaber");
  const want = (key) => {
    if (recipe.skills[key] > 0) return recipe.skills[key];
    // out of place in untrained hands
    if (key === lightsaber && !recipe.force) return 0;
    // a role's own combat skills are listed; another one would only draw its weapon
    if (isCombat(key)) return 0.05;
    return common[key] ?? OTHER_SKILL;
  };
  const open = Object.keys(CONFIG.FFG.skills ?? {});
  const count = Math.min(atPower(table.skills, recipe.power), open.length);
  const chosen = [];
  while (chosen.length < count) {
    const best = Math.max(...open.map(want));
    // the role's own skill always comes first
    const key = chosen.length ? weighted(open, (k) => want(k) ** 2) : weighted(open.filter((k) => want(k) === best), () => 1);
    if (!key) break;
    chosen.push(key);
    open.splice(open.indexOf(key), 1);
  }
  const named = recipe.gear.primary?.skill;
  const carried = named && named !== "combat" ? skillKey(named) : combatSkill(recipe, {});
  const armed = named === "combat" ? chosen.some(isCarried) : chosen.includes(carried);
  if (chosen.length > 1 && carried && !armed) chosen.splice(-1, 1, carried);
  chosen.sort((a, b) => want(b) - want(a));
  const ranks = table.ranks ? atPower(table.ranks, recipe.power) : [];
  return Object.fromEntries(chosen.map((key, index) => [key, ranks[index] ?? 1]));
}

/** The power's thresholds and Force rating. `bonus` is what the picked talents add, taken off so the total is the table's. */
export function rollThresholds(recipe, type, bonus = {}) {
  const table = POWER[type];
  const stats = { wounds: Math.max(1, atPower(table.wounds, recipe.power) - (bonus.wounds ?? 0)) };
  if (table.strain) stats.strain = Math.max(1, atPower(table.strain, recipe.power) - (bonus.strain ?? 0));
  stats.force = recipe.force ? Math.max(0, atPower(table.force, recipe.power) - (bonus.force ?? 0)) : 0;
  return stats;
}

/* -------------------------------------------- */
/*  Talents and gear                            */
/* -------------------------------------------- */

/**
 * The NPC's talents, Adversary included. The role's own come up most, and a ranked one can come up again.
 * @param {string[]} taken names already on the NPC
 * @returns {{row: object, rank: number}[]}
 */
export function rollTalents(recipe, type, rows, taken = []) {
  const table = POWER[type];
  if (!table.talents) return [];
  const byName = new Map();
  for (const row of rows) if (row.type === "talent" && !byName.has(norm(row.name))) byName.set(norm(row.name), row);
  const has = new Set(taken.map(norm));
  const highest = spread(table.talentTier, recipe.power);
  const pool = new Map();
  const offer = (names, weight) => {
    for (const name of names) {
      const row = byName.get(norm(name));
      if (!row || has.has(norm(name)) || pool.has(row) || row.tier > highest || (row.force && !recipe.force)) continue;
      pool.set(row, weight);
    }
  };
  offer(recipe.talents, 1);
  offer(COMMON_TALENTS, 0.3);

  const ranks = new Map();
  for (let left = atPower(table.talents, recipe.power); left > 0 && pool.size; left--) {
    const row = weighted([...pool.keys()], (entry) => pool.get(entry));
    ranks.set(row, (ranks.get(row) ?? 0) + 1);
    if (row.ranked && ranks.get(row) < table.talentRank) pool.set(row, pool.get(row) / 2);
    else pool.delete(row);
  }
  const adversary = byName.get("adversary");
  const rank = atPower(table.adversary, recipe.power);
  if (adversary && rank && !has.has("adversary")) ranks.set(adversary, rank);
  return [...ranks].map(([row, value]) => ({ row, rank: value }));
}

const GEAR_TYPES = new Set(["weapon", "armour", "gear"]);
const hasTag = (row, tag) => (tag.startsWith("range:") ? row.range === tag.slice(6) : row.tags.has(tag));

/**
 * The NPC's weapons, armour and kit.
 * @param {object} options
 * @param {object} options.ranks       the NPC's skills, which decide its weapon
 * @param {?number} options.maxRarity  the GM's own limit, in place of the power's
 * @param {boolean} options.noRestricted
 * @param {Set<string>} options.taken  uuids already on the NPC
 * @returns {{row: object, qty: number}[]}
 */
export function rollGear(recipe, rows, { ranks = {}, maxRarity = null, noRestricted = false, taken = new Set() } = {}) {
  // a set imported from OggDude tags everything, so an untagged item there is one the table made: often a
  // named character's own weapon
  const items = rows.filter((row) => GEAR_TYPES.has(row.type) && !taken.has(row.uuid));
  const tagged = items.filter((row) => row.tagged);
  const pool = (tagged.length ? tagged : items)
    .filter((row) => (maxRarity === null || row.rarity <= maxRarity) && !(noRestricted && row.restricted))
    .filter((row) => !recipe.avoid.some((tag) => row.tags.has(tag)) && !NEVER_NAMED.test(row.name))
    .filter((row) => row.type !== "gear" || row.enc <= KIT_MAX_ENCUMBRANCE);
  const used = new Set();
  const picks = [];
  for (const slot of Object.values(recipe.gear)) {
    if (slot.chance !== undefined && Math.random() >= slot.chance) continue;
    // a named skill's second choice stands in when the world has no weapon for the first
    const skills = slot.skill === "combat" ? [combatSkill(recipe, ranks)] : (slot.skill?.split("|") ?? []).map(skillKey).filter(Boolean);
    const skill = skills.find((key) => pool.some((row) => row.type === "weapon" && row.skill === key)) ?? skills[0];
    const fits = pool.filter(
      (row) =>
        row.type === slot.type &&
        (!slot.skill || row.skill === skill) &&
        (!slot.needs || slot.needs.some((tag) => hasTag(row, tag))) &&
        !(slot.avoid ?? []).some((tag) => row.tags.has(tag)),
    );
    const free = (row) => maxRarity !== null || (slot.anyRarity ?? []).some((tag) => row.tags.has(tag));
    const inReach = (row) => free(row) || (row.rarity <= recipe.rarity && (recipe.restricted || !row.restricted));
    const odds = (row) => {
      let result = 1;
      for (const table of [slot.odds ?? {}, recipe.odds]) for (const [tag, times] of Object.entries(table)) if (hasTag(row, tag)) result *= times;
      return result;
    };
    for (let left = between(...(slot.count ?? [1, 1])); left > 0; left--) {
      const open = fits.filter((row) => !used.has(row.uuid));
      let choices = open.filter(inReach);
      if (!choices.length && open.length) {
        // nothing common enough: the easiest to come by, rather than an empty hand
        const lowest = Math.min(...open.map((row) => row.rarity));
        choices = open.filter((row) => row.rarity === lowest);
      }
      const row = weighted(choices, odds);
      if (!row) break;
      used.add(row.uuid);
      picks.push({ row, qty: between(...(slot.qty ?? [1, 1])) });
    }
  }
  return picks;
}

/* -------------------------------------------- */
/*  Names                                       */
/* -------------------------------------------- */

const ROLE_LISTS = ["title", "group", "epithet"];
const langKey = (key) => `SWFFG.NpcGen.Names.${key}`;

/** The words of a list as the system ships them. */
function shippedWords(key) {
  const text = game.i18n.localize(langKey(key));
  return text === langKey(key) ? [] : text.split(",").map((word) => word.trim()).filter(Boolean);
}

/** A name list: the GM's own words for it, else the shipped ones. */
export function nameWords(key) {
  let own = null;
  try {
    own = game.settings.get("starwarsffg", NAMES_SETTING)?.[key];
  } catch (err) {
    /* read before the setting is registered */
  }
  return Array.isArray(own) && own.length ? own : shippedWords(key);
}

/** The name lists an NPC draws on: `[{key, part}]`, `part` being what a name shape calls it. */
export function nameLists(recipe, speciesName) {
  const lists = [{ key: "given", part: "given" }, { key: "family", part: "family" }];
  if (speciesName) lists.push({ key: `species.${speciesName.replace(/\./g, "")}`, part: "given", species: speciesName });
  for (const part of ROLE_LISTS) lists.push({ key: `${recipe.role}.${part}`, part });
  if (recipe.callsigns) lists.push({ key: `${recipe.role}.callsign`, part: "callsign" });
  for (const addon of recipe.addons) if (ADDONS[addon]?.faction) lists.push({ key: `${addon}.faction`, part: "faction", addon });
  if (recipe.droid) lists.push({ key: "droid.model", part: "model" });
  return lists;
}

/** Save the GM's words for some lists. A list left empty, or as shipped, goes back to the shipped words. */
export async function saveNameWords(changes) {
  const saved = { ...game.settings.get("starwarsffg", NAMES_SETTING) };
  for (const [key, words] of Object.entries(changes)) {
    if (words.length && words.join(",") !== shippedWords(key).join(",")) saved[key] = words;
    else delete saved[key];
  }
  await game.settings.set("starwarsffg", NAMES_SETTING, saved);
}

/** A name for the NPC that no actor has yet, if a few tries find one. */
export function rollName(recipe, type, speciesName) {
  const words = speciesName ? { species: [speciesName] } : {};
  let ownGiven = [];
  for (const list of nameLists(recipe, speciesName)) {
    if (list.species) ownGiven = nameWords(list.key);
    else words[list.part] = [...(words[list.part] ?? []), ...nameWords(list.key)];
  }
  if (ownGiven.length) words.given = ownGiven;
  const random = { letter: () => String.fromCharCode(65 + between(0, 25)), digit: () => String(between(0, 9)) };
  const shapes = (recipe.droid ? DROID_SHAPES[type] : (recipe.callsigns && CALLSIGN_SHAPES[type]) || NAME_SHAPES[type]).filter((shape) =>
    [...shape.matchAll(/\{(\w+)\}/g)].every(([, part]) => random[part] || words[part]?.length),
  );
  if (!shapes.length) return "";
  // a group says whose it is, or at least what they are
  const telling = ["{faction}", "{species}"].map((part) => shapes.filter((shape) => shape.includes(part))).find((found) => found.length);
  const usable = telling ?? shapes;
  const taken = new Set(game.actors.map((actor) => actor.name));
  let name = "";
  for (let tries = 0; tries < NAME_TRIES; tries++) {
    const shape = usable[between(0, usable.length - 1)];
    name = shape.replace(/\{(\w+)\}/g, (_match, part) => random[part]?.() ?? words[part][between(0, words[part].length - 1)]);
    if (!taken.has(name)) break;
  }
  return name;
}
