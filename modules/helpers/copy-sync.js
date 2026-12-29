/**
 * Copy sync (5.0.3): bring the copies of imported compendium entries up to date after an OggDude import.
 *
 * An import only ever changes the compendiums. The copies of their entries - in the Items directory and
 * on characters, NPCs and vehicles - keep the data they were copied with. This file finds them, works out
 * which of their fields are out of date, and updates them in place (same id, image and flags, so
 * Automated Animations and every other module's data stays), without touching what was customized.
 *
 * How "out of date" is told apart from "customized": a three-way comparison. While an import updates a
 * compendium entry, the importer records what each changed field held before
 * (`recordImportHistory`, a hash per old value in `flags.starwarsffg.importPrevious`). A copy whose field
 * equals the compendium's is up to date; one that equals a recorded earlier version is out of date; one
 * that equals neither was changed on the copy, and is kept unless the GM asks for the compendium's.
 *
 * Modifiers are compared by value, never by key: every import gives them new keys. A modifier list that
 * is replaced gets its Active Effects rebuilt with the system's own code (ModifierHelpers /
 * ItemHelpers), which keeps learned, equipped and cross-tree duplicate state right. A tree box that now
 * holds a different talent takes the new talent's text, link and modifiers whole, even over custom text
 * (the old text describes a talent the box no longer holds).
 *
 * Entries a data set replaces (6.0.8): a reworked specialization has a new OggDude key, so the import adds
 * it as a new entry and nothing links it to the old one. `findReplaced` pairs them by name ("Advisor" and
 * "Advisor (Respec)") and by which of the two the imported careers list, and `replaceCopies` swaps the
 * Items directory's copy. Sheets keep the old one: its bought boxes have no counterpart in the new tree.
 *
 * Also here: the run record of the latest import (`ImportRun`: images kept, entries it added, entries it
 * skipped), and the ledger of import entries deleted from the compendiums, which later imports skip so a
 * trimmed compendium stays trimmed.
 */
import ModifierHelpers from "./modifiers.js";
import ItemHelpers from "./item-helpers.js";
import TalentTree from "./talent-tree.js";
import { markDeleted, markRemovedKeys } from "./update-operators.js";
import { RENAMED_REPLACEMENTS } from "../importer/oggdude/superseded-keys.js";

const SYSTEM = "starwarsffg";
export const HISTORY_FLAG = "importPrevious";
export const ADDED_FLAG = "importAdded";
const HISTORY_DEPTH = 5;
const LEDGER_SETTING = "importDeletedEntries";
const RUN_SETTING = "importReviewLastRun";

/* -------------------------------------------- */
/*  What is compared                            */
/* -------------------------------------------- */

/** Tree items: where their boxes live and which box fields are wording. */
const BOXES = {
  specialization: {
    field: "talents",
    pattern: /^talent\d+$/,
    wording: ["name", "description", "activation", "activationLabel", "isRanked", "isForceTalent", "isConflictTalent"],
  },
  forcepower: { field: "upgrades", pattern: /^upgrade\d+$/, wording: ["name", "description"] },
  signatureability: { field: "upgrades", pattern: /^upgrade\d+$/, wording: ["name", "description"] },
};
const BOX_WORDING_KIND = {
  name: "str",
  description: "text",
  activation: "str",
  activationLabel: "str",
  isRanked: "bool",
  isForceTalent: "bool",
  isConflictTalent: "bool",
};

const field = (id, path, kind, group = "stats") => ({ id, path, kind, group });
const NAME = field("name", "name", "str", "name");
const DESCRIPTION = field("description", "system.description", "text", "wording");
const MODIFIERS = { id: "modifiers", scope: "system.attributes", kind: "mods", group: "modifiers" };
const BASIC = [
  field("encumbrance", "system.encumbrance.value", "num"),
  field("price", "system.price.value", "num"),
  field("rarity", "system.rarity.value", "num"),
  field("restricted", "system.rarity.isrestricted", "bool"),
];
const HARDPOINTS = field("hardpoints", "system.hardpoints.value", "num");
const QUALITIES = field("qualities", "system.itemmodifier", "qualities");

/**
 * The fields compared per item type. Never compared: quantity, equipped / carried state, installed
 * attachments, ammunition, purchased boxes, images and every flag (but the wording of a species' choices).
 */
const TYPE_FIELDS = {
  talent: [
    NAME, DESCRIPTION,
    field("activation", "system.activation", "activation", "wording"),
    field("ranked", "system.ranks.ranked", "bool"),
    field("forceTalent", "system.isForceTalent", "bool"),
    field("conflictTalent", "system.isConflictTalent", "bool"),
    field("tier", "system.tier", "num"),
    MODIFIERS,
  ],
  specialization: [NAME, DESCRIPTION, field("careerSkills", "system.careerSkills", "json"), field("universal", "system.universal", "bool"), MODIFIERS],
  forcepower: [NAME, DESCRIPTION, field("baseCost", "system.base_cost", "num"), field("forceRating", "system.required_force_rating", "num"), MODIFIERS],
  signatureability: [NAME, DESCRIPTION, field("baseCost", "system.base_cost", "num"), field("uplinks", "system.uplink_nodes", "json"), MODIFIERS],
  weapon: [
    NAME, DESCRIPTION,
    field("skill", "system.skill.value", "skill"),
    field("useBrawn", "system.skill.useBrawn", "bool"),
    field("characteristic", "system.characteristic.value", "str"),
    field("damage", "system.damage.value", "num"),
    field("crit", "system.crit.value", "num"),
    field("range", "system.range.value", "str"),
    field("special", "system.special.value", "text"),
    ...BASIC, HARDPOINTS, QUALITIES, MODIFIERS,
  ],
  armour: [NAME, DESCRIPTION, field("soak", "system.soak.value", "num"), field("defence", "system.defence.value", "num"), ...BASIC, HARDPOINTS, QUALITIES, MODIFIERS],
  gear: [NAME, DESCRIPTION, ...BASIC, MODIFIERS],
  itemattachment: [NAME, DESCRIPTION, field("attachmentType", "system.type", "str"), ...BASIC, HARDPOINTS, QUALITIES, MODIFIERS],
  itemmodifier: [NAME, DESCRIPTION, field("modifierType", "system.type", "str"), field("rank", "system.rank", "num"), MODIFIERS],
  career: [NAME, DESCRIPTION, field("careerSkills", "system.careerSkills", "json")],
  species: [
    NAME, DESCRIPTION,
    { id: "abilities", path: "system.abilities", kind: "abilities", group: "wording" },
    // the same abilities as the player's choices name them, and the subspecies' own: taken along with the abilities
    { id: "choices", path: `flags.${SYSTEM}.speciesChoices`, kind: "speciesChoices", group: "wording", with: "abilities" },
  ],
  background: [NAME, DESCRIPTION],
  motivation: [NAME, DESCRIPTION],
  obligation: [NAME, DESCRIPTION],
};

/** The types that are only a name and a text. */
const NAME_AND_TEXT = new Set(["background", "motivation", "obligation"]);

/** Item types whose copies are reviewed. */
export const COPY_TYPES = Object.keys(TYPE_FIELDS);

/** Change groups, in the order the review shows them. */
export const FIELD_GROUPS = ["name", "wording", "layout", "modifiers", "stats"];

/** Images the importer gives entries that have none of their own. A stored image matching one is replaced. */
const DEFAULT_IMAGE_PARTS = ["/images/defaults/", "icons/svg/", "/images/mod-", "icons/sundries/scrolls/"];

/* -------------------------------------------- */
/*  Normalising                                 */
/* -------------------------------------------- */

/** A JSON string with sorted keys, so two equal values always serialise the same way. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** OggDude's dice and symbol tags, long and short, by the name the system's HTML uses for them. */
const SYMBOL_TAGS = {
  BO: "boost", BOOST: "boost", SE: "setback", SETBACK: "setback",
  AB: "ability", ABILITY: "ability", PR: "proficiency", PROFICIENCY: "proficiency",
  DI: "difficulty", DIFFICULTY: "difficulty", CH: "challenge", CHALLENGE: "challenge",
  FO: "force", FORCE: "force", SU: "success", SUCCESS: "success", FA: "failure", FAILURE: "failure",
  AD: "advantage", ADVANTAGE: "advantage", TH: "threat", THREAT: "threat",
  TR: "triumph", TRIUMPH: "triumph", DE: "despair", DESPAIR: "despair",
  LI: "light", LIGHT: "light", DA: "dark", DARK: "dark", FP: "forcepoint", FORCEPOINT: "forcepoint",
  RE: "remsetback", REMSETBACK: "remsetback",
};
/** Formatting tags: they change how text looks, not what it says. */
const FORMAT_TAGS = new Set(["B", "I", "U", "H1", "H2", "H3", "H4", "H5", "H6"]);
const BREAK_TAGS = new Set(["P", "BR"]);
const ENTITIES = {
  "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&#039;": "'", "&apos;": "'",
  // typographic ones: a quality item saved through the editor holds "&rsquo;" where the data set has "’"
  "&rsquo;": "\u2019", "&lsquo;": "\u2018", "&rdquo;": "\u201D", "&ldquo;": "\u201C", "&ndash;": "\u2013", "&mdash;": "\u2014", "&hellip;": "\u2026",
};
/** An entity as the character it stands for: a named one from {@link ENTITIES}, or a numeric one. */
function decodeEntity(entity) {
  const lower = entity.toLowerCase();
  if (ENTITIES[lower] !== undefined) return ENTITIES[lower];
  const code = lower.startsWith("&#x") ? parseInt(lower.slice(3, -1), 16) : lower.startsWith("&#") ? parseInt(lower.slice(2, -1), 10) : NaN;
  if (code === 160) return " ";
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

/**
 * A description reduced to what it says. The same text is stored in several shapes: the data set's
 * tags ("[P]", "[B]...[b]", "[DI]"), the HTML an older importer turned them into ("<br>",
 * `<span class="bold">`, `<span class="dietype starwars difficulty">d</span>`), and whatever the
 * sheet's editor wraps around it on save ("<p>", whitespace, entities). Paragraph breaks and dice
 * symbols are kept as tokens; bold, italics and headings are not.
 */
function plainText(value) {
  let text = String(value ?? "");
  // one symbol per glyph: <span>aa</span> and two <span>a</span> are the same two advantages
  text = text.replace(/<span class="dietype starwars ([a-z]+)">([^<]*)<\/span>/gi, (_m, name, glyphs) => ` ⟦${name.toLowerCase()}⟧ `.repeat(Math.max(1, glyphs.replace(/\s/g, "").length)));
  text = text.replace(/\[([A-Za-z0-9]{1,12})\]/g, (match, tag) => {
    const upper = tag.toUpperCase();
    if (SYMBOL_TAGS[upper]) return ` ⟦${SYMBOL_TAGS[upper]}⟧ `;
    if (BREAK_TAGS.has(upper)) return "¶";
    if (FORMAT_TAGS.has(upper)) return "";
    return match;
  });
  text = text.replace(/<\s*(br|p|\/p|div|\/div|li|\/li|h\d|\/h\d|ul|\/ul|ol|\/ol)\b[^>]*>/gi, "¶");
  text = text.replace(/<[^>]+>/g, "");
  text = text.replace(/&[a-z#0-9]+;/gi, decodeEntity);
  text = text.replace(/\s+/g, " ");
  // runs of breaks (and the spaces around them) are one break; none at either end
  text = text.replace(/\s*¶[\s¶]*/g, "¶").replace(/^¶|¶$/g, "");
  return text.replace(/ ?(⟦[a-z]+⟧) ?/g, "$1").trim();
}

/** A text-only quality the importer builds from the data set ("Unique Mod 1"), not a named one (Blast). */
export function isUniqueQuality(quality) {
  return /^Unique Mod \d+$/.test(quality?.name ?? "");
}

/**
 * Whether named qualities are compared and copied. Without an Item Modifier compendium the importer
 * cannot look them up, so it keeps the ones an entry had, and imports from before that left many
 * compendium entries with none. The compendium is then no authority on them: only the "Unique Mod"
 * entries are compared, and a copy keeps its named ones. Set at each entry point (import, scan, apply).
 */
let namedQualities = true;
function refreshQualityMode() {
  namedQualities = ImportRun.hasDescriptors();
}

const NORM = {
  text: (v) => plainText(v),
  str: (v) => String(v ?? "").trim(),
  num: (v) => {
    if (v === null || v === undefined || v === "") return "0";
    const n = Number(v);
    return Number.isFinite(n) ? String(n) : String(v).trim();
  },
  bool: (v) => String(TalentTree._bool(v)),
  // "Ranged: Light" and "Ranged-Light" name the same skill (helpers/skill-keys.js)
  skill: (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  json: (v) => stable(v ?? null),
  mods: (attrs) => stable(modifierList(attrs)),
  qualities: (list) => stable((Array.isArray(list) ? list : Object.values(list ?? {}))
    .filter((q) => namedQualities || isUniqueQuality(q))
    .map((q) => stable([NORM.str(q?.name), NORM.num(q?.system?.rank ?? q?.rank), NORM.text(q?.system?.description ?? q?.description), modifierList(q?.system?.attributes ?? q?.attributes)]))
    .sort()),
  // by what they say: every import gives a species' abilities new keys
  abilities: (map) => stable(abilityList(map).map((ability) => [NORM.str(ability.name), NORM.text(abilityText(ability))]).sort()),
  speciesChoices: (list) => stable(choiceList(list).map((choice) => [choice.key, NORM.str(choice.name), choice.options.map((option) => [
    NORM.str(option.name), abilityList(option.abilities).map((ability) => [NORM.str(ability.name), NORM.text(abilityText(ability))])])])),
};

/** The abilities of a species (a map) or of one of its options (a list). */
const abilityList = (abilities) => Object.values(abilities ?? {}).filter((ability) => ability?.name);
/** An ability's text: an option's abilities hold it bare. */
const abilityText = (ability) => ability?.system?.description ?? ability?.description ?? "";
const choiceList = (choices) => (Array.isArray(choices) ? choices : []).filter((choice) => choice?.key && Array.isArray(choice.options));

/** Whether two species offer the same choices with as many options each, so that one's wording fits the other. */
function sameChoices(mine, theirs) {
  const shape = (list) => stable(choiceList(list).map((choice) => [choice.key, choice.options.map((option) => abilityList(option.abilities).length)]));
  return shape(mine) === shape(theirs);
}

/**
 * Which of a copy's abilities is which of the compendium's: those of one name, then those of one text, then what is left
 * of both in order, as long as it is as many (a renamed ability whose text changed too).
 * @param {Array<[string, object]>} mine
 * @param {Array<[string, object]>} theirs
 * @returns {{pairs: Array<{mine: [string, object], theirs: [string, object]}>, gone: Array<[string, object]>, added: Array<[string, object]>}}
 */
function pairAbilities(mine, theirs) {
  const pairs = [];
  let gone = [...mine];
  let added = [...theirs];
  const match = (read) => {
    for (const entry of [...added]) {
      const found = read(entry[1]) && gone.find(([, ability]) => read(ability) === read(entry[1]));
      if (!found) continue;
      pairs.push({ mine: found, theirs: entry });
      gone = gone.filter((other) => other !== found);
      added = added.filter((other) => other !== entry);
    }
  };
  match((ability) => NORM.str(ability.name));
  match((ability) => NORM.text(abilityText(ability)));
  if (gone.length === added.length) {
    pairs.push(...gone.map((entry, i) => ({ mine: entry, theirs: added[i] })));
    gone = [];
    added = [];
  }
  return { pairs, gone, added };
}

/** A species copy's choices in the compendium's wording: what an option gives and the answers already taken are kept. */
function rewordChoices(mine, theirs, picks) {
  const choices = foundry.utils.deepClone(mine);
  const taken = {};
  const abilities = [];
  for (const choice of choiceList(choices)) {
    const fresh = choiceList(theirs).find((other) => other.key === choice.key);
    choice.name = fresh.name;
    for (const [i, option] of choice.options.entries()) {
      const name = fresh.options[i].name;
      if (name !== option.name && picks?.[choice.key]?.option === option.name) taken[choice.key] = { option: name };
      option.name = name;
      for (const [n, ability] of abilityList(option.abilities).entries()) {
        const other = abilityList(fresh.options[i].abilities)[n];
        abilities.push({ from: { ...ability }, to: other });
        ability.name = other.name;
        ability.description = other.description;
      }
    }
  }
  return { choices, taken, abilities };
}

/**
 * Whether a stored modifier does anything. "attr*" modifiers work through the Active Effects named after
 * them. A weapon or armour stat modifier ("Weapon Stat" / "Armor Stat": damage, crit, soak...) is read off
 * the item by value, whatever its key: imports before 5.0.7 wrote a weapon's Brawn bonus as one under a
 * random key, and it counted. Other keys (an old "Brawn" characteristic entry) do nothing.
 */
function isLiveModifier(key, attr) {
  if (!attr || typeof attr !== "object") return false;
  // a stat changed by 0 is not changed (the world's Auto-Fire quality holds a "+0 damage")
  if ((attr.modtype === "Weapon Stat" || attr.modtype === "Armor Stat") && Number(attr.value) === 0) return false;
  return key.startsWith("attr") || attr.modtype === "Weapon Stat" || attr.modtype === "Armor Stat";
}

/** A modifier list by value: keys are new on every import, so only what the modifiers do counts. */
function modifierList(attrs) {
  return Object.entries(attrs ?? {})
    .filter(([key, attr]) => isLiveModifier(key, attr))
    .map(([, attr]) => `${attr.modtype ?? ""}|${attr.mod ?? ""}|${NORM.num(attr.value)}|${attr.exclude ?? ""}`)
    .sort();
}

/** The modifiers in `mine` that `theirs` does not have, one of each at a time. */
function missingFrom(mine, theirs) {
  const left = [...theirs];
  return mine.filter((entry) => {
    const at = left.indexOf(entry);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

/** OggDude's qualities, as letters only. */
const NAMED_QUALITIES = new Set([
  "accurate", "autofire", "blast", "breach", "burn", "concussive", "cortosis", "cumbersome", "defensive", "deflection", "disorient",
  "ensnare", "guided", "inaccurate", "inferior", "ion", "knockdown", "limitedammo", "linked", "pierce", "prepare", "slowfiring",
  "stagger", "stun", "stundamage", "stunsetting", "sunder", "superior", "tractor", "unwieldy", "vicious",
]);

/** A stored modifier in words: "Strain +4", "Athletics +1 (Skill Rank)". */
function modifierLabel(entry) {
  const [modtype, mod, value] = entry.split("|");
  const number = Number(value);
  const plain = ["Stat", "Weapon Stat", "Armor Stat", "Vehicle Stat", "Roll Modifiers", "Result Modifiers", "Dice Modifiers"].includes(modtype);
  return `${mod}${Number.isFinite(number) ? ` ${number > 0 ? "+" : ""}${number}` : ""}${plain ? "" : ` (${modtype})`}`;
}

/**
 * The working modifiers a copy has and the compendium's version of the same field does not, in words. OggDude's data
 * leaves some as text only and an importer cannot always translate one, so "the compendium's version" of a field the
 * GM filled in by hand took them away without a word (attachments, 6.0.19).
 */
function lostModifiers(desc, type, copyData, sourceData) {
  const read = (data) => {
    const raw = rawValue(desc, type, data);
    if (desc.kind === "mods") return modifierList(raw);
    if (desc.kind === "qualities") return (Array.isArray(raw) ? raw : Object.values(raw ?? {})).flatMap((quality) => modifierList(quality?.system?.attributes));
    return [];
  };
  if (desc.kind === "abilities") {
    const entries = (data) => Object.entries(rawValue(desc, type, data) ?? {}).filter(([, ability]) => ability?.name);
    return pairAbilities(entries(copyData), entries(sourceData)).gone.map(([, ability]) => ability.name);
  }
  const lost = missingFrom(read(copyData), read(sourceData)).map(modifierLabel);
  if (desc.kind !== "qualities") return lost;
  // a quality somebody added by hand (an attachment's own "Stun 2", which OggDude's data has as text) and names written
  // over the importer's "Unique Mod" are lost with the field too, though neither holds a modifier (6.0.21)
  const list = (data) => {
    const raw = rawValue(desc, type, data);
    return (Array.isArray(raw) ? raw : Object.values(raw ?? {})).filter(Boolean);
  };
  const totals = (mods) => {
    const out = new Map();
    for (const mod of mods) {
      const name = String(mod.name ?? "").replace(/\s*\(.*$/, "").replace(/ quality$/i, "").trim();
      const key = name.toLowerCase().replace(/[^a-z]/g, "");
      if (!NAMED_QUALITIES.has(key)) continue;
      const entry = out.get(key) ?? { name, count: 0, rank: 0 };
      out.set(key, { name: entry.name, count: entry.count + 1, rank: entry.rank + (Number(mod.system?.rank) || 0) });
    }
    return out;
  };
  const [mine, theirs] = [list(copyData), list(sourceData)];
  const theirTotals = totals(theirs);
  for (const [key, entry] of totals(mine)) {
    const other = theirTotals.get(key);
    if (other && other.count >= entry.count && Math.abs(other.rank) >= Math.abs(entry.rank)) continue;
    lost.push(`${entry.name}${entry.rank ? ` ${entry.rank}` : ""}`);
  }
  const nameless = (mods) => mods.filter((mod) => /^unique mod\b/i.test(mod.name ?? "")).length;
  if (nameless(theirs) > nameless(mine)) lost.push(game.i18n.localize("SWFFG.ImportReview.OptionNames"));
  return lost;
}

/** What a stored modifier changes, whatever its value ("Roll Modifiers|Add Boost"). */
const modifierTarget = (entry) => entry.split("|").slice(0, 2).join("|");

/**
 * The rows of a modifier list an import from before 5.0.20 wrote under a bare id or a name ("X4qPCTU47MZ45K5P", "Brawn")
 * that say what one of `rows` says as well. isLiveModifier leaves such keys out, yet an installed attachment gives them
 * all the same (createMissingModifierEffects, a weapon's roll modifiers), so beside the new row they count twice.
 */
function leftoverKeys(attrs, rows) {
  const targets = new Set(modifierList(rows).map(modifierTarget));
  return Object.entries(attrs ?? {})
    .filter(([key, attr]) => attr && typeof attr === "object" && !key.startsWith("attr") && !isLiveModifier(key, attr) && targets.has(`${attr.modtype ?? ""}|${attr.mod ?? ""}`))
    .map(([key]) => key);
}

/** The modifiers of the qualities that are in effect: on an attachment the installed options, elsewhere all of them. */
function workingQualityModifiers(type, data) {
  const raw = data.system?.itemmodifier;
  return (Array.isArray(raw) ? raw : Object.values(raw ?? {}))
    .filter((quality) => quality && (type !== "itemattachment" || TalentTree._bool(quality.system?.active)))
    .flatMap((quality) => modifierList(quality.system?.attributes));
}

/**
 * Out-of-date modifiers that the copy already has as a quality added by hand, or the other way round, in words. Imports
 * used to leave an attachment's own Accurate or Inaccurate as text, so the GM installed the quality on the copy; since
 * they write its dice as a modifier, taking that beside the kept quality counted it twice (6.0.24).
 * @param {"modifiers"|"qualities"} taken  the field that would be taken over; the other one is kept
 */
function doubledModifiers(taken, type, copyData, sourceData) {
  const plain = (data) => modifierList(data.system?.attributes);
  const quality = (data) => workingQualityModifiers(type, data);
  const [take, keep] = taken === "modifiers" ? [plain, quality] : [quality, plain];
  const kept = new Set(missingFrom(keep(copyData), keep(sourceData)).map(modifierTarget));
  return missingFrom(take(sourceData), take(copyData)).filter((entry) => kept.has(modifierTarget(entry))).map(modifierLabel);
}

/**
 * The connections, size, visibility and (Force powers only) cost of a tree box. Missing connections
 * count as off, a missing size as single and a missing visibility as shown, as the item reads them.
 * Specialization and signature ability box costs are not stored data: ItemFFG#prepareData works them
 * out from the box's row whatever is saved.
 */
function boxLayout(type, box) {
  const out = {};
  for (const [key, value] of Object.entries(box ?? {})) {
    if (key.startsWith("links-") && TalentTree._bool(value)) out[key] = true;
  }
  if (type === "forcepower" && box?.cost !== undefined && box?.cost !== null && box?.cost !== "") out.cost = NORM.num(box.cost);
  out.size = NORM.str(box?.size ?? "single") || "single";
  out.visible = box?.visible === undefined ? "true" : NORM.bool(box.visible);
  return out;
}

/** A 53-bit string hash (cyrb53); the history stores these rather than whole old values. */
export function hashString(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/* -------------------------------------------- */
/*  Describing an item                          */
/* -------------------------------------------- */

/** The descriptors of every tree box in `data`, four per box (the name one is internal). */
function boxDescriptors(type, data) {
  const boxes = BOXES[type];
  if (!boxes) return [];
  const out = [];
  for (const key of Object.keys(data?.system?.[boxes.field] ?? {})) {
    if (!boxes.pattern.test(key)) continue;
    out.push(
      { id: `${key}.wording`, box: key, part: "wording", group: "wording", kind: "boxWording" },
      { id: `${key}.name`, box: key, part: "name", group: "wording", kind: "str", internal: true },
      { id: `${key}.layout`, box: key, part: "layout", group: "layout", kind: "boxLayout" },
      { id: `${key}.modifiers`, box: key, part: "mods", group: "modifiers", kind: "mods", scope: `system.${boxes.field}.${key}.attributes` },
    );
  }
  return out;
}

function rawValue(desc, type, data) {
  if (desc.box) {
    const box = data?.system?.[BOXES[type].field]?.[desc.box];
    if (desc.part === "mods") return box?.attributes;
    if (desc.part === "name") return box?.name;
    return box;
  }
  return foundry.utils.getProperty(data, desc.scope ?? desc.path);
}

function normalise(desc, type, raw) {
  switch (desc.kind) {
    case "boxWording": {
      const keys = BOXES[type].wording;
      return stable(Object.fromEntries(keys.map((key) => [key, NORM[BOX_WORDING_KIND[key]](raw?.[key])])));
    }
    case "boxLayout":
      return stable(boxLayout(type, raw));
    case "activation":
      return stable({ value: NORM.str(raw?.value), label: NORM.str(raw?.label) });
    default:
      return NORM[desc.kind](raw);
  }
}

/**
 * Every compared field of an item's data, as `id -> {desc, norm}`. A box field is present only when
 * the item has that box.
 * @param {string} type
 * @param {object} data - the item's source data (`toObject()`)
 */
export function describe(type, data) {
  const out = new Map();
  const fields = TYPE_FIELDS[type];
  if (!fields || !data) return out;
  for (const desc of [...fields, ...boxDescriptors(type, data)]) {
    if (desc.box && !data.system?.[BOXES[type].field]?.[desc.box]) continue;
    // copies from before 6.0.19 have no choices
    if (desc.kind === "speciesChoices" && !choiceList(rawValue(desc, type, data)).length) continue;
    out.set(desc.id, { desc, norm: normalise(desc, type, rawValue(desc, type, data)) });
  }
  return out;
}

/* -------------------------------------------- */
/*  History of compendium entries               */
/* -------------------------------------------- */

/** The recorded earlier versions of an entry's fields: `fieldId -> [hash, ...]`, newest first. */
export function readHistory(docOrData) {
  const raw = docOrData?._source?.flags?.[SYSTEM]?.[HISTORY_FLAG] ?? docOrData?.flags?.[SYSTEM]?.[HISTORY_FLAG];
  if (!raw) return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed?.f && typeof parsed.f === "object" ? parsed.f : {};
  } catch (err) {
    return {};
  }
}

/**
 * After an import updated a compendium entry, record what each field that changed held before.
 * Stored as a JSON string: an object keyed by field ids would have its dotted keys expanded.
 * @param {Item} doc - the compendium entry, already updated
 * @param {object} before - its source data from before the update
 * @returns {Promise<boolean>} whether anything changed
 */
export async function recordImportHistory(doc, before) {
  if (!doc || !COPY_TYPES.includes(doc.type) || !before) return false;
  refreshQualityMode();
  const after = doc.toObject();
  const old = describe(doc.type, before);
  const now = describe(doc.type, after);
  const history = foundry.utils.deepClone(readHistory(doc));
  let changed = false;
  for (const [id, current] of now.entries()) {
    const previous = old.get(id);
    if (!previous || previous.norm === current.norm) continue;
    const oldHash = hashString(previous.norm);
    const newHash = hashString(current.norm);
    // A value that returns to an earlier version is current again, not out of date.
    const list = (history[id] ?? []).filter((hash) => hash !== oldHash && hash !== newHash);
    list.unshift(oldHash);
    history[id] = list.slice(0, HISTORY_DEPTH);
    changed = true;
  }
  if (!changed) return false;
  await doc.update({ [`flags.${SYSTEM}.${HISTORY_FLAG}`]: JSON.stringify({ v: 1, f: history }) }, { ffgImport: true, render: false });
  return true;
}

/* -------------------------------------------- */
/*  The import run, images, deleted entries     */
/* -------------------------------------------- */

/** Whether an image is one the importer hands out by default (Forge-hosted paths included). */
export function isDefaultImage(img) {
  if (!img) return true;
  const path = String(img);
  if (path === CONFIG.Item?.documentClass?.DEFAULT_ICON || path === "icons/svg/item-bag.svg") return true;
  return DEFAULT_IMAGE_PARTS.some((part) => path.includes(part));
}

/** Whether a pack holds OggDude imports: a world compendium the importer created. */
export function isImportPack(pack) {
  return pack?.metadata?.packageType === "world" && String(pack.metadata.name ?? "").startsWith("oggdude");
}

/**
 * The import that is running, if any. The importer starts and finishes it; addImportItemToCompendium
 * consults it for each entry.
 */
export const ImportRun = {
  active: false,
  id: null,
  options: { keepImages: true, skipDeleted: true },
  counts: { created: 0, changed: 0, skipped: 0, imagesKept: 0, qualitiesKept: 0 },
  types: [],
  ledger: {},

  /**
   * @param {object} options
   * @param {boolean} [options.keepImages=true] - keep an entry's own image when it is updated
   * @param {boolean} [options.skipDeleted=true] - do not add back entries deleted from a compendium
   * @param {string[]} [options.types] - the item types being imported, for the review's header
   */
  begin({ keepImages = true, skipDeleted = true, types = [] } = {}) {
    this.active = true;
    this.id = `${Date.now().toString(36)}${foundry.utils.randomID(4)}`;
    this.options = { keepImages, skipDeleted };
    this.counts = { created: 0, changed: 0, skipped: 0, imagesKept: 0, qualitiesKept: 0 };
    this.types = types;
    this.ledger = foundry.utils.deepClone(readLedger());
  },

  /** Whether an entry the data set has, but the compendium lacks, was deleted there and is to stay out. */
  shouldSkip(packCollection, importId) {
    if (!this.active || !this.options.skipDeleted || !importId) return false;
    return Boolean(this.ledger?.[packCollection]?.[importId]);
  },

  /**
   * Whether the importer can resolve named qualities. They are looked up in an Item Descriptors compendium
   * by key, and before 5.0.19 a world without one (most: OggDude never exports its ItemDescriptors.xml)
   * lost every quality of an updated entry, so imports kept the stored ones and Review Updates compared
   * only "Unique Mod" entries. The importer now falls back on the world's own quality items and OggDude's
   * built-in list (ImportHelpers.builtInQuality), so qualities always resolve. Kept as the one switch for
   * those guarded paths.
   */
  hasDescriptors() {
    return true;
  },

  /** Whether an update should leave the entry's image alone. */
  keepImage(storedImg) {
    if (this.active && !this.options.keepImages) return false;
    return !isDefaultImage(storedImg);
  },

  async finish() {
    if (!this.active) return;
    this.active = false;
    if (this.counts.qualitiesKept) {
      // Not permanent: Review Updates opens next and repeats it in its header, where it does not cover the window.
      ui.notifications.warn(game.i18n.format("SWFFG.ImportReview.QualitiesKept", { count: this.counts.qualitiesKept }));
    }
    try {
      await game.settings.set(SYSTEM, RUN_SETTING, {
        id: this.id,
        at: Date.now(),
        types: this.types,
        counts: this.counts,
      });
    } catch (err) {
      CONFIG.logger?.warn?.("Import review: could not record the import run", err);
    }
  },
};

/** The last import's record: `{id, at, types, counts}`, or an empty object. */
export function lastImportRun() {
  try {
    return game.settings.get(SYSTEM, RUN_SETTING) ?? {};
  } catch (err) {
    return {};
  }
}

/** Entries deleted from import compendiums: `{packCollection: {importId: name}}`. */
export function readLedger() {
  try {
    const value = game.settings.get(SYSTEM, LEDGER_SETTING);
    return value && typeof value === "object" ? value : {};
  } catch (err) {
    return {};
  }
}

let pendingLedger = null;
const flushLedger = foundry.utils.debounce(async () => {
  const pending = pendingLedger;
  pendingLedger = null;
  if (!pending) return;
  const ledger = foundry.utils.deepClone(readLedger());
  for (const [pack, entries] of Object.entries(pending)) {
    ledger[pack] ??= {};
    Object.assign(ledger[pack], entries);
  }
  await game.settings.set(SYSTEM, LEDGER_SETTING, ledger);
}, 400);

/** Remember that an import entry was deleted from its compendium (batched: a bulk delete fires per entry). */
export function rememberDeleted(packCollection, importId, name) {
  if (!game.user?.isGM || !packCollection || !importId) return;
  pendingLedger ??= {};
  pendingLedger[packCollection] ??= {};
  pendingLedger[packCollection][importId] = name ?? importId;
  flushLedger();
}

/**
 * Forget deleted entries, so the next import adds them back.
 * @param {Array<{pack: string, importId: string}>} entries
 */
export async function forgetDeleted(entries) {
  const ledger = foundry.utils.deepClone(readLedger());
  for (const { pack, importId } of entries) {
    if (!ledger[pack]) continue;
    delete ledger[pack][importId];
    if (!Object.keys(ledger[pack]).length) delete ledger[pack];
  }
  // Replace the whole object: a merge would keep the keys just removed.
  await game.settings.set(SYSTEM, LEDGER_SETTING, ledger);
}

/** Settings and hooks; called during init. */
export function registerCopySync() {
  game.settings.register(SYSTEM, LEDGER_SETTING, {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  game.settings.register(SYSTEM, RUN_SETTING, {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  // A GM deleting an import entry from its compendium: later imports leave it out.
  const onDelete = (doc, options, userId) => {
    if (userId !== game.user?.id || !game.user?.isGM) return;
    const pack = game.packs.get(doc?.pack);
    if (!isImportPack(pack)) return;
    const importId = doc.flags?.[SYSTEM]?.ffgimportid;
    if (importId) rememberDeleted(pack.collection, importId, doc.name);
  };
  Hooks.on("deleteItem", onDelete);
  Hooks.on("deleteActor", onDelete);
  Hooks.on("deleteJournalEntry", onDelete);
}

/* -------------------------------------------- */
/*  Finding and comparing copies                */
/* -------------------------------------------- */

/** Group an actor sorts under in the review, in display order. */
const ACTOR_ORDER = ["character", "nemesis", "rival", "minion", "vehicle", "homestead"];

/**
 * Read every import compendium's entries into lookup tables. Only packs holding a type some copy has
 * are read.
 */
async function loadSources(types, onProgress) {
  const maps = { byUuid: new Map(), byImport: new Map(), byName: new Map(), docs: [] };
  const packs = game.packs.filter((pack) => isImportPack(pack) && pack.documentName === "Item");
  let done = 0;
  for (const pack of packs) {
    onProgress?.({ stage: "sources", done, total: packs.length, label: pack.metadata.label });
    done += 1;
    const index = await pack.getIndex({ fields: ["type"] });
    if (!index.some((entry) => types.has(entry.type))) continue;
    const docs = await pack.getDocuments();
    for (const doc of docs) {
      if (!COPY_TYPES.includes(doc.type)) continue;
      maps.docs.push(doc);
      maps.byUuid.set(doc.uuid, doc);
      const importId = doc.flags?.[SYSTEM]?.ffgimportid;
      if (importId) {
        if (!maps.byImport.has(doc.type)) maps.byImport.set(doc.type, new Map());
        const byId = maps.byImport.get(doc.type);
        if (!byId.has(importId)) byId.set(importId, doc);
      }
      const nameKey = `${doc.type}|${doc.name}`;
      if (!maps.byName.has(nameKey)) maps.byName.set(nameKey, []);
      maps.byName.get(nameKey).push(doc);
    }
  }
  return maps;
}

/**
 * The compendium entry a copy came from: its recorded source (followed through a World Item it was
 * dragged from), then its import id, then - only when exactly one entry of its type has its name - by name.
 * @returns {{doc: Item, via: "link"|"name"}|null}
 */
function resolveSource(item, maps, depth = 0) {
  // a class is never the source of a hook: until 6.0.0 two backgrounds with one OggDude key shared an entry
  const sameKind = (doc) => Boolean(doc) && doc.type === item.type && (item.type !== "background" || doc.system?.type === item.system?.type);
  const source = item._stats?.compendiumSource;
  if (source?.startsWith("Compendium.")) {
    const doc = maps.byUuid.get(source);
    if (sameKind(doc)) return { doc, via: "link" };
  } else if (source?.startsWith("Item.") && depth < 3) {
    const worldItem = game.items.get(source.slice(5));
    if (worldItem && worldItem !== item && worldItem.type === item.type) {
      const found = resolveSource(worldItem, maps, depth + 1);
      if (found?.via === "link") return found;
    }
  }
  const importId = item.flags?.[SYSTEM]?.ffgimportid;
  if (importId) {
    const doc = maps.byImport.get(item.type)?.get(importId);
    if (sameKind(doc)) return { doc, via: "link" };
  }
  if (depth === 0) {
    const named = maps.byName.get(`${item.type}|${item.name}`);
    if (named?.length === 1 && sameKind(named[0])) return { doc: named[0], via: "name" };
  }
  return null;
}

/** Per-entry cache of the compendium side of the comparison. */
function sourceInfo(doc, cache) {
  let info = cache.get(doc.uuid);
  if (!info) {
    const data = doc.toObject();
    info = { doc, data, fields: describe(doc.type, data), history: readHistory(doc) };
    cache.set(doc.uuid, info);
  }
  return info;
}

/**
 * Compare a copy with its compendium entry.
 * `lost` names the working modifiers a customized field would lose to the compendium's version, `doubled` those an
 * out-of-date field would add a second time, and `another` marks an entry that has become a different one.
 * @returns {{fields: Array<{id, group, status: "outdated"|"custom", forced?: boolean, replacedText?: boolean, lost?: string[],
 *              doubled?: string[], another?: boolean}>,
 *            boxChanges: Array<{box, from, to, learned}>}}
 */
function compare(copyData, info) {
  const type = info.doc.type;
  const copy = describe(type, copyData);
  const statuses = new Map();
  for (const [id, current] of info.fields.entries()) {
    const mine = copy.get(id);
    if (!mine || mine.norm === current.norm) continue;
    if (current.desc.kind === "speciesChoices" && !sameChoices(rawValue(current.desc, type, copyData), rawValue(current.desc, type, info.data))) continue;
    const outdated = (info.history[id] ?? []).includes(hashString(mine.norm));
    const entry = { id, group: current.desc.group, status: outdated ? "outdated" : "custom", internal: current.desc.internal };
    if (!outdated) {
      const lost = lostModifiers(current.desc, type, copyData, info.data);
      if (lost.length) entry.lost = lost;
    }
    if (current.desc.with) entry.with = current.desc.with;
    if (current.desc.box) {
      entry.box = current.desc.box;
      entry.part = current.desc.part;
      entry.boxName = info.data.system?.[BOXES[type].field]?.[current.desc.box]?.name ?? current.desc.box;
    }
    statuses.set(id, entry);
  }

  // A weapon copied before weapons had a damage characteristic ticks "adds Brawn" and leaves the
  // characteristic blank, and blank adds nothing: that is the old way of saying Brawn, not a choice.
  // Many NPC melee weapons are like this, and their old double +damage modifier was all that made up
  // for the missing Brawn, so taking one fix without the other would leave them hitting for the bonus
  // alone. Count it as out of date, so approving the row gives them Brawn + the bonus. Not when the
  // modifiers were edited by hand (EMF Captain's Vibro-ax: 3 + a +5 of the GM's own): that damage was
  // set deliberately, and Brawn on top of it would inflate it.
  const legacyBrawn = statuses.get("characteristic");
  if (legacyBrawn?.status === "custom"
    && statuses.get("modifiers")?.status !== "custom"
    && !copyData.system?.characteristic?.value
    && copyData.system?.skill?.useBrawn === true
    && info.data.system?.characteristic?.value === "Brawn") {
    legacyBrawn.status = "outdated";
  }

  // Review Updates before 6.0.24 added an attachment's new modifiers beside the old rows (a Strength Enhancing System
  // with Brawn +1 twice): the list reads as up to date, and is not
  if (!statuses.has("modifiers") && copy.has("modifiers") && info.fields.has("modifiers")) {
    const own = Object.fromEntries(Object.entries(copyData.system?.attributes ?? {}).filter(([key, attr]) => isLiveModifier(key, attr)));
    if (leftoverKeys(copyData.system?.attributes, own).length) statuses.set("modifiers", { id: "modifiers", group: "modifiers", status: "outdated" });
  }

  for (const [taken, kept] of [["modifiers", "qualities"], ["qualities", "modifiers"]]) {
    if (statuses.get(taken)?.status !== "outdated" || statuses.get(kept)?.status !== "custom") continue;
    const doubled = doubledModifiers(taken, type, copyData, info.data);
    if (doubled.length) statuses.get(taken).doubled = doubled;
  }

  // Nothing but a name and a text, and both are new: another entry took this one's place. Two backgrounds with one
  // OggDude key shared an entry (importers/backgrounds.js), so "A Higher Calling" came to be "The High and Mighty".
  if (NAME_AND_TEXT.has(type) && ["name", "description"].every((id) => statuses.get(id)?.status === "outdated")) {
    for (const id of ["name", "description"]) statuses.get(id).another = true;
  }

  // A box that now holds a different talent or upgrade takes the new one's wording and modifiers whole:
  // custom text or modifiers there describe something the box no longer holds.
  const boxChanges = [];
  const boxes = BOXES[type];
  if (boxes) {
    for (const [id, entry] of statuses.entries()) {
      if (!entry.internal || entry.status !== "outdated") continue;
      const box = id.slice(0, -".name".length);
      const wording = statuses.get(`${box}.wording`);
      if (wording) {
        if (wording.status === "custom") wording.replacedText = true;
        wording.status = "outdated";
        wording.forced = true;
      }
      const mods = statuses.get(`${box}.modifiers`);
      if (mods) {
        mods.status = "outdated";
        mods.forced = true;
      }
      const copyBox = copyData.system?.[boxes.field]?.[box];
      const newBox = info.data.system?.[boxes.field]?.[box];
      // The same talent under a new name (its link is unchanged) is a rename, not a different talent.
      const renamed = Boolean(copyBox?.itemId) && copyBox.itemId === newBox?.itemId;
      boxChanges.push({ box, from: copyBox?.name ?? "", to: newBox?.name ?? "", learned: TalentTree._bool(copyBox?.islearned), renamed });
    }
  }
  const fields = [...statuses.values()].filter((entry) => !entry.internal);
  return { fields, boxChanges };
}

/* -------------------------------------------- */
/*  Replaced and new entries                    */
/* -------------------------------------------- */

/** Types a data set replaces with a new entry instead of updating. */
const REPLACEABLE = ["specialization", "signatureability", "forcepower"];
/** Types whose new entries are copied to the Items directory unless told otherwise, where it holds the rest. */
const SUGGESTED = ["talent", ...REPLACEABLE];

const REVISION = /\((?:re)?spec[^)]*\).*$/i;
/** "Advisor", "Advisor (Respec)" and "Advisor (reSpecialized) 1.2" are versions of one thing. */
const versionKey = (name) => String(name ?? "").replace(REVISION, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The Items directory's copy of a compendium entry, if it has one. */
function worldCopyOf(doc) {
  const importId = doc.flags?.[SYSTEM]?.ffgimportid;
  return game.items.find((item) => item.type === doc.type
    && (item._stats?.compendiumSource === doc.uuid || item.name === doc.name || (importId && item.flags?.[SYSTEM]?.ffgimportid === importId))) ?? null;
}

/** The ids of the specializations and signature abilities the imported careers offer. */
function careerLists(maps) {
  const careers = maps.docs.filter((doc) => doc.type === "career");
  return careers.map((career) => new Set(["specializations", "signatureabilities"]
    .flatMap((list) => Object.values(career.system?.[list] ?? {}))
    .map((link) => link?.source?.split(".").pop() ?? link?.id)
    .filter(Boolean)));
}

/**
 * Whether compendium entry `next` replaces `old` (same type and version key). For what careers offer, they
 * decide: a data set that replaces a specialization points its career at the new one. Where they say nothing
 * (Force powers, universal specializations), the one marked as a revision replaces the one that is not.
 */
function replaces(next, old, listed) {
  if (listed.has(old.id)) return false;
  return listed.has(next.id) || (REVISION.test(next.name) && !REVISION.test(old.name));
}

/**
 * Whether `next` looks like the revision of `old` while the careers still offer the old one only: the new
 * specializations were imported without the careers that list them.
 */
function awaitsCareers(next, old, listed) {
  return listed.has(old.id) && !listed.has(next.id) && REVISION.test(next.name) && !REVISION.test(old.name);
}

/**
 * Items directory copies of entries the data set has replaced with a new entry.
 * @returns {Array<{uuid, name, img, type, byUuid, byName, byInWorld, awaitsCareers, folder, differs, holders}>}
 *   `awaitsCareers`: not to be swapped yet, the careers still offer the old one; `differs`:
 *   the fields this copy holds otherwise than the old entry, which the new copy will not have; `holders`: the actors whose sheets have the old one
 */
function findReplaced(maps, cache, library) {
  const out = [];
  for (const item of game.items) {
    if (!REPLACEABLE.includes(item.type)) continue;
    const versions = library.versions.get(`${item.type}|${versionKey(item.name)}`);
    if (!versions) continue;
    const source = resolveSource(item, maps);
    let next = null;
    let early = false;
    if (source) {
      if (source.via !== "link") continue;
      next = versions.find((doc) => doc !== source.doc && replaces(doc, source.doc, library.listed));
      if (!next) {
        next = versions.find((doc) => awaitsCareers(doc, source.doc, library.listed));
        early = Boolean(next);
      }
    } else if (item.flags?.[SYSTEM]?.ffgimportid || item._stats?.compendiumSource?.startsWith("Compendium.world.oggdude")) {
      // a copy of an import whose entry is gone: deleted from the compendium by hand
      next = versions.find((doc) => replaces(doc, item, library.listed));
    }
    if (!next) continue;
    out.push({
      uuid: item.uuid,
      name: item.name,
      img: item.img,
      type: item.type,
      byUuid: next.uuid,
      byName: next.name,
      byInWorld: Boolean(worldCopyOf(next)),
      awaitsCareers: early,
      folder: folderPath(item.folder),
      differs: source ? compare(item.toObject(), sourceInfo(source.doc, cache)).fields.filter((entry) => entry.status === "custom") : [],
      holders: game.actors.filter((actor) => actor.items.some((held) => held.type === item.type && held.name === item.name)).map((actor) => actor.name),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** "Character Creation / Talents" */
export function folderPath(folder) {
  const names = [];
  for (let node = folder; node; node = node.folder) names.unshift(node.name);
  return names.join(" / ");
}

/** Where the Items directory keeps its copies of the imported entries, compendium by compendium. */
class Library {
  constructor(maps) {
    this.maps = maps;
    this.careers = careerLists(maps);
    this.listed = new Set(this.careers.flatMap((ids) => [...ids]));
    /** compendium id -> its Items directory copies, as {sourceId, folder, ownership} */
    this.copies = new Map();
    /** the versions of each entry a data set may replace, by type and version key */
    this.versions = Map.groupBy(maps.docs.filter((doc) => REPLACEABLE.includes(doc.type)), (doc) => `${doc.type}|${versionKey(doc.name)}`);
  }

  add(item, source) {
    const pack = source.doc.pack;
    if (!this.copies.has(pack)) this.copies.set(pack, []);
    this.copies.get(pack).push({ sourceId: source.doc.id, folder: item.folder?.id ?? null, ownership: item.ownership });
  }

  /**
   * The folder more than half of `copies` are in, and what everybody may do with most of them there.
   * @returns {{folder: string, path: string, ownership: object}|null}
   */
  static commonHome(copies) {
    const [folder, inside] = [...Map.groupBy(copies, (copy) => copy.folder)].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
    if (!folder || inside.length * 2 <= copies.length) return null;
    const [level] = [...Map.groupBy(inside, (copy) => copy.ownership?.default ?? 0)].sort((a, b) => b[1].length - a[1].length)[0];
    return { folder, path: folderPath(game.folders.get(folder)), ownership: { default: level } };
  }

  /** Where a new copy of an entry goes. Signature abilities may be kept in one folder per career. */
  home(doc) {
    const copies = this.copies.get(doc.pack) ?? [];
    if (doc.type === "signatureability") {
      const career = this.careers.find((ids) => ids.has(doc.id));
      const home = career && Library.commonHome(copies.filter((copy) => career.has(copy.sourceId)));
      if (home) return home;
    }
    return Library.commonHome(copies);
  }

  /** Whether no imported career offers this specialization or signature ability. */
  unlisted(doc) {
    return doc.type !== "forcepower" && REPLACEABLE.includes(doc.type) && !doc.system?.universal && this.listed.size > 0 && !this.listed.has(doc.id);
  }

  /** Whether an added entry belongs in the Items directory: it holds most of that compendium, but not this. */
  suggests(doc) {
    if (!SUGGESTED.includes(doc.type) || worldCopyOf(doc)) return false;
    const earlier = this.maps.docs.filter((other) => other.pack === doc.pack && !other.flags?.[SYSTEM]?.[ADDED_FLAG]).length;
    const copied = new Set((this.copies.get(doc.pack) ?? []).map((copy) => copy.sourceId)).size;
    if (!copied || !earlier || copied * 2 < earlier) return false;
    if (!REPLACEABLE.includes(doc.type)) return true;
    if (RENAMED_REPLACEMENTS.includes(doc.flags?.[SYSTEM]?.ffgimportid)) return false;
    const versions = this.versions.get(`${doc.type}|${versionKey(doc.name)}`) ?? [];
    if (versions.some((other) => other !== doc && replaces(other, doc, this.listed))) return false;
    return !this.unlisted(doc);
  }
}

/** Every item the review looks at: World Items, then each actor's. */
function* copyCandidates() {
  for (const item of game.items) {
    if (COPY_TYPES.includes(item.type)) yield item;
  }
  for (const actor of game.actors) {
    for (const item of actor.items) {
      if (COPY_TYPES.includes(item.type)) yield item;
    }
  }
}

/**
 * Find every copy that differs from its compendium entry.
 * @param {object} [options]
 * @param {Function} [options.onProgress] - called with `{stage, done, total, label}`
 * @returns {Promise<{rows: object[], added: object[], replaced: object[], stats: object}>}
 *   replaced: see findReplaced; rows: `{uuid, itemId, actorId, name, type, img, groupKey, groupLabel, groupOrder, sourceUuid, via,
 *   outdated: [...], custom: [...], boxChanges: [...], rename}`; added: the last import's new entries.
 */
export async function scanCopies({ onProgress } = {}) {
  refreshQualityMode();
  const candidates = [...copyCandidates()];
  const types = new Set(candidates.map((item) => item.type));
  if (REPLACEABLE.some((type) => types.has(type))) types.add("career");
  const maps = await loadSources(types, onProgress);
  const cache = new Map();
  const rows = [];
  const stats = { copies: 0, upToDate: 0, unlinked: 0 };
  const library = new Library(maps);
  const replaced = findReplaced(maps, cache, library);
  const replacedUuids = new Set(replaced.map((row) => row.uuid));

  let done = 0;
  for (const item of candidates) {
    if (done % 250 === 0) {
      onProgress?.({ stage: "copies", done, total: candidates.length });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    done += 1;
    const source = resolveSource(item, maps);
    if (source && !item.parent) library.add(item, source);
    if (replacedUuids.has(item.uuid)) continue;
    if (!source) {
      stats.unlinked += 1;
      continue;
    }
    stats.copies += 1;
    const info = sourceInfo(source.doc, cache);
    const { fields, boxChanges } = compare(item.toObject(), info);
    const outdated = fields.filter((entry) => entry.status === "outdated");
    const custom = fields.filter((entry) => entry.status === "custom");
    if (!fields.length) {
      stats.upToDate += 1;
      continue;
    }
    // A copy matched only by name, with nothing recorded as out of date, is most likely not a copy.
    if (!outdated.length && source.via === "name") continue;
    const actor = item.parent;
    rows.push({
      uuid: item.uuid,
      itemId: item.id,
      actorId: actor?.id ?? null,
      name: item.name,
      type: item.type,
      img: item.img,
      groupKey: actor ? `actor:${actor.id}` : "world",
      groupLabel: actor ? actor.name : null,
      groupType: actor ? actor.type : "world",
      groupOrder: actor ? 1 + Math.max(0, ACTOR_ORDER.indexOf(actor.type)) : 0,
      sourceUuid: source.doc.uuid,
      sourceName: source.doc.name,
      via: source.via,
      outdated,
      custom,
      boxChanges: boxChanges.filter((change) => outdated.some((entry) => entry.id === `${change.box}.wording`)),
      rename: outdated.some((entry) => entry.id === "name") ? source.doc.name : null,
    });
  }

  // The last import's new entries (flagged with its run id as they were created), and the ones an earlier
  // import added that belong in the Items directory and are still not there.
  const run = lastImportRun();
  const added = new Map();
  const arriving = new Set(replaced.map((row) => row.byUuid));
  for (const doc of maps.docs) {
    const flag = doc.flags?.[SYSTEM]?.[ADDED_FLAG];
    if (!flag || arriving.has(doc.uuid)) continue;
    const suggested = library.suggests(doc);
    if (flag === run?.id || suggested) added.set(doc.uuid, addedRow(doc, { suggested, unlisted: library.unlisted(doc), home: library.home(doc) }));
  }
  if (run?.id) {
    // Entries of types no copy has were not read above; their indexes are enough.
    for (const pack of game.packs.filter((p) => isImportPack(p) && p.documentName === "Item")) {
      const index = await pack.getIndex({ fields: ["type", `flags.${SYSTEM}.${ADDED_FLAG}`, `flags.${SYSTEM}.ffgimportid`] });
      for (const entry of index) {
        if (foundry.utils.getProperty(entry, `flags.${SYSTEM}.${ADDED_FLAG}`) !== run.id) continue;
        const uuid = pack.getUuid(entry._id);
        if (added.has(uuid) || arriving.has(uuid)) continue;
        added.set(uuid, addedRow({ ...entry, uuid, pack: pack.collection, id: entry._id }));
      }
    }
  }

  onProgress?.({ stage: "done", done: candidates.length, total: candidates.length });
  return { rows, added: [...added.values()], replaced, stats };
}

/** @param {object} [options] - `suggested`: copy it unless told otherwise; `unlisted`: no career offers it; `home`: where a copy goes */
function addedRow(doc, { suggested = false, unlisted = false, home = null } = {}) {
  const pack = game.packs.get(doc.pack);
  const inWorld = game.items.some((item) => item.type === doc.type && item.name === doc.name);
  return {
    uuid: doc.uuid,
    id: doc.id ?? doc._id,
    name: doc.name,
    type: doc.type,
    img: doc.img,
    pack: doc.pack,
    packLabel: pack?.metadata?.label ?? doc.pack,
    importId: doc.flags?.[SYSTEM]?.ffgimportid ?? foundry.utils.getProperty(doc, `flags.${SYSTEM}.ffgimportid`) ?? null,
    inWorld,
    suggested,
    unlisted,
    home,
  };
}

/* -------------------------------------------- */
/*  Applying                                    */
/* -------------------------------------------- */

/**
 * Remember that the GM keeps these added entries in the compendium only, so later reviews stop suggesting
 * them.
 * @param {Array<{uuid: string}>} entries
 */
export async function declineAdded(entries) {
  for (const entry of entries) {
    const doc = await fromUuid(entry.uuid);
    if (doc) await doc.update({ [`flags.${SYSTEM}.${ADDED_FLAG}`]: null }, { ffgImport: true, render: false });
  }
}

/** The data a compendium entry's new Items directory copy is created from. */
function worldCopyData(doc, { folder = null, ownership = null } = {}) {
  const data = game.items.fromCompendium(doc);
  data.folder = folder;
  if (ownership) data.ownership = foundry.utils.deepClone(ownership);
  return data;
}

/**
 * Swap Items directory copies of replaced entries for copies of what replaced them. The new copy takes the
 * old one's folder, permissions, place in the folder and custom image; the old one is deleted only once the
 * new one is there with its modifiers working. Where the replacement is already in the Items directory, the
 * old copy is just deleted.
 * @param {Array<{uuid: string, name: string, byUuid: string}>} entries
 * @returns {Promise<{replaced: number, failed: Array<{uuid, name, reason}>}>}
 */
export async function replaceCopies(entries) {
  const failed = [];
  let replaced = 0;
  for (const entry of entries) {
    try {
      const old = await fromUuid(entry.uuid);
      const source = await fromUuid(entry.byUuid);
      if (!old || old.pack || old.parent || !source) throw new Error("missing");
      if (!worldCopyOf(source)) {
        const data = worldCopyData(source, { folder: old.folder?.id ?? null, ownership: old.toObject().ownership });
        data.sort = old.sort;
        if (isDefaultImage(data.img) && !isDefaultImage(old.img)) data.img = old.img;
        const [created] = await CONFIG.Item.documentClass.createDocuments([data]);
        if (!created) throw new Error("the new copy was not created");
        await ItemHelpers.createMissingModifierEffects(created);
        const noEffect = missingEffects(created);
        if (noEffect.length) {
          await created.delete();
          throw new Error(`modifiers without an effect: ${noEffect.join(", ")}`);
        }
      }
      await old.delete();
      replaced += 1;
    } catch (err) {
      CONFIG.logger?.error?.(`Import review: could not replace ${entry.name}`, err);
      failed.push({ uuid: entry.uuid, name: entry.name, reason: err.message ?? String(err) });
    }
  }
  return { replaced, failed };
}

/** Get (creating as needed) the nested object at `keys` inside an update being built by hand. */
function branch(update, keys) {
  let node = update;
  for (const key of keys) {
    node[key] ??= {};
    node = node[key];
  }
  return node;
}

/**
 * Write a modifier list into an update: the new entries, and every old "attr*" key marked deleted, along with the rows
 * of older imports the new entries take the place of.
 * Built by hand, never through mergeObject: V14's mergeObject drops deletions (see update-operators.js).
 * A key kept with a different modifier (a copy whose modifier was edited by hand, set back to the
 * compendium's) goes in `rewrittenKeys`: its effect still applies the old one and has to be rebuilt.
 */
function writeModifiers(parent, oldAttrs, newAttrs, removedKeys, rewrittenKeys) {
  const next = {};
  for (const [key, attr] of Object.entries(newAttrs ?? {})) {
    if (!isLiveModifier(key, attr)) continue;
    next[key] = foundry.utils.deepClone(attr);
    const old = oldAttrs?.[key];
    if (old && stable(modifierList({ [key]: old })) !== stable(modifierList({ [key]: attr }))) rewrittenKeys.add(key);
  }
  for (const [key, attr] of Object.entries(oldAttrs ?? {})) {
    if (!isLiveModifier(key, attr) || key in next) continue;
    markDeleted(next, key);
    removedKeys.add(key);
  }
  for (const key of leftoverKeys(oldAttrs, newAttrs)) {
    if (key in next) continue;
    markDeleted(next, key);
    removedKeys.add(key);
  }
  parent.attributes = next;
}

/** The pack a talent id belongs to, for a box that records one. */
function talentPackOf(itemId) {
  for (const pack of game.packs) {
    if (pack.documentName === "Item" && pack.index?.has(itemId)) return pack.collection;
  }
  return null;
}

/** The "attr*" modifiers of a quality (an embedded itemmodifier). */
function qualityAttrs(quality) {
  return Object.entries(quality?.system?.attributes ?? {}).filter(([key, attr]) => key.startsWith("attr") && attr && typeof attr === "object");
}

/**
 * What replacing a copy's qualities means for the effects that apply them. A quality added through the
 * item sheet brings effects named after its modifier keys, and the data set's version of the same
 * quality has other keys: such an effect is renamed to the new key, an effect of a quality that is gone
 * is deleted, and a new quality takes the compendium entry's effect where it has one (a fresh copy
 * would get exactly that).
 */
function qualityEffectPlan(oldQualities, newQualities) {
  const plan = { renames: [], deletes: [], creates: [] };
  const incoming = (newQualities ?? []).flatMap((quality) => qualityAttrs(quality)
    .map(([key, attr]) => ({ key, sig: `${quality?.name}|${attr.modtype}|${attr.mod}`, claimed: false })));
  for (const quality of oldQualities ?? []) {
    for (const [key, attr] of qualityAttrs(quality)) {
      const match = incoming.find((entry) => !entry.claimed && entry.sig === `${quality?.name}|${attr.modtype}|${attr.mod}`);
      if (match) {
        match.claimed = true;
        if (match.key !== key) plan.renames.push({ from: key, to: match.key });
      } else {
        plan.deletes.push(key);
      }
    }
  }
  for (const entry of incoming) {
    if (!entry.claimed) plan.creates.push(entry.key);
  }
  return plan;
}

/**
 * The update that gives a copy the compendium's version of some fields.
 * @returns {{update: object, removedKeys: Set<string>, rewrittenKeys: Set<string>, qualityPlan: ?object, granted: Array<{from: object, to: object}>}}
 */
function buildUpdate(item, info, fieldIds) {
  const type = item.type;
  const copy = item.toObject();
  const fresh = info.data;
  const update = { _id: item.id };
  const removedKeys = new Set();
  const rewrittenKeys = new Set();
  let qualityPlan = null;
  const granted = [];
  const boxes = BOXES[type];
  for (const id of fieldIds) {
    const desc = info.fields.get(id)?.desc;
    if (!desc) continue;
    if (desc.box) {
      const newBox = fresh.system?.[boxes.field]?.[desc.box];
      const oldBox = copy.system?.[boxes.field]?.[desc.box];
      if (!newBox || !oldBox) continue;
      const target = branch(update, ["system", boxes.field, desc.box]);
      if (desc.part === "wording") {
        for (const key of boxes.wording) {
          if (newBox[key] !== undefined) target[key] = foundry.utils.deepClone(newBox[key]);
          else if (key === "description") target[key] = "";
        }
        // A box now holding a different talent links to that talent.
        if (type === "specialization" && newBox.name !== oldBox.name && newBox.itemId) {
          target.itemId = newBox.itemId;
          if (oldBox.pack) target.pack = talentPackOf(newBox.itemId) ?? oldBox.pack;
        }
      } else if (desc.part === "layout") {
        const linkKeys = new Set([...Object.keys(newBox), ...Object.keys(oldBox)].filter((key) => key.startsWith("links-")));
        for (const key of linkKeys) target[key] = TalentTree._bool(newBox[key]);
        // a specialization or signature ability box's cost comes from its row, not from what is stored
        for (const key of type === "forcepower" ? ["cost", "size", "visible"] : ["size", "visible"]) {
          if (newBox[key] !== undefined) target[key] = newBox[key];
        }
      } else if (desc.part === "mods") {
        writeModifiers(target, oldBox.attributes, newBox.attributes, removedKeys, rewrittenKeys);
      }
    } else if (desc.scope) {
      writeModifiers(branch(update, ["system"]), copy.system?.attributes, fresh.system?.attributes, removedKeys, rewrittenKeys);
    } else if (desc.path === "name") {
      update.name = fresh.name;
    } else if (desc.kind === "abilities") {
      const entries = (data) => Object.entries(data.system?.abilities ?? {}).filter(([, ability]) => ability?.name);
      const { pairs, gone, added } = pairAbilities(entries(copy), entries(fresh));
      const target = branch(update, ["system", "abilities"]);
      // under the copy's own key, with whatever modifiers it was given there
      for (const { mine: [key, ability], theirs: [, other] } of pairs) {
        target[key] = { name: other.name, system: { description: abilityText(other) } };
        granted.push({ from: ability, to: other });
      }
      for (const [key, ability] of added) target[key] = foundry.utils.deepClone(ability);
      for (const [key] of gone) markDeleted(target, key);
    } else if (desc.kind === "speciesChoices") {
      const flags = copy.flags[SYSTEM];
      const { choices, taken, abilities } = rewordChoices(flags.speciesChoices, fresh.flags[SYSTEM].speciesChoices, flags.speciesPicks);
      const target = branch(update, ["flags", SYSTEM]);
      target.speciesChoices = choices;
      if (Object.keys(taken).length) target.speciesPicks = taken;
      granted.push(...abilities);
    } else {
      let value = foundry.utils.deepClone(foundry.utils.getProperty(fresh, desc.path));
      const stored = foundry.utils.getProperty(copy, desc.path);
      if (desc.kind === "qualities") {
        // the copy keeps its named qualities when the compendium cannot vouch for them (namedQualities)
        if (!namedQualities) {
          value = [...foundry.utils.deepClone((stored ?? []).filter((q) => !isUniqueQuality(q))), ...(value ?? []).filter(isUniqueQuality)];
        }
        qualityPlan = qualityEffectPlan(copy.system?.itemmodifier, value);
      }
      // An object field (career skills, uplinks) is replaced, not merged into.
      if (value && typeof value === "object" && !Array.isArray(value)) markRemovedKeys(stored, value);
      const keys = desc.path.split(".");
      const last = keys.pop();
      branch(update, keys)[last] = value;
    }
  }
  return { update, removedKeys, rewrittenKeys, qualityPlan, granted };
}

/**
 * A species' abilities became ability items as it landed on the character: give those the new wording too, but a name or
 * a text changed on the sheet is kept.
 */
async function syncGrantedAbilities(species, granted) {
  const updates = new Map();
  for (const { from, to } of granted) {
    const items = species.actor.items.filter((item) => item.type === "ability" && item.name === from.name
      && [species.id, true].includes(item.flags?.[SYSTEM]?.fromSpecies));
    for (const item of items) {
      const update = { _id: item.id };
      if (to.name !== from.name) update.name = to.name;
      const text = NORM.text(item._source.system?.description);
      if (text === NORM.text(abilityText(from)) && text !== NORM.text(abilityText(to))) update["system.description"] = abilityText(to);
      if (Object.keys(update).length > 1) updates.set(item.id, update);
    }
  }
  if (updates.size) await species.actor.updateEmbeddedDocuments("Item", [...updates.values()], { ffgCopySync: true });
}

/**
 * Rebuild a copy's modifier effects after its modifier lists or qualities were replaced, with the
 * system's own code.
 * @param {Item} item - the copy, already updated
 * @param {Set<string>} removedKeys - modifier keys the update removed
 * @param {?object} qualityPlan - from qualityEffectPlan, when the qualities were replaced
 * @param {Item} source - the compendium entry
 * @param {Set<string>} [rewrittenKeys] - modifier keys the update kept but changed
 */
async function syncEffects(item, removedKeys, qualityPlan, source, rewrittenKeys = new Set()) {
  // reconcileAttributeEffects never rewrites an effect that has changes: empty the ones whose modifier
  // changed under the same key, and it rebuilds them from the new modifier (keeping their on/off state).
  const emptied = item.effects
    .filter((effect) => rewrittenKeys.has(effect.name) && (effect._source.system?.changes ?? []).length)
    .map((effect) => ({ _id: effect.id, changes: [] }));
  if (emptied.length) await item.updateEmbeddedDocuments("ActiveEffect", emptied);

  const used = new Set(ModifierHelpers.attributeScopes(item).flatMap((scope) => Object.keys(scope.attrs ?? {})));
  for (const quality of item.system?.itemmodifier ?? []) {
    for (const [key] of qualityAttrs(quality)) used.add(key);
  }
  for (const attachment of item.system?.itemattachment ?? []) {
    for (const key of Object.keys(attachment?.system?.attributes ?? {})) used.add(key);
    for (const quality of attachment?.system?.itemmodifier ?? []) {
      for (const [key] of qualityAttrs(quality)) used.add(key);
    }
  }
  const stale = new Set(item.effects.filter((effect) => removedKeys.has(effect.name) && !used.has(effect.name)).map((effect) => effect.id));
  if (qualityPlan) {
    for (const { from, to } of qualityPlan.renames) {
      const effect = item.effects.find((e) => e.name === from);
      if (effect && !item.effects.some((e) => e.name === to)) await effect.update({ name: to });
    }
    for (const key of qualityPlan.deletes) {
      if (used.has(key)) continue;
      for (const effect of item.effects.filter((e) => e.name === key)) stale.add(effect.id);
    }
    const toCreate = [];
    for (const key of qualityPlan.creates) {
      if (item.effects.some((e) => e.name === key)) continue;
      const model = source?.effects?.find((e) => e.name === key);
      const changes = foundry.utils.deepClone(model?._source.system?.changes ?? []);
      if (changes.length) toCreate.push({ name: key, img: item.img, changes, disabled: false });
    }
    if (toCreate.length) await item.createEmbeddedDocuments("ActiveEffect", toCreate);
  }
  if (stale.size) await item.deleteEmbeddedDocuments("ActiveEffect", [...stale]);
  await ModifierHelpers.reconcileAttributeEffects(item);
  // the compendium's own copy has no effects for its qualities to take over
  await ItemHelpers.createMissingModifierEffects(item);
  if (item.isEmbedded && ["weapon", "armour", "gear"].includes(item.type) && typeof item._syncEquipEffects === "function") {
    // equip gating, and (through syncAEStatus) quality effects scaled by rank
    await item._syncEquipEffects();
  } else if (BOXES[item.type] || ["weapon", "armour"].includes(item.type)) {
    await ItemHelpers.syncAEStatus(item, item.getEmbeddedCollection("ActiveEffect"));
  }
}

/** Modifier keys of an item that should have an effect but have none. */
function missingEffects(item) {
  const missing = [];
  for (const scope of ModifierHelpers.attributeScopes(item)) {
    for (const [key, attr] of Object.entries(scope.attrs ?? {})) {
      if (!key.startsWith("attr") || typeof attr?.mod !== "string" || !attr?.modtype) continue;
      let applies = false;
      try {
        applies = (ModifierHelpers.explodeMod(attr.modtype, attr.mod, item.type) ?? [])
          .some((mod) => ModifierHelpers.getModKeyPath(mod.modType, mod.mod));
      } catch (err) {
        applies = false;
      }
      if (applies && !item.effects.some((effect) => effect.name === key)) missing.push(key);
    }
  }
  return [...new Set(missing)];
}

/**
 * Apply chosen updates.
 * @param {Array<{uuid: string, sourceUuid: string, fieldIds: string[]}>} requests
 * @param {object} [options]
 * @param {Function} [options.onProgress] - called with `{done, total}`
 * @returns {Promise<{updated: number, failed: Array<{uuid, name, reason}>}>}
 */
export async function applyCopyUpdates(requests, { onProgress } = {}) {
  refreshQualityMode();
  const cache = new Map();
  const failed = [];
  let updated = 0;

  // One batched write per actor, then one for the Items directory.
  const groups = new Map();
  for (const request of requests) {
    const item = await fromUuid(request.uuid);
    const source = await fromUuid(request.sourceUuid);
    if (!item || !source) {
      failed.push({ uuid: request.uuid, name: request.name ?? request.uuid, reason: "missing" });
      continue;
    }
    const key = item.parent ? item.parent.uuid : "world";
    if (!groups.has(key)) groups.set(key, { actor: item.parent ?? null, jobs: [] });
    groups.get(key).jobs.push({ item, info: sourceInfo(source, cache), fieldIds: request.fieldIds, request });
  }

  const total = requests.length;
  let done = failed.length;
  for (const { actor, jobs } of groups.values()) {
    const built = jobs.map((job) => ({ ...job, ...buildUpdate(job.item, job.info, job.fieldIds) }));
    try {
      const updates = built.map((job) => job.update);
      if (actor) await actor.updateEmbeddedDocuments("Item", updates, { ffgCopySync: true });
      else await CONFIG.Item.documentClass.updateDocuments(updates, { ffgCopySync: true });
    } catch (err) {
      CONFIG.logger?.error?.("Import review: an update failed", err);
      for (const job of built) failed.push({ uuid: job.item.uuid, name: job.item.name, reason: err.message ?? String(err), request: job.request });
      done += built.length;
      onProgress?.({ done, total });
      continue;
    }
    let anyTree = false;
    for (const job of built) {
      const item = actor ? actor.items.get(job.item.id) : game.items.get(job.item.id);
      try {
        if (!item) throw new Error("gone after the update");
        await syncEffects(item, job.removedKeys, job.qualityPlan, job.info.doc, job.rewrittenKeys);
        if (actor && job.granted.length) await syncGrantedAbilities(item, job.granted);
        if (item.type === "specialization") anyTree = true;
        // Verify: every field asked for now matches the compendium, and no modifier lacks its effect.
        const after = compare(item.toObject(), job.info);
        const still = after.fields.filter((entry) => job.fieldIds.includes(entry.id)).map((entry) => entry.id);
        const noEffect = missingEffects(item);
        if (still.length || noEffect.length) {
          const reasons = [];
          if (still.length) reasons.push(`still differs: ${still.join(", ")}`);
          if (noEffect.length) reasons.push(`modifiers without an effect: ${noEffect.join(", ")}`);
          failed.push({ uuid: item.uuid, name: item.name, reason: reasons.join("; "), request: job.request });
        } else {
          updated += 1;
        }
      } catch (err) {
        CONFIG.logger?.error?.(`Import review: could not finish ${job.item.name}`, err);
        failed.push({ uuid: job.item.uuid, name: job.item.name, reason: err.message ?? String(err), request: job.request });
      }
      done += 1;
      if (done % 10 === 0) onProgress?.({ done, total });
    }
    // Which copy of an unranked talent learned in several trees applies is decided per actor.
    if (actor && anyTree) {
      try {
        await ItemHelpers.syncActorTreeAEs(actor);
      } catch (err) {
        CONFIG.logger?.warn?.(`Import review: syncActorTreeAEs failed for ${actor.name}`, err);
      }
    }
  }
  onProgress?.({ done: total, total });
  return { updated, failed };
}

/**
 * Delete entries an import added back from their compendiums, and remember them so later imports skip them.
 * @param {Array<{uuid: string}>} entries
 * @returns {Promise<number>} how many were deleted
 */
export async function deleteAddedEntries(entries) {
  const byPack = new Map();
  for (const entry of entries) {
    const pack = game.packs.get(entry.pack ?? foundry.utils.parseUuid(entry.uuid)?.collection?.collection);
    if (!pack || !isImportPack(pack)) continue;
    if (!byPack.has(pack)) byPack.set(pack, []);
    byPack.get(pack).push(entry);
  }
  let deleted = 0;
  for (const [pack, list] of byPack.entries()) {
    for (const entry of list) {
      if (entry.importId) rememberDeleted(pack.collection, entry.importId, entry.name);
    }
    const ids = list.map((entry) => {
      const parsed = foundry.utils.parseUuid(entry.uuid);
      return entry.id ?? parsed?.documentId ?? parsed?.id;
    }).filter(Boolean);
    await pack.documentClass.deleteDocuments(ids, { pack: pack.collection });
    deleted += ids.length;
  }
  return deleted;
}

/**
 * Copy new compendium entries into the Items directory: into the folder the compendium's other copies are
 * kept in, with their permissions (`home`), or else into a folder named after today.
 * @param {Array<{uuid: string, home: ?{folder: string, ownership: object}}>} entries
 * @param {string} folderName
 * @returns {Promise<number>} how many were copied
 */
export async function copyAddedToWorld(entries, folderName) {
  if (!entries.length) return 0;
  let fallback = null;
  const fallbackFolder = async () => {
    fallback ??= game.folders.find((f) => f.type === "Item" && f.name === folderName && !f.folder)
      ?? await Folder.create({ name: folderName, type: "Item" });
    return fallback.id;
  };
  const data = [];
  for (const entry of entries) {
    const doc = await fromUuid(entry.uuid);
    if (!doc) continue;
    const home = game.folders.has(entry.home?.folder) ? entry.home : null;
    data.push(worldCopyData(doc, { folder: home?.folder ?? await fallbackFolder(), ownership: home?.ownership }));
  }
  if (data.length) await CONFIG.Item.documentClass.createDocuments(data);
  return data.length;
}
