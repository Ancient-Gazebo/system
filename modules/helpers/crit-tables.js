/**
 * One-click setup for the Critical Injury / Critical Damage roll tables that
 * the Apply Crit chat button (helpers/apply-crit.js) draws from.
 *
 * Creates world Items (`criticalinjury` / `criticaldamage`, in their own Item
 * folders) mirroring the FFG d100 critical result tables, then two RollTables
 * ("Critical Injuries" and "Critical Damage") whose document results point at
 * those world items — apply-crit resolves results via `game.items.get()`, so
 * they must be world items, not compendium entries.
 *
 * Descriptions are concise paraphrases of the rules effect; edit the created
 * items if you want the full book text. Severity uses the FFG.difficulty enum
 * (1 Easy … 4 Daunting; 0 = no healing check applies).
 *
 * Idempotent: an existing table of the same name is left untouched, and items
 * are reused by name+type rather than duplicated.
 *
 * The Critical Hit table follows the later core rulebooks' layout (Engine
 * Damaged and Shield Overload; no Shot Up). {@link repairCriticalTables} rebuilds
 * a world's table from its crit items when the two disagree.
 */

import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";

export const CRIT_INJURY_TABLE_NAME = "Critical Injuries";
export const CRIT_DAMAGE_TABLE_NAME = "Critical Damage";

// Personal-scale Critical Injury results (d100 + 10 per existing crit, etc.).
// The final entry's upper bound is padded to 999 so heavily-modified rolls
// always land on a result.
const CRITICAL_INJURIES = [
  { min: 1, max: 5, severity: 1, name: "Minor Nick", description: "<p>The target suffers 1 strain.</p>" },
  { min: 6, max: 10, severity: 1, name: "Slowed Down", description: "<p>The target can only act during the last allied initiative slot on their next turn.</p>" },
  { min: 11, max: 15, severity: 1, name: "Sudden Jolt", description: "<p>The target drops whatever is in hand.</p>" },
  { min: 16, max: 20, severity: 1, name: "Distracted", description: "<p>The target cannot perform a free maneuver during their next turn.</p>" },
  { min: 21, max: 25, severity: 1, name: "Off-Balance", description: "<p>Add 1 Setback die to the target's next skill check.</p>" },
  { min: 26, max: 30, severity: 1, name: "Discouraging Wound", description: "<p>Flip one Light Side Destiny Point to Dark Side (reverse if the target is an NPC).</p>" },
  { min: 31, max: 35, severity: 1, name: "Stunned", description: "<p>The target is staggered until the end of their next turn.</p>" },
  { min: 36, max: 40, severity: 1, name: "Stinger", description: "<p>Increase the difficulty of the target's next check by one.</p>" },
  { min: 41, max: 45, severity: 2, name: "Bowled Over", description: "<p>The target is knocked prone and suffers 1 strain.</p>" },
  { min: 46, max: 50, severity: 2, name: "Head Ringer", description: "<p>Increase the difficulty of the target's Intellect and Cunning checks by one until the end of the encounter.</p>" },
  { min: 51, max: 55, severity: 2, name: "Fearsome Wound", description: "<p>Increase the difficulty of the target's Presence and Willpower checks by one until the end of the encounter.</p>" },
  { min: 56, max: 60, severity: 2, name: "Agonizing Wound", description: "<p>Increase the difficulty of the target's Brawn and Agility checks by one until the end of the encounter.</p>" },
  { min: 61, max: 65, severity: 2, name: "Slightly Dazed", description: "<p>The target is disoriented until the end of the encounter.</p>" },
  { min: 66, max: 70, severity: 2, name: "Scattered Senses", description: "<p>The target removes all Boost dice from their checks until the end of the encounter.</p>" },
  { min: 71, max: 75, severity: 2, name: "Hamstrung", description: "<p>The target loses their free maneuver until the end of the encounter.</p>" },
  { min: 76, max: 80, severity: 2, name: "Overpowered", description: "<p>The attacker may immediately make one additional free attack against the target using the same dice pool as the original attack.</p>" },
  { min: 81, max: 85, severity: 2, name: "Winded", description: "<p>The target cannot voluntarily suffer strain to activate abilities or gain additional maneuvers until the end of the encounter.</p>" },
  { min: 86, max: 90, severity: 2, name: "Compromised", description: "<p>Increase the difficulty of all the target's skill checks by one until the end of the encounter.</p>" },
  { min: 91, max: 95, severity: 3, name: "At the Brink", description: "<p>The target suffers 1 strain each time they perform an action.</p>" },
  { min: 96, max: 100, severity: 3, name: "Crippled", description: "<p>One of the target's limbs is crippled until healed: increase the difficulty of all checks that require that limb by one.</p>" },
  { min: 101, max: 105, severity: 3, name: "Maimed", description: "<p>One of the target's limbs is permanently lost. Unless it is replaced, increase the difficulty of all checks that require that limb by one.</p>" },
  { min: 106, max: 110, severity: 3, name: "Horrific Injury", description: "<p>Randomly determine one characteristic (1d10: 1–3 Brawn, 4–6 Agility, 7 Intellect, 8 Cunning, 9 Presence, 10 Willpower). Reduce it by 1 until this Critical Injury is healed.</p>" },
  { min: 111, max: 115, severity: 3, name: "Temporarily Lame", description: "<p>The target cannot perform more than one maneuver per turn until this Critical Injury is healed.</p>" },
  { min: 116, max: 120, severity: 3, name: "Blinded", description: "<p>The target can no longer see: upgrade the difficulty of all checks twice, and of Perception and Vigilance checks three times.</p>" },
  { min: 121, max: 125, severity: 3, name: "Knocked Senseless", description: "<p>The target is staggered for the remainder of the encounter.</p>" },
  { min: 126, max: 130, severity: 4, name: "Gruesome Injury", description: "<p>Randomly determine one characteristic as per Horrific Injury; the reduction is permanent.</p>" },
  { min: 131, max: 140, severity: 4, name: "Bleeding Out", description: "<p>Until healed, the target suffers 1 wound and 1 strain at the start of each of their turns. For every 5 wounds beyond their threshold, they suffer one additional Critical Injury (roll with +10 per existing Critical Injury).</p>" },
  { min: 141, max: 150, severity: 4, name: "The End is Nigh", description: "<p>The target dies after the last initiative slot of the next round.</p>" },
  { min: 151, max: 999, severity: 0, name: "Dead", description: "<p>The target dies instantly.</p>" },
];

/**
 * The Critical Injuries a healing check of at most this severity treats, the world's own items first.
 * @returns {{name: string, severity: number}[]}
 */
export function criticalInjuriesUpTo(severity) {
  const own = game.items.filter((item) => item.type === "criticalinjury").map((item) => ({ name: item.name, severity: Number(item.system?.severity) || 0 }));
  const names = new Set(own.map((entry) => entry.name.toLowerCase()));
  return [...own, ...CRITICAL_INJURIES.filter((entry) => !names.has(entry.name.toLowerCase())).map(({ name, severity: rank }) => ({ name, severity: rank }))]
    .filter((entry) => entry.severity >= 1 && entry.severity <= severity)
    .sort((a, b) => a.severity - b.severity || a.name.localeCompare(b.name));
}

/** Item data for a Critical Injury by name: the world's item, else this table's wording. Null for an unknown name. */
export function criticalInjuryData(name) {
  const key = String(name ?? "").trim().toLowerCase();
  const item = game.items.find((entry) => entry.type === "criticalinjury" && entry.name.trim().toLowerCase() === key);
  if (item) {
    const data = item.toObject();
    for (const field of ["_id", "folder", "sort", "ownership", "_stats"]) delete data[field];
    return data;
  }
  const entry = CRITICAL_INJURIES.find((row) => row.name.toLowerCase() === key);
  return entry ? { name: entry.name, type: "criticalinjury", system: { description: entry.description, severity: entry.severity, min: entry.min, max: entry.max } } : null;
}

// Vehicle / starship Critical Hit results.
const CRITICAL_HITS = [
  { min: 1, max: 9, severity: 1, name: "Mechanical Stress", description: "<p>The vehicle suffers 1 system strain.</p>" },
  { min: 10, max: 18, severity: 1, name: "Jostled", description: "<p>All crew members suffer 1 strain and are disoriented for one round.</p>" },
  { min: 19, max: 27, severity: 1, name: "Losing Power to Shields", description: "<p>Decrease defense in the affected zone by 1 until repaired. If the vehicle has no defense, it suffers 1 system strain.</p>" },
  { min: 28, max: 36, severity: 1, name: "Knocked Off Course", description: "<p>On their next turn the pilot cannot execute any maneuvers and must make a Piloting check (difficulty based on current speed) to regain control.</p>" },
  { min: 37, max: 45, severity: 1, name: "Tailspin", description: "<p>All attacks made from the vehicle suffer 2 Setback dice until the end of the pilot's next turn; crew members are immobilized until then.</p>" },
  { min: 46, max: 54, severity: 1, name: "Component Hit", description: "<p>One component of the attacker's choice is knocked offline until the end of the following round.</p>" },
  { min: 55, max: 63, severity: 2, name: "Shields Failing", description: "<p>Decrease defense in all zones by 1 until repaired. If the vehicle has no defense, it suffers 2 system strain.</p>" },
  { min: 64, max: 72, severity: 2, name: "Navicomputer Failure", description: "<p>The navicomputer (or hyperdrive equivalent) goes offline; the vehicle cannot jump to hyperspace until repaired.</p>" },
  { min: 73, max: 81, severity: 2, name: "Power Fluctuations", description: "<p>The vehicle suffers intermittent power surges; the pilot cannot voluntarily inflict system strain (to gain extra maneuvers, for example) until repaired.</p>" },
  { min: 82, max: 90, severity: 3, name: "Shields Down", description: "<p>Decrease defense in the affected zone to 0 and in all other zones by 1 until repaired. If the vehicle has no defense, it suffers 4 system strain.</p>" },
  { min: 91, max: 99, severity: 3, name: "Engine Damaged", description: "<p>The vehicle's maximum speed is reduced by 1, to a minimum of 1, until repaired.</p>" },
  { min: 100, max: 108, severity: 3, name: "Shield Overload", description: "<p>Defense in every zone drops to 0 and the vehicle suffers 2 system strain; this hit cannot be repaired before the encounter ends. A vehicle with no defense loses 1 armor until repaired instead.</p>" },
  { min: 109, max: 117, severity: 3, name: "Engines Down", description: "<p>The vehicle's maximum speed is reduced to 0 until repaired, though it keeps its course and momentum, and it cannot execute maneuvers until repaired.</p>" },
  { min: 118, max: 126, severity: 3, name: "Major System Failure", description: "<p>One component of the attacker's choice is heavily damaged and inoperable until repaired.</p>" },
  { min: 127, max: 133, severity: 4, name: "Major Hull Breach", description: "<p>The hull is torn open and the vehicle depressurizes (all of it for silhouette 4 or smaller, sections of it for larger ships), over rounds equal to its silhouette. In an atmosphere it suffers Destabilized instead.</p>" },
  { min: 134, max: 138, severity: 4, name: "Destabilized", description: "<p>The vehicle's structural integrity is seriously compromised: halve its hull trauma and system strain thresholds until repaired.</p>" },
  { min: 139, max: 144, severity: 4, name: "Fire!", description: "<p>Fire rages through the vehicle: it suffers 2 system strain at once, and characters in the burning areas take fire damage each round until it is put out.</p>" },
  { min: 145, max: 153, severity: 4, name: "Breaking Up", description: "<p>The vehicle starts to come apart and is completely destroyed at the end of the following round; everyone aboard has one round to get off.</p>" },
  { min: 154, max: 999, severity: 0, name: "Vaporized", description: "<p>The vehicle is completely destroyed; nothing survives.</p>" },
];

async function getOrCreateItemFolder(name) {
  const existing = game.folders.find((f) => f.type === "Item" && f.name === name);
  return existing ?? Folder.create({ name, type: "Item" });
}

/**
 * Create the world Items for one table (reusing same-name items of the right
 * type) and the RollTable pointing at them. No-op if the table already exists.
 * @returns {Promise<RollTable|null>} the created table, or null if skipped.
 */
async function buildCritTable({ tableName, folderName, itemType, entries, tableImg }) {
  if (game.tables.some((t) => t.name === tableName)) return null;

  const folder = await getOrCreateItemFolder(folderName);

  const byName = new Map();
  const toCreate = [];
  for (const e of entries) {
    const existing = game.items.find((i) => i.type === itemType && i.name === e.name);
    if (existing) byName.set(e.name, existing);
    else
      toCreate.push({
        name: e.name,
        type: itemType,
        folder: folder.id,
        system: { description: e.description, min: e.min, max: e.max, severity: e.severity },
      });
  }
  if (toCreate.length) {
    const created = await Item.createDocuments(toCreate);
    for (const item of created) byName.set(item.name, item);
  }

  // Native TableResult shape (name + documentUuid; the old text/documentId
  // fields are deprecated shims).
  const results = entries.map((e) => {
    const item = byName.get(e.name);
    return {
      type: CONST.TABLE_RESULT_TYPES.DOCUMENT,
      name: item.name,
      documentUuid: item.uuid,
      img: item.img,
      range: [e.min, e.max],
      weight: 1,
    };
  });

  return RollTable.create({
    name: tableName,
    img: tableImg,
    formula: "1d100",
    replacement: true,
    displayRoll: true,
    description: game.i18n.localize("SWFFG.CritSetup.TableDescription"),
    results,
  });
}

/**
 * Rebuild a world's Critical tables from its crit items, where the two disagree.
 *
 * Apply Crit draws from the "Critical Injuries" / "Critical Damage" table and applies the item the
 * drawn result points at, while the standalone Critical Roller matches the roll against the items'
 * own d100 ranges. A table built for one rulebook's layout but pointed at another's items (as the
 * Zyraitix "Critical Damage" table was: Edge of the Empire ranges, the later books' items, and a link
 * to a "Shot Up" item that did not exist) applies the wrong hit, or nothing. The items are the
 * reference: a table whose results are not exactly one per item, at the item's range, is rebuilt.
 *
 * A table is left alone when its items cannot be trusted as the reference either - a range missing,
 * two items overlapping, two items with one name - and a warning names the problem.
 * Run by the 4.0.8 migration, and available as `game.ffg.repairCriticalTables()`. GM only.
 * @returns {Promise<string[]>} what was changed
 */
export async function repairCriticalTables() {
  if (!game.user?.isGM) return [];
  const changed = [];
  const plans = [
    { tableName: CRIT_INJURY_TABLE_NAME, itemType: "criticalinjury" },
    { tableName: CRIT_DAMAGE_TABLE_NAME, itemType: "criticaldamage" },
  ];
  for (const { tableName, itemType } of plans) {
    const table = game.tables.find((t) => t.name === tableName);
    if (!table) continue;
    const items = game.items
      .filter((item) => item.type === itemType && !item.pack)
      .sort((a, b) => (Number(a.system.min) || 0) - (Number(b.system.min) || 0));
    if (!items.length) continue;

    // the items must form a clean set of d100 ranges to rebuild from
    let problem = null;
    const names = new Set();
    let lastMax = 0;
    for (const item of items) {
      const min = Number(item.system.min);
      const max = Number(item.system.max);
      if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) problem = `${item.name} has no usable d100 range`;
      else if (min <= lastMax) problem = `${item.name} overlaps the range before it`;
      else if (names.has(item.name)) problem = `there are two ${item.name} items`;
      if (problem) break;
      names.add(item.name);
      lastMax = max;
    }
    if (problem) {
      ui.notifications.warn(`The ${tableName} table was not checked: ${problem}.`);
      continue;
    }

    const wanted = items.map((item) => `${item.system.min}-${item.system.max}:${item.id}`);
    const current = [...table.results]
      .sort((a, b) => (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0))
      .map((result) => {
        const uuid = result.documentUuid ?? (result.documentId ? `Item.${result.documentId}` : "");
        return `${result.range?.[0]}-${result.range?.[1]}:${String(uuid).split(".").pop()}`;
      });
    if (wanted.length === current.length && wanted.every((entry, index) => entry === current[index])) continue;

    const results = items.map((item) => ({
      type: CONST.TABLE_RESULT_TYPES.DOCUMENT,
      name: item.name,
      documentUuid: item.uuid,
      img: item.img,
      range: [Number(item.system.min), Number(item.system.max)],
      weight: 1,
      drawn: false,
    }));
    await table.deleteEmbeddedDocuments("TableResult", table.results.map((result) => result.id));
    await table.createEmbeddedDocuments("TableResult", results);
    changed.push(`${tableName}: rebuilt from its ${items.length} items (${current.length} results before)`);
  }
  if (changed.length) {
    ui.notifications.info(`Critical tables repaired: ${changed.join("; ")}.`);
    console.info(`Star Wars FFG | Critical table repair:\n${changed.join("\n")}`);
  }
  return changed;
}

/**
 * Create both critical tables (and their backing world items). GM only.
 * Exposed on `game.ffg.setupCriticalTables` for macro use.
 * @returns {Promise<boolean>} true if at least one table was created.
 */
export async function setupCriticalTables() {
  if (!game.user.isGM) {
    ui.notifications.warn(game.i18n.localize("SWFFG.CritSetup.GMOnly"));
    return false;
  }
  const injuries = await buildCritTable({
    tableName: CRIT_INJURY_TABLE_NAME,
    folderName: CRIT_INJURY_TABLE_NAME,
    itemType: "criticalinjury",
    entries: CRITICAL_INJURIES,
    tableImg: "icons/svg/blood.svg",
  });
  const damage = await buildCritTable({
    tableName: CRIT_DAMAGE_TABLE_NAME,
    folderName: CRIT_DAMAGE_TABLE_NAME,
    itemType: "criticaldamage",
    entries: CRITICAL_HITS,
    tableImg: "icons/svg/explosion.svg",
  });
  const created = Boolean(injuries || damage);
  if (created) {
    ui.notifications.info(game.i18n.localize("SWFFG.CritSetup.Done"));
  } else {
    ui.notifications.info(game.i18n.localize("SWFFG.CritSetup.AlreadyPresent"));
  }
  return created;
}

/**
 * GM confirmation prompt used by Apply Crit when no critical table exists.
 * @returns {Promise<boolean>} true if the tables were created.
 */
export async function promptSetupCriticalTables() {
  const confirmed = await DialogV2.confirm({
    window: { title: game.i18n.localize("SWFFG.CritSetup.PromptTitle") },
    content: `<p>${game.i18n.localize("SWFFG.CritSetup.PromptContent")}</p>`,
    rejectClose: false,
  });
  if (!confirmed) return false;
  return setupCriticalTables();
}
